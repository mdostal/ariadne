Feature: flayr signed-out full-mode chunks run unattended from the queue
  An operational story: ONE repeating crawl-set-chunk job for flayr.social signed-out, in full mode, at
  the 3-viewport set (desktop 1440x900, tablet 768x1024 touch, mobile 390x844 touch), run by one
  hand-started worker on dragon until every member has CheckpointV2.chunk.completed >= 5 or an empty
  frontier (Decision 8). The only tracked files that change are docs/runs/ (and, only if the R3 ratio
  exceeds 0.10, a new pending story frontier-only-checkpoint.yaml). No crawler, queue or measure code
  changes; configs/flayr-signed-out.json changes only if full mode needs a field.

  Background:
    Given every command runs through lane-env.sh measure (which calls scripts/env.sh)
    And ARIADNE_LOCK=/pantheon/shared/ariadne/home/crawl.lock, the machine-wide crawl lock
    And ARIADNE_RUNS is the lane worktree's runs/ directory (under /pantheon, git-ignored)
    And configs/flayr-signed-out.json keeps blockMutatingRequests true, respectRobots true with no
      opt-out, actionDelayMs 1000, maxLoadAvg 30, excludeRoutes ["^/api/", "^/sign-out"]
    And there is no sign-in, no robots opt-out and no second crawl at the same time

  # ---------- AC1: pre-flight ----------

  Scenario: The fixture safety and queue suites pass before any flayr job is enqueued
    When `node --import tsx --test --test-concurrency=1 test/crawler.test.ts test/modes.test.ts test/queue.test.ts` runs
    Then it exits 0 with no failing test
    And it covers: risky controls unpressed, mutating requests aborted, the queue's single lock owner
    And only then is `queue add` run

  # ---------- AC2: enqueue ----------

  Scenario: One full-mode job is enqueued with a session limit sized from the 2026-11-22 timings
    Given the 2026-11-22 runs took about 15 s of crawl time per state at every viewport
    And --session-limit is wall time, so S = 1800 is a 30-minute chunk (about 100-120 states)
    When `queue add --config configs/flayr-signed-out.json --viewports desktop,tablet,mobile --mode full
      --session-limit 1800 --repeat until-empty --json` runs
    Then it prints {ok: true, jobId}
    And runs/sets/<setId>/set.json lists 3 members, desktop, tablet and mobile, all 'pending'
    And S is recorded in the run doc and never changed mid-run

  # ---------- AC3: worker and rotation ----------

  Scenario: The hand-started worker rotates members under one job id
    Given `nohup queue run --watch >> $ARIADNE_HOME/logs/queue-worker.log 2>&1 &` with its PID recorded
    When cycles run
    Then JobStatus.member goes desktop -> tablet -> mobile -> desktop ... under the same job id
    And the crawl lock file names only the worker's PID while a cycle runs
    And the worker waits for the 1-minute load to fall below 30 before taking the lock

  # ---------- AC4: done condition ----------

  Scenario: Every member has 5 completed chunks or an empty frontier
    When the done check prints, for each member checkpoint.json, chunk.completed and frontier.entries.length
    Then EVERY line shows completed >= 5 or entries = 0
    And the metric is the minimum across desktop, tablet and mobile (an empty-frontier member counts as met)
    And no other counter (JobStatus.cycle, log lines) is used as evidence

  Scenario: The wall-time cap is reached first
    Given the run passes about 8 hours of wall time before the done condition holds
    When the worker is stopped by SIGTERM to its own PID (between or during a cycle)
    Then the job goes back to 'queued' (resumable) and no chunk is lost
    And the run doc records the chunks completed so far and the exact resume command
    And the done condition is reported as not met

  # ---------- AC5: safety evidence per chunk ----------

  Scenario: No risky edge is activated and requests are aborted in every member graph
    When each member graph.json is inspected after its chunks
    Then no edge with risk in {destructive, form-submit, session, download} has activated true
    And snapshot.stats.blockedRequests > 0 and rises with each chunk
    And snapshot.robots is { fetched: true, status: 200, optOut: false } (honoured, as the config says)

  # ---------- AC6: R3 checkpoint ratio ----------

  Scenario: The checkpoint ratio is measured per chunk
    Given each chunk's JobStatus.checkpointSec (the cycle's delta of stats.checkpointSec)
    And that chunk's chunk.usage.timeSec from the member checkpoint
    When both are recorded in the run doc
    Then the doc states max(checkpointSec / timeSec) over all chunks
    And if it exceeds 0.10, .pHive/epics/ui-complexity-scoring/stories/frontier-only-checkpoint.yaml
      is filed as a minimal pending story and linked from the doc
    And if it does not, no story is filed and the doc says so

  # ---------- AC7: docs ----------

  Scenario: The run doc and the index row are written
    Then docs/runs/2026-11-24-flayr-signed-out-full-chunks.md records per member: chunks completed,
      states, frontier size, coverage counts (complete / partial / unexplored by the one rule),
      per-chunk timings, the checkpoint ratio, screenshot disk usage and the worker start command
    And coverage uses: unexplored = !explored; partial = explored && (actionsCapped > 0 || depthCapped);
      complete = explored && actionsCapped == 0 && !depthCapped; depthCapped is false everywhere in full mode
    And docs/runs/README.md gains a row and a short note
    And no screenshot, graph or checkpoint is committed

  # ---------- AC8: host rule ----------

  Scenario: Everything stays under /pantheon
    Then every run dir, log and queue/job file is under /pantheon ($ARIADNE_HOME and $ARIADNE_RUNS)
    And nothing was written to ~, /tmp or /
    And after the crawl the lane sandbox home's .local/share/pki and .config/pulse/cookie are removed (t-025)
