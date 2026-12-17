Feature: SimMan PR 7: personas at run time
  `simman run --persona <file>` reads a persona (contract C3) with the validator `simman judge --persona` has used
  since PR 5 and takes the browser's device and, when the file names one, its signed-in state from it. The order is
  one and documented: explicit flag, then persona, then config file, then VIEWPORT_W/VIEWPORT_H, then 1280x800.
  The persona enters a judge prompt as a header only. Unit tests use the fake browser harness; the smoke run uses
  a fixture sandbox instance in `look` mode and no key.

  Background:
    Given a scenario that SimMan can run
    And a persona file valid under C3

  # Loading (AC 1)
  Scenario: a valid persona is loaded with the judge's validator
    When `simman run <scenario> --persona <file>` runs
    Then the file is read by loadPersonaFile of engine/judge.mjs, the same function `simman judge --persona` uses
    And engine/persona.mjs defines no schema of its own

  Scenario Outline: a persona that breaks C3 exits 2 before any browser starts
    Given a persona file <fault>
    When `simman run <scenario> --persona <file>` runs
    Then the exit code is 2
    And stderr names the file and <named>
    And no browser was launched
    Examples:
      | fault                                   | named              |
      | that does not exist                     | cannot read        |
      | with schema 2                           | schema             |
      | with an unknown key `condition`         | condition          |
      | with device "390x844@0"                 | device             |
      | with storage_state 7                    | storage_state      |
      | that is not YAML                        | not valid YAML     |

  Scenario: --persona belongs to `simman run` only
    When `simman synthesize ... --persona <file>` runs
    Then the exit code is 2 and stderr says --persona is for `simman run`

  # Precedence (AC 2, 3)
  Scenario: the persona's device beats the config file's
    Given a config file with device "360x780@2,touch" and a persona with device "390x844@2,touch"
    When a run starts with --persona and no --device
    Then the browser context is 390x844 at scale 2 with touch
    And the run report's device is "390x844@2,touch"

  Scenario: an explicit --device beats the persona
    Given the same config file and persona
    When a run starts with --persona and --device "1440x900"
    Then the browser context is 1440x900 at scale 1 without touch

  Scenario: a persona with no device leaves the config, then the environment, then the default
    Given a persona with no device (or device null)
    Then the config file's device is used when it has one
    And otherwise VIEWPORT_W/VIEWPORT_H, and otherwise 1280x800

  Scenario: the same order holds for the signed-in state
    Given a config file whose storageState names one file and a persona whose storage_state names another
    When a run starts with --persona and no --storage-state
    Then the browser context loads the persona's file
    When a run starts with --persona and --storage-state <third file>
    Then the browser context loads the third file
    And only the selected file is read; a state file's cookies and tokens reach no report, stdout, stderr or capture

  Scenario: a relative storage_state is read from the persona file's folder
    Given a persona with storage_state "state.json" beside it
    When the run is started from another working directory
    Then the browser context loads <persona folder>/state.json
    And a missing or invalid state file exits 2 naming its path, before any browser starts

  Scenario: docs/judge.md states the order
    When its section on the persona at run time is read
    Then it states: explicit flag, then persona, then config file, then VIEWPORT_W/VIEWPORT_H, then 1280x800

  # The prompt (AC 4)
  Scenario: the persona is a header only
    Given two different personas and one rubric
    When the prompt is built for each with the same criteria, view and context
    Then each persona's text appears only in the USER header
    And the text from the SCREEN line to the end is byte-identical between the two prompts
    And the criterion questions, notes and anchors are byte-identical

  # The public example (AC 5)
  Scenario: the public example persona
    When scenarios/example-persona.yaml is read with loadPersonaFile
    Then it is valid under C3
    And its tasks name the view of SimMan's own example scenario (scenarios/example.yaml)
    And its storage_state is null
    And it holds no Ariadne view id, persona text, path, host, port or vault name

  # Leftovers of the PR 6 review
  Scenario: a look's folder swapped for a link during the look
    Given a look with three stops
    And while stop 1 settles, the look's folder is renamed and a link to another folder is put in its place
    When the look writes image 1
    Then the file created through the link is removed, nothing is written into it, and the step fails
    And the other folder holds no file afterwards

  Scenario: a look's folder replaced by another real folder during the look
    Given the folder renamed and a new folder made at its path while a stop settles
    Then the next write fails the step (the folder's device and inode changed) and leaves no file in the new folder

  Scenario: a look's folder must be private
    Given an existing look folder that group or others can write, or that another user owns
    Then the look fails before the first image and writes nothing

  Scenario: settle is bounded in Node
    Given a page whose requestAnimationFrame never calls back
    When a look or a capture settles
    Then settle returns after its Node-side limit and the step goes on

  Scenario: a look records each stop's scroll position
    When a look stores its images
    Then its step entry lists { top, scrollHeight, clientHeight } per stop, numbers or null

  Scenario: judge usage first calls are bounded by the report
    Given a judge report whose cells hold valid scores in 5 asks and whose usage says calls 1 and retries 19
    Then usageProblem refuses it (first attempts fewer than the asks with a valid score)
    And a report whose calls exceed --asks is refused
    And judge-session and the smoke's judge step settle such a report at the worst case

  # The smoke run (AC 7, 8, SEC)
  Scenario: the PR 7 smoke run with a phone persona and no --device
    Given the candidate SHA on integration/judge and a sandbox instance in `look` mode with data fixture
    When simman-smoke.ts runs scenarios/ui-quality/smoke/simman-pr7-personas.yaml with --persona <phone persona>
    Then `simman run` gets --persona, --read-only, --skip-verify, --report and no --device
    And it exits 0, the run report's device is the persona's device "390x844@2,touch"
    And the viewport capture is 780x1688
    And one settled ledger line of kind smoke with calls 0 is appended
    And only then the pin is written

  Scenario: [SEC MOD-4] a persona's storage state in a wrapper
    Given a persona whose storage_state is not null
    Then the scenario lint fails for it when it is committed under scenarios/ui-quality/
    And simman-smoke.ts refuses it before SimMan starts when the path resolves outside the instance folder
    And this story's smoke persona and scenarios/example-persona.yaml name no storage-state file

  Scenario: [SEC MOD-7, MOD-8] the public repository
    Given each push and the PR text of this story
    Then the public check ran on the exact range or body file first, every refspec was HEAD:refs/heads/<branch>,
      version is 0.2.0 on every commit, and the remote tag list is unchanged (v0.1.1 and v0.2.0)
