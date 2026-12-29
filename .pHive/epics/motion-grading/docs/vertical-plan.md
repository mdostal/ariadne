# Vertical Plan: motion-grading

Scale: medium (design discussion rev 2, §8). This plan combines the horizontal scan and the vertical slices. The structured outline is deferred until the epic is picked up from the backlog. Each slice leaves the product working, and the beta stays off by default the whole way.

## Horizontal scan: the layers this touches

| Layer | What changes | Stories |
|---|---|---|
| Decisions and contracts | D22; Q5 `motion.json`, Q6 `motion-edges.json`; `motion` config (left out of `configHash`) | motion-d22-contracts |
| Fixtures | `/v2/motion/*` lab with exact declared motion and safety traps | motion-lab-fixtures |
| Probe layer (post-crawl) | Probe targets, probe interceptor, `ariadne motion`, measures, frequency class, frames | motion-probe-interceptor, motion-pass-capture, motion-frames |
| Crawler | Observation around `perform()` (no new action) | motion-crawl-observation |
| Rules | Eight motion checks plus `motion-flight`; own version, thresholds and classes | motion-checks, motion-crawl-observation |
| Read layer and routes | `src/read/motion.ts`, `/api/motion-frame` | motion-read-api |
| Review UI | Motion (beta) panel, set section, edge display, panel display | motion-ui-panels, motion-edges-ui, motion-panel |
| Dev tooling | SimMan fit spike; motion panel on the user's own key and limit, with their own judges or command | motion-panel-simman-fit, motion-panel |
| Calibration and docs | Re-measure at the pass commits, report, docs, public skills | motion-calibration-corpus, motion-docs-skill |
| Preferences (rev 3) | Named owner picks beside the panel's view; accessibility never a preference | motion-human-preference |
| Catalogue (dostal-tools) | At least ten options per kind across twelve kinds, tested | motion-option-catalogue |
| Offer and apply (rev 3) | `ariadne motion offer` (option sets, live demos, picks, house defaults), `ariadne motion apply` (a patch) | motion-options-offer, motion-picks-apply |

## Vertical slices

```mermaid
graph LR
  accTitle: motion-grading story dependency graph
  accDescr: Six slices from contracts and lab to calibration; parallel-eligible stories marked with their rationale
  d22["motion-d22-contracts ‖ bounded-slice"]
  lab["motion-lab-fixtures ‖ bounded-slice"]
  d22 --> safety[motion-probe-interceptor]
  lab --> safety
  safety --> capture[motion-pass-capture]
  capture --> frames[motion-frames]
  capture --> checks[motion-checks]
  frames --> read[motion-read-api]
  checks --> read
  read --> ui[motion-ui-panels]
  d22 --> observe[motion-crawl-observation]
  lab --> observe
  observe --> edgesui[motion-edges-ui]
  ui --> edgesui
  frames --> fit["motion-panel-simman-fit ‖ read-only"]
  fit --> panel[motion-panel]
  ui --> panel
  checks --> corpus[motion-calibration-corpus]
  panel --> corpus
  ui --> docs[motion-docs-skill]
  checks --> docs
  corpus -.-> exit["motion-beta-exit (parked)"]
  checks --> pref[motion-human-preference]
  panel --> pref
  cat["motion-option-catalogue ‖ bounded-slice (dostal-tools)"]
  cat --> offer[motion-options-offer]
  pref --> offer
  capture --> offer
  offer --> apply[motion-picks-apply]
```

Legend: `A --> B` means B depends on A. `‖` marks a story that may run in parallel with its peers, with its rationale.

| Slice | Stories | Working state after it |
|---|---|---|
| S1 Lab and contracts | motion-d22-contracts, motion-lab-fixtures | D22 decided; contracts and config exist; the lab serves. Nothing runs motion yet |
| S2 Motion pass | motion-probe-interceptor, motion-pass-capture, motion-frames | `ariadne motion` (beta) writes `motion.json` with measures and frames on signed-out runs |
| S3 Checks | motion-checks | `motion.json` carries findings; `ariadne check` is unchanged |
| S4 UI | motion-read-api, motion-ui-panels | People see Motion (beta) in the review UI |
| S5 Crawl observation | motion-crawl-observation, motion-edges-ui | Opt-in observation of real presses, signed-in too; `motion-flight` |
| S6 Panel, calibration, docs | motion-panel-simman-fit, motion-panel, motion-calibration-corpus, motion-docs-skill | Advisory panel, calibration report, docs |
| S7 Beta label (parked) | motion-beta-exit (parked) | Not planned: the beta flag stays, maybe for good; only an owner decision would take it off |
| S6 (rev 3) | motion-human-preference | Owner picks are named preferences, shown beside the panel's view |
| S8 Motion improvement for any site (rev 3) | motion-option-catalogue, motion-options-offer, motion-picks-apply | A site that asks gets option sets per kind (ten by default), people pick, Ariadne writes a patch |

S5 depends only on S1, so it can run alongside S2–S4 once S1 lands. `motion-edges-ui` waits for S4.

## Traceability

