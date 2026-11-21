# Story read-lib-core (epic ui-complexity-scoring, step 1a).
# Written from the story's acceptance criteria before implementation. AC numbers follow their order
# in stories/read-lib-core.yaml (AC8 is the [SEC MOD-4] criterion). Tests: test/read.test.ts (new);
# test/store.test.ts, test/crawler.test.ts and test/schema-v2.test.ts keep passing unchanged.
Feature: Read library core
  The CLI ranking and, later, the Next.js UI read snapshots through src/read. The library has no
  path to node:sqlite, takes its roots only from src/paths.ts, and validates and confines every id
  a caller passes before it touches a file.

  Background:
    Given every fixture runs root is a fresh directory under os.tmpdir()
    And a "v2 snapshot dir" is <runsRoot>/<id>/ holding a graph written with writeGraphJson
    And a snapshot's id is the name of its run directory (the crawler names it after snapshot.id)

  # ---------- AC1: no path to node:sqlite ----------
  Scenario: Nothing reachable from src/read/index.ts imports node:sqlite or src/store.ts
    Given the import graph that starts at src/read/index.ts
    When every static import, re-export, dynamic import() and require() is collected, and each relative specifier is followed recursively
    Then no reachable module imports 'node:sqlite'
    And no reachable module is src/store.ts
    And every specifier that is not relative is a node: builtin, so nothing reachable is left unwalked
    And every dynamic import() has a string-literal specifier, so nothing reachable is hidden

  Scenario: The import walk can see what it forbids
    Given the same walk started at src/store.ts
    Then it reports 'node:sqlite'
    And started at src/cli.ts it reaches src/store.ts

  Scenario: Only validate.ts builds paths in src/read
    Given every module under src/read except validate.ts
    Then none imports join or resolve from node:path

  # ---------- AC2: the function moved, callers unchanged ----------
  Scenario: src/store.ts re-exports the JSON-only reader
    Given readGraphJson imported from src/store.ts and from src/read/graph-json.ts
    Then both names are the same function
    And src/read/graph-json.ts imports only node:fs and ../model.ts

  Scenario Outline: readGraphJson still rejects every schemaVersion other than 2
    Given a graph.json whose snapshot.schemaVersion is <version>
    When readGraphJson (imported from src/store.ts) reads it
    Then it throws an error matching /schemaVersion/

    Examples:
      | version |
      | 1       |
      | 999     |

  # ---------- AC3: listSnapshots ----------
  Scenario: listSnapshots returns the v2 snapshots only, newest first
    Given a runs root with two finished v2 snapshot dirs (graph.json)
    And one running v2 snapshot dir that has only checkpoint.json
    And one dir whose graph.json has schemaVersion 1
    And one dir with neither graph.json nor checkpoint.json
    And one dir whose graph.json is not valid JSON
    And a sets/ dir
    When listSnapshots() runs
    Then it returns exactly the three v2 snapshots
    And they are sorted by startedAt descending

  Scenario: A SnapshotSummary has the C11 shape
    Given a finished v2 snapshot with viewport { name: 'phone', class: 'mobile' }, crawlSet 'set-1', 5 states and 2 edges
    And of its states one is unexplored, one is explored with actionsCapped 3, one is explored with depthCapped true, and two are explored with neither
    When listSnapshots() runs
    Then its summary has exactly the keys id, target, role, viewportName, viewportClass, crawlSet, status, states, edges, coverage, chunksCompleted and scores
    And viewportName is 'phone' and viewportClass is 'mobile' and crawlSet is 'set-1'
    And status is the snapshot's status
    And states is 5 and edges is 2
    And coverage is { complete: 2, partial: 2, unexplored: 1 }
    And chunksCompleted is 0
    And scores is { present: false, stale: null }

  Scenario: scores.present follows scores.json
    Given a v2 snapshot dir that also holds scores.json
    When listSnapshots() runs
    Then its summary has scores { present: true, stale: null }
    But a scores.json that is a symlink resolving outside the runs root gives present: false

  Scenario: A running snapshot is listed from its checkpoint
    Given a snapshot dir with only checkpoint.json, whose graph has status 'running'
    When listSnapshots() runs
    Then its summary has status 'running' and the checkpoint graph's state and edge counts

  Scenario: A runs root that does not exist lists nothing
    Given a runs root path that does not exist
    When listSnapshots() runs
    Then it returns an empty list

  # ---------- AC4: loadGraph ----------
  Scenario: loadGraph returns the graph of a known id
    Given a finished v2 snapshot dir "snap-a"
    When loadGraph("snap-a") runs
    Then it returns the Graph that was written to graph.json

  Scenario: loadGraph reads a running snapshot from checkpoint.json
    Given a snapshot dir "snap-run" with only checkpoint.json
    When loadGraph("snap-run") runs
    Then it returns the checkpoint's graph

  Scenario: graph.json wins over checkpoint.json
    Given a snapshot dir whose graph.json has status 'interrupted' and 2 states
    And whose checkpoint.json, written after --resume, has status 'running' and 3 states
    When loadGraph and listSnapshots run
    Then both show the graph.json graph: status 'interrupted', 2 states
    # The live state of a running crawl is the job and checkpoint view, owned by a later story.

  Scenario: loadGraph on another schema version throws the version error
    Given a snapshot dir whose graph.json has schemaVersion 1
    When loadGraph runs with its id
    Then it throws an error matching /schemaVersion/

  Scenario Outline: loadGraph refuses ids it cannot trust
    Given a valid v2 graph.json planted in a directory beside the runs root
    When loadGraph(<id>) runs
    Then it throws a not-found error
    And the planted graph is never returned

    Examples:
      | id                          | why                              |
      | "nope"                      | unknown id                       |
      | "../outside"                | contains '/' and '..'            |
      | "a/b"                       | contains '/'                     |
      | ".."                        | parent directory                 |
      | "a..b"                      | contains '..'                    |
      | "snap a"                    | character outside the allow-list |
      | "snap%2Fa"                  | character outside the allow-list |
      | the absolute path to it     | absolute path                    |
      | ""                          | empty                            |
      | a 202-character id          | too long                         |
      | a null-prototype object     | cannot be converted to a string  |
      | a Symbol                    | cannot be converted to a string  |

  # ---------- AC5: screenshotPath ----------
  Scenario: screenshotPath returns the absolute path of a stored screenshot
    Given snapshot "snap-a" with a state whose screenshot.path is 'screens/<stateId>.webp' and that file exists
    When screenshotPath("snap-a", stateId) runs
    Then it returns <runsRoot>/snap-a/screens/<stateId>.webp as an absolute path

  Scenario Outline: screenshotPath throws for anything it cannot confine
    Given snapshot "snap-a" with a state for which <condition>
    When screenshotPath("snap-a", stateId) runs
    Then it throws

    Examples:
      | condition                                                                  |
      | the stored path is '../snap-b/screens/<id>.webp' (another snapshot)        |
      | the stored path is 'screens/../../../outside.webp'                         |
      | the stored path is 'screens/../screens/<id>.webp' (stays inside, exists)   |
      | the stored path is absolute, outside or inside the runs root               |
      | the stored path is empty or names a directory                              |
      | the stored path is 'graph.json' or 'checkpoint.json' (files that exist)    |
      | the stored path is 'screens/notes.txt' (exists, not webp or png)           |
      | the stored path is an image outside screens/ or in a directory below it    |
      | the screens entry is a symlink to a file outside the runs root             |
      | the screens entry is a symlink into another snapshot of the same runs root |
      | the screens directory is a symlink to a directory outside the runs root    |
      | screenshot is null                                                         |
      | the stored file does not exist                                             |

  Scenario Outline: screenshotPath validates both ids
    When screenshotPath(<snapshotId>, <stateId>) runs
    Then it throws a not-found error

    Examples:
      | snapshotId   | stateId              |
      | "../snap-a"  | a known state id     |
      | "snap-a"     | "../../etc/passwd"   |
      | "snap-a"     | "ABCDEF0123456789", a state of the graph with a screenshot file |
      | "snap-a"     | "home", a state of the graph with a screenshot file              |
      | "snap-a"     | a null-prototype object |
      | "snap-a"     | an unknown 16-hex id |

  # ---------- AC6: roots ----------
  Scenario: createReadApi() with no arguments reads ARIADNE_RUNS
    Given ARIADNE_RUNS set to a temp runs root that holds one v2 snapshot
    When createReadApi() is called with no arguments
    Then listSnapshots() returns that snapshot

  Scenario: Without ARIADNE_RUNS the root is runsRoot()
    Given ARIADNE_RUNS is unset and the working directory is a temp dir with runs/<id>/graph.json
    When createReadApi() is called with no arguments
    Then the default roots are { runsRoot: runsRoot(), home: ariadneHome() } and runsRoot() is <cwd>/runs
    And listSnapshots() returns that snapshot

  Scenario: Request input never selects the root
    Given the ReadApi returned by createReadApi()
    Then no function takes a root, and an absolute path or a '/'-separated value passed as an id is refused

  # ---------- AC7: suite ----------
  Scenario: The suite and the typecheck pass under the host rule
    When "scripts/env.sh npm test" and "scripts/env.sh npm run typecheck" run (through the lane wrapper)
    Then both exit 0
    And every fixture of test/read.test.ts was written under os.tmpdir(), which is under /pantheon
    And the posttest sandbox-HOME guard passes

  # ---------- AC8 [SEC MOD-4]: one validation and confinement mechanism ----------
  Scenario Outline: One exported validator per kind
    Then src/read/validate.ts exports <validator>, which accepts <accepted> and rejects <rejected>

    Examples:
      | validator    | accepted                                   | rejected                                                    |
      | isSnapshotId | 'flayr-signed-out-desktop-20261116T000000Z', 'a', 'A.b_c-1' | '.hidden', '-x', '..', 'a..b', 'a/b', '', 201+ chars, non-strings |
      | isStateId    | '0123456789abcdef'                         | 'a', 15 or 17 hex chars, upper-case hex, '../x', non-strings |
      | isTargetSlug | 'flayr', 'my-app-2'                        | 'Flayr', '-x', 'a_b', 'a/b', '', 65 chars, non-strings      |
      | isScreenshotPath | 'screens/<id>.webp', 'screens/<id>.png' | 'graph.json', 'screens/x.txt', 'screens/a/b.webp', 'screens/../x.webp', '/screens/x.webp', 'x.webp', non-strings |

  Scenario: resolveIn confines what it joins
    Given a root directory
    Then resolveIn(root, 'a', 'b.json') is <root>/a/b.json
    And resolveIn(root, '..', 'x') throws PathEscapeError
    And resolveIn(root, 'link', 'x') throws PathEscapeError when 'link' is a symlink that leaves the root

  Scenario Outline: A symlink that leaves the runs root is skipped and not found
    Given a runs root in which <entry> is a symlink that resolves outside the runs root, to a valid v2 target
    When listSnapshots() runs
    Then that snapshot is not in the list
    And loadGraph with that id throws a not-found error

    Examples:
      | entry                                   |
      | a snapshot directory                    |
      | the sets directory                      |
      | a snapshot's graph.json                 |
      | a running snapshot's checkpoint.json    |
      | a directory link whose target is gone   |

  Scenario: A planted graph.json is not rescued by a real checkpoint.json
    Given a snapshot dir whose graph.json is a symlink out of the runs root and whose checkpoint.json is a real v2 checkpoint
    Then listSnapshots() skips it and loadGraph throws a not-found error

  Scenario Outline: A symlink inside the runs root is refused too
    Given a runs root with the snapshot "snap-ok" and <entry>
    When listSnapshots() runs
    Then "snap-ok" is listed once and <entry> is not listed
    And loadGraph with the link's id throws a not-found error

    Examples:
      | entry                                                                    |
      | "snap-alias", a symlink to the snap-ok directory                         |
      | "dot", a symlink to "." beside a graph.json at the top of the runs root  |
      | a directory whose graph.json is a symlink to snap-ok/graph.json          |

  Scenario: The runs root itself may be a symlink
    Given a runs root path that is a symlink to the real runs directory
    Then listSnapshots() and loadGraph work as usual

  Scenario Outline: A symlink swapped in between the path check and the open is refused
    Given a valid snapshot, and a valid graph (or screenshot) outside the runs root
    When <swap> happens after the library has checked the path and before it opens the file
    Then <call> refuses the snapshot, and the outside content is never returned

    Examples:
      | swap                                                                  | call                          |
      | the run directory is replaced by a link to the outside directory      | loadGraph throws not-found    |
      | graph.json is replaced by a link to the outside graph                 | loadGraph throws not-found    |
      | the run directory is a link only while the file is opened (flip back) | loadGraph throws not-found    |
      | the run directory is replaced by a link to the outside directory      | listSnapshots skips it        |
      | screens/ is replaced by a link to the outside screens directory       | screenshotPath throws         |

  Scenario: The opened descriptor is what is verified
    Given a descriptor of a file outside the root, of another file inside it, or of the right file reached through an alias
    Then assertOpenedIn throws PathEscapeError
    And openIn returns null for a missing file, a directory and a FIFO (without waiting for a writer)

  Scenario Outline: Snapshot ids start with an alphanumeric character
    Given a runs root with a directory named <name> that holds a valid v2 graph.json
    When listSnapshots() runs
    Then that directory is not listed
    And loadGraph(<name>) throws a not-found error

    Examples:
      | name       |
      | ".hidden"  |
      | "-x"       |

  Scenario: Every ReadApi function with an input has a hostile-input row
    Given the table READ_INPUT_CASES in test/read.test.ts
    When each row calls its function with its hostile arguments
    Then the function throws a not-found error
    And every function of createReadApi() that ReadApi declares with a parameter (optional and rest parameters count) has at least one row or a reasoned exemption
    And an implementation with a default or rest parameter (Function.length 0) is still caught
    And a function that ReadApi does not declare fails the guard
    And every row names a function that createReadApi() exposes
