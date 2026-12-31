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
  not ARIADNE_HOME, not `$HOME`, not the checkout folder.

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

Your own file, `<ARIADNE_HOME>/scenarios/motion/house-defaults.yaml`. It is never in the repo, and the offer
never writes it (the offer page will).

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

## Not done yet

- **The offer page** (story motion-offer-page): the review UI that shows the offer with its demos, writes
  `motion-picks.json` and your `house-defaults.yaml`.
- **Preferences** (story motion-human-preference, S6): a pick does not change a check until then.
- **Loading progress detection.** `loading-progress` is "ask the person" for now. `State.stepMarkers.progressbar`
  (a visible `role="progressbar"` or `<progress>`) is the later detection candidate.
- **More lab pages.** No stored `/v2/motion` lab snapshot exists. The story's test crawls the local fixture lab.
  The lab has no form with a submit, no tabs and no menu, so `form-feedback` is `not-seen` there, and
  `dialogs-menus` is too at the test's depth (its dialog opens only on a press one level down).
