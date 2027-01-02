# Quality checks on stored crawls: `ariadne check`

`ariadne check` decides by code what a finished crawl's stored files can decide about UI quality, and marks
for the judge what code can only suspect. It is the first step of planner decision 32 ("heuristics and code
first, the judge last"). Code: `src/quality/rules.ts` (the rules), `src/quality/facts.ts` (the reader of the live
facts), `src/quality/findings.ts` (the file format), `src/quality/cli.ts` (the verb).

```
ariadne check <run-dir|set-dir|set-id>
```

- A run folder: reads `graph.json`, `quality-facts.json` when the crawl recorded it (see "Live facts" below) and,
  when `ariadne digest` has run, `measures.json`; writes `findings.json`
  beside them by an atomic rename (a temp file in the same folder, then a rename; mode 0600).
- A crawl set (its directory `<runs root>/sets/<set id>`, or the set id under the runs root): the same for each
  member run folder. A member with no snapshot yet, or no `graph.json` yet, is listed on stderr as `skipped`.
- One summary line per member on stdout: states, findings by class, undecided cases by missing fact,
  exclusions, and where the file went.
- Exit 0 when every member was written. Exit 1, with nothing written for any member, when a folder has no
  `graph.json`, holds a graph of a schema other than 2, holds a `measures.json` of another snapshot or version,
  holds a `quality-facts.json` that cannot be used (another schema, kind or run, a bad shape, not a regular file),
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
The viewer takes `judged.json` only as published: while a publication is unfinished the member's judgement
is pending. A judging or skipping reason the viewer does not know is shown as stored, with a note.

| Class | Meaning | What happens next |
|---|---|---|
| `decisive` | Code alone decides. | Goes straight to the report; costs nothing. |
| `judge-confirms` | Code suspects. | The triage step (story `triage-and-judge`) sends the state's tile to the judge. Code never grades it. |

A rule that cannot decide on stored data counts the case under `undecided` with the missing fact named
(`label`, `inline`, `heading-level`, `landmarks`, `screenshot`, `coverage`, `reach`; with live facts also `axe`,
`styles` and `tells`) and reports nothing. Live facts turn `label`, `inline`, `heading-level` and `screenshot` into decisions.

Severities: `major`, `minor`, `info`.

## The stored rules

These run on every crawl. With live facts, `page-overflow`, `target-size`, `chrome-no-main`, `missing-h1`, `overlap`
and `edge-overflow` are replaced by their live forms (next section).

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

## Live facts

A crawl with `quality.facts` on (the default) writes `quality-facts.json` (contract Q2, `docs/graph-schema.md`)
beside `graph.json`, and with `quality.axe` on it fills `State.styles`, `State.contrastSamples` and `State.audits`.
When a run folder holds `quality-facts.json`, `ariadne check` writes `facts: "stored+live"` and uses the rules below.
Without the file the output is byte for byte what the stored rules write, `rules_version` included.

A state or control the facts do not cover (a resumed run whose first session had no collector, a failed pass) is
checked by its stored rule, undecided counts included.

The facts hold boxes, numbers and flags, no page text. Their control keys are pseudonymised, and so are the control
names, keys and link paths of every finding of such a run: an e-mail address, a URL query, a URL fragment, or a
dotted handle in a key or path that matches the writer's email scan becomes `<redacted:XXXXXXXX>`
(`sanitizeQualityControlKey` plus per-segment handle redaction). Other names are unchanged.

"Touch" means a member at most `NARROW_MEMBER_MAX_WIDTH_PX` (720) wide. "Visible box" is the control's box cut by
every clipping ancestor, or null when nothing of it can be seen.

