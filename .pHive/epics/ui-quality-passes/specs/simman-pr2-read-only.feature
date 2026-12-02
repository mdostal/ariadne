Feature: SimMan PR 2, a method-aware block rule, --read-only and an origin allowlist
  SimMan could block a request only by URL, so it could not let a page poll GET /api/jobs/<id> while
  refusing the cancel POST to the same URL. A block rule may now name methods, `--read-only` aborts
  every request that is not GET, HEAD or OPTIONS, and `--allow-origin` confines the browser to the
  listed origins (security plan audit, MAJ-1). The code lives in SimMan (public); the smoke run and
  the pin live in Ariadne.

  Background:
    Given SimMan at PR 1's branch (feat/provider-defaults 066ba6f)
    And the public test fixtures of SimMan (https://app.test, ephemeral 127.0.0.1 servers)

  # ---------------------------------------------------------------- the method rule (AC 1)

  Scenario: A rule that names a method aborts only that method
    Given the block rule "POST /api/orders"
    When a POST and a GET to https://app.test/api/orders are routed
    Then the POST is aborted
    And the GET continues

  Scenario: A rule that excludes methods aborts every other method
    Given the block rule "!GET,HEAD,OPTIONS *"
    When GET, HEAD, OPTIONS, POST, PUT, PATCH, DELETE and a lower-case "patch" are routed
    Then GET, HEAD and OPTIONS continue
    And every other method, the lower-case one included, is aborted

  Scenario: A rule with no method behaves as at c7d8643
    Given the block rule "/api/orders"
    When requests of every method to that URL are routed
    Then each one is aborted
    And every existing test in the three phone-auth-block test files holds unchanged

  # ---------------------------------------------------------------- --read-only (AC 2, 3)

  Scenario: --read-only with no pattern installs routing before the first navigation
    Given `simman run --read-only` with no --block and no block in the config
    When the run starts
    Then a route is installed before the first goto
    And every request whose method is not GET, HEAD or OPTIONS is aborted
    And GET, HEAD and OPTIONS requests continue

  Scenario: readOnly in the config file has the same effect
    Given a config file with readOnly: true and no flag
    When the run starts
    Then the read-only rule is installed

  Scenario: A request aborted by --read-only is listed and cannot satisfy a truth
    Given `simman run --read-only --json` and a step whose truth is a network POST to /api/orders
    When the step's click sends that POST
    Then the report's blocked array holds { method: POST, url, i, action } with query values REDACTED
    And the step's truth is false, its why is "blocked", and the run exits 1

  # ---------------------------------------------------------------- the redirect hop ([SEC] AC 9)

  Scenario: A POST answered with 307 under --read-only
    Given --read-only and a real Chromium page on a loopback server
    When the page sends a POST that the server answers with 307 to another path
    Then the POST is aborted before the server sees it
    And no request reaches the 307 destination

  Scenario: The redirect guard applies a method rule to a redirected hop
    Given the rule "POST /blocked" and a real Chromium page whose allowed POST is answered with 307 to /blocked
    When the redirected hop (which keeps its method) is about to leave
    Then the guard aborts it before the destination server sees it
    And it is listed in blocked with its query redacted

  # ---------------------------------------------------------------- synthesize (AC 4)

  Scenario: synthesize --read-only applies the rule in both phases and replays it
    Given `simman synthesize <url> "<goal>" --read-only`
    When the approved plan is saved and run
    Then the exploration context and the approved run both abort a POST
    And the printed replay command contains --read-only
    And it does not also print the derived rule as a --block

  # ---------------------------------------------------------------- the origin allowlist ([SEC MAJ-1] AC 10)

  Scenario Outline: A request to an unlisted origin is aborted before it reaches the network
    Given `--allow-origin` naming only the origin of loopback server A
    And loopback server B on another port
    When <how>
    Then server B counts zero requests
    And the aborted request is in blocked as { method: GET, url: <B's URL>, i, action }
    And a network truth on B's URL does not hold

    Examples:
      | how                                                              |
      | a page on A has a same-tab link to B and the link is clicked     |
      | a page on A navigates to a path that A answers with 302 to B     |
      | a page on A calls window.open on B's URL                          |
      | a goto step names B's absolute URL                                |

  Scenario: A popup opened on another origin is closed
    Given `--allow-origin` naming only the origin of server A
    When a page on A calls window.open on server B's URL
    Then the popup page is closed
    And the page SimMan drives stays open on A

  Scenario: --allow-origin reaches the engine from the flag and from the config
    Given `simman run --allow-origin <A> --allow-origin <B>` or allowOrigin: [<A>, <B>] in the config
    When the run starts
    Then requests to A and B continue and a request to C is aborted

  Scenario: An --allow-origin that is not an origin is a usage error
    Given `--allow-origin http://127.0.0.1:9/path` or `--allow-origin file:///x` or `--allow-origin nonsense`
    When the run starts
    Then it exits 2 before a browser starts

  # ---------------------------------------------------------------- the smoke run in Ariadne (AC 6, 11, 12, 13; C17)

  Scenario: The PR 2 smoke run on an act instance
    Given the candidate SHA on integration/judge and `npm test` green there
    And a sandbox instance started in act mode with data fixture
    And the instance passed the REAL-DATA marker and content-hash checks
    And then simman-smoke.ts wrote one running-job file home/jobs/<id>.json with a heartbeat of now
    And a fresh hash of the instance leaving out exactly that file equals state.json's content_sha256
    And a loopback listener the smoke script opened, whose port fills __LISTENER_PORT__ in a scratch copy of the scenario
    When scenarios/ui-quality/smoke/simman-pr2-read-only.yaml runs with --read-only and --allow-origin for the instance's origins only
    And the scenario opens the job page, presses Cancel, captures the page and tries a goto to the listener
    Then simman exits 0
    And the POST to /api/jobs/<id> is in blocked
    And the network truth on GET /api/jobs/<id> holds
    And the goto to the listener is in blocked, its step did not act, and the listener counted zero requests
    And the e2e stub's log has no line and the job file still reads state running
    And a reserved line and then a settled line of kind smoke (estimated) are in the host ledger
    And only then scenarios/ui-quality/simman.pin is the candidate SHA

  Scenario: A second extra file under the instance home is refused before SimMan starts
    Given an act instance into whose home one more file was written after start
    When simman-smoke.ts writes its running-job file and re-hashes the instance leaving out only that file
    Then it refuses with content-hash-mismatch
    And no simman process was started and the pin did not move

  Scenario: The keyed residual is recorded (SEC MOD-2)
    Given the smoke run holds the Gemini key before PR 3 strips key variables from the browser
    Then the story report states that the browser held the key
    And the run carried --read-only and --allow-origin with the instance's origins only
    And the scenario has no vision and no fill step

  # ---------------------------------------------------------------- the pin and the public repository (AC 7, 8, 14-18)

  Scenario: The pin moves only after the smoke run
    Given a green npm test at the candidate and a succeeded smoke run
    Then one commit on the lane sets scenarios/ui-quality/simman.pin to the 40-character candidate
    And the candidate descends from the previous pin and is reachable from origin/integration/judge after a fetch
    And package.json and package-lock.json show no change to version, dependencies, files, bin or scripts since c7d8643
    And integration/judge was only added to (a --no-ff merge, a plain fast-forward push)

  Scenario: Nothing private reaches the public repository
    Given the PR branch, its commit messages, and the PR title and body file
    When simman-public-check.ts runs on the outgoing range and on the body file before each push and before gh pr create
    Then it exits 0, and nothing is sent when it does not
    And the pre-push hook --check holds before each push, and each push names HEAD:refs/heads/<branch>
    And version is 0.2.0 on every commit
    And git ls-remote --tags origin lists exactly v0.1.1 and v0.2.0 before and after each push
    And the PR text describes the change, holds no smoke output and no ledger figure
    And docs/ui-quality/owner-decisions.md shows the advisory entry (open) before gh pr create
