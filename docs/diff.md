# Release diff

`ariadne diff` compares two snapshots of one target, role and viewport: the last one and this
release's. The output is `diff.json`, next to the new graph, and a markdown report that is posted to
the release ticket. It reads the files only. It starts no browser and takes no lock, so it can run
while a crawl is going (PANT-1392, D19).

```sh
# The new snapshot against the last earlier one of its target, role and viewport (by run-dir stamp):
npx tsx src/cli.ts diff --config configs/flayr-signed-out.json --previous runs/<new-snapshot-id> --md docs/runs/<date>-diff.md
# Every member of a crawl set, each against its own previous snapshot (one report section per viewport):
npx tsx src/cli.ts diff --config configs/flayr-signed-out.json --previous <set-id> --md docs/runs/<date>-diff.md --title "flayr <version>"
# Two named snapshots:
npx tsx src/cli.ts diff --config configs/flayr-signed-out.json runs/<old-id> runs/<new-id> [--out diff.json]
```

Without `--md`, the markdown goes to stdout. A one-line headline per viewport goes to stderr.

Exit codes:

| Code | Meaning |
|---|---|
| 0 | Written. |
| 2 | Usage error. |
| 3 | `--fail-on-notable` was given and something notable changed (see below). |
| 4 | With `--previous`, a snapshot had no earlier one: it is the baseline, and the others were still written. |

## What is compared

States are matched by id. State ids are signatures (route, dialogs, selected tabs and control
structure; see [graph-schema.md](graph-schema.md)), so the same screen keeps its id from one crawl to
the next. A screen whose controls changed enough to change its signature shows as one screen removed
and one added. Its route then appears in both lists, and the route lists say whether the page itself
is gone.

