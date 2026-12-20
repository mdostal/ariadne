# Research Brief: motion-grading

Sources:
- A codebase research pass over this worktree at `b7dc333` (= `origin/dev`, 2026-12-19).
- The motion prototype and its three graded passes in `/pantheon/scratch/ariadne/motion-passes/`:
  - `tools/capture.mjs`, `tools/strips.py`, `tools/panel.mjs`;
  - `panel/{options,p1,p2,p3}/panel.json`;
  - `research/libraries.md`.
- The unmerged branch `feat/motion-passes` (`a87c061`), which adds `ui/app/motion.css` and the motion budget guard.

Paths are relative to the repo root unless they start with `/pantheon`.

## 1. Summary

Ariadne grades a target app's UI from crawls, but it records no motion at all.
- No code in `src/` calls the CDP Animation domain, `document.getAnimations()`, or a layout-shift observer.
- The crawl context sets no `reducedMotion`.
- State screenshots are taken with `animations: 'disabled'`.
- Motion and CLS were cut from the last plan on purpose (`docs/graph-schema.md`, quality-facts "What is not recorded"; planner decision 32(5)). The reason given: "measuring motion requires multi-frame observation across interactions rather than a single read-only DOM snapshot".

The prototype built on 2026-12-19 is exactly that multi-frame observation. It ran three times against Ariadne's own site and review UI, and a 30-persona panel graded each run:

| Run | Mean score | Spend | Personas |
|---|---|---|---|
| Options round (25 options) | — | $2.31 | 30 |
| Pass 1 | 6.58 | $1.73 | 29 |
| Pass 2 | 7.44 | $1.61 | 29 |
| Pass 3 | 7.55 | $1.61 | 30 |

That gives a recorded corpus of interactions, measured numbers and human-like verdicts. It is the seed for both the deterministic checks and their calibration.

Validation note: codebase only, plus the prototype's own runs. Platform facts (CDP Animation domain, `getAnimations()`, Baseline dates) come from `research/libraries.md`, which fetched web-features data and vendor docs on 2026-12-19.

## 2. Key files and surfaces

| Area | Files | What matters |
|---|---|---|
| Crawl loop | `src/crawler.ts` (`explore` 4624, `perform` 4393, `settle` 3401, `addState` 3980, `probeResults` 3125) | `perform` is the only place a control is pressed. There is no hover action. `ActionType = 'click' \| 'select' \| 'type' \| 'navigate'` (`src/model.ts:252`) |
| Isolated CDP precedent | `src/crawl/quality-facts.ts:661` `evaluateInIsolatedWorld` | Own session, always detached, page JS never sees it. This is the model for an Animation-domain probe |
| Read-only revisit precedent | `src/contrast.ts`, `src/crawl/probe-browser.ts` (`openProbePage`, has `reducedMotion`) | A post-crawl pass over each state's `entryUrl`, with its own artifact (`contrast.json`) |
| Post-crawl interaction precedent | `src/result-goal.ts`, `results.json` (`resultMs`, `timeToResultMs`) | Replays a route, presses a final action and times it. The nearest existing interaction timing |
| Screenshots | `src/crawl/screenshot.ts` (`animations:'disabled'` at 433-438; `ALWAYS_MASK`; `maxHeightPx`; 0600/0700) | Frames must keep every mask and cap guarantee. Disabling animations once hung the renderer (`/v2/stuck/grind`) |
| Snapshot contract | `src/model.ts` `SCHEMA_VERSION = 2`; `docs/graph-schema.md:20-35`; `src/store.ts` `SQL_SCHEMA` | v2 is frozen: "never add, rename or retype". Optional fields need an owner decision. Sibling artifacts (`quality-facts.json`, `results.json`, `contrast.json`) carry their own `schema`/`kind` |
| Metric tree | `src/measure/scores.ts` (`FamilyId` closed union of 8), `src/measure/leaves/registry.ts` (`registryVersion: 5`), `src/measure/tree.ts` (`basic-average@1`) | Measures complexity, where higher is worse. A ninth family changes the complexity mean and the "eight families" vocabulary |
| Findings | `src/quality/rules.ts`, `src/quality/findings.ts`, `docs/quality.md`, `scenarios/ui-quality/thresholds.yaml` | Closed `CHECKS` list, `decisive` vs `judge-confirms`, severities, thresholds pinned by `test/quality-findings.test.ts`. The natural home for "too slow, too far, no reduced-motion" |
| Config | `src/config.ts` (strict keys, `configHash` leaves out new defaults), `test/helpers.ts` `hashedConfigFields` | No beta mechanism exists. Capability sections such as `quality: {facts, axe}` and `screenshots.enabled` are the house style |
| Review UI | `ui/app/sets/[setId]/quality/` + `ui/lib/quality.ts` + `SetTabs.tsx`; state panels in `ui/app/snapshots/[id]/states/[stateId]/page.tsx`; `ui/lib/read.ts` → `src/read/` | The newest section precedent. Images are served only by `ui/app/api/screenshot/...` (one per state, hardened) |
| UI motion guard | `test/ui-motion-guard.test.ts` (dev: "nothing animates beyond the progress bar"); on `feat/motion-passes`: `ui/app/motion.css` + `motionBudget()` | A filmstrip UI must fit whichever guard is on its base |
| Model use and spend | `scripts/ui-quality/judge-session.ts` (Portunus, key only in the child env, output scanned), `scripts/ui-quality/ledger.ts`, `scenarios/ui-quality/spend-limits.json` (ceiling $100, $0.06 per call) | `src/` has no LLM calls (D1, D20). Judges are dev tooling and advisory ("heuristics first, the judge last") |
| Tests | `npm test` via `scripts/env.sh`; `test/fixtures/server.ts` with `/v2/*` pages; `test/unbounded-calls.test.ts`; BDD specs under `.pHive/epics/<epic>/specs/` | No fixture page is a motion lab. Every page or CDP call must be `bounded()` |
| Prototype | `/pantheon/scratch/ariadne/motion-passes/tools/` | capture (CDP `Animation.setPlaybackRate(0)`, seek `getAnimations()`, 30 samples, 6 frames, reduced-motion rerun), strips + digest, panel |

