<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/tipoff-logo-on-dark.svg">
    <img src="assets/brand/tipoff-logo.svg" alt="Tipoff" width="200">
  </picture>
</p>

<p align="center"><b>Contact companies the week they need you.</b><br>For founders and agencies selling to one niche. Tipoff watches your list of companies for new roles, funding, new leaders and tool changes, and gives you a short feed of who to contact this week, why, and the people to reach. You host it.</p>

<p align="center">
  <a href="https://amancollective.github.io/tipoff/app/"><b>Try the demo</b></a> ·
  <a href="#install-it">Install it</a> ·
  <a href="#set-it-up">Set it up</a> ·
  <a href="#what-it-wont-do">What it won't do</a>
</p>

![Tipoff's feed for a made-up agency selling to finance teams: 5 companies with a reason to talk. First is Quarry Analytics, which raised an $18M Series A, with Jon Sato, Head of Finance, and Amara Kole, COO. Next is Bellmont Health, which stopped using Chargebee.](docs/example.png)

## What it does

A list of 10,000 companies isn't a pipeline. Most have no reason to talk to you this month. Tipoff watches a list you choose and tells you which ones just got one:

1. **Hiring.** Once a day, each company's job board on [Greenhouse](https://www.greenhouse.com), [Lever](https://www.lever.co) or [Ashby](https://www.ashbyhq.com) (their public job APIs, no key needed). New roles whose title contains your words, such as "accounts payable" or "controller", are a signal: the team is stretched, or growing.
2. **Funding and new leaders.** Every hour, the RSS or Atom news feeds you add. An entry that names a company on your list and talks about a round ("raises", "Series A", "seed round") or a new leader ("appoints… VP Finance") is a signal.
3. **Tool changes.** Once a week, each company's home page. When a tool you watch (HubSpot, Salesforce, Stripe, Chargebee, Intercom, Zendesk and 16 others) appears or goes, that's a signal: a team changing tools is often looking at the rest.
4. **Your other tools.** Signals from Zapier, Clay or a script, through a small API.
5. **This week's feed.** Companies with signals in the last 30 days (or what you set), strongest first. Each shows the reason with a link to where it came from, its other signals, and the people to reach.
6. **The people.** With your own [Hunter](https://hunter.io) API key, Tipoff finds people at the company in the departments you choose and ranks them by the job titles you want. Or add people yourself.
7. **Into your CRM.** **Send to CRM** posts the company, the reasons and the people to a webhook (Zapier, Make, n8n or your CRM's own), signed so you can check it came from Tipoff. Or download the feed as a CSV. Then mark it contacted, snooze it, or take it off as not a fit.

**Tested how.** Reading each job board's answer, finding new roles (and not counting what was already there on the first look), RSS and Atom feeds, matching news to companies, spotting tools on a page, Hunter's answer, the ranking, do-not-contact, the CSV, the signed webhook, the signals API and imports are tested in [test/](test/), against pretend job boards, news and websites. **It hasn't been run against the live services yet.** Please [open an issue](https://github.com/amancollective/tipoff/issues) with what you find.

[Try the demo](https://amancollective.github.io/tipoff/app/). It runs the real code in your browser, with a made-up agency selling to finance teams, a list of eight companies and a few weeks of signals. Press **Check now**: one company posted a role today. Nothing is sent.

## Install it

You need [Node.js](https://nodejs.org) 22 or newer. There's nothing to install from npm.

```bash
git clone https://github.com/amancollective/tipoff.git
cd tipoff
npm start
```

Open [http://localhost:8080](http://localhost:8080). Without a password, the dashboard only answers on that computer.

**On Render:** fork this repository, then in [Render](https://render.com) choose **New**, then **Blueprint**, and pick your fork. Your companies, signals and people are kept on a disk, which needs one of Render's paid plans. Sign in with the `TIPOFF_PASSWORD` that Render made for you, under **Environment**.

**With Docker:**

```bash
docker build -t tipoff .
docker run -d -p 8080:8080 -v tipoff-data:/data \
  -e TIPOFF_PASSWORD='choose-a-long-password' \
  tipoff
```

## Set it up

1. **Your niche** under **Settings**: a name, the job titles of the people you sell to (best first), the words in job titles that mean a company needs you, and which website tools to watch.
2. **Your companies** under **Companies**, one by one or as a CSV with `name` and `domain`, and `greenhouse`, `lever` or `ashby` where they use one. The board name is in the address of the company's careers page: `boards.greenhouse.io/northwind`, `jobs.lever.co/northwind` or `jobs.ashbyhq.com/northwind`.
3. **News feeds:** any RSS or Atom feed. Funding news for your industry, trade press, or a news search feed for your niche all work.
4. **Hunter (optional):** your API key from hunter.io, and the departments to search (such as finance and executive). Each search uses your Hunter credits.
5. **Your CRM (optional):** a webhook address. Each send is a JSON POST, with the header `X-Tipoff-Signature: t=<unix time>,v1=<hex HMAC-SHA256 of "<time>.<body>">` signed with the secret shown under **Settings**.
6. **Do not contact:** emails and domains that must never show up.

The first look at a company sets what's normal: roles already open (unless posted in the last 30 days) and tools already on the site aren't signals. After that, only changes are.

**Signals from your other tools:**

```bash
curl -X POST https://<your Tipoff>/api/v1/signals \
  -H "Authorization: Bearer $TIPOFF_KEY" \
  -H "Content-Type: application/json" \
  -d '{"domain": "northwind.com", "kind": "funding", "title": "Raised a Series A", "url": "https://...", "id": "your-own-id"}'
```

`kind` is `hiring`, `funding`, `leader`, `tool` or `other`. Send `{"signals": [...]}` for up to 200 at once. The same `id` twice is ignored.

## What it won't do

- **It doesn't contact anyone.** No email, no LinkedIn, no texts. It finds who and why; you reach out in your own tools.
- **It doesn't buy or scrape contact data.** People come from your own Hunter account or from you.
- **It only reads public pages and feeds:** public job board APIs, the feeds you add, and each company's home page, once a week.

**Before you reach out,** check the rules where you and they are. Cold email to businesses is allowed in many places with conditions (in the US, CAN-SPAM; in Canada, CASL needs consent in most cases; in the EU and UK, GDPR and e-privacy rules apply to people's work emails). Keep your do-not-contact list up to date; Tipoff keeps everyone on it out of the feed, the CSV and every send.

## Settings

| Setting | What it does |
| --- | --- |
| `TIPOFF_PASSWORD` | Your dashboard password. Needed on any server. |
| `TIPOFF_SECRET` | Optional. Encrypts your Hunter key and webhook secret, and signs sign-ins. Without it Tipoff makes one and keeps it in the data folder. |
| `TIPOFF_DATA_DIR` | Where everything is kept. Default `./data`. |
| `TIPOFF_TRUST_PROXY` | Set to `1` behind a proxy such as Render's. |
| `PORT`, `HOST` | Where to listen. Default `127.0.0.1:8080`; use `HOST=0.0.0.0` on a server. |

**What's kept.** In the data folder, `tipoff.json` holds your companies, signals, people (names, titles, work emails) and settings, with your Hunter key and webhook secret encrypted. It's personal data about the people you list, so keep it private and delete people you no longer need.

## Making changes

```bash
npm test        # job boards, news, websites, the feed and the webhook
npm run build   # copy src/ into the demo after you change it
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Want help?

Tipoff is made by **Aman Dudeja**. To get it set up for your niche, get in touch at **[amandudeja.com](https://amandudeja.com)**.

## Licence

Tipoff is released under the [GNU Affero General Public Licence, version 3](LICENSE). If you offer a changed version to others as a service, you must share your changes under the same licence.

The fonts are under the SIL Open Font Licence (see [site/fonts](site/fonts/README.md)). The demo's companies, people and news are made up. Greenhouse, Lever, Ashby and Hunter are trademarks of their owners; Tipoff isn't made by or connected with any of them. The Tipoff name and logo identify this project; see [docs/brand.md](docs/brand.md) for how to use them.

## Contributing

Bug reports, ideas and fixes are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).
