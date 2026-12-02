# Story simman-pr1-provider-fix (epic ui-quality-passes, step 2).
# Written from the story's acceptance criteria before implementation. AC numbers follow their order in
# stories/simman-pr1-provider-fix.yaml. "simman:" paths are in the SimMan worktree (branch
# feat/provider-defaults, cut from main at c7d8643); bare paths are in Ariadne.
# Tests: simman:cli/__tests__/config.test.mjs, simman:cli/__tests__/doctor.test.mjs,
# simman:engine/__tests__/providers.test.mjs.
Feature: SimMan PR 1: a default model per provider, a provider-aware doctor, more output tokens, per-role temperature and thinking
  Each hosted provider asks for its own model, the doctor knows every key variable and prints none of
  their values, no adapter starves its answer at 300 tokens, and temperature and thinking reach a
  request only when a role sets them.

  # ---------- AC1: the model per provider ----------
  Scenario Outline: With no config file, a hosted provider resolves to its own model
    Given no config file
    When providers are resolved with "--provider <provider>"
    Then the grounding, verify and synth models are each "<model>"
    And none of them names a Gemini model when the provider is not Google

    Examples:
      | provider  | model             |
      | anthropic | claude-sonnet-4-6 |
      | openai    | gpt-4o            |
      | google    | gemini-2.5-flash  |

  Scenario: With no --provider the default is unchanged
    Given no config file and no flags
    When providers are resolved
    Then every role is provider google with model gemini-2.5-flash, thinkingBudget 0 and maxTokens 2048

  # ---------- AC2: the doctor ----------
  Scenario: The doctor names every key variable and prints no value
    Given GEMINI_API_KEY, GOOGLE_API_KEY, GOOGLE_GENERATIVE_AI_API_KEY, OPENAI_API_KEY and ANTHROPIC_API_KEY each set to a distinct marker string
    When "simman doctor" prints its provider check
    Then the output names all five variables
    And no marker string appears anywhere in the output

  Scenario: The doctor passes on a key for any hosted provider
    Given only ANTHROPIC_API_KEY is set (or only OPENAI_API_KEY)
    When the provider check runs
    Then its status is ok and its detail names the variable that is set, by name

  Scenario: With no key the failure names all five variables
    Given no key variable is set
    When the provider check runs
    Then its status is fail and its detail names all five variables
    And with --local it is skipped

  # ---------- AC3: the output-token default ----------
  Scenario Outline: An adapter called with no maxTokens asks for at least 2048 output tokens
    Given a faked fetch that captures the request
    When askVision is called for "<provider>" with no maxTokens
    Then the request body's "<field>" is at least 2048

    Examples:
      | provider  | field                                  |
      | google    | generationConfig.maxOutputTokens       |
      | anthropic | max_tokens                             |
      | openai    | max_completion_tokens                  |
      | mlx       | max_tokens                             |

  # ---------- AC4: temperature and thinking per role ----------
  Scenario: A role's temperature and thinking reach that role's request only
    Given a config file whose verify block sets temperature 0 and thinking 0, and whose grounding block sets neither
    When providers are resolved and each role's request is built
    Then the verify request carries temperature 0 and the provider's thinking field
    And the grounding request carries neither

  Scenario Outline: An unset temperature or thinking is absent from the request body
    Given a faked fetch that captures the request
    When askVision is called for "<provider>" with no temperature and no thinking
    Then the body has no temperature field (not 0, not null)
    And the body has no thinking field

    Examples:
      | provider  |
      | google    |
      | anthropic |
      | openai    |
      | mlx       |

  Scenario: Thinking takes the provider's own form
    Given thinking set on a role
    Then Google sends generationConfig.thinkingConfig (a number as thinkingBudget, a level as thinkingLevel)
    And Anthropic sends thinking {type: disabled} for 0 and {type: enabled, budget_tokens: n} for n > 0
    And OpenAI sends reasoning_effort for a level
    And a value of the wrong form for the provider, or thinking on a local provider, is refused by the config before any call

  Scenario: The engine's role resolver carries the settings through
    Given engine options with a verify block holding maxTokens, thinkingBudget, temperature and thinking
    When resolveProviderConfig resolves the verify role
    Then all four reach the resolved config, and the grounding role gets none of them

  # ---------- AC5: the tests ----------
  Scenario: The full SimMan suite holds on the PR branch
    Given the PR branch with dependencies installed by "npm ci --ignore-scripts"
    When "scripts/env.sh npm --prefix <worktree> test" runs
    Then every test passes, including those that held at c7d8643 in the three test files

  # ---------- SEC MAJ-3: fixed hosts, key in a header ----------
  Scenario Outline: A hosted adapter sends its key only in a header, to its fixed host
    Given a faked fetch and a stand-in key
    When askVision is called for "<provider>", even with an endpoint in its config and SIMMAN_MLX_URL set
    Then the URL is https://<host>/... with no query string
    And the stand-in key appears in exactly one request header and nowhere in the URL or body

    Examples:
      | provider  | host                              |
      | google    | generativelanguage.googleapis.com |
      | anthropic | api.anthropic.com                 |
      | openai    | api.openai.com                    |

  Scenario: A config that gives a hosted provider an endpoint is rejected before any call
    Given a config file whose verify block is provider anthropic with an endpoint
    When providers are resolved
    Then it throws CONFIG_INVALID and no request is made

  # ---------- Sanitised HTTP error ----------
  Scenario: An HTTP error names the status and a short provider error type, never the body
    Given a faked fetch that answers 400 with a provider error body that also echoes the stand-in key
    When an adapter is called
    Then the error text holds the provider, the status and the provider's error type or code
    And it holds neither the stand-in key nor the body's message

  # ---------- AC6, AC7: smoke run and pin ----------
  Scenario: The smoke run holds for each provider the proof found working
    Given the candidate SHA on integration/judge (a merge commit of the PR branch) and a sandbox instance in look mode with data fixture
    When scripts/ui-quality/simman-smoke.ts runs scenarios/ui-quality/smoke/simman-pr1-provider-fix.yaml for Google
    Then it exits 0, a settled ledger line of kind smoke with estimated true is appended to the host ledger
    And docs/ui-quality/spend-ledger.jsonl is rewritten as its copy
    And scenarios/ui-quality/simman.pin holds the candidate SHA

  Scenario: The integration branch is only added to
    Given integration/judge on the remote
    When the PR branch is merged into it
    Then the push is a merge commit and a plain fast-forward push of HEAD:refs/heads/integration/judge
    And the pin is a descendant of the previous pin c81d15e

  # ---------- AC8, AC9, SEC MOD-7, MOD-8, MIN-5: the public repository ----------
  Scenario: The PR is open against main and is first in the stack
    When the story is integrated
    Then a PR from feat/provider-defaults to main is open in firefly-events/simman

  Scenario: Nothing private reaches the public repository and no tag is pushed
    Given the PR branch, its commit messages and the PR title and body
    When the public check runs on the outgoing range before each push and on the body file before gh pr create
    Then it exits 0, and nothing is sent otherwise
    And "git ls-remote --tags origin" lists exactly v0.1.1 and v0.2.0 before and after each push
    And package.json version is 0.2.0 on every commit, and dependencies, files, bin and scripts are unchanged

  # ---------- SEC MOD-2 ----------
  Scenario: The keyed smoke scenario only loads and captures
    Given scenarios/ui-quality/smoke/simman-pr1-provider-fix.yaml
    Then it holds only a goto with a relative path and a capture
    And the story report states that the browser held the key during the run