| Requirement (owner request and planning input) | Stories |
|---|---|
| Deterministic motion measures per interaction | motion-pass-capture, motion-crawl-observation |
| Reduced-motion compliance | motion-pass-capture (reduce mode), motion-checks (`motion-reduced-motion`) |
| Not too excessive, too fast/slow or too wild | motion-checks (slow, far, wild, snap, autoplay), motion-crawl-observation (flight) |
| Layout shift from motion | motion-pass-capture (`animates_layout`, `neighbour_shift_px`), motion-checks (`motion-layout`) |
| Motion report in the UI (filmstrips, flags) | motion-frames, motion-read-api, motion-ui-panels, motion-edges-ui |
| Optional persona panel, opt-in, costed, cached ("do that with the 30 agents… learn the process… build that into a feature") | motion-panel-simman-fit, motion-panel |
| Calibration against the three recorded passes | motion-calibration-corpus |
| Beta flag | motion-d22-contracts (`motion` section, D22 beta boundary), motion-ui-panels (beta labels), motion-beta-exit |
| Local-first, deterministic in CI without API keys | D22; motion-panel (skips without a key, never in CI); all tests assert declared values |
| Skills and process | motion-docs-skill (public skill pointers) |
| People choose; the panel advises ("human engagement does matter and there can be preference") | motion-human-preference |
| Offer motion options for any site that asks: ten per thing by default, adjustable, defaults across sites | motion-option-catalogue, motion-options-offer, motion-picks-apply |

Mapped: 12 of 12. Gaps: none. Known product gaps (faint feedback under 3:1, no-op clicks, rAF and canvas motion) are documented in the checks story and in `docs/motion.md`. They are not planning gaps.

## Metrics

METRICS:
- motion-pass-capture — motion.lab.measures_exact (up): 0 → all lab pages with declared motion; window: story test step; verify_at: test
- motion-checks — motion.lab.planted_defects_found (up): 0 → every planted defect; window: story test step; verify_at: test
- motion-panel — motion.panel.usd_per_run (down): 1.61 → at or under 1.61 per 12 probes × 30 judges; window: first two runs; verify_at: test
- motion-calibration-corpus — motion.calibration.mapped_flag_agreement (up): unmeasured → reported (informative; there is no beta exit bar); window: calibration report; verify_at: review
- motion-option-catalogue — motion.catalogue.options_per_kind (up): 5 → at least 10 for each of 12 kinds; window: story test step; verify_at: test
- motion-options-offer — motion.offer.kinds_with_full_set (up): 0 → 1.0; window: story test step; verify_at: test
- motion-picks-apply — motion.apply.accessibility_findings_after (down): unmeasured → 0; window: story test step; verify_at: test

UN-FALSIFIABLE (each with its full justification in the story YAML):
- motion-d22-contracts
- motion-lab-fixtures
- motion-probe-interceptor
- motion-frames
- motion-read-api
- motion-ui-panels
- motion-crawl-observation
- motion-edges-ui
- motion-panel-simman-fit
- motion-docs-skill
- motion-beta-exit
- motion-human-preference

GATE_FAILURES: none.

## UI stories (delegated to /design at pickup)

motion-ui-panels, motion-edges-ui and motion-panel carry a `ui-design` step that delegates to `/design` before `implement`. The wireframes are produced when the epic leaves the backlog.

## Rev 4 (2026-12-28): slice S9, the dostal-tools intake (design discussion 3.12)

S8 is re-sliced: the offer needs only the catalogue and a snapshot, so S8 and S9 can ship before S2 to S6.

```mermaid
graph LR
  accTitle: Rev 4 build order for the dostal-tools intake
  accDescr: Wave 1 builds the catalogue format, the private detectors and the CTA judge part in parallel; wave 2 fills the catalogue and bumps the judge pin; wave 3 is the offer, then apply and docs
  cat["motion-option-catalogue (dostal-tools)"] --> harv["motion-catalogue-harvest ‖ bounded-slice"]
  cat --> na["motion-catalogue-new-a ‖ bounded-slice"]
  cat --> nb["motion-catalogue-new-b ‖ bounded-slice"]
  det["motion-detectors-gap (dostal-tools-internal) ‖"] --> pin[judge-pin-and-kinds]
  cta["judge-cta-check ‖ bounded-slice"]
  harv --> offer[motion-options-offer]
  cat --> offer
  offer --> apply[motion-picks-apply]
  nb --> docs[motion-intake-docs]
  na --> nb
  cta --> docs
  pin --> docs
  offer --> docs
```

| Wave | Stories (parallel within a wave) | Repo | Leaves working |
|---|---|---|---|
| 1 | motion-option-catalogue; motion-detectors-gap; judge-cta-check | dostal-tools; dostal-tools-internal; Ariadne | A valid seeded catalogue; detectors 1.2.0 tagged; the judge prints CTA suggestions |
| 2 | motion-catalogue-harvest; motion-catalogue-new-a; motion-catalogue-new-b (turns the ten-per-kind rule on last); judge-pin-and-kinds | dostal-tools; Ariadne | Fifteen kinds with ten options each; the judge files options by kind |
| 3 | motion-options-offer, then motion-picks-apply | Ariadne | `ariadne motion offer` and `apply` (beta) |
| 4 | motion-intake-docs | both dostal-tools repos, Ariadne | Skills and decisions match what shipped |

The offer can start in wave 2 against a fixture catalogue built from motion-option-catalogue's format; it pins the
real catalogue once the harvest has merged.
