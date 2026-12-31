# The motion offer (beta)

`ariadne motion offer` suggests motion for a site you have crawled. It works out which kinds of motion the
site has from the stored crawl, then offers options for each kind from the pinned public motion catalogue,
ranked for you. Decision D24 in [decisions.md](decisions.md) covers it. It is a beta, like the rest of motion
grading (D22): it is outside the score, `ariadne check`, triage and the gates.

```sh
scripts/env.sh scripts/motion-catalogue.sh          # once: fetch the pinned catalogue (docs/reference.md)
npx tsx src/cli.ts motion offer <run-dir|set-dir|set-id> [--kinds k1,k2] [--per-kind N]
```

For each member run it reads:

- `graph.json`
- `contrast.json`, `measures.json`, `tools-judge.json` and `motion.json`, when they are there
- the pinned catalogue, from `<ARIADNE_HOME>/deps/motion-catalogue/<commit>/`
- your `<ARIADNE_HOME>/scenarios/motion/house-defaults.yaml`
- the names and kinds of the private entries, when the judge's dostal-tools checkout is there

It writes `motion-offer.json` (Q8) beside `graph.json`, mode 0600, atomically, and nothing else. It uses no
network, no browser and no crawl lock. Its output holds no clock time, so the same inputs give the same
bytes. A crawl set gets one `motion-offer.json` per member that has a `graph.json`. Members without one are
printed as `skipped`.

Exit 0 when every member was written. Exit 1 on a refusal, and nothing is written:

- no `graph.json`
- a catalogue that was never fetched (the message names `scripts/env.sh scripts/motion-catalogue.sh`; it never
  fetches)
- a malformed catalogue or pin
- a refused `house-defaults.yaml`
- page text that would still be secret-shaped after the scrub

Every member of a set is built and checked before any file is written, so a refusal on one member writes none.
A write that still fails (a full disk, no permission) exits 1 with "motion offer failed". The message names the
file and the members already written. Each write is atomic, so no file is ever half written.

Exit 2 on a usage error. `ariadne motion` with any subcommand but `offer` prints the usage and exits 2. The
motion pass itself (`ariadne motion <run>`, D22) is a later story.

Each member prints one line: the detected kinds, the "ask the person" kinds, the not-seen kinds, the
private status (with "spotted here: n" for each private entry) and the path written. When private entries
spotted here sit under kinds that are not offered, a `note:` line after it gives their number and those kinds.

## Kinds and the field each comes from

The kind ids are the catalogue's. Only controls a person can meet count: a control whose `visibility` is
`hidden`, or one marked ignored, is left out. Folded controls count.

