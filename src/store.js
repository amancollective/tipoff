// Your settings, companies, signals and contacts, kept in one JSON file (or in memory, for the
// demo). Your Hunter key and webhook secret are kept encrypted.

export class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export const defaultSettings = () => ({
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

export class Store {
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
export async function fileStore(dir, opts = {}) {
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
