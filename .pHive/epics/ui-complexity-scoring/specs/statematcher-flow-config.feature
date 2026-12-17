Feature: StateMatcher, measure/priorities config and the crawler's live matching hook (C4)
  Live crawl pages and stored states are evaluated by one function, matches(m, p), over a
  MatchablePage. Config files are validated before any crawl. The crawler records the first state
  that satisfies each declared flow's `to`, read-only.

  # ---------- TextPattern ----------

  Scenario: an exact string pattern compares normalizeName on both sides
    Given the TextPattern "Step 2 of 3"
    When it is matched against the title "step 9 of 9"
    Then it matches
    And it does not match the title "Step 2"

  Scenario: a glob pattern matches any run of characters, case-insensitively
    Given the TextPattern "Step * of 3"
    Then it matches the heading "STEP 1 OF 3", and "Save*" matches "Save"
    And it does not match the heading "Stage 1 of 3"
    And the pattern "a.b (c)+" with a '*' treats '.', '(', ')' and '+' literally

  Scenario: a '*' in a crawled name is never a wildcard
    Given the subject name "Save * now"
    Then the exact pattern "Save now" matches it after literalText
    And literalText("a**b  c") is "a b c"

  Scenario: a route pattern is tested against the normalized route, lower-cased, without digit folding
    Given the route pattern "/settings/*"
    Then it matches the route "/settings/:id/billing"
    And the exact route pattern "/Settings/:id" matches "/settings/:id"
    And the route pattern "/v#" does not match the route "/v2"
    And a live page at "https://x.test/settings/123/billing" has route "/settings/:id/billing"

  Scenario: a regex pattern tests the un-normalized subject with flags defaulting to 'i'
    Given the TextPattern { re: "^Step \\d of 3$" }
    Then it matches the title "  step 2 of 3 " (trimmed, case-insensitive)
    And { re: "^Step 2", flags: "" } does not match "step 2"
    And { re: "^/v2/a$" } matches the route "/v2/a"

  Scenario: an invalid regex fails validation with the field path
    Given a measure config whose flows[0].to.title is { re: "(" }
    When validateMeasureConfig runs
    Then it throws ConfigError naming "flows[0].to.title"

  # ---------- StateMatcher ----------

  Scenario: every present field must match (AND)
    Given the matcher { route: "/wizard/*", heading: "Review" }
    Then a page on "/wizard/3" with heading "Review" matches
    And a page on "/wizard/3" with heading "Details" does not
    And a page on "/other" with heading "Review" does not

  Scenario: a matcher with no fields fails validation
    Given a flow whose `to` is {}
    Then validateMeasureConfig throws ConfigError naming "flows[0].to"

  Scenario: control matches any non-hidden control with the role and name
    Given the matcher { control: { role: "button", name: "Publish" } }
    Then a page with a visible button "Publish" matches
    And a page whose only "Publish" button is hidden does not
    And a page with a link "Publish" does not
    And { control: { name: "Publish" } } matches the link

  Scenario: the live page and the stored state give the same answer
    Given a RawPage and the State the crawler stores for it
    Then matchablePageFromRaw and matchablePageFromState are equal
    And every matcher gives the same result on both

  # ---------- config validation ----------

  Scenario Outline: invalid measure and priorities configs are refused with the field named
    Given a config with <defect>
    When it is validated
    Then a ConfigError names <field>

    Examples:
      | defect                                       | field              |
      | two flows with the id "checkout"             | flows[1].id        |
      | the flow id "Check_Out"                      | flows[0].id        |
      | a joined flow with 1 segment                 | flows[0].segments  |
      | a joined flow with seam "handoff"            | flows[0].seam      |
      | levelsK 0                                    | levelsK            |
      | presetFor without "custom"                   | presetFor.custom   |
      | a priorities rule with weight Infinity       | rules[0].weight    |
      | a priorities rule with weight "2"            | rules[0].weight    |

  # ---------- SEC MOD-9 ----------

  Scenario: a glob is matched in linear time
    Given a route glob with 8 '*' separated by 'a' and a 5,000-character route that does not match
    When matches() runs
    Then it returns false in under 50 ms

  Scenario: consecutive '*' collapse and more than 8 '*' are refused
    Then "a**b" matches exactly what "a*b" matches
    And a pattern with 9 '*' fails validation with code 'invalid-config'
    And a pattern with 9 '*' written as 18 doubled stars still counts as 9

  Scenario: regex patterns only come from tracked config files
    Then validateTextPattern({ re: "x" }, { allowRegex: false }) throws ConfigError
    And validateMeasureConfig accepts { re: "x" } (tracked file)
    And a regex with a nested quantifier such as "(a+)+$" is refused

  # ---------- loading ----------

  Scenario: no measure config next to the crawl config
    Given a crawl config file with no <target>.measure.json beside it and no --measure-config
    When loadConfig runs
    Then CrawlConfig.measureConfig is null
    And configHash is the same as before this story

  Scenario: a sibling measure config is loaded, validated and hashed
    Given configs/<target>.measure.json beside the crawl config
    When loadConfig runs
    Then CrawlConfig.measureConfig is that file's content
    And configHash changes when a flow changes
    And a --measure-config path overrides the sibling file
    And a measure config for another target is refused

  # ---------- live hook ----------

  Scenario: the crawler records the first state that satisfies each flow's `to`
    Given a crawl of the fixture wizard with a measure config whose flow "publish-campaign" has
      to { route: "/v2/campaigns/new/step-*", heading: "Review" }
    When the crawl finishes
    Then crawler.goalHits maps "publish-campaign" to the step-3 state id
    And a flow whose `to` matches nothing is absent from goalHits
    And Snapshot.measureConfigHash equals hashMeasureConfig(config)
    And the state discovery order equals the same crawl without a measure config

  Scenario: the crawl without a measure config is unchanged
    Given no measure config
    When the fixture is crawled
    Then Snapshot.measureConfigHash is null

  Scenario: crawl safety is unchanged with the hook on
    Given the fixture crawl with the live hook enabled
    Then Publish is mapped as an activated:false edge and never requested
    And the fixture request log shows only GET requests
