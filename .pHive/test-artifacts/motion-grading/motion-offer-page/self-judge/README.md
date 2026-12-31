# Ariadne judges its own offer page (motion-offer-page, 2026-12-31)

The UI ran locally: `scripts/env.sh npm run ui -- --port 3417`, with ARIADNE_HOME and ARIADNE_RUNS in
/pantheon/scratch/ariadne/motion-intake-1228/offer-page/judge/. That home holds a copy of the real pinned catalogue
(f394dc9) and Ariadne's own UI snapshot `ariadne-ui-local-desktop-20261202T144745Z`. Its offer was built with:

```sh
ariadne motion offer <run> --kinds solid-buttons,outline-buttons,text-links,tabs-navigation,rows-lists,page-changes
```

That gives 6 kinds with 10 options each, so the page holds 60 live demo frames. Private entries were skipped: there is
no dostal-tools-internal checkout on this host.

## Crawl

`ariadne crawl --config offer-crawl.json --viewports desktop,mobile` ran with the start URL
/motion/offer/<snapshot>, maxDepth 1, maxStates 12, and the app's other routes excluded. Set
`ariadne-motion-offer-local-set-20261231T124201Z` was complete:

| Viewport | States | Edges | Screenshots |
|---|---|---|---|
| desktop | 2 | 33 | 2 of 2 |
| mobile | 3 | 48 | 2 of 3 (one capture skipped: "a masked element or its document changed during the capture") |

Requests refused: 0.

## Contrast (`ariadne contrast --config offer-crawl.json <run>`, themes light and dark)

| Viewport | Theme | Failing elements | needsReview (axe undecided: text over images or gradients) | States audited |
|---|---|---|---|---|
| desktop | light | 0 | 61 | 1 of 2 |
| desktop | dark | 0 | 61 | 1 of 2 |
| mobile | light | 0 | 68 | 1 of 3 |
| mobile | dark | 0 | 68 | 1 of 3 |

The states not audited were reached by a click. Contrast never replays clicks.

## Motion guard

- `node --import tsx --test test/ui-motion-guard.test.ts test/ui-motion-demo-host-guard.test.ts test/ui-source-guards.test.ts test/ui-fold-guard.test.ts`:
  20 of 20 pass. The guard walked 244 files under ui/.
- The page's own files (offer.css, OfferForm.tsx, [id]/page.tsx) hold 0 motion patterns. The one textual hit is a comment
  in OfferForm.tsx that says "No requestAnimationFrame".
- `motionBudget(ui/app/motion.css)`: 0 findings. offer.css: 0 findings (it has no transition, so the whole-file
  reduced-motion block rule does not apply).
- Reduced-motion end states on the pinned catalogue: 118 played, 57 forced, 4 rest, of 179 options
  (end-state-counts.json).

## Screenshots

desktop-light-top.png, desktop-light-kind.png, desktop-dark-top.png, desktop-dark-kind.png, mobile-light-top.png,
mobile-light-kind.png, mobile-dark-top.png, mobile-dark-kind.png.
