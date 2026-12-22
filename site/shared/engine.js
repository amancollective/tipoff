// Made from src/ by scripts/build.mjs. Don't edit this copy; run "npm run build".
(function () {
'use strict';
var mods = {};
mods["crypto"] = (function () {
// Random ids, hashes, signatures, and sealing your data provider key and webhook secret with
// WebCrypto, so the same code runs in Node and in the browser demo.
const subtle = () => globalThis.crypto.subtle;
const enc = new TextEncoder();
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

const ABC = 'abcdefghijklmnopqrstuvwxyz0123456789';
/** A random id such as acc_k3j9x2m1q8w4. */
function newId(prefix, n = 12) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  return prefix + Array.from(a, (b) => ABC[b % 36]).join('');
}
/** A long random secret, as URL-safe base64. */
function newSecret(n = 32) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  let s = '';
  for (const b of a) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(text) { return hex(await subtle().digest('SHA-256', enc.encode(String(text)))); }

async function hmacHex(secret, text) {
  const key = await subtle().importKey('raw', enc.encode(String(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await subtle().sign('HMAC', key, enc.encode(String(text))));
}

const b64 = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Seals and opens secrets (your data provider key and webhook secret) with AES-256-GCM. */
async function sealer(secret) {
  const raw = await subtle().digest('SHA-256', enc.encode(`tipoff-tokens:${secret}`));
  const key = await subtle().importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  return {
    async seal(obj) {
      const iv = new Uint8Array(12);
      globalThis.crypto.getRandomValues(iv);
      const ct = await subtle().encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
      return `v1.${b64(iv)}.${b64(new Uint8Array(ct))}`;
    },
    async open(sealed) {
      const [v, iv, ct] = String(sealed ?? '').split('.');
      if (v !== 'v1') throw new Error('This token is in a format Tipoff doesn\'t know.');
      try {
        const pt = await subtle().decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(ct));
        return JSON.parse(new TextDecoder().decode(pt));
      } catch { throw new Error('Tipoff couldn\'t open a saved token. Was TIPOFF_SECRET changed?'); }
    },
  };
}

return { newId, newSecret, sha256Hex, hmacHex, sealer };
})();
mods["http"] = (function () {
// JSON over HTTP: waits and tries again when a service says to slow down, and turns errors into
// plain words.

class SourceError extends Error {
  constructor(message, { status = 502, code = 'SOURCE', retryable = false } = {}) { super(message); this.status = status; this.code = code; this.retryable = retryable; }
}

async function request(f, url, { method = 'GET', headers = {}, body, label = 'The platform', tries = 3, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), explain = () => '', raw = false } = {}) {
  for (let i = 0; ; i++) {
    let res;
    try { res = await f(url, { method, headers, body }); } catch (e) {
      if (i < tries - 1) { await sleep(1000 * (i + 1)); continue; }
      throw new SourceError(`Couldn't reach ${label}: ${e.message}`, { code: 'NETWORK', retryable: true });
    }
    if ((res.status === 429 || res.status === 503) && i < tries - 1) {
      await sleep(Math.min(Number(res.headers.get('retry-after')) || 2 ** i * 2, 60) * 1000);
      continue;
    }
    const text = await res.text();
    if (raw && res.ok) return text;
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (res.ok) return data;
    const err = Array.isArray(data) ? data[0]?.error : data?.error;
    const msg = (typeof err === 'string' ? err : err?.message) ?? data?.error_description ?? '';
    const own = explain(res.status, data, msg);
    if (own) throw new SourceError(own, { status: res.status === 401 ? 401 : 502, code: res.status === 401 ? 'AUTH' : 'SOURCE' });
    if (res.status === 401) throw new SourceError(`${label} didn't accept the sign-in. Connect it again under Connections.`, { status: 401, code: 'AUTH' });
    throw new SourceError(`${label} said: ${res.status}${msg ? ` ${msg}` : ''}`, { retryable: res.status >= 500 });
  }
}

return { SourceError, request };
})();
mods["store"] = (function () {
// Your settings, companies, signals and contacts, kept in one JSON file (or in memory, for the
// demo). Your Hunter key and webhook secret are kept encrypted.

class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const defaultSettings = () => ({
  niche: 'Your niche', tz: 'America/New_York',
  titles: ['CFO', 'VP Finance', 'Head of Finance', 'Controller'],
  departments: ['finance', 'executive'],
  jobWords: ['finance', 'accounting', 'accountant', 'accounts payable', 'controller', 'fp&a', 'bookkeeper'],
  tools: ['HubSpot', 'Salesforce', 'Stripe', 'Chargebee', 'Intercom', 'Zendesk'],
  weights: { hiring: 3, funding: 4, leader: 3, tool: 2, other: 2 },
  freshDays: 30,
  feeds: [],
  hunter: { key: null },
  webhook: { url: '', secret: null },
  dnc: [],
  apiKey: '',
});

class Store {
  constructor({ now = () => Date.now(), persist = null } = {}) {
    this.now = now;
    this.persist = persist;
    const saved = persist?.load() ?? null;
    this.data = { version: 1, settings: defaultSettings(), companies: [], signals: [], contacts: [], feedSeen: [], logs: [], ...(saved ?? {}) };
    this.data.settings = { ...defaultSettings(), ...this.data.settings };
  }
  save() { this.persist?.save(this.data); }
  iso(ms = this.now()) { return new Date(ms).toISOString(); }
  get settings() { return this.data.settings; }
  find(kind, id, what) { const x = this.data[kind].find((y) => y.id === id); if (!x) throw new InputError(`That ${what} isn't here any more.`, 404); return x; }
  company(id) { return this.find('companies', id, 'company'); }
  contact(id) { return this.find('contacts', id, 'contact'); }
  log(level, text) {
    this.data.logs.unshift({ at: this.iso(), level, text: String(text).slice(0, 500) });
    if (this.data.logs.length > 500) this.data.logs.length = 500;
    this.save();
  }
}

/** Keeps the store in tipoff.json in a folder. Writes are gathered for a second. */
async function fileStore(dir, opts = {}) {
  const fs = await import('node:fs');
  const path = await import('node:path');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, 'tipoff.json');
  let timer = null, latest = null;
  const flush = () => { if (!latest) return; const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(latest), { mode: 0o600 }); fs.renameSync(tmp, file); latest = null; clearTimeout(timer); timer = null; };
  const store = new Store({ ...opts, persist: {
    load: () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } },
    save: (d) => { latest = d; if (!timer) { timer = setTimeout(flush, 1000); timer.unref?.(); } },
  } });
  store.flush = flush;
  return store;
}

