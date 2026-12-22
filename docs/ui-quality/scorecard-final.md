# Scorecard: final

Built by `scripts/ui-quality/scorecard.ts`. The gate is the deterministic checks and tests plus no open confirmed blocker or
major finding (planner decision 5). Scores advise: each cell is the lowest per-image median across scroll stops, with its
range and stop. No score is combined with another, compared with a line or used by a gate.

## Header

| Field | Value |
|---|---|
| Build SHAs | current `761e2d2f97c354f632eda86ecfe988ea5f7646af`; baseline `8402e786661e5cbe5cd4b904ce95955cbf1138f0`; in the judge reports `761e2d2f97c354f632eda86ecfe988ea5f7646af`, `8402e786661e5cbe5cd4b904ce95955cbf1138f0` |
| Seed id | `88105fd51c50c4f3bea731cec38141bd0bb05b082609038afc00e3de7708891d` |
| SimMan SHA, capture | `b260b746fdcb1cadb0e28fc562013bdc16deef53` |
| SimMan SHA, judging | `b260b746fdcb1cadb0e28fc562013bdc16deef53` |
| Prompt hash | `2d3e0e020105d883553c7113848c0c0482a75ca59fded8e87a7a6a2ede08c186` |
| Rubric hash | `0e741d2b1ec406e69dbdd0eb8b6c7e7a09f3fb6d6e4f41751f7b2693a2a35e28`, `11e447c279c07a950bed3bebd82ba2bed76da145c9e860f8e3bab0c2dae93cdc`, `1c1a72a02eb3a505ed99993b7662ebbf1d1ba8a699f4f5f7db674ead61051bbf`, `1c7a1d3fec2ce30019d629a7d77b8c4c43ac3b94d41820ed305f9255da576550`, `288a8a2ceec89ed39c33e5f218c2789bfbbc7d5e76f83db5368fb829f751c7ed`, `296c10b1dca9d43e6428acabd07d5e428a65ab46c140feac6f64835a0e0c90fd`, `3152616dcd976b41bdd5a869f78750efc5e894842c76f56010d3efa742b440a6`, `3b995a63d7bd43a86beb1bb245d8895dca58aa4625aca1a6a40339e481fea854`, `3c7404bcf04751e8ea0a053d4e4eb7309b53473f37f695dd62a9ca3e8d975012`, `40acae7191e5954ea8173f13cc5959d199c2992b54013a48a26f43556a399244`, `42a0b85bc780b6ccca34066a2ec28babb9ec88d4e83bbe2e4c7526d49b1c01b0`, `44754404b70a502d1bdd84436078733e4d0c6618a671ce80441a4a25e2e0ad1c`, `4b4b2a884f51ab7ad62e1193c4066ee5b4dd1c9cafa7643c10e4d3cb6c70e453`, `4b51c43cbbccc9238b6eb0540a86ad2bdf85cdb38056bd4ac840c55ce29a0c07`, `54685e5f73953cb55f52bc5953ef4d95c31705ef4879d23c04344a3db1cc6331`, `56e33c4d579241f8bb2f1fda08879a3654f4d44332e284facfe930b64ed1b85d`, `6a44dce4513d46b814f09a64103699dfae4fc5d5bf033a33223b099af7cf5552`, `6af64ec6719a2967916b376b4807cdac4f9f58882c6ed0b90c6b12ef54081027`, `6ea26d6bb873394a778f86e3772207b7f806e6df1c0b0551cc37fad9b002a724`, `7196de9195467d3d650df96b96972db3acc0253d64b4dfd2c293f557ac05151e`, `7275bce71163728807685441a6402360ccd0c015f07da7d5a73de51bb51bf5e1`, `7279b8f2f57331ec70d167f7f49cbf40e96773ce35a0b0a62dabc20a7afe35d4`, `767026586b1b5155b0b50dfb921a150e3d9508074e1033ece639a64579855fd8`, `78e94d9f1211d0d2c7212c3ba38bc7640813b3e5a3098d5e3d92cf67241a7eec`, `8fc496c8bcc3238d8113e49da3644a2c091d5611f047dfbacb5dd494a04eb095`, `92da35e39d6bc84cad81cce4721d73afa9d9b24bc8f2f46b194e748142cc665f`, `b18a1ef5524557e25db26c1aedff4cc28e1ae8167555a56d29526be18be8cf0d`, `b1a93fdd94205569887eff0687646c9dc296441f20b2be536d61b6620a70e278`, `b34de944179caf0ab74797a07111f69f4c24af31f6b7a0656751a0f02453b246`, `b3a5afaf5a911886a3e78173e1a646465ec64f3dcdca2d6f1b5a4758df74ce09`, `b980aec9d2fe83f96b799d3775ddd45621d1d25f737e803be81fbe0a1b42bc10`, `bcbec308587d41ac57e1632a9d81b45b80fbfefc588d52456efe520851f29b04`, `c3d6b0745a433fedd8fd42814131c3b7a93f2593ee72b5fb5c8b322b97799444`, `cff826cea6cbe3556c8e21026d251491af162eb8e2457edc59b706ee693164b2`, `d63b3f793248ebbb7e94113460457337d200dc4648945eca15cc85c7c80992fe`, `d7f4c1c3d5744a5a1233155a476f44419204bdedea2f975ffdea01c8d6775ae8`, `d8818b4b367daa29c771d53b31c014ca9ebd928a734c03951f3351e731ba45dc`, `dd34f712cd22bdac1674b5ec7af26f95eb968ba669235908ac1e2b7e6de43893`, `de089acea2ceb4a4dc753980fd1542a11083ba616f89755bc73b63cdc78eb79f`, `ec3b14906e30d5b9ce8b570989c0a549622e065f3ae92cbfbb4aec0fc9582d6f`, `f1cfb32f67f13a1be526b861f346b8919e26e8fc20107e47cf87b8f4cf43f428`, `f3c07adda35d7cdd263d5b26c8b5974ffcfb4a8dcbd2d614f658311c9d6e4183`, `f927f0df7a8885bffd8388669e9f4590221cd73a1b4f7b0871ed311e7d7c8de7`, `fc584ff733b832f3e790d304d2d316bdf9a335f6b3c2880200895620920ac5d7` |
| Persona hashes | `desktop-operator` `de9077f7d04d9bb0aeef81122679490274b446e31bd77722b30004f0c76231e6`; `phone-check-in` `f754ae74564fab648118408299efd7397016ebad265b6b6ae1d263d670f57eed` |
| Reported model version | `gemini-4-hydrogen` |
| Judge settings | provider `google`, model `gemini-4-hydrogen`, reported version `gemini-4-hydrogen`; asks 5; retries 3; valid asks at least 3; re-judge when the unscored share is over 0.05; change rule "medians differ and ranges do not overlap"; recalibration tolerance 3 status changes; on a model version change: `stop-and-rejudge`; cost per image USD 0.055717 |
| Browser suite at `761e2d2f97c354f632eda86ecfe988ea5f7646af` | no suite record |
| Browser suite at `8402e786661e5cbe5cd4b904ce95955cbf1138f0` | no suite record |
| Sizes tested (emulation only) | `desktop` 1440x900 at 1x, mouse; `phone` 390x844 at 2x, touch; emulation only |
| Spend to date | USD 35.703698 (the ledger sum) |
| Calibration re-judge | inside tolerance; bar holds; status changes 2 (session `final-grade-scorecard-20261222T005655Z-2ec0dbdd`) |
| Cells | 175 |
| Unscored cells | 0 unscored; 0 more with an unscored stop |
| Not asked cells | 70 (not asked (decision 32)) |
| Findings file | `docs/ui-quality/findings.json`, 39 records |
| Draft judge reports | 0 without counted_findings; 0 with no scroll stop; 0 with no build SHA |
| Upstream changes | 5 (not this epic's change; listed below) |

### Upstream changes (not this epic's change)

- `a53a74b652d55f76dc6c8e9597462ead76fddafe`: not this epic's change

> summary: PR 21 \(2026-12-16\): brand and three measured self-redesign passes. Home became the inbox; set, States table, Flows table and State detail open on a verdict view. 52 files under ui/app changed.

- `f9350f61f29811c191b40fec15db96b7149f5ba1`: not this epic's change

> summary: PR 38 \(2026-12-20\): motion passes, a motion budget and an in-place image viewer. 3 files under ui/app changed.

- `efed9ff700c5ee5cc41a1a0a73d1cdf2057befcb`: not this epic's change

> summary: PR 32 \(2026-12-18\): result goals, measuring flows whose result changes neither route nor structure.

- `ae175aa1d6d7a86b52cfadc49a5e2754a4ac7cce`: not this epic's change

> summary: PR 11 \(2026-12-05\): crawl follow-ups \(queue waits, sign-in retries, cancel and teardown\). 1 file under ui/app changed.

- `e19bce4f37967c0c6ff5c43dcda16cdd42756306`: not this epic's change

> summary: PR 9 \(2026-12-04\): a dead or stuck page ends the crawl step, not the session. 1 file under ui/app changed.

## Gates

| View | Gate | Failing | Open confirmed findings | Budgets | Why not evaluated |
|---|---|---|---|---|---|
| `app-graph` | not-evaluated | none | none | `graph-second-visit-layout-runs` asserted | no browser-suite record at 761e2d2f97c354f632eda86ecfe988ea5f7646af |
| `app-overview` | not-evaluated | none | none | none | no browser-suite record at 761e2d2f97c354f632eda86ecfe988ea5f7646af |
| `features` | not-evaluated | none | none | none | no browser-suite record at 761e2d2f97c354f632eda86ecfe988ea5f7646af |
| `flow-detail` | not-evaluated | none | none | none | no browser-suite record at 761e2d2f97c354f632eda86ecfe988ea5f7646af |
| `flows-table` | not-evaluated | none | none | none | no browser-suite record at 761e2d2f97c354f632eda86ecfe988ea5f7646af |
| `guide-card` | not-evaluated | none | none | none | no browser-suite record at 761e2d2f97c354f632eda86ecfe988ea5f7646af |
| `home` | not-evaluated | none | none | none | no browser-suite record at 761e2d2f97c354f632eda86ecfe988ea5f7646af |
| `job` | not-evaluated | none | none | none | no browser-suite record at 761e2d2f97c354f632eda86ecfe988ea5f7646af |
| `not-found` | not-evaluated | none | none | none | no browser-suite record at 761e2d2f97c354f632eda86ecfe988ea5f7646af |
| `priorities` | not-evaluated | none | none | none | no browser-suite record at 761e2d2f97c354f632eda86ecfe988ea5f7646af |
| `progress` | not-evaluated | none | none | `progress-polls-per-minute` reported, not asserted | no browser-suite record at 761e2d2f97c354f632eda86ecfe988ea5f7646af |
| `set` | not-evaluated | none | none | none | no browser-suite record at 761e2d2f97c354f632eda86ecfe988ea5f7646af |
| `state-detail` | not-evaluated | none | none | none | no browser-suite record at 761e2d2f97c354f632eda86ecfe988ea5f7646af |
| `states-table` | not-evaluated | none | none | `states-html-bytes` asserted; `states-dom-nodes` asserted | no browser-suite record at 761e2d2f97c354f632eda86ecfe988ea5f7646af |
| `suggestions` | not-evaluated | none | none | none | no browser-suite record at 761e2d2f97c354f632eda86ecfe988ea5f7646af |
| `viewer-graph` | not-evaluated | none | none | none | no browser-suite record at 761e2d2f97c354f632eda86ecfe988ea5f7646af |
| `viewer-table` | not-evaluated | none | none | none | no browser-suite record at 761e2d2f97c354f632eda86ecfe988ea5f7646af |
| `viewport-compare` | not-evaluated | none | none | none | no browser-suite record at 761e2d2f97c354f632eda86ecfe988ea5f7646af |

## Cells

### app-graph

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | 4 [3 to 4] at stop 0 | 5 [4 to 5] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | 3 [3 to 3] at stop 0 | 3 [2 to 3] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | 2 [1 to 2] at stop 0 | 4 [4 to 5] at stop 0 | yes | better | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | 1 [1 to 1] at stop 0 | 3 [2 to 4] at stop 0 | yes | better | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | 4 [3 to 4] at stop 0 | 3 [3 to 3] at stop 0 | no | none | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| partial | desktop-operator | cleanliness | light | desktop | 5 [5 to 5] at stop 0 | 3 [3 to 3] at stop 0 | yes | worse | n/a for this criterion |
| partial | desktop-operator | findability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| partial | desktop-operator | hierarchy-density | light | desktop | 3 [3 to 3] at stop 0 | 3 [3 to 3] at stop 0 | no | none | n/a for this criterion |
| partial | desktop-operator | readability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| partial | phone-check-in | cleanliness | light | phone | 2 [2 to 3] at stop 0 | 5 [4 to 5] at stop 0 | yes | better | n/a for this criterion |
| partial | phone-check-in | hierarchy-density | light | phone | 1 [1 to 1] at stop 0 | 4 [4 to 4] at stop 0 | yes | better | n/a for this criterion |
| partial | phone-check-in | readability | light | phone | 4 [3 to 5] at stop 0 | 4 [4 to 4] at stop 0 | no | none | not yet measured |
| partial | phone-check-in | touch-comfort | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### app-overview

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | 5 [5 to 5] at stop 0 | 5 [5 to 5] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | 4 [3 to 5] at stop 0 | 4 [3 to 4] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | 3 [3 to 4] at stop 0 | 5 [5 to 5] at stop 0 | yes | better | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | 1 [1 to 1] at stop 0 | 5 [4 to 5] at stop 0 | yes | better | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | 4 [4 to 5] at stop 0 | 5 [5 to 5] at stop 0 | no | none | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### features

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | 5 [4 to 5] at stop 0 | 5 [4 to 5] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | 3 [3 to 4] at stop 0 | 3 [3 to 4] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | 1 [1 to 1] at stop 0 | 3 [3 to 3] at stop 0 | yes | better | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | 1 [1 to 1] at stop 0 | 3 [3 to 3] at stop 0 | yes | better | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### flow-detail

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | 4 [4 to 5] at stop 0 | 5 [5 to 5] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | 3 [3 to 4] at stop 0 | 4 [3 to 4] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | 5 [5 to 5] at stop 0 | 4 [4 to 5] at stop 0 | no | none | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | 3 [3 to 3] at stop 0 | 5 [4 to 5] at stop 0 | yes | better | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | 2 [2 to 2] at stop 0 | 4 [4 to 4] at stop 0 | yes | better | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | 4 [4 to 5] at stop 0 | 5 [4 to 5] at stop 0 | no | none | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### flows-table

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | 4 [3 to 4] at stop 0 | 4 [4 to 5] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | 3 [3 to 3] at stop 0 | 4 [3 to 4] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | 4 [4 to 4] at stop 0 | 4 [4 to 5] at stop 0 | no | none | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | 3 [3 to 4] at stop 0 | 5 [5 to 5] at stop 0 | yes | better | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | 1 [1 to 1] at stop 0 | 3 [3 to 4] at stop 0 | yes | better | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | 3 [3 to 4] at stop 0 | 5 [4 to 5] at stop 0 | no | none | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### guide-card

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | 1 [1 to 1] at stop 0 | 1 [1 to 1] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | 2 [1 to 2] at stop 0 | 1 [1 to 1] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | 1 [1 to 1] at stop 0 | 1 [1 to 1] at stop 0 | no | none | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | 1 [1 to 1] at stop 0 | 1 [1 to 1] at stop 0 | no | none | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### home

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | 5 [5 to 5] at stop 0 | 5 [5 to 5] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | 4 [4 to 4] at stop 0 | 5 [5 to 5] at stop 0 | yes | better | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | no baseline | 5 [5 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | findability | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | no baseline | 5 [4 to 5] at stop 0 | no pair | no pair | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | no baseline | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### job

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | 5 [5 to 5] at stop 0 | 5 [5 to 5] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | 4 [4 to 5] at stop 0 | 4 [4 to 4] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | 1 [1 to 2] at stop 0 | 5 [5 to 5] at stop 0 | yes | better | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | 3 [3 to 3] at stop 0 | 4 [3 to 4] at stop 0 | no | none | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### not-found

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | 5 [5 to 5] at stop 0 | 5 [5 to 5] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | 5 [5 to 5] at stop 0 | 5 [5 to 5] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | 5 [5 to 5] at stop 0 | 5 [5 to 5] at stop 0 | no | none | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | 4 [4 to 5] at stop 0 | 5 [5 to 5] at stop 0 | no | none | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### priorities

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | 5 [5 to 5] at stop 0 | 5 [4 to 5] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | 5 [4 to 5] at stop 0 | 4 [4 to 5] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | 1 [1 to 1] at stop 0 | 1 [1 to 2] at stop 0 | no | none | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | 3 [3 to 3] at stop 0 | 3 [3 to 3] at stop 0 | no | none | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | 3 [2 to 3] at stop 0 | 2 [1 to 2] at stop 0 | no | none | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### progress

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | 5 [5 to 5] at stop 0 | 5 [4 to 5] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | 3 [3 to 4] at stop 0 | 4 [4 to 5] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | 4 [4 to 5] at stop 0 | 5 [5 to 5] at stop 0 | no | none | n/a for this criterion |
| loaded | phone-check-in | findability | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | 4 [3 to 4] at stop 0 | 5 [4 to 5] at stop 0 | no | none | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | 5 [4 to 5] at stop 0 | 5 [5 to 5] at stop 0 | no | none | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### set

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | 5 [5 to 5] at stop 0 | 4 [4 to 4] at stop 0 | yes | worse | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | 5 [4 to 5] at stop 0 | 4 [3 to 4] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | 4 [4 to 5] at stop 0 | 5 [4 to 5] at stop 0 | no | none | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | 2 [2 to 2] at stop 0 | 3 [3 to 3] at stop 0 | yes | better | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### state-detail

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | 5 [4 to 5] at stop 0 | 5 [5 to 5] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | 4 [4 to 5] at stop 0 | 5 [4 to 5] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | 3 [3 to 3] at stop 0 | 5 [5 to 5] at stop 0 | yes | better | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | 1 [1 to 1] at stop 0 | 3 [3 to 4] at stop 0 | yes | better | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | 3 [2 to 4] at stop 0 | 2 [2 to 3] at stop 0 | no | none | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | 3 [3 to 3] at stop 0 | 3 [2 to 3] at stop 0 | no | none | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### states-table

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | 2 [2 to 3] at stop 0 | 4 [4 to 4] at stop 0 | yes | better | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | 2 [2 to 2] at stop 0 | 2 [2 to 2] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | 3 [3 to 3] at stop 0 | 3 [3 to 4] at stop 0 | no | none | n/a for this criterion |
| loaded | phone-check-in | findability | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | 1 [1 to 1] at stop 0 | 1 [1 to 1] at stop 0 | no | none | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | 4 [3 to 5] at stop 0 | 4 [4 to 5] at stop 0 | no | none | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| not-measured | desktop-operator | cleanliness | light | desktop | 4 [4 to 5] at stop 0 | 5 [5 to 5] at stop 0 | no | none | n/a for this criterion |
| not-measured | desktop-operator | hierarchy-density | light | desktop | 4 [3 to 4] at stop 0 | 5 [5 to 5] at stop 0 | yes | better | n/a for this criterion |
| not-measured | desktop-operator | readability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| not-measured | phone-check-in | cleanliness | light | phone | 5 [4 to 5] at stop 0 | 3 [3 to 4] at stop 0 | no | none | n/a for this criterion |
| not-measured | phone-check-in | hierarchy-density | light | phone | 1 [1 to 1] at stop 0 | 3 [3 to 4] at stop 0 | yes | better | n/a for this criterion |
| not-measured | phone-check-in | readability | light | phone | 4 [4 to 5] at stop 0 | 5 [4 to 5] at stop 0 | no | none | not yet measured |
| not-measured | phone-check-in | touch-comfort | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| stale | desktop-operator | cleanliness | light | desktop | 3 [3 to 4] at stop 0 | 4 [3 to 5] at stop 0 | no | none | n/a for this criterion |
| stale | desktop-operator | findability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| stale | desktop-operator | hierarchy-density | light | desktop | 3 [3 to 3] at stop 0 | 3 [3 to 4] at stop 0 | no | none | n/a for this criterion |
| stale | desktop-operator | readability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| stale | phone-check-in | cleanliness | light | phone | 5 [5 to 5] at stop 0 | 5 [5 to 5] at stop 0 | no | none | n/a for this criterion |
| stale | phone-check-in | findability | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| stale | phone-check-in | hierarchy-density | light | phone | 1 [1 to 1] at stop 0 | 3 [3 to 3] at stop 0 | yes | better | n/a for this criterion |
| stale | phone-check-in | readability | light | phone | 5 [5 to 5] at stop 0 | 5 [5 to 5] at stop 0 | no | none | not yet measured |
| stale | phone-check-in | touch-comfort | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### suggestions

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | 4 [4 to 5] at stop 0 | 5 [4 to 5] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | 4 [4 to 5] at stop 0 | 4 [4 to 5] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | 5 [5 to 5] at stop 0 | 4 [4 to 5] at stop 0 | no | none | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | 2 [2 to 2] at stop 0 | 3 [3 to 3] at stop 0 | yes | better | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | 5 [5 to 5] at stop 0 | 4 [3 to 4] at stop 0 | yes | worse | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### viewer-graph

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | 5 [5 to 5] at stop 0 | 4 [4 to 5] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | 4 [4 to 5] at stop 0 | 4 [4 to 4] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | 4 [3 to 5] at stop 0 | 4 [3 to 5] at stop 0 | no | none | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | 3 [2 to 3] at stop 0 | 3 [2 to 3] at stop 0 | no | none | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### viewer-table

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | 5 [5 to 5] at stop 0 | 5 [4 to 5] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | 3 [3 to 3] at stop 0 | 3 [3 to 3] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | 1 [1 to 1] at stop 0 | 1 [1 to 1] at stop 0 | no | none | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | 3 [3 to 4] at stop 0 | 3 [3 to 3] at stop 0 | no | none | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

### viewport-compare

| Page state | Persona | Criterion | Condition | Size | Baseline | Current | Changed | Direction | Measured |
|---|---|---|---|---|---|---|---|---|---|
| loaded | desktop-operator | cleanliness | light | desktop | 2 [2 to 3] at stop 0 | 1 [1 to 2] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | findability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| loaded | desktop-operator | hierarchy-density | light | desktop | 4 [4 to 5] at stop 0 | 3 [3 to 4] at stop 0 | no | none | n/a for this criterion |
| loaded | desktop-operator | readability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| loaded | phone-check-in | cleanliness | light | phone | 5 [4 to 5] at stop 0 | 3 [3 to 3] at stop 0 | yes | worse | n/a for this criterion |
| loaded | phone-check-in | hierarchy-density | light | phone | 2 [2 to 2] at stop 0 | 2 [2 to 3] at stop 0 | no | none | n/a for this criterion |
| loaded | phone-check-in | readability | light | phone | 5 [4 to 5] at stop 0 | 4 [3 to 4] at stop 0 | no | none | not yet measured |
| loaded | phone-check-in | touch-comfort | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| stale | desktop-operator | cleanliness | light | desktop | 5 [5 to 5] at stop 0 | 5 [5 to 5] at stop 0 | no | none | n/a for this criterion |
| stale | desktop-operator | findability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | n/a for this criterion |
| stale | desktop-operator | hierarchy-density | light | desktop | 5 [4 to 5] at stop 0 | 3 [3 to 4] at stop 0 | no | none | n/a for this criterion |
| stale | desktop-operator | readability | light | desktop | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |
| stale | phone-check-in | cleanliness | light | phone | 2 [1 to 4] at stop 0 | 3 [3 to 3] at stop 0 | no | none | n/a for this criterion |
| stale | phone-check-in | hierarchy-density | light | phone | 2 [2 to 2] at stop 0 | 3 [2 to 3] at stop 0 | no | none | n/a for this criterion |
| stale | phone-check-in | readability | light | phone | 5 [3 to 5] at stop 0 | 4 [4 to 4] at stop 0 | no | none | not yet measured |
| stale | phone-check-in | touch-comfort | light | phone | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not asked (decision 32) | not yet measured |

## Counted findings from the judge reports (C4)

- `app-graph` loaded, desktop-operator, desktop, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `f0cc22ad6bcadb0587e176be76aaf4f425c7b901e3bc19bb7fcc3b2d9713c994`

> region: top half, summary banner and explore bar
> region: top half of viewport, above the graph and states list
> region: top half of screen, above the three-column workspace
> region: left column, STATES \(14\) list
> region: top half of screen, summary banner and controls bar
> region: top half, summary and control bars
> region: left sidebar, STATES \(14\) list

- `app-graph` partial, desktop-operator, desktop, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `72018d5fcbcb8e8fa7fe7735130e5940ad0b81e230a084c186bb212ef425da6e`

> region: top half, summary banner and controls bar
> region: top half, summary and filter bars
> region: top half, summary banner and filter bar
> region: top half of viewport, summary and filter bars
> region: left sidebar, STATES list
> region: top half, summary banner and control bar

- `app-graph` partial, desktop-operator, desktop, light, stop 0: cleanliness major in asks 0, 1, 2, 3, 4; image `72018d5fcbcb8e8fa7fe7735130e5940ad0b81e230a084c186bb212ef425da6e`

> region: bottom center, graph canvas
> region: center, graph canvas
> region: center, graph canvas, root node
> region: center graph, top node
> region: center bottom, graph canvas

- `states-table` loaded, desktop-operator, desktop, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `ea49d6088363606955996c27cac2d04c53978119c8e0ca55f11148b22622435f`

> region: top two-thirds of the screen above the table
> region: bottom, states table rows
> region: upper 70% of the viewport, above the table
> region: bottom, table rows
> region: upper 70% of the screen, above the table
> region: upper 70% of viewport, above the table
> region: upper two-thirds of the screen, above the table
> region: table rows at the bottom of the screen

- `states-table` stale, desktop-operator, desktop, light, stop 0: hierarchy-density major in asks 0, 1, 2, 4; image `bcc4348575451b85cf40273de8add74883824ae2b17a9032088d2925f6d7d9d2`

> region: middle, Busiest 4 cards
> region: lower half, Busiest 4 card grid
> region: upper half, header through viewport controls
> region: top half, header and controls
> region: bottom half, Busiest 4 cards
> region: upper half, above Busiest 4 cards

- `viewer-table` loaded, desktop-operator, desktop, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `5ce5bc7b27ea004674ddcb958180b3471a8c9230b06151d31f9c8b6985854a41`

> region: main table
> region: top controls, rows 2-3
> region: top, filter and action bars
> region: center, data table rows
> region: table rows, middle
> region: top, control bars
> region: top controls and main table
> region: center, main data table

- `viewport-compare` loaded, desktop-operator, desktop, light, stop 0: hierarchy-density major in asks 0, 1, 4; image `1cc69f3939b735f67f08ff4ccc0c13e0a40659dbcb8b1b6bb3cfa8f7c2d43d0f`

> region: upper middle, controls and legend box
> region: upper middle, filter and legend box
> region: upper half, scope/curves controls and legend box

- `viewport-compare` loaded, desktop-operator, desktop, light, stop 0: cleanliness blocker in asks 0, 1, 2, 3, 4; image `1cc69f3939b735f67f08ff4ccc0c13e0a40659dbcb8b1b6bb3cfa8f7c2d43d0f`

> region: bottom right, mobile column
> region: bottom right, MOBILE 390x844 column and controls row
> region: right edge, mobile column and bottom controls row
> region: bottom right, MOBILE 390x844 column
> region: right edge, MOBILE 390x844 column

- `viewport-compare` stale, desktop-operator, desktop, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3; image `255e727f9d0f2f1a86101e4d4c9f4e4cfced0b4f2b41e2b88271a4bb7e279528`

> region: upper half, scope/curves control box and legend
> region: upper middle, filter and legend box
> region: upper middle, controls and legend box

- `app-graph` loaded, phone-check-in, phone, light, stop 0: hierarchy-density major in asks 2, 3, 4; image `d788fbf33f6be1b43bc19dae55be45393eef70d127e1f2919cd775ebfa6b4a16`

> region: top half, chrome and controls
> region: top half to bottom, chrome and controls
> region: top half of screen, navigation and controls

- `app-graph` loaded, phone-check-in, phone, light, stop 0: readability major in asks 0, 1, 2, 3, 4; image `d788fbf33f6be1b43bc19dae55be45393eef70d127e1f2919cd775ebfa6b4a16`

> region: middle, summary callout card
> region: middle, summary card
> region: middle, dead ends summary box

- `features` loaded, phone-check-in, phone, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `19450d5baec679c3ce30d047d7e1728ce361a1d0d1aedde508cc684dc9b0ea39`

> region: top half, navigation and headings
> region: lower half, features table
> region: top half, navigation and view options
> region: bottom half, features table rows
> region: top half, header and controls
> region: bottom half, features table
> region: top half of screen, navigation and headers
> region: top half of screen, header and tabs
> region: table rows

- `features` loaded, phone-check-in, phone, light, stop 0: cleanliness major in asks 0, 1, 2, 3, 4; image `19450d5baec679c3ce30d047d7e1728ce361a1d0d1aedde508cc684dc9b0ea39`

> region: lower half, route prefix column
> region: lower half, first table row
> region: middle, features table Route Prefix column
> region: middle, features table first row
> region: middle, Reports table row
> region: bottom half, Route Prefix column
> region: table, ROUTE PREFIX column
> region: table, Reports row

- `flows-table` loaded, phone-check-in, phone, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3; image `1a15864617b4efa2bc340588403c4d4646b10c1d5053c85c3c9627f4624d3003`

> region: top half, navigation and controls
> region: bottom half, flow cards
> region: top half, navigation and summary
> region: middle to bottom, flow cards
> region: lower half, flow cards
> region: top half, navigation and view controls

- `guide-card` loaded, phone-check-in, phone, light, stop 0: hierarchy-density blocker in asks 0, 1, 2, 3, 4; image `db0b3886996ba636b3756e83cfdc8626801a5d026315e6b12b71d1d2fef4782b`

> region: upper half of the screen
> region: full screen, top to middle
> region: top half of the screen
> region: top half of screen
> region: top half, below title

- `guide-card` loaded, phone-check-in, phone, light, stop 0: cleanliness blocker in asks 0, 1, 2, 3, 4; image `db0b3886996ba636b3756e83cfdc8626801a5d026315e6b12b71d1d2fef4782b`

> region: top left, around Open menu button
> region: top left, Open menu button
> region: top left, button and link rows
> region: upper middle, button and form rows

- `features` loaded, desktop-operator, desktop, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3; image `2ce7f7fc6d6e70080491bb3ac5d70560db4c05377590c5da2d3b159a1e188161`

> region: top half of screen, above the table
> region: features table rows
> region: upper half, above the table
> region: main table, rows
> region: top half, header and viewport controls
> region: lower half, features table rows
> region: top half, above the table
> region: table rows

- `priorities` loaded, phone-check-in, phone, light, stop 0: hierarchy-density major in asks 0, 2, 4; image `2315c9581fbf91e6792375af4b8603bb9c7bdc491d9ee0228169dd409c647921`

> region: table rows
> region: main table, rows 1 and 2

- `priorities` loaded, phone-check-in, phone, light, stop 0: cleanliness blocker in asks 0, 1, 2, 3, 4; image `2315c9581fbf91e6792375af4b8603bb9c7bdc491d9ee0228169dd409c647921`

> region: right edge of table rows
> region: right edge of the rules table
> region: right edge of the table

- `priorities` loaded, phone-check-in, phone, light, stop 0: readability major in asks 0, 1, 2, 3, 4; image `2315c9581fbf91e6792375af4b8603bb9c7bdc491d9ee0228169dd409c647921`

> region: middle row, pattern or feature column
> region: set at column and right-hand action buttons
> region: second row, pattern column
> region: rules table, set at column
> region: right edge of the table, action buttons
> region: second row, PATTERN OR FEATURE column
> region: SET AT column
> region: right edge of table rows
> region: middle, second table row
> region: table, SET AT column
> region: row 2, pattern or feature column
> region: set at column

- `set` loaded, phone-check-in, phone, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `30437fec3016814543ebbce1327097ed6f0ada4497e6f940e3bacf9d3338115b`

> region: top half of screen, header and tabs
> region: bottom half, desktop member card
> region: upper half, below title
> region: bottom half, member card
> region: upper half, header to summary card
> region: lower half, desktop member card
> region: top half, above MEMBERS
> region: lower half, member cards

- `state-detail` loaded, phone-check-in, phone, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `dfdae8d46dc7689eadbf07e95fad0e7ecdb1cd81840a63a480eccaf129948cad`

> region: bottom of screen, below layers card
> region: top two-thirds of screen, below title
> region: upper and middle of screen
> region: upper two-thirds of screen
> region: middle, metadata, summary, and layers cards

- `state-detail` loaded, phone-check-in, phone, light, stop 0: cleanliness major in asks 1, 3, 4; image `dfdae8d46dc7689eadbf07e95fad0e7ecdb1cd81840a63a480eccaf129948cad`

> region: bottom, Fixture home preview
> region: middle, Layers card
> region: middle, layers card

- `state-detail` loaded, phone-check-in, phone, light, stop 0: readability major in asks 0, 1, 2, 3, 4; image `dfdae8d46dc7689eadbf07e95fad0e7ecdb1cd81840a63a480eccaf129948cad`

> region: upper middle, below title
> region: upper middle, URL path
> region: bottom, Fixture home preview
> region: below the main title
> region: upper-middle, URL below title

- `states-table` loaded, phone-check-in, phone, light, stop 0: hierarchy-density blocker in asks 0, 1, 2, 3, 4; image `94eb24e758644628a2bbac90838631e57fe64eff5df6fef432e7900626b04c24`

> region: full screen, above the state list
> region: entire first screen above the bottom edge
> region: middle to bottom, below tabs
> region: entire first screen, above the fold

- `states-table` loaded, phone-check-in, phone, light, stop 0: cleanliness major in asks 0, 3, 4; image `94eb24e758644628a2bbac90838631e57fe64eff5df6fef432e7900626b04c24`

> region: middle, VIEW OPTIONS box
> region: middle, VIEW OPTIONS quantile legend

- `states-table` stale, phone-check-in, phone, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `cc4072f772ea0046cff501e4a9ace0fd2e9a102ca1fcaa9dddb1d46478d17102`

> region: top two-thirds of the screen
> region: bottom third, \#1 card
> region: top three-quarters of the screen
> region: bottom, \#1 state card
> region: top two-thirds of the screen, above the \#1 card
> region: upper two-thirds, above the \#1 card
> region: bottom, \#1 card metrics
> region: top two-thirds of the screen, above the Busiest 4 list
> region: bottom third, \#1 /team card

- `states-table` not-measured, phone-check-in, phone, light, stop 0: hierarchy-density major in asks 0, 2, 4; image `99f2bcadccc79b36e1ed9dfe9c4b18ab76291b40773c2797cc9c09daf5f578fa`

> region: main content area
> region: middle, below sub-tabs
> region: middle, below tabs

- `states-table` not-measured, phone-check-in, phone, light, stop 0: cleanliness major in asks 0, 2, 3, 4; image `99f2bcadccc79b36e1ed9dfe9c4b18ab76291b40773c2797cc9c09daf5f578fa`

> region: lower left, All 5 states button
> region: lower left, 'All 5 states' button row
> region: lower middle, All 5 states button

- `suggestions` loaded, phone-check-in, phone, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `8a6e256e91ea6a5e3d9d2b6801e156c0f4f284bf1389b1883b6311af67fdd723`

> region: top half of screen, navigation and intro
> region: bottom half, suggestion card
> region: top half of screen, tabs and explanatory text
> region: top half of screen, above the first card
> region: top half, tabs and intro text
> region: top half of screen, navigation and instructions

- `viewer-graph` loaded, phone-check-in, phone, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `d1e560f7cec21ba7651d7af01b5f2d3507d7a550506b16f2592dd28666f47e2d`

> region: center canvas and top header
> region: center canvas and top controls
> region: center, main graph canvas
> region: top controls and center canvas
> region: center, graph canvas

- `viewer-table` loaded, phone-check-in, phone, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `5837101ce0f7f0178791090086b119478975420aa1770ba1dd7b7c6aa4bdd99e`

> region: middle, screen table rows
> region: middle, table rows
> region: main table rows

- `viewer-table` loaded, phone-check-in, phone, light, stop 0: cleanliness blocker in asks 0, 1, 2, 3, 4; image `5837101ce0f7f0178791090086b119478975420aa1770ba1dd7b7c6aa4bdd99e`

> region: right edge, table header and count
> region: bottom, legend box
> region: middle right, table header and count
> region: right edge of table header
> region: bottom of the screen

- `viewport-compare` loaded, phone-check-in, phone, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `7dc5740279fa3189436088984ed2afa8cc8a4c8eb7e19101fd6f77f763a186ef`

> region: upper two-thirds, view options and legend box
> region: middle, view options and legend box

- `viewport-compare` loaded, phone-check-in, phone, light, stop 0: cleanliness major in asks 0, 1, 2, 3, 4; image `7dc5740279fa3189436088984ed2afa8cc8a4c8eb7e19101fd6f77f763a186ef`

> region: middle, relative within each viewport row
> region: middle, Q1-Q5 scale badges
> region: bottom, viewport comparison columns
> region: middle, Q1-Q5 badge row in view options
> region: middle, quartile badges
> region: bottom, Screen row
> region: middle, relative within each viewport legend

- `viewport-compare` stale, phone-check-in, phone, light, stop 0: hierarchy-density major in asks 0, 1, 2, 3, 4; image `bd3c68bc45bb854d031d0655e6f40181b56b17007553e439f50a2c965fefe76f`

> region: middle, view options and legend box
> region: middle, VIEW OPTIONS and legend box

- `viewport-compare` stale, phone-check-in, phone, light, stop 0: cleanliness major in asks 0, 1, 2, 3, 4; image `bd3c68bc45bb854d031d0655e6f40181b56b17007553e439f50a2c965fefe76f`

> region: middle, relative within each viewport row
> region: middle, relative within each viewport scale
> region: middle, relative within each viewport badges

- `guide-card` loaded, desktop-operator, desktop, light, stop 0: hierarchy-density blocker in asks 0, 1, 2, 3, 4; image `b3187dd8b55025ea634e2b5b506c936238fda6c951ea545fdd4c53d22a64303e`

> region: top left, main area
> region: top left, entire visible area
> region: top left, entire visible content area

- `guide-card` loaded, desktop-operator, desktop, light, stop 0: cleanliness blocker in asks 0, 1, 2, 3, 4; image `b3187dd8b55025ea634e2b5b506c936238fda6c951ea545fdd4c53d22a64303e`

> region: top left, Open menu button
> region: top left, navigation links and Open menu button
> region: top left, around Open menu button

## Findings (C12)

- `f-0195a3d6c693`: judge, `app-graph` loaded, size desktop, condition light, hierarchy-density, major, confirmation none, status triaged, fix story none, triage t-063

> region: top half, summary banner and explore bar
>
> text: Stacked header chrome, the dead-ends summary banner, and the metadata/Explore bar consume over half the viewport height, pushing the primary graph and states list down.

- `f-b08c9d02c2d5`: judge, `app-graph` partial, size desktop, condition light, hierarchy-density, major, confirmation none, status triaged, fix story none, triage t-063

> region: top half, summary banner and controls bar
>
> text: The summary banner and controls bar take up roughly half of the first screen, pushing the primary graph and states list down and giving them equal or less visual weight than the secondary controls.

- `f-6ea7b65d19fd`: judge, `app-graph` partial, size desktop, condition light, cleanliness, major, confirmation none, status triaged, fix story none, triage t-069

> region: bottom center, graph canvas
>
> text: The label "hub · Home" overlaps the diamond node icon for the root route in the graph.

- `f-178b2a4f389b`: judge, `states-table` loaded, size desktop, condition light, hierarchy-density, major, confirmation none, status triaged, fix story none, triage t-063

> region: top two-thirds of the screen above the table
>
> text: Chrome, summary callout, view options, legend, and check banner occupy about 70% of the first screen, pushing the primary states table to the bottom with only two rows visible.

- `f-bef61e86d365`: judge, `states-table` stale, size desktop, condition light, hierarchy-density, major, confirmation none, status triaged, fix story none, triage t-064

> region: middle, Busiest 4 cards
>
> text: Each card displays three metric pills \(controls, actions, links\) in identical bordered boxes with equal visual weight, so no single value dominates.

- `f-505185fe9d32`: judge, `viewer-table` loaded, size desktop, condition light, hierarchy-density, major, confirmation none, status triaged, fix story none, triage t-064

> region: main table
>
> text: Each table row displays 14 columns of text and numbers at the same font size and weight, so no single value leads the row and every value must be read.

- `f-143ccdbfd1cc`: judge, `viewport-compare` loaded, size desktop, condition light, hierarchy-density, major, confirmation none, status triaged, fix story none, triage t-063

> region: upper middle, controls and legend box
>
> text: The filter controls and multi-line quintile legend occupy a large portion of the upper screen, giving secondary information equal weight with the primary viewport comparison table.

- `f-4450190d2cca`: judge, `viewport-compare` loaded, size desktop, condition light, cleanliness, blocker, confirmation agent, status triaged, fix story none, triage t-065

> region: bottom right, mobile column
>
> text: The "full page" link and the "Q" badge in the controls row are cut off by the right edge of the screen.
>
> note: Seen on the image: the fifth viewport column and its full page link end at the right edge of a sideways-scrolling table, with no scroll cue in view.

- `f-0a7df076ad24`: judge, `viewport-compare` stale, size desktop, condition light, hierarchy-density, major, confirmation none, status triaged, fix story none, triage t-063

> region: upper half, scope/curves control box and legend
>
> text: The control and legend box above the comparison table takes up a large portion of the first screen, giving secondary controls and explanation equal or greater visual weight than the primary viewport comparison below it.

- `f-ecbd831e36a2`: judge, `app-graph` loaded, size phone, condition light, hierarchy-density, major, confirmation none, status triaged, fix story none, triage t-063

> region: top half, chrome and controls
>
> text: Navigation, tabs, view options, and the List/Map toggle occupy the top third of the screen, pushing the states list to the very bottom edge.

- `f-600f26841543`: judge, `app-graph` loaded, size phone, condition light, readability, major, confirmation none, status triaged, fix story none, triage t-066

> region: middle, summary callout card
>
> text: The long route path wraps mid-token across four lines without breaks, making it difficult to read.

- `f-47d8ed481f63`: judge, `features` loaded, size phone, condition light, hierarchy-density, major, confirmation none, status triaged, fix story none, triage t-063

> region: top half, navigation and headings
>
> text: The top bar, wrapped secondary tabs, view options, and a repeated 'FEATURES 6' heading push the primary table content down to the lower half of the screen.

- `f-ef81a4251b05`: judge, `features` loaded, size phone, condition light, cleanliness, major, confirmation none, status triaged, fix story none, triage t-066

> region: lower half, route prefix column
>
> text: The Route Prefix column is too narrow, causing short paths like '/reports', '/settings', and '/billing' to wrap awkwardly mid-word.

- `f-26e0b5a285c6`: judge, `flows-table` loaded, size phone, condition light, hierarchy-density, major, confirmation none, status triaged, fix story none, triage t-063

> region: top half, navigation and controls
>
> text: Two rows of navigation tabs and the view toggle sit above the primary content, pushing the flow cards down on a phone screen.

- `f-445541d9d38d`: judge, `guide-card` loaded, size phone, condition light, hierarchy-density, blocker, confirmation agent, status rejected, fix story none, triage none

> region: upper half of the screen
>
> text: Chrome, navigation links, action buttons, and an onboarding tooltip fill the entire visible area with no primary content shown.
>
> note: Rejected: the guide-card first screen is the unstyled fixture host page, not Ariadne UI; the card itself is the only Ariadne element.

- `f-5c4e166d4dcb`: judge, `guide-card` loaded, size phone, condition light, cleanliness, blocker, confirmation agent, status triaged, fix story none, triage t-068

> region: top left, around Open menu button
>
> text: The blue highlight ring around the Open menu button overlaps the Home and Pricing links above it and the Refresh data button below it.
>
> note: Seen on the image: the card no longer covers host controls; the highlight ring overlaps the links above and the button below on the dense fixture page.

- `f-b0b13e7e8a5e`: judge, `features` loaded, size desktop, condition light, hierarchy-density, major, confirmation none, status triaged, fix story none, triage t-063

> region: top half of screen, above the table
>
> text: Navigation, tabs, viewport switcher, and repeated 'FEATURES 6' heading occupy nearly half the first screen before the primary table content begins.

- `f-39c333d0a603`: judge, `priorities` loaded, size phone, condition light, hierarchy-density, major, confirmation none, status triaged, fix story none, triage t-064

> region: table rows
>
> text: Each row presents multiple columns \(match, pattern, weight, source, and timestamp\) at similar visual weight, requiring the user to read across every value rather than leading with one dominant value.

- `f-41190379373e`: judge, `priorities` loaded, size phone, condition light, cleanliness, blocker, confirmation agent, status triaged, fix story none, triage t-065

> region: right edge of table rows
>
> text: Action buttons on the right side of each row are cut off by the edge of the container and screen, making them unreadable and difficult to tap.
>
> note: Seen on the image: Edit weight and Remove are cut mid-label at the right edge of a sideways-scrolling table \(an edge shadow shows\).

- `f-c8beaf429c48`: judge, `priorities` loaded, size phone, condition light, readability, major, confirmation agent, status triaged, fix story none, triage t-066

> region: middle row, pattern or feature column
>
> text: The long route path wraps mid-token across many narrow lines, making it very difficult to read and scan on a phone screen.
>
> note: Seen on the image: the long pattern breaks inside words over sixteen lines in a narrow column.

- `f-056781079fc6`: judge, `set` loaded, size phone, condition light, hierarchy-density, major, confirmation none, status triaged, fix story none, triage t-063

> region: top half of screen, header and tabs
>
> text: Chrome, metadata, two rows of tabs, and the summary banner occupy more than half of the first screen before the primary Members content begins.

- `f-d0b9e9a49ab3`: judge, `state-detail` loaded, size phone, condition light, hierarchy-density, major, confirmation none, status triaged, fix story none, triage t-063

> region: bottom of screen, below layers card
>
> text: The title, metadata, summary, and layer controls fill almost the entire first screen, pushing the primary state preview to a sliver at the very bottom.

- `f-fea86ec07bc7`: judge, `state-detail` loaded, size phone, condition light, cleanliness, major, confirmation none, status triaged, fix story none, triage t-069

> region: bottom, Fixture home preview
>
> text: The C2 badge overlaps the underlying page text in the preview thumbnail.

- `f-c1ae79b02eb8`: judge, `state-detail` loaded, size phone, condition light, readability, major, confirmation none, status triaged, fix story none, triage t-066

> region: upper middle, below title
>
> text: The long URL path wraps mid-token across four lines, making it difficult to scan and read.

- `f-fdc5a6f11340`: judge, `states-table` loaded, size phone, condition light, hierarchy-density, blocker, confirmation agent, status triaged, fix story none, triage t-063

> region: full screen, above the state list
>
> text: Chrome, tabs, summary callouts, view options, and export/sort controls fill almost the entire first screen, pushing the actual list of states to the very bottom edge.
>
> note: Seen on the image: the first state starts at the very bottom of the phone screen, under the verdict, View options, legend, check banner, export and sort rows.

- `f-43edd9dfbae6`: judge, `states-table` loaded, size phone, condition light, cleanliness, major, confirmation agent, status triaged, fix story none, triage t-067

> region: middle, VIEW OPTIONS box
>
> text: The Q1-Q5 quantile badges wrap awkwardly mid-group, with Q1 and Q2 next to the heading and Q3, Q4, and Q5 orphaned on the line below.
>
> note: Seen on the image: Q3, Q4 and Q5 wrap onto a second line under Q1 and Q2.

- `f-d8d8e5475fa1`: judge, `states-table` stale, size phone, condition light, hierarchy-density, major, confirmation none, status triaged, fix story none, triage t-063

> region: top two-thirds of the screen
>
> text: Chrome, status banner, re-measure button, tabs, summary callout, and view controls take up most of the first screen, pushing the \#1 ranked state card into the bottom third.

- `f-c8fd25021e10`: judge, `states-table` not-measured, size phone, condition light, hierarchy-density, major, confirmation none, status triaged, fix story none, triage t-063

> region: main content area
>
> text: The first screen is crowded with repeated controls and two separate status boxes, giving the primary message equal or lesser weight than the surrounding chrome.

- `f-fc269069ce0b`: judge, `states-table` not-measured, size phone, condition light, cleanliness, major, confirmation none, status triaged, fix story none, triage t-069

> region: lower left, All 5 states button
>
> text: The monospace text beside the All 5 states button wraps awkwardly onto a second line flush left under the button, creating an uneven, orphaned layout.

- `f-a15927ab45e6`: judge, `suggestions` loaded, size phone, condition light, hierarchy-density, major, confirmation none, status triaged, fix story none, triage t-063

> region: top half of screen, navigation and intro
>
> text: Wrapped sub-navigation tabs, a four-line explanatory paragraph, and multiple section headers push the first suggestion card halfway down the screen.

- `f-ff52261b81f7`: judge, `viewer-graph` loaded, size phone, condition light, hierarchy-density, major, confirmation none, status triaged, fix story none, triage t-063

> region: center canvas and top header
>
> text: The top controls and a large expanse of empty grey canvas dominate the screen, while the primary network graph is tiny and faint.

- `f-fb6f1e1a7350`: judge, `viewer-table` loaded, size phone, condition light, hierarchy-density, major, confirmation none, status triaged, fix story none, triage t-064

> region: middle, screen table rows
>
> text: Each table row presents Screen, Section, Score, and Controls at equal visual weight, requiring the user to read multiple values rather than leading with one dominant value.

- `f-6e1a96fdaf11`: judge, `viewer-table` loaded, size phone, condition light, cleanliness, blocker, confirmation agent, status triaged, fix story none, triage t-065

> region: right edge, table header and count
>
> text: The table count \('20 scree'\) and the rightmost column header \('Abo'\) are cut off by the right edge of the screen.
>
> note: Seen on the image: the count and the fifth column header are cut at the right edge of the chart viewer table.

- `f-1e0d35d5fd93`: judge, `viewport-compare` loaded, size phone, condition light, hierarchy-density, major, confirmation none, status triaged, fix story none, triage t-063

> region: upper two-thirds, view options and legend box
>
> text: Chrome, view options, and a lengthy legend fill most of the first screen, pushing the primary viewport comparison content to the bottom.

- `f-5f45edaba3f6`: judge, `viewport-compare` loaded, size phone, condition light, cleanliness, major, confirmation none, status triaged, fix story none, triage t-067

> region: middle, relative within each viewport row
>
> text: The Q5 badge wraps alone onto a new line below Q1 through Q4, creating an orphaned wrapped control.

- `f-3691035d5f8b`: judge, `viewport-compare` stale, size phone, condition light, hierarchy-density, major, confirmation none, status triaged, fix story none, triage t-063

> region: middle, view options and legend box
>
> text: The view options, legend badges, and explanatory text take up most of the first screen, pushing the primary route comparison content down to the bottom third.

- `f-941200f1a4d3`: judge, `viewport-compare` stale, size phone, condition light, cleanliness, major, confirmation none, status triaged, fix story none, triage t-067

> region: middle, relative within each viewport row
>
> text: The Q5 badge wraps onto its own line as an orphaned control below Q1 through Q4.

- `f-140ffb9883b0`: judge, `guide-card` loaded, size desktop, condition light, hierarchy-density, blocker, confirmation agent, status rejected, fix story none, triage none

> region: top left, main area
>
> text: Only navigation links, action buttons, and a form input are visible; there is no primary content on the first screen.
>
> note: Rejected: the guide-card first screen is the unstyled fixture host page, not Ariadne UI; the card itself is the only Ariadne element.

- `f-5ba824464d1a`: judge, `guide-card` loaded, size desktop, condition light, cleanliness, blocker, confirmation none, status triaged, fix story none, triage t-068

> region: top left, Open menu button
>
> text: The blue highlight ring around the Open menu button overlaps the Home and Pricing links above it and the Email label and input below it.

## Triage ids

`t-063`, `t-064`, `t-065`, `t-066`, `t-067`, `t-068`, `t-069`

