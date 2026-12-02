# Story mobile-projects-harness (epic ui-quality-passes, step 4).
# Written from the story's acceptance criteria before implementation. AC numbers follow their order in
# stories/mobile-projects-harness.yaml. Size ids are C15's (scenarios/ui-quality/sizes.yaml).
# Files: ui/playwright.sandbox.config.ts, ui/e2e/sandbox-state.ts, ui/e2e/mobile/sweep.spec.ts,
# ui/e2e/mobile/known-failures.ts, scripts/ui-quality/thresholds.ts, scenarios/ui-quality/thresholds.yaml.
# Known-failure files: ui/e2e/known-failures/sweep/<view>.<check-id>.json (contract C8).
Feature: A second Playwright config for sandbox instances, its seven projects, the sweep and the C8 rule
  Every spec that reads the view manifest runs through ui/playwright.sandbox.config.ts against a
  running sandbox instance. The sweep runs checks 1, 7 and 8 on every view; each failure at landing
  is recorded in a C8 file naming its fix story, and no view is fixed.

  Background:
    Given a sandbox instance started with `scripts/ui-sandbox.sh start` (look mode, fixture data)
    And ARIADNE_SANDBOX_STATE names its state.json

  # ---------- AC1: no web server; the state file and its liveness ----------
  Scenario: The config takes its base URL from the state file only
    When the sandbox config is loaded
    Then it declares no webServer
    And use.baseURL is the state file's base_url

  Scenario Outline: The config refuses before the first test
    Given <condition>
    When the sandbox config is loaded, or its global setup runs
    Then the run stops before the first test with a message naming <reason>

    Examples:
      | condition                                                    | reason                          |
      | ARIADNE_SANDBOX_STATE is unset                               | the unset variable              |
      | the state file does not exist                                | the missing file                |
      | the state file's pid is not alive                            | the dead pid                    |
      | a GET of base_url returns 500                                | the status                      |
      | nothing listens on base_url                                  | the failed request              |
      | base_url is http://127.0.0.1:3200, or a port of 3301 to 3309  | the port outside 3310 to 3399   |
      | base_url's port differs from the state file's port           | the mismatch                    |

  # ---------- review of sandbox-seed-freeze: the consumer rule ----------
  Scenario Outline: Only an instance served from the committed seed is accepted
    Given a planted instance whose <defect>
    When the sandbox config is loaded
    Then it refuses the instance, naming <defect>, before any test, key or image

    Examples:
      | defect                                                               |
      | seed_id differs from git show HEAD:scenarios/ui-quality/seed.id      |
      | folder holds a TEST-SEED marker (or state.json has test_seed: true)  |
      | folder holds a BUILD-OVERRIDE marker                                 |
      | folder holds a REAL-DATA marker                                      |
      | data is local-real                                                   |
      | state.json has a key C6 does not name, or a schema other than 1      |

  # ---------- AC2: the seven projects ----------
  Scenario: Listing the sandbox config shows exactly seven projects
    When `playwright test --config playwright.sandbox.config.ts --list` runs in ui/
    Then its projects are phone, tablet, tablet-landscape, half-window, reflow, desktop and perf
    And phone is 390x844 at scale 2 with touch, tablet 768x1024 at 2 with touch, tablet-landscape
      1024x768 at 2 with touch, half-window 720x900 at 1 with a mouse, reflow 320x844 at 2 with touch,
      desktop 1440x900 at 1 with a mouse, each read from C15
    And the six size projects match e2e/mobile/, desktop also e2e/a11y-tree/ and e2e/a11y-modes/,
      and perf matches e2e/perf/ only

  # ---------- SEC MIN-4 ----------
  Scenario: The perf project keeps no trace, screenshot or video
    When a test loads the sandbox config and reads the perf project's use options
    Then trace, screenshot and video are all "off"

  # ---------- AC3: the existing suite ----------
  Scenario: The existing suite ignores the manifest-driven folders
    Given the list of tests ui/playwright.config.ts listed before this story
    When it lists its tests after this story
    Then no test under e2e/mobile/, e2e/a11y-tree/, e2e/a11y-modes/ or e2e/perf/ is listed
    And every test listed before is still listed

  # ---------- AC4: pointer ----------
  Scenario Outline: The first test checks the pointer per project
    When the first test runs in the <project> project
    Then matchMedia("(pointer: coarse)").matches is <coarse>

    Examples:
      | project          | coarse |
      | phone            | true   |
      | tablet           | true   |
      | tablet-landscape | true   |
      | reflow           | true   |
      | half-window      | false  |
      | desktop          | false  |

  # ---------- AC5: the sweep ----------
  Scenario Outline: One named test per view, check and size
    Given a C1 entry that lists check <check>
    When the sweep runs
    Then it registers one test "<view> check-<n> @<size>" for each size of <sizes>
    And that test visits every page state of the entry whose seed-index entry is clock: static

    Examples:
      | check | sizes                                              |
      | 1     | C9 check_sizes check-1: phone, tablet, reflow, half-window |
      | 7     | every size the entry lists (C9 is silent)          |
      | 8     | every size the entry lists (C9 is silent)          |

  Scenario: Check 1, no sideways page scroll
    When a page state is loaded at a check-1 size
    Then the scrolling element's scrollWidth minus clientWidth is at most 1
    And after each control with aria-expanded="false" in the main region is opened in turn, it is still at most 1

  Scenario: Check 7, axe in light and in dark
    When a page state is scanned with wcag2a, wcag2aa, wcag21a, wcag21aa and wcag22aa
    Then axe reports zero violations with the light colour scheme emulated
    And zero violations with the dark colour scheme emulated
    And the C8 rule is applied per scheme

  Scenario: Check 8, no console error and no failed request
    When a page state is loaded
    Then no console message of type error and no page error is reported
    And no request fails and no subresource answers 400 or more (the document's own status is the page state's)

  Scenario: A view runs only the checks its entry lists
    Given guide-card lists checks 1, 2, 3 and 7
    Then the sweep registers no check-8 test for guide-card

  Scenario: A view without a URL is a listed skip
    Given the state file's viewer_url (or guide_host_url) is null
    Then the viewer (or guide) tests are skipped, naming the null field, and never count as holding

  # ---------- AC6: the C8 rule ----------
  Scenario Outline: The C8 rule in both directions
    Given <file> for a view, check and size
    When the check <outcome> there
    Then the run <verdict>

    Examples:
      | file                         | outcome | verdict                                  |
      | a C8 file listing the size   | fails   | holds                                    |
      | a C8 file listing the size   | holds   | fails, naming the file to delete         |
      | no C8 file                   | fails   | fails                                    |
      | no C8 file                   | holds   | holds                                    |
      | a check-7 file, scheme dark  | fails in light | fails (the file covers dark only) |
      | a check-7 file, scheme dark  | fails in dark  | holds                             |

  Scenario: One file per view and check
    Then a file whose name is not <view>.<check>.json, or whose family is not its folder, is rejected
    And a file with an unknown key or schema is rejected

  # ---------- AC7: null thresholds ----------
  Scenario: A null threshold is a listed skip
    Given lazy_distance_px is null in thresholds.yaml
    When a test that needs it runs
    Then it is reported as skipped with an annotation naming lazy_distance_px
    And the run's summary lists it under the null threshold
    And a C8 file for that check is neither satisfied nor refuted (the check never runs)

  # ---------- AC8: thresholds.yaml ----------
  Scenario: The first C9
    When scenarios/ui-quality/thresholds.yaml is read
    Then it holds schema 1, source design-discussion-3.5 and the C9 keys and values of the story
    And lazy_distance_px is null
    And a reader rejects an unknown key and a schema other than 1

  # ---------- AC9: duration and budget ----------
  Scenario: The sweep's wall time is recorded beside the load
    When the sweep runs against one instance with more than one worker
    Then its wall time and the 1-minute load average at start and end are recorded
    And a budget is written beside them in the sandbox config's header comment

  # ---------- AC10: axe tag ----------
  Scenario: The WCAG 2.2 AA tag
    When the sweep calls the axe helper
    Then the scan includes wcag22aa
    And the existing suite's default list gains wcag22aa only if its run still holds, the outcome recorded

  # ---------- AC11: landing ----------
  Scenario: Every failure at landing has one C8 file
    When the sweep runs at landing
    Then each failing view and check has exactly one file ui/e2e/known-failures/sweep/<view>.<check-id>.json
    And its fix_story is a Step 6 story id or intake
    And the sandbox run holds with those files in place

  # ---------- AC12: the whole change ----------
  Scenario: Every suite exits 0
    When npm test (three shards), npm run typecheck, npm --prefix ui run test:e2e and the sandbox run finish
    Then each exits 0, git status shows only this story's files, and every cache and artifact is under /pantheon
