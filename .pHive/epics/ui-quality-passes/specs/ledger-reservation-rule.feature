Feature: A judge session reserves images x 1.5 x the measured cost per image (planner decision 32, ruling 4)
  The owner rejected the per-call worst case (USD 1.20 per image at five asks). From this story a judge session
  reserves images x 1.5 x cost_per_image_usd (judge-settings.yaml, scaled by asks / the settings' asks) and stops
  itself, resumably, at its own reservation. The ceiling stays USD 100, the ledger stays the authority, the in-session
  meter and decision 31's failure stops stay. The one-run label moves from flayr-judge-once to flayr-full.

  Background:
    Given scenarios/ui-quality/judge-settings.yaml with cost_per_image_usd 0.055717 and asks 5
    And scenarios/ui-quality/spend-limits.json with ceiling_usd 100 and max_cost_per_call_usd 0.06
    And only fake providers and temporary ledgers (no key, no network)

  Scenario Outline: every judge mode reserves by the new rule
    When a <mode> session of N images asks to reserve at 5 asks
    Then its reserved line's usd is round6(N x 1.5 x 0.055717)
    And its calls field still names the worst-case calls (N x asks x 4)
    And the line is estimated (no token counts) with 0 < usd <= calls x max_cost_per_call_usd
    Examples:
      | mode |
      | walk |
      | set  |
      | view |
      | tile |

  Scenario: fewer asks scale the reservation
    When a set-mode probe of N images asks to reserve at k < 5 asks
    Then its reserved line's usd is round6(N x 1.5 x 0.055717 x k / 5)

  Scenario: no measured cost, no session
    Given a settings file whose cost_per_image_usd is null, 0 or negative
    When a walk, set, view or tile session starts
    Then it is refused before any key is resolved and no ledger line is written

  Scenario: proof mode, model listings and SimMan smoke runs keep the worst case
    When a proof session, a model listing or a smoke run reserves
    Then its usd is calls x max_cost_per_call_usd, as before

  Scenario: the 565 and 1,060 pair against the committed ledger total
    Given a ledger at USD 11.476928
    When a session of 565 images asks to reserve
    Then the ledger accepts it at USD 47.22
    When a session of 1,060 images asks to reserve
    Then the ledger refuses it over-ceiling (USD 88.59 would take the total to USD 100.07)
    And 1,059 images is the largest session that can reserve

  Scenario: a session stops itself at its own reservation
    Given a fake provider that costs 2 x the measured figure per image
    When the session's spend by the measured rate plus one image at the measured rate would pass its reservation
    Then it stops before the next invocation with exit 4 and stop rule reservation-reached
    And it settles what it metered
    And it never writes a second reservation for itself

  Scenario: the self-stop counts a call with no priced usage at the measured per-call figure (orchestrator ruling 1)
    Given a 10-image walk session whose second image fails every attempt
    Then the self-stop counts the failed invocation's 20 calls at cost_per_image_usd / 5 each (no x 1.5)
    And the session runs to the end with the failed cells unscored and no reservation-reached stop
    And the ledger and session.json still record the failure at the worst case (20 calls x USD 0.06)

  Scenario: a set run of another model keeps the worst-case reservation (orchestrator ruling 2)
    When a set run names a provider or model other than the settings' judge model (or none, so SimMan's default)
    Then its reservation is images x asks x 4 x max_cost_per_call_usd, as before
    And a set run of the settings' judge model reserves by the new rule

  Scenario: a tile session resumes after the self-stop under a new reservation
    Given a tile session that stopped at reservation-reached
    When it is resumed
    Then the resumed run reserves round6(remaining images x 1.5 x 0.055717) and judges only the images still to judge

  Scenario: the ceiling meter is unchanged
    Given a ledger whose sum plus the session's spend plus the next invocation's worst case (asks x 4 x max) would pass the ceiling
    Then the session stops before that invocation with exit 5, as before

  Scenario: decision 31's failure stops are unchanged
    When failed invocations reach the gate's failure allowance, or three in a row fail
    Then a tile session stops resumably with failure-stop, as before
    And the gate figures are recomputed: reservation_usd = images x 1.5 x the per-image cost; projection_usd and max_beyond_projection_usd keep their meaning

  Scenario: a settlement may pass the reservation by one invocation, never more
    When a tile session settles a measured part and a worst-case part
    Then settleSplit accepts a total up to the reservation plus one invocation's worst case, and refuses above it

  Scenario: the one-run label moves to flayr-full
    Then ONE_RUN_STORIES is ['flayr-full']
    And a reservation labelled flayr-judge-once is refused with "superseded by flayr-full (planner decision 32)"
    And a reservation labelled flayr-full without the tile-mode guard is refused one-run-story

  Scenario: the owner's files are untouched
    Then spend-limits.json, judge-settings.yaml and docs/ui-quality/spend-ledger.jsonl are unchanged in git diff
