// Where buying signals come from. Each source is public or uses your own key:
//   - Job boards: Greenhouse, Lever and Ashby publish every company's open roles as JSON.
//   - News feeds: any RSS or Atom feed you add, read for funding and new leaders.
//   - Websites: a company's home page, read for the tools it uses.
//   - Hunter (optional, your own key): people at a company, for who to contact.
// Each function takes fetch, so the tests and the demo can pass a pretend one.
import { request } from './http.js';

/* ------------------------------------------------------------------ job boards */
const BOARDS = {
  greenhouse: (t) => `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(t)}/jobs`,
  lever: (t) => `https://api.lever.co/v0/postings/${encodeURIComponent(t)}?mode=json`,
  ashby: (t) => `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(t)}`,
};
export const BOARD_NAMES = { greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby' };

/** A company's open roles on one job board, as [{ id, title, team, location, url, posted }]. */
export async function jobs(f, board, token) {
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
export function parseFeed(xml) {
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
export async function feed(f, url) { return parseFeed(await request(f, url, { label: 'The news feed', tries: 2, raw: true, headers: { Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' } })); }

const FUNDING = /\b(raises?|raised|funding|series [a-e]\b|seed round|pre-seed|investment led by|backed by|closes \$|secures \$)/i;
const LEADER = /\b(appoints?|appointed|names|named|hires|hired|joins as|welcomes|promoted to)\b[^.]{0,80}\b(chief|cfo|ceo|cto|coo|cro|vp|vice president|head of|director)\b/i;
/** What kind of signal a news entry is for a company, or null. */
export function newsSignal(entry, company) {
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
export const TOOLS = [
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
export function detectTools(html) { return TOOLS.filter(([, re]) => re.test(html)).map(([n]) => n); }
export async function siteTools(f, domain) {
  const html = await request(f, `https://${domain}/`, { label: domain, tries: 1, raw: true, headers: { Accept: 'text/html', 'User-Agent': 'Tipoff (checks which tools a site uses, once a week)' } });
  return detectTools(String(html).slice(0, 2e6));
}

/* ------------------------------------------------------------------- contacts */
/** People at a company from Hunter's Domain Search, with your own key. departments like ['finance', 'executive']. */
export async function hunter(f, key, domain, { departments = [], seniority = ['senior', 'executive'], limit = 10 } = {}) {
  const q = new URLSearchParams({ domain, limit: String(limit), type: 'personal' });
  if (departments.length) q.set('department', departments.join(','));
  if (seniority.length) q.set('seniority', seniority.join(','));
  const data = await request(f, `https://api.hunter.io/v2/domain-search?${q}`, { headers: { 'X-API-KEY': key }, label: 'Hunter', tries: 2, explain: (s) => (s === 401 ? 'Hunter didn\'t accept your API key. Check it under Settings.' : s === 429 ? 'Hunter says you\'ve used your searches for now.' : '') });
  return (data?.data?.emails ?? []).map((e) => ({ name: [e.first_name, e.last_name].filter(Boolean).join(' '), title: e.position ?? '', email: e.value, confidence: e.confidence ?? null, verified: e.verification?.status === 'valid', linkedin: e.linkedin ?? '' }));
}
