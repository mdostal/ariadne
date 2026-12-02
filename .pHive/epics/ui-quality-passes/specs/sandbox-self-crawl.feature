# Story: sandbox-self-crawl (epic ui-quality-passes, step 2)
# A snapshot of Ariadne's own UI: the unchanged crawler is pointed at a look instance of the sandbox (deny-all
# stub, fixture data from the frozen seed, baseline build) on a fixed port, at desktop, tablet and mobile, and
# the resulting crawl set is kept beside the seed archive for a11y-contrast-stage-report and
# stretch-self-complexity.
#
# Files:
#   configs/ariadne-ui-sandbox.json          the crawl config (fixed-port startUrl, small budget, safety kept)
#   docs/runs/<date>-ariadne-ui-sandbox.md   the run summary (or what was tried and the exact failure)
#   docs/runs/README.md                      one row in the index table
#
# Test homes: there is no code in this story, so no committed test. Every scenario is checked by hand in the
# test step from the evidence the run left (scratch /pantheon/scratch/ariadne/uq/sandbox-self-crawl/) and
# recorded in the step marker. Scenarios tagged @closed apply only if the crawl cannot be made to work.

Feature: Ariadne crawls its own UI on a look instance and keeps the set

  Background:
    Given the sandbox root /pantheon/scratch/ariadne/ui-sandbox
    And the baseline build builds/0d0e7061c72caf1dab348318c2baa5aa595c8951
    And the frozen seed whose id is the one line of `git show HEAD:scenarios/ui-quality/seed.id`
    And the crawl's scratch /pantheon/scratch/ariadne/ui-quality/self-crawl/ with crawl.lock, home/ and runs/

  # ---------------------------------------------------------------- the fixed port

  Scenario: the config names a fixed sandbox port on 127.0.0.1
    When configs/ariadne-ui-sandbox.json is read
    Then its startUrl is "http://127.0.0.1:<N>/" with N from 3310 to 3399
    And its target is "ariadne-ui"
    And `node --import tsx src/cli.ts crawl --config` accepts it (validate passes)

  Scenario: the instance the crawl ran against is the look instance on that port
    When `scripts/ui-sandbox.sh start --build <baseline> --mode look --port <N>` prints its state file
    Then state.json reads port N, base_url "http://127.0.0.1:<N>", mode "look", stub "deny-all", data "fixture"
    And build_sha is the baseline build's SHA

  Scenario: a restart on the same port serves the snapshot's entry URLs again
    Given the crawl set is kept and the instance was stopped
    When the instance is started again with `--port <N>`
    Then a GET of three entry URLs taken from the members' graph.json files returns 200 for each
    And the instance is stopped again and no process of it remains

  # ---------------------------------------------------------------- the consumer rule (C6)

  Scenario Outline: an instance is accepted only on the committed seed, fixture data and no marker
    Given a copy of the instance's state.json and folder where <plant>
    When the acceptance check runs before the crawl
    Then it refuses the instance and nothing is crawled
    Examples:
      | plant                                                    |
      | seed_id is not the committed id                          |
      | seed_id is the root's own seed.id but not HEAD's         |
      | a TEST-SEED marker is in the instance folder             |
      | a BUILD-OVERRIDE marker is in the instance folder        |
      | data is "local-real"                                     |
      | mode is "act"                                            |

  Scenario: the real instance is accepted
    When the acceptance check runs on the real state.json
    Then seed_id equals HEAD's seed.id, data is fixture, mode is look, stub is deny-all and no marker exists

  # ---------------------------------------------------------------- the crawl's own lock, home and runs

  Scenario: the crawl takes its own lock and never the machine-wide one
    Given ARIADNE_LOCK, ARIADNE_HOME and ARIADNE_RUNS are set to paths under the crawl's scratch
    When `scripts/env.sh node --import tsx src/cli.ts crawl --config configs/ariadne-ui-sandbox.json --viewports desktop,tablet,mobile` runs
    Then the lock it holds while crawling is the scratch crawl.lock
    And /pantheon/shared/ariadne/home/crawl.lock is neither created nor held by its process
    And the budget, the wall time and the load average are recorded in the run summary

  # ---------------------------------------------------------------- no write reached the instance

  Scenario: no request other than GET, HEAD or OPTIONS reached the instance
    Given the hashed listing of <instance>/home and <instance>/runs taken before the crawl
    When the crawl has finished
    Then each member's stats.blockedRequests counts the requests the crawler aborted in the browser
    And the hashed listing taken after the crawl is identical to the one before
    And the state file's content_sha256 equals a fresh hash of the instance
    And <instance>/stub.log is empty, so the deny-all stub was never invoked

  Scenario: the UI's write controls are mapped and never pressed
    When the members' edges are listed
    Then every edge whose control is Measure, Cancel, Requeue, Accept, Reject, Run again, Resume, Add to queue,
      Add rule, Save, Remove or a form submit has activated false

  # ---------------------------------------------------------------- the kept set

  Scenario: one crawl set with three members is kept beside the seed archive
    When the runs root is listed
    Then it holds one sets/<setId>/set.json and, for desktop, tablet and mobile, a member folder with graph.json
    And the set folder and member folders are copied to /pantheon/shared/ariadne/ui-quality/self-crawl/
    And a SHA256SUMS file there gives the SHA-256 of each graph.json, and `sha256sum -c` passes
    And each graph.json parses and its entry URLs start with "http://127.0.0.1:<N>/"

  # ---------------------------------------------------------------- the run summary

  Scenario: the run summary holds what the dependants need
    When docs/runs/<date>-ariadne-ui-sandbox.md is read
    Then per member it holds the summary `ariadne summarize` writes
    And the port, build SHA and seed id of the instance, the crawl budget, states and edges, edges mapped and
      never pressed, requests aborted and the manifest's route views reached
    And it holds no screenshot and no path outside the repository other than the kept set's folder
    And docs/runs/README.md has one row for it

  Scenario: route views reached are counted against the manifest
    Given the 15 `kind: route` entries of scenarios/ui-quality/views
    When each desktop state's route is matched against the entries' route templates ({param} = one segment)
    Then the number of entries matched by at least one state is the metric self_crawl.route_views_reached

  # ---------------------------------------------------------------- the close-with-reason path

  @closed
  Scenario: a crawl that cannot work without changing the crawler or the UI
    Given a bounded effort (half a day) did not give a crawl set
    Then the run summary states what was tried and the exact failure
    And no crawl set is kept
    And the story report tells the orchestrator that a11y-contrast-stage-report closes as deferred and
      stretch-self-complexity's column carries the reason

  # ---------------------------------------------------------------- the end state

  Scenario: the finished story leaves nothing behind
    When the instance is stopped
    Then no process of its group remains and its folder is removed
    And nothing was written under /home, /root, /tmp or /var/tmp
    And `git status --porcelain` lists only configs/ariadne-ui-sandbox.json, the run summary and docs/runs/README.md
      (with the story's step markers and spec)
    And the unit suite passes (three shards of scripts/test-shard.mjs)
