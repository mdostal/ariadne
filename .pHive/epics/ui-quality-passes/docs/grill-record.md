# Grill Record — ui-quality-passes

**Source draft:** `.pHive/epics/ui-quality-passes/docs/design-discussion.md` (DRAFT 1, 285 lines)
**CONTEXT.md substrate:** present
**inconsistency_risk_signals:** present (22 signals, `research-brief.md` section 7)
**round_number:** 1
**unresolved_count:** 31
**Generated:** 2026-12-01T20:58:46Z

## Summary

- Vocabulary mismatches: 5 findings
- Hidden assumptions: 11 findings
- Unresolved tensions: 9 findings
- Convention violations: 3 findings
- Posture mismatches: 3 findings

Line numbers are the draft's. "Merged tree" means commit `7567073` on `lane/merge-main` (worktree `/pantheon/code/worktrees/ariadne/lane-ui2`), which the draft's author did not have. The read-only checks behind these findings are listed in Notes.

## Vocabulary mismatches

- **V1** — "pass" carries four meanings, and a fifth arrives with the merged tree.
  - Draft location: line 7 ("every quality pass", "grade with it as a pass"), line 25 ("pass/fail flow runner"), line 76 ("Proposed pass line"), line 132 ("The performance pass").
  - Reference: line 3 fixes "device size", "view" and "page state" but not "pass". The merged tree adds `src/contrast.ts`, whose header calls itself the "Contrast pass" (class `ContrastPass`, command `ariadne contrast`), a crawl-side stage and not a review of Ariadne's UI.
  - Question for planner: which single meaning does "pass" keep in this epic, and what are the other four called?

- **V2** — "view" is defined as one route of the UI, then counted and ruled on as something wider.
  - Draft location: line 3 ("**view** for one route of the UI"); line 171 ("17 views"); line 76 ("every view at 4.0 or better"); line 116 ("on every view"); line 156 (the viewer and guide client "get graded by the same personas").
  - Reference: 17 is 14 routes, the 404, the chart viewer and the guide client. The research describes the guide client as "an embeddable widget that runs inside the host app, not a page", and the chart viewer as a static site with its own graph and Table views. Section 3.8 keeps changes to both "narrow", while lines 16, 17, 76 and 116 apply rules to "every view".
  - Question for planner: for each of the scorecard, the pass line and the nine "clean" conditions, is the set 14, 15 or 17, and what counts as one view of the chart viewer and of the guide client?

- **V3** — a visual user "drives a flow toward its goal" in one place and follows scripted steps in another.
  - Draft location: line 47 ("drives a short flow toward its goal"); line 51 ("Gives up after three wrong taps"); line 59 (persona block sets "patience"); line 68 ("the flow completes in the scripted steps").
  - Reference: `simman-findings.md` section 7, "`run` executes only authored steps"; `synthesize` cannot act without interactive approval. No listed PR adds goal-seeking navigation, so nothing in the plan can take a wrong tap or give up.
  - Question for planner: is a visual user a scripted scenario judged in a persona's voice, or an agent that chooses its own steps, and if scripted, what does "patience" change in a run?

- **V4** — "human" and "manual" are used for a step the draft assigns to a Hive agent.
  - Draft location: line 177 ("human confirmation of findings"); line 167 ("once the ui-designer or a deterministic check confirms it"); line 173 ("keep whichever the ui-designer agrees with more often"); lines 246-247 (under `Manual:`).
  - Reference: `ui-designer` is a Hive reviewer persona (`simman-findings.md` section 3; `ui-surface-findings.md` section 7), which is a model. The first risk's mitigation and the choice of judge both rest on it.
  - Question for planner: is the confirming party a person or the ui-designer agent, and if it is the agent, what in the plan is not a model checking a model?

