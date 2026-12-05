# Quality checks on stored crawls: `ariadne check`

`ariadne check` decides by code what a finished crawl's stored files can decide about UI quality, and marks
for the judge what code can only suspect. It is the first step of planner decision 32 ("heuristics and code
first, the judge last"). Code: `src/quality/rules.ts` (the rules), `src/quality/findings.ts` (the file
format), `src/quality/cli.ts` (the verb).

```
ariadne check <run-dir|set-dir|set-id>
```

- A run folder: reads `graph.json` and, when `ariadne digest` has run, `measures.json`; writes `findings.json`
  beside them by an atomic rename (a temp file in the same folder, then a rename; mode 0600).
- A crawl set (its directory `<runs root>/sets/<set id>`, or the set id under the runs root): the same for each
  member run folder. A member with no snapshot yet, or no `graph.json` yet, is listed on stderr as `skipped`.
- One summary line per member on stdout: states, findings by class, undecided cases by missing fact,
  exclusions, and where the file went.
- Exit 0 when every member was written. Exit 1, with nothing written for any member, when a folder has no
  `graph.json`, holds a graph of a schema other than 2, holds a `measures.json` of another snapshot or version,
  or a finding was refused by the writer's scan (below). Exit 2 on a usage error.

It reads stored files only. It starts no browser, opens no network connection, calls no model and spends
nothing. It takes no lock (like `measure` and `features`, it only reads and writes one derived sibling file),
so it runs while a crawl holds the lock. It never changes `graph.json`, a screenshot or any other file the
crawler wrote, and it never writes Ariadne's own findings file (`docs/ui-quality/findings.json`, C12), a
scorecard or `ui/e2e/known-failures/`: a target's findings live only in its run folders.

## Two classes of finding, and the undecided count

The viewer reads these results without running checks. State detail has a Findings layer, with one
outline style per check and a text row for every finding, including findings without boxes. The States
table counts the two classes separately and keeps its Findings filter in the URL. The Quality tab at
`/sets/<setId>/quality` summarizes every member, including a set of one.

When a member has `judged.json`, State detail also shows Model judgement bands for the viewport tiles,
with criteria, scores, quoted findings and the selection reason. Quality lists random-sample misses,
skipped criteria and session spend. Each member's `judged.json` carries its share of the session's
`spend_usd` and `images`; the set summary adds the shares of the members that share a `session_id`.
Missing results say "Not checked" or "Not judged"; unsupported or unreadable files are named and
refused while the rest of the page remains usable. Text its file's writer would refuse to write is
shown as omitted. A States findings filter narrows the rows; the coverage counts stay those of the crawl.

| Class | Meaning | What happens next |
|---|---|---|
| `decisive` | Code alone decides. | Goes straight to the report; costs nothing. |
| `judge-confirms` | Code suspects. | The triage step (story `triage-and-judge`) sends the state's tile to the judge. Code never grades it. |

A rule that cannot decide on stored data counts the case under `undecided` with the missing fact named
(`label`, `inline`, `heading-level`, `landmarks`, `screenshot`, `coverage`, `reach`) and reports nothing. Story
`check-live-rules` turns most of these into decisions once `quality-facts-collector` records the live facts.

Severities: `major`, `minor`, `info`.

## The rules

"Rendered" means `visibility` is not `hidden` and the box is not the visually-hidden pattern (at most
`VISUALLY_HIDDEN_MAX_PX` both ways, as skip links are). "Enabled" means `disabled` is false. Boxes are page
coordinates as stored (`docs/graph-schema.md`, Control).