| Kind | Detected when | `from[].field` |
|---|---|---|
| `solid-buttons`, `outline-buttons` | a control with role `button`, when there is no `contrast.json` with an `ok` UI-law sample (both kinds are offered, and `from` says the contrast pass did not run) | `Control.role=button` |
| `solid-buttons` | when the contrast pass ran: `contrast.json` names a primary-styled action on some state (an ActionFill at or above `measures.json`'s primary threshold, default 3:1) | `contrast.json ActionFill` |
| `outline-buttons` | when the contrast pass ran: a button on a sampled state, inside the sampled first viewport (`box.y` below `uiLaws.viewport.height`), whose name is in no ActionFill. ActionFill covers the first viewport only, so a button lower down was not sampled and counts as neither solid nor outline | `Control.role=button named in no ActionFill` |
| `text-links` | a control with role `link` and no `navLandmark` | `Control.role=link outside nav` |
| `tabs-navigation` | a control with role `tab`; a state with a selected tab; a control inside a navigation landmark | `Control.role=tab`, `State.selectedTabs`, `Control.navLandmark` |
| `dialogs-menus` | a control with role `menuitem`, `menuitemcheckbox` or `menuitemradio`; a control in a dialog; a state with an open dialog | `Control.role=menuitem`, `Control.inDialog`, `State.dialogs` |
| `form-feedback` | a state with a `textbox` and a control the safety layer holds back as a form submit (`risk: form-submit`) | `Control.role=textbox, form-submit` |
| `rows-lists` | 6 or more controls sharing one `groupId` on one state | `Control.groupId` |
| `page-changes` | more than one state | `graph.states` |
| any catalogue kind | `tools-judge.json` has a motion part with status `checked`, and one of its options names that kind as `catalogueKind`; an id that is not a catalogue kind is ignored | `tools-judge catalogueKind` |

Stored roles come only from interactive elements, so `tablist`, `menu` and `dialog` are never control roles.
Those kinds use the state-level fields above.

When the contrast pass ran, a button whose fill is named in an ActionFill below the primary threshold counts as
neither solid nor outline. It is filled, so it is not an outline button, and it is not primary-styled, so it is
not a solid one.

Each `from` entry gives the number of states it held on. A detected kind keeps up to three sample controls:
`{ state, path, key, role, name, css }`, where `css` is `Control.selector.css`. Sample names, keys, CSS and
paths are scrubbed as `tools-judge.json` scrubs them. The run's sign-in address and any e-mail-shaped text
are redacted, and queries are dropped.

## Statuses

Every catalogue kind appears once in `kinds[]` with one status:

- **`detected`**: one of its fields holds here. Detected kinds are offered.
- **`not-seen`**: stored data could show it, but nothing here does. Listed without options.
- **`ask-the-person`**: the stored graph cannot show it. These are `cards`, `thumbnails`, `images-viewer`,
  `scroll-reveals`, `theme-switch`, `toasts-notices`, `loading-progress` and every extra kind (`core: false`).
  Listed without options, and printed as "ask the person".

`--kinds k1,k2` replaces the offered set. Exactly the kinds it names get options, whatever their status. An
unknown kind id exits 2 and names the known ids. `offered` in each kind says whether it got options.

## Ranking

Per offered kind, the candidates are the catalogue options whose `kind` is that kind or whose `alsoFits`
lists it, in catalogue order. They are sorted by these keys, first key first:

1. **Your house defaults**: the option's place in your `house-defaults.yaml` list for this kind. These come
   first, in the file's order, and they are the only options with `preselected: true`.
2. **Picked elsewhere**: the number of catalogue `history[]` entries with `picked: true`, most first. Every
   such entry counts, including one on this same target. A pick elsewhere is shown only as a label (`picked:
   [{ site, date, pickedBy }]`, where `pickedBy` is a role, never a name).
3. **Panel mean**: the mean of the history's non-null `panelMean` values, rounded to two decimals, highest
   first. Options with none come last.
4. **Liveliness**: `calm`, then `lively`, then `playful` (the house budget is the strict one).
5. **Catalogue order.**

The first N are offered (`--per-kind`, a whole number from 1 to 50, default 10). When the catalogue has fewer,
all are listed. `available` records how many fit the kind.

## Private entries

When the judge's pinned checkout of mdostal/dostal-tools-internal is there (`configs/dostal-tools.json`, as
`ariadne judge` finds it), the offer lists each `@dostal/motion-transitions` entry the package gives a catalogue
kind and implements itself. The package's catalogue also lists the public dostal-tools motion-kit pieces
(`implementation.package: dostal-tools/motion-kit`); those are public, so they are never private entries (D24). At
motion-transitions-v0.1.5 that is eleven private entries out of 21 rows. It lists them under that kind, only when
that kind is offered:

```json
{ "id": "...", "name": "...", "source": "private", "kind": "solid-buttons", "spotted": 3 }
```

- `spotted` ("spotted here: n") is the number of `tools-judge.json` `motion.screens[].options[]` entries for
  that transition. When `tools-judge.json` is absent, refused or its motion part was not checked, it is 0, and
  `private.note` says why.