## 3. Existing patterns

- **A post-crawl pass with its own artifact.** `ariadne contrast` and `probeResults` revisit states through `openProbePage` after the crawl. They write a sibling artifact with its own version, and readers refuse unknown versions. Motion fits here, not inside `perform()`.
- **Deterministic first, model last.** `ariadne check` rules are pure functions with pinned thresholds. The vision judge only confirms `judge-confirms` findings, and its grade advises.
- **Each opt-in capability is a config section,** left out of `configHash` while it sits at its defaults.
- **Never assert wall time** (perf decision 13). Assert declared values instead: CSS and Web Animations timing are deterministic, observed frames are not.

## 4. What the three passes taught (from the prototype)

1. **Measure relative to rest.** Pass 1 misread a 0.97 press as 1.031 because it measured scale against the end state.
2. **Scope animations to the target.** Pass 1 counted a checkmark drawing elsewhere on the page as part of a hover (610 ms instead of 160 ms).
3. **Measure growing things by their centre.** A viewer opening from a thumbnail read 500 px "travel" by its corner, but 225 px by its centre.
4. **A snap is a defect class.** A site rule (`.case-card > a { transition: border-color }`) overrode the kit's transform transition. The lift jumped with no motion. The panel caught it ("measured 0 px lift"), and `snap_px` now detects it deterministically.
5. **Frequency weights slowness.** 13 of 30 found a 220 ms row thread slow, because rows are hovered dozens of times a day, while 320 ms was fine for a one-off viewer open.
6. **Big flights read as too much.** A 786 px flight drew "too much" from 19 of 29; 225 px still drew it from 10; about 125 px plus early opacity drew it from none.
7. **Tilt, bounce and magnetic hover read as too much** to 27–30 of 30 personas, in a working tool.
8. **Headless limits.** Headless Chromium does not repaint the outgoing page during a navigation. `Animation.animationStarted` proves an animation ran when pixels can't.
9. **Load-time effects confound captures.** A text decode still running made the theme switch look garbled; captures must wait for the page to settle.
10. **Persona notes mix taste with facts.** Several notes asked for what was already built (labels on touch), because the panel only saw desktop frames. A panel needs to be told which conditions it is not seeing.

## 5. Risks

| Risk | Severity | Note |
|---|---|---|
| Hover and press are new action classes on a target | High | They must pass `liveRefusal()`, D3 risk classification and politeness. Mousedown handlers can act; press only on controls already classified safe |
| Frames versus mask guarantees | High | Every frame must carry `ALWAYS_MASK`, fail closed, and be 0600 under `confine()` |
| Schema v2 freeze | Medium | Keep motion in a sibling artifact; add no `State` fields |
| Crawl time | Medium | Frame capture is slow. Keep it post-crawl and opt-in, count it in `CrawlStats`, and cap interactions per state |
| Model cost and keys in CI | Medium | The panel is dev tooling only: ledger, Portunus, skip without a key |
| Vocabulary collisions ("budget", "family", "persona") | Medium | See signals below |

## 6. Open questions found

1. Is motion a findings-only feature (checks), or does it also get leaves in the complexity tree?
2. Hover only, or also press and click replays of activated edges?
3. Where do the panel personas live, and is SimMan the runner or a thin script like the prototype?
4. Do filmstrips of third-party sites need gate G2 (calibration epic) first?
5. Does this epic wait for `feat/motion-passes` to merge (the UI guard)?

## 7. Inconsistency risk signals

- **"Budget"** already means crawl limits (CONTEXT.md), perf budgets (`scripts/perf/budgets.json`), and Ariadne's own UI motion budget (`feat/motion-passes`). Target-side limits need another name ("motion thresholds").
- **"Family"** is a closed union of eight complexity families, where higher means more complex. Motion quality is not complexity.
- **"Persona"** in the repo means a SimMan judge persona (`scenarios/ui-quality/personas/*.yaml`), not the 30-agent panel.
- **"Beta"** does not exist in Ariadne. An opt-in config section is the house style. A new flag mechanism would be a new convention.
- **Version counters:**
  - `registryVersion` for added leaves;
  - `MEASURE_VERSION` for changed extraction;
  - `SCORES_VERSION` for format;
  - `RULES_VERSION` / `LIVE_RULES_VERSION` (semver) for checks;
  - each sibling artifact's own `schema`.
- **Decisions** are numbered; the next is D22.
- **Fixture pages** go under `/v2/` only, catalogued in `test/fixtures/README.md`.
- **UI write paths** add exact `(subcommand, verb)` pairs to `ALLOWED_COMMANDS`, never wider ones.
