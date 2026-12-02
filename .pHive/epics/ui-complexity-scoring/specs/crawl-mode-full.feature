Feature: --mode bounded|full, per-chunk and overall budgets, soft maxDepth and the one chunk counter (D10)
  `bounded` (the default) keeps today's caps: maxStates and timeLimitSec are hard and counted across
  resumes, and maxDepth is a hard prune. `full` ignores maxStates / maxDepth / timeLimitSec, requires
  --session-limit (one chunk = one session), takes optional --chunk-states and overall caps
  --total-states / --total-time, and stops at budget.hardMaxStates (SEC MOD-7). maxDepth in full mode
  only reaches the frontier through depthPenalty x depth (effectiveWeights('full')). Every D3/D4/D11
  rule, perRouteCap, maxActionsPerState and excludeRoutes apply in every mode.
  CheckpointV2.chunk.index rises when each session starts; chunk.completed (the ONE chunk counter)
  rises once per finished session: one that ended by the session limit, the chunk state cap, an empty
  frontier or an overall cap. A stop request, a signal or an error does not count.

  Background:
    Given the local fixture app (no network)
    And a temp runs root and a temp ARIADNE_LOCK

  # ---------- config (test/config.test.ts) ----------

  Scenario: the bounded defaults are untouched and hardMaxStates defaults to 20000
    Then DEFAULTS.budget has maxStates 200, maxDepth 6 and timeLimitSec 1800
    And DEFAULTS.budget.hardMaxStates is 20000
    And budget.hardMaxStates null, 0, -1, 1.5 and "unlimited" fail validation
    And a default hardMaxStates (explicit or absent) leaves configHash unchanged, any other value changes it

  # ---------- full mode ignores the bounded budget (AC1) ----------

  Scenario: full mode ignores maxStates, maxDepth and timeLimitSec across resumed sessions
    Given a /depth fixture config with budget.maxStates 3, maxDepth 1 and timeLimitSec 5
    When `crawl --mode full --session-limit 4` runs, then `crawl --resume <runDir> --mode full --session-limit 4` until the snapshot status is 'complete'
    Then the checkpoint frontier is empty
    And the graph holds more than 3 states and a state deeper than 1
    And snapshot.mode is 'full' and checkpoint.mode is 'full'

  # ---------- CLI validation, before the lock (AC2, AC8) ----------

  Scenario: full mode without --session-limit is refused before the lock
    When `crawl --mode full` runs without --session-limit
    Then it exits 2 with '--mode full requires --session-limit'
    And no lock file, set.json or run directory exists, and no request reached the app

  Scenario Outline: a checkpoint is resumed only in its own mode
    Given a checkpoint written in <written> mode
    When `crawl --resume <runDir> --mode <asked>` runs
    Then it exits non-zero with 'checkpoint mode <written> does not match --mode <asked>'
    And the lock was never taken and the checkpoint is unchanged
    Examples:
      | written | asked   |
      | bounded | full    |
      | full    | bounded |

  Scenario: chunk and total flags need full mode
    When `crawl --chunk-states 2` (or --total-states, --total-time) runs in bounded mode
    Then it exits 2 before the lock
    And --max-states, --max-depth and --time-limit are refused with --mode full

  # ---------- overall caps (AC3, SEC MOD-7) ----------

  Scenario: --total-states stops the member as budget-exhausted, and a resume stops at once
    When a full-mode crawl runs with session limit 600 and totals.states 5
    Then it stops with 5 states, status 'budget-exhausted' and stopReason 'total states 5'
    And checkpoint.totals.states is 5
    When it is resumed with the same options
    Then it stops before launching a browser, with the same status and stopReason, still 5 states
    And chunk.index rises but chunk.completed does not: a session that did no work is no chunk

  Scenario: the hard state ceiling holds without --total-states
    Given budget.hardMaxStates 4 and no totals.states
    When a full-mode crawl runs with session limit 600
    Then it stops with 4 states, status 'budget-exhausted' and stopReason 'hard state ceiling'
    And a further resume stops at once for the same reason

  Scenario: --total-states above the ceiling is held to the ceiling
    Given budget.hardMaxStates 4 and totals.states 50
    Then the crawl stops at 4 states with stopReason 'hard state ceiling'

  # ---------- chunks and the one chunk counter (AC4, AC5) ----------

  Scenario: --chunk-states ends the session after that many new states, resumably
    When a full-mode crawl runs with session limit 600 and chunkMaxNewStates 2
    Then the session ends with status 'interrupted' after exactly 2 new states: chunk.usage.newStates
      counts the start state in a new snapshot's first session, so the graph holds 2 states (the root and 1 more)
    And chunk.completed rose by exactly 1 and chunk.usage.newStates is 2
    When it is resumed with chunkMaxNewStates 2
    Then the graph holds 4 states and chunk.completed is 2

  Scenario: chunk.index and chunk.completed over three sessions
    Given a full-mode member whose first two sessions end by the session limit and the third by an empty frontier
    When the checkpoint is read after each session
    Then chunk.index is 1, 2, 3 and chunk.completed is 1, 2, 3
    And the last status is 'complete'

  Scenario: a session that did no work does not count
    Given a full-mode member with one finished session
    When a resumed session waits for an overloaded host until its session limit
    Then it ends 'interrupted' with nothing explored, and chunk.completed is unchanged

  Scenario: hardMaxStates is bounded and always present
    Then budget.hardMaxStates above 1000000 fails validation (invalid-config)
    And a Crawler whose config has no hardMaxStates (validate() skipped) uses the default 20000
    And a Crawler whose config has an invalid hardMaxStates is refused

  Scenario: the measure-config warning fires once per change across chunks
    Given a full-mode member checkpointed under measure config A
    When a session runs under measure config B, then a later one under B with another setting changed
    Then the measure-config warning is logged once, in the first of the two
    And a checkpoint without measureConfigHash (written before it) still resumes, quietly

  Scenario: a CLI resume of a finished member says why it finished
    Given a full-mode member that is budget-exhausted by --total-states 2
    When `crawl --resume <runDir> --mode full ...` runs
    Then it prints "member desktop is already budget-exhausted (total states 2): nothing to resume" and sends no request

  Scenario: a stopped or failed session does not count
    Given a full-mode member with one finished session
    When a resumed session is stopped by requestStop (as SIGINT does)
    Then chunk.index rises by 1 and chunk.completed is unchanged
    When a resumed session throws an error
    Then chunk.completed is unchanged

  # ---------- resume equivalence (AC6, R2) ----------

  Scenario: three forced sessions give the graph of one uninterrupted full crawl
    Given an uninterrupted full-mode crawl of the fixture
    When the same config is crawled in full mode forced into three sessions by the session limit
    Then the final graph minus timestamps equals the uninterrupted one
    And the explore order is the same

  # ---------- soft maxDepth (AC7) ----------

  Scenario: full mode never depth-caps, bounded mode does
    Given the fixture config with maxDepth 1
    When it is crawled in full mode
    Then states deeper than 1 were explored, no 'depth cap' line was logged and no state has depthCapped true
    And every frontier entry's parts.depthPenalty is frontier.depthPenalty x depth and its novelty part follows the configured weight
    When it is crawled in bounded mode
    Then some states have depthCapped true

  # ---------- safety in full mode (AC9) ----------

  Scenario: full mode to completion keeps every safety rule
    When the fixture is crawled in full mode to completion
    Then no route holds more than perRouteCap states
    And no state is on an excluded route and links to it are 'excluded' blocked edges
    And robots-disallowed paths were never requested
    And the risky controls are activated:false edges with to null, never pressed
    And only GET requests reached the server

  # ---------- set runner plumbing ----------

  Scenario: runCrawlSet carries mode, session limit, totals and chunk states to each member
    When runCrawlSet runs with mode 'full', sessionLimitSec, totals and chunkMaxNewStates
    Then each member crawl receives them and set.json records mode 'full'
    And mode 'full' without sessionLimitSec, totals in bounded mode, and mode 'flows' are ConfigErrors before the lock

  # ---------- store ----------

  Scenario: Snapshot.mode 'full' round-trips through graph.sqlite
    Then a full-mode graph written to graph.sqlite reads back mode 'full'