| Check | Class, severity | Rule | Exclusions, known false alarms and limits |
|---|---|---|---|
| `clipped-text` | decisive, major | Text cut off by its box, on either axis. One finding per element. | Accepted on desktop: an ellipsis whose `title` holds the text. Any other cut with a title is still a finding. In `excluded` with reason `inner-scroller`: an element that scrolls or has a scrolling ancestor. That includes every element of an app whose main pane scrolls, so real cuts there are missed. |
| `designed-truncation` | decisive, minor | Text cut by `-webkit-line-clamp`, on any member, title or not. Never major. | As `clipped-text` for scrollers. |
| `overlap` | judge-confirms, minor | Two rendered controls whose visible boxes meet by at least `OVERLAP_MIN_FRACTION` (20%) of the smaller, neither stored box containing the other (unless one is `fixed` and the other is not). Never decisive: carousel arrows and badges on cards remain. | In `excluded`: `no-visible-box` (an off-canvas drawer, a closed menu), `not-on-top` (the hit test finds neither on top: under a modal), `clipped` (the stored boxes overlap, what can be seen of them does not), `off-canvas` (a visible box wholly beside the viewport), `backdrop` (a full-screen fixed control covering at least `BACKDROP_MIN_FRACTION` of the viewport in both axes). Because DOM ancestry is not recorded, same-layer box containment (two non-fixed or two fixed controls where one fully contains the other) is skipped as nested, which can miss a non-fixed or sticky overlay that completely covers a smaller control. The crawl measures without scrolling, so below the first screen the hit test is unknown and excludes nothing. |
| `fixed-overlay` | judge-confirms, minor | As `overlap`, when exactly one of the two is `fixed` or `sticky` (itself or by an ancestor). A `fixed` control covering or floating inside a non-`fixed` one is flagged even when one box contains the other. | Two fixed or sticky controls over each other are an `overlap`. |
| `edge-overflow` | judge-confirms, minor | A rendered control whose visible box runs past the right edge by more than `EDGE_TOLERANCE_PX`, or a `fixed` control whose stored box runs past the right edge and whose visible box is cut at the viewport right edge. | In `excluded`: `no-visible-box` (off-canvas), `clipped` (cut by an ancestor such as an inner scroller or `overflow-x: hidden` on the body; `page-overflow` still checks `scrollWidth` in the body case), and `inner-scroller` (an evenly spaced row of `ROW_MIN_CONTROLS` or more fixed controls cut at the viewport edge). The facts do not name scroll containers, so a non-uniform full-width scroller inside a fixed bar, or a scroller that itself runs past the edge, can still be flagged. The left edge is not checked. |
| `target-size` | decisive, major / minor | A rendered, enabled control under `TARGET_MIN_WCAG_PX` (24) in either dimension is `major`. On touch, one under `TARGET_MIN_TOUCH_PX` (44) is `minor`. | A link in a sentence (`display: inline` and other text in its block) is exempt on desktop (WCAG 2.5.8); on touch it needs 24 px (C9 `inline-link`), and less is `minor`. A native checkbox, radio or `role="switch"` input counts as large as its label when the label takes the click. Stricter than WCAG 2.5.8: the spacing exemption for small isolated targets is not applied, so standalone links or icon buttons under 24 px with space around them are still flagged. |
| `text-size` | decisive, minor | A rendered control whose text is under `TEXT_MIN_REM` (0.75 rem, 12 px at `ROOT_FONT_PX`), one finding each; and one finding per state, without a box, listing the sampled sizes under it (`State.styles`), which counts the controls' text again. On touch, an `input`, `select` or `textarea` under `CONTROL_TEXT_MIN_TOUCH_PX` (16) that is not a checkbox, radio, switch, slider or button. | A size of 0 hides the text and is not counted. An icon button with a small font size and no text is reported. The root font size is not recorded: a page with another root size is measured against 16 px. No styles recorded: undecided (`styles`). |
| `contrast` | decisive, major | Each `color-contrast` violation axe found (WCAG AA), with its box, ratio and colours. Violations without a box are one finding with their number. | Disabled controls are exempt (`excluded`, reason `disabled`). axe did not run or failed on the state: undecided (`axe`). |
| `contrast-review` | judge-confirms, minor | The texts axe could not settle (over an image, a gradient or another element), one flag per state with every box. | Disabled controls as above. At most 200 samples per state are recorded, failures first. |
| `chrome-no-main` | judge-confirms, info | No `main` landmark, and the first level-1 heading starts under more than `CHROME_MAX_FRACTION` (0.40) of the viewport height, or there is no visible level-1 heading (the evidence says which). | A heading at or above 0.40 gives nothing, including a visible `h1` placed in a site header (such as a logo). |
| `missing-h1` | decisive, info | No visible level-1 heading. | An h1 that only a screen reader gets is not visible and counts as missing. |
| `page-overflow` | decisive, major | The document is wider than the client area or the viewport, the narrower of the two, by more than `PAGE_OVERFLOW_TOLERANCE_PX`. Needs no screenshot. | `non-html-document`, as in the stored rule. |