- **V5** — "the pass line" has three parts, and later sentences point at it without saying which.
  - Draft location: line 76 (no cell at 1 or 2; every view at 4.0 or better; every deterministic check green); line 165 ("limited to cells under the pass line"); line 167 ("Whatever is still under the line"); line 207 (question 4 restates it as "no cell under 3").
  - Reference: a cell at 3 is not under the cell rule but can pull its view under 4.0; a failed deterministic check has no cell at all.
  - Question for planner: what exactly does fix round 2 take in: cells at 1 or 2, every cell of a view under 4.0, failed checks, or all three?

## Hidden assumptions

- **H1** — Draft assumes the merged tree does not exist yet and plans around waiting for it.
  - Draft location: line 41 ("`src/config.ts:66` on this branch still allows 1,000,000"); line 160 ("Epic 1's merged tree lands"); line 179 ("The merged tree is not there yet (high)"); line 192 ("must reach `dev`").
  - Why this matters: the tree exists as `7567073` on `lane/merge-main`, with the cap at `041ce68` (`src/config.ts:72`, `MAX_HARD_MAX_STATES = 5000`) and the crawler fixes at `5b35f00`. Three of the draft's "unverified" claims about the other two interfaces hold there (`viewer.css:34` at 32px, the file line counts, `guide.js:147` `transition:all .15s`). A prerequisite and a high risk are written against a state that has changed, and "must reach `dev`" names a PR merge that nobody in the draft owns.
  - Question for planner: which commit do stories cite and build on, and is reaching `dev` a real precondition for starting or only for shipping?

