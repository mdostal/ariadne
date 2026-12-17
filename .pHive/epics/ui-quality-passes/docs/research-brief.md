# Research Brief: ui-quality-passes

Sources: `/pantheon/scratch/ariadne/plan-ui-quality/research/simman-findings.md` (SimMan at `c7d8643`), `/pantheon/scratch/ariadne/plan-ui-quality/research/ui-surface-findings.md` (Ariadne at `feat/ui-complexity-scoring`, HEAD `54d23a7`), `planner-input.md` in the same scratch folder, and in this worktree `.pHive/CONTEXT.md`, `.pHive/project-profile.yaml`, `.pHive/cross-cutting-concerns.yaml`, `.pHive/design/ariadne-ui-g1/brief.md` and `.pHive/specialist-phases/performance-audit/ui-complexity-scoring/audit.md`.

SimMan paths below are relative to `/pantheon/code/simman/`. Ariadne paths are relative to the repo root. "Unverified" marks a claim the researchers did not run, render or check against code.

## Corrections after the merge (2026-12-01)

The body below was written from `54d23a7`, before the previous plan's branch was merged. It is left as written. These facts replace the ones it carries. Each was checked on the merged tree, commit `7567073` on `lane/merge-main`, unless it says otherwise.

| Topic | What the body says | What is true now |
|---|---|---|
| The merged tree | Stories "must assume the merged tree", which did not exist (section 4, Dependency; signal 4) | It exists: `7567073`. Stories build on it. Reaching `dev` matters only when this epic ships |
| The state cap | `MAX_HARD_MAX_STATES = 1_000_000` at `src/config.ts:66` and a default of 20000 (signal 3; open question 7) | `src/config.ts:72` has `MAX_HARD_MAX_STATES = 5000`. The audit's 5,049-state rows are above the cap, so 5,000 is the top data size |
| Chart viewer and guide client | Absent from the branch; read from `origin/main` only; unverified (section 2; open question 5; signal 4) | Present: `src/viewer/` (`index.html` 67 lines, `shared.js` 341, `viewer.css` 124, `viewer.js` 653) and `src/guide-client/guide.js` (396). The 32px buttons at `viewer.css:34` and `transition:all .15s` at `guide.js:147` hold there |
| New commands | Not mentioned | `ariadne digest`, `ariadne chart`, `ariadne guide` and `ariadne contrast` exist (`src/cli.ts:397-400`) |
| The contrast stage | Not mentioned | `src/contrast.ts` is in the merged tree. At `7567073` it is switched off (`CONTRAST_ENABLED = false`, `:28`). Commit `89f0e44` on `lane/contrast-port`, one commit above `7567073`, removes that constant and switches it on. The plan's base contains `89f0e44` or its landed equivalent. The stage reads a run directory (`src/cli/contrast.ts`) |
| `ui/` line numbers | Taken at `54d23a7` | `git diff 54d23a7 7567073 -- ui/` is empty, so every `ui/` citation holds. `src/` line numbers must be re-pinned |
| Merge shape | "The branches diverged by 33 and 80 commits" (section 5) | Merged. The root package has `elkjs` 0.10.2 and `ui/` has 0.12.1, as before. The root package also has `@axe-core/playwright` 4.14.0 |
| Who can change SimMan | Not stated; the design draft treated a reviewer as unknown | The account these sessions use has admin on `firefly-events/simman`; `main` is unprotected; the repository is public and publishes to npm on a `v*` tag (checked live by the grill pass, not on the merged tree) |
| The flayr set the audit used | Said to be copied into scratch and deleted after the audit | The source set is still on disk at `/pantheon/code/worktrees/ariadne/lane-measure/runs/sets/flayr-signed-out-set-20261124T035351Z` |

Signals 3 and 4 of section 7, and open questions 5 and 7 of section 6, are settled by the rows above. Still unverified after the merge: whether the merged tree's tests hold, any live SimMan run, and whether Portunus resolves a key without a prompt.

## 1. Summary

The research covered two things: what SimMan (`firefly-events/simman`, alpha 0.2.0) can do today, and the current state of every Ariadne interface against the mobile, accessibility, performance and design passes.

