# Story sandbox-start-fail-closed (epic ui-quality-passes, step 1).
# Written from the story's acceptance criteria before implementation. AC numbers follow their order in
# stories/sandbox-start-fail-closed.yaml (AC15 to AC22 are the [SEC ...] criteria of the plan audit).
# Script: scripts/ui-sandbox.sh. Stub: ui/e2e/fixtures/bin/ariadne-deny-all. Tests: test/ui-sandbox.test.ts.
# Every refusal prints "ui-sandbox.sh: refused [<rule>]: <reason>" on stderr and exits non-zero; the
# scenarios name the rule they expect. The tests point the script at a sandbox root under $TMPDIR
# (UIQ_SANDBOX_ROOT) and at a stand-in server.js (UIQ_SANDBOX_BUILD), so no Next build is needed.
Feature: A UI sandbox that refuses to start unless every condition holds
  A model will click inside this UI, and the UI's write paths spawn the binary in ARIADNE_BIN with the
  server's whole environment. So the sandbox serves nothing unless that binary is the stub its mode calls
  for, the home and runs folders are the instance's own, and the server's environment is an allowlist.

  # ---------- AC1: a binary that is not a stub ----------
  Scenario Outline: A caller-set ARIADNE_BIN that is not a stub is refused in every mode
    Given the caller sets ARIADNE_BIN to the repository's bin/ariadne.js
    When "scripts/ui-sandbox.sh start --mode <mode>" runs
    Then it exits non-zero and stderr names the rule "bin-not-mode-stub"
    And no state.json exists under the sandbox root
    And no port from 3310 to 3399 that was free before has a listener
    And bin/ariadne.js was never run
    Examples:
      | mode |
      | look |
      | act  |
      | perf |

  # ---------- AC2: home or runs outside the instance ----------
  Scenario Outline: An instance folder whose <folder> links outside it is refused
    Given the instance folder i-<port> exists and its <folder> is a symbolic link to an outside folder
    When "start --port <port>" runs
    Then it exits non-zero and stderr names the rule "<folder>-outside-instance"
    And nothing listens on <port>
    And the outside folder holds the same listing as before
    Examples:
      | folder |
      | home   |
      | runs   |

  # ---------- AC3: the canary home ----------
  Scenario: The home scripts/env.sh hands start is never used
    Given ARIADNE_HOME (and ARIADNE_RUNS) name a canary folder, as scripts/env.sh hands the real home
    When "scripts/env.sh scripts/ui-sandbox.sh start" runs and later "stop"
    Then the canary's recursive listing (names, sizes, modification times) is unchanged after stop
    And while the server ran, its ARIADNE_HOME and ARIADNE_RUNS were <instance>/home and <instance>/runs

  # ---------- AC4: mode to stub ----------
  Scenario Outline: Each mode runs its stub
    When "start --mode <mode>" succeeds
    Then state.json reads mode "<mode>" and stub "<stub>"
    And the server's ARIADNE_BIN is <bin>
    Examples:
      | mode | stub     | bin                                     |
      | look | deny-all | ui/e2e/fixtures/bin/ariadne-deny-all    |
      | perf | deny-all | ui/e2e/fixtures/bin/ariadne-deny-all    |
      | act  | e2e      | ui/e2e/fixtures/bin/ariadne             |

  Scenario Outline: A stub that is not the mode's stub is refused
    Given the caller sets ARIADNE_BIN to <other>
    When "start --mode <mode>" runs
    Then it exits non-zero with the rule "bin-not-mode-stub" and writes no state.json
    Examples:
      | mode | other                                |
      | look | ui/e2e/fixtures/bin/ariadne          |
      | act  | ui/e2e/fixtures/bin/ariadne-deny-all |

  # ---------- AC5: a POST on a look instance ----------
  Scenario: A guarded POST to a write route of a look instance leaves nothing behind
    Given a running look instance
    When a POST with a same-origin Origin and Content-Type application/json reaches a write route
    Then the deny-all stub exits non-zero and the route answers a failure
    And the pids of the instance's process group are the same before and after the request
    And no file appears under <instance>/home
    And stub.log gains one line naming the argv

  Scenario Outline: The deny-all stub run directly
    When ui/e2e/fixtures/bin/ariadne-deny-all runs with argv <argv>
    Then it exits non-zero with nothing on stdout
    And it starts no child process, and its source loads no module that can start one
    And it writes nothing but one JSON line {argv, caller} to ARIADNE_STUB_LOG
    Examples:
      | argv                                   |
      | measure --background --json -- x       |
      | queue add --set=x --source=ui --json   |

  # ---------- AC6: local-real only with perf ----------
  Scenario Outline: local-real is refused outside perf
    When "start --data local-real --source <folder> --mode <mode>" runs
    Then it exits non-zero with the rule "local-real-needs-perf" and serves nothing
    Examples:
      | mode |
      | look |
      | act  |

  Scenario: local-real with perf and a source starts
    When "start --mode perf --data local-real --source <folder>" runs
    Then it starts and state.json reads data "local-real"

  Scenario: With no --data option the data is fixture
    When "start" runs with no --data option
    Then state.json reads data "fixture"

  # ---------- AC7: ports ----------
  Scenario: Two starts at the same moment take two ports
    When two "start" calls are made at the same moment
    Then both succeed and their state files name two different ports from 3310 to 3399

  Scenario: --port takes that port or fails
    Given a free port N from 3310 to 3399
    When "start --port N" runs
    Then the instance listens on N
    And a second "start --port N" exits non-zero with the rule "port-in-use"
    And "start --port M" where a foreign listener holds M exits non-zero with the rule "port-in-use"

  Scenario Outline: Ports outside the instance range are refused
    When "start --port <n>" runs
    Then it exits non-zero with the rule "port-out-of-range"
    Examples:
      | n    |
      | 3200 |
      | 3301 |
      | 3305 |
      | 3309 |
      | 3400 |
      | 80   |

  # ---------- AC8: the state file ----------
  Scenario: start writes every C6 field and prints the path
    When "start" succeeds
    Then the last line of stdout is the absolute path of <instance>/state.json
    And state.json has exactly the keys schema, instance, base_url, port, pid, pgid, started_at, mode, stub,
      data, content_sha256, build_sha, build_dir, seed_id, home, runs, viewer_url, guide_url, guide_host_url
    And schema is 1, base_url is http://127.0.0.1:<port>, pid equals pgid
    And build_sha, build_dir, seed_id, viewer_url, guide_url and guide_host_url are null
    And a GET of base_url returns 200 while the pid is alive

  # ---------- AC9 and AC10: stop ----------
  Scenario: stop ends the process group and is idempotent
    Given a running instance
    When "stop <state file>" runs
    Then no process of the group named by pgid remains and state.json is gone
    And a second "stop <instance folder>" exits 0 and changes nothing

  Scenario: stop ends the workers the e2e stub detached
    Given an act instance on which the e2e stub has started a detached measure worker
    When "stop" returns
    Then no process of the instance's group remains
    And no process whose environment names <instance>/home as ARIADNE_HOME remains

  # ---------- AC11: the five key names ----------
  Scenario: No key name reaches any process of the instance
    Given a caller shell holding canary values in GEMINI_API_KEY, GOOGLE_API_KEY,
      GOOGLE_GENERATIVE_AI_API_KEY, OPENAI_API_KEY and ANTHROPIC_API_KEY
    When an instance is started from it and the server spawns a stub
    Then /proc/<pid>/environ of every process of the group, and of the stub process, holds none of the five

  # ---------- AC12: build ----------
  Scenario: build on a clean tree
    Given "git status --porcelain" prints nothing
    When "scripts/env.sh scripts/ui-sandbox.sh build" runs
    Then ui/.next/standalone/ui/server.js exists with .next/static beside it
    And "start" serves it with a 200 on /

  Scenario: build on a dirty tree
    Given "git status --porcelain" prints something
    When "build" runs
    Then it exits non-zero with the rule "dirty-tree" and builds nothing

  # ---------- AC15 [SEC MAJ-2]: the content hash ----------
  Scenario: A fixture instance carries the hash of what start populated
    Given start ran ui/e2e/fixtures/make-runs.ts into <instance>/runs before the server listened
    When state.json is read
    Then content_sha256 is the SHA-256 over the sorted lines "<relative path> <file SHA-256>" of every file
      under <instance>/home and <instance>/runs
    And a test recomputes the same value from the files
    And after one byte under <instance>/runs changes, the recomputed value differs

  # ---------- AC16 [SEC MAJ-2]: no source option for a fixture instance ----------
  Scenario: --source without --data local-real is refused
    When "start --source <folder>" runs with no --data or with --data fixture
    Then it exits non-zero with the rule "source-needs-local-real" and serves nothing
    And the usage text names --source only together with --data local-real --mode perf

  # ---------- AC17 [SEC MAJ-2]: local-real needs perf and a source, and is marked ----------
  Scenario: local-real without --mode perf or without --source is refused
    When "start --data local-real --source <folder>" runs with no --mode
    Then it exits non-zero with the rule "local-real-needs-perf"
    When "start --data local-real --mode perf" runs with no --source
    Then it exits non-zero with the rule "local-real-needs-source"

  Scenario: A local-real instance is a copy of the source and carries the marker
    When "start --mode perf --data local-real --source <folder>" succeeds
    Then <instance>/runs holds a copy of the folder, <instance>/REAL-DATA exists and is empty
    And state.json reads content_sha256 null
    And a fixture instance has no REAL-DATA file

  # ---------- AC18 [SEC MOD-10]: stop on a reused pid ----------
  Scenario: stop signals nothing when the recorded pid is another process
    Given a copy of a state file whose pid is a running "sleep" unrelated to the instance
    When "stop" runs on it
    Then it exits 0 with a message, the sleep is still alive, and the state file is deleted

  # ---------- AC19 [SEC MOD-10]: a dead instance's folder ----------
  Scenario: start never serves a dead instance's home or runs
    Given an instance folder i-N whose state.json names a dead pid and whose runs/ holds a marker file
    When "start --port N" runs
    Then it succeeds and the marker file is gone (the folder was removed first)

  # ---------- AC20 [SEC MOD-10]: loopback only ----------
  Scenario: Every listener of the instance is on 127.0.0.1
    Given a caller that sets HOSTNAME=0.0.0.0 and HOST=0.0.0.0
    When an instance runs
    Then every listening socket owned by a process of the instance (from /proc/net/tcp and tcp6) is bound
      to 127.0.0.1

  # ---------- AC21 [SEC MIN-1]: umask and modes ----------
  Scenario: Private modes
    When an instance has started
    Then the script runs under umask 077
    And the instance folder, home/ and runs/ are 0700
    And state.json, stub.log, server.log and the port's lock file are 0600

  # ---------- AC22 [SEC MIN-2]: an allowlist, tested with arbitrary names ----------
  Scenario: Variables outside the allowlist reach no process
    Given a caller that also sets UIQ_CANARY_SECRET, ARIADNE_LOCK, ARIADNE_REAL_HOME and NODE_OPTIONS
    When an instance is started from it
    Then none of the four is in /proc/<pid>/environ of any process of the instance

  Scenario Outline: HOME and TMPDIR must resolve under /pantheon/
    Given the caller's <var> is outside /pantheon/
    When "start" runs
    Then it exits non-zero with the rule "<rule>" and serves nothing
    Examples:
      | var    | rule                   |
      | HOME   | home-outside-pantheon   |
      | TMPDIR | tmpdir-outside-pantheon |
