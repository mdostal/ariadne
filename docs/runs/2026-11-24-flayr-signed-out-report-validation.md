# flayr.social signed out, desktop: report validation (2026-11-24, PANT-1390)

A small run to put `ariadne report` through real data while the signed-in dev crawls wait on
credentials (docs/auth.md, "The sign-up bot check"). It is not the PANT-1390 report: the six main
flows are signed-in flows, and none of them can be reached signed out.

- Snapshot `flayr-signed-out-desktop-20261124T100034Z`, 40 states, 213 edges, stopped on the
  480 s limit at depth 2. Host load was 9.7 to 13.8 before each step (limit 30); one browser, 1 s
  between actions, every request guard on.
- Report: [docs/reports/2026-11-24-flayr-signed-out-validation.md](../reports/2026-11-24-flayr-signed-out-validation.md)
  (and the self-contained `.html` next to it). It uses the dev-trial config's epics, so help-center
  routes count toward FFE-1637.

```sh
npx tsx src/cli.ts crawl --config configs/flayr-signed-out.json --viewport desktop --max-states 40 --max-depth 2 --time-limit 480
npx tsx src/cli.ts measure --config configs/flayr-signed-out.json runs/<id> --top 10
npx tsx src/cli.ts report --config configs/flayr-dev-trial.json --html docs/reports/<f>.html --md docs/reports/<f>.md runs/<id>=signed-out
```

What it found:

- **A crawler bug, fixed in this PR.** After any click on `/ai-setup`, the page asks "leave
  site?" (`beforeunload`). The crawler dismissed every dialog, and dismissing `beforeunload`
  cancels the navigation, so every later load failed with `net::ERR_ABORTED` and the crawl threw
  after 2 states. It now accepts `beforeunload` (leaving submits nothing) and keeps dismissing
  other dialogs. A state whose URL will not load no longer ends the crawl.
- **Signed-out flows:** "see pricing" takes 2 steps (shortest and typical agree). "start sign-up
  from pricing" and "learn Post Studio" were not reached inside depth 2.
- **Heaviest screens:** `/` (score 49.3: 109 controls, 2,281 words), `/docs/ai-assistants`
  (43.5: 3,722 words) and `/pricing` (35.9: 2,012 words). The help-center pages score 33 to 38.
