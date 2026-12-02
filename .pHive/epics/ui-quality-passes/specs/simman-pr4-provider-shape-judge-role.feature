Feature: SimMan PR 4, every adapter returns text, usage and model version; a judge role
  Every provider adapter returned a bare string and dropped the token counts and the model version the
  provider reported, so no run could say what it cost and a judging session could not tell when the model
  behind a name changed. Now every adapter, and askVision, returns { text, usage, model_version }; the engine
  reads `.text` in one place and adds each call's usage to the run's evidence sink; a `judge` role is resolved
  like grounding, verify and synth. The run report names the model of every role and carries total usage.
  Leftovers of the PR 3 review are folded in: three more speculation-rule routes, a wider control-character
  filter, URL redaction inside console text, a length cap on evidence URLs, and the key scrubbed from `why` and
  `actError`. The code lives in SimMan (public); the smoke run, the ledger line and the pin live in Ariadne.

  Background:
    Given SimMan at PR 3's branch (feat/report-evidence 281a421)
    And a faked fetch for every provider call (no network) and SimMan's own fixtures

  # ---------------------------------------------------------------- the return shape (AC 1)

  Scenario Outline: An adapter returns its text, the usage and the model version the provider reported
    Given a <provider> response with reply text, token counts and a model version
    When askVision resolves
    Then its value is { text, usage, model_version }
    And `text` is the string the adapter returned before this change
    And `usage` is { input_tokens, output_tokens } as the provider reported them (output includes thinking)
    And `model_version` is the version the provider reported

    Examples:
      | provider                       |
      | google                         |
      | anthropic                      |
      | openai                         |
      | mlx (local, OpenAI-compatible) |

  Scenario: A response with no usage and no model version
    Given a provider response that carries neither
    When askVision resolves
    Then `usage` is null and `model_version` is null, and `text` is still the reply

  # ---------------------------------------------------------------- the callers (AC 2)

  Scenario: Locate, verify and the plan synthesis read `.text`
    Given the new return shape
    When locate, verify and synthesize run against faked replies
    Then each parses the reply text, never a stringified object
    And every test that held on PR 3's branch holds, except the one test whose assertions AC 4 and AC 5 contradict

  # ---------------------------------------------------------------- the judge role (AC 3, SEC MAJ-3)

  Scenario: A judge block resolves its own provider, model and settings
    Given a config file with a `judge` block (provider anthropic, model, temperature, thinking)
    When providers are resolved
    Then the `judge` role has that provider and model, separate from grounding, verify and synth
    And its temperature and thinking apply to it only

  Scenario: The judge role follows the fixed-host rule
    Given a config whose `judge` block gives a hosted provider an `endpoint`
    When providers are resolved
    Then the config is rejected before any call
    And a call for the judge role sends the key in a header only, to the provider's fixed https host, with no query string

  Scenario: `simman run` does not ask for a judge key
    Given a judge role on a hosted provider with no key in the environment, and a local grounding and verify
    When `simman run` starts
    Then it does not fail on the judge role's key

  # ---------------------------------------------------------------- the run report (AC 4, 5)

  Scenario: The report names the model for every role and no key
    Given a canary value in every key variable and in the config
    When a run with --report writes its report
    Then `models` names grounding, verify, synth and judge
    And the canary is in no output, file or report

  Scenario: The report carries the run's total usage
    Given a run whose vision calls report tokens, and one whose reply has none
    When the report is written
    Then `usage` is { calls, input_tokens, output_tokens }, summed over every provider call of the run
    And a call with no usage is counted in `calls` and adds no tokens
    And stdout is unchanged

  # ---------------------------------------------------------------- PR 3 review leftovers

  Scenario: Speculation rules stay off on three more routes (real Chromium)
    Given --read-only and --allow-origin with one listed origin
    When a page inserts rules by document.write while parsing, by document.write after document.open, and by Text.splitText on a script whose type was set after insertion
    Then no prefetch or prerender reaches the unlisted origin
    And under --allow-origin document.write and document.writeln refuse

  Scenario: Invisible format characters leave console text
    Given console text with tag characters, U+2028, U+2029, variation selectors, U+00AD, U+061C and U+180E
    When it is kept as evidence
    Then none of those characters remains

  Scenario: Query values and credentials leave console text
    Given console text with a URL whose path holds ( ) [ ] ' before its query, a URL followed by a non-breaking space, a scheme-relative //h/?q=, and an unparseable URL with credentials
    When it is kept as evidence
    Then no query value and no credential remains

  Scenario: Evidence URLs are bounded
    Given failed and blocked requests with very long URLs
    When they are kept as evidence and written to the report
    Then each URL is at most 2,048 characters

  Scenario: A key echoed by a provider error or a model reply never reaches stdout
    Given a provider error message or a model reply that holds the key, or an 8-character piece of it
    When the step's `why` or `actError` is written
    Then the key and every 8-character piece of it are replaced

  # ---------------------------------------------------------------- Ariadne: the reader and the smoke run (AC 7, 8, C17)

  Scenario: The smoke runner reads the run report exactly
    Given a run report
    When simman-smoke.ts checks it
    Then the top-level and step key sets must be exactly C5's (usage optional, with exactly calls, input_tokens and output_tokens)
    And each step's screenshot is null or `<report name>.steps/NN.png`

  Scenario: The PR 4 smoke run measures its tokens
    Given the candidate SHA on the integration branch and a look instance with data fixture
    When scenarios/ui-quality/smoke/simman-pr4-provider-shape-judge-role.yaml (a goto, one vision step, a capture) runs with --read-only --report --build-id
    Then the exit code is 0 and the report's usage is non-zero
    And the host ledger holds a reserved line and then a settled line of kind smoke with the measured tokens and estimated false
    And only then does one commit move scenarios/ui-quality/simman.pin to the candidate

  # ---------------------------------------------------------------- the public repository (AC 9, SEC MOD-3, MOD-7, MOD-8, MIN-5)

  Scenario: Nothing Ariadne reaches the public repository and no tag is pushed
    Given the PR branch, its commits and the PR title and body
    When simman-public-check.ts runs on each outgoing range and on the body file before each push and gh pr create
    Then it exits 0, and nothing is sent when it does not
    And version stays 0.2.0 on every commit, every push names its full refspec and passes the hook
    And git ls-remote --tags origin lists v0.1.1 and v0.2.0 only, before and after each push