- **SimMan is a pass/fail flow runner.** It has no personas, no rubric, no scores and no report file. The "visual users" and the grade in the request do not exist yet; they need PRs against SimMan or a harness around it.
- **Ariadne's UI is desktop-tested only.** The Next.js app has 14 routes and a 404. It is axe-clean in light and dark at one desktop viewport. No e2e spec runs at a phone or tablet size, and the design brief gives mobile two bullets.
- **Five UI-facing performance items are open** (t-038, t-047, t-048, t-049, t-051), and nothing has been measured on a phone CPU profile.
- **Two more interfaces arrive from `origin/main`**: a static chart viewer and an embeddable guide client. Neither uses Ariadne's design tokens or has an axe test.

Nothing in either findings file was run or rendered. The SimMan facts come from reading source, and the mobile findings are inferences from stylesheets.

Validation note: codebase-only. The findings record no library documentation lookup, and `.pHive/project-profile.yaml` lists context7 as missing.

## 2. Key files & surfaces

### SimMan

- `engine/flow-runner.mjs` (826 lines): locate, verify, vision tap, native acts, truth and `runFlow`. The judge prompt (`:151-176`) asks only for `{"pass", "why"}` and hardcodes the voice "A tester just performed an action…" (`:156`). Pass precedence is at `:549-553`; the report at `:658-683`.
- `engine/scenario.mjs`: the YAML loader. A step names exactly one act (`:42`). Unknown keys are ignored (`:53-116`, `:126-149`), so `persona:` or `title:` keys do not break a run today.
- `engine/bindings.mjs:189-249`: the two truth kinds, `network` and `element_enabled`.
- `engine/providers.mjs:165-200`: adapters for `google`, `openai`, `anthropic` and `mlx` (any OpenAI-compatible endpoint). The Anthropic adapter sends `temperature: 0` (`:129`).
- `engine/browser-context.mjs`: device parsing (`:4-20`), storage state and request blocking (`:38-134`).
- `cli/run.mjs`: commands (`:20-49`), flags (`:62-82`), headless by default (`:74`), 90 s per-request timeout (`:142`).
- `cli/config.mjs`: config discovery in the current directory (`:37`), config keys (`:65-115`), the default model `gemini-2.5-flash` (`:25`, `:79`), key variable names (`:30-35`), and the bug that gives every hosted role the Gemini model name (`:77`).
- `cli/doctor.mjs:58-66`: knows two Gemini variables only and never contacts the model.
- `agent/synthesize.mjs` and `gate/`: plan synthesis and the human approval gate. `gate/` is not grading. There is no non-interactive approve flag.
- `docs/providers.md:60-63`: hosted adapters other than Gemini are "untested live".
- `scenarios/example.yaml`: the only scenario in the repo.

### Ariadne UI app (`ui/`)

- `ui/app/**/page.tsx`: 14 routes plus `not-found.tsx`. Every page is `force-dynamic` and links with plain `<a href>`, so each navigation is a full server render. No route has `loading.tsx` or `error.tsx`.
- `ui/app/layout.tsx:34-56`: the shell (skip link, header, primary nav, running-jobs badge, `<main id="main">`).
- `ui/app/globals.css`: tokens (`:4-109`), body `15px` (`:119`), focus ring (`:127-130`), the 44px rules at 720px (`:281-284`, `:377-380`), the one reduced-motion rule (`:303`).
- Write endpoints: `POST /api/measure`, `POST /api/jobs/[id]` (cancel), `POST /api/queue`, `POST`/`DELETE /api/priorities`, `POST /api/flows`. Client call sites are listed in `ui-surface-findings.md` section 1.
- `ui/lib/host-guard.ts:5`, `ui/proxy.ts:33-54`, `ui/lib/security-headers.ts:31-32`: loopback-only hosts, forwarding headers rejected, same-origin and JSON checks on writes, a nonce CSP with `frame-ancestors 'none'`.
- `ui/app/components/AppGraph.tsx`: lazy cytoscape and elkjs with layout on every load (`:449-455`), the 4,000-edge cap (`:68-71`), no touch configuration (`:466-477`), timing attributes `data-layout-ms`, `data-recolor-ms`, `data-filter-ms`, `data-layout-runs` (`:773-790`).
- `ui/app/components/ScreenshotOverlay.css`: overlay boxes sized as a percentage of the image with a 4px minimum (`:97-102`); nested scroll regions (`:82-84`, `:175`).
- `MetricTree.tsx:175`, `metric-tree.css:49`, `:53`, `:63`: the one table with no scroll wrapper; a 0.7rem size.
- `flows.css:11`, `:14`, `:36-39`; `states-table.css:53`, `:95`; `compare.css:62-66`: the sticky-column and fixed-width rules behind the mobile findings.
- `ui/app/snapshots/[id]/states/page.tsx:566`: the unpaginated states table (t-049).
- `src/read/scores.ts:372`, `src/read/sets.ts:207`, `:292-309`: read caches that hash whole files per request (t-048).
- `ui/app/api/screenshot/[snapshot]/[state]/route.ts:17`, `:31`: `no-store`, and a graph parse per thumbnail (t-038).
- `src/crawl/screenshot.ts:273-277`: lossless WebP, `quality: 100` (t-051).
- `ui/lib/use-job.ts:10`, `ProgressLive.tsx:27`: one-second polling; the progress page re-renders each second while a job is active.

