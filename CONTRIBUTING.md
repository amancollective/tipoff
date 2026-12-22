# Contributing to Tipoff

Thanks for helping. Tipoff tells people who to contact and why. Changes that keep its reasons honest (every signal links to where it came from), respect the people it lists (do-not-contact means never) and keep it simple to run are the easiest to accept.

## Before you start

- **Bugs:** open an issue with the "Something's broken" form. Say what you did, what you expected and what you saw.
- **Ideas:** open an issue with the "Idea" form before writing code, so we can agree on the shape first.
- **Small fixes** (typos, docs, a clear bug) can go straight to a pull request.

## Working on the code

You need [Node.js](https://nodejs.org) 22 or newer. There's nothing to install from npm: Tipoff uses only what comes with Node.

```bash
npm run dev     # the dashboard at http://localhost:8080
npm test        # job boards, news, websites, the feed and the webhook
npm run build   # after changing src/, copy it into the demo
```

How it fits together:

| Path | What it does |
| --- | --- |
| `server.mjs` | The HTTP routes: the dashboard and the API for signals from your other tools. |
| `src/sources.js` | Job boards (Greenhouse, Lever, Ashby), news feeds, websites and Hunter. |
| `src/core.js` | Companies, signals, people, the feed, the CSV, the webhook and the dashboard's routes. |
| `src/sim.js` | A made-up watch list, with pretend job boards, news and websites, for the demo and the tests. |
| `site/app/` | The dashboard. Also the demo. |
| `test/` | Tests using Node's built-in test runner. |

## Guidelines

- **Every signal shows where it came from**, with a link, so the reason to reach out can be checked.
- **Tipoff finds; people reach out.** It doesn't send email or connect to LinkedIn, and changes that make it do so won't be accepted.
- **Do not contact means never:** not in the feed, the CSV or a webhook.
- **No dependencies.** Tipoff uses only Node.
- **Plain language.** Messages and docs are read by people who aren't developers. Say what to do, not what went wrong inside.
- Add or update tests with your change, and run `npm test` before opening a pull request.

## Pull requests

Keep each one to a single change, describe what someone would see before and after, and add a screenshot for anything visual.

By contributing, you agree that your contribution is licensed under the [GNU Affero General Public Licence, version 3](LICENSE).

## Be kind

Assume good intent, keep feedback about the work, and help newcomers. Harassment of any kind isn't welcome here.
