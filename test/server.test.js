import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer, staticFile } from '../server.mjs';
import { NOW } from './helpers.js';

test('sign-in, a company, a signal from another tool, the feed and its CSV', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tipoff-'));
  const server = await createServer({ env: { TIPOFF_PASSWORD: 'correct horse' }, dataDir: dir, log: () => {}, now: () => NOW, fetch: async () => new Response('nope', { status: 404 }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const call = async (method, p, body, headers = {}) => {
    const res = await fetch(base + p, { method, headers: { 'X-Tipoff': '1', ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  try {
    assert.equal((await call('GET', '/api/state')).status, 401);
    assert.equal((await call('POST', '/api/login', { password: 'correct horse' })).status, 200);
    const key = (await call('GET', '/api/state')).data.settings.apiKey;
    assert.match(key, /^tp_/);
    assert.equal((await call('POST', '/api/companies', { name: 'Acme', domain: 'acme.example' })).status, 200);
    assert.equal((await call('POST', '/api/v1/signals', { domain: 'acme.example', kind: 'funding', title: 'Acme raised a seed round' }, { Authorization: 'Bearer nope' })).status, 401);
    const r = await call('POST', '/api/v1/signals', { signals: [{ domain: 'https://www.acme.example', kind: 'funding', title: 'Acme raised a seed round', id: 'x1' }, { domain: 'acme.example', kind: 'funding', title: 'Acme raised a seed round', id: 'x1' }, { domain: 'nobody.example', title: 'x' }] }, { Authorization: `Bearer ${key}` });
    assert.deepEqual(r.data.results.map((x) => !!x.ok), [true, true, false]);
    assert.equal(r.data.results[1].duplicate, true);
    const st = await call('GET', '/api/state');
    assert.equal(st.data.feed[0].name, 'Acme');
    assert.equal(st.data.feed[0].why.title, 'Acme raised a seed round');
    const csv = await call('GET', '/api/feed.csv');
    assert.match(csv.data.csv, /Acme,acme\.example,Acme raised a seed round/);
    const s = await call('POST', '/api/settings', { hunter: { key: 'hunter-secret-key' }, webhook: { url: 'https://hooks.example/x' } });
    assert.equal(s.data.hunter.key, true);
    assert.match(s.data.webhook.secret, /^[A-Za-z0-9_-]{32}$/);
    assert.ok(!JSON.stringify((await call('GET', '/api/state')).data).includes('hunter-secret-key'));
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('static files stay inside site/', () => {
  assert.equal(staticFile('/../server.mjs'), null);
  assert.equal(staticFile('/app/../../package.json'), null);
});

test('a wrong TIPOFF_SECRET is refused at start, not later', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tipoff-'));
  try {
    const a = await createServer({ env: { TIPOFF_SECRET: 'one-secret-that-is-long-enough-1234' }, dataDir: dir, log: () => {} });
    await a.tp.saveSettings({ hunter: { key: 'k' } });
    a.store.flush();
    await new Promise((r) => a.close(r));
    await assert.rejects(createServer({ env: { TIPOFF_SECRET: 'another-secret-that-is-long-enough-99' }, dataDir: dir, log: () => {} }), /TIPOFF_SECRET/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