### The other two interfaces (read from `origin/main`, not from this branch)

- `src/viewer/` (`index.html` 67 lines, `viewer.js` 653, `shared.js` 341, `viewer.css` 124): a static, read-only chart site with its own tokens (`--surface-1`, `--accent: #eb6834`, 6px radii, system-ui), a manual Dark toggle, 32px buttons (`viewer.css:34`) and a bottom sheet at or below 720px (`viewer.css:107-121`). Tested from `file://` at 1280x800 and 390x844 touch in `test/chart-site.test.ts`. No axe test.
- `src/guide-client/guide.js` (396 lines): a widget served at `GET /client.js` by `ariadne guide serve`, running inside the host app. Inline `cssText`, hard-coded colours, `transition: all .15s` with no reduced-motion fallback, a text-only "Stop" button (`:144-162`). Five tests at 1280x800 only in `test/guide-client.test.ts`.

### Tests and tooling

- `ui/playwright.config.ts`: Playwright 1.64.1, one project (`devices["Desktop Chrome"]`, `:34`), `workers: 1`, `retries: 0`, `trace: "off"`. Each run does `npm ci`, a production build and the standalone server (`:36-41`).
- `ui/e2e/env.ts:8-14`: fixed ports 3301 (app), 3302 (framing origin), 3303 (second server).
- `ui/e2e/helpers.ts:111-115`: the axe helper, tags `wcag2a, wcag2aa, wcag21a, wcag21aa`, about 154 call sites in light and dark.
- `ui/e2e/fixtures/bin/ariadne`: the stub CLI every e2e write goes to. `ui/e2e/fixtures/make-*.ts`: fixture generators.
- `test/ui-*.test.ts` (76 tests in 10 files) plus `queue-ui-add.test.ts`: source guards (no raw-HTML sink, no colour literals, no inline style, palette tokens only) and argv pins against the real CLI.
- `scripts/env.sh`: sets `TMPDIR`, a sandbox `HOME`, `PLAYWRIGHT_BROWSERS_PATH=/pantheon/scratch/ms-playwright` and the npm cache. That browser folder already holds `chromium-1248`, the build Playwright 1.64.1 wants.
- `audit.md:294-704`: the audit's 12 scripts preserved as source (the files were deleted); commands at `:234-288`; baselines B7 to B15 at `:166-191`.

### Design and Hive

- `.pHive/design/ariadne-ui-g1/brief.md`, `index.yaml`, `v1-views/01…29-*.png`: the wireframe of record. The mobile specification is `brief.md:281-282`; "Nothing animates beyond the progress bar" is `:283`.
- `.pHive/triage/queue.yaml`: t-038, t-039, t-043, t-047 to t-049, t-051, t-012 to t-016, t-032, all `state: inbox`.
- Hive passes: `/hive:design-review` (`--artifact-target implementation`), `/hive:polish-audit`, `/hive:visual-qa`, `/hive:test` in `actual` mode (`skills/hive/skills/test-mode-actual/SKILL.md`), and the `performance:audit` trigger.
- `.pHive/cross-cutting-concerns.yaml`: three concerns (documentation, crawl-safety, snapshot-schema-sync). None covers UI testing, mobile, performance or SimMan.

