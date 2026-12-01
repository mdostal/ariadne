# Run summaries

One file per snapshot, written by `ariadne summarize` (or `ariadne measure --md`). The graphs themselves (`graph.json` and
`graph.sqlite`) stay in `runs/` on dragon and are not committed.

| Date | Target | Role | Viewport | States | Edges | Status | Summary |
|---|---|---|---|---|---|---|---|
| 2026-11-17 | flayr.social | signed-out | desktop 1280x800 | 104 | 1171 | budget-exhausted (30 min) | [desktop](2026-11-17-flayr-signed-out-desktop.md) |
| 2026-11-17 | flayr.social | signed-out | phone 390x844 | 113 | 1110 | budget-exhausted (30 min) | [phone](2026-11-17-flayr-signed-out-phone.md) |
| 2026-11-24 | flayr.social | signed-out | desktop 1280x800 | 33 | 298 | budget-exhausted (8 min, depth 2; Measure validation) | [measures + contrast](2026-11-24-flayr-signed-out-desktop-measures.md) |
| 2026-11-24 | flayr.social | signed-out | desktop 1280x800 | 40 | 213 | budget-exhausted (8 min, depth 2; report validation) | [report validation](2026-11-24-flayr-signed-out-report-validation.md) |
| 2026-12-01 | flayr.social | test-user (signed in) | desktop, tablet, mobile | — | — | **not run yet**: needs dragon's Portunus and gcloud | [pending](2026-12-01-flayr-signed-in-test-user-pending.md) |

## Notes on the first flayr runs (2026-11-17)

- **App version:** `vercel:dpl_99yM7Wv796UTnSXoMqimhbS9CGE4` for both runs.
- **Coverage:** each run used its 30-minute budget. The start page and every depth-1 page (the
  marketing site, pricing, case studies, roadmap, help, docs, legal) were fully explored, and so
  were about half of the depth-2 pages (desktop 23 of 53, phone 31 of 59). No depth-3 state was
  explored. Unexplored states are still recorded with all their controls; only their outgoing
  actions were not tried. A longer budget would finish the help center.
- **Heaviest screens:** the help center dominates. `/help/features/connect-accounts` has 277
  controls in both viewports, most of them hidden (collapsed per-platform sections), and
  `/help/features` has 221. The home page has 98 to 136 controls depending on carousel and menu state.
- **Safety:** about 200 edges per run were mapped and never pressed. These include "Submit a
  video" (Embers), mailto links, outbound "See it live on LinkedIn/YouTube" links and auth links.
  Each run aborted about 2,000 requests (analytics plus every non-GET request). No form was
  submitted and no sign-in was attempted.
- **Known noise, to tune in the flayr config next time:**
  - Carousel buttons ("Previous/Next slide of X's post") are blocked by the conservative `post`
    verb rule. An `allowPatterns` entry such as `^(previous|next) slide of` would let the crawler
    follow them.
  - The rotating home-page carousels create extra home-page states (2 on desktop, 3 on phone). An
    `ignoreSelectors` entry for the carousel region would fold them into one.
  - A few help-center states were "lost" mid-exploration: after an action, the crawler could not
    get back to the same signature, so it stopped exploring that state. This is likely rotating or
    lazily rendered content, not yet diagnosed.
