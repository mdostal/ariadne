Feature: SimMan PR 6: a look step with scroll stops, and colour-scheme emulation
  A `look` act stores one viewport-sized image per scroll stop, named by the stop's index, and may judge each
  image with PR 5's judge. `--color-scheme light|dark` emulates the scheme in the browser context. The grade
  advises: no judge result reaches a step's pass, `flowPassed` or the exit code. Unit tests use a fake page and a
  fake provider; the smoke run uses a fixture sandbox instance and no key.

  Background:
    Given a scenario with a `goto` and a `look` step
    And a captures directory given with --captures

  # Authoring and validation
  Scenario: a look compiles to a native act
    When the step is `do: { look: states, stops: [0, 0.5, 1] }`
    Then the overlay step is { how: native, act: look, args: { name: states, stops: [0, 0.5, 1] } }
    And the engine's validator accepts it

  Scenario Outline: malformed looks are refused when the scenario is loaded
    When the step is `do: <do>`
    Then loading fails with SCENARIO_INVALID naming <what>
    Examples:
      | do                                                        | what                  |
      | { look: states }                                          | stops                 |
      | { look: states, stops: [] }                               | stops                 |
      | { look: states, stops: [1.5] }                            | a stop from 0 to 1    |
      | { look: states, stops: [-0.1] }                           | a stop from 0 to 1    |
      | { look: states, stops: ["0.5"] }                          | a stop from 0 to 1    |
      | { look: "../x", stops: [0] }                              | the name              |
      | { look: states, stops: [0], rubric: r.yaml }              | rubric and persona    |
      | { look: states, stops: [0], persona: p.yaml }             | rubric and persona    |
      | { look: states, stops: [0], rubric: r, persona: p }       | view and page_state   |
      | { look: states, stops: [0], view: home }                  | rubric and persona    |

  Scenario: a look is not a setup primitive
    When an overlay step's setup holds a look
    Then the validator refuses it

  # Scroll stops and images (AC 1, 4)
  Scenario: one viewport image per stop, at the stop's scroll position, named by index
    Given a page whose scrollHeight is 3000 and clientHeight is 800
    When a look with stops [0, 0.5, 1] runs
    Then the scrolling element is scrolled to 0, 1100 and 2200 in turn
    And the engine's settle runs after each scroll and before each screenshot
    And each screenshot is taken with fullPage false
    And <captures>/states/0.png, 1.png and 2.png are written, each the viewport's size
    And no file is named by a fraction

  Scenario: the viewport size is unchanged by a look
    When any look runs
    Then setViewportSize is never called
    And the viewport size after the step equals the size before it

  Scenario: a look's image files are created, never overwritten
    Given <captures>/states/1.png already exists (or is a symbolic link)
    When the look runs
    Then the step fails and the existing file is unchanged

  # Judging (AC 2, 3)
  Scenario: a storing look makes no provider call and needs no key
    Given a look with no rubric and no persona
    When `simman run` runs with --skip-verify and no key in the environment
    Then it exits 0, the images are stored, and no provider call is made

  Scenario: a judging look calls the judge once per stored image
    Given a look with a rubric, a persona, a view and a page_state
    When the step runs with a fake provider
    Then the judge is called on each image with context.scroll_stop set to the stop's index
    And one judge report (C4) is written per stop, beside its image, as <index>.judge.json (mode 0600)
    And the report's images[0].path is <name>/<index>.png
    And each provider call is counted in the run's usage

  Scenario: a judging look needs the judge role's key, and only then
    Given a judging look and no judge key in the environment
    When `simman run --skip-verify` starts
    Then it exits 2 naming the judge role, before any browser starts
    And a storing look under the same flags asks for no key

  Scenario Outline: no judge result changes the run's result
    Given a judging look whose fake judge <behaves>
    When the run ends
    Then every step's pass, flowPassed and the exit code equal those of the same run without the judge
    Examples:
      | behaves                         |
      | scores every criterion 1        |
      | leaves every cell unscored      |
      | fails every call (HTTP 500)     |
      | is given an unreadable rubric   |

  Scenario: a look is never sent to the vision verifier
    When a look step runs without --skip-verify
    Then no verify call is made for it, and it passes when its images were written

  # Colour scheme (AC 5)
  Scenario Outline: --color-scheme emulates the scheme in the browser context
    When `simman run` is given --color-scheme <scheme>
    Then the browser context is created with colorScheme <scheme>
    Examples:
      | scheme |
      | light  |
      | dark   |

  Scenario: any other value exits 2 naming the flag
    When `simman run` is given --color-scheme blue
    Then it exits 2 with an error naming --color-scheme, before any browser starts

  Scenario: no flag leaves the context as on PR 5's branch
    When `simman run` has no --color-scheme
    Then the context options hold no colorScheme

  # The suite (AC 6)
  Scenario: every test holds on the PR branch
    When `scripts/env.sh npm --prefix <worktree> test` runs
    Then every test passes, scenario.test.mjs and bindings.test.mjs included

  # Smoke run and pin (AC 7, 8; C17)
  Scenario: the smoke run stores six images with no key
    Given the candidate SHA on integration/judge and a fixture sandbox instance in look mode
    When simman-smoke.ts runs scenarios/ui-quality/smoke/simman-pr6-look-step.yaml with --color-scheme light and --color-scheme dark
    Then each `simman run` gets --read-only, --skip-verify and --color-scheme, holds no key and exits 0
    And three viewport-sized images per scheme are stored (six), the three of each scheme pairwise different
    And one settled ledger line of kind smoke with calls 0 is appended
    And only then the pin is written; one commit on feat/ui-quality-passes moves it

  Scenario: the smoke lint refuses a judging look
    When a scenario-folder look names a rubric or a persona
    Then the scenario lint refuses it (a look run holds no key; judging comes later, on stored images)

  # Public repository (AC 9 to 14)
  Scenario: nothing Ariadne-specific reaches the public repository
    When the PR branch, its commit messages and the PR title and body are searched
    Then there is no Ariadne screenshot, no /pantheon path and no vault entry name
    And the public check ran on each outgoing range and on the body file before each push and `gh pr create`
    And `git ls-remote --tags origin` lists v0.1.1 and v0.2.0 only, before and after each push
    And version in package.json is 0.2.0 on every commit, and package.json and package-lock.json are unchanged
    And the new pin descends from the previous pin and is on origin/integration/judge after a fetch