## 3. Patterns & conventions

- **SimMan scenario format.** One YAML file: `id`, optional `baseUrl`, and `steps` of `{action, expected, do, truth?}`. Acts are `goto`, `tapRole`, `tapText`, `fill` (needs a CSS selector), `wait`, `vision` and `capture`. Truth overrides the judge; on native steps the judge runs but is advisory.
- **SimMan runs one scenario per invocation.** There is no directory, glob or device matrix. Config and `synthesize` output are relative to the current directory.
- **Run SimMan from source, not npm.** npm has 0.2.0 from July 2026; `--device`, `--block`, `--storage-state`, `capture` and `waitFile` landed in November and are unreleased. The working recipe is `scripts/env.sh node /pantheon/code/simman/bin/simman run …` with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1` for `npm ci`. `npm link`, `npm i -g`, `npx simman` and `doctor --fix` outside `env.sh` write under `/home` or pull the old release.
- **SimMan scenarios live in a root `scenarios/` folder**, as pantheon-v2 does. Hive's own scenario loader rejects the SimMan format, so they do not go in `.pHive/test-scenarios/`.
- **Mobile CSS pattern.** Most stylesheets have one `@media (max-width: 720px)` block that raises controls to `2.75rem` (44px). Two components also collapse at 1100px. Every table except the metric tree sits in a focusable `.table-scroll` region.
- **Accessibility pattern.** Every UI spec except `guards` and `headers` calls `expectAxeClean` in light and dark and asserts zero violations. Landmarks, one h1 per page and a global `:focus-visible` ring are in place. Focus is managed after writes in PrioritiesEditor and SuggestionList.
- **E2E pattern.** Production standalone build, stub CLI through `ARIADNE_BIN`, throwaway `ARIADNE_HOME` and `ARIADNE_RUNS`. Playwright owns the server's lifecycle.
- **Design tokens.** Portunus base tokens plus text-safe variants; type floor 0.75rem; square corners; a 2px brass focus outline; dark mode follows the OS with no switcher. Two data palettes: blue "relative" chips and orange "score" pills.
- **Guards are tests, not linters.** There is no ESLint, Prettier, stylelint or Biome config. The no-inline-style rule is a regex on `style={` over named files.
- **Performance audit method.** Every timing carries the host's 1-minute load average, which moved between 2.4 and 30. Timings are medians of repeated runs on synthetic sets at 1x, 4x, 10x and 33x the flayr set. The audit served the UI on port 3417 and stopped it by PID.
- **Deterministic first.** `.pHive/CONTEXT.md` says an LLM may label states or fill forms but never drives the crawl. The Epic 1 research brief extends that to scores: "an LLM judge may be an option, never the baseline".

## 4. Constraints

- **Host rule.** Everything an agent creates lives under `/pantheon`; `TMPDIR=/pantheon/scratch/tmp`; Ariadne commands run through `scripts/env.sh`. SimMan PR work goes in `/pantheon/code/worktrees/simman/<branch>`.
- **No real jobs.** A SimMan run must never start a real crawl or measure job: stub CLI, throwaway `ARIADNE_HOME`, and request blocking (planner input).
- **Blocking limits.** `--block` matches by URL substring and cannot filter by HTTP method. `/api/queue`, `/api/measure`, `/api/flows` and `/api/priorities` are write-only and can be blocked. `/api/jobs/<id>` is polled by GET, so its cancel POST cannot be blocked without breaking polling. Blocking does not cover service workers, WebSockets or popups.
- **Loopback only.** The UI accepts `localhost`, `127.0.0.1` and `[::1]` only and refuses framing. Mobile testing is emulation on this host, not a phone, tunnel or iframe preview.
- **Chromium only.** SimMan has no WebKit, named devices, user-agent override or orientation, and no swipe, scroll, long-press or key-press act.
- **SimMan needs `http(s)`.** The static chart viewer must be served over HTTP to be tested with it.
- **Keys.** SimMan reads keys from the environment only. Portunus lists `dostal-shared-gemini`, `gemini-api-key` and `claude-api-mathew-dostal` as enabled. Keys are resolved at run time and never written to files or logs. No key was set in the research shell.
- **No local model.** MLX is Apple Silicon only; this host is x86_64 and its Ollama holds only an embedding model.
- **Hive adapter limits.** `test-mode-actual` passes only `--base-url` and `--provider`, cannot collect captures, and kills a run at 300 s by default. `--simulated-manual` was removed and must not be reintroduced.
- **Epic 1 rules still hold.** No inline styles, palette tokens only, the read-library import rule, the proxy guard on every write path, the configHash pin, axe-clean in light and dark.
- **Dependency.** This epic sits on `ui-complexity-scoring`, which still has two fix commits, a merge of `origin/main` and a PR to `dev` in flight. Stories must assume the merged tree.
- **Polish gate.** `/hive:polish-audit` needs `.pHive/audits/ui-audit/latest.yaml`, which an implementation design review writes. It does not exist.
- **Visual QA reads code.** `/hive:visual-qa` compares the brief and wireframe PNGs with implementation files; it does not screenshot the running app. Its scope must be mapped by hand because the index has `linked_story: ui-design-pass`.
- **Release intent.** The orchestrator proposes `version_bump: minor`.

## 5. Risks

Severity is given only where a source rates it.

- **No live SimMan run exists on Linux.** The pantheon-v2 trial got 1 of 4 steps because it had no key. SimMan's tests were not run for this research. CI runs unit tests only.
- **Cost and time are undocumented.** A native step makes one judge call with a full-page PNG; a vision step adds one to three locate calls per attempt, up to three attempts; fixed waits are at least 1.7 s per step. Token usage is not reported.
- **Large images.** The judge receives a full-page screenshot. Tall pages at device scale 3 produce very large images; the findings advise `@2`.
- **Vision clicks are unguarded.** A vision step clicks whatever pixel the model returns. SimMan has no risky-action check, dry run or read-only mode. `locate` takes the first two integers in the model reply (`flow-runner.mjs:139`), which is brittle.
- **`capture` side effect.** A `width`/`height` on `capture` resizes the viewport mid-run and does not restore it (`flow-runner.mjs:417-420`).
- **Provider gaps.** `--provider anthropic` alone is broken (`config.mjs:77`), and a per-role provider in the config file beats the flag (`config.mjs:71`).
- **Mobile findings are unrendered.** The ranked list of views likely to break at 390x844 (App graph, State detail, Flows table, States table, Viewport compare, Flow detail) comes from reading CSS.
- **Port clashes.** Ports 3301 to 3303 are fixed and lanes already serialise e2e (t-014, t-015). A second consumer of the same server clashes.
- **Thin mobile specification.** Two bullets and no mobile or tablet wireframes, so a mobile design review or visual QA has little to compare against.
- **Performance at scale** (audit severity: moderate for each). States table 44 MB of HTML and 15.3 to 15.6 s browser load at 5,049 states; graph layout about 17 ms per state with a 4,000-edge cap reached near 380 states; 515 + 272 ms of hashing per request at 5k states; home listing 9 to 13 s at 2.35 GB; 0.59 MB mean per screenshot.
- **t-051 needs a check outside the performance lane.** Lossy WebP must not hurt overlay legibility or mask verification.
- **t-039 trap.** A naive `loading.tsx` would turn 404s into 200s.
- **Missing screenshots.** 18 to 19% of tablet and mobile states on flayr have no screenshot (t-032), so empty thumbnails will be common in those views.
- **Merge shape.** `origin/main` has no `ui/` at all; the branches diverged by 33 and 80 commits; root `elkjs` is `^0.10.2` on main against `0.12.1` in `ui/`.
- **Stale Hive state.** `project-profile.yaml` says the UI "is not built yet" and lists Next.js only under `planned`, so an implementation design review needs explicit paths. Two Epic 1 stories show `in_progress` and `pending` although both are committed. `.pHive/cycle-state/ui-complexity-scoring.yaml:2` still says `phase: planning:structured-outline`.
- **Unchecked audit items.** The UI researcher checked t-047, t-049 and t-051 against the code. t-038 and t-048 are cited from the audit and triage queue without that check.

## 6. Open questions

1. What does the product owner mean by "visual users"? The research reading is a persona (who, goal, device, patience) that looks at each screen through the vision model and judges it. The term appears nowhere in SimMan.
2. Do personas, the look-and-judge step and rubric output go into SimMan by PR, or into a harness in Ariadne that works from captures? The findings size both.
3. Which vision provider judges? Gemini is the only adapter tested live. The Anthropic adapter needs a smoke test against a current Claude model.
4. What does a full run cost in calls, tokens and minutes? Not documented and not measured.
5. Do the chart viewer and guide client look and behave in the merged tree as they do on `origin/main`? `src/viewer` and `src/guide-client` are absent from this branch and from local `main` (6c8d554).
6. How far are the chart viewer and guide client brought to Ariadne's tokens, given they come from another team's branch?
7. Is the 5,000-state cap in the merged tree? The planner input says so; this branch does not have it (see signal 3).
8. Does a polish pass respect "nothing animates beyond the progress bar", or does the owner relax it?
9. Which data does the safe test server serve: e2e fixtures, or a copy of a real flayr set?
10. Can Ariadne crawl and measure its own UI? `project-profile.yaml` says it "should also be able to". Neither findings file looked at this.
11. Where the brief and the implementation have drifted (skeletons, snapshots outside a set on the home page, the Measure action missing from the "not measured" states of State detail and App overview, a stale graph line), does the code change or the brief?
12. How are SimMan-format scenarios wired into Hive, if at all? `hive.config.yaml` has no `test:` block and the adapter cannot pass device, blocks or captures.

## 7. inconsistency_risk_signals

These are signals for the adversarial pass, not findings.

INCONSISTENCY_RISK_SIGNALS:
- Signal: vocabulary mismatch | Where: user requirement | Detail: "visual users" has no definition in SimMan (zero hits for persona, visual user, profile or actor); the working definition is the orchestrator's and the researcher's reading, not the owner's.
- Signal: vocabulary mismatch | Where: user requirement; `engine/flow-runner.mjs:151-176`; `gate/` | Detail: "grade with it" assumes a grader; SimMan returns pass or fail only, and its `gate/` folder is the plan approval gate, not grading.
- Signal: hidden assumption | Where: `planner-input.md`; `src/config.ts:66`, `:249` | Detail: the planner input says "the 5,000-state cap is in" on the merged tree; this branch has `MAX_HARD_MAX_STATES = 1_000_000` and a default of 20000 (spot-checked in the planning worktree at `54d23a7`), and t-046's text also claims the cap.
- Signal: hidden assumption | Where: `planner-input.md`; planning worktree | Detail: stories must assume a merged tree that does not exist yet; `src/viewer` and `src/guide-client` are absent from the planning worktree (spot-checked), and every file:line citation here is from `54d23a7` and will shift after the merge.
- Signal: unresolved tension | Where: `brief.md:283`; `/hive:polish-audit` | Detail: the brief says nothing animates beyond the progress bar; the polish audit exists to list motion opportunities.
- Signal: unresolved tension | Where: `ui/lib/host-guard.ts:5`; user requirement | Detail: a mobile pass "across everything" is asked of a UI no phone can reach; testing is Chromium emulation only, with no WebKit, so iOS behaviour such as focus zoom cannot be observed.
- Signal: unresolved tension | Where: `brief.md:281-282` | Detail: the mobile specification is two bullets with desktop-only wireframes, so mobile "cleanliness" has no approved design to be judged against.
- Signal: unresolved tension | Where: `planner-input.md` constraints; `simman-findings.md` section 7 | Detail: every SimMan run is to block write requests, yet judging what the UI says after a write needs the write to reach the stub CLI; the cancel POST on `/api/jobs/<id>` cannot be blocked by URL at all.
- Signal: unresolved tension | Where: `brief.md:281`; `globals.css:281-284` and the other 720px blocks | Detail: the 44px target rule keys on width below 720px, so a 768px touch tablet gets 24 to 28px desktop targets; meeting the tablet half of the request means changing a brief rule.
- Signal: vocabulary mismatch | Where: Hive `/hive:test`; SimMan | Detail: two incompatible formats are both called "scenario" (Hive's walk schema and SimMan's), `--simulated-manual` no longer exists, and Hive's per-step `actor` field is not a SimMan persona.
- Signal: vocabulary mismatch | Where: `.pHive/CONTEXT.md` (Viewport, State); `ui/playwright.config.ts:34`; specs | Detail: "viewport" and "state" are product terms (a crawl's window size, a crawled screen condition) and are easily confused with test device sizes and page states; e2e runs at 1280x720, the presets are 1440x900, 768x1024 and 390x844, the "390x844" strings in specs are fixture member names, and CONTEXT.md still says today's code has only desktop 1280x800 and phone.
- Signal: hidden assumption | Where: `docs/providers.md:60-63`; `cli/config.mjs:77` | Detail: using Claude as the judge assumes an adapter that is untested live and a provider flag that currently resolves to a Gemini model name; no full live run on Linux is recorded for any provider.
- Signal: hidden assumption | Where: `ui/e2e/env.ts:8-14`; `ui/playwright.config.ts:36-41` | Detail: reusing "the existing e2e setup" as the SimMan target assumes a server whose ports are fixed and whose lifecycle Playwright owns.
- Signal: convention violation | Where: `flows.css:14`; `metric-tree.css:53` | Detail: two 0.7rem sizes sit under the brief's 0.75rem type floor.
- Signal: convention violation | Where: `ScreenshotOverlay.tsx:187`, `:200`, `:319`; `test/ui-states-columns.test.ts:112-141` | Detail: the style prop is used after mount by design while the no-inline-style guard is a regex over named files only, so new files added by the passes are unguarded unless they are named.
- Signal: convention violation | Where: `origin/main:src/viewer/viewer.css`; `src/guide-client/guide.js` | Detail: the chart viewer and guide client use their own tokens, hard-coded colours, inline `cssText`, a manual Dark toggle and an unguarded transition; Epic 1's rules were written for `ui/` and it is undecided whether they extend to another team's files.
- Signal: posture mismatch | Where: `.pHive/CONTEXT.md` conventions; `.pHive/epics/ui-complexity-scoring/docs/research-brief.md` section 3 | Detail: the project holds that an LLM never drives the crawl and that "an LLM judge may be an option, never the baseline"; this plan's grade is a model judgement and SimMan's vision steps let a model choose where to click.
- Signal: posture mismatch | Where: `.pHive/project-profile.yaml` (`ui_plan.ui_tests`, north star) | Detail: Ariadne exists to score UI complexity and "should also be able to crawl and score its own UI", yet the plan grades Ariadne's UI with another tool's rubric; Ariadne's own family and complexity scores read "not yet calibrated" until Epic 2.
- Signal: unresolved tension | Where: `origin/main:src/viewer`; `ui/app/graph/[id]/page.tsx` | Detail: two graph interfaces (the static chart viewer and the App graph page) both draw the graph with Cytoscape, on different elkjs versions and different tokens; the passes will polish both without a decision on whether both stay.
- Signal: unresolved tension | Where: `audit.md` recommended change 7; t-051 | Detail: lossy WebP is listed as UI-facing but changes the crawler's capture format and needs an overlay-legibility and mask check "outside the performance lane".
- Signal: hidden assumption | Where: `.pHive/project-profile.yaml:7`, `tech_stack`; `.pHive/audits/` | Detail: the Hive passes assume an accurate profile and an existing `ui-audit/latest.yaml`; the profile says the UI is not built, and the audit file does not exist.
- Signal: hidden assumption | Where: `audit.md` host and load notes | Detail: before-and-after performance numbers assume comparable conditions; the audit's host load moved between 2.4 and 30 and one timing doubled under load (15.3 s against 28 s at 5,049 states).
