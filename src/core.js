// Tipoff: watches a list of companies in one niche for signs they're ready to buy (new roles on
// their job board, funding or a new leader in the news, a tool added to or dropped from their
// website) and gives you a short feed of who to contact this week, with the reason and the
// people. It finds; you do the outreach, in your own tools. Nothing is emailed by Tipoff.
// Also the dashboard's routes, shared by the server and the demo.
import { newId, newSecret, sealer, hmacHex } from './crypto.js';
import { InputError } from './store.js';
import { cleanEmail, parseCsv } from './contacts.js';
import { local, validZone } from './when.js';
import { jobs as boardJobs, feed as readFeed, newsSignal, siteTools, hunter, BOARD_NAMES, TOOLS } from './sources.js';

const clean = (s, max = 200) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const list = (v, max = 50) => (Array.isArray(v) ? v : String(v ?? '').split(/[\n,]/)).map((x) => clean(x, 120)).filter(Boolean).slice(0, max);
const DAY = 864e5;
const DOMAIN = /^(?=.{3,200}$)([a-z0-9-]+\.)+[a-z]{2,}$/;
export const KINDS = { hiring: 'Hiring', funding: 'Funding', leader: 'New leader', tool: 'Tool change', other: 'Other' };
export const STATES = { new: 'New', sent: 'Sent to CRM', contacted: 'Contacted', snoozed: 'Snoozed', dismissed: 'Not a fit' };

