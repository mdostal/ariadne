Feature: Measure / re-measure from the UI as a registered job (G1 item 5, view 5b)
  Story: ui-measure-action (epic ui-complexity-scoring, step 3a).
  The UI's first measure write path. A guarded POST /api/measure validates a snapshot or set id
  against the read library's listings and spawns `ariadne measure --background --json -- <id>`
  (argv array, no shell). The CLI registers a C9 JobStatus of kind 'measure' (no queue, no lock),
  starts a detached worker (`measure --job=<jobId> -- <id>`) and prints {ok, jobId}. The UI polls the
  job with useJob/JobProgress (no polling of its own) and refreshes on 'done'.

  # ---------- CLI: --background and --job (test/measure-job.test.ts) ----------
  Rule: the CLI registers and runs measure jobs

  Scenario: --background returns one envelope at once and the job reaches done (AC2)
    Given a fixture run directory in TMPDIR and an empty ARIADNE_HOME
    When `ariadne measure <runDir> --json --background` runs
    Then stdout is exactly one C11 envelope {ok: true, jobId}
    And ARIADNE_HOME/jobs/<jobId>.json exists with kind 'measure' and state 'queued' or 'running'
    And the job later reaches 'done' with exitCode 0 and progress {phase: 'measure', done == total}
    And <runDir>/scores.json exists

  Scenario: a crawl set measured in the background counts members x states
    Given a crawl set with two measured members
    When `ariadne measure <setId> --json --background` runs and the job finishes
    Then progress.total is the sum of the members' state counts and done == total
    And scores-set.json is written

  Scenario: measure jobs never take the crawl lock (AC3)
    Given another process holds the crawl lock (ARIADNE_LOCK)
    When a measure job runs
    Then it completes 'done' and the lock file is untouched

  Scenario: cancel between states leaves the previous scores.json in place (AC4)
    Given a run whose scores.json already exists
    When `ariadne jobs cancel <jobId>` writes the sentinel while the worker is measuring
    Then the job ends 'cancelled' with error code 'cancelled'
    And scores.json is byte-identical to the previous one
    And measureRun/measureSet with a shouldStop hook that turns true throw before writing anything

  Scenario Outline: job error codes (AC5)
    Given <input>
    When the measure job runs
    Then JobStatus is 'failed' with error.code '<code>'
    Examples:
      | input                                         | code           |
      | a run id that does not exist                  | not-found      |
      | a run directory whose graph.json is corrupt   | invalid-config |
      | a graph whose states field is not an array    | internal       |

  Scenario: [SEC MOD-7] one active measure job per target, two overall
    Given an active measure job for the same run directory
    When `--background` runs again for it
    Then it prints {ok: false, error: {code: 'running'}} and registers no job
    And given two active measure jobs for other targets, a third `--background` is refused the same way

  Scenario: [SEC MIN-3] the job log is private and bounded
    When a measure job runs
    Then ARIADNE_HOME/jobs/<id>.log exists with mode 0600
    And a job log written past 1 MiB stops at 1 MiB with the last line 'log truncated'

  Scenario: [SEC MOD-2] strict parser
    Then `--job=<id>` and the id after `--` are accepted
    And unknown options, `--background` with `--job` or `--show`, and a malformed job id are usage errors
    And with ARIADNE_CALLER=ui the positional must be a snapshot or set id under the runs root

  # ---------- UI (ui/e2e/measure.spec.ts, stub CLI, production build) ----------
  Rule: the UI starts and follows measure jobs

  Background:
    Given a standalone stale snapshot "measure-e2e-stale" in the e2e runs root (graph rewritten after measure)
    And the stub CLI answers `measure --background --json -- <id>` with {ok: true, jobId} and walks the
    job file queued -> running -> done (running the real `ariadne measure` at the end), or to the outcome
    named in ARIADNE_HOME/stub-measure.json

  Scenario: Re-measure on the States table clears the stale badge (AC1)
    Given the States table of the stale snapshot shows "Re-measure needed: graph changed" and a "Re-measure" button
    When the user presses "Re-measure"
    Then the UI POSTs /api/measure with {id} and receives {ok: true, jobId}
    And JobProgress shows Queued, then Running with a progress bar, then Done
    And the page refreshes and the "Re-measure needed" badge is gone

  Scenario: [SEC MOD-2] the pinned argv
    When the route spawns for an existing snapshot or set
    Then the stub receives exactly ['measure','--background','--json','--','<id>'] with caller 'ui'

  Scenario Outline: guard and id rejections spawn nothing (AC6, SEC MOD-2)
    When POST /api/measure arrives with <request>
    Then the response is <status> and the stub call log is unchanged
    Examples:
      | request                                   | status |
      | Host evil.example                         | 403    |
      | Origin http://evil.example                | 403    |
      | Content-Type text/plain                   | 415    |
      | id "../etc"                               | 404    |
      | id "--json"                               | 404    |
      | id ".hidden"                              | 404    |
      | id that matches no snapshot or set        | 404    |

  Scenario: [SEC MOD-7] a second POST while a job is active returns 'running' with no spawn
    Given a measure job for the snapshot is queued or running
    When POST /api/measure arrives for the same id
    Then it answers 409 {ok: false, error: {code: 'running'}} and the stub log has no new line
    And the page shows the designed 'Already running' state

  Scenario: every job state is axe-clean in light and dark (AC7)
    When the States table shows the measure job queued, running, cancelled and failed (each error code the UI can get)
    Then @axe-core/playwright finds zero violations in light and dark
    And the failed state shows only the designed title and message, never stderr

  Scenario: Re-measure set on the crawl set page
    When the user presses "Re-measure set" on /sets/<setId>
    Then the stub receives the set id and JobProgress appears under the button

  Scenario: the e2e writes no tracked files (AC8)
    Then `git status --porcelain` is unchanged and every job file is under the /pantheon ARIADNE_HOME
