Feature: D22 and the motion contracts (motion grading, beta)
  Motion grading is a beta: off by default, outside the complexity score and outside ariadne check's
  findings, triage and gates. Its results live in two sibling artifacts with their own versions, Q5
  motion.json and Q6 motion-edges.json, and one config section that configHash leaves out.
  Tests: test/motion-contract.test.ts.

  Scenario: An unknown motion.json schema or kind is refused
    Given a motion.json with schema 2, or a kind other than "ariadne-quality-motion"
    When it is parsed
    Then the reader throws UnsupportedMotionError
    And the message names the file

  Scenario: An unknown motion-edges.json schema or kind is refused
    Given a motion-edges.json with schema 2, or a kind other than "ariadne-quality-motion-edges"
    When it is parsed
    Then the reader throws UnsupportedMotionEdgesError
    And the message names the file

  Scenario: Q5 and Q6 round trip, private and atomic
    Given a valid Q5 object and a valid Q6 object
    When each is written to a run folder and read back
    Then each read equals what was written
    And each file has mode 0600
    And no temp file is left beside it

  Scenario: An absent file means "motion not measured"
    Given a run folder with neither file
    When either reader is asked
    Then it returns null, not an error

  Scenario: The writer writes nothing its reader would refuse
    Given a Q5 object whose finding evidence holds a credential
    When it is written
    Then a MotionContractError is thrown
    And no file is written

  Scenario: Frame paths stay inside their probe's folder
    Given a probe frame path outside motion/<state>/<probe id>/, or not .png or .webp
    When the file is parsed
    Then it is refused

  Scenario: configHash leaves the motion section out
    Given a config with motion.enabled true and every other motion setting changed
    When configHash runs
    Then the hash equals the hash of the same config without the motion section
    And the pinned default hash is unchanged

  Scenario: An unknown motion key is refused
    Given a config with an unknown key under motion or motion.panel
    When it loads
    Then it is refused with "motion.<key> is not a setting (known: ...)"

  Scenario: The panel runs on the user's own key and limit
    Given motion.panel.keyEnv set to something that is not an environment variable name
    When the config loads
    Then it is refused without echoing the value
    And motion.panel.maxUsd has no default

  Scenario: D22 states the beta boundary
    Given docs/decisions.md
    When D22 is read
    Then it says motion grading is off by default
    And outside the complexity score
    And outside ariadne check's findings, triage and gates
    And that thresholds change only by an owner decision