- `name` comes from the checkout (the package catalogue's entry name), else from the `tools-judge.json` option
  name, else it is null and the entry is shown by its id.
- An entry under a kind that is not offered is not in the file. When such entries were spotted here, the
  member's printed line is followed by a `note:` with their number and kinds; `--kinds` offers those kinds.
- Private entries never count toward N. They hold ids, kinds, names and counts only, never code. An unpinned
  checkout prints a warning, as `ariadne judge` does.
- Without the checkout, `private.status` is `skipped` with a reason. The offer prints "private
  motion-transitions entries not offered: <reason>" and offers public options only. A checkout whose motion
  package fails to load gives `failed`. Neither is a failure of the command. Reasons never name a home path:
  not ARIADNE_HOME, not `$HOME`, not the checkout folder. The offer page never shows the reason: its Private
  entries tile says "Skipped: no private checkout on this machine" or "Failed: the private checkout could not be
  read", and the command prints the reason.

## Q8: motion-offer.json

`src/motion/offer.ts`: `buildOffer` (pure), `parseMotionOffer`, `readMotionOffer`, `motionOfferText`,
`writeMotionOffer`.

```jsonc
{
  "schema": 1, "kind": "ariadne-motion-offer", "beta": true,
  "run": "<snapshot id>", "target": "<target>", "ariadneVersion": "<crawler version>",
  "catalogue": { "tag": "motion-catalogue-v1", "commit": "<40 hex>", "version": "1.0.0" },
  "perKind": 10,
  "measured": false,                       // motion.json is beside graph.json
  "houseDefaults": { "present": false },   // never the file's path
  "private": { "status": "merged|skipped|failed", "reason": null, "pinned": true, "note": null },
  "kinds": [{
    "kind": "rows-lists", "name": "...", "core": true,
    "status": "detected|not-seen|ask-the-person", "offered": true,
    "from": [{ "field": "Control.groupId", "states": 1 }],
    "samples": [{ "state": "...", "path": "/", "key": "...", "role": "link", "name": "...", "css": "..." }],
    "available": 14,
    "options": [{
      "id": "...", "name": "...", "sees": "...", "liveliness": "calm", "trigger": ["hover"],
      "spec": { "durationMs": 160, "easing": "...", "travelPx": 2, "scale": null, "properties": ["transform"] },
      "budget": { "fits": true, "trips": [] }, "demo": "...", "preselected": false,
      "rank": { "houseDefault": null, "pickedElsewhere": 0, "panelMean": null },
      "picked": []
    }],
    "private": []
  }]
}
```

Rules for the reader:

- `readMotionOffer` reads `motion-offer.json` only when it is a regular file of at most 8 MiB
  (`MOTION_OFFER_MAX_BYTES`), opened once with `O_NOFOLLOW`: a symbolic link, a FIFO, a folder or an over-size file is
  refused unread (`src/motion/read-file.ts`, the rules of `scripts/ui-quality/manifest.ts`).
- Another `schema` or `kind` is an `UnsupportedMotionOfferError`. Every error message starts with the file's
  name.
- `run` must be a snapshot id, and the expected one when the caller gives it.
- Every catalogue kind appears exactly once.
- Every option id is a catalogue option that fits its kind.
- A kind holds no more options than `perKind` and no more than its `available`.
- An option is `preselected` exactly when its `rank.houseDefault` is not null: only your own house defaults are
  preselected (D24). A `rank.houseDefault` is null when `houseDefaults.present` is false.
- A status is one of the three.
- A private entry's `source` is `private` and its `kind` is the kind it is under.
- An absent file reads as null.

The writer re-parses its own output and refuses (`OfferRefused`, nothing written) a file that would still hold
the sign-in address, e-mail, query or cookie text, or a credential. The option's code (`use.css`, `use.js`) is
never copied: the demo id points at the catalogue's own demo.

## Q7: motion-picks.json

`src/motion/picks.ts`: `parseMotionPicks`, `readMotionPicks`, `writeMotionPicks`, `publicPick`. This story
defines the contract. The offer page (story motion-offer-page) writes the file.

```jsonc
{
  "schema": 1, "kind": "ariadne-motion-picks", "run": "<snapshot id>", "catalogue": { "commit": "<40 hex>" },
  "picks": [{
    "kind": "solid-buttons", "option": "<id>", "source": "public|private",
    "outsideBudget": false, "trips": [],     // public: the option's budget label; private: true and []
    "myDefault": true, "note": null,         // note: null or 1 to 300 characters
    "pickedBy": "owner|client|user|team",    // a role, never a name
    "date": "YYYY-MM-DD"
  }],
  "ratings": [{ "kind": "solid-buttons", "option": "<id>", "rating": 5 }]   // a whole number 1 to 5
}
```

The reader reads `motion-picks.json` only when it is a regular file of at most 1 MiB (`MOTION_PICKS_MAX_BYTES`). It
opens the file once with `O_NOFOLLOW`, so a symbolic link, a FIFO, a folder or an over-size file is refused unread,
as `scripts/ui-quality/manifest.ts` reads its files. It refuses:

- another `schema` or `kind` (`UnsupportedMotionPicksError`)
- more than one pick for a kind
- an unknown kind id, or a public option that is not in the catalogue or does not fit its kind
- a source other than `public` or `private`
- a public pick whose `outsideBudget` is not `trips.length > 0`, or whose `trips` is not the option's label
- a private pick that is not `outsideBudget: true` with `trips: []` (no public budget label proves it fits)
- a private pick whose option id is a public catalogue option id (it would skip that option's budget label)
- a rating whose option is a public catalogue option that does not fit the rating's kind
- a `pickedBy` outside the four roles
- a note with a control, format or line-separator character, an e-mail address, query or cookie text or a
  credential, more than 300 characters, or an empty string
- a date that is not a real `YYYY-MM-DD` day
- a rating that is not a whole number from 1 to 5, or a second rating for the same kind and option

A rating has no `source`. Its option is either a public catalogue option, which must fit the rating's kind as a
public pick must, or an id the public catalogue does not hold. The second is read as a private entry and only its
shape is checked, because the private catalogue is not in this repo.

Each message starts with the file name and names the field. An absent file reads as null. The writer is
atomic, mode 0600, and checks its text with its own reader first.

An out-of-budget pick is marked `outsideBudget: true`. It becomes a named preference only when story
`motion-human-preference` (S6) lands, and never for an accessibility trip such as `reduced-motion` (D22). Until
then there are no preferences (D22), and nothing writes a preferences file.

## house-defaults.yaml

Your own file, `<ARIADNE_HOME>/scenarios/motion/house-defaults.yaml`. It is never in the repo. The offer only
reads it; the offer page writes it through `ariadne motion picks` (below).

```yaml
schema: 1
defaults:
  rows-lists: [new-rows-hover-edge, new-rows-undo-strip]
  solid-buttons:
    - some-option-id
```

- It has exactly two keys: `schema` (1) and `defaults`, a mapping of catalogue kind id to a list of option ids.
- These are refused, with exit 1 and a message naming the problem: a file that is not valid YAML, another
  schema, an unknown top-level key, a `defaults` that is not a mapping, or a kind whose value is not a list of
  strings. The message names the file `house-defaults.yaml`, never its path under your home.
- A kind id that is not a kind of the pinned catalogue is warned and skipped with all its options, and so is an
  option that is not an id at all, one the catalogue does not hold, or one that does not fit the kind it is listed
  under. The pin can move under your file, so none of this stops the offer. A kind is then ranked as if those
  entries were absent.
- A warning quotes the kind or option id from your file as JSON, with every character outside printable ASCII
  (control and bidi characters among them) written as a `\u{...}` escape, so none reaches the terminal raw.
- An absent file is no defaults. `motion-offer.json` records only `houseDefaults.present`, never the path.

## The offer page (beta)

`/motion/offer/<snapshot id>` in the review UI shows a snapshot's `motion-offer.json` one kind at a time. Each
offered kind shows its options with a live demo; people rate options 1 to 5, pick at most one per kind, write a note
per kind and may mark a public pick "my default". The panel's mean is shown as advice; only your house defaults are
preselected (D22, D24).

Each offered kind is a fold (a `<details>`; Enter or Space on its summary opens and closes it, with no animation).
The summary names the kind, its option count, the current pick (or "No pick") and that pick's rating ("rated 4",
"not rated"). On load the first kind is open, and so is any kind with a house default or a saved pick; the rest
are closed. A closed kind loads no demo frame and no "Your site" screenshot: they load when it opens and are
dropped when it closes. Picks, ratings, notes and defaults in a closed kind are kept, counted as unsaved and
saved with the rest. The kinds list (and the Kinds sheet on phones) opens a closed kind before moving to it, and a
refused field in a closed kind opens it and takes focus.

### The demo host

The demos never run in the review UI's own origin. `ui/instrumentation.ts` starts `src/motion/demo-host.ts` inside
the UI server process: a second listener on `127.0.0.1` with an ephemeral port, published as
`ARIADNE_MOTION_DEMO_ORIGIN`. The page frames `<origin>/public/<pin commit>/embed/<option id>` (add `?motion=reduce`
for the end state, `&theme=light|dark` to fix the stage's theme) in an `<iframe sandbox="allow-scripts">`
(`publicDemoSandbox`). A private entry's frame is `<origin>/private/embed/<entry id>#<entry id>` in an
`<iframe sandbox="allow-scripts allow-same-origin">` (`privateDemoSandbox`, private frames only), shown only when
`privateDemoAvailable()` is true; both come from `src/motion/demo-origin.ts`.

- **The embed view** is the pinned `catalogue.html` with every other option card and every `autofocus` attribute
  removed, its inline scripts byte for byte (their sha256 values are the CSP's script sources), its stylesheets
  loaded in CORS mode, and `/host/frame.css` and `/host/frame.js` linked. Only the stage and its Play button show.
- **frame.js** turns viewport autoplay off (the kit's `whenVisible` never fires) and keeps transitions off until the
  demo has set up, follows the colour scheme, reports whether or not its frame is in view (two animation frames or
  100 ms), and under reduced motion shows the end state: `played` (the option's
  `play()` once, with `focus()` and `showModal()` neutralised while it runs), `forced` (every `:hover`, `:focus`,
  `:focus-visible` and `:focus-within` rule copied onto `[data-mk-end]`, out of `(hover: hover)` and fine-pointer
  wrappers, never from `(prefers-reduced-motion: no-preference)` blocks) or `rest`. It posts
  `{ type: "ariadne-demo", id, endState: "played" | "forced" | "rest" | "moving", hasPlay }` to the page once.
  At the pin: 118 options played, 57 forced, 4 rest (`kit-press`, `ha-new-outline-squish`, `kit-title-morph`,
  `kit-navigation-line`).
- **What it serves**, nothing else: the pinned commit's `motion-kit/catalogue/dist/` files and `LICENSE`, the embed
  view, the two frame assets, and, only while the judge's dostal-tools checkout is present,
  the package's demo page `packages/motion-transitions/demo/index.html` (`/private/embed/<entry id>`, the same page
  for every entry; its own anchors pick the demo) and that package's `demo/` and `dist/` files, read in place and
  never copied.
- **Headers.** Public answers: `sandbox allow-scripts` (an opaque origin), `Access-Control-Allow-Origin: *` on the
  pinned files, and those files cached (`private, max-age=86400, immutable`, fixed per commit, so every frame shares
  the catalogue's scripts); the embed HTML and `/host/*` are `no-store`. Private answers: `sandbox allow-scripts
  allow-same-origin` (the demo host's own origin, never the app's), `Cross-Origin-Resource-Policy: same-origin`,
  `no-store`, and never `Access-Control-Allow-Origin`, so no other website can read private code from the loopback
  port. Every answer has `frame-ancestors http://127.0.0.1:<app port> http://localhost:<app port>`: only the app's
  own origin may frame the host (the app port is `PORT`; with none, `'none'` and a logged warning). Host and method
  rules: [D8](decisions.md).
- If the host cannot start, the app's `frame-src` stays `'none'` and the page says the demos are off.

### Saving: `POST /api/motion/picks` and `ariadne motion picks`

```json
{ "run": "<snapshot id>", "pickedBy": "owner" | "client" | "user" | "team",
  "picks":   [{ "kind": "<kind id>", "option": "<id>", "source": "public" | "private", "myDefault": false, "note": null }],
  "ratings": [{ "kind": "<kind id>", "option": "<id>", "rating": 1 }] }
```

The route reads at most 256 KiB (413), checks the body's shape (`src/motion/picks-body.ts`; 400 with the field), and
runs `ariadne motion picks --json -- <snapshot id>` with the body on stdin. The UI never writes a file (R15). The CLI:

- reads at most 1 MiB of stdin and takes a snapshot id only, resolved under the runs root;
- checks each pick and rating against the pinned catalogue and the run's `motion-offer.json`: a public pick is an
  option offered for its kind, a private pick a private entry listed for its kind (and never a public option id);
- fills the budget label from the catalogue (`publicPick`; a private pick is `outsideBudget: true, trips: []`). A
  pick may carry `outsideBudget` and `trips`; they must then equal the label. The date is the CLI's own clock, local,
  `YYYY-MM-DD`;
- refuses, with nothing written: a `motion-picks.json` its reader refuses (malformed, another schema, a symbolic link,
  over 1 MiB, a FIFO; route 409, field `motion-picks.json`), a `house-defaults.yaml` its reader refuses or that the
  save would push past 256 KiB or 20000 nodes (409, field `house-defaults.yaml`, and for the size limits
  `reason: "too-large"`), and "my default" on a private pick
  (400, field `myDefault`). It also checks, before either file is written, that the snapshot's folder and (for "my
  default") the house-defaults folder can be written (500 `internal`, nothing written). Every check for both files
  comes before the first write;
- writes `<run>/motion-picks.json` (`writeMotionPicks`) and then, for picks marked "my default",
  `house-defaults.yaml` (`writeHouseDefaults`): the picked option first for its kind, the rest of that list and every
  other kind kept, every key and id quoted, mode 0600 in a 0700 folder, read back with `readHouseDefaults` before it
  replaces the file. Nothing else is written. There is no lock: each write is atomic and the last save wins;
- **a partial save**: when `motion-picks.json` was written and the `house-defaults.yaml` write itself then fails (the
  file changed or became unreadable after the check, its read-back differs, no space), the CLI answers
  `{ ok: false, error: { code, message }, field: "house-defaults.yaml", written: ["motion-picks.json"] }`, code
  `invalid-config` for a refused file and `internal` otherwise. The message says which file was written; it never says
  "nothing written". `house-defaults.yaml` is left as it was;
- prints one envelope, `{ ok: true, data: { written, date } }` or
  `{ ok: false, error: { code, message }, field, list?, pick?, kind?, reason? }` (plus `written` for a partial save).
  `field` is the leaf field (`note`, `option`, `myDefault`, `source`, `rating`, `kind`, `picks`, ...). A refusal that
  concerns one pick or rating adds `list` (`"picks"` or `"ratings"`), `pick` (the index into the body's `picks[]` or
  `ratings[]`) and `kind` (that entry's kind id), all three or none; a refusal of the whole body (`run`, `pickedBy`,
  `body`) or of a file has none. `reason: "too-large"` comes only with `field: "house-defaults.yaml"`, when the save
  would grow that file past 256 KiB or 20000 nodes (an existing file its reader refuses has no reason). The message
  names the field, never stdin text, a note or a path. Exit 0, 1 on a refusal or a partial save, 2 on a usage error
  (no `--json`, not exactly one id, stdin a terminal).

The route (`picksAnswer` in `ui/lib/motion-picks.ts`) answers 200 `{ ok, data: { written, date } }`, 400, 404 (no
snapshot, no offer, no catalogue), 409, 413 or 500, with `error.code` and `field` only, plus:

- for a 400 that concerns one pick or rating, `list`, `pick` and `kind`, forwarded only when `pick` is an integer index
  into that list of the body the route sent and `kind` is that entry's kind (else none of the three). The route's own
  parse (before any spawn) answers the same three for the entry it refuses. Example, a bad note in the second pick:
  `400 { "ok": false, "error": { "code": "invalid-config" }, "field": "note", "list": "picks", "pick": 1, "kind": "rows-lists" }`;
- for a save that would grow `house-defaults.yaml` past its size limits,
  `409 { "ok": false, "error": { "code": "invalid-config" }, "field": "house-defaults.yaml", "reason": "too-large" }`
  (no other reason value is forwarded). The page says the file would grow past its size limit, so it was not changed.

A partial save answers 409
(`invalid-config`) or 500 (`internal`) with `field: "house-defaults.yaml"` and `written: ["motion-picks.json"]`, and
only that exact shape is forwarded. The page then marks the picks saved and says, in fixed words, that the picks,
ratings and notes were written to `motion-picks.json` but `house-defaults.yaml` was not, so the house defaults are
unchanged; saving again tries both again. Every other failure says "Nothing was written", which is then true. The route
is a write route under `ui/proxy.ts` like the others (Host, Origin, Sec-Fetch-Site, Content-Type).

## Applying picks

`ariadne motion apply` (beta, D24, story motion-picks-apply) turns a run's `motion-picks.json` into a patch for a
person to apply. It reads the picks, the `motion-offer.json` beside them and the pinned public catalogue, and writes
one new folder. It never pushes, never edits another repository, writes no preferences file and changes no Ariadne
check. It only reads the run folder.

```sh
npx tsx src/cli.ts motion apply runs/<snapshot-id>/motion-picks.json --out <dir> [--map <kind>=<css>]...
npx tsx src/cli.ts motion apply --check <url> --patch <dir> [--run <dir>] [--json]
```

**The patch is six files, and nothing else:**

| File | What it holds |
| --- | --- |
| `motion.css` | The MIT licence header (catalogue tag and commit), one `:root` block with each `--mk-*` variable once, then each public pick's `use.css` under a `/* <kind>: <option id> */` comment, its own reduce rules kept |
| `motion.js` | One self-contained ES module with the same header: each pick's `use.js` in its own block, and, when a pick imports from `./motion-kit.js`, the pinned `motion-kit.js` inlined once with its `export` keywords taken out. The picks' scripts run only in a page (`typeof document`) |
| `class-map.json` | One entry per pick: kind, option, source, name, hooks (`class` or `attribute`), selectors, a placement note when there are none, and the spec `--check` compares with |
| `reduced-motion.css` | Ariadne's own reduce rules: every hook, its `::before` and `::after`, `transition: none`, in `@media (prefers-reduced-motion: reduce)` and an `html[data-motion="reduce"]` twin |
| `motion-guard.test.mjs` | The budget guard (the house `motionBudget`, word for word) and `MOTION_PREFERENCES`; run it with `node --test motion-guard.test.mjs` in the patch folder (node: built-ins only) |
| `CHANGES.md` | One line per pick: kind, option and name, source, "picked by <role> on <date>", inside or outside the budget, and where its hooks go |

- **Selectors.** Each entry's selectors are the offer's samples for its kind (their `css`, `key` and `state`).
  `--map <kind>=<css>` replaces them for that kind (a selector list only: no `{`, `}` or `;`, at most 300
  characters, one `--map` per kind, a catalogue kind that has a pick). With neither, the selectors are `[]` and a
  placement note says which class to add, or which attribute to put on the elements (the image viewer's
  `data-imv="settle"`).
- **A private pick** (a `@dostal/motion-transitions` entry the offer listed) is written as the import line
  `import "@dostal/motion-transitions/css";` and its class names, read from the package's own class selector in the
  judge's checkout. The import line is in `class-map.json` and `CHANGES.md` only. The class names may also be in
  `reduced-motion.css` (Ariadne's own reduce rule for each) and in that pick's preference selector in the guard copy.
  None of the package's code, CSS or export names is copied. Without the checkout the pick is refused.
- **Named preferences.** Picks are still not Ariadne preferences. A pick outside the budget becomes a named
  preference only in the patch's guard copy (`MOTION_PREFERENCES`): its role and date, the panel's view (the
  offer's panel mean and the catalogue history's flags, or "no panel view yet"), and an `allows` that names only the
  findings the guard really reports on that pick's own CSS. A trip that shows only in the option's spec or script
  is noted in the reason ("spec only") and excuses nothing. A private pick excuses nothing.
- **Refusals (exit 1, nothing written).** A picks file or offer its reader refuses, a catalogue or offer commit
  that is not the pinned one, an offer for another run, a catalogue that was never fetched, no picks, an unsafe
  `--out`, a pick whose budget label trips reduced motion or hover media, or a whole-file rule (keyframes, view
  transitions), a pick whose own CSS has a transition with no reduce rule or a hover with no focus twin, a script
  whose import form one bundled `motion.js` cannot give, two picks that set one `--mk-*` variable to different
  values, and any patch the guard copy would fail. Accessibility is never a preference.
- **`--out`** must be new or empty, not a symbolic link, never the run folder or inside it, never inside the repo.
  The folder is made (or tightened to) 0700. Each file is built and checked before the first write, then written
  0600 to a `.check-` name, read back and renamed. A failed write names the files already written.

**`apply --check`** loads a build of the site with the patch applied, once, in headless Chromium, and reports per
pick: present (matched and hooked elements), the measured transition against its spec (easing is reported, not
compared), the end state under reduced motion (nothing over 1 ms), the focus twin of a hover (reached with Tab),
and that nothing outside the element's container moves. A private pick is checked for presence only. It takes its
selectors, hooks and spec from `class-map.json` and reads no catalogue. It sends GET and HEAD only (every other
method is aborted) and fetches the given URL's origin only. A loopback URL is the default; any other is loaded only
because it was typed, and the report says so. With `--run`, the run's `motion.json` probes join the pick whose
selector key they name. It writes nothing. The story's tests run it on the fixture hook page `/v2/motion/apply/`
(a test-only `startFixture({ motionPatch })`; the planted `/v2/motion` lab pages do not change), and print the story
metric `motion.apply.accessibility_findings_after`.

**Exit codes.** `apply`: 0 written, 1 refused (nothing written), 2 usage error. `apply --check`: 0 no finding, 1
findings, 2 a usage error, a patch folder it cannot use, or a page it cannot check (it does not load, it times out).

## Not done yet

- **Preferences** (story motion-human-preference, S6): a pick does not change a check until then. `motion apply`
  names an outside-the-budget pick as a preference only in its own patch's guard copy.
- **Applying a patch for the person.** `motion apply` writes a patch; a person copies it into the site and puts the
  hooks on its elements. Nothing applies it to a site's repo.
- **Loading progress detection.** `loading-progress` is "ask the person" for now. `State.stepMarkers.progressbar`
  (a visible `role="progressbar"` or `<progress>`) is the later detection candidate.
- **More lab pages.** No stored `/v2/motion` lab snapshot exists. The story's test crawls the local fixture lab.
  The lab has no form with a submit, no tabs and no menu, so `form-feedback` is `not-seen` there, and
  `dialogs-menus` is too at the test's depth (its dialog opens only on a press one level down).
