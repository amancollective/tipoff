// Runs Tipoff.
//   /app/                        the dashboard: this week's feed, companies, signals and settings
//   /api/v1/signals              add a signal from another tool (Zapier, Clay, a script)
// Settings:
//   PORT, HOST                   where to listen (default 127.0.0.1:8080; set HOST=0.0.0.0 on a server)
//   TIPOFF_PASSWORD              the dashboard password (needed when not on your own computer)
//   TIPOFF_SECRET                encrypts your Hunter key and webhook secret, and signs sign-ins
//   TIPOFF_DATA_DIR              where everything is kept (default ./data)
//   TIPOFF_TRUST_PROXY           set to 1 behind a proxy such as Render's
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { fileStore, InputError } from './src/store.js';
import { Tipoff, dashboard, cleanDomain } from './src/core.js';
import { sameText, loadSecret, sessions, readCookie, sessionCookie, limiter, COOKIE } from './src/auth.js';
const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(here, 'site');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const LOOPBACK = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

export function staticFile(urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { return null; }
  if (rel.endsWith('/')) rel += 'index.html';
  const parts = rel.split('/').filter(Boolean);
  if (!parts.length || !['app', 'shared', 'fonts', 'logo.svg', 'favicon.svg', 'index.html', 'docs.css', 'example.png'].includes(parts[0])) return null;
  if (parts.some((p) => p === '..' || p.startsWith('.'))) return null;
  const file = path.join(SITE, ...parts);
  return file.startsWith(SITE + path.sep) ? file : null;
}

