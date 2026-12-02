# Story perf-scripts-restore (epic ui-quality-passes, step 4).
# Written from the story's acceptance criteria before any script is restored. AC numbers follow their
# order in stories/perf-scripts-restore.yaml (AC10 and AC11 are the [SEC MAJ-2] and [SEC MIN-4] criteria).
# Source text: .pHive/specialist-phases/performance-audit/ui-complexity-scoring/audit.md (scripts at
# lines 294-704, commands at 234-288, baseline rows B1 to B22 at 166-191).
# Scratch root (S): /pantheon/scratch/ariadne/ui-quality/perf. The scripts are run by hand through
# scripts/env.sh (via the lane wrapper); no test file is added, so the checks below are run in the
# story's test step and their output is recorded in its step marker.
Feature: The performance audit's twelve scripts, restored and shown to measure what the audit measured
  The audit deleted its scratch folder, so its scripts survive only as text in the report. The
  performance pass needs the same instruments, and the restored copies must give the audit's structure
  counts on the same data.

  # ---------- AC1: twelve files, two kinds of edit ----------
  Scenario: The twelve scripts are restored from the audit text
    Given the audit text at audit.md lines 294-704
    When the story lands
    Then scripts/perf/ holds make-synth-set.mjs, time-pages.sh, states-client.mjs, graph-view.mjs,
      bench-read.ts, bench-list.ts, axe-cost.mjs, reencode.mjs, bench-checkpoint.ts,
      bench-betweenness.ts, run-fixtures.mts and cpu-tree.sh

  Scenario Outline: A restored script differs from the audit's text only by its allowed edit
    Given the fenced source of <script> extracted from audit.md
    When it is diffed against scripts/perf/<script>
    Then every changed line is a path change: an import or file path that named the lane-ops worktree
      now resolves from this repository
    And no other line differs
    Examples:
      | script               |
      | time-pages.sh        |
      | states-client.mjs    |
      | graph-view.mjs       |
      | bench-read.ts        |
      | bench-list.ts        |
      | axe-cost.mjs         |
      | reencode.mjs         |
      | bench-checkpoint.ts  |
      | bench-betweenness.ts |
      | run-fixtures.mts     |
      | cpu-tree.sh          |

  Scenario: make-synth-set.mjs gains only the --states option
    Given the fenced source of make-synth-set.mjs extracted from audit.md
    When it is diffed against scripts/perf/make-synth-set.mjs
    Then the only changes add the `--states N` option and describe it in the usage comment
    And without the option the script writes the same set as the audit's (K copies of every member)

  Scenario: --states N gives exactly N states per member and no dangling edge
    Given the flayr copy, whose members hold 153, 156 and 122 states
    When make-synth-set.mjs runs with `--states 1000`
    Then every member of the new set holds exactly 1,000 states
    And every edge's `from` and every non-null `to` names a state of the same member
    And every non-null `parent` names a state of the same member

  # ---------- AC2: the copy ----------
  Scenario: The flayr set is copied as the audit copied it, without pixels
    Given the flayr set at lane-measure/runs/sets/flayr-signed-out-set-20261124T035351Z
    When it is copied under S
    Then the copy holds set.json and, per member, graph.json, checkpoint.json and robots.json only
    And it holds no screens/ folder and no image file (png, webp, jpeg, gif)
    And set.json's runDir entries name the copy, not lane-measure
    And no file under lane-measure changed

  Scenario: measure writes scores.json into the copy, then the copy is read-only
    Given the flayr copy under S
    When `ariadne measure` runs on the copied set with ARIADNE_RUNS at the copy
    Then each member of the copy holds scores.json
    And after chmod no file or folder of the copy has a write bit

  # ---------- AC3 and AC10: served only by a perf instance ----------
  Scenario: The copy is served by a perf instance with data local-real
    Given the read-only flayr copy
    When `scripts/ui-sandbox.sh start --mode perf --data local-real --source <copy>` runs
    Then it exits 0 and prints the path of <instance>/state.json
    And state.json reads mode "perf", stub "deny-all", data "local-real" and content_sha256 null
    And <instance>/REAL-DATA exists
    And no other command of this story wrote into <instance>/runs

  Scenario Outline: Any other start with the copy is refused
    When `scripts/ui-sandbox.sh start <options>` runs with the copy
    Then it exits non-zero and stderr names the rule "<rule>"
    And no instance is left serving
    Examples:
      | options                                             | rule                    |
      | --mode perf --data local-real                       | local-real-needs-source |
      | --mode look --data local-real --source <copy>       | local-real-needs-perf   |
      | --mode act --data local-real --source <copy>        | local-real-needs-perf   |
      | --mode look --source <copy>                         | source-needs-local-real |

  # ---------- AC4: structure counts ----------
  Scenario: The structure counts equal the audit's
    Given the perf instance serving the copy
    When states-client.mjs loads the states table of each member and graph-view.mjs loads the desktop graph
    Then the states tables render 153, 156 and 122 rows for desktop, tablet and mobile
    And the states table has 57 DOM nodes per row (row B12)
    And graph-view.mjs reports 1,603 drawn edges for 153 desktop states, 10.5 per state (row B8)

  # ---------- AC5: bytes ----------
  Scenario: A byte figure that differs from the audit's is recorded with its cause
    Given the states-table HTML bytes and the other byte figures the scripts print
    When one differs from the audit's value
    Then scripts/perf/README.md lists the audit's value, the new value and the cause
    And a difference with no named cause fails the story

  # ---------- AC6: timings ----------
  Scenario: Timing rows are re-measured, never compared
    Given timing rows B7, B10, B11, B13, B14 and B15
    When the scripts run
    Then each new value is written in the README with the 1-minute load average beside it
    And no script and no test compares a timing with the audit's value
    And row B9 is listed as a build figure that no script produces

  # ---------- AC7: missing set ----------
  Scenario: The flayr set is gone
    Given the flayr set is no longer at its path
    When the story runs
    Then the README records that, the scripts are checked on the fixture seed instead
    And criterion 4 is reported as not reproducible, with the reason

  # ---------- AC8: each script under env.sh, writing only under S ----------
  Scenario Outline: Each script runs under scripts/env.sh and writes only under S
    Given a marker file made just before the run
    When <script> runs through the lane wrapper (scripts/env.sh) with TMPDIR, ARIADNE_HOME and its
      output paths under S
    Then it exits 0
    And no file newer than the marker exists in the worktree, the lane's temp and home folders, the
      sandbox HOME, /tmp or /var/tmp that the run made
    Examples:
      | script               |
      | make-synth-set.mjs   |
      | time-pages.sh        |
      | states-client.mjs    |
      | graph-view.mjs       |
      | bench-read.ts        |
      | bench-list.ts        |
      | axe-cost.mjs         |
      | reencode.mjs         |
      | bench-checkpoint.ts  |
      | bench-betweenness.ts |
      | run-fixtures.mts     |
      | cpu-tree.sh          |

  Scenario: The README maps every script to its audit rows
    Then scripts/perf/README.md names, for each of the twelve scripts, the rows of B1 to B22 it produces
    And it says how to run each through scripts/env.sh with the scratch root

  # ---------- AC9: the suites and the slice ----------
  Scenario: The repository suites still pass and only scripts/perf/ changed
    When `scripts/env.sh npm test` and `scripts/env.sh npm run typecheck` finish
    Then both exit 0
    And `git status --porcelain` lists only files under scripts/perf/ (besides the story's .pHive records)

  # ---------- AC11: no pixels from the real-data instance ----------
  Scenario: The scripts record no image, video or trace from the local-real instance
    Given the restored scripts ran against the local-real instance
    When S is searched after the run
    Then it holds no image, video or trace archive made by that run
    And the README holds counts and bytes only for that run, with no title, route or URL from the data
    And no capture root (index.json) was written from that instance
