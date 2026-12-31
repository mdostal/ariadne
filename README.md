<p align="center">
  <img src="docs/assets/ariadne-lockup.svg" alt="Ariadne" width="280">
</p>

<p align="center">
  <strong>Map every screen of a web app, measure how complex each one is, and show the way through it.</strong>
</p>

<p align="center">
  <a href="https://github.com/mdostal/ariadne/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/mdostal/ariadne/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="MIT licence" src="https://img.shields.io/badge/licence-MIT-932c66"></a>
  <a href="https://github.com/mdostal/ariadne/releases"><img alt="Release" src="https://img.shields.io/github/v/release/mdostal/ariadne?color=932c66"></a>
  <a href="https://mdostal.github.io/ariadne/"><img alt="Docs" src="https://img.shields.io/badge/docs-mdostal.github.io%2Fariadne-1e2225"></a>
</p>

Ariadne gave Theseus a thread to find his way through the labyrinth. This tool does the same for
an app's UI. It crawls a running web app the way real users of each role would, at desktop, tablet
and phone sizes. It records every screen state, every action that leads from one to the next, and
where each control sits. It then scores each screen and each key flow, and shows which ones are too
heavy and why.

![Ariadne's review UI: the inbox of crawls, jobs and scores that need attention](docs/assets/screens/inbox-desktop.png)

## What it does

| | |
|---|---|
| **Map** | A Playwright crawler explores the app per role and viewport and records a state graph: screens as nodes, actions as edges, every control's role, name, selector and position. It is read-only by default ([safety](#safe-by-default)). |
| **Measure** | Each screen gets a 0–100 complexity score built from controls, words, sections, fields, depth and dialogs, plus contrast in light and dark, overflow, target size and axe checks. Each flow gets steps, clicks, typing, screens and a predicted time from two engines (KLM/Fitts and Cogulator). |
| **Chart** | Draws the whole app as one graph, coloured by complexity, with the main flows highlighted. Filter it with questions like "screens with 100+ controls", "flows over 10 steps" or "dead ends". |
| **Guide** | Answers "how do I…" with the shortest route from the current screen. It highlights the next control on the live page and is exposed over HTTP and MCP, so agents and in-app help use the same map. |
| **Diff** | Re-crawls after a release and reports what got simpler or more complex, which flows got longer, and any new contrast failures or dead ends. |
| **Parity and forecast** | Before a redesign ships, checks that no feature was lost and forecasts the scores the change should reach, then compares the new crawl against that forecast. |

It also has a local **review UI** (Next.js, loopback only) for crawl sets, jobs, flows, the app
graph and quality findings. It works at phone width too.

<p align="center">
  <img src="docs/assets/screens/graph-desktop.png" alt="The app graph of a crawled app, with its legend and state list" width="64%">
  &nbsp;
  <img src="docs/assets/screens/inbox-phone.png" alt="The inbox at phone width" width="26%">
</p>

## It judged its own UI, then rebuilt it

Before this release we pointed Ariadne at itself. Each of three passes went the same way:

1. Crawl its own UI at 1440, 720 and 390 px and score it.
2. Draw three designs and have a simulated panel of 30 judges pick one.
3. Build the winner.
4. Measure again with the same crawl, then check with `ariadne parity` that nothing was lost.

| Measured with the same crawl | Before | After pass 3 |
|---|---|---|
| Heavy screens at desktop width | 20 | 1 |
| Phone screens wider than the viewport | 66 | 0 |
| Tap targets below 24 px on a phone | 528 | 0 |
| Fixed header height on a phone | 201 px | 49 px |
| Features lost | | 0 |

The full story, including what went wrong, is at
**[mdostal.github.io/ariadne/story](https://mdostal.github.io/ariadne/story/)**. The judges are
simulated personas, so read their verdicts as directional rather than as user research.

## Quick start

You need Node 24 or later, git, and a Linux or macOS machine. Chromium comes from Playwright.

```sh
git clone https://github.com/mdostal/ariadne.git && cd ariadne
npm ci
npx playwright install chromium
npm run demo        # crawls a bundled sample app at desktop and phone size, scores it, builds the chart
```

`npm run demo` starts the fixture app that the test suite uses, on 127.0.0.1 only, so nothing
leaves your machine. It prints the path of the chart, which is a static page you can open from
disk. It takes about two minutes on an idle machine.

### Crawl your own app

A config needs three keys. Everything else has a safe default.

```json
{
  "target": "my-app",
  "startUrl": "http://localhost:3000/",
  "role": { "name": "signed-out" }
}
```

```sh
npx ariadne crawl --config my-app.json --viewports desktop,tablet,mobile   # one crawl set, one snapshot per viewport
npx ariadne probe --base http://127.0.0.1:3000 --routes /,/pricing --out probe/   # overflow, motion and navigation, no product names in the command
npx ariadne measure <set-id>                                                 # scores every screen and flow
npx ariadne chart runs/<desktop-snapshot> runs/<mobile-snapshot> --out chart/ --config my-app.json
npx ariadne guide route --config my-app.json runs/<snapshot> --goal "see pricing"
npx ariadne diff --config my-app.json --previous <new-set-id>               # against the last earlier crawl of the same target
```

To use the review UI:

```sh
npm --prefix ui ci && npm --prefix ui run build
npx ariadne ui                                    # http://127.0.0.1:3200
```

Signed-in crawls, pinned preview deployments, long resumable crawls, flows, priorities and every
flag are covered in the [reference](docs/reference.md) and the [docs site](https://mdostal.github.io/ariadne/docs/).

## Safe by default

Ariadne crawls apps that hold real data, so the safety rules are enforced in code, not left to config.

- **It does not write to the app.** Requests other than GET, HEAD and OPTIONS are aborted unless the
  config allows them. Submit buttons inside forms are never pressed. Controls whose names look
  destructive (delete, pay, publish, cancel subscription and others) or like outbound actions are
  never pressed. WebSockets are closed unless a rule relays them with a frame allowlist.
- **It is polite.** It obeys robots.txt and pauses between actions. It waits while the machine is
  busy, and stops at state, depth and time budgets.
- **It keeps data private.** Screenshots mask password, one-time-code and card fields, plus every field the crawler typed into. Run folders are created with mode 0700 and
  their files 0600. Third-party analytics and ad pixels are blocked, so a crawl never shows up in
  the target's analytics.
- **It only signs in as test users.** Signed-in crawls use test users only, on a development auth
  instance or a pinned preview deployment.
- **The UI stays on your machine.** It binds to 127.0.0.1 only. It reads through `src/read` and
  writes only by running the CLI.

Details: [reference: safety and politeness](docs/reference.md#safety-and-politeness-enforced-in-code)
and [docs/auth.md](docs/auth.md).

## Documentation

| Doc | What it covers |
|---|---|
| [Reference](docs/reference.md) | Every CLI command, crawl modes, configs, the UI and safety rules |
| [Graph schema](docs/graph-schema.md) | The snapshot format: `graph.json`, `graph.sqlite`, checkpoints |
| [Measure](docs/measure.md) · [Measures](docs/measures.md) | Leaf values per state and flow; the digest score and its weights |
| [Pages](docs/pages.md) | Contrast and motion on every page of a repo's websites and apps, as one saved report |
| [Flows](docs/flows.md) | Declared and suggested flows, the accept loop, flow resolution |
| [Chart](docs/chart.md) · [Guide](docs/guide.md) · [Diff](docs/diff.md) | The graph site, the guide API and MCP server, the release diff |
| [Parity](docs/parity.md) · [Forecast](docs/forecast.md) | Feature-loss checks and score forecasts for a redesign |
| [Quality](docs/quality.md) | In-crawl quality facts: overflow, target size, small text, axe |
| [Auth](docs/auth.md) · [Pinned crawls](docs/pinned-crawls.md) | Signing in test users; crawling one preview deployment |
| [Decisions](docs/decisions.md) | Every design decision and why |

## How it is built

Ariadne is written in TypeScript and runs on Node, with no build step: the CLI uses `tsx`. It
builds on:

- **Playwright** for browsing and the accessibility tree
- **axe-core** for accessibility checks
- **colorjs.io** for contrast (WCAG 2 and APCA)
- **Cytoscape.js** and **ELK** for the graph
- **Driver.js** for on-page highlights
- **Next.js** for the review UI

[docs/research/](docs/research/README.md) compares it with prior work: Crawljax, Screen Map and
the digital adoption platforms. None of them maps, measures, charts, guides and diffs in one place,
or exposes the map as data.

## Status

Version 0.3 is the first public release. Ariadne has been run on real apps, a production social-media product among them, and on its
own UI. The CLI and the snapshot format are stable enough to build on, but expect
changes before 1.0.

The optional "visual users" grading uses
[SimMan](https://github.com/firefly-events/simman) and a hosted vision model with your own key. It
is off unless you set it up. See [CHANGELOG.md](CHANGELOG.md) for what is new.

## Contributing

Issues and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to run the
tests on any machine and what a change needs. To report a security problem, see
[SECURITY.md](SECURITY.md).

## Licence

[MIT](LICENSE) © 2026 Mathew Dostal. Third-party licences are in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [licenses/](licenses/).
