# 2026-12-14: GigRadar operator dashboard, three viewports (PANT-2593)

First non-flayr target. A local, single-user Next.js app (GigRadar) with live data and no sign-in, crawled read-only to feed a redesign. Config: [configs/gigradar.json](../../configs/gigradar.json).

## Set

`gigradar-operator-set-20261214T225748Z`, viewports `1440x900`, `720x900` (the T3 side-by-side pane), `390x844,touch`. Bounded mode, 70 states per member, depth 4. Each member stopped on its state budget: 47, 46 and 48 states. All 11 nav routes plus the per-item interview workspace were reached at every size.

## Safety

- The app writes only through Next.js server actions (POST), so `blockMutatingRequests` covers every write. Sent: 14,700 requests, all GET. Refused: 191 POSTs, almost all server-action reads the start page fires on each load.
- `actionPatterns` extended with the app's own verbs (requeue, dismiss, mark, draft, run, verify, resume, capture, connect, ...) so no write control is pressed at all, and the settings checkboxes that change config are refused by name.
- Every link off `127.0.0.1:3917` (job boards, T3 prompt links) is off-origin and not followed. Screenshot masks cover the settings and mail inputs.
- Row counts of the app's 86 tables were compared before and after. The changes found came from the app's own scheduler and a separate import (timestamps), none from the crawl.

## What went wrong on the first try

- The ticket named port 8730; another app answers there. The service runs on 3917.
- One page has 141,455 DOM nodes (2,875 `<details>`). The in-crawl axe collector's 5 s liveness check (`quality.axe`) timed out on it at 1440 and 390 and the state was given up, which also hid the three pages only linked from it. `quality: { "axe": false }` fixed it; the separate `ariadne contrast` pass still runs axe per state.

## Results (720x900)

| | |
|---|---|
| Average score, 13 route kinds | 33.4 (desktop 33.5, phone 33.3) |
| Heavy states | 14 of 46 |
| Contrast failures | 1,869 light, 45 dark |
| Heaviest | start page 64 (321 controls, 105 fields), applied log 60 (815 controls, 39,145 words), apply queue 57 (422 controls) |

Scores move by under a point between 1440 and 390: the layout reflows but nothing collapses. The theme follows `prefers-color-scheme`, so the default `light`/`dark` contrast themes apply without localStorage.

The UX critique and the forecast for the proposed layout live with the app's plans (PANT-2593, PANT-2596), not here: they quote live data.
