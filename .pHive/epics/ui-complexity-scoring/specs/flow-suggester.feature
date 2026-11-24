# flow-suggester: five deterministic rules propose candidate flows during every crawl (C6 Suggestion,
# SuggestionsFile, SuggestRule in src/measure/suggest.ts); the crawler is the single writer of
# runs/<id>/suggestions.json. Tests: test/suggest.test.ts (pure rules, ids, merge, score, SEC MOD-9)
# and test/crawler.test.ts (fixture crawls of the v2 app: rules fire, viewports, resume, request-log
# parity, soft navigation, file shape, betweenness cadence).
#
# The suggester is a pure function over captured State/RawPage data, called after addState. It never
# presses, types or navigates, never writes the overlay, and never writes a tracked file.

Feature: rule-based flow suggestions written by the crawler

  Background:
    Given the local fixture app (no network)
    And ARIADNE_HOME and the runs root are under /pantheon

  # AC1
  Scenario: each rule fires on its planted page
    When a bounded crawl of the v2 hub (more than 25 states) runs with the suggester on
    Then a 'verb' suggestion has to {control: {role: 'button', name: 'New campaign'}} with evidence on /v2/campaigns
    And a 'verb' suggestion has to {control: {name: 'Add recipients'}} with evidence on the wizard's last step
    And a 'form-submit' suggestion has to {control: {role: 'button', name: 'Save settings'}} with evidence on /v2/settings
    And a 'wizard' suggestion has to {control: {role: 'button', name: 'Publish'}} with evidence on /v2/campaigns/new/step-3 ("Step 3 of 3")
    And a 'create-dialog' suggestion has to {dialog: 'Create campaign'} with evidence on the dialog state of /v2/campaigns
    And a 'betweenness-entry' suggestion has evidence on the hub /v2 and to {route: <an unexplored state's route>} whose route prefix differs from the hub's

  # AC2
  Scenario: two rules on one target collapse into one suggestion
    Given the wizard's last step has a Publish submit inside a form
    When the wizard rule and the form-submit rule both fire on it
    Then there is one suggestion with that id, with a 'wizard' and a 'form-submit' evidence entry
    And its score is 5 + 3 + (2 - 1)

  Scenario: evidence is capped at 5 entries in first-seen order
    Given one suggestion merged with 7 distinct evidence entries
    Then it holds the first 5, in the order they were seen, and keeps its firstSeenAt

  # AC3
  Scenario: ids are stable across viewports
    When the same v2 crawl runs at desktop and at mobile
    Then every suggestion (same to and routePrefix) found in both suggestions.json files has the same id in both
    And the planted wizard and create-dialog suggestions are in both

  # AC4
  Scenario: ids ignore the nav landmark
    Given two State inputs that differ only in the nav landmark's label and every control's navLandmark index
    When suggestForState runs on each
    Then the suggestion ids are identical
    And a different live featureId never changes an id

  # AC5
  Scenario: a resumed crawl keeps every earlier suggestion
    Given a v2 crawl stopped after a few states (interrupted, resumable)
    When it is resumed with --resume and finishes
    Then suggestions.json still holds every earlier suggestion id with its original firstSeenAt
    And no earlier suggestion was removed and no earlier evidence entry was dropped

  # AC6 (crawl safety)
  Scenario: the suggester changes no request
    When the same v2 crawl runs with suggest.enabled true and with suggest.enabled false
    Then the two fixture request logs hold the same requests
    And only GET requests reached the fixture, so every mutating request stayed aborted
    And /v2/api/publish was never requested and every Publish edge is activated: false with to: null
    And no robots-disallowed navigation (/private/report, /private/js, /private/soft) and no excluded route was fetched
    And the run with suggest.enabled false writes no suggestions.json

  # AC7
  Scenario: a state discarded by robots.txt is never evidence
    Given /v2/robots-links, whose "Show private notes" pushState lands on the disallowed /private/soft and renders a "Create private note" button there
    When a crawl of /v2/robots-links runs
    Then the soft navigation is a robots blocked edge and no state has a /private/ route
    And no suggestion names "Create private note" and every evidence stateId is a state of the graph

  # AC8
  Scenario: suggestions.json is a C6 SuggestionsFile
    When the run directory of a fixture crawl is inspected
    Then suggestions.json has suggestionsVersion 1, the snapshot's id and its crawlSet
    And every Suggestion has exactly the C6 keys (no status field)
    And every id is sha256(canonical(to) + '|' + routePrefix).slice(0, 16)
    And every from and to is a valid StateMatcher without { re } (a valid overlay FlowDecl end)

  # AC9
  Scenario: betweenness is computed every 25 new states and at crawl end
    When a crawl that records more than 25 states finishes
    Then the log shows floor(new states / 25) + 1 betweenness passes, each with its time
    And the final log line reports the suggester's time (rules and betweenness)

  # AC10
  Scenario: the crawl-safety suites still pass
    When typecheck and the safety, crawler, robots, unrouted-requests, excluded-edges, crawl-set,
      matcher, frontier, modes, flows-mode, overlay, queue, suggest, config, schema-v2 and host-rule suites run
    Then they pass and nothing is written outside /pantheon

  # AC11 (SEC MOD-9)
  Scenario: crawled text never becomes a wildcard
    Given a control named 'Save * all' that the form-submit rule covers
    When its suggestion is emitted
    Then its matcher is {control: {role: 'button', name: 'Save all'}}: no '*' and no { re }
    And matches(suggestion.to, the evidence state) is true
    And a betweenness-entry whose route contains '*' yields no suggestion (logged)

  Scenario: config
    Then suggest defaults to {enabled: true, betweennessEvery: 25}
    And an unknown suggest key, a non-boolean enabled or a betweennessEvery that is not a whole number from 1 is refused
    And configHash leaves suggest out at its defaults and counts any other value