return { InputError, defaultSettings, Store, fileStore };
})();
mods["contacts"] = (function () {
// Cleaning contact details, and reading a CSV of clients.

const cleanEmail = (s) => {
  const v = String(s ?? '').trim().toLowerCase();
  if (!v) return '';
  return /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[a-z]{2,}$/.test(v) && v.length <= 200 ? v : null;
};

/** Phone numbers as +15551234567. A number without a country code gets the default one. */
function cleanPhone(s, country = '1') {
  const raw = String(s ?? '').trim();
  if (!raw) return '';
  const digits = raw.replace(/[^\d]/g, '');
  if (raw.startsWith('+')) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  if (country === '1' && digits.length === 10) return `+1${digits}`;
  if (country === '1' && digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return digits.length >= 8 && digits.length <= 15 ? `+${country}${digits.replace(/^0/, '')}` : null;
}

const firstName = (name) => String(name ?? '').trim().split(/\s+/)[0] ?? '';

/** Rows from CSV text, as objects keyed by the header row (lower case). Handles quotes. */
function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  const s = String(text ?? '').replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',' || c === ';' || c === '\t') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const data = rows.filter((r) => r.some((x) => x.trim()));
  if (!data.length) return [];
  const head = data[0].map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
  return data.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}

/** Pulls the usual columns out of a CSV row, whatever the export called them. */
function fromRow(r) {
  const pick = (...keys) => { for (const k of keys) if (r[k]) return r[k]; return ''; };
  const name = pick('name', 'full_name', 'contact', 'contact_name') || [pick('first_name', 'firstname', 'first'), pick('last_name', 'lastname', 'last')].filter(Boolean).join(' ');
  return { name, email: pick('email', 'email_address', 'e_mail'), phone: pick('phone', 'phone_number', 'mobile', 'cell'), company: pick('company', 'business', 'organization', 'organisation'), notes: pick('notes', 'note', 'message') };
}

return { cleanEmail, cleanPhone, firstName, parseCsv, fromRow };
})();
mods["when"] = (function () {
// Dates and times in a time zone: yours, or the person you're calling.

const fmts = new Map();
function fmt(tz) {
  if (!fmts.has(tz)) fmts.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }));
  return fmts.get(tz);
}
function validZone(tz) { try { fmt(tz); return true; } catch { return false; } }
/** The wall clock in a time zone. */
function local(ms, tz) {
  const p = Object.fromEntries(fmt(tz).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, hour: +p.hour, minute: +p.minute, weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}
/** The moment a wall-clock date and time happens in a time zone. */
function at(date, time, tz) {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const want = Date.UTC(y, mo - 1, d, h, mi);
  let guess = want;
  for (let i = 0; i < 3; i++) {
    const l = local(guess, tz);
    const [ly, lm, ld] = l.date.split('-').map(Number);
    const [lh, lmi] = l.time.split(':').map(Number);
    guess += want - Date.UTC(ly, lm - 1, ld, lh, lmi);
  }
  return guess;
}
const addDays = (date, n) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** The Monday of the week a date is in. */
function monday(date) { const wd = new Date(`${date}T12:00:00Z`).getUTCDay(); return addDays(date, wd === 0 ? -6 : 1 - wd); }
/** "Tue 8:00 AM" in a time zone. */
function label(ms, tz, { long = false } = {}) {
  const o = long ? { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: tz } : { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: tz };
  return new Intl.DateTimeFormat('en-US', o).format(new Date(ms)).replace(',', '');
}

return { validZone, local, at, addDays, monday, label };
})();
mods["sources"] = (function () {
// Where buying signals come from. Each source is public or uses your own key:
//   - Job boards: Greenhouse, Lever and Ashby publish every company's open roles as JSON.
//   - News feeds: any RSS or Atom feed you add, read for funding and new leaders.
//   - Websites: a company's home page, read for the tools it uses.
//   - Hunter (optional, your own key): people at a company, for who to contact.
// Each function takes fetch, so the tests and the demo can pass a pretend one.
const { request } = mods["http"];

/* ------------------------------------------------------------------ job boards */
const BOARDS = {
  greenhouse: (t) => `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(t)}/jobs`,
  lever: (t) => `https://api.lever.co/v0/postings/${encodeURIComponent(t)}?mode=json`,
  ashby: (t) => `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(t)}`,
};
const BOARD_NAMES = { greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby' };

/** A company's open roles on one job board, as [{ id, title, team, location, url, posted }]. */
async function jobs(f, board, token) {
  if (!BOARDS[board]) throw new Error(`Tipoff doesn't know the job board "${board}".`);
  const data = await request(f, BOARDS[board](token), { label: BOARD_NAMES[board], tries: 2, explain: (s) => (s === 404 ? `${BOARD_NAMES[board]} has no job board called "${token}". Check the name in the company's careers page address.` : '') });
  const iso = (v) => (v ? new Date(v).toISOString() : null);
  if (board === 'greenhouse') return (data?.jobs ?? []).map((j) => ({ id: `gh:${j.id}`, title: j.title, team: j.departments?.[0]?.name ?? '', location: j.location?.name ?? '', url: j.absolute_url, posted: iso(j.first_published ?? j.updated_at) }));
  if (board === 'lever') return (Array.isArray(data) ? data : []).map((j) => ({ id: `lv:${j.id}`, title: j.text, team: j.categories?.team ?? '', location: j.categories?.location ?? '', url: j.hostedUrl, posted: iso(j.createdAt) }));
  return (data?.jobs ?? []).filter((j) => j.isListed !== false).map((j) => ({ id: `ab:${j.jobUrl ?? j.id ?? j.title}`, title: j.title, team: j.department ?? j.team ?? '', location: j.location ?? '', url: j.jobUrl, posted: iso(j.publishedAt) }));
}

/* ------------------------------------------------------------------ news feeds */
const unesc = (s) => String(s ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (_, e) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[e.toLowerCase()] ?? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)))).replace(/\s+/g, ' ').trim();
const tag = (xml, name) => { const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(xml); return m ? unesc(m[1]) : ''; };

