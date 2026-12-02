Feature: capture-route-views: every route view stored as images, read-only and with no key
  scripts/ui-quality/gen-scenarios.ts turns the view manifest (C1), the sizes table (C15) and the seed index
  (C16) into goto-and-capture SimMan scenarios. scripts/ui-quality/capture.ts checks the instance (C6) and the
  pin (C7), runs each scenario read-only with no key, files the images under the path scheme of C5 and writes
  the capture index, which it owns. Tests use stand-ins only (test/ui-quality-capture.test.ts): a stand-in
  manifest, sizes, seed index, state file and instance server, and a stand-in `simman` that logs its argv and
  environment and writes small PNGs and a report.

  Background:
    Given a stand-in repository whose HEAD commits scenarios/ui-quality/seed.id and scenarios/ui-quality/simman.pin
    And a stand-in SimMan worktree under the SimMan root at the pinned SHA, clean but for node_modules/, with its lock hash recorded
    And a look instance (stub deny-all, data fixture) whose state.json seed_id is the committed id

  # ---- the generator

  Scenario: goto and capture only
    Given the manifest, the sizes table and a seed index
    When gen-scenarios.ts runs
    Then it writes one scenario per route view, page state and size under the capture root's scenarios/ folder
    And each step is a goto of the entry's route with its {params} filled from the seed index, or a capture
    And parsing every generated scenario finds no vision, tapRole, tapText, fill or wait step
    And the viewport capture is named viewport-0 with viewport: true, and the full-page capture is named full

  Scenario: the States table's density query
    Given the page state states-table.loaded
    When its scenario is generated
    Then its goto carries the cols query naming the four state-level families, families and complexity

  Scenario: the device string comes from the sizes table
    Given the size phone (390x844, scale 2, touch)
    Then its scenarios run with --device 390x844@2,touch, and desktop with --device 1440x900

  Scenario: static page states only
    Given a manifest page state whose seed-index entry is clock: restamped
    When the capture runs
    Then that page state is not captured and is listed as skipped with the reason
    And every captured page state is clock: static

  Scenario: viewer and guide entries skipped while their URL is null
    Given an entry of kind viewer or guide and a state file whose viewer_url or guide_host_url is null
    When the capture runs
    Then the entry is listed as skipped ('no URL in the state file') and the run still succeeds

  # ---- the instance and the pin

  Scenario Outline: refused before SimMan starts or an index is written
    Given a state file <fault>
    When capture.ts is given it
    Then it exits non-zero, the stand-in simman logged no call and no index.json exists
    Examples:
      | fault                                                                          |
      | whose mode is act                                                              |
      | whose mode is perf                                                             |
      | whose data is local-real                                                       |
      | of a local-real instance hand-edited to data fixture (REAL-DATA marker present) |
      | of a fixture instance into whose runs/ a snapshot folder was copied after start |
      | whose seed is self-consistent but whose seed_id is not the committed one       |
      | of an instance holding a TEST-SEED marker                                      |
      | of an instance holding a BUILD-OVERRIDE marker                                 |
      | whose pid is not alive                                                         |

  Scenario: the committed seed id, not a root's own
    Given a working-tree scenarios/ui-quality/seed.id edited to the instance's seed_id, but a different id at HEAD
    When capture.ts checks the instance
    Then it is refused: the id is read with git show HEAD:scenarios/ui-quality/seed.id

  Scenario Outline: the pin and the SimMan worktree
    Given a SimMan worktree <fault>
    When capture.ts starts
    Then it exits non-zero and captures nothing
    Examples:
      | fault                                    |
      | whose HEAD differs from the pin          |
      | that holds an untracked file             |
      | that holds a planted simman.config.yaml  |
      | whose package-lock.json does not match the recorded lock hash |

  # ---- the runs

  Scenario: the flags on every run, and the base URL after the liveness check
    When a capture runs and the stand-in simman logs its argv
    Then every run carries --read-only, --skip-verify, --build-id <the pin's SHA>, --report <file> and --base-url <base_url from state.json>
    And --allow-origin exactly once per origin of base_url and the non-null viewer_url, guide_url and guide_host_url
    And the base URL was read only after the pid was alive and GET base_url returned 200

  Scenario: the working directory of every simman run
    Then each run's working directory is an empty folder under the capture run's scratch folder

  Scenario: no key in the child
    Given a caller environment holding a canary in GEMINI_API_KEY, GOOGLE_API_KEY, GOOGLE_GENERATIVE_AI_API_KEY, OPENAI_API_KEY and ANTHROPIC_API_KEY
    When capture.ts starts SimMan
    Then the child's environment holds none of the five
    And the real capture, with none of them set, exits 0 and every run report reads skip_verify: true and has no usage

  Scenario: a step on a foreign origin
    Given a run report in which a step's page_origin is not an instance origin
    When capture.ts reads it
    Then it exits non-zero and writes no index entry for that step's image

  Scenario: the run report is read strictly
    Given a run report with a key C5 does not name, or simman_sha not the pin, or read_only false, or skip_verify false, or a usage field
    Then capture.ts exits non-zero and stores no image of that run

  Scenario: page text that must not be stored
    Given a stand-in page whose text holds /home/, the OS user name, the host name, /pantheon/shared/ or a line of page-text-deny.txt
    When the capture reaches it
    Then it stores nothing for that page and lists it as skipped with the reason

  # ---- what is stored

  Scenario: one viewport image and one full.png per view, page state and size
    Given a look instance on the baseline build and the frozen seed
    When the capture finishes
    Then the capture root holds <view>/<page_state>/<size>/light/0.png and full.png beside it for every captured page state of the 15 route views at desktop, phone, tablet and half-window
    And the number of images equals the count computed from the manifest; both numbers are printed, and a difference exits non-zero

  Scenario: a run report per image
    Then beside each image pair is the run report that made it, naming simman_sha (the pin), read_only: true and skip_verify: true, with console messages, page errors and failed requests in its step evidence
    And the summary lists every image whose report holds a console error or a failed request, by report path and step index, without failing the run

  Scenario: the capture index
    When index.json at the capture root is parsed
    Then it holds exactly schema 1, build_sha, seed_id, content_sha256, simman_sha, captured_at, manifest_sha256, mode look, data fixture, sizes and images
    And each size used is resolved to width, height, scale and touch
    And each image entry holds exactly path, sha256, kind, view, page_state, size, condition and scroll_stop
    And build_sha, seed_id and content_sha256 equal the state file's, manifest_sha256 equals the loader's hash, and every sha256 matches its file
    And index.json is written last, to a temporary name, and renamed

  Scenario: add-only reruns
    Given a capture root whose index already lists an image
    When capture.ts runs again for the same build, seed, SimMan SHA and manifest hash
    Then it adds only images not yet listed and never rewrites a listed file
    But when any of the four differs it exits non-zero and changes nothing

  Scenario: file modes
    When capture.ts runs
    Then it runs under umask 077: the capture root and its folders are 0700 and stored images, run reports and index.json are 0600
