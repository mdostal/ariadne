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
an app's UI. It crawls a running web app, signed out or as a test user for each role, at desktop,
tablet and phone sizes. It records each screen it reaches, the actions that lead from one to the next,
and where each control sits. It then scores each screen, times each key flow, and shows which screens
are heavy and why. You set how many screens and how long a crawl may take.

![The chart of a small sample app: each screen is a box, each action an arrow, and the colour is the complexity score](docs/assets/screens/demo-chart.png)

*The chart `npm run demo` makes from the bundled sample app.*

## What it does

| | |
|---|---|
| **Map** | A Playwright crawler explores the app per role and viewport and records a state graph: screens as nodes, actions as edges, every control's role, name, selector and position. It is read-only by default ([safety](#safe-by-default)). |
| **Measure** | `digest` gives each screen a 0–100 complexity score built from controls, words, sections, fields, depth and dialogs. `measure` counts what is on each screen and predicts how long each flow takes, with two published timing models (KLM/Fitts and Cogulator). The crawl also records overflow, target size and axe results, and `contrast` checks text in light and dark. |
| **Chart** | Draws the whole app as one graph, coloured by complexity, with the main flows highlighted. Filter it with questions like "screens with 100+ controls", "flows over 10 steps" or "dead ends". |
| **Guide** | Answers "how do I…" with the shortest route from the current screen. It highlights the next control on the live page and is exposed over HTTP and MCP, so agents and in-app help use the same map. |
| **Diff** | Re-crawls after a release and reports what got simpler or more complex, which flows got longer, and any new contrast failures or dead ends. |
| **Parity and forecast** | For a redesign. `parity` reads the source of a Next.js App Router app and lists any page, link, server call or control that went missing (other frameworks are not supported yet). `forecast` works out the scores a planned change should reach, then compares the new crawl with them. |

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
| Average header height on a phone | 201 px | 49 px |
| Average complexity score at desktop width | 21.1 | 19.2 |
| Features lost, by `ariadne parity` | | 0 |

The worst screens changed a lot; the average screen changed a little. A screen counts as heavy at a
score of 55, or when one of its counts passes a limit ([the limits](docs/measures.md)).

The full story, including what went wrong, is at
**[mdostal.github.io/ariadne/story](https://mdostal.github.io/ariadne/story/)**. The judges are
simulated personas, so read their verdicts as directional rather than as user research. The
[case studies](https://mdostal.github.io/ariadne/cases/) show the same loop on 22 more of our own
projects, including numbers that got worse.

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
npx ariadne digest --config my-app.json runs/<desktop-snapshot> --md digest.md   # the 0-100 score per screen, and why
npx ariadne measure <set-id>                                                 # counts per screen and flow times, for the review UI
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
  their files 0600. Common analytics and ad services (PostHog, Google Analytics, Meta and
  others) are blocked by default, so they don't count the crawl. Add your own to
  `safety.blockRequestPatterns`; analytics served from your own domain are not recognised.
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
the digital adoption platforms. It was done in November 2026 from their public pages and code,
without installing them.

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