## Generated-page tells

Live facts also carry a `tells` block per state (contract Q2): for each tell a count and up to `TELL_BOX_CAP` (20)
boxes, and the names of easing variables used but never defined. No text is stored. The collector
(`src/browser/quality.js`, `collectTells`) reads computed styles and stylesheets only. It looks at rendered
elements only (the same test as the controls: a box, `visibility: visible`, not visually hidden), and it reads at most `TELL_RULE_CAP`
(20000) stylesheet rules. Each rule gives at most one finding per state, with every box the collector kept and the
evidence `<what>: N element(s)`. Facts written before these checks (no `tells`) count each check under `undecided`
(`tells`). These checks are written from the tells' descriptions (Impeccable's `gradient-text`, `side-tab` and
`bounce-easing` are the models); none of Impeccable's code is used.

| Check | Class, severity | Rule | Exclusions, known false alarms and limits |
|---|---|---|---|
| `eyebrow` | decisive, info | A short non-heading text outside controls, in its own element (`EYEBROW_MIN_CHARS`–`EYEBROW_MAX_CHARS`, 2–40 characters), all capitals (written or `text-transform: uppercase`), letter-spaced at least `EYEBROW_MIN_TRACKING_EM` (0.05 em), whose bottom is `EYEBROW_GAP_MIN_PX`–`EYEBROW_GAP_MAX_PX` (−2 to 32 px) above the next heading in document order (`h1`–`h6` or `role="heading"`), which it overlaps horizontally and whose font is smaller than the heading's. | A real category or section label set that way is flagged too: the rule finds the pattern, not the intent. Text over anything other than a heading, or not in its own element, is not seen. |
| `gradient-text` | decisive, minor | An element with `background-clip: text` (or `-webkit-background-clip: text`) and a gradient in `background-image`. | A logo or one-off display title done on purpose is still flagged. Text clipped to a photo (no gradient) is not. |
| `side-tab` | decisive, minor | A box with a border radius at least `SIDE_TAB_MIN_HEIGHT_PX` (24 px) high whose left or right border is at least `SIDE_TAB_MIN_PX` (2 px), while the top, bottom and opposite side are at most `SIDE_TAB_OTHER_MAX_PX` (1 px); a border with no style or a transparent colour counts as 0. Or a visible inset shadow with a horizontal offset of at least 2 px, no vertical offset and no blur. | Only the left and right sides are checked: a top or bottom accent bar is missed. A rounded blockquote, callout or selected-item marker with a side border is flagged. A square box (radius 0) is not. |
| `transition-all` | decisive, minor | A transition whose property is `all`: `transition: all …` or a transition that names no property. | The browser reports both as `all`, so the evidence cannot tell them apart. Transitions with zero duration are ignored. |
| `ease-in` | decisive, info | A transition with a non-zero duration whose timing is `ease-in` (the browser may report it as `ease-in` or `cubic-bezier(0.42, 0, 1, 1)`). | Animations (`animation-timing-function`) are not checked. Other slow-start curves written as `cubic-bezier()` are not recognised. An exit transition where `ease-in` is right is flagged too. |
| `undefined-ease-var` | decisive, minor | A `var(--ease…)` without a fallback, used in a stylesheet or inline style, whose name no rule, `@property` or inline style defines and which has no value on the root element. One finding per state listing the names. | Stylesheets the browser will not let the page read (cross-origin without CORS) are not scanned and are counted in the evidence; a variable defined only there is reported. Variables set from script on an element other than the root, and stylesheets inside shadow roots, are not seen. |
| `mono-label` | judge-confirms, info | Text (its own, not in a control) whose first font family is monospace (a name with `mono`, `monospace`, `courier`, `consolas`, `menlo`, `monaco` or `code` as a word), at most `MONO_MAX_CHARS` (30) characters and at most `MONO_MAX_FONT_PX` (14 px) that is not data: not in `code`, `pre`, `kbd`, `samp`, `tt`, `var`, `textarea`, `input` or `select`, under `DATA_DIGIT_SHARE` (30%) digits and not a hex string of 6 or more characters. | Table cells, timestamps in words, tags and IDs written in letters are counted as labels; a design that uses mono on purpose is flagged. The judge decides. |
| `nested-card` | judge-confirms, info | A card (at least `CARD_MIN_WIDTH_PX` × `CARD_MIN_HEIGHT_PX`, 120 × 64 px, radius at least `CARD_MIN_RADIUS_PX` (4 px), not a control, with a box shadow or a visible border of 1 px or more on all four sides) inside another card, the inner one under `CARD_INNER_MAX_AREA` (0.9) of the outer one's area. | Grouped settings panels, code blocks in a card and form fieldsets styled as cards are flagged. The judge decides. |