| Check | Class, severity | Rule | Known false alarms and limits |
|---|---|---|---|
| `page-overflow` | decisive, major | The stored screenshot is wider than the viewport by more than `PAGE_OVERFLOW_TOLERANCE_PX`. The full-page capture clips at the WebP limit, not at the viewport, so the image width is the document width (`src/crawl/screenshot.ts`); this is check 1's `scrollWidth - clientWidth <= 1`. Evidence: "document W px wide on a V px viewport". A route ending in one of `NON_HTML_EXTENSIONS` (`.md`, `.txt`, `.json`, `.xml`, `.csv`, `.yaml`, `.yml`, `.pdf`) is listed in `excluded` with reason `non-html-document`. A state without a screenshot is undecided (`screenshot`). | Chrome lays out a non-HTML document without a viewport tag at 980 px; that is why those routes are excluded. |
| `target-size` | decisive, major / minor | A rendered, enabled control under `TARGET_MIN_WCAG_PX` (24) in both dimensions (WCAG 2.2 2.5.8) is `major`; role `checkbox` or `radio` is undecided (`label`) instead. Under 24 in one dimension only: undecided (`inline`). On a member at most `NARROW_MEMBER_MAX_WIDTH_PX` (720) wide, a control at least 24 both ways but under `TARGET_MIN_TOUCH_PX` (44, C9 `target_min_px`) in either is `minor`. One finding per control per state; reports count distinct controls by role, name and size across the run. | A native input whose `<label>` takes the click is not a small target, and an inline text link in a sentence is exempt from 2.5.8; stored data cannot tell either, hence the two undecided facts. The narrow-member `minor` rule still counts inline links between 24 and 44 px. |
| `chrome-share` | decisive, major | With a `main` landmark: `main.box.y` over the viewport height, or the share of the first viewport covered by the union of the `banner` and `navigation` landmark boxes, above `CHROME_MAX_FRACTION` (0.40, C9 `chrome_max_fraction_phone`, applied at every member size). Evidence gives both figures. | A large hero inside `main` is not chrome, so it is missed (a false negative). |
| `chrome-no-main` | judge-confirms, info | The state has landmarks but no `main`: the chrome share cannot be decided by code. | |
| `unnamed-control` | decisive, major | A rendered, enabled control whose stored accessible name is empty after trimming. Evidence names its role and box. | The stored name is the collector's accname approximation. |
| `ambiguous-link` | decisive, minor | Two or more rendered links on one state whose names are equal (trimmed, case-folded) and whose targets differ: origin plus path, the query and fragment dropped. One finding per name per state; evidence lists the paths (paths only). Links whose href is not http(s) (`mailto:`, `tel:`) are left out: their "path" is an address. | Links that differ only by query text count as one place. |
| `missing-main` | decisive, info | The state has landmarks and none is `main`. | |
| `missing-h1` | decisive, info | The state has no stored heading. Stored headings are up to ten h1 and h2 texts without their level (`docs/graph-schema.md`, State), so only an empty list proves there is no h1; a state with headings is undecided (`heading-level`). | |
| `nav-drift` | decisive, minor | Per state with a `navigation` landmark, the set of (role, name) of the non-hidden controls inside one. The run's most common set is the reference (a tie goes to the set whose sorted key sorts first); each state whose set differs gets a finding naming the names added and missing. A state with no navigation landmark is not compared. | A menu opened on one state adds its items to that state's set. |
| `error-page`, `empty-state` | judge-confirms, info | The title or a stored (h1/h2) heading matches `ERROR_PATTERN` (404, not found, page not found, something went wrong, error, access denied, forbidden) or `EMPTY_PATTERN` (no results, nothing here, no items, nothing to show), case-insensitive, whole words. The judge decides whether the page is designed well. | Documentation pages about errors. |
| `overlap` | judge-confirms, minor | Two rendered controls whose boxes intersect by at least `OVERLAP_MIN_FRACTION` (20%) of the smaller box's area, neither containing the other (within `CONTAIN_TOLERANCE_PX`), not both inside a navigation landmark, and neither wholly outside the viewport horizontally (box right edge at or under 0, or left edge at or past the viewport width: an off-canvas drawer or slide, listed in `excluded` with reason `off-canvas`). | Stored boxes are not clipped by ancestors and say nothing of what is on top, so this never becomes a finding by code alone. Expect fixed floating buttons over content, designed overlays (carousel arrows, badges on cards), a menu opened over the page (not a modal, so not marked as a dialog), and panels that are dialogs without a dialog role. |
| `edge-overflow` | judge-confirms, minor | A rendered control outside every navigation landmark whose box runs past the right edge (right edge over the viewport width plus `EDGE_TOLERANCE_PX`) or the left edge (left under minus `EDGE_TOLERANCE_PX`). A control in a row of at least `ROW_MIN_CONTROLS` (3) positions with the same top and height and an equal horizontal step (each within `ROW_TOLERANCE_PX`) is an inner horizontal scroller and is listed in `excluded` with reason `inner-scroller`. | Carousels whose items are not on one top (bottom-aligned links in cards of uneven height) and chip rows of uneven widths are not recognised as scrollers and are flagged. |
| `dead-end` | decisive, minor | The measure's `connectivity.deadEnd` is 1 (`src/measure/leaves/connectivity.ts`, the function `ariadne measure` runs): a complete-coverage state with no exit. Not complete: undecided (`coverage`). A state the measure leaves `n/a` because the crawl logged unreachable states and the state recorded no edge: undecided (`reach`). | |
| `heavy-screen` | decisive, info | A heavy screen of the digest: from `measures.json` when present (the target's own digest settings), else `measureScreens` with the default digest settings (`DEFAULTS.measure`). Evidence gives the source and the heavy reasons. | |

## Constants

Every threshold is a named constant in `src/quality/rules.ts`. Where Ariadne's sandbox has the same rule
(C9, `scenarios/ui-quality/thresholds.yaml`) the value is the same, and `test/quality-findings.test.ts`
fails when 44, 24 or 0.40 differ from the YAML.

| Constant | Value | Used by | C9 |
|---|---|---|---|
| `VISUALLY_HIDDEN_MAX_PX` | 2 px | "rendered" (every control rule) | |
| `PAGE_OVERFLOW_TOLERANCE_PX` | 1 px | `page-overflow` (check 1's tolerance) | |
| `NON_HTML_EXTENSIONS` | `.md .txt .json .xml .csv .yaml .yml .pdf` | `page-overflow` exclusion | |
| `TARGET_MIN_WCAG_PX` | 24 px | `target-size` (major, undecided) | `exception_rules.inline-link.min_px` |
| `TARGET_MIN_TOUCH_PX` | 44 px | `target-size` (minor) | `target_min_px` |
| `NARROW_MEMBER_MAX_WIDTH_PX` | 720 px | `target-size` (which members get the touch rule) | |
| `CHROME_MAX_FRACTION` | 0.40 | `chrome-share` | `chrome_max_fraction_phone` |
| `OVERLAP_MIN_FRACTION` | 0.20 (20%) | `overlap` | |
| `CONTAIN_TOLERANCE_PX` | 0.5 px | `overlap` (nested pairs) | |
| `EDGE_TOLERANCE_PX` | 1 px | `edge-overflow` | |
| `ROW_TOLERANCE_PX` | 2 px | `edge-overflow` (inner scroller: top, height, step) | |
| `ROW_MIN_CONTROLS` | 3 | `edge-overflow` (inner scroller) | |
| `ERROR_PATTERN`, `EMPTY_PATTERN` | see the table above | `error-page`, `empty-state` | |
| `QUOTE_MAX_CHARS`, `LIST_MAX_ITEMS` | 60 characters, 5 items | evidence text only | |

## The findings file (contract Q1)

`<run folder>/findings.json`, one per member run, written as 2-space JSON with a final newline. The same run
always gives the same bytes: no timestamp is written, findings are sorted by state (graph order), check,
control keys and evidence, and `undecided` keys are sorted.

```
{ schema: 1, kind: "ariadne-quality-findings", rules_version: "<semver of src/quality/rules.ts>",
  run: "<snapshot id>", target: "<snapshot target>", member: { name, width, height }, signed_in: bool,
  facts: "stored" | "stored+live",
  findings: [ { id: "q-<12 hex of sha256(target, run, state, check, sorted control keys)>", state, path,
                check, class: "decisive" | "judge-confirms", severity: "major" | "minor" | "info",
                boxes: [ { x, y, width, height } ], tiles: [ <int> ], controls: [ <control key> ],
                evidence: "<= 300 chars, C12 character rule" } ],
  undecided: { "<check>": { "<missing fact>": <count> } },
  excluded: [ { state, check, reason } ] }
```

- `path`: the state's route with its query (and fragment) dropped.
- `tiles`: per box, the viewport tile that holds its top, `floor(box.y / viewport height)` (never below 0).
- `controls`: the `Control.key`s the finding is about, sorted.
- `signed_in`: the snapshot records a sign-in (`snapshot.signIn`). The address itself is read in memory only.
- `facts`: `stored` here; `check-live-rules` writes `stored+live` with the same shape.
- `excluded`: one entry per excluded case (per state for `non-html-document`, per control for
  `inner-scroller`, per pair for `off-canvas`).
- Version rule: a reader refuses an unknown `schema` or `kind` (`parseFindingsFile`); a field added later is
  optional with a default. Readers: `viewer-findings` (`src/read/findings.ts`), `triage-and-judge`,
  `check-live-rules`.

## What a finding may hold (SEC)

- Evidence obeys the C12 character rule (`scripts/ui-quality/findings.ts`; a test pins the two): no control (Cc)
  or format (Cf) character, no U+2028 or U+2029, at most 300 characters. Control names quoted in evidence have
  those characters dropped, whitespace collapsed and are cut at `QUOTE_MAX_CHARS`; longer evidence is cut at
  300.
- Routes and hrefs are written as paths only. No `action.value` or typed text is ever read into a finding.
- The writer refuses (exit 1, nothing written for any member) a finding whose evidence, path or control keys
  hold query text (`?name=`), an email-shaped string, the run's sign-in address, or a cookie name (`Set-Cookie`,
  a `Cookie:` header, `__session`, `__clerk`). The refusal names the state, the check and the kind of secret,
  never the text. A last scan refuses the whole file if the sign-in address appears anywhere in it. A question
  mark in prose ("Need help?") and a "Cookie settings" button are not secrets.