/** The entries of an RSS or Atom feed: [{ title, summary, url, at }]. */
function parseFeed(xml) {
  const out = [];
  for (const m of String(xml).matchAll(/<(item|entry)\b[\s\S]*?<\/\1>/gi)) {
    const e = m[0];
    const link = tag(e, 'link') || /<link\b[^>]*href="([^"]+)"/i.exec(e)?.[1] || '';
    const when = tag(e, 'pubDate') || tag(e, 'published') || tag(e, 'updated') || tag(e, 'dc:date');
    const t = Date.parse(when);
    out.push({ title: tag(e, 'title'), summary: (tag(e, 'description') || tag(e, 'summary') || tag(e, 'content')).slice(0, 600), url: link, at: Number.isFinite(t) ? new Date(t).toISOString() : null });
  }
  return out;
}
async function feed(f, url) { return parseFeed(await request(f, url, { label: 'The news feed', tries: 2, raw: true, headers: { Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' } })); }

const FUNDING = /\b(raises?|raised|funding|series [a-e]\b|seed round|pre-seed|investment led by|backed by|closes \$|secures \$)/i;
const LEADER = /\b(appoints?|appointed|names|named|hires|hired|joins as|welcomes|promoted to)\b[^.]{0,80}\b(chief|cfo|ceo|cto|coo|cro|vp|vice president|head of|director)\b/i;
/** What kind of signal a news entry is for a company, or null. */
function newsSignal(entry, company) {
  const text = `${entry.title} ${entry.summary}`;
  const name = company.name.toLowerCase();
  const domainWord = (company.domain || '').split('.')[0];
  const mentions = text.toLowerCase().includes(name) || (domainWord.length > 4 && new RegExp(`\\b${domainWord}\\b`, 'i').test(text));
  if (!mentions) return null;
  if (FUNDING.test(text)) return 'funding';
  if (LEADER.test(text)) return 'leader';
  return null;
}

/* -------------------------------------------------------------------- websites */
// Tools a website shows signs of, by what its home page loads. Common ones for B2B buyers.
const TOOLS = [
  ['HubSpot', /js\.hs-scripts\.com|js\.hsforms\.net|hs-analytics\.net|hubspot/i],
  ['Salesforce', /force\.com|salesforce|pardot\.com|pi\.pardot/i],
  ['Marketo', /munchkin\.marketo\.net|mktoresp|marketo/i],
  ['Intercom', /widget\.intercom\.io|intercomcdn/i],
  ['Drift', /js\.driftt\.com|drift\.com\/include/i],
  ['Zendesk', /static\.zdassets\.com|zendesk/i],
  ['Segment', /cdn\.segment\.com/i],
  ['Google Analytics', /googletagmanager\.com\/gtag|google-analytics\.com/i],
  ['Google Tag Manager', /googletagmanager\.com\/gtm\.js/i],
  ['Hotjar', /static\.hotjar\.com/i],
  ['Stripe', /js\.stripe\.com/i],
  ['Chargebee', /js\.chargebee\.com/i],
  ['Shopify', /cdn\.shopify\.com/i],
  ['WordPress', /wp-content\//i],
  ['Webflow', /webflow\.com|wf-page/i],
  ['Wix', /static\.wixstatic\.com/i],
  ['Squarespace', /static1\.squarespace\.com/i],
  ['Calendly', /assets\.calendly\.com/i],
  ['Crisp', /client\.crisp\.chat/i],
  ['Freshdesk', /freshdesk|freshworks/i],
  ['LinkedIn Insight', /snap\.licdn\.com/i],
  ['Meta Pixel', /connect\.facebook\.net/i],
];
/** Tools a page's HTML shows signs of. */
function detectTools(html) { return TOOLS.filter(([, re]) => re.test(html)).map(([n]) => n); }
async function siteTools(f, domain) {
  const html = await request(f, `https://${domain}/`, { label: domain, tries: 1, raw: true, headers: { Accept: 'text/html', 'User-Agent': 'Tipoff (checks which tools a site uses, once a week)' } });
  return detectTools(String(html).slice(0, 2e6));
}

/* ------------------------------------------------------------------- contacts */
/** People at a company from Hunter's Domain Search, with your own key. departments like ['finance', 'executive']. */
async function hunter(f, key, domain, { departments = [], seniority = ['senior', 'executive'], limit = 10 } = {}) {
  const q = new URLSearchParams({ domain, limit: String(limit), type: 'personal' });
  if (departments.length) q.set('department', departments.join(','));
  if (seniority.length) q.set('seniority', seniority.join(','));
  const data = await request(f, `https://api.hunter.io/v2/domain-search?${q}`, { headers: { 'X-API-KEY': key }, label: 'Hunter', tries: 2, explain: (s) => (s === 401 ? 'Hunter didn\'t accept your API key. Check it under Settings.' : s === 429 ? 'Hunter says you\'ve used your searches for now.' : '') });
  return (data?.data?.emails ?? []).map((e) => ({ name: [e.first_name, e.last_name].filter(Boolean).join(' '), title: e.position ?? '', email: e.value, confidence: e.confidence ?? null, verified: e.verification?.status === 'valid', linkedin: e.linkedin ?? '' }));
}

return { BOARD_NAMES, jobs, parseFeed, feed, newsSignal, TOOLS, detectTools, siteTools, hunter };
})();
mods["core"] = (function () {
// Tipoff: watches a list of companies in one niche for signs they're ready to buy (new roles on
// their job board, funding or a new leader in the news, a tool added to or dropped from their
// website) and gives you a short feed of who to contact this week, with the reason and the
// people. It finds; you do the outreach, in your own tools. Nothing is emailed by Tipoff.
// Also the dashboard's routes, shared by the server and the demo.
const { newId, newSecret, sealer, hmacHex } = mods["crypto"];
const { InputError } = mods["store"];
const { cleanEmail, parseCsv } = mods["contacts"];
const { local, validZone } = mods["when"];
const { jobs: boardJobs, feed: readFeed, newsSignal, siteTools, hunter, BOARD_NAMES, TOOLS } = mods["sources"];

const clean = (s, max = 200) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const list = (v, max = 50) => (Array.isArray(v) ? v : String(v ?? '').split(/[\n,]/)).map((x) => clean(x, 120)).filter(Boolean).slice(0, max);
const DAY = 864e5;
const DOMAIN = /^(?=.{3,200}$)([a-z0-9-]+\.)+[a-z]{2,}$/;
const KINDS = { hiring: 'Hiring', funding: 'Funding', leader: 'New leader', tool: 'Tool change', other: 'Other' };
const STATES = { new: 'New', sent: 'Sent to CRM', contacted: 'Contacted', snoozed: 'Snoozed', dismissed: 'Not a fit' };

/** "northwind.com" from "https://www.Northwind.com/about". */
function cleanDomain(v) {
  const d = String(v ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/?#].*$/, '');
  if (!d) return '';
  return DOMAIN.test(d) ? d : null;
}

class Tipoff {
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
async function dashboard(t, method, path, b = {}) {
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

return { KINDS, STATES, cleanDomain, Tipoff, dashboard };
})();
mods["sim"] = (function () {
// A made-up agency selling to finance teams, its watch list and a few weeks of signals, for the
// demo and the tests. The job boards, news feed and websites are pretend too: fakeFetch answers
// as they would. Every company, person and address here is invented.

const DEMO_NOW = Date.parse('2026-12-16T15:30:00Z');
const D = (iso) => Date.parse(iso);

const COMPANIES = [
  { name: 'Northwind Ledger', domain: 'northwindledger.example', industry: 'Fintech', size: '84', greenhouse: 'northwindledger' },
  { name: 'Quarry Analytics', domain: 'quarryanalytics.example', industry: 'Data platform', size: '140', lever: 'quarry' },
  { name: 'Bellmont Health', domain: 'bellmonthealth.example', industry: 'Clinics', size: '60' },
  { name: 'Copperline Logistics', domain: 'copperline.example', industry: 'Logistics software', size: '52' },
  { name: 'Aldergate Systems', domain: 'aldergate.example', industry: 'Software', size: '180', ashby: 'aldergate' },
  { name: 'Fernway', domain: 'fernway.example', industry: 'Marketplace', size: '95', greenhouse: 'fernway' },
  { name: 'Harbor & Pine', domain: 'harborpine.example', industry: 'Retail software', size: '35' },
  { name: 'Lumen Freight', domain: 'lumenfreight.example', industry: 'Freight', size: '210' },
];

const PEOPLE = {
  'northwindledger.example': [['Priya', 'Menon', 'VP Finance', 'valid'], ['Dan', 'Lowry', 'Controller', 'valid'], ['Sam', 'Reyes', 'Account Executive', 'valid']],
  'quarryanalytics.example': [['Amara', 'Kole', 'COO', 'valid'], ['Jon', 'Sato', 'Head of Finance', 'valid']],
  'bellmonthealth.example': [['Rosa', 'Hale', 'Operations Director', 'valid'], ['Tom', 'Baird', 'Finance Manager', 'accept_all']],
  'copperline.example': [['Lena', 'Wu', 'VP Finance', 'valid'], ['Marc', 'Ortiz', 'FP&A Lead', 'valid']],
};

// What the pretend world looks like at a time t.
function world(t) {
  const jobs = {
    'greenhouse:northwindledger': [
      { id: 101, title: 'Software Engineer', updated_at: '2026-10-01T12:00:00Z' },
      ...(t >= D('2026-12-14T00:00:00Z') ? [{ id: 140, title: 'Accounts Payable Specialist', updated_at: '2026-12-14T14:00:00Z' }, { id: 141, title: 'Senior Accountant, Reconciliation', updated_at: '2026-12-14T14:05:00Z' }, { id: 142, title: 'Finance Operations Analyst', updated_at: '2026-12-14T14:10:00Z' }] : []),
    ],
    'lever:quarry': [{ id: 'q1', text: 'Data Engineer', createdAt: D('2026-11-02T10:00:00Z') }],
    'ashby:aldergate': [
      { title: 'Product Designer', publishedAt: '2026-09-12T10:00:00Z', jobUrl: 'https://jobs.ashbyhq.example/aldergate/1' },
      ...(t >= D('2026-12-16T09:00:00Z') ? [{ title: 'Controller', publishedAt: '2026-12-16T09:00:00Z', jobUrl: 'https://jobs.ashbyhq.example/aldergate/7' }] : []),
    ],
    'greenhouse:fernway': [
      { id: 7, title: 'Sales Manager', updated_at: '2026-08-01T12:00:00Z' },
      ...(t >= D('2026-11-24T00:00:00Z') ? [{ id: 9, title: 'Assistant Controller', updated_at: '2026-11-24T15:00:00Z' }] : []),
    ],
  };
  const news = [
    ...(t >= D('2026-12-11T00:00:00Z') ? [{ title: 'Copperline Logistics appoints Lena Wu as VP Finance', summary: 'Copperline Logistics has named Lena Wu its first VP of Finance, as the company prepares for its next stage of growth.', link: 'https://news.example/copperline-vp-finance', date: 'Thu, 11 Dec 2026 15:00:00 GMT' }] : []),
    ...(t >= D('2026-12-14T00:00:00Z') ? [{ title: 'Quarry Analytics raises $18M Series A', summary: 'Quarry Analytics, a data platform for retailers, has raised an $18 million Series A to grow its team.', link: 'https://news.example/quarry-series-a', date: 'Mon, 14 Dec 2026 13:00:00 GMT' }] : []),
    { title: 'Five trends in finance software for 2027', summary: 'Analysts expect more teams to automate month-end close.', link: 'https://news.example/trends-2027', date: 'Mon, 01 Dec 2026 09:00:00 GMT' },
  ];
  const sites = {
    'bellmonthealth.example': t >= D('2026-12-10T00:00:00Z') ? '<script src="https://js.stripe.com/v3"></script><script src="https://js.hs-scripts.com/1.js"></script>' : '<script src="https://js.chargebee.com/v2/chargebee.js"></script><script src="https://js.hs-scripts.com/1.js"></script>',
  };
  return { jobs, news, sites };
}

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
/** Answers like Greenhouse, Lever, Ashby, a news feed, websites and Hunter would, at the clock's time. */
function fakeFetch(clock) {
  return async (url, opts = {}) => {
    const u = new URL(url);
    const w = world(clock.t);
    let m;
    if ((m = /^\/v1\/boards\/([^/]+)\/jobs$/.exec(u.pathname)) && u.hostname === 'boards-api.greenhouse.io') { const j = w.jobs[`greenhouse:${m[1]}`]; return j ? json({ jobs: j.map((x) => ({ ...x, absolute_url: `https://boards.greenhouse.example/${m[1]}/jobs/${x.id}`, location: { name: 'Remote' } })) }) : json({ status: 404 }, 404); }
    if ((m = /^\/v0\/postings\/([^/]+)$/.exec(u.pathname)) && u.hostname === 'api.lever.co') { const j = w.jobs[`lever:${m[1]}`]; return j ? json(j.map((x) => ({ ...x, hostedUrl: `https://jobs.lever.example/${m[1]}/${x.id}`, categories: { team: 'Engineering' } }))) : json({ ok: false }, 404); }
    if ((m = /^\/posting-api\/job-board\/([^/]+)$/.exec(u.pathname)) && u.hostname === 'api.ashbyhq.com') { const j = w.jobs[`ashby:${m[1]}`]; return j ? json({ jobs: j.map((x) => ({ ...x, isListed: true, department: 'Finance' })) }) : json({}, 404); }
    if (u.hostname === 'news.example') return new Response(`<?xml version="1.0"?><rss version="2.0"><channel><title>Funding and people</title>${w.news.map((n) => `<item><title>${n.title}</title><link>${n.link}</link><description><![CDATA[${n.summary}]]></description><pubDate>${n.date}</pubDate></item>`).join('')}</channel></rss>`, { headers: { 'Content-Type': 'application/rss+xml' } });
    if (u.hostname === 'api.hunter.io') {
      const d = u.searchParams.get('domain');
      return json({ data: { domain: d, emails: (PEOPLE[d] ?? []).map(([f, l, p, v]) => ({ value: `${f.toLowerCase()}.${l.toLowerCase()}@${d}`, first_name: f, last_name: l, position: p, confidence: v === 'valid' ? 96 : 71, verification: { status: v } })) }, meta: { results: (PEOPLE[d] ?? []).length } });
    }
    if (COMPANIES.some((c) => c.domain === u.hostname)) return new Response(`<!doctype html><html><head>${w.sites[u.hostname] ?? '<script src="https://www.googletagmanager.com/gtag/js"></script>'}</head><body>Welcome</body></html>`, { headers: { 'Content-Type': 'text/html' } });
    return new Response('not found', { status: 404 });
  };
}

/** Fills a Tipoff with the demo agency's list, and checks it over a few weeks. clock.t is moved as things happen. */
async function demoSetup(t, clock) {
  const start = clock.t;
  t.fetch = fakeFetch(clock);
  t.wait = async () => {};
  clock.t = D('2026-11-18T14:00:00Z');
  Object.assign(t.settings, { niche: 'Finance teams, 20 to 200 staff', tz: 'America/New_York', feeds: ['https://news.example/funding-and-people.xml'], hunter: { key: await t.seal('demo-hunter-key') }, dnc: ['lumenfreight.example'] });
  t.settings.webhook = { url: 'https://hooks.example/tipoff', secret: await t.seal('demo-secret') };
  for (const c of COMPANIES) t.saveCompany(c);
  // The first look sets what's normal for each company; later looks find what changed.
  for (const iso of ['2026-11-18T14:00:00Z', '2026-11-25T14:00:00Z', '2026-12-02T14:00:00Z', '2026-12-08T14:00:00Z', '2026-12-11T16:00:00Z', '2026-12-14T16:00:00Z', '2026-12-15T08:00:00Z']) { clock.t = D(iso); await t.tick(); }
  for (const c of t.data.companies.filter((x) => ['northwindledger.example', 'quarryanalytics.example', 'bellmonthealth.example', 'copperline.example'].includes(x.domain))) await t.findContacts(c.id);
  const by = (d) => t.data.companies.find((c) => c.domain === d);
  t.setState(by('harborpine.example').id, { state: 'snoozed', days: 30 });
  t.setState(by('lumenfreight.example').id, { state: 'dismissed' });
  clock.t = D('2026-12-15T17:20:00Z');
  await t.sendToCrm(by('fernway.example').id);
  clock.t = start;
  return {};
}

return { DEMO_NOW, fakeFetch, demoSetup };
})();
window.TipoffEngine = mods;
})();