export async function createServer({ env = process.env, dataDir, log = console.log, now = () => Date.now(), fetch: f = globalThis.fetch } = {}) {
  const dir = dataDir ?? env.TIPOFF_DATA_DIR ?? path.join(here, 'data');
  const store = await fileStore(dir, { now });
  const password = env.TIPOFF_PASSWORD || '';
  const trustProxy = env.TIPOFF_TRUST_PROXY === '1';
  const secret = loadSecret(env, dir);
  const auth = sessions(secret, { now });
  const version = crypto.createHash('sha256').update(password).digest('hex').slice(0, 12);
  const loginLimit = limiter({ max: 10, windowMs: 15 * 60e3, now });
  const publicUrl = String(env.TIPOFF_PUBLIC_URL || '').replace(/\/$/, '');
  const tp = await Tipoff.create({ store, secret: secret.toString('base64'), now, fetch: f, log: (level, text) => { if (level !== 'ok') log(text); } });
  const sample = store.data.settings.hunter.key ?? store.data.settings.webhook.secret;
  if (sample) { try { await tp.open(sample); } catch { throw new Error('Tipoff can\'t read its saved keys with this TIPOFF_SECRET. Use the secret they were saved with, or enter your Hunter key again and make a new webhook secret.'); } }
  const apiLimit = limiter({ max: 600, windowMs: 60 * 60e3, now });
  const json = (res, status, data, extra = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
    res.end(JSON.stringify(data));
  };
  const remoteOf = (req) => (trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress : req.socket.remoteAddress);
  const signedIn = (req) => {
    const ses = auth.read(readCookie(req.headers.cookie, COOKIE));
    if (ses?.who === 'owner' && password && ses.version === version) return true;
    return !password && LOOPBACK(remoteOf(req)) && !(req.headers['x-forwarded-for'] && !trustProxy);
  };
  async function readRaw(req, max) {
    const chunks = [];
    let total = 0;
    for await (const c of req) { total += c.length; if (total > max) throw new InputError('That\'s too big.', 413); chunks.push(c); }
    return Buffer.concat(chunks);
  }
  const readJson = async (req, max = 3e6) => { const t = (await readRaw(req, max)).toString('utf8'); try { return JSON.parse(t || '{}'); } catch { throw new InputError("The request isn't valid JSON."); } };
  const readForm = async (req) => Object.fromEntries(new URLSearchParams((await readRaw(req, 20000)).toString('utf8')));

  /** Signals from your other tools: POST { domain or company, kind, title, detail, url, at }. */
  async function apiSignals(req, res, url) {
    const key = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    if (!apiLimit.take(remoteOf(req))) return json(res, 429, { error: 'Too many requests. Wait a while.' });
    if (!key || key.length !== tp.settings.apiKey.length || !sameText(key, tp.settings.apiKey)) return json(res, 401, { error: 'Send your Tipoff API key as "Authorization: Bearer <key>". It\'s under Settings.' });
    if (url.pathname !== '/api/v1/signals' || req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }); return res.end(); }
    const b = await readJson(req, 200000);
    const out = [];
    for (const s of (Array.isArray(b.signals) ? b.signals : [b]).slice(0, 200)) {
      const d = cleanDomain(s.domain);
      const c = store.data.companies.find((x) => (d && x.domain === d) || (s.company && x.name.toLowerCase() === String(s.company).toLowerCase()));
      if (!c) { out.push({ ok: false, error: 'That company isn\'t on your list.' }); continue; }
      if (!String(s.title ?? '').trim()) { out.push({ ok: false, error: 'A signal needs a title.' }); continue; }
      const at = s.at && Number.isFinite(Date.parse(s.at)) ? new Date(s.at).toISOString() : undefined;
      const sig = tp.addSignal(c, { kind: s.kind, title: s.title, detail: s.detail, url: s.url, at, source: String(s.source ?? 'API').slice(0, 40), key: s.id ? `api:${s.id}` : undefined });
      out.push(sig ? { ok: true, id: sig.id } : { ok: true, duplicate: true });
    }
    store.save();
    return json(res, 200, { results: out });
  }

  async function dash(req, res, url) {
    const method = req.method;
    const route = url.pathname.replace(/\/+$/, '');
    if (route === '/api/login' && method === 'POST') {
      if (req.headers['x-tipoff'] !== '1') return json(res, 403, { error: 'Sign in from the dashboard.' });
      if (!loginLimit.take(remoteOf(req))) return json(res, 429, { error: 'Too many tries. Wait 15 minutes and try again.' });
      const b = await readJson(req, 10000);
      if (!password || !sameText(String(b.password ?? ''), password)) return json(res, 401, { error: password ? 'That password isn\'t right.' : 'Set TIPOFF_PASSWORD to sign in from another device.' });
      return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(auth.make('owner', version), { secure: trustProxy || req.socket.encrypted, days: 30 }) });
    }
    if (route === '/api/logout' && method === 'POST') return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', {}) });
    if (!signedIn(req)) return json(res, 401, { error: 'Please sign in.' });
    if (method !== 'GET' && req.headers['x-tipoff'] !== '1') return json(res, 403, { error: 'Changes must come from the dashboard.' });
    const body = method === 'GET' ? {} : await readJson(req, 200000);
    const r = await dashboard(tp, method, route, body);
    if (r) return json(res, r.status, r.data);
    return json(res, 404, { error: 'Not found.' });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let m;
    try {
      if (url.pathname === '/health') return json(res, 200, { ok: true });
      if (url.pathname.startsWith('/api/v1/')) return await apiSignals(req, res, url);
      if (url.pathname.startsWith('/api/')) return await dash(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
      if (url.pathname === '/' || url.pathname === '/app') { res.writeHead(302, { Location: '/app/' }); return res.end(); }
      const file = staticFile(url.pathname);
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found.'); }
      const headers = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
      if (file.endsWith('.html')) headers['Content-Security-Policy'] = CSP;
      res.writeHead(200, headers);
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      const status = e instanceof InputError ? e.status : 500;
      if (status === 500) log(e);
      if (res.headersSent) return res.end();
      json(res, status, { error: status === 500 ? 'Something went wrong.' : e.message });
    }
  });
  server.on('close', () => store.flush());
  Object.assign(server, { store, tp, password });
  // Feeds every hour; each company's job boards once a day and website once a week.
  const timer = setInterval(() => tp.tick().catch((e) => log(e)), 60 * 60e3);
  timer.unref();
  const first = setTimeout(() => tp.tick().catch((e) => log(e)), 10e3);
  first.unref();
  server.on('close', () => { clearInterval(timer); clearTimeout(first); });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8080;
  let server;
  try { server = await createServer(); } catch (e) { console.error(e.message); process.exit(1); }
  server.listen(port, process.env.HOST || '127.0.0.1', () => {
    console.log(`Tipoff is running at http://localhost:${port}/app/`);
    if (!server.password) console.log('  No TIPOFF_PASSWORD set, so the dashboard only works from this computer.');

  });
  const stop = () => { server.store.flush(); process.exit(0); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
