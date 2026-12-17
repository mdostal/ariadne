Feature: Jobs registry and run queue with a single lock owner and round-robin member chunks (C9)
  `ariadne queue add` writes an immutable QueueJob (ARIADNE_HOME/queue/<id>.json) and a mutable
  JobStatus (ARIADNE_HOME/jobs/<id>.json, state 'queued', cycle 0). ONE hand-started worker,
  `ariadne queue run [--watch]` (guarded by queue/worker.lock), runs crawl-set-chunk cycles in-process:
  per cycle it acquires the crawl lock ONCE (LockHandle, src/lock.ts) and passes it to
  runCrawlSet({ lockHeld }), which never acquires again (R22). A cycle advances one member by one
  --session-limit session, rotating through the set's viewports and skipping finished members. A
  repeating job is re-queued as cycle + 1 with a new queuedAt (FIFO tail, round-robin). Completed
  chunks are read only from CheckpointV2.chunk.completed. Only crawls take the lock (D4 amended).
  Carryovers: each job's caps (mode, --total-states, --chunk-states, --session-limit) are stored in
  QueueJob.args and passed on every chunk; the app version is detected per chunk, compared with the
  member's previous chunk and shown in the job status (warn or refuse per queue.appVersionChange,
  t-031); checkpoint.json keeps checkpointVersion as its first key.

  Background:
    Given the local fixture app (no network)
    And a temp ARIADNE_HOME, a temp ARIADNE_LOCK and a temp runs root under TMPDIR (/pantheon)

  # ---------- enqueue (AC1) ----------

  Scenario: queue add writes a QueueJob, a queued JobStatus and a pending crawl set
    When `ariadne queue add --config <fixture.json> --viewports desktop,tablet,mobile --mode full --session-limit 5 --repeat until-empty --json` runs
    Then it prints {ok: true, jobId} and exits 0
    And ARIADNE_HOME/queue/<jobId>.json is a QueueJob: jobVersion 1, kind 'crawl-set-chunk', createdBy 'cli', target 'fixture', repeat {until: 'frontier-empty', maxChunks: null}
    And its args are the validated crawl argv (absolute --config, --viewports, --mode full, --session-limit 5)
    And its setId names a newly initialised set.json with status 'pending' and every member 'pending'
    And ARIADNE_HOME/jobs/<jobId>.json is state 'queued', cycle 0
    And the queue file, the status file and the set.json are 0600, their directories 0700

  Scenario Outline: queue add refuses bad input with exit 2 and 'invalid-config', writing nothing
    When `ariadne queue add <args> --json` runs
    Then it exits 2 with {ok: false, error: {code: 'invalid-config'}}
    And no queue file, status file or set.json exists
    Examples:
      | args                                                              |
      | --config <fixture.json> --source=ui --mode full --session-limit 5 |
      | --config <fixture.json> --bogus 1                                 |
      | --config <fixture.json> --mode full                               |
      | --config <fixture.json> --resume-set <id>                         |
      | --config <fixture.json> --viewports auto --mode full --session-limit 5 |

  # ---------- immutability and rotation (AC2, AC3) ----------

  Scenario: three cycles of one repeating job rotate desktop, tablet, mobile; the QueueJob never changes
    Given a queued job for a desktop,tablet,mobile full-mode set with a small --chunk-states and --session-limit 5
    When the worker runs 3 cycles
    Then JobStatus.member was desktop, tablet, mobile in that order, all under the same job id
    And each member's checkpoint chunk.completed is 1
    And the QueueJob file's sha256 is unchanged
    And JobStatus.cycle rose by 1 per re-queue and queuedAt moved forward each time
    And every chunk received the stored caps (mode full, session limit, chunk states, total states)
    And each checkpoint.json starts with {"checkpointVersion":

  Scenario: rotation skips finished members and wraps
    Given a set whose tablet member is 'complete'
    Then nextMember after desktop is mobile, after mobile is desktop, and the first cycle takes the first unfinished viewport

  # ---------- round-robin (AC4) ----------

  Scenario: two queued jobs alternate A, B, A, B until each is done
    Given job A queued before job B, each with repeat until-empty and maxChunks 2
    When the worker runs with --watch until the queue is empty
    Then the cycles ran A, B, A, B (ordered by queuedAt, ties by id)
    And both jobs end 'done'

  # ---------- one lock owner (AC5, AC6) ----------

  Scenario: the worker acquires the crawl lock exactly once per cycle and passes it to runCrawlSet
    When the worker runs cycles with a counting acquire function
    Then acquire was called once per cycle, runCrawlSet received lockHeld, no LockError occurred
    And the crawl lock file is absent after each cycle

  Scenario: a second worker is refused
    Given `ariadne queue run --watch` is running
    When a second `ariadne queue run --json` starts
    Then it exits non-zero with {ok: false, error: {code: 'lock-held'}}
    And SIGTERM stops the first worker with exit 0

  Scenario: a manual crawl is refused during a cycle while measure runs
    Given a worker cycle holds the crawl lock
    When `ariadne crawl` starts
    Then it exits non-zero naming 'lock-held', writes no set and the running member is not touched
    And `ariadne measure <earlier run-dir>` completes with exit 0

  # ---------- cancel (AC7) ----------

  Scenario: cancelling a running job stops its crawler within one heartbeat
    Given a running cycle with a long session limit
    When `ariadne jobs cancel <id>` writes jobs/<id>.cancel
    Then the worker calls requestStop on the current crawler within one heartbeat interval
    And the member stays resumable (status 'interrupted', checkpoint present) with chunk.completed unchanged
    And JobStatus.state is 'cancelled' with error.code 'cancelled', and the job is not re-queued

  Scenario: cancelling a queued job never runs it
    Given a queued job
    When `ariadne jobs cancel <id>` runs and then the worker runs
    Then the job is 'cancelled' and no crawl ran

  # ---------- crash detection (AC8, SEC MIN-2) ----------

  Scenario: a running status with a dead pid and an old heartbeat is crashed
    Given a 'running' JobStatus with a dead pid and heartbeatAt 121 s old
    When `ariadne jobs list` or a worker start reads it
    Then it is rewritten 'failed' with error.code 'crashed'

  Scenario: a running status whose heartbeat is older than 10 minutes is crashed even with a live pid
    Given a 'running' JobStatus with this process's pid and heartbeatAt 601 s old
    When `ariadne jobs list` or a worker start reads it
    Then it is rewritten 'failed' with error.code 'crashed'

  Scenario: stale crawl-lock takeover is atomic
    Given 50 stale lock files (dead pid)
    When two processes race to acquire each one
    Then exactly one acquires each time

  # ---------- done rules (AC9) ----------

  Scenario: a job is done when every member is finished or maxChunks cycles ran
    Given a repeating job with maxChunks 2
    When 2 cycles finish
    Then the job is 'done' and not re-queued
    And JobStatus.checkpointSec equals that cycle's member stats.checkpointSec delta
    And a job whose members are all 'complete' becomes 'done' after its cycle, and a 'once' job after one cycle

  # ---------- crawl safety and host rule (AC10) ----------

  Scenario: queued chunks keep every D3/D4 guard and write only under ARIADNE_HOME and the runs root
    When queued fixture chunks run
    Then risky controls appear only as activated:false edges, the request log shows only GETs
    And every queue, jobs and lock file is under ARIADNE_HOME (0600) and every run file under the runs root
    And test/host-rule.test.ts still finds the sandbox HOME empty

  # ---------- SEC MOD-5: queue files are untrusted ----------

  Scenario Outline: a tampered or unsafe queue file fails 'invalid-config' before any browser launches
    Given a queued job whose queue file <tamper>
    When the worker picks it
    Then the job is 'failed' with error.code 'invalid-config' and no crawl or probe ran
    Examples:
      | tamper                                         |
      | has args with an unknown option                |
      | has args naming a different --config path      |
      | fails the QueueJob schema                      |
      | is group- or world-writable                    |
      | is not owned by the current uid                |

  # ---------- SEC MOD-7: resource ceilings ----------

  Scenario: the disk floor stops a job before a cycle
    Given free space on the runs root below queue.minFreeBytes
    When the worker picks the job
    Then no crawl runs, the job is 'failed' with code 'internal' and message 'disk floor', and it is not re-queued

  Scenario: the disk floor stops a running cycle resumably
    Given free space drops below queue.minFreeBytes during a cycle (checked every 50 new states)
    Then the worker calls requestStop, the member stays resumable, and the job is 'failed' / 'internal' / 'disk floor'

  Scenario: queue.minFreeBytes is validated
    Then the default is 10737418240, and 0, null, -1 and 1.5 fail validation
    And queue settings never change configHash

  # ---------- t-031: app version per chunk ----------

  Scenario: an app version change between two chunks of one member is warned about, or refused
    Given a member whose previous chunk saw app version "v1"
    When the next chunk detects "v2"
    Then with queue.appVersionChange 'warn' the chunk runs, the job log warns and JobStatus.appVersion shows the change
    And with 'refuse' the chunk does not run and the job is 'failed' with error.code 'stale-graph'

  # ---------- review round 1 ----------

  Scenario: a member that cannot start fails the job instead of looping
    Given robots.txt disallows the start URL
    When the worker runs the job
    Then after one cycle the job is 'failed' with error.code 'invalid-config' and the stop reason, and it is not re-queued

  Scenario: cycles without progress back off and then fail
    Given cycles that add no state and complete no chunk
    Then the job is re-queued with backoff {stalls, notBefore} and not picked before notBefore (base, then 2 x base)
    And the third stall in a row fails it 'internal' ("no progress in 3 consecutive cycles")

  Scenario: stale-lock takeover never moves a live lock
    Given a stale lock and a <lock>.takeover held by a live process
    Then acquireLock refuses ("takeover in progress") and the lock file is untouched
    And a lock whose pid was reused (another boot id or process start time) is stale
    And release removes the lock only while it holds the acquisition's token, whatever the inode

  Scenario: progress, waits and logs
    Then progress and the disk floor read the checkpoint's totals.states, never log text
    And a wait for a held crawl lock is logged once, and the job log rotates at 1 MiB to <id>.log.1
    And the app-version probe waits for the host load (maxLoadAvg) first

  # ---------- review round 2 ----------

  Scenario: a busy host never fails a job
    Given the load reader stays above maxLoadAvg
    Then the worker waits before taking the crawl lock, runs no session and the job stays queued
    And a session the crawler spent load-paused backs off (capped at 10 minutes) without counting as a stall

  Scenario: one state that cannot finish within the session limit fails clearly
    Given sessions that end before their first state is explored, with the host load fine
    Then the third such cycle fails the job 'internal' saying to raise --session-limit

  Scenario: robots Crawl-delay over the cap, tail fallback, safe log rotation, unreadable takeover
    Then a Crawl-delay over the cap fails the job 'invalid-config' after one cycle
    And the state count is read from the whole checkpoint when the tail does not hold it
    And a log that cannot rotate stops with 'log truncated' and never throws; queue rm removes <id>.log.1
    And an unreadable <lock>.takeover is a LockError
