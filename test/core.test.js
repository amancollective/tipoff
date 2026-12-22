import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demo, NOW } from './helpers.js';
import { parseFeed, newsSignal, detectTools, jobs } from '../src/sources.js';
import { cleanDomain } from '../src/core.js';
import { fakeFetch } from '../src/sim.js';

test('news: RSS and Atom entries; funding and new leaders, only for companies named in them', () => {
  const rss = parseFeed('<rss><channel><item><title>Acme raises $5M seed round</title><link>https://n.example/1</link><description><![CDATA[<p>Acme &amp; friends</p>]]></description><pubDate>Mon, 14 Dec 2026 13:00:00 GMT</pubDate></item></channel></rss>');
  assert.deepEqual(rss, [{ title: 'Acme raises $5M seed round', summary: 'Acme & friends', url: 'https://n.example/1', at: '2026-12-14T13:00:00.000Z' }]);
  const atom = parseFeed('<feed><entry><title>Beta names Jo Kim chief financial officer</title><link href="https://n.example/2"/><updated>2026-12-10T10:00:00Z</updated><summary>New CFO</summary></entry></feed>');
  assert.equal(atom[0].url, 'https://n.example/2');
  assert.equal(newsSignal(rss[0], { name: 'Acme', domain: 'acme.example' }), 'funding');
  assert.equal(newsSignal(atom[0], { name: 'Beta', domain: 'beta.example' }), 'leader');
  assert.equal(newsSignal(rss[0], { name: 'Beta', domain: 'beta.example' }), null);
  assert.equal(newsSignal({ title: 'Acme launches a new app', summary: '' }, { name: 'Acme', domain: '' }), null);
});

test('websites, domains and job boards', async () => {
  assert.deepEqual(detectTools('<script src="https://js.hs-scripts.com/1.js"></script><script src="https://js.stripe.com/v3"></script>'), ['HubSpot', 'Stripe']);
  assert.equal(cleanDomain('https://www.Northwind.com/about?x=1'), 'northwind.com');
  assert.equal(cleanDomain('not a domain'), null);
  const clock = { t: NOW };
  const f = fakeFetch(clock);
  const gh = await jobs(f, 'greenhouse', 'northwindledger');
  assert.equal(gh.length, 4);
  assert.deepEqual(Object.keys(gh[1]), ['id', 'title', 'team', 'location', 'url', 'posted']);
  assert.match(gh[1].id, /^gh:/);
  assert.equal((await jobs(f, 'ashby', 'aldergate')).at(-1).title, 'Controller');
  await assert.rejects(jobs(f, 'greenhouse', 'nobody'), /no job board called "nobody"/);
});

test('the first look sets what\'s normal; later looks find new roles, tool changes and news', async () => {
  const { t } = await demo();
  const kinds = (d) => t.data.signals.filter((s) => s.company === t.data.companies.find((c) => c.domain === d).id).map((s) => `${s.kind}: ${s.title}`).sort();
  assert.deepEqual(kinds('northwindledger.example'), ['hiring: Hiring 3 roles: Accounts Payable Specialist, Senior Accountant, Reconciliation, Finance Operations Analyst']);
  assert.deepEqual(kinds('bellmonthealth.example'), ['tool: Started using Stripe', 'tool: Stopped using Chargebee']);
  assert.deepEqual(kinds('quarryanalytics.example'), ['funding: Quarry Analytics raises $18M Series A']);
  assert.deepEqual(kinds('copperline.example'), ['leader: Copperline Logistics appoints Lena Wu as VP Finance']);
  assert.deepEqual(kinds('aldergate.example'), [], 'old roles on the first look are not signals');
  assert.ok(!t.data.signals.some((s) => /trends/.test(s.title)), 'news that names no company on the list is ignored');
});

test('the feed: ranked, with the reason and the right people first; snoozed, dismissed and do-not-contact left out', async () => {
  const { t } = await demo();
  const f = t.feed();
  assert.deepEqual(f.map((x) => x.name), ['Quarry Analytics', 'Bellmont Health', 'Northwind Ledger', 'Copperline Logistics', 'Fernway']);
  const nw = f.find((x) => x.name === 'Northwind Ledger');
  assert.equal(nw.contacts[0].name, 'Priya Menon');
  assert.equal(nw.contacts.at(-1).name, 'Sam Reyes');
  t.saveSettings({ dnc: 'priya.menon@northwindledger.example' });
  assert.ok(!t.feed().find((x) => x.name === 'Northwind Ledger').contacts.some((p) => p.name === 'Priya Menon'));
  const csv = t.feedCsv();
  assert.match(csv.split('\r\n')[0], /^company,domain,why now/);
  assert.ok(!csv.includes('priya.menon'));
  assert.ok(!csv.includes('Harbor & Pine') && !csv.includes('Lumen'));
});

test('a new role today shows up when you check', async () => {
  const { t } = await demo();
  assert.equal(await t.tick(), 1);
  assert.equal(t.feed().find((x) => x.name === 'Aldergate Systems').why.title, 'Hiring Controller');
  assert.equal(await t.tick(), 0, 'nothing twice');
});

test('send to CRM: a signed webhook with the reasons and people, then marked as sent', async () => {
  const { t, clock } = await demo();
  const calls = [];
  const base = t.fetch;
  t.fetch = async (url, opts) => { if (url.startsWith('https://hooks.example/')) { calls.push(opts); return new Response('ok'); } return base(url, opts); };
  const q = t.data.companies.find((c) => c.name === 'Quarry Analytics');
  await t.sendToCrm(q.id);
  assert.equal(q.state, 'sent');
  const body = JSON.parse(calls[0].body);
  assert.equal(body.whyNow, 'Quarry Analytics raises $18M Series A');
  assert.deepEqual(body.contacts.map((p) => p.name), ['Jon Sato', 'Amara Kole']);
  const [, ts, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(calls[0].headers['X-Tipoff-Signature']);
  const crypto = await import('node:crypto');
  assert.equal(v1, crypto.createHmac('sha256', 'demo-secret').update(`${ts}.${calls[0].body}`).digest('hex'));
  assert.equal(Number(ts), Math.floor(clock.t / 1000));
});

test('companies: import, duplicates and plain errors', async () => {
  const { t } = await demo({ setup: false });
  const r = t.importCompanies('name,domain,greenhouse\nAcme,acme.example,acme\nAcme again,https://www.acme.example/,\nNo site,,\n,missing.example,\nBad,not a domain,\n');
  assert.deepEqual(r, { added: 2, skipped: 3 });
  assert.throws(() => t.saveCompany({ name: 'X', domain: 'x.example', greenhouse: 'has spaces' }), /board name/);
  await assert.rejects(t.findContacts(t.data.companies[0].id), /Hunter API key/);
});