/** "northwind.com" from "https://www.Northwind.com/about". */
export function cleanDomain(v) {
  const d = String(v ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/?#].*$/, '');
  if (!d) return '';
  return DOMAIN.test(d) ? d : null;
}

export class Tipoff {
  constructor({ store, now = () => Date.now(), log = () => {}, fetch: f = null, demo = false, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
    Object.assign(this, { store, now, logger: log, fetch: f, demo, wait });
    this.busy = false;
  }
  static async create(opts) {
    const t = new Tipoff(opts);
    t.box = await sealer(opts.secret);
    if (!t.settings.apiKey) { t.settings.apiKey = `tp_${newSecret(24)}`; t.store.save(); }
    return t;
  }
  get settings() { return this.store.settings; }
  get data() { return this.store.data; }
  iso(ms) { return this.store.iso(ms); }
  log(level, text) { this.store.log(level, text); this.logger(level, text); }
  async open(sealed) { return sealed ? (await this.box.open(sealed)).v : null; }
  async seal(v) { return this.box.seal({ v }); }

  /* ------------------------------------------------------------ settings */
  async saveSettings(b) {
    const s = this.settings;
    if ('niche' in b) s.niche = clean(b.niche, 100) || 'Your niche';
    if ('tz' in b) { if (!validZone(b.tz)) throw new InputError(`"${b.tz}" isn't a time zone. Use one like America/New_York.`); s.tz = b.tz; }
    if ('titles' in b) s.titles = list(b.titles, 20);
    if ('departments' in b) {
      const ok = ['executive', 'it', 'finance', 'management', 'sales', 'legal', 'support', 'hr', 'marketing', 'communication', 'operations', 'product', 'procurement', 'administrative'];
      const d = list(b.departments, 10).map((x) => x.toLowerCase());
      const bad = d.find((x) => !ok.includes(x));
      if (bad) throw new InputError(`"${bad}" isn't a department Hunter knows. Use some of: ${ok.join(', ')}.`);
      s.departments = d;
    }
    if ('jobWords' in b) s.jobWords = list(b.jobWords, 40).map((x) => x.toLowerCase());
    if ('tools' in b) { const names = TOOLS.map(([n]) => n); s.tools = list(b.tools, 30).filter((x) => names.includes(x)); }
    if (b.weights) { const w = {}; for (const k of Object.keys(KINDS)) { const n = Number(b.weights[k] ?? s.weights[k]); if (!(n >= 0 && n <= 10)) throw new InputError('Weights go from 0 to 10.'); w[k] = n; } s.weights = w; }
    if ('freshDays' in b) { const n = Number(b.freshDays); if (!(Number.isInteger(n) && n >= 3 && n <= 120)) throw new InputError('Keep signals for 3 to 120 days.'); s.freshDays = n; }
    if ('feeds' in b) {
      const feeds = [];
      for (const line of list(b.feeds, 20)) { let u; try { u = new URL(line); } catch { throw new InputError(`"${line}" isn't a feed address.`); } if (u.protocol !== 'https:') throw new InputError('Feed addresses start with https://.'); feeds.push(u.toString()); }
      s.feeds = feeds;
    }
    if ('dnc' in b) s.dnc = list(b.dnc, 2000).map((x) => x.toLowerCase());
    if (b.hunter?.key) s.hunter = { key: await this.seal(String(b.hunter.key).trim()) };
    if (b.hunter?.remove) s.hunter = { key: null };
    if (b.webhook) {
      const url = clean(b.webhook.url ?? s.webhook.url, 400);
      if (url && !/^https:\/\/\S+$/.test(url)) throw new InputError('The webhook address starts with https://.');
      s.webhook = { url, secret: s.webhook.secret ?? (url ? await this.seal(newSecret(24)) : null) };
    }
    if (b.newApiKey) s.apiKey = `tp_${newSecret(24)}`;
    this.store.save();
    return this.settingsView();
  }
  async settingsView() {
    const s = this.settings;
    return { ...s, hunter: { key: !!s.hunter.key }, webhook: { url: s.webhook.url, secret: this.demo ? 'demo-secret-not-real' : s.webhook.secret ? await this.open(s.webhook.secret) : '' }, apiKey: this.demo ? 'tp_demo_key_not_real' : s.apiKey, toolNames: TOOLS.map(([n]) => n) };
  }

  /* ----------------------------------------------------------- companies */
  saveCompany(b, { id } = {}) {
    const name = clean(b.name, 120);
    if (!name) throw new InputError('Write the company\'s name.');
    const domain = cleanDomain(b.domain);
    if (domain === null) throw new InputError(`"${b.domain}" isn't a website address. Write it like northwind.com.`);
    const boards = {};
    for (const k of Object.keys(BOARD_NAMES)) { const v = clean(b.boards?.[k] ?? b[k], 80); if (v && !/^[A-Za-z0-9._-]+$/.test(v)) throw new InputError(`Write just the ${BOARD_NAMES[k]} board name, as it appears in the company's careers page address.`); if (v) boards[k] = v; }
    const fields = { name, domain, industry: clean(b.industry, 80), size: clean(b.size, 40), boards, notes: clean(b.notes, 600) };
    if (id) { const c = this.store.company(id); Object.assign(c, fields); this.store.save(); return c; }
    if (domain && this.data.companies.some((c) => c.domain === domain)) throw new InputError(`${domain} is already on your list.`);
    const c = { id: newId('co_'), ...fields, state: 'new', snoozeUntil: null, addedAt: this.iso(), checked: { jobs: null, site: null }, jobsSeen: [], tools: null, errors: 0 };
    this.data.companies.push(c);
    this.store.save();
    return c;
  }
  /** Adds companies from a CSV with name and domain, and optional industry, size, greenhouse, lever, ashby. */
  importCompanies(text) {
    const rows = parseCsv(text);
    if (!rows.length) throw new InputError('That file has no rows. It needs a header row with "name" and "domain".');
    let added = 0, skipped = 0;
    for (const r of rows.slice(0, 5000)) {
      try { this.saveCompany({ name: r.name || r.company, domain: r.domain || r.website, industry: r.industry, size: r.size || r.employees, greenhouse: r.greenhouse, lever: r.lever, ashby: r.ashby }); added++; } catch (e) { if (!(e instanceof InputError)) throw e; skipped++; }
    }
    this.log('ok', `Added ${added} companies from a file${skipped ? `, skipped ${skipped} (no name, a bad domain or already on the list)` : ''}.`);
    return { added, skipped };
  }
  setState(id, { state, days }) {
    const c = this.store.company(id);
    if (!(state in STATES)) throw new InputError('That isn\'t a state.');
    c.state = state;
    c.snoozeUntil = state === 'snoozed' ? new Date(this.now() + (Number(days) || 14) * DAY).toISOString() : null;
    this.store.save();
    return c;
  }
  deleteCompany(id) {
    const c = this.store.company(id);
    this.data.companies = this.data.companies.filter((x) => x !== c);
    this.data.signals = this.data.signals.filter((x) => x.company !== id);
    this.data.contacts = this.data.contacts.filter((x) => x.company !== id);
    this.store.save();
  }

  /* -------------------------------------------------------------- signals */
  addSignal(c, { kind, title, detail = '', url = '', at, source, key }) {
    const k = key ?? `${kind}:${url || title}`;
    if (this.data.signals.some((x) => x.company === c.id && x.key === k)) return null;
    const s = { id: newId('sg_'), company: c.id, kind: kind in KINDS ? kind : 'other', title: clean(title, 200), detail: clean(detail, 600), url: /^https?:\/\//.test(url) ? url : '', at: at ?? this.iso(), found: this.iso(), source, key: k };
    this.data.signals.unshift(s);
    if (this.data.signals.length > 20000) this.data.signals.length = 20000;
    // A company you'd snoozed or marked contacted comes back when something new happens.
    if (c.state === 'snoozed' && Date.parse(c.snoozeUntil) <= this.now()) c.state = 'new';
    return s;
  }
  /** New roles on a company's job boards that match your job words. */
  async checkJobs(c) {
    const words = this.settings.jobWords;
    const fresh = this.now() - this.settings.freshDays * DAY;
    const first = c.checked.jobs === null;
    let found = 0;
    for (const [board, token] of Object.entries(c.boards)) {
      const list = await boardJobs(this.fetch, board, token);
      const seen = new Set(c.jobsSeen);
      const fits = list.filter((j) => !seen.has(j.id) && words.some((w) => j.title.toLowerCase().includes(w)) && (!first || !j.posted || Date.parse(j.posted) >= fresh));
      c.jobsSeen = [...new Set([...c.jobsSeen, ...list.map((j) => j.id)])].slice(-3000);
      if (fits.length) {
        const titles = fits.map((j) => j.title);
        const s = this.addSignal(c, { kind: 'hiring', title: `Hiring ${fits.length === 1 ? titles[0] : `${fits.length} roles: ${titles.slice(0, 3).join(', ')}${fits.length > 3 ? '…' : ''}`}`, detail: `New on their ${BOARD_NAMES[board]} job board${fits.length > 1 ? `: ${titles.join('; ')}` : ''}. New roles like these often mean a team is stretched, or growing.`, url: fits[0].url, at: fits.map((j) => j.posted).filter(Boolean).sort().pop() ?? this.iso(), source: BOARD_NAMES[board], key: `hiring:${fits.map((j) => j.id).sort().join(',')}` });
        if (s) found++;
      }
    }
    c.checked.jobs = this.iso();
    return found;
  }
  /** Tools added to or dropped from a company's website, since the last look. */
  async checkSite(c) {
    if (!c.domain) return 0;
    const now = await siteTools(this.fetch, c.domain);
    const before = c.tools;
    c.tools = now;
    c.checked.site = this.iso();
    if (!before) return 0;
    let found = 0;
    for (const t of this.settings.tools) {
      const had = before.includes(t), has = now.includes(t);
      if (had === has) continue;
      if (this.addSignal(c, { kind: 'tool', title: has ? `Started using ${t}` : `Stopped using ${t}`, detail: has ? `${t} appeared on ${c.domain} this week.` : `${t} is no longer on ${c.domain}. A team changing tools is often looking at the rest of its stack.`, url: `https://${c.domain}/`, source: 'Their website', key: `tool:${t}:${has ? 'on' : 'off'}:${this.iso().slice(0, 10)}` })) found++;
    }
    return found;
  }
  /** Funding and new leaders in your news feeds, for every company on the list. */
  async checkFeeds() {
    let found = 0;
    const seen = new Set(this.data.feedSeen);
    for (const url of this.settings.feeds) {
      let entries;
      try { entries = await readFeed(this.fetch, url); } catch (e) { this.log('warn', `Couldn't read the feed ${url}: ${e.message}`); continue; }
      for (const e of entries.slice(0, 300)) {
        const id = e.url || e.title;
        if (seen.has(id)) continue;
        seen.add(id);
        for (const c of this.data.companies) {
          const kind = newsSignal(e, c);
          if (kind && this.addSignal(c, { kind, title: e.title, detail: e.summary, url: e.url, at: e.at ?? this.iso(), source: new URL(url).hostname.replace(/^www\./, ''), key: `news:${id}` })) found++;
        }
      }
    }
    this.data.feedSeen = [...seen].slice(-5000);
    this.store.save();
    return found;
  }
  /** Checks one company now. */
  async check(id) {
    const c = this.store.company(id);
    let found = 0;
    try {
      if (Object.keys(c.boards).length) found += await this.checkJobs(c);
      found += await this.checkSite(c);
      c.errors = 0;
    } catch (e) { c.errors = (c.errors ?? 0) + 1; this.log('warn', `${c.name}: ${e.message}`); }
    this.store.save();
    return found;
  }
  /** Everything that's due: feeds every run; job boards once a day; websites once a week. */
  async tick() {
    if (this.busy) return 0;
    this.busy = true;
    let found = 0;
    try {
      found += await this.checkFeeds();
      const day = this.now() - 20 * 36e5, week = this.now() - 6.5 * DAY;
      for (const c of this.data.companies) {
        if (c.state === 'dismissed' || (c.errors ?? 0) >= 5) continue;
        let did = false;
        try {
          if (Object.keys(c.boards).length && (!c.checked.jobs || Date.parse(c.checked.jobs) < day)) { found += await this.checkJobs(c); did = true; }
          if (c.domain && (!c.checked.site || Date.parse(c.checked.site) < week)) { found += await this.checkSite(c); did = true; }
          c.errors = 0;
        } catch (e) { c.errors = (c.errors ?? 0) + 1; this.log('warn', `${c.name}: ${e.message}${c.errors >= 5 ? ' Tipoff stopped checking it after 5 errors in a row; fix it on its page.' : ''}`); }
        this.store.save();
        if (did) await this.wait(1000);
      }
      if (found) this.log('ok', `Found ${found} new signal${found === 1 ? '' : 's'}.`);
    } finally { this.busy = false; }
    return found;
  }

  /* ------------------------------------------------------------- contacts */
  blocked(email) { const e = String(email ?? '').toLowerCase(); const d = e.split('@')[1] ?? ''; return this.settings.dnc.some((x) => x === e || x === d || x === `@${d}`); }
  /** Finds people at a company with Hunter, filtered to your departments, and ranks them by your titles. */
  async findContacts(id) {
    const c = this.store.company(id);
    if (!c.domain) throw new InputError('Add the company\'s website first.');
    const key = await this.open(this.settings.hunter.key);
    if (!key) throw new InputError('Add your Hunter API key under Settings to find people, or add them yourself.');
    const people = await hunter(this.fetch, key, c.domain, { departments: this.settings.departments });
    let added = 0;
    for (const p of people) {
      if (!p.email || this.data.contacts.some((x) => x.company === c.id && x.email === p.email)) continue;
      this.data.contacts.push({ id: newId('ct_'), company: c.id, name: clean(p.name, 100), title: clean(p.title, 120), email: p.email, verified: p.verified, confidence: p.confidence, linkedin: p.linkedin, source: 'Hunter', addedAt: this.iso() });
      added++;
    }
    c.contactsAt = this.iso();
    this.store.save();
    this.log('ok', `Hunter found ${people.length} people at ${c.name}; ${added} new.`);
    return { found: people.length, added };
  }
  addContact(companyId, b) {
    const c = this.store.company(companyId);
    const email = cleanEmail(b.email);
    if (email === null) throw new InputError('That email doesn\'t look right.');
    const name = clean(b.name, 100);
    if (!name) throw new InputError('Write their name.');
    const x = { id: newId('ct_'), company: c.id, name, title: clean(b.title, 120), email, verified: false, confidence: null, linkedin: clean(b.linkedin, 300), source: 'You', addedAt: this.iso() };
    this.data.contacts.push(x);
    this.store.save();
    return x;
  }
  deleteContact(id) { this.data.contacts = this.data.contacts.filter((x) => x.id !== id); this.store.save(); }
  /** How well a title fits the people you want, from 0. */
  fit(title) {
    const t = String(title ?? '').toLowerCase();
    let best = 0;
    this.settings.titles.forEach((want, i) => { const w = want.toLowerCase(); if (t.includes(w) || w.split(/\s+/).every((p) => t.includes(p))) best = Math.max(best, this.settings.titles.length - i); });
    return best;
  }

  /* ----------------------------------------------------------------- feed */
  /** Companies with fresh signals, best first: who to contact this week, and why. */
  feed() {
    const fresh = this.now() - this.settings.freshDays * DAY;
    const w = this.settings.weights;
    const out = [];
    for (const c of this.data.companies) {
      if (c.state === 'dismissed' || (c.state === 'snoozed' && Date.parse(c.snoozeUntil) > this.now())) continue;
      if (c.domain && this.settings.dnc.includes(c.domain)) continue;
      const sig = this.data.signals.filter((s) => s.company === c.id && Date.parse(s.at) >= fresh);
      if (!sig.length) continue;
      // Newer signals count for more; each loses half its weight every two weeks.
      const score = sig.reduce((t, s) => t + (w[s.kind] ?? 1) * 0.5 ** ((this.now() - Date.parse(s.at)) / (14 * DAY)), 0);
      const top = sig.slice().sort((a, b) => (w[b.kind] ?? 1) - (w[a.kind] ?? 1) || Date.parse(b.at) - Date.parse(a.at))[0];
      const people = this.data.contacts.filter((p) => p.company === c.id && !this.blocked(p.email)).map((p) => ({ ...p, fit: this.fit(p.title) })).sort((a, b) => b.fit - a.fit || Number(b.verified) - Number(a.verified));
      out.push({ ...this.companyView(c), score: Math.round(score * 10) / 10, why: top, signals: sig, contacts: people });
    }
    return out.sort((a, b) => b.score - a.score);
  }
  companyView(c) { const { jobsSeen, ...rest } = c; return { ...rest, jobsWatched: jobsSeen.length }; }

  /** Sends a company, its reasons and its people to your CRM or automation tool, signed. */
  async sendToCrm(id) {
    const c = this.store.company(id);
    const item = this.feed().find((x) => x.id === id) ?? { ...this.companyView(c), signals: this.data.signals.filter((s) => s.company === id).slice(0, 10), contacts: this.data.contacts.filter((p) => p.company === id && !this.blocked(p.email)) };
    const { url, secret } = this.settings.webhook;
    if (!url) throw new InputError('Add your CRM\'s webhook address under Settings, or download the CSV.');
    const body = JSON.stringify({ event: 'tipoff.company', sentAt: this.iso(), niche: this.settings.niche, company: { name: c.name, domain: c.domain, industry: c.industry, size: c.size }, whyNow: item.why ? item.why.title : '', signals: item.signals.map((s) => ({ kind: s.kind, title: s.title, detail: s.detail, url: s.url, at: s.at, source: s.source })), contacts: item.contacts.map((p) => ({ name: p.name, title: p.title, email: p.email, verified: p.verified, linkedin: p.linkedin })) });
    if (this.demo) { this.log('ok', `(Demo) Would send ${c.name} to ${url}.`); }
    else {
      const t = Math.floor(this.now() / 1000);
      const sig = await hmacHex(await this.open(secret), `${t}.${body}`);
      const res = await this.fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Tipoff-Signature': `t=${t},v1=${sig}` }, body });
      if (!res.ok) throw new InputError(`Your webhook answered ${res.status}. Nothing was marked as sent.`, 502);
    }
    c.state = 'sent';
    c.sentAt = this.iso();
    this.store.save();
    return c;
  }
  /** The feed as CSV: one row per person, or per company without people. */
  feedCsv() {
    const rows = [['company', 'domain', 'why now', 'signal date', 'signals', 'name', 'title', 'email', 'verified']];
    for (const x of this.feed()) {
      const base = [x.name, x.domain, x.why.title, x.why.at.slice(0, 10), x.signals.map((s) => `${KINDS[s.kind]}: ${s.title}`).join(' | ')];
      if (!x.contacts.length) rows.push([...base, '', '', '', '']);
      for (const p of x.contacts) rows.push([...base, p.name, p.title, p.email, p.verified ? 'yes' : 'no']);
    }
    return rows.map((r) => r.map((v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n');
  }

  async state() {
    return {
      settings: await this.settingsView(),
      feed: this.feed(),
      companies: this.data.companies.map((c) => this.companyView(c)),
      signals: this.data.signals.slice(0, 500),
      contacts: this.data.contacts,
      kinds: KINDS, states: STATES, boards: BOARD_NAMES,
      logs: this.data.logs.slice(0, 200),
      now: this.now(), today: local(this.now(), this.settings.tz).date,
    };
  }
}

/** The dashboard's routes, shared by the server and the demo. */
export async function dashboard(t, method, path, b = {}) {
  const ok = (data) => ({ status: 200, data });
  let m;
  if (method === 'GET' && path === '/api/state') return ok(await t.state());
  if (method === 'POST' && path === '/api/settings') return ok(await t.saveSettings(b));
  if (method === 'POST' && path === '/api/companies') return ok(t.saveCompany(b));
  if (method === 'POST' && path === '/api/companies/import') return ok(t.importCompanies(b.text));
  if (method === 'POST' && path === '/api/check') return ok({ found: await t.tick() });
  if (method === 'GET' && path === '/api/feed.csv') return ok({ csv: t.feedCsv() });
  if ((m = /^\/api\/companies\/(co_\w+)$/.exec(path))) {
    if (method === 'POST') return ok(t.saveCompany(b, { id: m[1] }));
    if (method === 'DELETE') { t.deleteCompany(m[1]); return ok({ ok: true }); }
  }
  if (method === 'POST' && (m = /^\/api\/companies\/(co_\w+)\/check$/.exec(path))) return ok({ found: await t.check(m[1]) });
  if (method === 'POST' && (m = /^\/api\/companies\/(co_\w+)\/state$/.exec(path))) return ok(t.setState(m[1], b));
  if (method === 'POST' && (m = /^\/api\/companies\/(co_\w+)\/people$/.exec(path))) return ok(await t.findContacts(m[1]));
  if (method === 'POST' && (m = /^\/api\/companies\/(co_\w+)\/contacts$/.exec(path))) return ok(t.addContact(m[1], b));
  if (method === 'POST' && (m = /^\/api\/companies\/(co_\w+)\/send$/.exec(path))) return ok(await t.sendToCrm(m[1]));
  if (method === 'DELETE' && (m = /^\/api\/contacts\/(ct_\w+)$/.exec(path))) { t.deleteContact(m[1]); return ok({ ok: true }); }
  return null;
}