The tell thresholds are named constants in `src/browser/quality.js`, not `src/quality/rules.ts`: the collector
decides what counts and the rule only reports. Changing one changes the facts, so re-crawl to see the effect.

## Constants

Every threshold is a named constant in `src/quality/rules.ts`. Where Ariadne's sandbox has the same rule
(C9, `scenarios/ui-quality/thresholds.yaml`) the value is the same, and `test/quality-findings.test.ts` and
`test/quality-live-rules.test.ts` fail when 44, 24, 0.40, 0.75 rem or 16 differ from the YAML.

| Constant | Value | Used by | C9 |
|---|---|---|---|
| `VISUALLY_HIDDEN_MAX_PX` | 2 px | "rendered" (every control rule) | |
| `PAGE_OVERFLOW_TOLERANCE_PX` | 1 px | `page-overflow` (check 1's tolerance) | |
| `NON_HTML_EXTENSIONS` | `.md .txt .json .xml .csv .yaml .yml .pdf` | `page-overflow` exclusion | |
| `TARGET_MIN_WCAG_PX` | 24 px | `target-size` (major, undecided, inline links on touch) | `exception_rules.inline-link.min_px` |
| `TARGET_MIN_TOUCH_PX` | 44 px | `target-size` (minor) | `target_min_px` |
| `NARROW_MEMBER_MAX_WIDTH_PX` | 720 px | `target-size`, `clipped-text`, `text-size` (which members are touch) | |
| `CHROME_MAX_FRACTION` | 0.40 | `chrome-share`, `chrome-no-main` (live) | `chrome_max_fraction_phone` |
| `OVERLAP_MIN_FRACTION` | 0.20 (20%) | `overlap`, `fixed-overlay` | |
| `CONTAIN_TOLERANCE_PX` | 0.5 px | `overlap` (nested pairs) | |
| `BACKDROP_MIN_FRACTION` | 0.90 | `overlap` (full-screen fixed backdrop exclusion) | |
| `EDGE_TOLERANCE_PX` | 1 px | `edge-overflow` | |
| `ROW_TOLERANCE_PX` | 2 px | `edge-overflow` (inner scroller: top, height, step) | |
| `ROW_MIN_CONTROLS` | 3 | `edge-overflow` (inner scroller) | |
| `TEXT_MIN_REM` | 0.75 rem | `text-size` | `text_min_rem` |
| `ROOT_FONT_PX` | 16 px | `text-size` (the root size the 0.75 rem is taken of) | |
| `CONTROL_TEXT_MIN_TOUCH_PX` | 16 px | `text-size` (text fields on touch) | `control_text_min_px_touch` |
| `FONT_TOLERANCE_PX` | 0.01 px | `text-size` (check 3's rounding tolerance) | |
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

- `rules_version`: `RULES_VERSION` for a run without live facts, `LIVE_RULES_VERSION` for one with them.
- `id`: for `clipped-text`, `designed-truncation` and `contrast`, which can find several things on one state under
  the same controls or none, the box is hashed after the control keys.
- `path`: the state's route with its query (and fragment) dropped.
- `tiles`: per box, the viewport tile that holds its top, `floor(box.y / viewport height)` (never below 0).
- `controls`: the `Control.key`s the finding is about, sorted.
- `signed_in`: the snapshot records a sign-in (`snapshot.signIn`). The address itself is read in memory only.
- `facts`: `stored+live` when the run's `quality-facts.json` was used, else `stored`; the shape is the same.
- `excluded`: one entry per excluded case (per state for `non-html-document`, per control for
  `inner-scroller`, per pair for `off-canvas`; the live reasons per pair, control, element or text).
- Version rule: a reader refuses an unknown `schema` or `kind` (`parseFindingsFile`); a field added later is
  optional with a default. Readers: `viewer-findings` (`src/read/findings.ts`), `triage-and-judge`.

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

## Triage before vision judging (`ariadne check --triage`)

Before any vision-judge session runs, `ariadne check --triage` narrows a crawl (or a capture index) to the
images and criteria worth spending judge calls on (decision 32). It makes no network or model call and writes
nothing into any member run folder: an `--out` that is, holds or lies in an input folder (links followed as the
file system follows them, a `..` inside a link's target included) is refused before anything is created. The tiler
(`flayr-tiles.ts`) and tile mode refuse the same overlap.

### Crawl form

```bash
ariadne check --triage <runDir | runDir1 runDir2 ...> --out <dir> [--overlay <overlay.yaml>] [--checks <file>]
```

Each member run folder must already contain `findings.json` (contract Q1); a member without `findings.json`
is refused before anything is written. For each member (in sorted member-name order):

1. States are collapsed by exact screenshot SHA-256 (`same-image`), then grouped by screen key — the state
   route path with query/fragment stripped plus any open dialog headings/titles. Within each screen group, the
   first state in graph order is the `representative`; later states with the same screen key are skipped as
   `same-screen` (naming the representative) unless they carry a `judge-confirms` finding.
2. States whose screenshot fails the tiler size rules (`null`, narrower, wider, or shorter than the member
   viewport) are marked `unjudged` with the tiler reason.
3. States whose only findings are `decisive` (e.g. `page-overflow`, `target-size`, `chrome-share`,
   `zero-size`) and that are neither screen representatives nor sampled by the random share are marked
   `decided-by-code`.
4. Every state with at least one `judge-confirms` finding is `flagged` (with the check names listed); tile 0
   and every flagged tile `floor(box.y / viewportHeight)` (mapped onto the tiler's real viewport-size tiles)
   are selected.
5. From the remaining eligible non-representative, non-flagged states, a deterministic random share of
   `max(min, ceil(r * remaining))` states (all of them when fewer) is selected by sorting on
   `sha256(JSON.stringify([seed, state]))` and taking the first `k` (reason `random`: tile 0, and the flagged
   below-fold tiles of a sampled state that carries `judge-confirms` findings). Unselected remaining states are
   marked `not-sampled`.
6. Criteria asked per tile come strictly from the confirmed overlay: tile 0 asks the overlay's base criteria
   (e.g. `hierarchy-density`, `cleanliness`), plus any `flagged_only` criterion (e.g. `readability`) when
   that tile is flagged; flagged later tiles (`index > 0`) ask `flagged_only` criteria and only include
   `cleanliness` if the designer explicitly set `cleanliness_on_flagged_later_tiles: true` with a recorded note.
   Members listed in the overlay's `not_judged_members` (such as `tablet` in `overlays/ariadne-ui.yaml`)
   are kept in `triage.json` with all states `unjudged` and the overlay's reason.

### Capture-index form

```bash
ariadne check --triage --capture-index <index.json> --out <dir> [--overlay <overlay.yaml>] [--earlier <session-or-triage.json>]
```

In the capture-index form (for Ariadne's own sandbox walk sessions), a screen is a view (its route). Per size
(`desktop`, `phone`):

- Each view's first manifest page state is the `representative`.
- From the remaining page states at that size, `max(min, ceil(r * remaining))` are selected by seeded SHA-256
  hash (`random`).
- Each selected image asks `hierarchy-density` and `cleanliness`, plus `readability` if the build's C8
  deterministic checks report a geometry check 3, geometry check 10, or sweep check 7 finding on that view at
  that size.
- When `--earlier` is given (an earlier `session.json` or `triage.json`), every `(view, page_state, size)`
  key judged there is retained with at least the criteria asked previously so before-and-after pairs stay
  comparable. An earlier key the new index lacks, or a malformed earlier entry, is refused. The scorecard shows a
  criterion the baseline did not ask as `not asked (decision 32)` on the baseline side.

### Triage configuration (`scenarios/ui-quality/triage.yaml`)

```yaml
schema: 1
r: 0.10
min: 2
seed: ariadne-ui-quality-triage-v1
```

`r`, `min`, and `seed` are read **only** from `scenarios/ui-quality/triage.yaml`. There are no CLI flags
or environment variables to override them. Two runs on the same input produce byte-identical `triage.json`.

### Several sites at once

`--overlay` takes several overlays (comma-separated or repeated), one per site: each needs a `target` of its own,
every run's `snapshot.target` must have one and every overlay must match a run. Each run is triaged with its own
overlay's `tiling`, `cleanliness_on_flagged_later_tiles` and `not_judged_members`.

An `--out` with a `..` component is refused before anything is created (here and in the tiler and tile mode): what
`..` names after a symbolic link is not what the path reads as. Every existing part of an output path is resolved
with the file system's `realpath` before it is compared with the inputs or the scratch folder.

## The triage file (contract Q4)

`<--out folder>/triage.json`, 2-space JSON with a final newline, no timestamps.

```
{ schema: 1, kind: "ariadne-triage", form: "crawl" | "capture-index",
  rule: { r, min, seed_sha256 },
  members: [
    { run, target, member: { name, width, height }, findings_sha256,
      judged: [
        { state, path, reason: "representative" | "flagged" | "random",
          flags: [ <check> ], image_sha256,
          tiles: [ { index, asked: [ <criterion> ] } ] }
      ],
      not_judged: [ { state, reason, detail } ] }
  ] }
```

In the capture-index form, `members` are sizes (`desktop`, `phone`) and each `judged` / `not_judged`
entry carries `view` and `page_state` (plus `key`) in place of `state` and `path`. Readers validate
`schema === 1` and `kind === "ariadne-triage"` via `parseTriageFile`.

## The judged file (contract Q3)

When a tile judge session finishes cleanly, `scripts/ui-quality/judge-session.ts` writes
`<run folder>/judged.json` into each member run folder (and touches no other file in the run folder). Every
member's file is built and scanned first, then `calibration-table.ts --recal` runs on a staged copy of the
session, and only then are the member files, `recal.json` and the exit-0 `session.json` published; a refusal, a
failed write or a recal that does not exit 0 (exit 12) leaves the earlier `judged.json` files as they were and a
`session.json` that records the failure.

```
{ schema: 1, kind: "ariadne-judged-states", run, session_id, story, model: { provider, model, reported },
  settings_sha256, overlay_sha256, simman_sha, judged_at, spend_usd, images,
  states: [
    { state, path, reason: "representative" | "flagged" | "random", flags: [ <check> ],
      tiles: [
        { index, y, aligned: "top" | "bottom", asked: [ <criterion> ],
          cells: [ { criterion, median, range, status } ],
          counted: [ { criterion, severity, region, text } ], report: "<C4 file name>" }
      ] }
  ],
  not_judged: [ { state, reason, detail } ],
  criteria_not_judged: [ { criterion, reason } ] }
```

- All `counted` findings quote `region` and `text` through the C12 character rule (no Cc/Cf or line/paragraph
  separators, bounded length).
- A state the owner's selection left without any tile (`flayr-judge.ts select`) is in `not_judged` with reason
  `owner-excluded` and the option. Every listed state is in `states` or in `not_judged`.
- With several overlays, each run's `overlay_sha256` is its own overlay's.
- `criteria_not_judged` explicitly records why non-asked criteria were omitted (`touch-comfort`: not calibrated
  on touch images; `findability`: no task per screen; `clarity` and `feedback-recovery`: not calibrated or
  require a before/after pair).
- Non-Ariadne targets write only to their run folders and run records, never to `docs/ui-quality/findings.json`
  or any scorecard. `scorecard.ts` refuses any session with `mode !== "walk"` or `kind !== "grade"`.

### Publication and recovery

No rename spans several run folders, so `scripts/ui-quality/judged-publish.ts` publishes from a durable record. It
locks the run folders, stages the new and prior files in `<run>/.judged-staging-*` and renames each such folder to
`<run>/.judged-*` once its files are in place, puts a pointer
`<run>/judged.pending.json` in each, writes `<session>/publication.json` (the decision), renames each
`judged.json` into place, links `recal.json` and then `session.json` into the session folder, and removes the
staging, pointers and record.

A reader takes `judged.json` only through `readPublishedJudged` (`src/quality/judged-publication.ts`), which answers
`pending` while a pointer is there. A publication that died is finished or undone by
`flayr-judge.ts recover --run <run folder>`; a tile session does the same on its runs before it reserves. With a
record, the publication is completed, or, if the publisher had begun to undo it, every prior file is restored.
With no record, what was staged is dropped only when every member the pointer names still holds its prior
`judged.json` (nothing had been replaced). If any member does not, or a staging folder shows a rename without a
pointer or record, recovery is refused (`publication-inconsistent`) and nothing is removed: restore the record, or
put each run's `.judged-*/prior` back by hand. `settle-dead`, `--resume` and `publish` refuse a session whose
publication is unfinished (`publication-pending`).
A `.judged-staging-*` folder was never published from: whatever it holds, a publisher that died there blocks nothing,
and the next recovery of that run (a tile session runs one before it reserves) removes it.

### A session that holds every report and never published

A tile session publishes only when it holds a report of every image of its list, the calibration set included
(carried from an earlier run of the chain, or judged in this one). Before it settles, such a session writes
`<session>/completed.json`: what Q3 is built
from, the session record, the SHA-256 of every report and of the set, reference and settings files. If the process
dies after that and before the publication record, or the publication fails,
`flayr-judge.ts publish --session <session folder>` builds and publishes Q3 from the kept reports, after the same
calibration check. It resolves no key, makes no call, takes no reservation and adds no ledger line. It is refused
unless the ledger settled exactly the recorded amount (`publish-unsettled`: run `settle-dead` first), every report
is the recorded one (`report-changed`), the tile list, owner gate, overlays, rubric, set, reference and settings
are unchanged (`publish-inputs-changed`), every image of the list has a report (`publish-incomplete`), the session
is the latest of its resume chain, and no later session's
`judged.json` is on a run (`publish-superseded`; an unfinished publication on a run is recovered, or refused,
first). A failed `session.json` is kept as
`session.unpublished-<hex>.json`.

### Resume

`--resume` takes the earlier session's tile list and owner-gate record, and, in every mode, the overlays and the
rubric byte for byte as the session recorded them at its start (`resume-other-overlay`, `resume-other-rubric`): a
comment-only edit counts.

An image that was paid for and has no report (a failed one) is judged again only with `--rejudge-reason`. A resume
without it judges the rest, then exits 4, names what is left and publishes nothing: no `completed.json`, no
`judged.json`. With nothing else left it is refused (`nothing-to-judge`) with the same words; resume that latest run
with `--rejudge-reason <text>`. A resume of a published session is refused `published-already`.

## Who may be judged (tile mode)

- A tile session needs the Q4 file its list was cut from (`--triage`): the SHA-256 must be the list's, and the
  list's tiles, criteria, reasons and flags must be exactly Q4's (or an owner-approved reduction of them).
- The class the runs verify as decides the story label: signed in is `flayr-full` (owner gate, one run),
  Ariadne's own UI is `e2e-self-grade`, a signed-out public target is `e2e-public-sample`; the overlay's target
  is the runs' target.
- Signed out needs `snapshot.role` `signed-out` and `snapshot.usedStorageState` `false`, and no `signIn` or
  `clerk`. Ariadne's own UI needs an instance record whose `mode` is a C6 mode and whose loopback `base_url` is
  the origin of `snapshot.startUrl`.
- Stories planner decision 32 lists as making no model call can reserve, settle or resolve a key in no mode
  (`NO_CALL_STORIES` in `ledger.ts`).
- Several signed-out sites are judged in one session with one confirmed overlay each
  (`--overlay a.yaml,b.yaml`); a tile is identified by target, member, state and index. The other classes take
  exactly one overlay.
- A session whose dry projection (the images it is about to judge, at the measured rates, scaled by asks / 5, no
  failure allowance) is over its story's stop line is refused (`story-stop-line`) before any reservation or key.
- `flayr-judge.ts report` writes only for a signed-in flayr list whose runs and sessions verify as such. Everything
  it renders is scanned (below) before any file or folder is made.

## Secret and untrusted-image checks on triage and judge files (SEC)

The same secret scanner used for `findings.json` (`assertNoSecrets`) runs before writing `triage.json`,
`tile-list.json` (every write of one, `flayr-judge.ts select` too), per-tile prompts, and `judged.json`. Any
hit on URL query text (`?name=`), a bearer or authorization header, a provider token format (Anthropic, OpenAI,
Google, GitHub, AWS, Slack, a JWT, a `sk_`/`pk_` key) or a credential assignment, an email-shaped string, the run's sign-in address, or cookie headers/names (`Set-Cookie`, `Cookie:`,
`__session`, `__clerk`) refuses the write (exit 1, nothing written). Route paths never include query strings
or fragments, masked regions remain masked in cut tiles, and every vision-judge prompt carries the
untrusted-image rule.