| Section | Definition |
|---|---|
| Screens added / removed | States in only one snapshot, with their visible controls and digest score. |
| Routes added / removed | Routes (`State.route`) in only one snapshot. |
| More complex / Simpler | Screens in both snapshots whose digest score moved by at least `diff.minScoreDelta`. When neither side has a score, or the score moved less than that, the deciding signal is visible controls (not `hidden`) moving by at least `diff.minControlsDelta`. Sorted by size of change. |
| Main flows | The digest's declared flows (`measure.flows`), by name. `longer` / `shorter` means the steps moved by at least `diff.minStepsDelta`. `lost` means found before and not found now; `found` is the reverse. `added` / `removed` means the flow is declared on only one side. |
| New contrast failures | A (screen, theme) pair audited `ok` on both sides that now has more failing elements, or a new screen with failures. The new failing elements are listed by axe target. Pairs that were skipped on either side are not compared. The table's contrast failures row shows the screens audited per theme (`6 (audited light 25/45)`), and a side that did not audit every screen adds a caveat, so a zero never hides the screens contrast could not reopen. |
| Contrast fixed | Fewer failing elements on a pair audited on both sides. |
| New risky controls | Edges recorded but never activated (`risk` set: destructive, form-submit, session, outbound, …) on a route and label that had none before. The crawler maps them and never presses them. |
| Actions added / removed / retargeted | Edges from screens present in both snapshots, keyed by source screen, action type, label and value. An edge from a new screen is not listed: the screen is. Retargeted means the same action now leads to another screen (both activated). |
| New dead ends / dead ends gone | The digest's dead ends (no way onward). |
| Expected routes | Each `diff.expectRoutes` pattern, and whether some screen of the new snapshot reaches it. |
| Looks different | Screens in both snapshots whose stored screenshots differ by at least `diff.pixels.minPercent` of their pixels. See [Looks different](#looks-different). Not in the headline and not notable. |

The headline reads:
`screens +A −R; complexity U up, D down; main flows L longer, S shorter; new contrast failures E on K screens`.
A lost flow counts as longer and a found flow as shorter.

**Notable** (exit 3 with `--fail-on-notable`): either snapshot does not match the other (target,
role or viewport); a screen was removed; a new risky control appeared; a screen got more complex; a
flow got longer, was lost or was removed; a new contrast failure appeared; a new dead end appeared;
or an expected route was not reached. Simpler screens, shorter flows and fixes are good news and are
not notable.

### Scores are recomputed

Both sides are scored by `measure()` from src/digest.ts, under the config given with `--config`. Each
side's `contrast.json` is joined when present. A `measures.json` written earlier under other weights
is not read. A change of weights therefore cannot pass for a change in the release. A snapshot
without `contrast.json` is measured without contrast, and the report says contrast was not compared.

### Caveats

The report says so, above the table, when:

- either snapshot is not `complete`, so screens it did not reach show as added or removed;
- the two crawls used different crawl configs (`configHash` differs), so some changes may come from
  the config and not the release;
- only one side has a contrast report.

### Looks different

Every run stores one screenshot per state (`screens/<stateId>.webp`). For the screens the diff lists
as more complex or simpler (`diff.pixels.scope: "changed"`, the default), or for every screen in both
snapshots (`"all"`), the diff compares the old run's image with the new run's using
[odiff](https://github.com/dmtrKovalenko/odiff) and reports the share of changed pixels. There is no
baseline store: the two runs' own images are the only inputs (D19, amended by PANT-3584).

Each compared screen gets a status:

| Status | Meaning |
|---|---|
| `different` | Same size; at least `minPercent` of the pixels changed. The diff image (changed pixels in red over the old image) is written to `<new run>/pixel-diff/<stateId>.png`, mode 0600, in a 0700 dir. |
| `same` | Same size; fewer than `minPercent` of the pixels changed. No image is kept. |
| `resized` | Same width, different height (a full-page shot of a page that grew or shrank). Listed as looking different, with no percentage. |
| `not-comparable` | The snapshots differ in target, role or viewport, or the images differ in width or kind (full page vs viewport). |
| `no-image` | Either side has no screenshot, or the stored path is missing or outside its run dir. |

The markdown gets a "Looks different" table (screen, changed pixels, diff image), one summary line,
and a "Screenshots not compared" table with the reason for each skipped screen. diff.json carries
the whole report under `pixels` (`null` when pixels were not compared).

**Masking happens at capture.** Clocks, avatars and other moving regions are listed in
`screenshots.maskSelectors` (and `signature.ignoreSelectors`); the crawler paints them a flat colour
in both runs' images before storing them (D8), so the diff compares masked images. The diff reads
files only and cannot resolve selectors, so a selector added after a run does not mask that run's
images: re-crawl both sides to apply it.

**Not a gate.** Like motion (D22), this is a report: it does not change a score, the headline,
"notable" or the exit code of `--fail-on-notable`. Pass `--no-pixels` (or set
`diff.pixels.enabled: false`) to skip it. The comparison runs odiff's prebuilt binary on the two
files; it starts no browser.

## Config

The `diff` key. Like the other post-crawl keys it is left out of `configHash`.

| Key | Default | Meaning |
|---|---|---|
| `minScoreDelta` | 2 | Digest score points (0-100) that count as a complexity change. |
| `minControlsDelta` | 5 | Visible controls that count as a complexity change when there is no score to go by. |
| `minStepsDelta` | 1 | Steps that make a main flow longer or shorter. |
| `maxListed` | 50 | Rows per section in the markdown. diff.json always has every row. |
| `expectRoutes` | `[]` | Route regexes the new snapshot must reach, e.g. `["^/pricing", "^/sign-up"]`. |
| `pixels.enabled` | true | Compare the two runs' screenshots ("Looks different"). |
| `pixels.scope` | `"changed"` | `"changed"`: only screens listed as more complex or simpler. `"all"`: every screen in both snapshots. |
| `pixels.threshold` | 0.1 | odiff's colour-difference threshold per pixel, 0-1 (lower is stricter). Anti-aliased pixels are ignored. |
| `pixels.minPercent` | 0.05 | Changed pixels, in percent of the image, below which a screen counts as the same. |

```json
{ "diff": { "minScoreDelta": 3, "expectRoutes": ["^/pricing"] } }
```

## The release run, through Pantheon

The re-crawl after a flayr release runs as a **board ticket per release**, worked by a Pantheon agent
on dragon. It is never a cron on dragon. A ticket gives each run an owner and a log, and it puts the
diff where people read it. The ticket's rules are the Ariadne rules: polite crawls, one browser,
never more than one crawl running, wait while dragon's load is above 30, and our own test accounts
only.

Not verified yet: how a flayr deploy is announced. On 2026-12-05 flayr had no GitHub releases and no
tags. Its branches are `main` (flayr.social) and `development` (dev.flayr.social), so a merge to
either is the current candidate trigger. A Pantheon autopilot that opens the ticket on that event
is the operator's decision. Until then the ticket is opened by hand from the template below.

Ticket template (title `Ariadne release diff: flayr <version or commit>`; project Ariadne):

```text
release_ticket: <the flayr release ticket id>
target: signed-out https://flayr.social (configs/flayr-signed-out.json)
        signed-in https://dev.flayr.social (a signed-in config with our own test users only; configs/flayr-pin-trial.json
        is the pinned-preview one, docs/pinned-crawls.md)

On dragon, through scripts/env.sh, one step at a time:
1. ariadne queue add --config <config> --viewports desktop,tablet,mobile --repeat until-empty
   (or ariadne crawl --viewports ...; resumable; the crawl lock and the load gate apply)
2. ariadne contrast --config <config> runs/<member> (per member)
3. ariadne diff --config <config> --previous <set-id> --md docs/runs/<date>-diff.md --title "flayr <version>"
4. Post docs/runs/<date>-diff.md as a comment on release_ticket; commit the run summary to docs/runs/.
5. A notable diff (exit 3 with --fail-on-notable): say so on the release ticket in one line above the report.
```

The first run of a target, role and viewport has nothing to compare against. That run is the
baseline: `--previous` says so and exits 4, and the next release diffs against it.
