# Story: check-live-rules (epic ui-quality-passes, decision 32 ruling 2)
# `ariadne check` uses quality-facts.json (contract Q2) and State.styles, contrastSamples and audits when a run has
# them, and writes the same findings.json (Q1) with facts "stored+live". No browser, no network, no model call.
#
# Test home: test/quality-live-rules.test.ts (fixture graphs with facts). The before-and-after count on a sandbox
# self-crawl is in the story's test record.

Feature: Facts decide what stored data could not

  Scenario: a run with facts
    Given a run folder with graph.json and quality-facts.json
    When `ariadne check` runs
    Then findings.json says facts "stored+live"
    And the undecided counts label, inline, heading-level and screenshot are gone for the states the facts cover
    And the rules that need no facts write what they wrote before
  Scenario: a run without facts is byte-identical to check-stored-rules
    Given the same run folder without quality-facts.json
    Then findings.json says facts "stored", keeps the stored rules_version and equals the recorded bytes
  Scenario: a state or control the facts do not cover
    Then its stored form is used, undecided counts included
  Scenario Outline: a facts file that cannot be used is refused and nothing is written
    Given quality-facts.json with <problem>
    Then the exit code is 1 and the message names the file
    Examples:
      | problem                    |
      | schema 2                   |
      | another kind               |
      | another run's id           |
      | a missing required field   |
      | text that is not JSON      |
      | a symbolic link            |
  Scenario: the same run gives the same bytes
    When the check runs twice
    Then the two files are byte-identical

Feature: The live rules

  Scenario Outline: clipped-text (decisive)
    Given a clipped element with truncation <truncation>, title <title>, in a scroller <scroller>, on a <member> member
    Then the result is <result>
    Examples:
      | truncation | title | scroller | member  | result                         |
      | none       | no    | no       | desktop | major clipped-text             |
      | none       | yes   | no       | desktop | major clipped-text             |
      | ellipsis   | no    | no       | desktop | major clipped-text             |
      | ellipsis   | yes   | no       | desktop | nothing                        |
      | ellipsis   | yes   | no       | 720 px  | major clipped-text             |
      | line-clamp | any   | no       | any     | minor designed-truncation      |
      | any        | any   | yes      | any     | excluded, reason inner-scroller |
  Scenario: two clipped elements in one state are two findings with their own ids

  Scenario: overlap is never decisive
    Given two controls whose visible boxes meet by 20% or more of the smaller and are not nested
    Then a minor judge-confirms flag overlap is written
    And when exactly one of them is fixed or sticky, the flag is fixed-overlay
  Scenario Outline: overlap exclusions
    Given two controls whose stored boxes overlap and <fact>
    Then no flag is written and excluded[] gives <reason>
    Examples:
      | fact                                                  | reason         |
      | one has no visible box                                | no-visible-box |
      | the hit test says neither is on top                   | not-on-top     |
      | their visible parts meet by less than 20%             | clipped        |
      | one's visible box is beside the viewport              | off-canvas     |
  Scenario: an unknown hit test (below the fold) excludes nothing

  Scenario: edge-overflow (judge-confirms)
    Given a control whose visible box runs more than 1 px past the right edge
    Then an edge-overflow flag is written
    And a control with no visible box or clipped by an ancestor gives none, and is listed in excluded[]
    And 1 px past, or past the left edge, gives nothing

  Scenario: target-size (decisive)
    Given a control under 24 px in either dimension
    Then a major finding is written
    And an inline link in a sentence gives none on desktop, and on a touch member a minor finding only under 24 px
    And a native checkbox or radio whose label is 24 px or more both ways gives none
    And on a touch member a standalone target under 44 px is minor
  Scenario: the signed-in sample's classes
    Given short text links in sentences, labelled checkboxes and 3 icon buttons
    Then only the 3 icon buttons are reported

  Scenario: text-size (decisive, minor)
    Given a control or a StyleSample size under 12 px
    Then a finding is written, and none at 12 px or at a size of 0
    And on a touch member a text field under 16 px is a finding; a checkbox, a button or a desktop field is not

  Scenario: contrast (decisive, major) and contrast-review (judge-confirms)
    Given axe color-contrast violations and needs-review samples
    Then each violation is a major contrast finding with its box and ratio
    And the needs-review samples are one contrast-review flag per state with their boxes
    And a disabled control gives neither
    And a state whose axe step failed or never ran is undecided (axe)

  Scenario: chrome-no-main
    Given landmarks but no main
    Then a first h1 whose top is over 0.40 of the viewport height is a judge-confirms flag with the figure and the box
    And a first h1 at 0.40 or above gives none
    And with no h1 the flag says so

  Scenario: page-overflow from the document
    Given a document whose scrollWidth is more than 1 px over the narrower of its client width and the viewport
    Then a major finding is written with or without a screenshot, and a non-HTML route is excluded

Feature: Constants and security

  Scenario: C9 pins
    Then 0.75 rem, 16 px, 24 px, 44 px and 0.40 are named constants equal to scenarios/ui-quality/thresholds.yaml
         and documented in docs/quality.md
  Scenario: no network, no browser
    Given fetch, http, https, net, tls and child_process stubbed to throw
    Then the check of a run with facts completes
  Scenario: nothing private in a finding
    Given controls named by an address, a URL with a query and a URL with a fragment
    Then their findings carry pseudonyms, and no address, query text or fragment is in findings.json
    And a cookie name still refuses the run
