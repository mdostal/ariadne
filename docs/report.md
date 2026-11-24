# Report: what to simplify first (PANT-1390)

`ariadne report` turns the measures of one or more runs (for example a trial user and a paid user)
into one self-contained HTML page with a markdown copy. The page has no scripts and fetches
nothing, so it can be attached or published anywhere.

```sh
npx tsx src/cli.ts measure --config configs/flayr-dev-trial.json runs/<trial-run>
npx tsx src/cli.ts report --config configs/flayr-dev-trial.json \
  runs/<trial-run>=trial runs/<paid-run>=paid \
  --html docs/reports/<date>-flayr.html --md docs/reports/<date>-flayr.md \
  --note "what was crawled, what is missing"
```

Each positional is a run directory (or a `measures.json`), with an optional `=label`. Epics come
from `measure.epics` in `--config`.

## Ranking

**Flows.** For each run, the flow's *need* is its typical steps (shortest when there is no typical
path) plus the heaviest screen on either path divided by 20 (`heaviestDivisor`). So a screen
scoring 80 counts like four extra steps. A flow's priority is its worst run. Flows that no run
reached come first, because if the crawl cannot get there, a new user may not either. Each flow
shows:

- **Shortest:** the crawl minimum, i.e. the fewest steps the graph allows.
- **Typical:** the cheapest path by `measure.typical` costs, i.e. what someone who reads the page
  and uses what they see would do. It passes through the flow's `typicalVia` (the nav page a
  person would open first). See docs/measures.md.
- **Observed median:** from real traffic (PostHog). It is not wired yet, so the column reads
  "not yet" unless the flow sets `observedMedianSteps`.
- **Heaviest screen** on the path, and both paths step by step.

**Screens.** One row per route, the heaviest state of that route across runs. Priority is
score × (1 + 0.25 × the number of main flows whose shortest or typical path passes through it):
a heavy screen on three main flows outranks an equally heavy one on none.

**Epics.** `measure.epics` lists `{ id, name, routes[] }`. A screen joins the first epic with a
matching route; a flow joins through `FlowSpec.epic`. Each epic gets its own flow and screen
tables (top 5 screens).
