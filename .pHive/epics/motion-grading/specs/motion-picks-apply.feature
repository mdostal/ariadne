Feature: D24 ariadne motion apply: a patch from the picks, and apply --check on a patched build (motion grading, beta, CLI)
  Story motion-picks-apply (epic motion-grading, slice S8, depends on motion-offer-page).
  `ariadne motion apply <motion-picks.json> --out <dir> [--map <kind>=<css>]...` reads a run's motion-picks.json
  (Q7), the motion-offer.json beside it (Q8) and the pinned public catalogue, and writes a patch for a person to
  apply: one motion stylesheet and one script built from the public catalogue for each public pick, the class map
  for the selectors the offer found (or the person gave), a reduced-motion block, a copy of the budget guard that
  lists each outsideBudget pick as a named preference (role, date, the panel's view), and a change-log note of whose
  pick each effect was. A private motion-transitions pick is written only as the package import line and its class
  names, never its code (D24). The guard copy must pass on the patch's CSS before anything is written. apply never
  pushes, never edits another repository and only reads the run folder.
  `ariadne motion apply --check <url> --patch <dir> [--run <dir>] [--json]` loads a patched build in headless
  Chromium (GET and HEAD only, the given URL's origin only) and reports, per pick: present, the measured transition
  against the option's spec, the reduced-motion end state (nothing over 1 ms), the focus twin of a hover, and that
  nothing outside the element's container moves. Motion measures from S2 join when the run has a motion.json.

  Acceptance criteria (story yaml):
    AC1  Given picks for solid-buttons, cards and images-viewer, when apply runs, then the patch holds one stylesheet
         and script, the class map, a reduced-motion block, the guard copy and the change-log note, and nothing else
    AC2  Given a private motion-transitions pick, when apply runs, then the patch holds its import line and class
         names and none of its code
    AC3  Given an outsideBudget pick, when the guard copy is written, then it names that pick as a preference with
         the panel's view and passes on the patch's CSS
    AC4  Given the patched /v2/motion lab build, when apply --check runs, then each pick is reported present with its
         measured transition, and no reduced-motion, focus or layout failure is reported

  Story metric: motion.apply.accessibility_findings_after, direction down, target 0 reduced-motion, focus or layout
  findings on the patched lab build, source test/motion-apply.test.ts (AC4.3 prints and asserts it).

  Decisions this spec follows (lane brief BRIEF-APPLY.md rulings 1-7 and the orchestrator rulings D-A..D-I in
  .pHive/cycle-state/motion-grading.yaml are binding; where the research brief differs, the rulings win):
    - D-A: the patch is exactly six files: motion.css, motion.js, class-map.json, reduced-motion.css,
      motion-guard.test.mjs, CHANGES.md. The MIT licence and attribution header lives inside motion.css and
      motion.js; there is no LICENSE, README or other file. "One stylesheet" in AC1 is motion.css; the
      reduced-motion block is its own file, reduced-motion.css.
    - D-B: motion.js is one self-contained ES module. Picks whose use.js imports from './motion-kit.js' get the
      pinned dist/motion-kit.js inlined once (export keywords stripped), each option body in its own block. Any
      other import form is refused with a clear message, never emitted broken. A test parses the generated module.
      ES-module options are found by parsing use.js, not from a list (13 in the pinned catalogue).
    - D-C: class-map.json has one entry per pick: kind, option, source, hooks [{type: class | attribute, value}],
      selectors (the offer's samples' css, or --map <kind>=<css>; [] plus a placement note when neither), and the
      expected spec (durationMs, properties, ...) that --check compares against.
    - D-D: apply --check <url> --patch <dir> [--run <dir>] [--json] takes its selectors, hooks and spec from
      class-map.json and loads no catalogue. GET and HEAD only; every other method is aborted. Only the given URL's
      origin is fetched. Loopback is the default; a non-loopback URL is fetched only when typed as the --check
      argument (never taken from a file). Every browser step has a timeout. Exit 0 pass, 1 findings, 2 usage or error.
      motion.json is joined when --run has one.
    - D-E (ruling 1): "the patched /v2/motion lab build" is the fixture app with a test-only hook
      (FixtureOptions.motionPatch) that serves a hook-only page /v2/motion/apply/ with neutral targets (a plain
      button, a card, a picture link) and the patch's css, js and class map applied. The planted /v2/motion pages do
      not change. --check samples only class-map targets. No crawl snapshot of /v2/motion is needed.
    - D-F (ruling 4): the guard copy runs motionBudget on motion.css + reduced-motion.css with named preferences for
      outsideBudget picks only: role, date, panel view (the offer's rank.panelMean plus the catalogue history flags,
      deduped; "no panel view yet" when there are none). allows covers only the non-accessibility findings the guard
      reports on that pick's own CSS. Reduced-motion and focus are never allowable; when they fail, apply refuses and
      writes nothing. The motionBudget text in the generator equals test/ui-motion-guard.test.ts (drift test); the
      test file keeps its own copy.
    - D-G (ruling 3): a private pick is a class-map entry with id, the offer's display name, class names from the
      private package's own implementation.css selector string (loadMotion is extended to read that field only), and
      the import line `import "@dostal/motion-transitions/css";`, in class-map.json and CHANGES.md only. No export
      names, no code, no CSS. Without a private checkout the private pick is refused. Unconditional tests use a
      made-up fake private checkout (invented id invented-hold, display name "Invented hold", class inv-hold); a leak
      test scans the patch against the real package only when ARIADNE_DOSTAL_TOOLS_DIR is set.
    - D-G2 (orchestrator, 2026-12-31; widens D-G): a private pick's class names (class names only, never the
      package's code, CSS or export names) may appear in class-map.json, CHANGES.md, reduced-motion.css (an
      Ariadne-generated reduce rule for each private class) and the guard copy's preference selector for that pick.
      The import line stays in class-map.json and CHANGES.md only. So a picks file with only private picks is not
      refused: reduced-motion.css carries the reduce rules for the private classes and the guard copy passes.
    - D-H (ruling 2): --out must be new or empty, never the run folder or inside it, never inside the repo; files are
      written atomically, 0600, in a 0700 folder (ensurePrivateDir, writePrivateAtomic, write-check-rename as in
      writeHouseDefaults). apply never pushes and never edits another repo.
    - D-I (ruling 7): THIRD_PARTY_NOTICES.md says patches from motion apply carry MIT catalogue code with its header;
      docs/motion-offer.md "Applying picks"; docs/reference.md command entry.
    - Picks (S6) are still not Ariadne preferences: the named preference lives only in the patch's guard copy.
      apply writes no preferences file and changes no Ariadne check (docs/decisions.md D24, src/motion/picks.ts header).
    - Exit codes for apply follow `motion picks`: 0 written, 1 refused (bad input data, a failed check, an unsafe
      --out; nothing written), 2 usage error. Messages never name a home path (failReason with homeRoots).

  Where each scenario is tested (all @node, node:test, run as
  `scripts/env.sh node --import tsx --test <file>` from the worktree):
    test/motion-apply.test.ts        AC1-AC4, refusals, --out safety, the private fake, the leak test, --check and
                                     the metric (the story metric source)
    test/motion-guard-copy.test.ts   the motionBudget drift test and the generated-module parse test (may be a
                                     section of test/motion-apply.test.ts; the group comments say which)
    test/fixtures/server.ts          the motionPatch hook (D-E), exercised from test/motion-apply.test.ts
  Synthetic runs only (buildOffer + writeMotionOffer on a chart-helpers graph); no crawl, no network, no private code.

  Background:
    Given TMPDIR is /pantheon/scratch/tmp and a fresh ARIADNE_HOME and ARIADNE_RUNS are made with mkdtempSync under it
    And seedPinnedCatalogue has put the pinned catalogue (tag motion-catalogue-v1, commit
      f394dc9760dd8b1c6d5a2bbcb40905fbf4a4b76d, 179 options, budget.json, dist/motion-kit.js) into
      <ARIADNE_HOME>/deps/motion-catalogue/<pin commit>/
    And a stored run "snap-1" whose graph has role=button controls, so the offer's solid-buttons kind has samples and
      its first sample has css "button" and a key
    And snap-1's motion-offer.json was built by buildOffer and written by writeMotionOffer (cards and images-viewer
      are "ask-the-person", so they have no samples)
    And motion-picks.json beside it is written by the picks writer, every pick with pickedBy "owner" and date
      "2026-12-30" unless a scenario says otherwise
    And ARIADNE_DOSTAL_TOOLS_DIR is unset and ARIADNE_HOME holds no deps/dostal-tools-internal checkout
    And "the AC1 picks" means solid-buttons h-solid-lift, cards h-cards-lift and images-viewer h-viewer-settle, all
      inside the budget

  # ================================================================ AC1: the patch holds the six files and nothing else
  # Tests: test/motion-apply.test.ts (describe "AC1 patch contents"); the parse check also in test/motion-guard-copy.test.ts

  @ac1 @node
  Scenario: AC1.1 The AC1 picks give exactly the six patch files, private on disk
    Given motion-picks.json holds the AC1 picks
    When `ariadne motion apply <run>/motion-picks.json --out <scratch>/patch-1 --map cards=.card` runs
    Then it exits 0
    And <scratch>/patch-1 holds exactly motion.css, motion.js, class-map.json, reduced-motion.css,
      motion-guard.test.mjs and CHANGES.md, with no other file, no sub-folder, no dot file and no leftover
      ".check-" or temporary file
    And <scratch>/patch-1 has mode 0700 and each of the six files has mode 0600
    And stdout names the six files and says the patch was written for a person to apply; it names no home path

  @ac1 @node
  Scenario: AC1.2 motion.css holds the licence header, one :root block and each public pick's CSS verbatim
    Given motion-picks.json holds the AC1 picks
    When apply runs with --map cards=.card
    Then motion.css starts with a comment naming the MIT licence, the dostal-tools motion catalogue, tag
      motion-catalogue-v1, commit f394dc9760dd8b1c6d5a2bbcb40905fbf4a4b76d and "(c) 2026 Mathew Dostal"
    And it holds exactly one `:root { ... }` block with each --mk-* variable the three options use, once
    And for each pick it holds a "/* <kind>: <option id> */" comment followed by that option's use.css with its
      :root block removed and every other line unchanged
    And it holds no rule from any option that was not picked

  @ac1 @node @edge
  Scenario: AC1.3 Two picks that give one --mk-* variable different values are refused
    Given a catalogue (injected through ApplyDeps.loadCatalogue) where two picked options set --mk-ease-out to
      different values in their :root blocks
    When apply runs
    Then it exits 1, the message names both option ids and the variable, and --out is not created

  @ac1 @node
  Scenario: AC1.4 motion.js is one self-contained ES module that parses
    Given motion-picks.json holds the AC1 picks
    When apply runs with --map cards=.card
    Then motion.js starts with the same licence header as motion.css
    And a comment-only use.js (h-solid-lift, h-cards-lift: "CSS only: add the class ...") is kept as a comment
    And h-viewer-settle's use.js body is inside its own `{ ... }` block under a "// images-viewer: h-viewer-settle" comment
    And motion.js holds no `import` and no `export` statement
    And `node --check` on a copy named motion.mjs exits 0, and `import()` of that copy in a child process resolves
      without throwing

  @ac1 @node
  Scenario: AC1.5 A pick whose script imports ./motion-kit.js gets motion-kit.js inlined once
    Given motion-picks.json holds rows-lists kit-drag-lift and form-feedback kit-checkmark-draw (both import from
      './motion-kit.js')
    When apply runs
    Then motion.js holds the pinned dist/motion-kit.js text once, with its `export` keywords removed
    And each option's body is in its own `{ ... }` block whose named imports are bound to the inlined names
    And no `import` or `export` statement is left, and motion.js parses as a module as in AC1.4

  @ac1 @node @edge
  Scenario Outline: AC1.6 An import form the generator cannot rewrite is refused, never written broken
    Given a catalogue (injected) with a solid-buttons option "invented-esm" inside the budget whose use.js holds <form>
    And motion-picks.json picks "invented-esm" for solid-buttons
    When apply runs
    Then it exits 1 with a message naming "invented-esm" and saying its script's import form cannot be bundled
    And --out is not created

    Examples:
      | form                                         |
      | import kit from './motion-kit.js';            |
      | import * as kit from './motion-kit.js';       |
      | import { spring } from './other.js';          |
      | const kit = await import('./motion-kit.js');  |
      | import './motion-kit.js';                     |

  @ac1 @node
  Scenario: AC1.7 class-map.json maps each pick to its hooks, selectors and spec
    Given motion-picks.json holds the AC1 picks
    When apply runs with --map cards=.card
    Then class-map.json parses as JSON and has exactly three entries, in the picks' order
    And the solid-buttons entry is {kind "solid-buttons", option "h-solid-lift", source "public",
      hooks [{type "class", value "hs-lift"}], selectors = the offer's solid-buttons samples as {css, key, state}
      (the first with css "button"), placement null, spec {durationMs 160, properties ["transform", "box-shadow"],
      easing, travelPx 2, scale [0.98, 1]}, trigger ["hover", "focus", "press"]}
    And the cards entry has hooks [{type "class", value "hc-lift"}], selectors [{css ".card", key null, state null}],
      placement null and spec durationMs 180
    And the images-viewer entry has hooks [{type "attribute", value "data-imv=settle"}] and the dialog class
      "imv-settle", selectors [], spec durationMs 200 and a placement note telling the person to mark their picture
      links with data-imv="settle"
    And no entry holds an import field

  @ac1 @node
  Scenario: AC1.8 --map replaces the offer's samples for that kind only
    Given motion-picks.json holds the AC1 picks
    When apply runs with --map solid-buttons=.btn-buy --map cards=.card
    Then the solid-buttons entry's selectors are [{css ".btn-buy", key null, state null}] and hold no offer sample
    And the images-viewer entry still has selectors [] and its placement note

  @ac1 @node @edge
  Scenario Outline: AC1.9 A bad --map is a usage error and nothing is written
    Given motion-picks.json holds the AC1 picks
    When apply runs with --map <value>
    Then it exits 2, prints the motion usage with a line naming the bad --map, and --out is not created

    Examples:
      | value                                   | why                              |
      | cards                                   | no "="                           |
      | =.card                                  | no kind                          |
      | not-a-kind=.x                           | not a catalogue kind             |
      | outline-buttons=.x                      | a kind with no pick              |
      | cards=.a { color: red }                 | holds "{"                        |
      | cards=.a;b                              | holds ";"                        |
      | cards=<301 characters>                  | over 300 characters              |
      | cards=.a given twice                    | the same kind twice              |

  @ac1 @node @a11y
  Scenario: AC1.10 reduced-motion.css turns every hook off under reduced motion
    Given motion-picks.json holds the AC1 picks
    When apply runs with --map cards=.card
    Then reduced-motion.css holds one `@media (prefers-reduced-motion: reduce)` block and one
      `html[data-motion="reduce"]` twin
    And for each hook class (hs-lift, hc-lift, imv-settle) and the attribute hook, both hold a rule for the hook,
      its ::before and its ::after with `transition: none`
    And each option's own reduce rules stay in motion.css unchanged
    And motionBudget(reduced-motion.css, []) reports nothing

  @ac1 @node
  Scenario: AC1.11 CHANGES.md names whose pick each effect was, by role and date only
    Given motion-picks.json holds the AC1 picks with pickedBy "owner", "client" and "team", the note
      "planted-note-7f3a" on h-cards-lift and a rating 5 for h-solid-lift
    When apply runs with --map cards=.card
    Then CHANGES.md has one line per pick naming its kind, option id and name, source "public",
      "picked by <role> on <date>" and "inside the budget"
    And no file of the patch holds "planted-note-7f3a", the word "rating" or a rating value from the picks file
    And no file names a person (pickedBy is a role from owner, client, user, team)

  @ac1 @node @a11y
  Scenario Outline: AC1.12 A pick whose accessibility or whole-file findings can never pass is refused
    Given motion-picks.json picks <kind> <option>
    When apply runs
    Then it exits 1 with a message naming <option> and <reason>
    And --out is not created and no file is written anywhere

    Examples:
      | kind          | option                | reason                                                                     |
      | images-viewer | kit-image-viewer      | its budget label trips reduced-motion; accessibility is never a preference |
      | text-links    | new-tl-wave           | it trips no-keyframes, a whole-file rule no preference can excuse          |
      | page-changes  | h-pages-crossfade     | it trips no-keyframes and no-view-transitions                              |

  @ac1 @node @a11y @edge
  Scenario Outline: AC1.13 The per-pick accessibility pre-check refuses what the whole-file guard cannot see
    Given a catalogue (injected) with an option "<option>" labelled inside the budget, picked for <kind>, whose use.css <defect>
    When apply runs
    Then it exits 1 with a message naming "<option>", the class and "<check>", and --out is not created

    Examples:
      | option             | kind          | defect                                                                     | check          |
      | invented-no-reduce | solid-buttons | has a transition on .inv-a and no prefers-reduced-motion rule for .inv-a    | reduced-motion |
      | invented-no-focus  | cards         | moves .inv-b on :hover (trigger hover) and has no :focus-visible or :focus-within rule for .inv-b | focus |
    # The pre-check runs on the generated CSS before the guard copy, so a reduce rule for another class elsewhere
    # in the patch (which passes motionBudget's whole-file check) does not hide the missing one.

  @ac1 @node @edge
  Scenario Outline: AC1.14 A picks file that fails validation is refused and nothing is written
    Given <setup>
    When apply runs on that picks file
    Then it exits 1 with a message naming <names> and no home path, and --out is not created

    Examples:
      | setup                                                                     | names                                     |
      | the picks path does not exist                                             | "cannot be opened"                        |
      | the picks path is a symbolic link to a valid picks file                   | "is a symbolic link; not read"            |
      | the picks file is a FIFO                                                  | "is not a regular file; not read"         |
      | the picks file is over 1 MiB                                              | the byte limit                            |
      | the picks file is not JSON                                                | "is not valid JSON"                       |
      | the picks file has schema 2                                               | "unsupported schema"                      |
      | a pick names option "h-solid-lift" for kind cards                         | field picks[0].option, "fits cards"       |
      | a pick's outsideBudget disagrees with its option's budget label           | field picks[0].outsideBudget              |
      | a pick's pickedBy is "Jane"                                               | field picks[0].pickedBy, "never a name"   |
      | the picks file's catalogue.commit is not the pinned commit                | the catalogue commit mismatch             |
      | there is no motion-offer.json beside the picks file                       | the missing offer                         |
      | motion-offer.json's catalogue.commit is not the pinned commit             | the offer's catalogue commit mismatch     |
      | motion-offer.json's run is not the picks file's run                       | the run mismatch                          |
      | the pinned catalogue was never fetched (no deps/motion-catalogue/<commit>) | the MOTION_CATALOGUE_FETCH instruction    |
      | the picks array is empty                                                  | "nothing to apply"                        |

  @ac1 @node @edge
  Scenario Outline: AC1.15 A usage error exits 2 and writes nothing
    When `ariadne motion apply <args>` runs
    Then it exits 2, prints the motion usage (with the apply lines) and writes nothing

    Examples:
      | args                                                      |
      | (none)                                                    |
      | <run>/motion-picks.json                                   |
      | --out <scratch>/p                                         |
      | <run>/motion-picks.json <run>/motion-picks.json --out <scratch>/p |
      | <run>/motion-picks.json --out <scratch>/p --push          |
      | <run>/motion-picks.json --out                             |
      | <run>/motion-picks.json --out <scratch>/p --check http://127.0.0.1:1/ |

  @ac1 @node @security
  Scenario Outline: AC1.16 An unsafe --out is refused and nothing is written
    Given motion-picks.json holds the AC1 picks
    And <out>
    When apply runs with that --out
    Then it exits 1 with a message that names the problem and no home path
    And no file is created or changed in --out, the run folder or the repo

    Examples:
      | out                                                                         |
      | --out is an existing folder holding a file "keep.txt" (it is left unchanged) |
      | --out is the run folder itself                                               |
      | --out is <run>/patch, inside the run folder                                  |
      | --out is inside the repo root (resolved from the module's own location)      |
      | --out is an existing regular file                                            |
      | --out is a symbolic link to an empty folder                                  |
      | --out cannot be resolved by writeTarget                                      |

  @ac1 @node @security
  Scenario: AC1.17 An existing empty --out is used and tightened to 0700
    Given <scratch>/empty exists, is empty, has mode 0755 and is owned by the test user
    When apply runs with --out <scratch>/empty and --map cards=.card
    Then it exits 0, <scratch>/empty has mode 0700 and holds the six files at 0600
    And a missing parent of a new --out is made with mode 0700

  @ac1 @node @security
  Scenario: AC1.18 Every file is built and checked before the first write; a failed write names what was written
    Given motion-picks.json holds the AC1 picks
    And the file writer (injected) fails on the fourth file
    When apply runs with --map cards=.card
    Then it exits 1 and the message names the three files already written and the one that failed, with no home path
    And each written file was written to a ".check-" name, read back equal to the built text, then renamed
    And no ".check-" or temporary file is left in --out

  @ac1 @node @security
  Scenario: AC1.19 apply only reads the run, changes no Ariadne state and pushes nothing
    Given a sha256 of every file in the run folder and in <ARIADNE_HOME>/scenarios, and `git status --porcelain` of the repo
    When apply runs with the AC1 picks and --map cards=.card
    Then every run-folder and scenarios file has the same sha256, and no new file appears there
    And <ARIADNE_HOME>/scenarios/motion/house-defaults.yaml is not created or changed and no preferences file is written
    And `git status --porcelain` of the repo is unchanged
    And apply starts no child process and makes no network request (ApplyDeps.launch is never called)

  # ================================================================ AC2: a private pick is its import line and class names only
  # Tests: test/motion-apply.test.ts (describe "AC2 private pick"); the fake checkout is made in a temp dir by the judge
  # fakes helper (test/fixtures/judge/fakes.ts, extended) or test/fixtures/fake-motion-package/: invented names only

  @ac2 @node @private
  Scenario: AC2.1 A private pick is written as the CSS import line and its class names, each only where D-G2 allows
    Given a fake private checkout whose catalog has entry invented-hold (catalogueKind solid-buttons, name
      "Invented hold", implementation {package "@dostal/motion-transitions", css ".inv-hold", vanilla
      "inventedHoldFn", react "InventedHold"}) and a dist/motion-transitions.css holding the planted rule
      ".inv-hold { transition: inv-planted-prop 1ms }"
    And ARIADNE_DOSTAL_TOOLS_DIR points at that checkout
    And motion-offer.json lists invented-hold in solid-buttons private[] with name "Invented hold"
    And motion-picks.json picks private invented-hold for solid-buttons and public h-cards-lift for cards
    When apply runs with --map cards=.card
    Then it exits 0 and writes the six files
    And the class-map.json entry for invented-hold is {kind "solid-buttons", option "invented-hold",
      source "private", name "Invented hold", hooks [{type "class", value "inv-hold"}], selectors = the offer's
      solid-buttons samples, import `import "@dostal/motion-transitions/css";`, spec null}
    And CHANGES.md's line for invented-hold holds the same import line, the class name "inv-hold" and
      "picked by owner on 2026-12-30"
    And reduced-motion.css holds, Ariadne-generated, `.inv-hold`, `.inv-hold::before` and `.inv-hold::after` with
      `transition: none` in its `@media (prefers-reduced-motion: reduce)` block and its `html[data-motion="reduce"]` twin
    And "inv-hold" appears in motion-guard.test.mjs only inside invented-hold's preference selector (AC2.5)
    And motion.css and motion.js hold neither "inv-hold" nor the import line
    And the import line appears in no file but class-map.json and CHANGES.md

  @ac2 @node @private @security
  Scenario: AC2.2 No private code, CSS or export name reaches any patch file
    Given the AC2.1 checkout, whose catalog entry also has summary, when, whenNot, tokens and sources fields holding
      the planted string "planted-private-9c1e"
    When apply runs as in AC2.1
    Then no patch file holds "inv-planted-prop", "inventedHoldFn", "InventedHold", "planted-private-9c1e",
      "transition: inv" or any line of the fake dist/*.js or dist/motion-transitions.css
    And the only text from the package in the patch is the import line and "inv-hold"
    And loadMotion's new classSelectors map holds only id -> implementation.css (no other field is read into it)

  @ac2 @node @private
  Scenario: AC2.3 Class names are the class tokens of the private selector string
    Given the fake catalog's entry "invented-busy" has implementation.css ".inv-busy[data-busy], .inv-skel > .inv-part"
    And it is offered and picked for its kind
    When apply runs
    Then its class-map hooks are classes inv-busy, inv-skel and inv-part, in that order, and nothing else of the string

  @ac2 @node @private @edge
  Scenario Outline: AC2.4 A private pick that cannot be written safely is refused and nothing is written
    Given <setup>
    And motion-picks.json picks private invented-hold for solid-buttons
    When apply runs
    Then it exits 1 with a message that names only "invented-hold" and "Invented hold" (no path, no package text)
    And --out is not created

    Examples:
      | setup                                                                                          |
      | ARIADNE_DOSTAL_TOOLS_DIR is unset and ARIADNE_HOME has no pinned dostal-tools-internal checkout |
      | ARIADNE_DOSTAL_TOOLS_DIR points at a folder that is not a built checkout                        |
      | the checkout's catalog has no entry invented-hold                                               |
      | the checkout's entry invented-hold has implementation.package "dostal-tools/motion-kit"         |
      | the checkout's entry invented-hold has implementation.css ".inv-hold { color: red }"            |
      | the checkout's entry invented-hold has an implementation.css over 200 characters                |
      | motion-offer.json's solid-buttons private[] does not list invented-hold                         |

  @ac2 @node @private
  Scenario: AC2.5 The guard copy names a private pick by its class names, excusing nothing
    Given the AC2.1 picks
    When apply runs with --map cards=.card
    Then motion-guard.test.mjs's MOTION_PREFERENCES has an entry {id "invented-hold", pickedBy "owner", decided
      "2026-12-30", panel "no panel view yet", reason "private package; its CSS is not in this patch"}
    And its selector matches the preludes ".inv-hold" and "html[data-motion=\"reduce\"] .inv-hold" and not ".inv-holder"
      or ".hc-lift" (D-G2)
    And its allows matches nothing (/(?!)/), so the guard copy's "each preference is used" test skips it
    And the entry holds no import line and no package text
    And the guard copy passes on the patch's CSS (`node --test motion-guard.test.mjs` exits 0)

  @ac2 @node @private
  Scenario: AC2.6 A picks file with only private picks is written, and its guard copy passes (D-G2)
    Given the AC2.1 checkout and motion-picks.json with only private invented-hold
    When apply runs
    Then it exits 0 and writes exactly the six files
    And motion.css and motion.js hold their licence header and no option code
    And reduced-motion.css holds the reduce rules for .inv-hold as in AC2.1, so motionBudget on motion.css +
      reduced-motion.css finds the `transition: none` reduce block and reports nothing
    And class-map.json holds one entry, invented-hold, with the import line, and CHANGES.md one line for it
    And `node --test motion-guard.test.mjs` exits 0 in a copy of the folder as in AC3.2

  @ac2 @node @private @security @leak
  Scenario: AC2.7 Leak test against the real private package, only when ARIADNE_DOSTAL_TOOLS_DIR is set
    # Skipped, with a stated reason, when ARIADNE_DOSTAL_TOOLS_DIR is unset (the pattern of test/judge.test.ts:397).
    Given ARIADNE_DOSTAL_TOOLS_DIR points at the built pinned private checkout (read-only)
    And the test picks, at run time, the first catalog entry with implementation.package "@dostal/motion-transitions"
      whose catalogueKind the synthetic offer offers, and lists it in the offer's private[] (the test source names no
      private id, class or text)
    When apply runs with that private pick and one public pick
    Then it exits 0
    And no line of 20 or more characters (trimmed) from the package's dist/*.js or dist/motion-transitions.css appears
      in any of the six patch files, except a line that the same apply also writes with the private pick left out
      or that the pinned public catalogue holds (shared generic lines such as
      "@media (prefers-reduced-motion: reduce) {" are not private text)
    And the private classes appear only in class-map.json, CHANGES.md, reduced-motion.css and the guard copy's
      preference selector, and the import line only in class-map.json and CHANGES.md (D-G2)
    And on failure the test reports only patch file names, byte offsets and a count, never the matched text
    And class-map.json and CHANGES.md hold the import line `import "@dostal/motion-transitions/css";`

  # ================================================================ AC3: the guard copy names outsideBudget picks and passes
  # Tests: test/motion-apply.test.ts (describe "AC3 guard copy"); drift test in test/motion-guard-copy.test.ts

  @ac3 @node
  Scenario: AC3.1 An outsideBudget pick is a named preference with role, date and the panel's view
    Given motion-picks.json picks cards h-cards-spring-lift (outsideBudget, trips max-duration) with pickedBy "client"
      and date "2026-12-29", plus solid-buttons h-solid-lift
    When apply runs with --map cards=.card
    Then it exits 0
    And motion-guard.test.mjs's MOTION_PREFERENCES has exactly one entry, with id "h-cards-spring-lift",
      pickedBy "client", decided "2026-12-29"
    And its selector matches the preludes ".hc-spring-lift", ".hc-spring-lift:hover",
      ".hc-spring-lift:focus-visible" and "html[data-motion=\"reduce\"] .hc-spring-lift", and not ".hc-spring-lifted"
      or ".hc-lift"
    And its allows matches "380ms is over 320 ms" and nothing about reduced motion
    And its panel reads "mean <the offer's rank.panelMean for h-cards-spring-lift> of 10; too much 27/30, too slow 30/30,
      too much 26/30, too slow 21/30" (the history flags, deduped, in catalogue order)
    And its reason names the trips ("max-duration") and holds no note text from the picks file
    And no entry exists for h-solid-lift (inside the budget)

  @ac3 @node
  Scenario: AC3.2 The guard copy runs with plain node and passes on the patch's CSS
    Given the AC3.1 patch is copied to a new folder under TMPDIR with no package.json and no node_modules
    When `node --test motion-guard.test.mjs` runs in that folder (plain node, no tsx)
    Then it exits 0
    And its tests read motion.css and reduced-motion.css from the test file's own folder
    And it imports only node: built-ins

  @ac3 @node @edge
  Scenario Outline: AC3.3 The guard copy still catches what the preference does not name
    Given the AC3.2 copy, with <plant> added to its motion.css
    When `node --test motion-guard.test.mjs` runs there
    Then it exits non-zero and its output names "<finding>"

    Examples:
      | plant                                                              | finding                 |
      | .other { transition: transform 400ms ease; }                       | 400ms is over 320 ms    |
      | .hc-spring-lift { transition: transform 400ms ease; }              | 400ms is over 320 ms    |
      | .hc-spring-lift:hover { transform: rotate(3deg); }                 | no rotation, skew or 3D |
      | @keyframes hc-x { to { opacity: 1 } }                              | animations and keyframes are not in the budget |
    # Removing every prefers-reduced-motion rule from both stylesheets also fails it with "no @media
    # (prefers-reduced-motion: reduce) block", whatever the preferences say.

  @ac3 @node
  Scenario: AC3.4 An outsideBudget pick with no panel history says "no panel view yet"
    Given motion-picks.json picks rows-lists kit-drag-lift (outsideBudget, trips max-travel, history [])
      and solid-buttons h-solid-lift
    When apply runs
    Then it exits 0 and kit-drag-lift's preference has panel "no panel view yet"
    And its allows matches each "translateY(var(--mk-...) travels in a unit other than px" finding motionBudget reports
      on kit-drag-lift's own rules, and nothing else
    And the guard copy passes (`node --test motion-guard.test.mjs` exits 0)

  @ac3 @node @edge
  Scenario Outline: AC3.5 allows is built only from findings the guard really reports; spec-only trips are noted
    Given motion-picks.json picks <kind> <option> (outsideBudget, trips <trips>) and solid-buttons h-solid-lift
    When apply runs <map>
    Then it exits 0 and <option>'s preference allows <allows>
    And its reason holds "spec only: <spec only>"
    And the guard copy passes on the patch's CSS
    And every preference whose allows is not /(?!)/ excuses at least one real finding in the patch's CSS
      (the guard copy's own "each preference is used" test, as in ui-motion-guard.test.ts)

    Examples:
      | kind      | option                | trips                         | map                 | allows                                         | spec only  |
      | cards     | h-cards-tilt          | max-travel, no-rotate-skew-3d | with --map cards=.card | only the "(no rotation, skew or 3D)" finding | max-travel |
      | rows-lists | new-rows-move-buttons | max-travel                    | with no --map       | nothing (/(?!)/)                               | max-travel |

  @ac3 @node @a11y
  Scenario: AC3.6 Accessibility is never a preference
    Given any patch apply writes in this spec
    Then no preference's allows matches "no @media (prefers-reduced-motion: reduce) block that sets transition: none"
    And no preference's allows names a hover-media, reduced-motion or focus finding
    And motionBudget's three whole-file findings are never excused by the guard copy (as in motion-catalogue.test.ts:310)

  @ac3 @node @edge
  Scenario: AC3.7 A patch the guard copy fails is refused before anything is written
    Given a catalogue (injected) whose cards option "invented-slow" is labelled inside the budget (trips []) but whose
      use.css has `.inv-slow { transition: transform 400ms ease }` with its focus and reduce rules
    And motion-picks.json picks invented-slow for cards
    When apply runs with --map cards=.card
    Then it exits 1 with a message naming "invented-slow" and the guard finding "400ms is over 320 ms"
    And --out is not created

  @ac3 @node
  Scenario: AC3.8 The guard copy's motionBudget is the house guard's, word for word
    # Test: test/motion-guard-copy.test.ts
    Given the region of test/ui-motion-guard.test.ts from "export const BUDGET_PROPS" to the end of motionBudget
    When it is stripped with stripTypeScriptTypes from node:module and whitespace is normalised
    Then it equals MOTION_BUDGET_JS from src/motion/guard-copy.ts, normalised the same way
    And the list in the copy is named MOTION_PREFERENCES, so motionBudget's default argument is the same
    And the copy's limits equal budget.json in the pinned catalogue: max-duration 320 ms, max-travel 4 px, scale
      0.95 to 1.05
    And changing "320" to "321" in a temporary copy of the region makes the comparison fail (the drift test is not vacuous)
    And test/ui-motion-guard.test.ts and test/ui-guard-exceptions.ts are unchanged by this story

  @ac3 @node
  Scenario: AC3.9 Only outsideBudget picks are preferences
    Given motion-picks.json holds the AC1 picks (all inside the budget)
    When apply runs with --map cards=.card
    Then motion-guard.test.mjs's MOTION_PREFERENCES is an empty list and the guard copy passes

  # ================================================================ AC4: apply --check on the patched /v2/motion lab
  # Tests: test/motion-apply.test.ts (describe "AC4 apply --check"), with startFixture({ motionPatch }) from
  # test/fixtures/server.ts and headless Chromium. "The AC4 patch" = apply on the AC1 picks with
  # --map cards=.card --map images-viewer='a[href$="pic.svg"]', so every pick has a target on the hook page.

  @ac4 @node
  Scenario: AC4.1 The hook page exists only with the hook, and the planted lab pages do not change
    When startFixture() runs without motionPatch
    Then GET /v2/motion/apply/ is a 404 and /v2/motion/apply/motion.css is a 404
    When startFixture({ motionPatch }) runs with the AC4 patch
    Then /v2/motion/apply/ holds a plain <button>, a <div class="card" tabindex="0"> and
      <a href="/v2/motion/apply/pic.svg"><img></a>, each in its own container with a neighbour after it
    And it links /v2/motion/apply/motion.css and reduced-motion.css, loads motion.js as a module, and an inline script
      applies class-map.json's hooks to the elements its selectors match
    And every MOTION_LAB route and /v2/motion/ answers byte for byte the same body with and without the hook

  @ac4 @node
  Scenario: AC4.2 Each pick is reported present with its measured transition, and no accessibility finding
    Given startFixture({ motionPatch }) serves the AC4 patch
    When `ariadne motion apply --check http://127.0.0.1:<port>/v2/motion/apply/ --patch <out> --json` runs
    Then it exits 0 and prints one JSON report {schema 1, kind "ariadne-motion-apply-check", url, picks, accessibility_findings}
    And h-solid-lift is present (matched 1, hooked 1) with a measured max transition-duration of 160 ms (within 1 ms)
      and transition-property covering transform and box-shadow, equal to its spec
    And h-cards-lift is present on ".card" with 180 ms, covering transform and box-shadow
    And h-viewer-settle is present (the link carries data-imv="settle"), and after a press opens its dialog, the
      dialog.imv-settle measures 200 ms covering opacity and transform
    And each pick's easing is reported, not compared
    And every pick's findings list is empty and accessibility_findings is 0

  @ac4 @node @metric
  Scenario: AC4.3 The story metric is printed from the patched lab
    Given the AC4.2 report
    Then the test prints the line "metric motion.apply.accessibility_findings_after=0"
    And asserts the number equals the report's count of reduced-motion, focus and layout findings, and is 0

  @ac4 @node @a11y
  Scenario: AC4.4 Under reduced motion each pick's end state holds with nothing over 1 ms
    Given the AC4.2 run
    Then for each public pick, in a second browser context with reducedMotion "reduce", the check drives its trigger
      (hover, Tab focus, or a press that opens the viewer)
    And every computed transition-duration on the element, its ::before and ::after is at most 1 ms
    And every effect in el.getAnimations({subtree: true}) lasts at most 1 ms
    And none of this is reported as a finding

  @ac4 @node @a11y
  Scenario: AC4.5 Each hover has a focus twin, reached from the keyboard
    Given the AC4.2 run
    Then for h-solid-lift and h-cards-lift (trigger holds hover) the check records the hover end state of the spec
      properties, resets, presses Tab (at most 50 times) until the element is document.activeElement, and records the
      focus end state
    And the focus end state equals the hover end state (transform and box-shadow), so no focus finding is reported
    And h-viewer-settle (trigger press only) gets no focus-twin check and says so ("no hover")

  @ac4 @node @a11y
  Scenario: AC4.6 Nothing outside the element's container moves
    Given the AC4.2 run
    Then for each end state (hover, focus, press) the bounding rects of every element outside the element's
      parentElement are the same before and after, within 0.5 px
    And the opened dialog of h-viewer-settle and its subtree are left out of that comparison
    And no layout finding is reported

  @ac4 @node
  Scenario: AC4.7 An outsideBudget pick is checked against its own spec, not the budget
    Given the AC4 patch built with cards h-cards-spring-lift in place of h-cards-lift
    When apply --check runs on the hook page
    Then it exits 0 and h-cards-spring-lift is present with a measured 380 ms equal to its spec durationMs 380

  @ac4 @node
  Scenario: AC4.8 The text report has one line per pick and no home path
    When apply --check runs on the AC4.2 hook page without --json
    Then stdout has one line per pick naming its kind, option, present count, measured ms and spec ms, and "ok" or
      each finding type
    And a last line "accessibility findings: 0"
    And no line names ARIADNE_HOME, HOME or the patch folder's absolute path

  @ac4 @node
  Scenario: AC4.9 A private pick is checked for presence only
    Given the AC2.1 patch (private invented-hold on solid-buttons, public h-cards-lift on .card), served by the hook
    When apply --check runs on the hook page
    Then invented-hold is reported present (the button carries class inv-hold) with "presence only (private)", no
      measured transition and no reduced-motion, focus or layout check
    And h-cards-lift is checked in full, and the exit is 0

  @ac4 @node
  Scenario: AC4.10 S2 motion measures join when the run has a motion.json
    Given the AC4.2 setup and a run folder where writeMotionFile wrote a motion.json with a hover probe whose control
      equals the key of the solid-buttons sample in class-map.json
    When apply --check runs with --run <that run folder> --json
    Then h-solid-lift's report carries a motion list holding that probe's id, type and enter measures
    And h-cards-lift and h-viewer-settle carry no motion list (no sample key matches)
    And the exit is 0

  @ac4 @node @edge
  Scenario Outline: AC4.11 Without a usable motion.json the check still runs, or stops with a clear error
    Given the AC4.2 setup and <run>
    When apply --check runs with --run <that folder>
    Then <outcome>

    Examples:
      | run                                                    | outcome                                                                  |
      | a run folder with no motion.json                       | it exits 0, no pick has a motion list, and no finding is about motion.json |
      | a run folder whose motion.json the reader refuses      | it exits 2 with the reader's reason and no home path                     |
      | --run names a path that does not exist                 | it exits 2                                                               |

  @ac4 @node @a11y @negative-control
  Scenario Outline: AC4.12 Negative controls: each planted defect is found, so the check cannot pass vacuously
    Given startFixture({ motionPatch }) serves the AC4 patch with <tamper>
    When apply --check runs on the hook page with --json
    Then it exits 1
    And <pick> reports a "<type>" finding
    And accessibility_findings is <count>
    And the metric line the test prints for this control is not "=0" when <count> is not 0

    Examples:
      | tamper                                                                                      | pick                 | type           | count |
      | every prefers-reduced-motion and html[data-motion="reduce"] rule removed from motion.css, and reduced-motion.css served empty | each public pick | reduced-motion | 3 |
      | h-solid-lift's :focus-visible rule removed from motion.css                                  | h-solid-lift         | focus          | 1     |
      | ".hc-lift:hover, .hc-lift:focus-visible { margin-bottom: 40px }" added to motion.css        | h-cards-lift         | layout         | 1     |
      | h-solid-lift's transition duration changed to 400ms in the served motion.css                | h-solid-lift         | spec           | 0     |
      | the inline script that applies class-map.json left out                                      | each pick            | missing        | 0     |
    # Emptying reduced-motion.css alone is not a control: each option's own reduce rules in motion.css still hold the
    # end state, so the check rightly passes; the control removes both.

  @ac4 @node @edge
  Scenario: AC4.13 A selector that does not parse is skipped and said, never a pass
    Given the AC4 patch whose class-map.json gives h-solid-lift the selectors ["button:::", "button"]
    When apply --check runs on the hook page
    Then h-solid-lift's report notes that "button:::" was skipped (it does not parse) and is present through "button"
    And with selectors ["button:::"] only, h-solid-lift reports a "missing" finding and the exit is 1

  @ac4 @node @edge
  Scenario Outline: AC4.14 A patch folder --check cannot use is an error (exit 2), not a pass
    Given <patch>
    When apply --check http://127.0.0.1:<port>/v2/motion/apply/ --patch <that folder> runs
    Then it exits 2 with a message naming class-map.json and no home path, and no browser is launched

    Examples:
      | patch                                                         |
      | --patch is missing from the command line                      |
      | the folder has no class-map.json                              |
      | class-map.json is a symbolic link                             |
      | class-map.json is not JSON                                    |
      | class-map.json has no entries ("nothing to check")            |
      | an entry has a hook type other than class or attribute        |
      | class-map.json is over its size limit                         |

  @ac4 @node @security
  Scenario: AC4.15 The check sends GET and HEAD only; every other method is aborted
    Given startFixture({ motionPatch }) serves the AC4 patch with a test-only page script that, on load, sends
      fetch POST, PUT and DELETE to /v2/motion/apply/echo, a fetch with a custom header that needs an OPTIONS
      preflight, and a form POST
    When apply --check runs on the hook page
    Then the fixture's hits list holds only GET and HEAD requests
    And none of POST, PUT, DELETE or OPTIONS reached the fixture
    And the picks are still checked as in AC4.2

  @ac4 @node @security
  Scenario: AC4.16 The check fetches only the given URL's origin
    Given a second fixture server on another 127.0.0.1 port
    And the hook page (test-only option) loads an image, a stylesheet and a script from the second server, and an
      image from http://localhost:<first port>/ (a different origin from http://127.0.0.1:<first port>/)
    When apply --check runs on http://127.0.0.1:<first port>/v2/motion/apply/
    Then the second server's hits list is empty
    And the first server got no request through the localhost origin
    And the check finishes with its per-pick report

  @ac4 @node @security
  Scenario Outline: AC4.17 Only an http or https URL typed on the command line is loaded
    When `ariadne motion apply --check <url> --patch <AC4 patch>` runs with the browser launch injected (ApplyDeps.launch)
    Then <outcome>

    Examples:
      | url                                   | outcome                                                                         |
      | http://127.0.0.1:<port>/v2/motion/apply/ | the injected launch is asked for that URL only                               |
      | http://localhost:<port>/              | the injected launch is asked for that URL only                                  |
      | http://[::1]:<port>/                  | the injected launch is asked for that URL only                                  |
      | https://example.test/                 | the injected launch is asked for that URL only, and the report says "not a loopback address" |
      | file:///etc/passwd                    | it exits 2 and launch is never called                                           |
      | javascript:alert(1)                   | it exits 2 and launch is never called                                           |
      | ftp://127.0.0.1/                      | it exits 2 and launch is never called                                           |
      | (none: --check with no URL)           | it exits 2 and launch is never called                                           |
    # A url, origin or host field planted in class-map.json, or in the run's files, is never fetched: the injected
    # launch records only the typed URL.

  @ac4 @node @edge
  Scenario: AC4.18 A page that never loads times out, closes the browser and exits 2
    Given startFixture({ motionPatch }) with the live knob hang set, so the hook page never answers
    When apply --check runs on the hook page
    Then it exits 2 within detectTimeoutMs plus 5 s, with a message that says the page timed out and names no home path
    And the browser it launched is closed (the injected launch's close was called; no Chromium child of this process is left)

  @ac4 @node
  Scenario: AC4.19 The check is read-only and needs no catalogue
    Given ARIADNE_HOME holds no deps/motion-catalogue folder
    And a sha256 of every file in the patch folder and in --run
    When apply --check runs as in AC4.2 with --run
    Then it exits 0 and every sha256 is unchanged, and no file appears in the patch folder or the run

  # ================================================================ Docs, usage and notices (ruling 7, D-I; supports AC1-AC4)
  # Tests: test/motion-apply.test.ts (describe "docs and usage"); the existing reference/usage tests where they cover it

  @docs @node
  Scenario: DOCS.1 The usage text names both apply forms
    Then MOTION_USAGE in src/motion/usage.ts holds "ariadne motion apply <motion-picks.json> --out <dir> [--map <kind>=<css>]..."
      and "ariadne motion apply --check <url> --patch <dir> [--run <dir>] [--json]", each with its exit codes
    And the header comment of src/motion/cli.ts names offer, picks and apply as the subcommands

  @docs @node
  Scenario: DOCS.2 The docs and the notice say what apply writes
    Then docs/motion-offer.md has a "## Applying picks" section before "## Not done yet" naming the six files,
      the class map and --map, the private import line, preferences living only in the patch's guard copy,
      the refusals, --check (GET and HEAD only, same origin, the fixture hook page) and the exit codes
    And its "Not done yet" still says picks change no Ariadne check until S6
    And docs/reference.md has a "### Motion apply (beta)" entry after "### Motion offer (beta)"
    And THIRD_PARTY_NOTICES.md says patches from `ariadne motion apply` carry MIT catalogue code (use.css, use.js,
      motion-kit.js) with its header, and that Ariadne itself runs none of it
    And none of these files holds a private id, class name or text beyond the package name "@dostal/motion-transitions"
