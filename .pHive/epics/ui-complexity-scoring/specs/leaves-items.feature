# Story leaves-items (epic ui-complexity-scoring, step 3a).
# Written from the story's acceptance criteria before implementation. AC numbers follow their order
# in stories/leaves-items.yaml. Tests: test/leaves-items.test.ts (new). test/measure.test.ts pins the
# registry, so its registry assertions move to registryVersion 2 with items.controls unchanged.
Feature: Items leaves
  Measure fills the Items family: twelve more state leaves next to items.controls, raw values per
  state at fold and page scope (page only where the leaf has no geometry), no scoring.

  Background:
    Given in-scope sets: page = controls with visibility !== 'hidden'; fold = page set filtered by inFold()
    And role classes: links = {link}; inputs = {textbox, searchbox, combobox, listbox, checkbox, radio,
      switch, slider, spinbutton, option}; actions = every other role
    And the fixture crawl (desktop 1280x800) starts at the v2 hub and excludes /pricing, /about,
      /private/, /v2/robots-links, /v2/search, /v2/legacy, /v2/admin, /v2/help, /v2/audience and
      /v2/campaigns/<n>, into a fresh outDir under TMPDIR, then measureRun writes scores.json

  # ---------- AC1: the hand-written table, fold and page ----------
  Scenario Outline: every Items leaf equals the hand count on a fixture page
    Given the state <state> of the fixture crawl
    When scores.json is read
    Then for every Items leaf and every scope it is registered for, the value equals the table row <state>
    And every value has status 'ok', coverage null and error null

    Examples:
      | state                                   |
      | home: '/' with the menu closed, no dialog |
      | required-field form: /v2/settings       |
      | wizard step 1                            |
      | wizard step 2                            |
      | wizard step 3                            |
      | hub: /v2                                 |
      | dead end: /v2/dead-end                   |
      | tall page: /tall                         |
      | Create dialog: /v2/campaigns with "Create campaign" open |
      | landmarks/lists page: /v2/campaigns, no dialog |

  Scenario: text leaves are the stored text facts
    Then items.textLength.page = State.textLength (dead end: 29, "Dead end\n\nNothing to do here.")
    And items.textDensity.page = State.textLength / (State.pageHeight * 1280 / 10000) (dead end: 29 / 102.4)

  # ---------- AC2: the fold rule ----------
  Scenario: items.controls@fold on the fold edge
    Given a synthetic state in an 800x600 viewport with controls at box.y 599, box.y 600, and one hidden at box.y 0
    When items.controls is computed
    Then fold is 1 and page is 2
  Scenario: the legacy 'folded' flag is never read
    Given a control with visibility 'folded' at box.y 10
    Then it counts in fold
    And a 'visible' control with box.x = viewport.width does not
  Scenario: every fold-scope Items leaf uses the same rule
    Given a state with one of every role class below the fold and one above
    Then every fold-scope leaf counts only the one above

  # ---------- AC3: role classes ----------
  Scenario: actions + inputs + links = controls in each scope
    Given a synthetic state with one control of every role in the classes, plus menuitem, tab, generic and button
    Then items.links counts only 'link', items.inputs counts the ten input roles, items.actions the rest
    And actions + inputs + links = items.controls at fold and at page
  Scenario: requiredInputs, navigation and riskyActions
    Then items.requiredInputs counts in-scope inputs with required === true (not false, not null, not a required link)
    And items.navigation counts in-scope controls with navLandmark !== null, of any role
    And items.riskyActions counts in-scope controls with risk !== null, of any role
    And a hidden control counts in none of them

  # ---------- AC4: page-only leaves and missing facts ----------
  Scenario: page-only leaves have no fold key
    When scores.json is written
    Then items.hiddenControls, items.headings, items.textLength and items.textDensity have a page LeafValue and no fold key
    And the fold+page leaves have both keys
  Scenario: a pre-1b state (State.landmarks null) fails the dependent leaves
    Given a state whose landmarks, required and navLandmark facts are null
    When measure runs
    Then items.requiredInputs and items.navigation are status 'failed' with error 'missing structure facts: re-crawl' at fold and page
    And every other Items leaf still has a value

  # ---------- AC5: choice cost ----------
  Scenario Outline: items.choiceCostSec is the Hick-Hyman expert term
    Given a state with <n> enabled in-scope controls (plus disabled ones that do not count)
    Then the value is CHOICE_A + CHOICE_B * log2(n + 1) for n >= 1, and 0 for n = 0, using the exported constants
    Examples:
      | n  |
      | 0  |
      | 1  |
      | 7  |
      | 16 |

  # ---------- AC6: failure isolation ----------
  Scenario: a throwing leaf does not stop the run
    Given STATE_LEAVES plus a leaf that throws "boom"
    When `ariadne measure <run-dir>` runs with it (measureRun) on the fixture run
    Then that leaf is status 'failed' with error "boom" on every state and scope
    And every Items leaf has its values, and measure returns normally (the CLI exits 0)

  # ---------- AC7: leaves-added ----------
  Scenario: an older scores.json reads as leaves-added with the new leaves absent
    Given a scores.json measured before this story (registryVersion 1, only items.controls)
    When loadScores reads it
    Then stale is 'leaves-added'
    And the state subjects list only items.controls in the items family, no new leaf is 'failed',
      and the items family reason is not 'failed-leaf'

  # ---------- AC8: crawl safety of the test crawl ----------
  Scenario: the test crawl never pressed a risky control
    Then the wizard's Publish edge exists with activated false, to null and risk 'destructive'
    And the fixture request log has no method other than GET, HEAD or OPTIONS
    And at least one mutating request was aborted (stats.blockedRequests >= 1)

  # ---------- AC9: suite, typecheck, host rule ----------
  Scenario: the suite passes under scripts/env.sh
    Then `npm test`, `npm run typecheck` and `node --import tsx --test test/leaves-items.test.ts` exit 0
    And every directory the test made is under TMPDIR, which is under /pantheon

  # ---------- carry-over: build-path guard ----------
  Scenario: no module reachable from src/read resolves a path at build time
    Given every module reachable from src/read/index.ts
    When its code is scanned with comments removed by the TypeScript scanner (strings kept)
    Then none matches /import\.meta\b|__dirname/
    And the stripper keeps 'http://x' inside a string and drops a real // comment
