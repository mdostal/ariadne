# Story: sandbox-viewer-guide (epic ui-quality-passes, step 2)
# The chart viewer and the guide card in the sandbox and the capture: `seed` keeps the chart site and the guide
# client per seed id and build SHA; `start --with-viewer-guide` serves them with the guide server and a host page,
# and fills viewer_url, guide_url and guide_host_url (C6); capture.ts stores the three views (C5). Per planner
# decision 24 the story captures a fresh root at the current pin covering all 18 views.
#
# Files:
#   scripts/ui-sandbox.sh                       seed's derived folder; start's switch; the added servers
#   test/fixtures/configs/sandbox-guide.json    the guide config for the fixture app (one goal)
#   test/ui-sandbox-viewer-guide.test.ts        this story's tests (stand-in build, seed and chart tree)
#   scripts/ui-quality/instance.ts, ui/e2e/sandbox-state.ts, simman-smoke.ts, judge-session.ts, capture.ts
#                                               the capture review's round-2 leftovers
#   test/ui-quality-capture.test.ts             tests of those leftovers and the parity of the two readers
#
# Test homes: the scenarios tagged @real run once by hand on the real seed, build and pin (the story's test step)
# and are recorded in the step marker; every other scenario is a test.

Feature: The viewer and the guide, served from the seed and captured

  Background:
    Given a sandbox root <root> under /pantheon with a seed whose id is the committed one
    And the derived folder of a seed and a build is <root>/derived/<seed_id>/<build_sha>

  # ---------------------------------------------------------------- seed (AC1, AC8)

  Scenario: seed keeps the chart site and the guide client outside the hashed seed
    Given a clean tree at a commit <sha> that has <root>/builds/<sha>
    And the seed index's default set names a snapshot for viewer-graph.loaded and guide-card.loaded
    When `scripts/ui-sandbox.sh seed` runs
    Then `ariadne chart <seed>/runs/<snapshot> --out <workspace>/chart` ran (the real command of that tree)
    And the client script is what GET /client.js of `ariadne guide serve` returned
    And <root>/derived/<seed_id>/<sha>/ holds chart/, guide/client.js and derived.json naming the seed id, the SHA and every file's SHA-256
    And the derived folder is read-only (folders 0500, files 0400)
    And no file under the seed's home/, runs/ or seed-index.json changed, and seed_id is the same
    And the last line of stdout is still the seed id

  Scenario: a second seed rebuilds nothing
    Given the derived folder of the seed and HEAD exists and verifies
    When `seed` runs again
    Then the chart command does not run and the folder is unchanged

  Scenario Outline: seed skips the derived folder and says why
    Given <condition>
    When `seed` runs
    Then it exits 0 with the seed id, notes "<why>" on stderr and writes no derived folder
    Examples:
      | condition                                   | why                     |
      | HEAD has no build folder                    | no build folder         |
      | the tree is dirty (real repository only)    | not clean               |
      | the seed index names no viewer snapshot     | no viewer-graph.loaded  |

  Scenario: a derived folder that no longer matches its record is refused, never rebuilt
    Given a file of the derived folder was changed
    When `seed` or `start --with-viewer-guide` runs
    Then it is refused [derived-mismatch] and the folder is left as it is

  # ---------------------------------------------------------------- start (AC2, AC5, AC7, SEC MOD-10, SEC MAJ-2)

  Scenario: the switch fills the three URLs; without it they stay null
    When `start --with-viewer-guide` runs on a seeded fixture instance of a build
    Then viewer_url, guide_url and guide_host_url are http://127.0.0.1:<port> on three different ports of 3310 to 3399, none equal to `port`
    And GET viewer_url returns the derived chart site's index.html
    And GET <guide_url>/health returns { "ok": true, ... } from `ariadne guide serve`
    And GET guide_host_url returns a page of the fixture app with the client script and one start script added
    When `start` runs without the switch
    Then the three fields are null as before and no added server runs

  Scenario Outline: the switch is refused where it cannot be served
    When `start --with-viewer-guide` runs <case>
    Then it is refused [<rule>] before any listener exists
    Examples:
      | case                                        | rule                       |
      | with the test-only override build           | viewer-guide-needs-build   |
      | with local-real data                        | viewer-guide-needs-seed    |
      | before the derived folder exists           | no-derived                 |
      | with a changed derived file                 | derived-mismatch           |

  Scenario: stop ends every process start started
    Given a running instance with the viewer and guide on
    When `stop` runs
    Then the UI server, the chart site's server, the guide server and the host page's server (which runs the fixture app) are gone
    And no process whose environment names the instance's folders remains
    And every port the instance held (its own and the three added ones) is free, and state.json is deleted

  Scenario: the added servers are loopback-only and key-free whatever the caller sets
    Given the caller holds GEMINI_API_KEY, GOOGLE_API_KEY, GOOGLE_GENERATIVE_AI_API_KEY, OPENAI_API_KEY, ANTHROPIC_API_KEY
    And the caller sets HOSTNAME=0.0.0.0 and HOST=0.0.0.0
    When `start --with-viewer-guide` runs
    Then every listening socket in /proc/net/tcp and /proc/net/tcp6 owned by a process of the instance is bound to 127.0.0.1
    And /proc/<pid>/environ of each added process holds only the allowlisted names and none of the five key variables
    And the guide server's drift log is inside the instance folder and nothing is written outside it

  Scenario: the added servers write nothing under home/ or runs/
    Given a look instance with the viewer and guide on
    When the three views are opened
    Then a fresh content hash of the instance equals state.json's content_sha256

  # ---------------------------------------------------------------- the views (AC3, AC4, AC6, decision 24)

  @real
  Scenario Outline: each view shows after a goto alone
    When a browser opens <url> with a goto and nothing else
    Then <what>
    Examples:
      | url                  | what                                                            |
      | viewer_url + /       | the viewer's graph (#cy) is visible and #table-view is hidden   |
      | viewer_url + /table/ | #table-view is not hidden                                       |
      | guide_host_url + /   | [data-ariadne-guide="card"] is visible on the fixture app        |

  @real
  Scenario: a fresh capture root of all 18 views at the current pin
    Given an instance with the viewer and guide on, on the build of this story's commit
    When capture.ts runs with no --view
    Then the root <scratch>/captures/<build_sha>/ is new, its index lists 18 views, and its image count equals the manifest's
    And viewer-graph, viewer-table and guide-card each have 0.png and full.png at desktop and phone (12 images)
    And the index has every C5 field, stable_content_sha256 and goto_queries, and simman_sha is the pin
    And the 5c08eca root gains no image

  Scenario: the route capture does not need this story
    Given an instance started without the switch
    When capture.ts runs
    Then the 15 route views are captured and viewer-graph, viewer-table and guide-card are listed as skipped

  Scenario: the consumer rule holds for the instances this story captures from
    Given an instance whose seed_id is not git show HEAD:scenarios/ui-quality/seed.id, or that carries TEST-SEED or BUILD-OVERRIDE, or whose data is not fixture
    When capture.ts, judge-session or the browser harness reads it
    Then it is refused before a key is resolved or an image is kept

  # ---------------------------------------------------------------- the capture review's round-2 leftovers

  Scenario Outline: page text the deny rule now reads
    When pageDenyHits reads a page with <hidden>
    Then the deny string is found
    Examples:
      | hidden                                                              |
      | CSS content '\2F home\2F x' in a style attribute                    |
      | CSS content '/ho\6D e/x' in a <style> element                        |
      | an <img src> data:image/svg+xml URL, percent-encoded, with <text>   |
      | an <img src> data:image/svg+xml;base64 URL with <text>              |
      | a CSS url() data:image/svg+xml URL                                  |

  Scenario: an index without goto_queries is compared as {}
    Given an existing capture index with no goto_queries
    When capture.ts reruns for the same build
    Then it is refused [index-mismatch]

  Scenario: the stable hash keeps the restamped job files with heartbeatAt set to a constant
    Given two instances of one seed restamped at different times
    Then their stable content hashes are equal
    And a change to any other field of a restamped job file changes the stable hash

  Scenario: instance.ts and ui/e2e/sandbox-state.ts agree
    Given the same planted states (the control, another seed id, each marker, test_seed, a changed seed index, a changed file, data other than fixture, a mode with another stub, no build SHA, a URL that is not loopback, a URL on the instance's own port)
    Then checkInstance and readSandboxState both accept the control and both refuse every other state

  Scenario: judge-session sends only images of the size the index names
    Given an index image whose PNG header is not width x scale by height x scale of its size
    When judgedImages selects the images to send
    Then it is refused [image-size] before any key is resolved
