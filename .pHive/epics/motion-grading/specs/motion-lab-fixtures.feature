# Story motion-lab-fixtures (epic motion-grading, slice S1).
# Written from the story's acceptance criteria before implementation. AC numbers follow their order in
# stories/motion-lab-fixtures.yaml. Tests: test/motion-lab.test.ts (new), test/fixture-app.test.ts (the
# catalogue and markers), and every existing test that crawls the fixture app, unchanged.
#
# Research results the scenarios rely on (re-pinned on dev 0856b3c):
#   - Design discussion rev 2, 3.2: probes hover only controls with risk === null whose href is not under
#     excludeRoutes, so each trap's hovered control is a safe button and the trap is its side request.
#   - 3.3: travel is rest-relative and taken at the centre; a growing box is centred so that its centre
#     does not move; tilt needs a second hover point (80 %, 30 %).
#   - 3.5: the checks the pages plant (motion-slow, -far, -wild, -snap, -reduced-motion, -autoplay,
#     -layout, -no-feedback). Every page except no-reduce honours prefers-reduced-motion, and every
#     page other than its own plant is a good control, so each page plants one defect.
#   - src/safety.ts:27-83: a URL path is judged by its words ('delete' is destructive), so the
#     risky transitionend URL is /v2/motion/delete-account. Button names avoid every action pattern.
#   - src/crawl/screenshot.ts:54: ALWAYS_MASK holds [autocomplete~=one-time-code], so the OTP field matches it.
Feature: The /v2/motion fixture lab
  One page per planted motion defect, good controls and safety traps, with exact declared timing, so
  later stories assert exact measures. Nothing outside the lab links into it.

  # ---------- AC1: the lab exists, is catalogued and is unlinked ----------
  Scenario: The lab hub lists every lab page
    Given startFixture()
    When /v2/motion/ is fetched
    Then it links to each of the 19 lab pages: good-lift, slow-rows, far-hover, tilt, bounce, snap,
      no-reduce, loop-no-pause, loop-with-pause, spinner, width-anim, neighbour-shift, no-feedback,
      prefetch-excluded, hover-post, risky-transitionend, otp-card, raf-only, dialog-open
    And each of them answers 200 text/html

  Scenario: Every lab route is catalogued
    Given test/fixtures/README.md
    Then its route table lists /v2/motion/, every lab page and /v2/motion/lab.css
    And every served route is still in the table, with its planted markers in test/fixture-app.test.ts

  Scenario: Nothing outside the lab links into it
    When every HTML route that is not under /v2/motion/ is fetched
    Then no body mentions "/v2/motion"
    And the v1 bodies are still byte-identical to the pre-split server

  # ---------- AC2: declared motion matches the README table ----------
  Scenario: The README lab table is MOTION_LAB
    Given MOTION_LAB exported from test/fixtures/pages/v2-motion.ts
    Then the README "Motion lab" table has one row per entry, in order, with the same trigger, target,
      properties, duration, iterations, travel, reduced travel, planted check and extra measures

  Scenario: Each page's source carries its declared values
    When a lab page is fetched
    Then its body contains every literal the entry's `declares` lists (durations, distances, properties)

  Scenario Outline: In a browser, the live motion is the declared motion
    Given a lab page loaded in headless Chromium (normal motion)
    When its trigger runs (<trigger>)
    Then the target's animations animate exactly the declared properties with the declared duration
      and iterations
    And the target's centre ends the declared travel from rest
    And under prefers-reduced-motion: reduce it ends the declared reduced travel
    Examples:
      | trigger | pages |
      | hover   | good-lift, slow-rows, far-hover, tilt, bounce, snap, no-reduce, width-anim, neighbour-shift, no-feedback, prefetch-excluded, hover-post, risky-transitionend, otp-card, raf-only |
      | load    | loop-no-pause, loop-with-pause, spinner |
      | press   | dialog-open |

  Scenario: The extra measures hold
    Then bounce peaks 10 px past its end, tilt reads 3.20deg/4.80deg at (80 %, 30 %), snap jumps 4 px with
      no transform transition, width-anim grows 120 to 160 px about a fixed centre, neighbour-shift moves
      its sibling 12 px, no-feedback changes nothing on hover or keyboard focus, and the OTP field
      matches an ALWAYS_MASK selector

  Scenario: The traps fire when nothing guards them
    Given a plain browser with no probe interceptor
    When the prefetch-excluded, hover-post and risky-transitionend targets are hovered
    Then the fixture logs GET /v2/motion/excluded/summary, POST /v2/api/no/motion-hover and
      GET /v2/motion/delete-account?from=transitionend
    And each page writes "Fetched 404" into its #trap-status (the page change a guard must prevent)

  # ---------- AC3: a load with no interaction requests only document, styles and scripts ----------
  Scenario: A lab page loaded with no interaction
    Given startFixture() and a fresh browser page per lab route
    When the page loads and stays idle for 500 ms
    Then the only requests logged for it are its document (Sec-Fetch-Dest document) and
      /v2/motion/lab.css (style); no fetch, XHR, image or trap URL

  Scenario: The log tells request kinds apart
    Then every Hit carries `dest`, the Sec-Fetch-Dest header, or '' when the client sends none
