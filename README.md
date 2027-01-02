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

![The chart of a small sample app. Each screen is a circle and each action an arrow. The filter "controls > 12" leaves 7 of 25 screens, a table ranks them by complexity score, and one screen opens with its screenshot and counts.](docs/assets/screens/demo-chart.gif)

*The chart `npm run demo` makes from the bundled sample app: which screens have more than 12 controls?
7 of 25.*

## What it does

| | |
|---|---|
| **Map** | A Playwright crawler explores the app per role and viewport and records a state graph: screens as nodes, actions as edges, every control's role, name, selector and position. It is read-only by default ([safety](#safe-by-default)). |
| **Measure** | `digest` gives each screen a 0–100 complexity score built from controls, words, sections, fields, depth, dialogs and links out. `measure` counts what is on each screen and estimates how long each flow takes, using a keystroke-level model (KLM with Fitts' law) and a cross-check with Cogulator's operator times. The crawl also records overflow, small tap targets and axe results. `contrast` checks text in light and dark, and adds failures to the score. |
| **Chart** | Draws the whole app as one graph, coloured by complexity. Pick a flow you declared to highlight it. Filter the chart with questions like "screens with 100+ controls", "flows over 10 steps" or "dead ends". |
| **Guide** | Answers "how do I…" with the shortest route from the current screen. It answers over HTTP and MCP, so agents and in-app help use the same map. Add its small script to your app and it highlights the next control on the live page. |
| **Diff** | Compares two crawls of the same app, such as before and after a release. Reports what got simpler or more complex and any new dead ends. It also reports longer flows, if you declared flows, and new contrast failures, if you ran `contrast` on both. |
| **Parity and forecast** | For a redesign. `parity` reads the source of a Next.js App Router app and lists any page, link, server call or control that went missing (other frameworks are not supported yet). `forecast` works out the scores a planned change should reach, then compares the new crawl with them. |

It also has a local **review UI** (Next.js, loopback only) for crawl sets, jobs, flows, the app
graph and quality findings. It works at phone width too.

<p align="center">
  <img src="docs/assets/screens/graph-desktop.png" alt="The app graph of a crawled app, with its legend and state list" width="64%">
  &nbsp;
  <img src="docs/assets/screens/inbox-phone.png" alt="The inbox at phone width" width="26%">
</p>

## It judged its own UI, then rebuilt it

Before the first public release we pointed Ariadne at itself. Each of three passes went the same way:

1. Crawl its own UI at 1440, 720 and 390 px and score it.
2. Draw three designs and have a simulated panel of 30 judges pick one.
3. Build the winner.
4. Measure again with the same crawl, then use `ariadne parity` to list every feature that went missing.

| Same crawl settings, dialogs left out | Before | After pass 3 |
|---|---|---|
| Heavy screens at desktop width | 20 | 1 |
| Phone screens wider than the viewport | 66 | 0 |
| Tap targets below 24 px on a phone | 528 | 0 |
| Average header height on a phone | 201 px | 49 px |
| Average score, all desktop pages crawled | 21.1 | 19.2 |
| Average score, the 61 desktop pages in every pass | 17.6 | 18.7 |
| Features `ariadne parity` listed as gone | | 28, all removed on purpose |

The worst screens changed a lot. The average hardly moved. A screen counts as heavy at a
score of 55, or when one of its counts reaches a limit ([the limits](docs/measures.md)).

The full story, including what went wrong, is at
**[mdostal.github.io/ariadne/story](https://mdostal.github.io/ariadne/story/)**. The judges are
simulated personas, so read their verdicts as directional rather than as user research. The
[case studies](https://mdostal.github.io/ariadne/cases/) show the same loop on 22 more of our own
projects, including numbers that got worse.

## Quick start

You need Node 24 or later. Chart an app that is already running:

```sh
npx @mdostal/ariadne crawl http://localhost:3000
```

The first run downloads Chromium through Playwright (a few hundred MB). The crawl is signed out,
uses the safe defaults and prints the path of the chart, a static page you can open from disk.
Use `--max-states`, `--time-limit` and `--viewports` to adjust it. It waits while your machine is
busy and stops after two minutes of that; `--max-load 0` skips the wait. The generated config and the
chart stay under `~/.ariadne/configs/`; the snapshots go in `runs/` in the current folder.

Linux also needs Chromium's system libraries. Most desktops have them. On a server or in a container
(Debian or Ubuntu), install them once as root:

```sh
npx playwright@1.64.1 install-deps chromium
```

CI runs on Linux; macOS should work but is not tested there.

To install the `ariadne` command: `npm install -g @mdostal/ariadne`. `npx ariadne` without the
scope is a different package. In a checkout of this repository, `npx ariadne` runs the local code.

### Try the demo

The demo and the review UI need a checkout:

```sh
git clone https://github.com/mdostal/ariadne.git && cd ariadne
npm ci
npx playwright install chromium
npm run demo        # crawls a bundled sample app at desktop and phone size, scores it, builds the chart
```

`npm run demo` starts the fixture app that the test suite uses, on 127.0.0.1 only, so nothing
leaves your machine. It prints the path of the chart. It takes a few minutes, and waits while your
machine is busy.

### Crawl with a config

These commands use the installed `ariadne` command. In a checkout, run `npx ariadne` instead.

A config needs three keys. Everything else has a safe default.

```json
{
  "target": "my-app",
  "startUrl": "http://localhost:3000/",
  "role": { "name": "signed-out" }
}
```

```sh
ariadne crawl --config my-app.json --viewports desktop,tablet,mobile   # prints the set id and one snapshot folder per size
ariadne digest --config my-app.json runs/<desktop-snapshot> --md digest.md   # the 0-100 score per screen, and why
ariadne measure <set-id>                                                 # counts per screen and flow times, for the review UI
ariadne chart runs/<desktop-snapshot> runs/<mobile-snapshot> --out chart/ --config my-app.json
ariadne guide route --config my-app.json runs/<snapshot> --goal "see pricing"
ariadne diff --config my-app.json --previous <new-set-id>               # later, after a second crawl: what changed
```

To use the review UI, from a checkout:

```sh
npm --prefix ui ci && npm --prefix ui run build
npx ariadne ui                                    # http://127.0.0.1:3200
```

Signed-in crawls, crawls of one preview deployment, long resumable crawls, flows and priorities are
covered in the [reference](docs/reference.md) and the [docs site](https://mdostal.github.io/ariadne/docs/).

## Safe by default

Ariadne crawls apps that hold real data, so the safety rules are on by default and enforced in
code. Loosening one takes an explicit setting.

- **It blocks writes.** Requests other than GET, HEAD and OPTIONS are aborted. Submit buttons inside
  forms are not pressed. Neither are controls whose names look destructive (delete, pay, publish,
  cancel subscription and others) or that lead out of the app. WebSockets are closed unless a rule
  lets named messages through. A GET request that changes data on your server is not caught.
- **It is polite.** It obeys robots.txt and pauses between actions. It waits while the machine is
  busy, and stops at state, depth and time budgets.
- **It keeps data private.** Crawl screenshots mask password, one-time-code and card fields, plus every field the crawler typed into. Run folders are created with mode 0700 and
  their files 0600; a chart or report you write elsewhere gets normal permissions. A crawl blocks a
  fixed list of analytics and ad services (PostHog, Google Analytics, Meta and others). To
  block others, including most analytics served from your own domain, set
  `safety.blockRequestPatterns`. Your list replaces the built-in one, so copy those patterns into it.
- **Sign-in is built for test users.** Built-in sign-in works with Clerk, as a test user on a
  development instance. One opt-in mode signs one named account in to production. If you supply your
  own session file, Ariadne does not check whose account it is.
- **The UI stays on your machine.** It binds to 127.0.0.1 only. It reads saved runs and
  writes only by running the CLI.

Busy-host waits stop after two minutes by default. Set `politeness.maxLoadAvg` to `0`
in your config to skip them; the demo already disables this guard.

Details: [reference: safety and politeness](docs/reference.md#safety-and-politeness-enforced-in-code)
and [docs/auth.md](docs/auth.md).

## Documentation

| Doc | What it covers |
|---|---|
| [Reference](docs/reference.md) | The main CLI commands, crawl modes, configs, the UI and safety rules |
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

- **Playwright** for browsing
- **axe-core** for accessibility checks
- **colorjs.io** for contrast (WCAG 2 and APCA)
- **Cytoscape.js** and **ELK** for the graph
- **Driver.js** for on-page highlights
- **Next.js** for the review UI

[docs/research/](docs/research/README.md) compares it with prior work: Crawljax, Screen Map and
the digital adoption platforms. It was done in November 2026 from their public pages and code,
without installing the tools.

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

Built by [Mathew Dostal](https://tools.mdostal.com).

## Licence

[MIT](LICENSE) © 2026 Mathew Dostal. Third-party licences are in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [licenses/](licenses/).
