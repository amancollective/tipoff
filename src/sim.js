// A made-up agency selling to finance teams, its watch list and a few weeks of signals, for the
// demo and the tests. The job boards, news feed and websites are pretend too: fakeFetch answers
// as they would. Every company, person and address here is invented.

export const DEMO_NOW = Date.parse('2026-12-16T15:30:00Z');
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
export function fakeFetch(clock) {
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
export async function demoSetup(t, clock) {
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
