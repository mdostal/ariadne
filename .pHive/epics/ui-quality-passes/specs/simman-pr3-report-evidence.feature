Feature: SimMan PR 3, a run report file, evidence per step, the build id, a viewport capture and --skip-verify
  A SimMan run leaves nothing on disk but its captures, and a capture run needs a vision key because every
  native step is verified by a hosted model. `simman run --report <file>` now writes a run report (C5) built
  field by field from an allowlist, with evidence per step; `--build-id` names the build; `capture` gains a
  viewport option; `--skip-verify` lets native steps run with no vision call, so a scenario with no `vision`
  step starts with no key. The report is a key-leak path: only allowlisted fields are written and a canary
  key planted everywhere a key can live is found in no output. The code lives in SimMan (public); the smoke
  run and the pin live in Ariadne.

  Background:
    Given SimMan at PR 2's branch (feat/read-only a4438c0)
    And the public test fixtures of SimMan (the fake browser harness, https://app.test, ephemeral 127.0.0.1 servers)

  # ---------------------------------------------------------------- the report file and stdout (AC 1, 2)

  Scenario: --report writes a run report and leaves stdout alone
    Given a scenario that passes
    When `simman run <scenario> --report <file>` runs, once with --json and once without
    Then <file> holds `schema: 1` and `result: "pass"`
    And the text on stdout is byte-identical to the same run without --report, in both output modes

  Scenario: The report holds exactly the allowlisted keys
    Given a run with --report
    When the keys of the report are listed
    Then the top level holds exactly schema, scenario, result, simman_sha, models, device, read_only, skip_verify and steps
    And each step holds exactly action, result, basis, screenshot, page_origin, console, page_errors, failed_requests, blocked and timing_ms
    And `usage` is absent

  Scenario: A failing run writes a failing report
    Given a scenario whose step fails
    When the run ends with exit code 1
    Then the report's result is "fail" and the step's result is "fail"

  # ---------------------------------------------------------------- evidence per step (AC 3, SEC MAJ-1, MOD-5)

  Scenario: Each step leaves its evidence
    Given a run with --report <file>
    When a step ends
    Then a viewport-sized PNG is stored at <file>.steps/NN.png (NN the zero-based step index in two digits)
    And the step names it relative to the report's folder
    And the step carries the console messages, page errors and failed requests seen during it, and its timing in milliseconds

  Scenario: Each step names the origin of the page it ended on
    Given a run with --report
    When a step ends on https://app.test/some/path?q=1
    Then its page_origin is "https://app.test" (no path, no query)

  Scenario: Console messages and page errors are bounded and cleaned
    Given a step in which the page logs a 2,000-character message, 80 messages, a message holding an escape character and a message holding a URL with a query
    When the step's evidence is written
    Then each entry is at most 500 characters
    And at most 50 entries are kept
    And no control character is left
    And the URL's credentials and fragment are removed and every query value is replaced

  Scenario: Request URLs in evidence get the redaction of a blocked request
    Given a failed request and a blocked request whose URLs carry a query string, credentials and a fragment
    When they are written as evidence
    Then credentials and fragment are removed and every query value is replaced, exactly as recordBlocked does

  # ---------------------------------------------------------------- the canary key (AC 4, SEC MOD-2)

  Scenario: A canary key reaches no output
    Given a canary planted in the config file and in every key variable of the environment
    When a run with --report and --json ends (hosted with --skip-verify, and with a verify call through a faked model)
    Then the canary appears nowhere in the report file, the names under <file>.steps/, stdout or stderr

  Scenario: The browser does not inherit a key
    Given a canary in every key variable of the environment
    When `simman run` launches the browser
    Then the env of the launch call holds none of the key variable names
    And with a page the caller supplies, SimMan launches no browser at all
    And the browser synthesis launches gets the same environment

  # ---------------------------------------------------------------- the build id (AC 6)

  Scenario: --build-id is written as simman_sha and SimMan starts no git process
    Given `--build-id 0123456789abcdef0123456789abcdef01234567`
    When the report is written
    Then simman_sha equals that value
    And no file under engine/ or cli/ starts a git process

  Scenario: Without --build-id simman_sha is null
    When a run with --report has no --build-id
    Then simman_sha is null

  # ---------------------------------------------------------------- the capture viewport option (AC 7)

  Scenario: A viewport capture leaves the viewport alone
    Given `do: { capture: home, viewport: true }`
    When it runs
    Then it writes a PNG the size of the viewport
    And the viewport size after the step equals the size before it

  Scenario: A full-page capture is unchanged
    Given a capture step without the option
    Then it writes a full-page PNG and every existing capture test holds unchanged

  Scenario: The viewport option cannot be combined with a size
    Given `do: { capture: home, viewport: true, width: 412 }`
    Then the scenario is refused

  # ---------------------------------------------------------------- --skip-verify and the keyless start (AC 8, 9)

  Scenario: --skip-verify makes no vision call for a native step
    Given --skip-verify
    When a native step runs
    Then no vision call is made and the step's stdout entry has no visionVerify

  Scenario: --skip-verify still verifies a vision step
    Given --skip-verify and a vision step
    Then that step is located and verified as before

  Scenario: Without --skip-verify every native step is verified as at PR 2
    Given no --skip-verify
    Then every native step but capture makes its verify call

  Scenario: A keyless start
    Given --skip-verify, a scenario with no vision step and no key variable in the environment
    When `simman run` starts on a hosted provider
    Then it runs to the end and does not exit 2

  Scenario Outline: The missing-key error is unchanged
    Given no key variable in the environment and <case>
    When `simman run` starts on a hosted provider
    Then it exits 2 with the missing-key error

    Examples:
      | case                                 |
      | --skip-verify and a vision step      |
      | no --skip-verify                     |

  Scenario: A scenario file cannot turn --skip-verify on
    Given a config file or scenario that names skipVerify
    Then verification is not skipped

  # ---------------------------------------------------------------- file modes (SEC MIN-1)

  Scenario: The report and its images are private
    Given a caller umask of 022
    When `simman run --report <file>` writes its output
    Then <file>.steps has mode 0700 and the report file and each stored image have mode 0600

  Scenario: --report writes only the named file and its folder
    Given <file> or <file>.steps already exists
    Then the run is refused with exit code 2 before the browser starts

  # ---------------------------------------------------------------- PR 2 review leftovers

  Scenario Outline: Speculation rules inserted by other DOM routes are inert
    Given --allow-origin for origin A only
    When a page inserts a speculation rule set for origin B by <route>
    Then B receives no request

    Examples:
      | route                                                 |
      | replaceChildren                                        |
      | Range.insertNode                                       |
      | Range.surroundContents                                 |
      | text set on an empty speculationrules script           |
      | a text node appended to an empty speculationrules script |

  Scenario: A read-only run's own context blocks service workers
    Given --read-only
    When SimMan creates the browser context
    Then the context is created with serviceWorkers "block"

  Scenario: A page that never goes idle does not cost the idle timeout
    Given runActualFlow with an idle timeout of 1 s
    When the start page never goes network-idle
    Then the run waits at most that long for idle

  # ---------------------------------------------------------------- the pull request, the merge, the smoke run, the pin (AC 10-13, SEC MOD-3, MOD-7, MOD-8, MIN-5)

  Scenario: The PR branch's tests hold
    When `scripts/env.sh npm --prefix <worktree> test` runs on feat/report-evidence
    Then every test holds

  Scenario: The smoke run in look mode with no key
    Given the candidate SHA on integration/judge and a sandbox instance in look mode with data fixture
    When scenarios/ui-quality/smoke/simman-pr3-report-evidence.yaml runs with --read-only --skip-verify --report <file> --build-id <sha> and no key
    Then the exit code is 0
    And one viewport-sized image and one full-page image are written
    And the report names the candidate SHA as simman_sha and every page_origin is an instance origin
    And one settled ledger line of kind smoke with calls 0 is appended

  Scenario: The pin moves only after the tests and the smoke run
    Given a green npm test at the candidate and a succeeded smoke run
    Then one commit on feat/ui-quality-passes sets scenarios/ui-quality/simman.pin to the candidate
    And the candidate descends from the previous pin and is reachable from origin/integration/judge
    And package.json and package-lock.json are unchanged since c7d8643 in version, dependencies, files, bin and scripts

  Scenario: The public repository rules hold
    Given the PR branch, its commit messages and the PR title and body
    Then they hold no Ariadne screenshot, /pantheon path or vault entry name
    And the public check ran on each outgoing range and on the body file before each push and gh pr create
    And every push named its refspec in full and passed the pre-push hook
    And `git ls-remote --tags origin` lists v0.1.1 and v0.2.0 only, before and after each push
    And version in package.json is 0.2.0 on every commit
    And the PR text describes the changes, not a way to misuse the released version
