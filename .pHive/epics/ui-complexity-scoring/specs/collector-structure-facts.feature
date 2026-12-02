Feature: Collector structure facts
  The in-page collector (src/browser/collect.js) records raw structure facts on every page:
  landmarks with page-coordinate boxes, step markers, and per control `required`, `groupId`,
  `landmark` and `navLandmark`. The crawler copies them into State and Control and stores them in
  graph.json and graph.sqlite. Nothing is derived; the collector stays read-only and the state
  signature does not change.

  Background:
    Given the fixture app is running locally
    And the collector is src/browser/collect.js, run with page.evaluate of its source

  # ---------- AC1: hand-written expected facts per fixture page ----------

  Scenario Outline: The collector's structure facts equal the hand-written list for each fixture page
    Given the page <route> is loaded at the desktop viewport
    When the collector runs on it
    Then its landmarks deepEqual the hand-written role and name list for <route>, in order
    And each landmark box is within 2 px of the element's own bounding box in page coordinates
    And the list of { key, required, groupId, landmark, navLandmark } over its controls deepEquals the hand-written list for <route>
    And its stepMarkers deepEqual the hand-written step markers for <route>

    Examples:
      | route                     |
      | /v2/                      |
      | /v2/campaigns             |
      | /v2/campaigns/new/step-2  |
      | /v2/audience              |
      | /v2/audience/segments     |
      | /v2/settings              |
      | /v2/dead-end              |

  # ---------- AC2: required ----------

  Scenario: required is a boolean for form fields and null for everything else
    Given the page /v2/settings is loaded
    When the collector runs on it
    Then the email input (required attribute) has required true
    And the name input (aria-required="true") has required true
    And the bio textarea has required false
    And every button and every link has required null

  Scenario: A submit-type input is a button, not a form field
    Given a page with <input type="submit">, <input type="checkbox" required> and <select aria-required="true">
    When the collector runs on it
    Then the submit input has required null
    And the checkbox and the select have required true

  # ---------- AC3: groupId ----------

  Scenario: Campaign list, stats table and uncontained controls
    Given the page /v2/campaigns is loaded
    When the collector runs on it
    Then each campaign link inside the "Campaign list" ul has groupId "list:5"
    And each stats-table row-header link has groupId "table:0"
    And the header link, "New campaign" and the dialog's controls have groupId null

  Scenario: Grid cells
    Given the page /v2/audience/segments is loaded
    When the collector runs on it
    Then the links inside the segment grid cells have groupId "grid:0"

  Scenario: The innermost container wins and indices count per kind in document order
    Given the hub /v2/ is loaded, whose nav has an outer list and four nested lists
    When the collector runs on it
    Then a top-level nav link has groupId "list:0"
    And a nested nav link has the groupId of its own nested list ("list:1" to "list:4")

  Scenario: An explicit role decides the container kind
    Given a page with a <table role="grid">, a <ul role="tablist"> and a <table role="presentation">
    When the collector runs on it
    Then a link in the role="grid" table has groupId "grid:0"
    And links in the tablist and in the presentation table have groupId null

  # ---------- AC4: landmarks and landmark indices ----------

  Scenario: The hub has one of each landmark, in markup order, with boxes
    Given the hub /v2/ is loaded
    When the collector runs on it
    Then landmarks are banner, navigation "Main", search "Site search", main, region "Highlights", complementary "Tips" and contentinfo, in that order
    And each landmark has a box with non-zero width and height
    And a nav link has landmark 1 and navLandmark 1
    And a link in main has landmark 3 and navLandmark null

  Scenario: Scoped header and footer, unnamed form and section, hidden landmarks
    Given a page with a header and a footer inside an article, an unnamed form, an unnamed section and a display:none nav
    When the collector runs on it
    Then none of those is a landmark
    And a role="banner" div and a named form are landmarks

  # ---------- AC5: step markers ----------

  Scenario: Wizard step 2
    Given the page /v2/campaigns/new/step-2 is loaded
    When the collector runs on it
    Then stepMarkers is { ariaCurrentStep: true, text: "Step 2 of 3", current: 2, total: 3 }

  Scenario: Dead end
    Given the page /v2/dead-end is loaded
    When the collector runs on it
    Then stepMarkers is { ariaCurrentStep: false, text: null, current: null, total: null }
    And landmarks is []

  # ---------- AC6: storage ----------

  Scenario: A v2 crawl stores the facts on every State and Control, in JSON and SQLite
    Given a crawl starting at fx.v2Url has finished
    Then every State has a landmarks array and a stepMarkers object
    And every Control has required, groupId, landmark and navLandmark of the collector's types
    And for each AC1 page reached without a dialog, the State's facts equal the hand-written list
    And graph.sqlite carries them in landmarks_json, step_markers_json and controls.required, group_id, landmark, nav_landmark
    And styles and contrastSamples are null in graph.json and graph.sqlite

  Scenario: toControl copies the four facts from its RawControl
    Given a RawControl with required true, groupId "list:2", landmark 1 and navLandmark 1
    When toControl converts it
    Then the Control has the same four values

  # ---------- AC7: read-only collector and signature stability ----------

  Scenario Outline: The collector changes nothing on the page
    Given the page <route> is loaded, scrolled down and with an element focused where it has one
    When document.documentElement.outerHTML, scrollX, scrollY and document.activeElement are read before and after the collector runs
    Then they are identical

    Examples:
      | route                     |
      | /                         |
      | /v2/                      |
      | /v2/campaigns             |
      | /v2/campaigns/new/step-2  |
      | /v2/audience              |
      | /v2/audience/segments     |
      | /v2/settings              |
      | /v2/dead-end              |

  Scenario: State ids of a crawl of "/" are those from before this change
    Given a crawl of "/" with the crawler test's budget and screenshots off
    When it finishes
    Then its sorted (route, state id) pairs equal the pairs recorded before this change

  Scenario: The signature ignores the structure facts
    Given a RawPage and the same RawPage with landmarks, stepMarkers and per-control facts filled
    Then both have the same state signature

  # ---------- AC8: crawl safety ----------

  Scenario: The v2 crawl presses nothing risky and sends only GET
    Given a crawl starting at fx.v2Url has finished
    Then POST /v2/api/publish, /v2/campaigns/create and /v2/settings/save were never requested
    And the Publish, Create and Save settings edges are activated false
    And every request that reached the fixture was GET
    And consecutive page requests are at least actionDelayMs apart

  Scenario: The "/" crawl presses nothing risky
    Given a crawl of "/" has finished
    Then /deleted, /signup-done and /checkout were never requested
    And the Delete everything, Get started and Checkout edges are activated false
    And every request that reached the fixture was GET
