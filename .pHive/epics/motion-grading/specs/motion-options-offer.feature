Feature: D24 the motion offer, `ariadne motion offer` (motion grading, beta, CLI)
  `ariadne motion offer <run-dir|set-dir|set-id> [--kinds k1,k2] [--per-kind N]` reads a stored snapshot and the
  pinned public catalogue, works out which kinds of motion the site has from named stored fields, and offers N
  options per kind (default 10), ranked by the user's own house-defaults.yaml, then picks elsewhere, then panel
  means, then liveliness. When the judge's private checkout is there it lists the private entries with
  "spotted here: n" from tools-judge.json, outside the N. It writes motion-offer.json (Q8) beside graph.json. It
  also defines Q7 (motion-picks.json) with a strict reader and a self-checked writer for the page story. It is
  read-only, offline and beta, and writes no preferences (D22, D24).
  Tests: test/motion-offer.test.ts (the story metric motion.offer.detected_kinds_with_full_set comes from it).
  No stored /v2/motion lab snapshot exists. AC1 crawls the local fixture lab in the test (startFixture() and
  Crawler, as test/schema-v2.test.ts does). No lab pages are added, so a detectable kind the lab lacks is
  "not-seen". The other scenarios use synthetic graphs (test/chart-helpers.ts), the vendored catalogue through an
  injected loader, and fake private checkouts (test/fixtures/judge/fakes.ts). npm test has no network and does
  not need the private checkout. The only private id in tests is hold-to-confirm, which the public acceptance
  criteria name. Its name in tests is the invented "Invented hold".

  # ---------------------------------------------------------------- AC1: kinds from stored data

  @AC1
  Scenario: Every kind detected on the lab has ten options; kinds it cannot detect are "ask the person"
    Given the local /v2/motion fixture lab, crawled in the test (no stored snapshot exists)
    And no contrast.json, tools-judge.json or house-defaults.yaml
    When offer runs with no flags
    Then it exits 0 and writes motion-offer.json beside graph.json
    And solid-buttons, outline-buttons, text-links, tabs-navigation, rows-lists and page-changes have status "detected"
    And every kind with status "detected" has ten options
    And form-feedback has status "not-seen" with no options, because the lab has no form with a submit
    And cards, thumbnails, images-viewer, scroll-reveals, theme-switch, toasts-notices, loading-progress and every
      extra kind have status "ask-the-person", with no options, and the printed line lists them as "ask the person"
    And motion.offer.detected_kinds_with_full_set is 1.0

  @AC1
  Scenario Outline: Each kind is detected from the stored field it names
    Given a synthetic graph with <fact>
    When offer runs with no flags
    Then <kind> has status "detected"
    And its "from" names <field> and the number of states it was seen on

    Examples:
      | kind                             | fact                                                                 | field                          |
      | solid-buttons and outline-buttons | a visible control with role button, and no contrast.json            | Control.role=button            |
      | text-links                       | a control with role link whose navLandmark is null                   | Control.role=link outside nav  |
      | tabs-navigation                  | a control with role tab                                              | Control.role=tab               |
      | tabs-navigation                  | a state with a selected tab                                          | State.selectedTabs             |
      | tabs-navigation                  | a control inside a nav landmark                                      | Control.navLandmark            |
      | dialogs-menus                    | a control with role menuitem, menuitemcheckbox or menuitemradio      | Control.role=menuitem          |
      | dialogs-menus                    | a control in a dialog                                                | Control.inDialog               |
      | dialogs-menus                    | a state with an open dialog                                          | State.dialogs                  |
      | form-feedback                    | a state with a textbox and a control whose risk is form-submit       | Control.role=textbox, form-submit |
      | rows-lists                       | six controls on one state sharing one groupId                        | Control.groupId                |
      | page-changes                     | two states                                                           | graph.states                   |
      | dialogs-menus                    | a tools-judge.json whose motion is checked and names catalogueKind dialogs-menus | tools-judge catalogueKind |

  @AC1 @edge
  Scenario Outline: A near miss is not a detection
    Given a synthetic graph with <fact>
    When offer runs with no flags
    Then <kind> has status "not-seen" and no options

    Examples:
      | kind          | fact                                                                   |
      | rows-lists    | five controls sharing one groupId (as the lab's slow-rows page)        |
      | form-feedback | a textbox with no form-submit control                                  |
      | text-links    | links only inside a nav landmark                                       |
      | page-changes  | one state                                                              |
      | text-links    | its only link is hidden or ignored                                     |

  @AC1 @edge
  Scenario: tools-judge.json adds only catalogue kinds, and only when motion was checked
    Given a tools-judge.json whose motion options name catalogueKind "not-a-kind",
      or a tools-judge.json whose motion status is not "checked"
    When offer runs
    Then no kind is detected from tools-judge.json and the unknown id is ignored

  @AC1
  Scenario: Every kind has exactly one status
    Given any graph
    When offer runs
    Then every catalogue kind appears once in kinds[], with status "detected", "not-seen" or "ask-the-person"
    And without --kinds, only "detected" kinds have options
    And loading-progress is "ask-the-person" (stepMarkers.progressbar is a later detection candidate, named in the docs)

  @AC1
  Scenario: A detected kind keeps a few scrubbed sample controls
    Given a graph whose button names include a sign-in address and a secret-shaped string
    When offer runs
    Then each detected kind lists a few samples with state, key, role, name and css selector
    And the sign-in address is scrubbed from names and routes
    And a secret-shaped string makes the write refuse rather than store it

  # ---------------------------------------------------------------- solid vs outline

  @AC1 @contrast
  Scenario: Without contrast.json both button kinds are offered
    Given a graph with buttons and no contrast.json (or a contrast.json with no "ok" UI-law sample)
    When offer runs
    Then solid-buttons and outline-buttons are both "detected" with ten options each
    And their "from" says the contrast pass did not run

  @AC1 @contrast
  Scenario: With contrast.json the fill decides solid or outline
    Given a contrast.json with an "ok" sample where "Publish" is a primary-styled action at or above the primary threshold
    And the same state has a button "Open" named in no uiLaws action
    When offer runs
    Then solid-buttons is "detected" from contrast.json ActionFill
    And outline-buttons is "detected" from the button named in no ActionFill
    # Review of #70: ActionFill covers the first viewport only.
    And given a primary "Buy" at y=100 and a solid "Below" at y=2400 with a sampled viewport 800 px tall
    Then solid-buttons holds "Buy" and outline-buttons is "not-seen": a button below the sampled viewport is neither

  @AC1 @contrast
  Scenario: Every button filled means no outline buttons
    Given a contrast.json with an "ok" sample where every button on the sampled states is a primary-styled action
    When offer runs
    Then solid-buttons is "detected" and outline-buttons is "not-seen"

  # ---------------------------------------------------------------- AC2: --kinds and --per-kind

  @AC2
  Scenario: --kinds cards --per-kind 5 offers cards with five options though they cannot be detected
    Given a synthetic graph and the vendored catalogue (12 cards options)
    When offer runs with --kinds cards --per-kind 5
    Then cards has status "ask-the-person" and five options
    And cards is the only kind with options, because --kinds replaces the offered set
    And perKind is 5 in motion-offer.json

  @AC2
  Scenario: --kinds can name a detected, a not-seen and an ask-the-person kind together
    Given a graph where solid-buttons is detected and form-feedback is not seen
    When offer runs with --kinds solid-buttons,form-feedback,toasts-notices
    Then each of the three has ten options, and no other kind has options

  @AC2 @edge
  Scenario: An unknown kind id is a usage error
    When offer runs with --kinds cards,sparkles
    Then it exits 2 and names "sparkles" and the known kind ids
    And nothing is written

  @AC2 @edge
  Scenario Outline: --per-kind must be an integer from 1 to 50
    When offer runs with --per-kind <value>
    Then <result>

    Examples:
      | value | result                                  |
      | 0     | it exits 2 and nothing is written       |
      | 51    | it exits 2 and nothing is written       |
      | -1    | it exits 2 and nothing is written       |
      | 2.5   | it exits 2 and nothing is written       |
      | abc   | it exits 2 and nothing is written       |
      | 1     | each offered kind has one option        |
      | 50    | it is accepted                          |

  @AC2 @edge
  Scenario: A kind with fewer options than asked lists all it has
    When offer runs with --kinds counters (1 option in the catalogue)
    Then counters lists its one option and records available 1
    And with --kinds solid-buttons --per-kind 12, solid-buttons lists its 10 and records available 10

  # ---------------------------------------------------------------- AC3: ranking

  @AC3
  Scenario: The user's own house default is first in its kind
    Given <ARIADNE_HOME>/scenarios/motion/house-defaults.yaml with schema 1 naming a rows-lists option that is last in catalogue order
    When offer runs
    Then that option is first in rows-lists and is preselected
    And no other option in any kind is preselected
    And motion-offer.json says houseDefaults present true and never holds the file's path

  @AC3
  Scenario: Several house defaults keep the file's order ahead of everything else
    Given house-defaults.yaml naming three options of one kind
    When offer runs
    Then those three come first, in the file's order, all preselected, ahead of options picked elsewhere

  @AC3
  Scenario: With no house-defaults file, history then panel then liveliness decide
    Given no house-defaults.yaml
    And a catalogue kind whose options, in catalogue order, are:
      | option | picked: true entries | panel means   | liveliness |
      | a      | 0                    | none          | calm       |
      | b      | 0                    | 6.0           | playful    |
      | c      | 2                    | 5.0           | lively     |
      | d      | 1                    | 9.0           | calm       |
      | e      | 0                    | 6.0           | calm       |
      | f      | 0                    | none          | calm       |
    When offer runs
    Then the order is c, d, e, b, a, f
    And none is preselected, and a pick elsewhere is shown only as a label (site, date, pickedBy role)

  @AC3
  Scenario: Every picked entry counts as a pick elsewhere
    Given an option with three history entries with picked true, one of them on this same target
    When offer runs
    Then its pickedElsewhere count is 3

  @AC3
  Scenario: The ranking is the same every time
    Given the same inputs
    When offer runs twice
    Then the two motion-offer.json files are byte-equal

  @AC3 @house-defaults
  Scenario: An absent house-defaults file reads as none
    Given no file at <ARIADNE_HOME>/scenarios/motion/house-defaults.yaml
    When the house-defaults reader is asked
    Then it returns null, not an error

  @AC3 @house-defaults @edge
  Scenario: A house default the catalogue does not hold is warned and skipped
    Given house-defaults.yaml naming an option id not in the pinned catalogue, and one that does not fit the kind it is listed under
    When offer runs
    Then a warning names each skipped option id and its kind
    And the offer completes, ranking that kind as if those entries were absent

  @AC3 @house-defaults @edge
  Scenario Outline: A malformed house-defaults file is refused
    Given house-defaults.yaml with <problem>
    When offer runs
    Then it exits 1 with a message that names <named>
    And nothing is written

    Examples:
      | problem                        | named                    |
      | schema 2                       | the schema               |
      | an unknown top-level key "x"   | the key x                |
      | defaults that is not a mapping | the defaults field       |
      | a bad YAML tag                 | not valid YAML           |
      | an unclosed list               | not valid YAML           |
      | a duplicate key                | not valid YAML           |
      | a kind whose value is no list  | the kind's list          |
    And the message names house-defaults.yaml and never ARIADNE_HOME, the file's path or the home folder

  @AC3 @house-defaults @edge
  Scenario: An unknown kind id is warned and skipped, like an unknown option id
    Given house-defaults.yaml naming kind "sparkles", which the pinned catalogue does not have, and a known kind
    When offer runs
    Then it exits 0, warns that kind "sparkles" and its options are skipped, and ranks the known kind's default first

  @AC3 @house-defaults @edge
  Scenario: Ids from the file are printed escaped
    Given house-defaults.yaml whose kind and option ids hold control or bidi characters, or are not ids
    When offer runs
    Then each is warned and skipped, quoted as JSON with every non-printable-ASCII character as a \u{...} escape
    And no control or bidi character reaches stdout or stderr

  # ---------------------------------------------------------------- AC4: private entries

  @AC4
  Scenario: Private entries are listed with "spotted here" outside the ten
    Given a tools-judge.json whose motion is checked, with three screens[].options[] entries whose transition is hold-to-confirm
    And a fake private checkout that maps hold-to-confirm to an offered kind (the test uses solid-buttons) and names it "Invented hold"
    When offer runs
    Then solid-buttons lists hold-to-confirm in private[] with source "private" and "spotted here: 3"
    And solid-buttons still has ten public options; the private entry does not count toward them
    And motion-offer.json private status is "merged"

  @AC4
  Scenario: Private entries stay outside a smaller N too
    Given the same inputs
    When offer runs with --per-kind 5
    Then solid-buttons has five public options and hold-to-confirm listed apart

  @AC4 @edge
  Scenario: A private entry is listed only under a kind that is offered
    Given a fake checkout with one entry whose kind is not offered and one entry with no kind
    When offer runs with no flags
    Then neither entry is listed
    And when tools-judge.json spots the entry under the unoffered kind, a stdout note gives the count and that kind
    And with --kinds naming that kind, the entry is listed there and no note is printed

  @AC4 @edge
  Scenario: No usable tools-judge.json means spotted 0 with a note
    Given a fake private checkout and a tools-judge.json that is absent, refused, or whose motion is not checked
    When offer runs
    Then hold-to-confirm is listed with "spotted here: 0" and a note says why

  @AC4 @edge
  Scenario Outline: A private entry's name comes from the checkout, then tools-judge.json, then the id
    Given <source>
    When offer runs
    Then hold-to-confirm is shown as <shown>

    Examples:
      | source                                                       | shown                    |
      | a checkout entry named "Invented hold"                       | "Invented hold"          |
      | no checkout name, a tools-judge option named "Invented hold" | "Invented hold"          |
      | neither                                                      | its id only              |

  @AC4 @edge
  Scenario: Private entries carry ids, kinds, names and counts, never code
    Given a fake checkout
    When offer runs
    Then each private[] entry holds only id, name, source, kind and spotted
    And motion-offer.json holds no CSS, JS or import text from the checkout
    And an unpinned checkout prints a warning, as `ariadne judge` does

  # ---------------------------------------------------------------- AC5: no private checkout

  @AC5
  Scenario: Without the private checkout the offer completes with public options only and says why
    Given no private checkout (findCheckout reports it missing)
    When offer runs
    Then it exits 0 and every offered kind has only public options
    And motion-offer.json private status is "skipped" with a reason
    And it prints "private motion-transitions entries not offered: <reason>"
    And the reason names no home path: not ARIADNE_HOME, not $HOME, and not the checkout's absolute folder

  @AC5 @edge
  Scenario: A checkout that fails to load is a note, not a failure
    Given a checkout whose motion module fails to load
    When offer runs
    Then it exits 0 with public options only and private status "failed" with a reason that names no home path

  # ---------------------------------------------------------------- AC6 and Q7: motion-picks.json

  @AC6 @Q7
  Scenario: A Q7 file of another kind or schema is refused
    Given a motion-picks.json with kind "ariadne-motion-offer", or with schema 2
    When it is read
    Then the reader throws UnsupportedMotionPicksError
    And the message starts with the file name

  @Q7
  Scenario: A valid Q7 file is accepted and round-trips
    Given a motion-picks.json with kind "ariadne-motion-picks", schema 1, one public pick and one private pick per kind, and ratings
    When the writer writes it and the reader reads it back
    Then the reader returns the same picks and ratings
    And the file is mode 0600, written atomically after the writer re-parses its own output

  @Q7
  Scenario Outline: The Q7 and Q8 readers read only a regular file under their size cap
    Given a run folder whose <file> is <what>
    When it is read
    Then it is refused unread, and the message names the file
    Examples:
      | file               | what                                                              |
      | motion-picks.json  | a symbolic link, a dangling link, a FIFO, a folder, or over 1 MiB |
      | motion-offer.json  | a symbolic link, a dangling link, a FIFO, a folder, or over 8 MiB |

  @Q7
  Scenario: An absent Q7 file reads as none
    Given a run folder with no motion-picks.json
    When the reader is asked
    Then it returns null, not an error

  @Q7 @edge
  Scenario Outline: A Q7 file that breaks a rule is refused
    Given a motion-picks.json, schema 1, kind "ariadne-motion-picks", with <problem>
    When it is read
    Then it is refused with an error that starts with the file name and names the field

    Examples:
      | problem                                                          |
      | two picks for one kind                                           |
      | a rating of 0                                                    |
      | a rating of 6                                                    |
      | a rating of 3.5                                                  |
      | a rating of "4" (a string)                                       |
      | pickedBy "Mathew", a name rather than a role                     |
      | pickedBy outside owner, client, user and team                    |
      | a public pick with outsideBudget true and trips []               |
      | a public pick with outsideBudget false and trips ["max-duration"] |
      | a private pick with outsideBudget false                          |
      | a private pick with trips not empty                              |
      | a note with a control, format or line-separator character        |
      | a note holding a secret, a credential or an e-mail address       |
      | a note longer than 300 characters                                |
      | a note that is an empty string (null is allowed)                 |
      | a date that is not YYYY-MM-DD                                    |
      | an unknown kind id                                               |
      | a source other than public or private                            |
      | a private pick whose option is a public catalogue option id      |
      | a rating of a public option that does not fit its kind           |

  @Q7
  Scenario: An out-of-budget pick is marked, not a preference
    Given a public pick whose option's budget trips max-duration
    When it is written
    Then it carries outsideBudget true and trips ["max-duration"]
    And no preferences file is written, because preferences arrive only with motion-human-preference (S6)

  # ---------------------------------------------------------------- AC7: offline

  @AC7
  Scenario: The offer makes no network call
    Given fetch, http and https request and get, net connect, createConnection and Socket.prototype.connect,
      and tls.connect stubbed to fail the test if called
    And findCheckout and loadMotion injected (findCheckout otherwise runs git)
    When offer runs on a run folder and on a set
    Then none of the stubs is called
    And no browser is launched
    And the offer completes

  @AC7 @edge
  Scenario: A catalogue that was never fetched is a refusal that names the fetch command
    Given no pinned catalogue under <ARIADNE_HOME>/deps/motion-catalogue/<commit>/
    When offer runs
    Then it exits 1 and the message names `scripts/env.sh scripts/motion-catalogue.sh`
    And it does not try to fetch it, and nothing is written

  @AC7 @edge
  Scenario: A malformed catalogue or pin is a refusal
    Given a pinned catalogue that the strict reader refuses, or a pin whose commit is not 40 hex characters
      or whose catalogue path is absolute or holds ".."
    When offer runs
    Then it exits 1 with the reader's message and nothing is written

  # ---------------------------------------------------------------- Q8: motion-offer.json

  @Q8
  Scenario: motion-offer.json has its own kind and schema and is written safely
    Given a run folder with graph.json
    When offer runs
    Then motion-offer.json is beside graph.json with kind "ariadne-motion-offer", schema 1 and beta true
    And it holds run, target, the crawler version, catalogue tag, commit and version, perKind,
      measured (whether motion.json is present), houseDefaults present, private status and kinds[]
    And each offered option holds id, name, sees, liveliness, trigger, spec, budget fits and trips, demo,
      preselected and its rank inputs (houseDefault, pickedElsewhere, panelMean)
    And it holds no timestamp
    And the file is mode 0600 and was written atomically, after the writer re-parsed its own output

  @Q8 @edge
  Scenario: The Q8 reader refuses another kind or schema
    Given a motion-offer.json with kind "ariadne-motion-picks", or with schema 2
    When it is read
    Then the reader throws UnsupportedMotionOfferError and the message starts with the file name

  @Q8 @edge
  Scenario Outline: The Q8 reader refuses a file that breaks a rule
    Given a motion-offer.json, schema 1, kind "ariadne-motion-offer", with <problem>
    When it is read
    Then it is refused with an error that starts with the file name

    Examples:
      | problem                                         |
      | a run that is not the expected snapshot id      |
      | an unknown kind id                              |
      | an unknown option id                            |
      | a kind status outside the three                 |
      | an option preselected that is not a house default |
      | a house default that is not preselected         |
      | a house default when there is no house-defaults file |
      | more options than perKind                       |
      | more options than available                     |

  @Q8
  Scenario: An absent motion-offer.json reads as none
    Given a run folder with no motion-offer.json
    When the reader is asked
    Then it returns null, not an error

  @Q8
  Scenario: motion.json is shown when present
    Given a run folder with a valid motion.json beside graph.json
    When offer runs
    Then measured is true; without it measured is false and the offer still completes

  # ---------------------------------------------------------------- sets and the CLI

  @set
  Scenario: A set with several members gets one offer per member
    Given a crawl set with two members that have graph.json and one that does not
    When offer runs on the set folder, and again on the set id
    Then each member with graph.json gets its own motion-offer.json beside its graph.json
    And the member without graph.json is printed as "skipped" with its reason
    And when no member has graph.json it exits 1 and writes nothing

  @set @edge
  Scenario: Every member is checked before any is written; a write that fails exits 1 and names the file
    Given a crawl set whose second member's page text is secret-shaped
    When offer runs on the set
    Then it exits 1 and no member's motion-offer.json is written
    Given a crawl set whose second member's motion-offer.json cannot be written
    When offer runs on the set
    Then it exits 1 with "motion offer failed", naming that file and the members already written

  @cli
  Scenario: The command is labelled beta and has its own usage
    When `ariadne help motion` runs
    Then it prints the `ariadne motion offer` usage labelled beta
    And `ariadne motion` with an unknown subcommand prints that usage on stderr and exits 2
    And each member's printed line names the detected kinds, the ask-the-person kinds, the private status and the path written

  # ---------------------------------------------------------------- boundaries

  @boundary
  Scenario: The offer reads and writes only its own file
    Given a run folder with graph.json, contrast.json, tools-judge.json and motion.json
    When offer runs
    Then only motion-offer.json is created or changed in the run folder
    And no preferences file and no house-defaults.yaml is written
    And graph.json, findings.json, triage.json, gates and the score are unchanged

  @boundary @privacy
  Scenario: Private text never reaches Ariadne's public files
    Given the files this story adds or changes in src/, test/, docs/ and CHANGELOG.md
    When they are searched for private package code, names and ids
    Then the only private id is hold-to-confirm, as the public acceptance criteria name it, and its only name is invented
    And no file names dostal-tools-internal source paths or holds its code

  @boundary
  Scenario: The lab is not changed
    Given test/fixtures/pages/v2-motion.ts
    When this story lands
    Then MOTION_LAB still has 21 pages and its tests and README tables are unchanged
