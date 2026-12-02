Feature: Crawl progress and queue, with start / resume enqueue (G1 item 7, view 7)
  Story: ui-crawl-progress (epic ui-complexity-scoring, step 2b).
  /progress shows the running crawl-set chunk (polled with 1d's useJob / JobProgress), the running
  set's members (chunks completed from SnapshotSummary.chunksCompleted, live counts from the member's
  checkpoint), the queue in FIFO order and recent jobs. A guarded POST /api/queue validates
  {action, setId, sessionLimitSec, maxChunks} and spawns `ariadne queue add ... --json` with an argv
  built server-side from set.json. The read library gains loadQueue() and loadProgress(runDir).

  # ---------- read library (test/read.test.ts) ----------
  Rule: loadQueue is ordered and read-only

  Scenario: two queued jobs and one running job (AC1)
    Given an ARIADNE_HOME with queue files and statuses for jobs Q2 (queued 10:02), Q1 (queued 10:01) and R (running)
    When loadQueue() is called
    Then status ids are [R, Q1, Q2]: running first, then queued by queuedAt, then id
    And jobs[i] is the QueueJob of status[i]
    And every file under ARIADNE_HOME has the same bytes and mtime as before (nothing written)

  Scenario: a stale running status is reported as it is (crash marking stays with the CLI)
    Given a running job whose pid is dead and whose heartbeat is an hour old
    When loadQueue() is called
    Then its status is 'running' and its status file is unchanged

  Scenario: terminal jobs follow, newest finished first
    Given a done job and a failed job with a queue file each
    When loadQueue() is called
    Then they come after the active ones, the most recently finished first

  Rule: loadProgress reads one member's checkpoint by the one coverage rule

  Scenario: a member mid-crawl (AC2)
    Given run directory M with a CheckpointV2 (phase null, mode 'full', 4 states: complete, partial by actionsCapped, partial by depthCapped, unexplored; 7 frontier entries)
    When loadProgress('M') is called
    Then it returns {phase: 'full', done: 3, total: null, frontier: 7, states: 4, coverage: {complete: 1, partial: 2, unexplored: 1}}

  Scenario: phase wins over mode when set
    Given a CheckpointV2 with phase 'flows' and mode 'full'
    Then loadProgress returns phase 'flows'

  Scenario: no checkpoint
    Given run directory M with graph.json and no checkpoint.json
    Then loadProgress('M') is null
    And a v1 checkpoint (no checkpointVersion first) is null, never parsed past its head

  Rule: SEC MOD-4 confinement (READ_INPUT_CASES rows)

  Scenario Outline: hostile runDir values
    When loadProgress(<runDir>) is called
    Then it returns null and nothing outside the runs root is read
    Examples:
      | runDir                                                       |
      | '../x'                                                       |
      | an absolute path to a run directory with a checkpoint        |
      | a run directory that is a symlink resolving outside the root |
      | a run directory whose checkpoint.json is a symlink outside   |

  Scenario: queue entries that leave ARIADNE_HOME are skipped
    Given a queue file that is a symlink to a QueueJob outside ARIADNE_HOME, and a queue directory that is a symlink
    When loadQueue() is called
    Then those jobs are not listed and nothing outside ARIADNE_HOME is read

  # ---------- the enqueue route (ui/e2e/progress.spec.ts) ----------
  Rule: POST /api/queue builds a pinned argv server-side (SEC MOD-2, MOD-7)

  Scenario: Resume an existing full-mode set (AC4)
    Given the synthetic full-mode set P with no active job
    When "Resume this set" is submitted with session limit 900 and "Stop after" 20
    Then the stub CLI is spawned exactly once with
      ['queue','add','--set=<P>','--config=<P.configPath>','--mode=full','--session-limit=900','--repeat=until-empty','--max-chunks=20','--source=ui','--json']
    And the caller is 'ui'
    And the answer is {ok: true, jobId}
    And JobProgress shows the job Queued, then Running, through useJob (GET /api/jobs/<jobId>)

  Scenario: Start a new set from this set's config (AC5)
    When "Start a new set from this set's config" is submitted for set P
    Then the argv is ['queue','add','--config=<P.configPath>','--viewports=<P's viewport names, comma separated>','--mode=full','--session-limit=<n>','--repeat=until-empty','--max-chunks=<n>','--source=ui','--json']
    And configPath and viewports come from set.json, never from the request

  Scenario Outline: refused bodies never spawn (AC5, SEC MOD-7)
    When the body is <body>
    Then the answer is <status> {ok: false, error: {code: <code>}} and the stub log has no new line
    Examples:
      | body                                                   | status | code           |
      | not JSON / [] / null / {}                              | 400    | invalid-config |
      | an extra key: url, config, startUrl or args            | 400    | invalid-config |
      | setId '../x', an absolute path, or an unknown set id   | 400    | invalid-config |
      | action other than resume / new                         | 400    | invalid-config |
      | maxChunks 0, 101, 2.5 or "20"                          | 400    | invalid-config |
      | sessionLimitSec 59 or 14401                            | 400    | invalid-config |
      | resume of a bounded-mode set                           | 400    | invalid-config |

  Scenario: maxChunks defaults to 20
    When the body has no maxChunks
    Then the argv carries --max-chunks=20

  Scenario: one active job per set, ten queued at most (SEC MOD-7)
    Given set P already has a queued job J
    When Resume is posted for P
    Then the answer is 409 {ok: false, error: {code: 'running'}, jobId: J} and nothing is spawned
    Given 10 queued jobs
    When an 11th is posted
    Then the answer is 409 'running' and nothing is spawned
    And the form shows the 'running' title and message next to it

  Scenario: guards (AC7)
    When /api/queue gets a cross-origin POST, a non-JSON content type, or a non-loopback Host
    Then it answers 403 / 415 / 403 and the stub CLI is never spawned

  # ---------- the page ----------
  Rule: /progress renders live state from the job and the checkpoint

  Scenario: one running crawl-set-chunk job (AC3)
    Given a running job of set P, member desktop, cycle 4, with P's desktop checkpoint (phase, frontier, states, coverage)
    When /progress loads on the production standalone build
    Then the running card shows the member, the cycle, the phase, the frontier, the states and the coverage
    And the Members table shows each member's chunksCompleted exactly as listCrawlSets() reports it

  Scenario: cancel a running job (AC6)
    When Cancel is pressed on the running card
    Then the stub log has exactly ['jobs','cancel','--json','--',<id>] and JobProgress shows Cancelled

  Scenario Outline: designed end states, never raw text (AC6)
    Given the stub job plan ends with <code>
    When a job is enqueued and the stub worker finishes it
    Then JobProgress shows ERROR_TEXT[<code>]'s title and message (or "Cancelled") and no RAW-STDERR or /secret/path
    Examples:
      | code           |
      | lock-held      |
      | invalid-config |
      | crashed        |
      | cancelled      |

  Scenario: designed page states are axe-clean in light and dark (AC8)
    Then idle with an empty queue, running, queued backlog (with "Queued jobs wait for the worker"),
         finished, the refused 'running' state and each error code have zero axe violations
    And every action (set select, radios, number fields, Add to queue, Cancel) works by keyboard

  Scenario: encoding (AC9)
    Then coverage and chunk counts are text, numbers and icons; no element uses the score palette

  Scenario: refresh is a GET re-render only (AC11, SEC MOD-3)
    While a job is active the page calls router.refresh() on useJob's beat
    Then no request carries a Next-Action header
    And no file under ui/ (outside node_modules and .next) has a 'use server' directive

  Scenario: crawled text stays text (SEC MOD-1)
    Given a running job whose progress phase and checkpoint phase hold HOSTILE_TEXT
    Then the page shows both payloads literally and runs none

  Scenario: no tracked file is written (AC7)
    After the full e2e run `git status --porcelain` is unchanged

  # ---------- the job page carryover ----------
  Rule: /jobs/[id] supplies Run again / Resume for crawl-set-chunk jobs
  Scenario: a crashed crawl job
    Given a failed crawl-set-chunk job with error code 'crashed' whose QueueJob names set P
    When its job page loads
    Then "Run again" and "Resume" are shown, and Resume posts {action: 'resume', setId: P} to /api/queue
