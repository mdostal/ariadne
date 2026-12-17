# Research Brief: ui-complexity-scoring

## 1. Summary

The investigation covered three things: what Ariadne needs to capture screenshots and score UI complexity per dimension, how to combine those scores, and how a Pantheon god ships its UI app and installer. Ariadne's Map stage already records nearly everything structural: controls with role, name, box and visibility, BFS depth, and action edges. The per-screen screenshot hook point exists but is not wired (`screenshots: false` is never read). Prior-art research found closed SaaS tools that score per-screen visual complexity from screenshots (Attention Insight, Neurons, VisualEyes). Nothing scores structural or interaction complexity from a live crawl (controls, depth, path cost, predicted task time). The interaction models (KLM, Fitts, Hick-Hyman/Cockburn menu model, Botafogo compactness/stratum) are formulas we can port, and graph metrics are off the shelf (graphology). Validated UI composites are regressions against human ratings of static screenshots (R² ≈ 0.5–0.65); none covers flows.

## 2. Key files & surfaces

- `src/crawler.ts:452` `addState()`: the single place a state is recorded. The page sits on that state right after `settle()` (`:363`), so this is the screenshot hook.
- `src/config.ts:91-92,158`: `screenshots: boolean` (default false) is declared but never read.
- `src/model.ts`: snapshot types and `SCHEMA_VERSION` (1). State has `depth`, `textLength`, `pageHeight` and `controls[]` (role, name, box, visibility, risk). Edge has action type, activated, risk and note.
- `src/store.ts`: `SQL_SCHEMA` (snapshots, states, controls, edges). Every row carries `snapshot_id`, so several snapshots load into one DB.
- `src/summary.ts`: the existing proto-measure: per-state control counts by visibility, risky count, depth, top-N heaviest.
- `src/cli.ts`: `crawl` and `summarize` subcommands. New subcommands go here.
- `src/lock.ts:8`: the lock defaults to `~/.ariadne/crawl.lock`, which breaks the dragon /pantheon-only rule.
- `test/fixtures/server.ts`: local fixture app used by integration tests. New measures can be tested against it with no network.
- `docs/graph-schema.md`, `docs/decisions.md` (D0–D6), `docs/research/03-auditors-and-metrics.md` (AIM, visual-clutter, axe and contrast already evaluated).
- Pantheon references: `portunus/ui/` (Next.js 16 standalone, `proxy.ts`, `lib/host-guard.ts`, `scripts/check-bind.mjs`, `e2e/` with a stub CLI on PATH, `src-tauri/` sidecar), `mnemosyne/scripts/install.sh` (clone + npm install + `~/.local/bin` symlink, suits a no-build tsx project), `portunus/src/portunus/agent_setup.py` and `mnemosyne/bin/mnemosyne-agent.mjs` (`<god> agent init`).

## 3. Patterns & conventions

- Pipeline over one shared snapshot format. Every stage reads `runs/<id>/graph.json` or `graph.sqlite` (README, D2).
- Config, not constants. Target-specific values live in `configs/*.json` merged over `src/config.ts`.
- Deterministic and repeatable. An LLM never drives the crawl (D1). The same reasoning applies to scores: an LLM judge may be an option, never the baseline.
- Atomic writes (temp + rename) for JSON and SQLite (D2).
- Schema sync. `src/model.ts`, `SQL_SCHEMA` and `docs/graph-schema.md` move together; bump `SCHEMA_VERSION` on breaking change; readers reject other versions.
- Tests use node:test through tsx, with Playwright against the local fixture app. Tests must not touch the network.
- Pantheon UI pattern: loopback-only binding enforced by a test, a write guard in `proxy.ts`, API routes spawn the real CLI (no second privileged path), Playwright e2e against a production build with a stubbed CLI, Tauri sidecar on a free port, `com.mdostal.<god>`, `scripts/install.sh` mirrored to `docs/install.sh` with a sync test, `<god> mcp` and `<god> agent init`.
- Decisions are recorded as numbered entries in `docs/decisions.md`.

## 4. Constraints

- Fail-closed safety (D3) and politeness (D4) must not regress when screenshots are added. Screenshots add time per state on a crawl already capped at 30 min on dragon.
- Node ≥ 22.5. `node:sqlite` with no native dependency is the precedent; prefer pure-JS dependencies.
- Playwright 1.64.1 supports `type: 'webp'` (lossless at quality 100). WebP's maximum dimension is about 16,383 px. flayr full pages are 10.8k (desktop) and 13.2k (phone) px tall, so full-page WebP is at the edge.
- Storage per 500 states: viewport WebP ≈ 10–80 MB, full-page PNG ≈ 0.2–0.9 GB (measured on 3 flayr pages; notes in `/pantheon/scratch/ariadne/plan-research/notes-screenshot-sizes.md`).
- Host rule: everything agent-made goes under `/pantheon`. Tests use `os.tmpdir()`; the lock lives in `~`.
- No snapshots exist on disk now (`runs/` is absent), so flayr must be re-crawled to get real data.
- Only signed-out flayr.social has been crawled. Real key flows (sign up, publish, connect an account) are behind Clerk on dev.flayr.social and need test-user storageState.
- Avoid hosted lock-in (north star). All scoring runs locally on open data.

## 5. Risks

- **High: composite defensibility.** Expert weights are arbitrary. PCA weights are ill-defined for composites. Nothing validates flow complexity. Mitigation: show every dimension separately, version the weight sets, report effective weights and rank stability, and later regress against PostHog outcomes.
- **High: flow definitions.** "Key flow" has no representation in the graph today. Blocked (risky) edges have `to: null`, so a flow ending in Publish cannot be traversed past its last step.
- **Medium: borrowed constants.** KLM, Fitts a/b and Hick b are borrowed from the literature and the device is unknown. Present the results as relative scores, not seconds you can quote.
- **Medium: depth semantics.** `State.depth` is the BFS depth at first discovery within budget, not the true shortest path. Inferred edges (776 of 1171 on flayr desktop) add shortcuts. Recompute depth from the graph.
- **Medium: UI app scope.** Next.js + Tauri + installer + MCP is a large surface for a single epic.
- **Low: Cogulator engine** is not on npm (private package), so it would be a git dependency.
- **Low: AIM metrics** are Python 3.7-era modules, which would make the stack mixed.

## 6. Open questions

1. How are key flows declared: config (start predicate, goal predicate), recorded from a guided run, or inferred?
2. What reference corpus does percentile normalization use: the app's own past snapshots, sibling Pantheon UIs, public apps?
3. Is the visual-complexity dimension (AIM or visual-clutter, Python) in this epic, or a later one?
4. Do Tauri, the installer, MCP and `agent init` ship in this epic, or does the UI app web build ship first?
5. Will dev.flayr.social test-user credentials (Clerk testing token) be available for the signed-in crawl?

## 7. Recommendation (writer's synthesis)

- **Wrap:** `graphology-metrics` + `graphology-shortest-path` (MIT) for graph measures, Cytoscape.js + elkjs for the chart (already chosen in D0), and Cogulator's modeling engine as task-time engine B.
- **Port:** KLM and touch-KLM operators, Fitts over control boxes, the Cockburn 2007 menu model (choice cost), Botafogo compactness and stratum, percentile and z-score normalizers.
- **Build:** the dimension scorers, predicted seconds as the shared unit for the interaction dimensions, a composite with versioned weight sets and a sensitivity report, and the UI app.
- **Defer:** PostHog weighting, information-scent embeddings and LLM or UIClip judges. Keep them as A/B options later.
