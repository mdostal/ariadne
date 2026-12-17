# Story: e2e-per-lane-ports (epic ui-quality-passes, step 1)
# One slot number (ARIADNE_E2E_SLOT: 1, 2 or 3; 1 when unset) sets the browser suite's three ports and
# its root. Each slot has a lock, and a run fails early when one of its ports is taken.
#
# Test homes:
#   test/ui-e2e-slots.test.ts   the slot arithmetic and the refused values (loads ui/e2e/env.ts in a child process)
#   story test step (scripted, recorded in the story report): own root only, a taken port, the slot
#   lock (held, waited for, taken over from a dead holder), two full runs side by side

Feature: The slot sets the ports and the root

  Scenario: with no slot variable the suite is in slot 1, as before this story
    Given ARIADNE_E2E_SLOT is not in the environment
    When ui/e2e/env.ts is loaded
    Then E2E_PORT, FRAMER_PORT and NO_REPO_CURVES_PORT are 3301, 3302 and 3303
    And BASE_URL is "http://127.0.0.1:3301"
    And E2E_ROOT is "$TMPDIR/ariadne-ui-e2e"

  Scenario Outline: slot k takes three ports and its own root
    Given ARIADNE_E2E_SLOT is "<slot>"
    When ui/e2e/env.ts is loaded
    Then E2E_PORT, FRAMER_PORT and NO_REPO_CURVES_PORT are <ui>, <framer> and <curves>
    And BASE_URL is "http://127.0.0.1:<ui>"
    And E2E_ROOT is "$TMPDIR/<root>"
    And E2E_HOME, E2E_RUNS, RUNS_SUMMARY, STUB_LOG and SERVER_LOG are under E2E_ROOT
    And the slot's lock is "/pantheon/scratch/ariadne/ui-quality/slots/slot-<slot>.lock"
    Examples:
      | slot | ui   | framer | curves | root             |
      | 1    | 3301 | 3302   | 3303   | ariadne-ui-e2e   |
      | 2    | 3304 | 3305   | 3306   | ariadne-ui-e2e-2 |
      | 3    | 3307 | 3308   | 3309   | ariadne-ui-e2e-3 |

  Scenario: no two slots share a port, a root or a lock, and no port reaches 3310
    When ui/e2e/env.ts is loaded once for each of the slots 1, 2 and 3
    Then the nine ports are 3301 to 3309, each used once
    And the three roots differ
    And the three lock files differ

  Scenario Outline: a value that is not 1, 2 or 3 is refused
    Given ARIADNE_E2E_SLOT is "<value>"
    When ui/e2e/env.ts is loaded
    Then the load fails
    And the message names ARIADNE_E2E_SLOT
    Examples:
      | value |
      |       |
      | 0     |
      | 4     |
      | 10    |
      | -1    |
      | 01    |
      | 2.0   |
      | 1e0   |
      | two   |
      |  2    |

Feature: A run touches only its own slot's root

  Scenario: the config resets only the root of its slot
    Given slot 1's root holds files
    And ARIADNE_E2E_SLOT is "2"
    When ui/playwright.config.ts is loaded in the runner
    Then slot 2's root is deleted and created again with home/jobs, runs, stub.log and server.log
    And every file in slot 1's root has the same bytes as before

  Scenario: a worker does not reset the root
    Given TEST_WORKER_INDEX is set
    When ui/playwright.config.ts is loaded
    Then no root is deleted, no lock is taken and no port is checked

  Scenario: global setup wipes only the runs folder of its slot
    Given ARIADNE_E2E_SLOT is "2"
    When ui/e2e/global-setup.ts runs
    Then it deletes and regenerates "$TMPDIR/ariadne-ui-e2e-2/runs" only

Feature: A taken port fails the run before the first test

  Scenario Outline: a listener on one of the slot's ports
    Given ARIADNE_E2E_SLOT is "3"
    And a process is listening on 127.0.0.1:<port>
    When a run starts in slot 3
    Then it exits with a failure before the web server starts and before any test runs
    And the message names port <port>
    And slot 3's root is left as it was
    And the slot's lock is released
    Examples:
      | port |
      | 3307 |
      | 3308 |
      | 3309 |

Feature: Each slot has a lock

  Scenario: a run holds its slot's lock until it ends
    Given ARIADNE_E2E_SLOT is "3"
    When a run starts in slot 3
    Then "/pantheon/scratch/ariadne/ui-quality/slots/slot-3.lock" exists and records the runner's pid
    And when the run ends the lock file is gone

  Scenario: a second run in the same slot waits
    Given a run holds slot 3's lock
    When a second run starts in slot 3
    Then it says which pid holds the slot and waits, without deleting the root or checking ports
    And when the first run ends the second takes the lock and goes on

  Scenario: a run in another slot does not wait
    Given a run holds slot 3's lock
    When a run starts in slot 2
    Then it does not wait

  Scenario: a lock whose holder is dead does not block
    Given slot 3's lock file names a pid that is not running
    When a run starts in slot 3
    Then it takes the lock over and goes on

  Scenario: the wrapper's machine-wide lock does not get in the way
    Given the caller holds /pantheon/scratch/ariadne/execute/ui-ports.lock
    When a run starts in any slot
    Then it takes its slot's lock and runs as usual

Feature: Two slots side by side

  Scenario: two full runs in two worktrees at the same time
    Given two worktrees of the branch
    When "scripts/env.sh npm --prefix ui run test:e2e" runs in one with one slot and in the other with another slot, at the same time
    Then both exit 0
    And ui/e2e/scores-curves.spec.ts held in both (its second server on NO_REPO_CURVES_PORT)
    And ui/e2e/headers.spec.ts held in both (its framing origin on FRAMER_PORT)

  Scenario: the finished story leaves the default run as it was
    When "scripts/env.sh npm --prefix ui run test:e2e" runs with no slot variable
    Then it exits 0 on ports 3301 to 3303 with the root "$TMPDIR/ariadne-ui-e2e"
    And the pretest and posttest host-rule checks hold
