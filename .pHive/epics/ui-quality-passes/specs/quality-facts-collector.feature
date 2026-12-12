Feature: Quality facts and in-page axe collector
  Planner Decision 32, ruling 5: the crawler records per-control quality facts and runs in-page
  axe-core inside its own collect/addState step on the already-open page, signed in or out.
  Per-control facts go to sibling quality-facts.json (Contract Q2); the three existing schema-v2
  State fields (styles, contrastSamples, audits) and stats (styleSec, auditSec) are filled in place.

  Scenario: Per-control quality facts written to sibling quality-facts.json (Contract Q2)
    Given a crawl (signed in or out) with quality.facts enabled (default)
    When a state is collected
    Then quality-facts.json beside graph.json contains schema 1, kind "ariadne-quality-facts", run, crawler, and states[stateId]
    And states[stateId] records scroll {x, y}, doc {scrollWidth, clientWidth, scrollHeight}, controls for every stored control, clipped, firstH1, and ms {facts, axe}
    And quality-facts.json is written atomically by the crawler at each checkpoint and at finish
    And --resume preserves the facts of states collected in earlier sessions

  Scenario: Schema v2 State fields and CrawlStats filled with quality.axe enabled
    Given a crawl with quality.axe enabled (default)
    When a state is collected
    Then State.styles holds StyleSample, State.contrastSamples holds ContrastSample[], and State.audits holds engines.axe (WCAG 2.2 AA rules with violation boxes, rawPath null), engines.ibm null, and contrast (wcag2Failures, apcaFailures, failing)
    And stats.styleSec and stats.auditSec are non-negative numbers
    And no audits/ directory is written
    And graph.sqlite states.styles_json, contrast_samples_json, and audits_json match graph.json

  Scenario: Zero new network traffic when facts and axe are enabled
    Given the local fixture app
    When a crawl runs with quality.facts and quality.axe enabled and again with both disabled
    Then the HTTP request log (method, path, order) is identical between the two crawls
    And a Playwright request listener observes zero requests started during the facts or axe step
    And axe-core source is evaluated from Node and never fetched by the page

  Scenario: No change to the page, scroll, focus, or screenshot
    Given a state with a non-zero window scroll, scrolled inner container, and focused element
    When the facts and axe steps run
    Then location.href, window.scrollX, window.scrollY, every scroll container's scrollTop/scrollLeft, document.activeElement, and screenshot bytes are identical before and after
    And the crawler takes the state screenshot before evaluating axe
    And a source guard on src/browser/quality.js verifies no calls to scrollTo, scrollBy, scrollIntoView, scrollTop/scrollLeft writes, focus, click, keyboard events, or network APIs

  Scenario: Check-10 clipped-text lessons
    Given fixture pages with overflow hidden/clip (x, y, both), text-overflow ellipsis with and without full title, -webkit-line-clamp preview, a carousel slide in a scroll container, and visually hidden .sr-only text
    When clipped-text facts are collected
    Then overflow hidden/clip elements appear with their clipped axis (x, y, or both) and truncation "none"
    And text-overflow ellipsis elements appear with truncation "ellipsis" and accurate hasTitle boolean
    And -webkit-line-clamp previews appear with truncation "line-clamp"
    And carousel slide text clipped by a scroll container appears with inScroller true
    And visually hidden .sr-only elements are excluded

  Scenario: Overlap and target lessons
    Given fixture pages with an off-canvas drawer hidden by transform, an inner horizontal scroller, a modal over content, a fixed floating button, an inline text link in a sentence, and a native checkbox with a clickable label
    When per-control facts are collected
    Then drawer controls have visible null or onTop false
    And scroller off-screen controls have visible clipped to the scroller (or null when fully scrolled out)
    And controls under the modal have onTop false
    And the fixed floating button has position "fixed"
    And the inline link in a sentence has display "inline" and inTextBlock true
    And the native checkbox carries label { box }

  Scenario: Probe parity with geometry-probe.ts minus scroll reset
    Given src/browser/quality.js and geometry-probe.ts probe()
    When both run at scroll 0 on the same fixture pages for checks 2 (targets), 9 (overlap), and 10 (clipped text)
    Then both produce identical problems and notes

  Scenario: Config switches and pinned configHash
    Given CrawlConfig defaults
    Then quality.facts and quality.axe both default to true
    And default configHash remains pinned at 888a02c1e51b762436501771debdc13722ba9c9404d016971b44520c3995dbe1
    And setting quality.facts or quality.axe to false changes configHash and disables the corresponding collection

  Scenario: Security — zero text, input value, cookie, storage, or query leakage
    Given a fixture page whose account menu displays a sign-in address (both clipped and low contrast), whose input holds a secret value, with cookies, localStorage, sessionStorage, and URL query text
    When quality-facts.json and State styles, contrastSamples, and audits are written
    Then none of those secrets, text contents, input values, cookie/storage values, sign-in address, or query strings appear anywhere in quality-facts.json or the three State fields

  Scenario: Security — signed-in guards untouched and no raw axe output
    Given a signed-in crawl config (test-email or ticket)
    When the collector runs
    Then existing pin, +clerk_test, ticket, orgGuard, and mutating-request guard behavior and tests remain unchanged
    And no raw axe output file is written

  Scenario Outline: Cost measurement and stop rule on the fixture app and on the look sandbox self-crawl
    Given <target>
    And two identical bounded crawls of it, one with quality.facts and quality.axe on and one with both off
    When facts and axe timings and byte sizes per state are measured
    Then p50 and p95 of facts and axe seconds per state, p95 of facts + axe seconds per state, graph.json growth as (bytes with - bytes without) / bytes without on the same crawl, bytes/state of quality-facts.json, and the 5000-state projection against the V8 string limit are recorded in the test episode
    And if p95(facts + axe) > 1.0 s/state, or graph.json growth > 15%, or the 5000-state projection exceeds 80% of the string limit, the report states the exact numbers and flags the stop options for the planner

    Examples:
      | target                                                                                   |
      | the local fixture app (/v2/)                                                             |
      | a signed-out look sandbox instance (scripts/ui-sandbox.sh) crawled from the lane checkout |
