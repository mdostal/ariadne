# Story a11y-tree-snapshots (epic ui-quality-passes, step 4; planner decision 17).
# Written from the story's acceptance criteria. AC numbers follow their order in
# stories/a11y-tree-snapshots.yaml. Size ids are C15's; view ids are C1's.
# Files: ui/e2e/a11y-tree/tree.spec.ts, ui/e2e/a11y-tree/snapshots/<view>.aria.yml (15),
# ui/e2e/known-failures/a11y-tree/<view>.tree.landmarks.json (contract C8, family a11y-tree).
# Every title and every report line of this review says "a tree review, not a screen-reader pass".
Feature: Aria-snapshot assertions for the 15 route views (a tree review, not a screen-reader pass)
  There is no screen reader on this headless host. The accessibility tree Chromium exposes is read
  through Playwright aria snapshots and matched against what each route view must hold. Nothing in the
  UI is repaired; each view that lacks a required part has a C8 file naming its fix story.

  Background:
    Given a look sandbox instance started from the frozen seed (fixture data, deny-all stub)
    And ARIADNE_SANDBOX_STATE names its state.json
    And the spec runs in the sandbox config's desktop project (1440x900, mouse)

  # ---------- AC1: one assertion per route view, in its loaded page state ----------
  Scenario: The spec walks the 15 route views of C1
    Given the manifest's route entries home, set, features, flows-table, flow-detail, suggestions,
      viewport-compare, states-table, state-detail, app-overview, app-graph, progress, job, priorities, not-found
    When ui/e2e/a11y-tree/tree.spec.ts loads
    Then it registers exactly one test per view, titled "<view> tree.landmarks at desktop (<view>.loaded)"
    And each test makes exactly one aria-snapshot assertion, toMatchAriaSnapshot on the body
    And loading fails when the manifest's route views differ from these 15, or an entry does not list the tree test

  Scenario: Each view is opened in its loaded page state
    Given the view's C1 page state named loaded and its C16 entry
    When the test opens the view
    Then it opens the path resolved from that entry's params
    And loading fails when the entry has no loaded state or its clock is restamped

  Scenario: One snapshot file per route view
    When ui/e2e/a11y-tree/snapshots/ is listed
    Then it holds exactly the 15 files <view>.aria.yml, one per route view
    And a missing file or a file for another name fails the run at load, under any filter

  # ---------- AC2: what a snapshot file requires ----------
  Scenario Outline: A snapshot file states the required tree
    Given the snapshot file of <view>
    When it is read
    Then its first line names <view>.loaded and says "a tree review, not a screen-reader pass"
    And it requires the skip link, the banner with the brand link and the navigation named "Primary"
    And it requires main with <breadcrumb>, exactly one level-1 heading, <tables> and the view's controls by role and accessible name
    And no table is listed without its caption as its first child

    Examples:
      | view             | breadcrumb                         | tables                         |
      | home             | no Breadcrumb navigation           | 22 tables, each with a caption |
      | set              | the navigation named "Breadcrumb"  | 1 table with its caption       |
      | features         | the navigation named "Breadcrumb"  | 1 table with its caption       |
      | flows-table      | the navigation named "Breadcrumb"  | 1 table with its caption       |
      | flow-detail      | the navigation named "Breadcrumb"  | 1 table with its caption       |
      | suggestions      | the navigation named "Breadcrumb"  | no table                       |
      | viewport-compare | the navigation named "Breadcrumb"  | 1 table with its caption       |
      | states-table     | the navigation named "Breadcrumb"  | 1 table with its caption       |
      | state-detail     | the navigation named "Breadcrumb"  | 5 tables, each with a caption  |
      | app-overview     | the navigation named "Breadcrumb"  | 1 table with its caption       |
      | app-graph        | the navigation named "Breadcrumb"  | no table                       |
      | progress         | no Breadcrumb navigation           | 3 tables, each with a caption  |
      | job              | the navigation named "Breadcrumb"  | 1 table with its caption       |
      | priorities       | the navigation named "Breadcrumb"  | 1 table with its caption       |
      | not-found        | no Breadcrumb navigation           | no table                       |

  Scenario: The parts a partial match cannot make exact are counted on the page
    Given the snapshot is a partial match (the page may hold more nodes)
    When the view's test runs
    Then the page holds exactly one level-1 heading
    And the page holds no table beyond those the file lists
    And the page holds the navigation named "Breadcrumb" exactly when the file lists it
    And any of these failing fails the view's tree.landmarks test

  Scenario: Controls are required by role and accessible name
    Given a view's controls: every button, link and form field outside the data-table bodies, and every button and form field inside them
    When the snapshot file is read
    Then each is listed by its role and its accessible name, or a pattern where the name varies by design
    And a decorative glyph in a name is not accepted as part of it

  Scenario: A failed match names what is missing
    Given a view whose tree lacks a listed control
    When its test fails
    Then the failure names each listed node the page does not hold anywhere, by role and name

  # ---------- AC3: the wording ----------
  Scenario: The words appear only with the "not"
    When the spec, the snapshot files and the a11y-tree C8 files are searched
    Then the spec's describe title is "Accessibility tree: a tree review, not a screen-reader pass"
    And each line the reporter prints about a tree result carries "a tree review, not a screen-reader pass"
    And the phrase appears only in the words "a tree review, not a screen-reader pass", never bare
    And a planted bare mention is found by the same search

  # ---------- AC4: stable across two instances of one seed ----------
  Scenario: Two instances of the same seed give the same results
    Given two look instances started from the same frozen seed on two different ports
    When the spec runs against each
    Then every test has the same result on both
    And no snapshot file differs after either run

  Scenario: A snapshot holds no port, pid or clock value
    When a snapshot file is read
    Then it holds no literal loopback port (the banner's loopback tag is left out)
    And it holds no pid and no clock value (a layout time, an elapsed time)
    And the running-job counts in the banner are matched by pattern

  # ---------- AC5: the C8 files of family a11y-tree ----------
  Scenario: Each tree failure at landing has one C8 file
    Given a view whose tree.landmarks test fails at landing
    Then ui/e2e/known-failures/a11y-tree/<view>.tree.landmarks.json exists
    And it has family a11y-tree, check tree.landmarks, sizes [desktop], scheme null
    And its fix_story is a Step 6 story id or intake, and its note says "a tree review, not a screen-reader pass"

  Scenario: A failing view with its file holds the run
    Given features.tree.landmarks.json is in place and the features tree fails
    When the spec runs
    Then the features test passes as an expected failure and the reporter lists the file

  Scenario: A holding view with its file present fails the run
    Given a C8 file for a view whose tree holds
    When the spec runs
    Then that view's test fails and names the file to delete

  Scenario: A failing view with no file fails the run
    Given no C8 file for a view whose tree fails
    When the spec runs
    Then that view's test fails and names the missing file

  Scenario: A stale or malformed tree file fails at load
    Given an a11y-tree file for another size, another check id, a non-null scheme, a story outside Step 6, or a non-route view
    When the spec loads, under any --grep or --project filter
    Then loading fails and names the file and the rule

  # ---------- AC6: the commands and the tree ----------
  Scenario: The story's commands hold and only the two folders change
    When `scripts/env.sh npm test` (three shards), `npm run typecheck` and the sandbox config's desktop project finish
    Then each exits 0
    And git status --porcelain shows only files under ui/e2e/a11y-tree/ and ui/e2e/known-failures/a11y-tree/ (plus this plan's .pHive records)
    And no file under ui/app or ui/lib changed
