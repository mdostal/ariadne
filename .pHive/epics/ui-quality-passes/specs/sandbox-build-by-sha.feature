# Story sandbox-build-by-sha (epic ui-quality-passes, step 2).
# Written from the story's acceptance criteria before implementation. AC numbers follow their order in
# stories/sandbox-build-by-sha.yaml. Script: scripts/ui-sandbox.sh. Tests: test/ui-sandbox-build.test.ts
# (test/ui-sandbox.test.ts is not edited, and every test in it still passes).
# Every refusal prints "ui-sandbox.sh: refused [<rule>]: <reason>" on stderr and exits non-zero; the
# scenarios name the rule they expect. Build tests run `build` in a scratch git repository holding a copy
# of the script, both stubs and a tiny npm project whose `npm run build` writes a stand-in standalone
# server, so no Next build runs in `npm test`. Start tests serve stand-in build folders
# (<root>/builds/<sha>/standalone/ui/server.js answering 200, plus copies of both stubs in bin/).
Feature: Build folders keyed by commit, each with its own stubs, served side by side
  The re-grade and the final grade judge the unfixed UI beside the fixed one, weeks apart. So a build is
  made once per commit into an immutable folder that holds its own copy of both stubs, and start serves
  such a folder with those copies, whatever has happened to the working tree since.

  Background:
    Given the sandbox root is a private folder (0700) under /pantheon
    And builds live in <root>/builds/<40-character SHA>/

  # ---------- AC1: a dirty tree is refused ----------
  Scenario Outline: build refuses a tree in which git status --porcelain prints anything
    Given a scratch repository at a commit, with <change>
    When "scripts/ui-sandbox.sh build" runs
    Then it exits non-zero and stderr names the rule "dirty-tree"
    And no folder was created under the sandbox root
    Examples:
      | change              |
      | a modified file     |
      | a staged file       |
      | an untracked file   |

  Scenario: build of a clean tree writes builds/<full SHA>
    Given a clean scratch repository at commit <sha>
    When "build" runs
    Then it exits 0 and the last line of stdout is <root>/builds/<sha> with the full 40-character SHA
    And no workspace is left beside it

  # ---------- AC2: never overwritten; whole or absent ----------
  Scenario: A second build at the same commit is refused and changes nothing
    Given builds/<sha> exists from an earlier build
    When "build" runs again at the same commit
    Then it exits non-zero and stderr names the rule "build-exists"
    And every file under builds/<sha> has the same bytes and modification time as before

  Scenario: A build that fails part-way leaves no build folder
    Given a commit whose npm run build writes server.js and then fails
    When "build" runs
    Then it exits non-zero and stderr names the rule "build-failed"
    And builds/<sha> does not exist and no workspace is left behind

  Scenario: A second build while one is running is refused
    Given another build holds the builds lock
    When "build" runs
    Then it exits non-zero and stderr names the rule "build-in-progress"

  # ---------- AC3: the layout and the stub copies ----------
  Scenario: A finished build folder holds the standalone server and both stubs
    Given a finished builds/<sha>
    Then it holds standalone/ui/server.js with standalone/ui/.next/static beside it
    And bin/ariadne and bin/ariadne-deny-all, executable, byte-identical to the stubs at that commit
    And build.json records build_sha, the wall time, the load average and the size on disk

  Scenario Outline: An instance started from a build folder runs that folder's stub for its mode
    Given a build folder <sha>
    When "start --build <sha> --mode <mode>" runs
    Then the server's ARIADNE_BIN is <root>/builds/<sha>/bin/<stub>, not the working tree's file
    And state.json's stub is <stub name>
    Examples:
      | mode | stub             | stub name |
      | act  | ariadne          | e2e       |
      | perf | ariadne-deny-all | deny-all  |

  # ---------- AC4: a kept build keeps its stub ----------
  Scenario: Changing the working tree's stub does not change a running or kept build
    Given an instance serving build A
    When the working tree's ui/e2e/fixtures/bin/ariadne-deny-all is changed, committed, and build B is made
    Then instance A's ARIADNE_BIN still names builds/A/bin/ariadne-deny-all with A's original bytes
    And builds/B/bin/ariadne-deny-all has the changed bytes

  # ---------- AC5: a running server is not disturbed by another build ----------
  Scenario: A server running from build A keeps serving while build B is made
    Given an instance serving build A
    When "build" runs for another commit B
    Then every GET of A's base_url made during that build returns 200 with the body it had before
    And no file under builds/A changes

  # ---------- AC6: two builds side by side ----------
  Scenario: Two build folders are served at once
    Given build folders A and B
    When an instance is started from each
    Then both answer 200 on / at the same moment, on two different ports from 3310 to 3399
    And each state.json carries its own build_sha (40 characters) and build_dir (the absolute build folder)

  # ---------- AC7: the guard checks against the build's own stubs ----------
  Scenario Outline: A caller-set ARIADNE_BIN outside the build folder being started is refused
    Given a build folder <sha>
    When "start --build <sha> --mode <mode>" runs with ARIADNE_BIN set to <bin>
    Then it exits non-zero and stderr names the rule "bin-not-mode-stub"
    And no state.json is written and no port gained a listener
    Examples:
      | mode | bin                                              |
      | perf | the working tree's ui/e2e/fixtures/bin/ariadne-deny-all |
      | act  | the working tree's ui/e2e/fixtures/bin/ariadne    |
      | perf | the build folder's bin/ariadne (the other mode's stub) |
      | act  | another build folder's bin/ariadne                |
      | perf | bin/ariadne.js                                    |

  Scenario: A stub in the build folder that is a link is refused by the final guard
    Given a build folder whose bin/ariadne-deny-all is a symbolic link to the working tree's stub
    When "start --build <sha> --mode perf" runs
    Then it exits non-zero and stderr names the rule "bin-not-mode-stub"

  Scenario Outline: A build that is not a private SHA folder of this root is refused
    Given <case>
    When start runs with <option>
    Then it exits non-zero and stderr names the rule "<rule>"
    Examples:
      | case                                              | option                              | rule                      |
      | a folder outside <root>/builds                    | --build <that folder>               | build-not-in-root         |
      | a folder <root>/builds/not-a-sha                  | --build <that folder>               | build-not-in-root         |
      | no folder <root>/builds/<sha>                     | --build <sha>                       | no-build                  |
      | no build of the repository's HEAD                 | no --build                          | no-build                  |
      | builds/<sha> with mode 0755 (left as it is)       | --build <sha>                       | build-not-private         |
      | builds/<sha> a symbolic link to another build     | --build <sha>                       | build-not-private         |
      | UIQ_SANDBOX_BUILD set as well                     | --build <sha>                       | build-override-with-build |
      | a value that is neither a SHA nor a path          | --build main                        | usage                     |

  Scenario: Which build an instance serves is recorded explicitly
    Given an instance started from a build folder
    Then state.json's build_sha is its 40-character SHA and build_dir its folder, and no BUILD-OVERRIDE marker exists
    Given an instance started with the test-only UIQ_SANDBOX_BUILD override
    Then state.json's build_sha is null, build_dir names the override folder, and <instance>/BUILD-OVERRIDE exists

  # ---------- AC8: duration and size ----------
  Scenario: build prints and records its wall time, the load average and the folder's size
    When "build" finishes
    Then stderr has one line with the wall time in seconds, the load average beside it and the size on disk
    And build.json holds the same figures

  # ---------- AC9: the suite ----------
  Scenario: Nothing earlier is weakened
    When test/ui-sandbox.test.ts, test/ui-sandbox-build.test.ts and the type check run
    Then all pass, test/ui-sandbox.test.ts is unchanged, and nothing was written under /home, /root, /tmp or /var/tmp