- **H2** — Draft's performance and self-scoring sections do not reflect what the merged tree contains.
  - Draft location: line 37 and line 138 (baseline "at 5,049 states"); line 134 (synthetic sets "at 1x, 10x and 33x"); line 72 (Readability check "axe contrast"); line 78 (Ariadne's own leaf values as a stretch column).
  - Why this matters: the per-member ceiling is now 5,000 states (`src/crawler.ts:356`), so the audit's worst-case point is a size the product no longer produces. The merged tree also carries Ariadne's own contrast pass (`src/contrast.ts`: axe `color-contrast` per theme, with WCAG ratio and APCA), switched off (`CONTRAST_ENABLED = false`) until it is ported onto the guarded probe browser on `lane/contrast-port`. The draft names neither, so the scorecard's "Ariadne's own values" column and the readability check are specified without them.
  - Question for planner: does the 33x point stay at 5,049 or move to the ceiling, and is the contrast pass in or out of this epic's readability evidence?

- **H3** — Draft assumes nobody is known to review or merge SimMan PRs.
  - Draft location: line 178 ("Five needed PRs to another repo, with no reviewer named"); line 193 ("write access, a reviewer"); line 210 (question 7); line 275 ("Cross-team coordination: yes").
  - Why this matters: checked live, the account these sessions use (`mdostal`) has admin on `firefly-events/simman`, `main` is unprotected, and PRs #1 and #2 were each opened and merged by one author (`Nova36`) with zero reviews. A "high" risk, a dependency and an owner question rest on something that was a one-line check.
  - Question for planner: given that state, what remains of the "SimMan PRs stall" risk, and what review does a SimMan PR get before it is merged?

- **H4** — Draft treats SimMan PRs as an internal matter; the repository is public and published to npm.
  - Draft location: line 15; lines 84-91; line 228 ("one live smoke run per PR against the sandbox").
  - Why this matters: PR text, review threads and any attached smoke-run evidence are public, and that evidence would be screenshots and reports of Ariadne's UI. PR 2 also changes default behaviour for every SimMan user ("skip the judge on native steps"). Neither is mentioned.
  - Question for planner: what may a SimMan PR show or say about Ariadne, and is skipping the judge on native steps a default or an option?

- **H5** — Draft assumes "run from those checkouts" yields one runnable SimMan with all five needed PRs.
  - Draft location: line 93 ("the harness runs SimMan from those checkouts, so an unmerged PR does not block"); line 164 ("Same rubric version, same judge model, same data"); line 89 (PR 6 "needed only if `keyboard-only` stays"); lines 161-162 (PRs 1 to 3, then 4 and 5; PR 6 is not placed).
  - Why this matters: a grading run needs PRs 2, 3, 4 and 5 in one tree, and PR 6 if the keyboard persona is in the baseline. Separate unmerged branches do not give that. The comparability clause pins rubric, model and data but not the SimMan commit, so the baseline and the final grade can be produced by different judge code.
  - Question for planner: which SimMan commit does each graded run use, how is it recorded, and where does PR 6 sit relative to the baseline?

- **H6** — Draft's call count assumes every persona looks at every view, in one call, with nothing else calling the model.
  - Draft location: line 171 ("roughly 25 looks per persona, so 125 look calls per grading run", "about 500 look calls, plus scenario development").
  - Why this matters: the five personas have short, different goals on named screens (lines 51-55), which does not obviously reach all 17 views each. The count leaves out the locate calls of `vision` steps (one to three per attempt, up to three attempts), the ten-screen judge comparison across two providers (line 173), retries, and scenario development, which is unquantified. Token cost is "unknown until PR 2 reports it", yet line 185 wants a spend ceiling set before the baseline.
  - Question for planner: which cells does each persona actually score, and what is the first point at which a measured cost per run exists?

- **H7** — Draft gives no wall-clock figure for any part of the loop.
  - Draft location: line 103 ("one worker and a full build each time"); line 171 (calls only); line 184 ("E2E time grows (medium)"); lines 160-165 (six loop steps, four graded runs).
  - Why this matters: SimMan runs one scenario per invocation with a fresh browser, at least 1.7 s of fixed waits per step and a 90 s per-request timeout, and no rate limit on the shared Gemini key is considered. The new mobile specs cover every view, in its main page states, at two device sizes, in light and dark, and every lane's e2e cycle lengthens. No duration of today's e2e suite appears in the draft or the research. For a loop meant to run with little waiting, neither a run nor a round has an expected length.
  - Question for planner: how long is one graded run, one e2e run with the new projects, and one fix round expected to take, and what is that based on?

- **H8** — Draft assumes two baseline runs measure the grade's noise, and that a steady grade is a correct one.
  - Draft location: line 76 ("run the baseline twice to measure how much the model disagrees with itself"); line 177 ("pinned rubric and model, the doubled baseline").
  - Why this matters: two samples per cell on an integer 1 to 5 scale give one difference per cell. The Anthropic adapter sends `temperature: 0`, so two runs may agree almost exactly and still be lenient or wrong. Nothing compares the grade with the owner's judgement; Epic 1's design discussion (line 345) records that the founder "considers our own UIs poorly designed", while the pass line asks the model for 4.0 on every view.
  - Question for planner: what evidence would show the grade tracks what the owner means by "grade", as opposed to showing only that it repeats?

- **H9** — Draft assumes a grading run can start and finish with nobody present.
  - Draft location: line 173 ("Keys come from Portunus at run time, injected into the process environment only"); line 171; line 74 (means over applicable cells).
  - Why this matters: the draft does not say whether Portunus resolves a key without a prompt in an unattended session, and no key was set in the research shell. It also says nothing about a call that times out, is rate-limited or returns unparseable output part-way through 125 looks: whether the cell is retried, scored "n/a" (which changes the means), or the run is void.
  - Question for planner: what happens to a run, and to the loop, when a key cannot be resolved or a cell cannot be scored?

- **H10** — Draft assumes the Hive execute loop can carry stories whose code, tests and review live in another repository.
  - Draft location: line 93 ("PR work happens in `/pantheon/code/worktrees/simman/<branch>`"); line 228; line 264 ("SimMan PRs (5 to 7)" counted as stories of this epic).
  - Why this matters: SimMan's CI has no browser and no key, so each PR's live smoke run depends on Ariadne's sandbox story (section 3.4), a cross-repository ordering the draft's step 2 runs "in parallel". The draft does not say how a story in `firefly-events/simman` is reviewed, integrated and marked done from an epic whose state lives in Ariadne's `.pHive/`.
  - Question for planner: where does a SimMan story's branch, review verdict and done state live, and what does its smoke run need from Ariadne first?

- **H11** — Draft assumes one sandbox script can also put the chart viewer and the guide client in front of the personas.
  - Draft location: line 97 ("The same script serves the chart viewer over HTTP ... and a small host page that loads the guide client"); line 156 ("Both get graded by the same personas").
  - Why this matters: the sandbox points `ARIADNE_BIN` at a stub CLI, while the chart viewer is a site generated from a snapshot and the guide client is served by `ariadne guide serve` and walks a user through a host app that must match a graph. The personas' goals name screens of the Next.js app (lines 51-55); none has a goal in the viewer or the guide.
  - Question for planner: what data and which real commands stand behind the viewer and guide client in the sandbox, and what is a persona trying to do there?

## Unresolved tensions

- **U1** — Draft makes the model grade a gate, says the posture forbids that, builds a fallback, and asks the owner, all at once.
  - Draft location: line 17 ("enforced by Playwright"); line 76 ("every view at 4.0 or better", "The checks have a veto", "never the baseline"); line 126 (clean condition 9, persona scores "at 4 or better"); line 177 ("the pass rule falls back to the checks"); line 208 (question 5).
  - Tension: condition 9 puts a model score inside the definition of "clean" that done item 3 says Playwright enforces, so the deterministic side of the veto is not deterministic, and the fallback in line 177 does not say whether condition 9 goes with the grade.
  - Question for planner: with the grade removed, is every remaining gate deterministic, and does condition 9 stay inside "clean" or move to the scorecard?

- **U2** — Done is stated as absolute, and the loop is bounded.
  - Draft location: line 17 ("Every view meets ... 'clean'"); line 18 ("fixed or explicitly deferred"); lines 165-167 ("Stop after the final grade ... Whatever is still under the line goes to triage").
  - Tension: after two fix rounds a view can still fail "clean" or sit under 4.0, and the draft both stops there and lists "every view meets" as what done looks like.
  - Question for planner: when the loop stops with views still under the line, is the epic complete, and which of the five done items allow deferral?

- **U3** — Twenty-one open questions are put to an owner who wants a continuous loop with little waiting.
  - Draft location: lines 204-224.
  - Tension: the 21 items hold about 30 separate decisions (question 2 has three, 15 has four, 16 has three, 7 and 19 two each). None is marked blocking or non-blocking, and none carries a default that applies if it goes unanswered. Six are already decided in the draft's own text (3, 6, 9, 14, 21 and the second half of 7), one is a fact that was checkable (first half of 7), one is answered by the project's stated posture (5), and one cannot be answered yet by anyone (the spend ceiling in 19, since cost is unmeasured). The per-question evidence is in Notes.
  - Question for planner: which questions truly need the owner before stories can be written, and what does the plan do with each of the others if no answer comes?

- **U4** — Owner approvals sit on the critical path of a loop meant to run unattended.
  - Draft location: line 128 ("get it approved before fixing them"); line 151 ("Each needs a decision"); line 185 ("a spend ceiling should be set before the baseline"); line 213 (question 10); line 248 ("owner signs off the mobile addendum and the final scorecard").
  - Tension: fix round 1 starts with mobile (line 163), and the six ranked views are most of the mobile work, so the addendum approval gates the first fixes. The spend ceiling gates the baseline, and four drift decisions gate visual-QA fixes. Each is a point where the loop waits for a person.
  - Question for planner: at each of these four points, what does the loop do while it waits, and who other than the owner may decide?

- **U5** — SimMan capability must "land through PRs", and the epic may also finish without them merged or without them at all.
  - Draft location: line 15 ("The capability lands through PRs"); line 59 ("because the owner said to PR"); line 93 ("an unmerged PR does not block Ariadne's work"); line 178 ("score from captures in an Ariadne harness ... with no PR"); line 210.
  - Tension: done item 1 reads as merged PRs, the working plan reads as open PRs, and the fallback reads as no PR, which contradicts the reason given in line 59 for putting the mechanism in SimMan.
  - Question for planner: is done item 1 met by an open PR, a merged PR or a release, and is the no-PR harness still an allowed outcome?

- **U6** — The draft keeps one epic, counts 30 to 35 stories, and cannot yet write a large share of them.
  - Draft location: line 9 ("I keep that scope"); line 224 (question 21); line 264 ("I count 30 to 35 stories"); lines 277-282 ("Unknowns: 8 ... can each change scope"); line 285 (`SCOPE_CLASS: single-epic`).
  - Tension: `SCOPE_CLASS` asserts what question 21 asks. The count covers instruments and named fixes, but the content of fix rounds 1 and 2 depends on what the baseline, the design review, visual QA, the polish audit and the new mobile checks find during execution (line 161, "recording what fails"; line 165). The six or seven mobile stories are for views "likely to break (unverified)". The count also omits the profile refresh, the mobile addendum and the new cross-cutting concerns it names as work (lines 149, 128, 199).
  - Question for planner: how do stories that only exist after a grading run enter a plan written before it, and does the count stand once they are included?

- **U7** — Instruments run in parallel, and timings need a quiet host.
  - Draft location: line 161 ("Instruments, in parallel ... the performance baseline including the phone profile"); line 145 ("32-core shared host", "Every timing records the load average"); line 183 ("one 15 s timing became 28 s under load").
  - Tension: step 2 runs the performance baseline beside two new Playwright projects, axe at new sizes, SimMan smoke runs and other lanes' builds, on a host where load alone doubled a timing. Recording the load average describes the problem without making before and after comparable.
  - Question for planner: under what host condition is a timing taken, and what happens to a before-and-after pair measured at different loads?

- **U8** — Several acceptance thresholds are left to be set during execution.
  - Draft location: line 121 ("a threshold I am proposing"); line 132 (t-051 "conditional on" a legibility and mask check); line 145 ("I'd set budgets from the baseline run and not invent them here"); line 76 (changes "smaller than that" reported as no change); line 173 ("whichever the ui-designer agrees with more often").
  - Tension: stories need testable acceptance criteria when written, yet the performance budgets, the legibility criterion for lossy WebP, the noise margin and the judge choice all depend on runs inside the epic, with no named decider and no rule for turning the measurement into the threshold.
  - Question for planner: for each of these, who sets the number, by what rule, and can the loop continue without a person at that step?

- **U9** — Findings must carry their screenshot, and the screenshots are deleted when the epic ships.
  - Draft location: line 63 ("the screenshot it was seen in"); line 167 ("goes to triage with its evidence"); line 223 ("screenshot evidence would stay in scratch and be deleted after the epic ships").
  - Tension: the committed scorecard and the triaged leftovers both point at evidence the host rule's clean-up removes.
  - Question for planner: what evidence does a triaged finding still have after clean-up?

## Convention violations

- **C1** — Draft asks, or plans to wait, where the live state could be checked.
  - Draft location: line 210 (question 7); line 179 and line 160 (waiting on the merged tree); line 39 ("everything about them is unverified against the merged tree"); line 78 ("Whether Ariadne can crawl its own UI ... is unverified"); line 29 ("No full run with a live model on Linux is recorded anywhere").
  - Convention: `/home/mdostal/.claude/projects/-pantheon-code-ariadne/memory/verify-live-state-dont-wait.md` ("When work is blocked on an external condition I can check myself, check it and act").
  - Question for planner: which of the draft's "unverified" and "who" items are checked before stories are written, and which are left unverified on purpose?

- **C2** — Draft says Epic 1's rules still hold, and leaves two interfaces that break them as they are.
  - Draft location: line 197 ("No inline styles, palette tokens only ..."); line 156 ("I would not move the chart viewer to the Portunus tokens", "leave the guide client's look neutral", "They come from another team's branch"); line 186 (new files are unguarded unless named); line 219 (question 16, "Does their owning team need to agree?").
  - Convention: Epic 1's source guards (`test/ui-states-columns.test.ts:112-141`, `test/ui-graph-color-filter.test.ts:111-119`) and research signal 16 (inline `cssText`, hard-coded colours, a manual Dark toggle). The owning team is never named, and after the merge both interfaces sit in this repository on the epic's own branch. The unguarded-new-files risk has no mitigation.
  - Question for planner: do Epic 1's rules apply to `src/viewer` and `src/guide-client` or stop at `ui/`, who is the other team, and are new files added to the guards?

- **C3** — Draft's act runs let writes through, against the planner input's blocking constraint.
  - Draft location: line 99 ("That bends the planner's 'plus request blocking' rule for those flows, so it is question 8"); line 211.
  - Convention: `planner-input.md` line 50 ("use the e2e stub CLI and a throwaway ARIADNE_HOME, plus request blocking"), listed under the orchestrator's "Facts and constraints", not in the owner's verbatim request. Its stated purpose is that a run "must never start real crawl or measure jobs".
  - Question for planner: is this the orchestrator's constraint to interpret or the owner's to waive, and does a write that reaches only the stub meet its purpose?

## Posture mismatches

- **P1** — Draft proposes a model judgement as a pass condition, in a project whose posture is that an LLM judge is "never the baseline".
  - Draft location: line 76 (pass line; "I want the owner to decide how much weight the grade carries"); line 47 (a visual user "drives" a flow, with `vision` steps choosing where to click).
  - Posture reference: `.pHive/CONTEXT.md` Conventions ("An LLM may label states or fill forms, but it never drives the crawl"; "When in doubt, block"); `.pHive/epics/ui-complexity-scoring/docs/research-brief.md:24`.
  - Question for planner: is the gate an explicit, justified departure from that posture, or does the posture already answer question 5?

- **P2** — Draft grades Ariadne's UI with another tool's rubric and makes Ariadne's own measurement of itself a stretch.
  - Draft location: line 78 ("this is a stretch story, not a dependency"); line 209 (question 6); line 278 ("whether Ariadne can crawl itself" listed as an unknown).
  - Posture reference: `.pHive/project-profile.yaml:15` ("Ariadne should also be able to crawl and score its own UI"); research signal 18.
  - Question for planner: is leaving the self-crawl unverified and optional a stated deviation from the north star, and what would it take to know whether it works before the stories are written?

- **P3** — Draft's order produces the first grade only after every instrument is built, and does not place the first live SimMan run.
  - Draft location: lines 160-162 (prerequisites, then instruments, then "SimMan PRs 4 and 5, the roster, rubric and scenarios, then two baseline runs"); line 262 ("the sandbox, the SimMan PR stream and the mobile checks as the first slices"); line 29 ("No full run with a live model on Linux is recorded anywhere").
  - Posture reference: `hive/agents/tpm.md` ("The first vertical slice should be the thinnest possible proof of concept"); `~/.claude/hive/memories/tpm/working-state-invariant.md`. Three of the eight unknowns (SimMan's live behaviour on Linux, cost per run, the Claude adapter) resolve only on a live run, and five PRs sit ahead of the first score.
  - Question for planner: at which step does one persona first score one view end to end against the sandbox, and what in the order depends on that having worked?

## Notes

**Checks run for this pass (all read-only).**
- `git worktree list` and `git log` in the Ariadne worktrees: `lane/merge-main` and `lane/contrast-port` are at `7567073` ("Merge origin/main ... into ui-complexity-scoring"), on top of `041ce68` (5,000-state cap) and `5b35f00` (slow-page and redeploy fixes). `lane-ui2` has uncommitted edits to `.pHive/CONTEXT.md` and `README.md`.
- Merged tree: `src/viewer/` (67, 341, 124 and 653 lines), `src/guide-client/guide.js` (396), `src/contrast.ts` (303, disabled), `src/digest.ts`, `src/chart-site.ts`, `src/guide-server.ts`. Root `package.json` has `elkjs` 0.10.2 and `playwright` 1.64.1; `ui/package.json` has `elkjs` 0.12.1 and `@playwright/test` 1.64.1.
- `gh api repos/firefly-events/simman` as `mdostal`: public, permissions admin, `main` not protected. `gh pr list`: PRs #1 and #2 both authored and merged by `Nova36`, zero reviews; who that account is was not checked. CI runs unit tests on Node 20.19 and 22; a release publishes to npm on a `v*` tag.
- "Visual user" and "persona": zero hits across all 45 SimMan commits and its three remote branches apart from `CODE_OF_CONDUCT.md`, and none for "visual user" in the Markdown, YAML and source files under `/pantheon/code` (worktrees excluded). The research's reading stands; nothing exists to "pull in".
- Not checked: whether Portunus resolves a key without a prompt, any live SimMan run, the duration of the current e2e suite, and whether the merged tree's tests pass.

**The 21 open questions against evidence already in hand.** This is where an answer already appears, not a ruling on it.

| Q | Evidence already in the draft, the inputs or the live state |
|---|---|
| 1 | The orchestrator's reading was told to the owner and "not yet contradicted" (`planner-input.md` line 13). V3 is open inside the team's own definition. |
| 2 | Three questions. Roster detail; no owner-only input identified. `keyboard-only` turns on PR 6, sized "small". |
| 3 | Decided at line 59, with the owner's own words as the reason. |
| 4 | Rubric detail; depends on question 5. |
| 5 | The project posture is quoted at line 76; the fallback is written at line 177. |
| 6 | Decided at line 78 ("a stretch story, not a dependency"). |
| 7 | First half checkable (H3). Second half decided at line 93. |
| 8 | The constraint is the orchestrator's (C3). |
| 9 | Decided at line 173 ("only signed-out or fixture data is used"). |
| 10 | Asks for an approval step (U4). |
| 11 | Product direction. `planner-input.md` line 48 says loopback-only "by design"; line 21 puts real phones out of the plan. No evidence found for what is planned later. |
| 12 | The owner-told reading includes "tablet (768x1024, touch)" (`planner-input.md` line 25), which the width-keyed rule cannot meet. |
| 13 | Matches item 3 of the orchestrator's reading. |
| 14 | `planner-input.md` line 54: "must respect that or put the question to the owner". Line 152 respects it. |
| 15 | Four decisions on a founder-approved brief. No evidence found that settles them. |
| 16 | Three questions. The other team is unnamed (C2). |
| 17 | The host has no screen reader (line 150); no alternative is offered to choose between. |
| 18 | Loop detail; no owner-only input identified. |
| 19 | Provider: a comparison is already proposed at line 173. Ceiling: cost is unmeasured until PR 2 (H6). |
| 20 | `.pHive/CONTEXT.md` Key paths: "`docs/runs/`: committed run summaries". See U9. |
| 21 | Asserted at lines 9 and 285. |

**Other observations, not counted as findings.**
- The `low-vision-zoom` persona's 720x450@2 stand-in is flagged by the draft as its own inference (line 57). The verification plan lists that size (line 237), but "clean" is defined only at 390x844 and 768x1024.
- Clean condition 2 asks 44x44 for every target while condition 7 adds axe's WCAG 2.2 target-size rule, whose floor is 24. The two are compatible, but the draft does not say the second is redundant where the first holds.
- Line 264's parts sum to 31 to 35, not 30 to 35.
- Line 63 requires a finding for any score under 4, and line 74 defines 4 as "good with minor issues", so a 4 has issues that need not be written down.
- Research signals with no finding here because the draft handles them: signal 5 (animation rule, line 152), signal 9 (tablet targets, line 114 and question 12), signal 10 (two "scenario" formats, line 59), signal 11 (viewport and state, line 3), signal 13 (fixed ports, line 97), signal 20 (t-051, line 132), signal 21 (stale profile, line 149).

## Out of scope (this pass)

Grill does NOT propose solutions, score quality, gate work, or prioritize findings. Each finding ends with a question for the planner; the planner's job is to revise the draft (or document accepted deviations) before stories are written.
