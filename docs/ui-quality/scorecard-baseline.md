# Scorecard: baseline

Built by `scripts/ui-quality/scorecard.ts`. The gate is the deterministic checks and tests plus no open confirmed blocker or
major finding (planner decision 5). Scores advise: each cell is the lowest per-image median across scroll stops, with its
range and stop. No score is combined with another, compared with a line or used by a gate.

## Header

| Field | Value |
|---|---|
| Build SHAs | current `8402e786661e5cbe5cd4b904ce95955cbf1138f0`; baseline none recorded; in the judge reports `8402e786661e5cbe5cd4b904ce95955cbf1138f0` |
| Seed id | `88105fd51c50c4f3bea731cec38141bd0bb05b082609038afc00e3de7708891d` |
| SimMan SHA, capture | `b260b746fdcb1cadb0e28fc562013bdc16deef53` |
| SimMan SHA, judging | `b260b746fdcb1cadb0e28fc562013bdc16deef53` |
| Prompt hash | `2d3e0e020105d883553c7113848c0c0482a75ca59fded8e87a7a6a2ede08c186` |
| Rubric hash | `0e741d2b1ec406e69dbdd0eb8b6c7e7a09f3fb6d6e4f41751f7b2693a2a35e28`, `11e447c279c07a950bed3bebd82ba2bed76da145c9e860f8e3bab0c2dae93cdc`, `1c1a72a02eb3a505ed99993b7662ebbf1d1ba8a699f4f5f7db674ead61051bbf`, `1c7a1d3fec2ce30019d629a7d77b8c4c43ac3b94d41820ed305f9255da576550`, `288a8a2ceec89ed39c33e5f218c2789bfbbc7d5e76f83db5368fb829f751c7ed`, `296c10b1dca9d43e6428acabd07d5e428a65ab46c140feac6f64835a0e0c90fd`, `3152616dcd976b41bdd5a869f78750efc5e894842c76f56010d3efa742b440a6`, `3b995a63d7bd43a86beb1bb245d8895dca58aa4625aca1a6a40339e481fea854`, `3c7404bcf04751e8ea0a053d4e4eb7309b53473f37f695dd62a9ca3e8d975012`, `40acae7191e5954ea8173f13cc5959d199c2992b54013a48a26f43556a399244`, `42a0b85bc780b6ccca34066a2ec28babb9ec88d4e83bbe2e4c7526d49b1c01b0`, `44754404b70a502d1bdd84436078733e4d0c6618a671ce80441a4a25e2e0ad1c`, `4b4b2a884f51ab7ad62e1193c4066ee5b4dd1c9cafa7643c10e4d3cb6c70e453`, `4b51c43cbbccc9238b6eb0540a86ad2bdf85cdb38056bd4ac840c55ce29a0c07`, `54685e5f73953cb55f52bc5953ef4d95c31705ef4879d23c04344a3db1cc6331`, `56e33c4d579241f8bb2f1fda08879a3654f4d44332e284facfe930b64ed1b85d`, `6a44dce4513d46b814f09a64103699dfae4fc5d5bf033a33223b099af7cf5552`, `6af64ec6719a2967916b376b4807cdac4f9f58882c6ed0b90c6b12ef54081027`, `6ea26d6bb873394a778f86e3772207b7f806e6df1c0b0551cc37fad9b002a724`, `7196de9195467d3d650df96b96972db3acc0253d64b4dfd2c293f557ac05151e`, `7275bce71163728807685441a6402360ccd0c015f07da7d5a73de51bb51bf5e1`, `7279b8f2f57331ec70d167f7f49cbf40e96773ce35a0b0a62dabc20a7afe35d4`, `767026586b1b5155b0b50dfb921a150e3d9508074e1033ece639a64579855fd8`, `78e94d9f1211d0d2c7212c3ba38bc7640813b3e5a3098d5e3d92cf67241a7eec`, `8fc496c8bcc3238d8113e49da3644a2c091d5611f047dfbacb5dd494a04eb095`, `92da35e39d6bc84cad81cce4721d73afa9d9b24bc8f2f46b194e748142cc665f`, `b18a1ef5524557e25db26c1aedff4cc28e1ae8167555a56d29526be18be8cf0d`, `b1a93fdd94205569887eff0687646c9dc296441f20b2be536d61b6620a70e278`, `b34de944179caf0ab74797a07111f69f4c24af31f6b7a0656751a0f02453b246`, `b3a5afaf5a911886a3e78173e1a646465ec64f3dcdca2d6f1b5a4758df74ce09`, `b980aec9d2fe83f96b799d3775ddd45621d1d25f737e803be81fbe0a1b42bc10`, `bcbec308587d41ac57e1632a9d81b45b80fbfefc588d52456efe520851f29b04`, `c3d6b0745a433fedd8fd42814131c3b7a93f2593ee72b5fb5c8b322b97799444`, `cff826cea6cbe3556c8e21026d251491af162eb8e2457edc59b706ee693164b2`, `d63b3f793248ebbb7e94113460457337d200dc4648945eca15cc85c7c80992fe`, `d7f4c1c3d5744a5a1233155a476f44419204bdedea2f975ffdea01c8d6775ae8`, `d8818b4b367daa29c771d53b31c014ca9ebd928a734c03951f3351e731ba45dc`, `dd34f712cd22bdac1674b5ec7af26f95eb968ba669235908ac1e2b7e6de43893`, `de089acea2ceb4a4dc753980fd1542a11083ba616f89755bc73b63cdc78eb79f`, `ec3b14906e30d5b9ce8b570989c0a549622e065f3ae92cbfbb4aec0fc9582d6f`, `f1cfb32f67f13a1be526b861f346b8919e26e8fc20107e47cf87b8f4cf43f428`, `f927f0df7a8885bffd8388669e9f4590221cd73a1b4f7b0871ed311e7d7c8de7`, `fc584ff733b832f3e790d304d2d316bdf9a335f6b3c2880200895620920ac5d7` |
| Persona hashes | `desktop-operator` `de9077f7d04d9bb0aeef81122679490274b446e31bd77722b30004f0c76231e6`; `phone-check-in` `f754ae74564fab648118408299efd7397016ebad265b6b6ae1d263d670f57eed` |
| Reported model version | `gemini-4-hydrogen` |
| Judge settings | provider `google`, model `gemini-4-hydrogen`, reported version `gemini-4-hydrogen`; asks 5; retries 3; valid asks at least 3; re-judge when the unscored share is over 0.05; change rule "medians differ and ranges do not overlap"; recalibration tolerance 3 status changes; on a model version change: `stop-and-rejudge`; cost per image USD 0.055717 |
| Browser suite at `8402e786661e5cbe5cd4b904ce95955cbf1138f0` | no suite record |
| Sizes tested (emulation only) | `desktop` 1440x900 at 1x, mouse; `phone` 390x844 at 2x, touch; emulation only |
| Spend to date | USD 35.703698 (the ledger sum) |
| Calibration re-judge | inside tolerance; bar holds; status changes 2 (session `baseline-first-grade-20261222T005609Z-62995b8f`) |
| Cells | 170 |
| Unscored cells | 0 unscored; 0 more with an unscored stop |
| Not asked cells | 67 (not asked (decision 32)) |
| Findings file | none given (baseline); no finding can hold a gate |
| Draft judge reports | 0 without counted_findings; 0 with no scroll stop; 0 with no build SHA |
| Upstream changes | 0 (not this epic's change; listed below) |

### Upstream changes (not this epic's change)

None recorded.

## Gates

| View | Gate | Failing | Open confirmed findings | Budgets | Why not evaluated |
|---|---|---|---|---|---|
| `app-graph` | not-evaluated | none | none | `graph-second-visit-layout-runs` asserted | no browser-suite record at 8402e786661e5cbe5cd4b904ce95955cbf1138f0 |
| `app-overview` | not-evaluated | none | none | none | no browser-suite record at 8402e786661e5cbe5cd4b904ce95955cbf1138f0 |
| `features` | not-evaluated | none | none | none | no browser-suite record at 8402e786661e5cbe5cd4b904ce95955cbf1138f0 |
| `flow-detail` | not-evaluated | none | none | none | no browser-suite record at 8402e786661e5cbe5cd4b904ce95955cbf1138f0 |
| `flows-table` | not-evaluated | none | none | none | no browser-suite record at 8402e786661e5cbe5cd4b904ce95955cbf1138f0 |
| `guide-card` | not-evaluated | none | none | none | no browser-suite record at 8402e786661e5cbe5cd4b904ce95955cbf1138f0 |
| `home` | not-evaluated | none | none | none | no browser-suite record at 8402e786661e5cbe5cd4b904ce95955cbf1138f0 |
| `job` | not-evaluated | none | none | none | no browser-suite record at 8402e786661e5cbe5cd4b904ce95955cbf1138f0 |
| `not-found` | not-evaluated | none | none | none | no browser-suite record at 8402e786661e5cbe5cd4b904ce95955cbf1138f0 |
| `priorities` | not-evaluated | none | none | none | no browser-suite record at 8402e786661e5cbe5cd4b904ce95955cbf1138f0 |
| `progress` | not-evaluated | none | none | `progress-polls-per-minute` reported, not asserted | no browser-suite record at 8402e786661e5cbe5cd4b904ce95955cbf1138f0 |
| `set` | not-evaluated | none | none | none | no browser-suite record at 8402e786661e5cbe5cd4b904ce95955cbf1138f0 |
| `state-detail` | not-evaluated | none | none | none | no browser-suite record at 8402e786661e5cbe5cd4b904ce95955cbf1138f0 |
| `states-table` | not-evaluated | none | none | `states-html-bytes` asserted; `states-dom-nodes` asserted | no browser-suite record at 8402e786661e5cbe5cd4b904ce95955cbf1138f0 |
| `suggestions` | not-evaluated | none | none | none | no browser-suite record at 8402e786661e5cbe5cd4b904ce95955cbf1138f0 |
| `viewer-graph` | not-evaluated | none | none | none | no browser-suite record at 8402e786661e5cbe5cd4b904ce95955cbf1138f0 |
| `viewer-table` | not-evaluated | none | none | none | no browser-suite record at 8402e786661e5cbe5cd4b904ce95955cbf1138f0 |
| `viewport-compare` | not-evaluated | none | none | none | no browser-suite record at 8402e786661e5cbe5cd4b904ce95955cbf1138f0 |

## Cells

### app-graph

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | no baseline | 4 [3 to 4] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | no baseline | 3 [3 to 3] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | no baseline | 2 [1 to 2] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | no baseline | 1 [1 to 1] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | no baseline | 4 [3 to 4] at stop 0 | no pair | no pair | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| partial | desktop-operator | cleanliness | light | desktop | no baseline | 5 [5 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| partial | desktop-operator | findability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| partial | desktop-operator | hierarchy-density | light | desktop | no baseline | 3 [3 to 3] at stop 0 | no pair | no pair | n/a for this criterion |
| partial | desktop-operator | readability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| partial | phone-check-in | cleanliness | light | phone | no baseline | 2 [2 to 3] at stop 0 | no pair | no pair | n/a for this criterion |
| partial | phone-check-in | hierarchy-density | light | phone | no baseline | 1 [1 to 1] at stop 0 | no pair | no pair | n/a for this criterion |
| partial | phone-check-in | readability | light | phone | no baseline | 4 [3 to 5] at stop 0 | no pair | no pair | not yet measured |
| partial | phone-check-in | touch-comfort | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### app-overview

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | no baseline | 5 [5 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | no baseline | 4 [3 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | no baseline | 3 [3 to 4] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | no baseline | 1 [1 to 1] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | no baseline | 4 [4 to 5] at stop 0 | no pair | no pair | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### features

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | no baseline | 5 [4 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | no baseline | 3 [3 to 4] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | no baseline | 1 [1 to 1] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | no baseline | 1 [1 to 1] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### flow-detail

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | no baseline | 4 [4 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | no baseline | 3 [3 to 4] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | no baseline | 5 [5 to 5] at stop 0 | no pair | no pair | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | no baseline | 3 [3 to 3] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | no baseline | 2 [2 to 2] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | no baseline | 4 [4 to 5] at stop 0 | no pair | no pair | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### flows-table

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | no baseline | 4 [3 to 4] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | no baseline | 3 [3 to 3] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | no baseline | 4 [4 to 4] at stop 0 | no pair | no pair | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | no baseline | 3 [3 to 4] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | no baseline | 1 [1 to 1] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | no baseline | 3 [3 to 4] at stop 0 | no pair | no pair | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### guide-card

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | no baseline | 1 [1 to 1] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | no baseline | 2 [1 to 2] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | no baseline | 1 [1 to 1] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | no baseline | 1 [1 to 1] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### home

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | no baseline | 5 [5 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | no baseline | 4 [4 to 4] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### job

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | no baseline | 5 [5 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | no baseline | 4 [4 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | no baseline | 1 [1 to 2] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | no baseline | 3 [3 to 3] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### not-found

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | no baseline | 5 [5 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | no baseline | 5 [5 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | no baseline | 5 [5 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | no baseline | 4 [4 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### priorities

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | no baseline | 5 [5 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | no baseline | 5 [4 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | no baseline | 1 [1 to 1] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | no baseline | 3 [3 to 3] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | no baseline | 3 [2 to 3] at stop 0 | no pair | no pair | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### progress

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | no baseline | 5 [5 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | no baseline | 3 [3 to 4] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | no baseline | 4 [4 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | findability | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | no baseline | 4 [3 to 4] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | no baseline | 5 [4 to 5] at stop 0 | no pair | no pair | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### set

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | no baseline | 5 [5 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | no baseline | 5 [4 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | no baseline | 4 [4 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | no baseline | 2 [2 to 2] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### state-detail

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | no baseline | 5 [4 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | no baseline | 4 [4 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | no baseline | 3 [3 to 3] at stop 0 | no pair | no pair | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | no baseline | 1 [1 to 1] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | no baseline | 3 [2 to 4] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | no baseline | 3 [3 to 3] at stop 0 | no pair | no pair | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### states-table

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | no baseline | 2 [2 to 3] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | no baseline | 2 [2 to 2] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | no baseline | 3 [3 to 3] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | findability | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | no baseline | 1 [1 to 1] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | no baseline | 4 [3 to 5] at stop 0 | no pair | no pair | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| not-measured | desktop-operator | cleanliness | light | desktop | no baseline | 4 [4 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| not-measured | desktop-operator | hierarchy-density | light | desktop | no baseline | 4 [3 to 4] at stop 0 | no pair | no pair | n/a for this criterion |
| not-measured | desktop-operator | readability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| not-measured | phone-check-in | cleanliness | light | phone | no baseline | 5 [4 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| not-measured | phone-check-in | hierarchy-density | light | phone | no baseline | 1 [1 to 1] at stop 0 | no pair | no pair | n/a for this criterion |
| not-measured | phone-check-in | readability | light | phone | no baseline | 4 [4 to 5] at stop 0 | no pair | no pair | not yet measured |
| not-measured | phone-check-in | touch-comfort | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| stale | desktop-operator | cleanliness | light | desktop | no baseline | 3 [3 to 4] at stop 0 | no pair | no pair | n/a for this criterion |
| stale | desktop-operator | findability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| stale | desktop-operator | hierarchy-density | light | desktop | no baseline | 3 [3 to 3] at stop 0 | no pair | no pair | n/a for this criterion |
| stale | desktop-operator | readability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| stale | phone-check-in | cleanliness | light | phone | no baseline | 5 [5 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| stale | phone-check-in | findability | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| stale | phone-check-in | hierarchy-density | light | phone | no baseline | 1 [1 to 1] at stop 0 | no pair | no pair | n/a for this criterion |
| stale | phone-check-in | readability | light | phone | no baseline | 5 [5 to 5] at stop 0 | no pair | no pair | not yet measured |
| stale | phone-check-in | touch-comfort | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### suggestions

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | no baseline | 4 [4 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | no baseline | 4 [4 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | no baseline | 5 [5 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | no baseline | 2 [2 to 2] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | no baseline | 5 [5 to 5] at stop 0 | no pair | no pair | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### viewer-graph

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | no baseline | 5 [5 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | no baseline | 4 [4 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | no baseline | 4 [3 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | no baseline | 3 [2 to 3] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### viewer-table

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | no baseline | 5 [5 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | no baseline | 3 [3 to 3] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | no baseline | 1 [1 to 1] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | no baseline | 3 [3 to 4] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### viewport-compare

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | no baseline | 2 [2 to 3] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | no baseline | 4 [4 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | no baseline | 5 [4 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | no baseline | 2 [2 to 2] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | no baseline | 5 [4 to 5] at stop 0 | no pair | no pair | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| stale | desktop-operator | cleanliness | light | desktop | no baseline | 5 [5 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| stale | desktop-operator | findability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| stale | desktop-operator | hierarchy-density | light | desktop | no baseline | 5 [4 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| stale | desktop-operator | readability | light | desktop | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| stale | phone-check-in | cleanliness | light | phone | no baseline | 2 [1 to 4] at stop 0 | no pair | no pair | n/a for this criterion |
| stale | phone-check-in | hierarchy-density | light | phone | no baseline | 2 [2 to 2] at stop 0 | no pair | no pair | n/a for this criterion |
| stale | phone-check-in | readability | light | phone | no baseline | 5 [3 to 5] at stop 0 | no pair | no pair | not yet measured |
| stale | phone-check-in | touch-comfort | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

## Counted findings from the judge reports (C4)

- `app-graph` loaded, desktop-operator, desktop, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `d5dde17a9a26e124c7cf738a1646d127b141430d51627d475d89f82417c59659`

> region: upper half, navigation and filter controls
> region: top half, header and filter bar
> region: top half, header and filter controls
> region: top half, header and filter panel
> region: top half, header and filter control panel
> region: left column, STATES \(14\) list

- `app-graph` partial, desktop-operator, desktop, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `21895fc3f5b93b1cfa938ce097d4bcf7ec53922ab50fbdd88b7afe1b317c8a8b`

> region: top half, header, tabs, banner, and filter bar
> region: left column, STATES list
> region: top half of screen, above the graph
> region: top half of screen, header through filter panel
> region: top to middle, header and filter controls
> region: left sidebar, states list
> region: top half, header, warning banner, and filter controls

- `progress` loaded, desktop-operator, desktop, light, stop 0: hierarchy-density major in asks 0, 1, 2; image `b9158ee2d3d77cc5b71167a2d0f1a029bb17568bf24eddd7d2116e7111b2c0b0`

> region: RUNNING NOW card, middle
> region: bottom right, START OR RESUME
> region: top half, RUNNING NOW section
> region: RUNNING NOW, metadata cards

- `state-detail` loaded, desktop-operator, desktop, light, stop 0: readability major in asks 0, 1, 2, 3, 4; image `4bd2e22815e64a83e051489c7d86d0887605bca55f56942cb558402695ebb71d`

> region: bottom right, ITEMS table, LINK TARGET column
> region: bottom right, ITEMS table LINK TARGET column
> region: top, breadcrumb and main heading
> region: bottom right, ITEMS table
> region: bottom right, ITEMS table, C3 LINK TARGET column

- `states-table` loaded, desktop-operator, desktop, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `296b2e6c14f2c2864a06a9f342687983cf5ab41f284ec5aace9f3cae1f800510`

> region: upper half, filter and legend box
> region: lower half, table rows
> region: top half of screen, above the table
> region: table rows, middle to bottom
> region: top half of screen, controls and legend
> region: bottom half, states table rows
> region: top half of screen, controls and filter box
> region: table rows, columns ITEMS through SCORES
> region: table rows, metrics and scores columns

- `states-table` loaded, desktop-operator, desktop, light, stop 0: cleanliness major in asks 0, 1, 2, 3, 4; image `296b2e6c14f2c2864a06a9f342687983cf5ab41f284ec5aace9f3cae1f800510`

> region: bottom right, SCORES &gt; LEVELS column
> region: bottom left, ROUTE column
> region: table, ROUTE column on the left
> region: table, right edge \(SCORES - LEVELS column\) and filter legend
> region: far right of table, LEVELS column
> region: left side of table, ROUTE column
> region: table right edge, SCORES LEVELS column
> region: table left column, ROUTE
> region: table, left ROUTE column
> region: table, right edge under LEVELS

- `states-table` stale, desktop-operator, desktop, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `b9525e7efd2ad6d2de00bd3a9fd7b5f7cf199fedf4dc13411df85a0159ae3868`

> region: top half of screen, header and filter panel
> region: states table rows
> region: top half, header and filter controls
> region: lower half, table rows
> region: top half of screen, above the table
> region: table rows, items and groupings columns
> region: top half of screen, above the states table
> region: states table, item and grouping columns
> region: upper half, above the table
> region: table rows, ITEMS and GROUPINGS columns

- `states-table` stale, desktop-operator, desktop, light, stop 0: cleanliness major in asks 2, 3, 4; image `b9525e7efd2ad6d2de00bd3a9fd7b5f7cf199fedf4dc13411df85a0159ae3868`

> region: table, route column
> region: filter box, right-hand legend
> region: states table, ROUTE column
> region: table, ROUTE column on the left
> region: filter box, legend area

- `viewer-table` loaded, desktop-operator, desktop, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `5e41af637d94f687b698196a9bdbc0603112b5450202c54b1d68d6a2bbac344f`

> region: main table, all rows
> region: table rows
> region: top toolbar, rows 2-3
> region: main table, rows
> region: main table, data rows
> region: center, data table rows
> region: top, filter and action toolbars

- `viewport-compare` loaded, desktop-operator, desktop, light, stop 0: cleanliness major in asks 0, 1, 2, 3, 4; image `c6f0bb2f935268fc4aa269a503432e9e8aebfc16668f5809a3f82839db54c593`

> region: right edge, NARROW viewport column
> region: right edge, table columns
> region: right edge, fifth table column
> region: right edge, NARROW column

- `app-graph` loaded, phone-check-in, phone, light, stop 0: hierarchy-density blocker in asks 0, 1, 2, 3, 4; image `afd1357710cf65122cde49d2383b141a3c21fea904286f192b9158f69c23a18b`

> region: entire screen
> region: entire viewport
> region: entire first screen

- `app-graph` loaded, phone-check-in, phone, light, stop 0: cleanliness major in asks 0, 1, 2, 3, 4; image `afd1357710cf65122cde49d2383b141a3c21fea904286f192b9158f69c23a18b`

> region: lower half, filter card
> region: bottom, filter card right edge
> region: lower half, filter container right edge
> region: lower half, filter panel right edge
> region: middle-right, filter panel

- `app-graph` partial, phone-check-in, phone, light, stop 0: hierarchy-density blocker in asks 0, 1, 2, 3, 4; image `6394b49881fe0779d5386f758fa8750d71272c231b36a8b03c1f78b90a783480`

> region: entire screen
> region: entire first screen

- `app-graph` partial, phone-check-in, phone, light, stop 0: cleanliness major in asks 0, 1, 2, 3, 4; image `6394b49881fe0779d5386f758fa8750d71272c231b36a8b03c1f78b90a783480`

> region: bottom, filter controls
> region: bottom, filter controls box
> region: bottom, COLOUR BY dropdown
> region: bottom, filter panel, COLOUR BY dropdown

- `app-overview` loaded, phone-check-in, phone, light, stop 0: hierarchy-density blocker in asks 0, 1, 2, 3, 4; image `defd548d0f7646b18026dfbcdffd07fececeea372dec5fc6d0e32d78ad80db4e`

> region: entire first screen
> region: entire screen

- `app-overview` loaded, phone-check-in, phone, light, stop 0: cleanliness major in asks 0, 2, 3; image `defd548d0f7646b18026dfbcdffd07fececeea372dec5fc6d0e32d78ad80db4e`

> region: bottom, viewport selector box
> region: bottom box, viewport buttons
> region: bottom filter box, viewport buttons

- `features` loaded, phone-check-in, phone, light, stop 0: hierarchy-density blocker in asks 0, 1, 2, 3, 4; image `42bcbec891fae5f58fe07b28298711d5f52478659e3c3fa41e5cd82ab8a01841`

> region: top to bottom, entire first screen
> region: top to bottom, above table
> region: top to lower third, header and control groups
> region: top to bottom, above the table

- `features` loaded, phone-check-in, phone, light, stop 0: cleanliness blocker in asks 0, 1, 2, 3, 4; image `42bcbec891fae5f58fe07b28298711d5f52478659e3c3fa41e5cd82ab8a01841`

> region: bottom, description above table
> region: middle, viewport selector buttons
> region: bottom right, description text above table
> region: middle, viewport filter buttons
> region: bottom, above table header
> region: middle, viewport buttons and status text
> region: bottom, subtitle above table
> region: lower right, description above table

- `flow-detail` loaded, phone-check-in, phone, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `290bcd19c08f48e709b2e05e884d330c323f7a7e44d4360feb2b9c7019da99b1`

> region: top three-quarters of the screen
> region: top three-quarters of screen

- `flow-detail` loaded, phone-check-in, phone, light, stop 0: cleanliness major in asks 0, 1, 2, 3, 4; image `290bcd19c08f48e709b2e05e884d330c323f7a7e44d4360feb2b9c7019da99b1`

> region: middle, viewport selector buttons
> region: middle, viewport filter buttons
> region: middle, viewport and view button groups

- `flows-table` loaded, phone-check-in, phone, light, stop 0: hierarchy-density blocker in asks 0, 1, 2, 3, 4; image `6193ff313cba1801527cc52b7fa8a249e81ee1ff39831b4093d263bb2a51d835`

> region: entire first screen
> region: entire screen

- `flows-table` loaded, phone-check-in, phone, light, stop 0: cleanliness major in asks 0, 2, 3, 4; image `6193ff313cba1801527cc52b7fa8a249e81ee1ff39831b4093d263bb2a51d835`

> region: lower filter box, quartile legend
> region: filter box, bottom legend
> region: bottom of filter box, viewport legend
> region: bottom, legend inside filter box

- `flows-table` loaded, phone-check-in, phone, light, stop 0: readability major in asks 0, 2, 3; image `6193ff313cba1801527cc52b7fa8a249e81ee1ff39831b4093d263bb2a51d835`

> region: middle, set identifier below tabs
> region: middle, metadata line
> region: middle, below navigation tabs

- `guide-card` loaded, phone-check-in, phone, light, stop 0: hierarchy-density blocker in asks 0, 1, 2, 3, 4; image `91b58fde030f512b9a495c24dd8209e3d54d22b217a42c302e636df46be01d8d`

> region: top half, entire visible content area
> region: top half, below title
> region: top half of screen, below title
> region: top half of the screen
> region: top half of screen

- `guide-card` loaded, phone-check-in, phone, light, stop 0: cleanliness blocker in asks 0, 1, 2, 3, 4; image `91b58fde030f512b9a495c24dd8209e3d54d22b217a42c302e636df46be01d8d`

> region: top left, around Open menu button and popover
> region: top left, around 'Open menu' button
> region: top left, around Open menu and below it
> region: top left, onboarding tooltip and controls
> region: top left, "Open menu" button and nav links
> region: upper left, below Open menu
> region: upper left, around Open menu

- `job` loaded, phone-check-in, phone, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `0b8d32906c36ccc4b591a643bac27c938207436d9fb185d0e57746a9dd37da8a`

> region: top header and main content cards
> region: middle, summary card and table
> region: top, navigation and status chrome
> region: top header above page title
> region: middle summary card and bottom table

- `job` loaded, phone-check-in, phone, light, stop 0: cleanliness blocker in asks 0, 1, 2, 3, 4; image `0b8d32906c36ccc4b591a643bac27c938207436d9fb185d0e57746a9dd37da8a`

> region: bottom right, table header
> region: lower half, table right edge
> region: bottom table, right edge

- `features` loaded, desktop-operator, desktop, light, stop 0: hierarchy-density major in asks 1, 3, 4; image `63af6f4f67a69362d14053018d4377e55513a4fbe88d8b041d75396f668264ea`

> region: top half, controls and table
> region: table rows, all columns
> region: top half, above the table
> region: main table, feature rows
> region: top half, navigation and viewport tabs

- `priorities` loaded, phone-check-in, phone, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `aa417613c03560093a7ead7b493a4be3514d44597d6bd6ae8f6dd8bb737d62d4`

> region: middle, table rows
> region: middle, priorities table rows
> region: top half and table rows
> region: middle, priorities table

- `priorities` loaded, phone-check-in, phone, light, stop 0: cleanliness blocker in asks 0, 1, 2, 3, 4; image `aa417613c03560093a7ead7b493a4be3514d44597d6bd6ae8f6dd8bb737d62d4`

> region: middle right, table rows
> region: middle right, table row action controls
> region: right edge of the table rows

- `priorities` loaded, phone-check-in, phone, light, stop 0: readability major in asks 0, 1, 2, 3, 4; image `aa417613c03560093a7ead7b493a4be3514d44597d6bd6ae8f6dd8bb737d62d4`

> region: bottom center, second table row
> region: middle right, SET AT column
> region: lower center, second table row
> region: bottom center, second table row pattern column
> region: middle right, Set At column
> region: second table row, pattern column
> region: table rows, SET AT column

- `set` loaded, phone-check-in, phone, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `537d2d0fde91df47dc681ac9728410d5503cf1b4e0bfee774a4afdbcb6bf0b2e`

> region: top 80% of screen, header, tabs, and metadata cards
> region: top to middle, header, tabs, and metadata cards
> region: top to bottom, above members table
> region: top 80% of screen, header through metadata cards
> region: top to lower-middle, header, tabs, and metadata cards
> region: bottom, MEMBERS table first row

- `state-detail` loaded, phone-check-in, phone, light, stop 0: hierarchy-density major in asks 1, 2, 3; image `9e7302ee92af1ad96de175cf728f2b49e03bd66dcbe728ff440f4fa20702924c`

> region: top half and bottom controls
> region: entire screen
> region: top half of the screen

- `state-detail` loaded, phone-check-in, phone, light, stop 0: cleanliness blocker in asks 0, 1, 2, 3, 4; image `9e7302ee92af1ad96de175cf728f2b49e03bd66dcbe728ff440f4fa20702924c`

> region: upper middle, breadcrumb
> region: middle-left, breadcrumb trail
> region: upper middle, breadcrumb trail

- `state-detail` loaded, phone-check-in, phone, light, stop 0: readability major in asks 0, 1, 2, 3, 4; image `9e7302ee92af1ad96de175cf728f2b49e03bd66dcbe728ff440f4fa20702924c`

> region: middle, main heading
> region: center, main heading

- `states-table` loaded, phone-check-in, phone, light, stop 0: hierarchy-density blocker in asks 0, 1, 2, 3, 4; image `550e48f7c1d3845f6b78b006d46f35bb85360abd983359fc7c9890cd93cc2710`

> region: entire screen

- `states-table` loaded, phone-check-in, phone, light, stop 0: cleanliness major in asks 0, 1, 2, 3, 4; image `550e48f7c1d3845f6b78b006d46f35bb85360abd983359fc7c9890cd93cc2710`

> region: middle, viewport filter buttons
> region: lower half, viewport filter box
> region: lower half, viewport filter buttons

- `states-table` stale, phone-check-in, phone, light, stop 0: hierarchy-density blocker in asks 0, 1, 2, 3, 4; image `c3c1ce51b8331d0e6ab0a9771c8c4326e76240a547f5d8cdc6a20c3d3e8516aa`

> region: entire screen
> region: entire first screen
> region: Entire viewport

- `states-table` not-measured, phone-check-in, phone, light, stop 0: hierarchy-density blocker in asks 0, 1, 2, 3, 4; image `0d5b22941dd33c28221d631ea25cd392e93aaa83905965cb29db4aea45c04934`

> region: entire first screen

- `suggestions` loaded, phone-check-in, phone, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `1f0a814940dcf41efeeb18a92b4d32ab6914fa15cffc508fc39ddc17c8b2643b`

> region: top to bottom, above the first card
> region: top to lower third, header, navigation, and intro text
> region: upper two-thirds of screen, header through explanatory text

- `viewer-graph` loaded, phone-check-in, phone, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `529e74b531fa8aefa47800b3e6640c5db0be80cd0a25f5017fcc1b912031a775`

> region: center, main canvas
> region: center, main graph canvas
> region: center canvas, below header
> region: center canvas

- `flow-detail` loaded, desktop-operator, desktop, light, stop 0: hierarchy-density major in asks 1, 2, 3, 4; image `f375293d3f7dbb8897926bbe93979f7aa92db5c500077d9b1058a978cd9fb0ac`

> region: upper two-thirds of the page, above the steps table
> region: summary cards, right and second row
> region: middle and bottom, summary cards and STEPS 4 table
> region: upper half, summary cards and explanatory text
> region: upper half, summary cards and steps table
> region: bottom, STEPS table row 1

- `viewer-table` loaded, phone-check-in, phone, light, stop 0: hierarchy-density major in asks 0, 1, 2, 4; image `8e4dc5b291ce9bdb3eb04d5d43c76ae0d5fcb8df638b4bf54b95c8ec3de00fec`

> region: table rows
> region: main table rows
> region: middle, data table rows

- `viewer-table` loaded, phone-check-in, phone, light, stop 0: cleanliness blocker in asks 0, 1, 2, 3, 4; image `8e4dc5b291ce9bdb3eb04d5d43c76ae0d5fcb8df638b4bf54b95c8ec3de00fec`

> region: right edge of the table
> region: top right of table
> region: right edge of the table and header
> region: middle right, table header and count

- `viewport-compare` loaded, phone-check-in, phone, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `f39cf5be50014f1e69b08f76ac60d31ea60aba3dcf0c08071341d12ad71b3fd4`

> region: top two-thirds of the screen, header and filter controls
> region: top three-quarters, header chrome and filter controls
> region: top three-quarters of screen
> region: top and middle, header and filter box
> region: top three-quarters of the screen

- `viewport-compare` stale, phone-check-in, phone, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `caf36c36dc66e2b60bd58f237200fe76811e8d55ca6a25f9a3da5810ff3a56c7`

> region: top three-quarters of the screen
> region: top three-quarters of screen, header and filter controls
> region: top three-quarters of screen, navigation and filter controls

- `viewport-compare` stale, phone-check-in, phone, light, stop 0: cleanliness major in asks 0, 1, 3, 4; image `caf36c36dc66e2b60bd58f237200fe76811e8d55ca6a25f9a3da5810ff3a56c7`

> region: bottom, comparison table header
> region: bottom right, table header
> region: bottom, viewport comparison table

- `flows-table` loaded, desktop-operator, desktop, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `760b8f8d8f78f496e49b3423859881e8f081bab0c737dc0043663c0849e9a603`

> region: top half of screen, above the table
> region: flows table rows
> region: top half, controls and legend
> region: table rows
> region: top half, filter and legend box
> region: top half of screen, above table
> region: table rows, desktop and half-window columns
> region: main table rows
> region: top filter and legend box

- `guide-card` loaded, desktop-operator, desktop, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `4a24cbb8424d24b05325b5a910db98c06fca80c839f869138b13197677182953`

> region: top left, main area
> region: top left, controls and tooltip
> region: top left, entire visible area
> region: top left, entire visible content area
> region: top left, below title

- `guide-card` loaded, desktop-operator, desktop, light, stop 0: cleanliness blocker in asks 0, 1, 2, 3, 4; image `4a24cbb8424d24b05325b5a910db98c06fca80c839f869138b13197677182953`

> region: top left, navigation and form
> region: top left, navigation links and email input
> region: top left, tour highlight and popover
> region: top left, below navigation links
> region: top left, around Open menu button
> region: top left, "Open menu" button and navigation
> region: top left, below "Open menu" button

## Findings (C12)

None.

## Triage ids

None.

