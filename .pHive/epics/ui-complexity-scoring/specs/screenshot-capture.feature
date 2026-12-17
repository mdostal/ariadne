# Story screenshot-capture (epic ui-complexity-scoring, step 1a).
# Written from the story's acceptance criteria before implementation. AC numbers follow their order
# in stories/screenshot-capture.yaml. Tests: test/screenshot.test.ts (new), test/config.test.ts,
# and the unchanged test/crawler.test.ts. All crawls run against the local fixture app.
#
# Research results the scenarios rely on (Playwright 1.64.1, Chromium 156, probed on dragon):
#   - page.screenshot({ fullPage: true, clip }) clips in document coordinates and trims the clip to
#     the page, so the height cap is one call; a 32000 px PNG renders correctly to its last row.
#   - WebP above 16383 px does not throw: it returns an EMPTY buffer. The size parser must reject it.
#   - A mask locator with an invalid selector makes page.screenshot() throw; so does locator.count().
#   - frame.locator() masks inside iframes; the screenshot does not move the page scroll.
#   - performance.timeOrigin is the same across same-document navigations and new for every document.
Feature: Full-page screenshot per new state
  Every new state gets one full-page shot taken at the moment of its final collect, so the recorded
  control boxes map onto the image. Secrets are masked, masking fails closed, the capture height is
  capped, and the crawl stays as safe and as polite as before.

  Background:
    Given the local fixture app, with "/tall" taller than 16383 px
    And "/about" holding a password field, a "Show password" field (type=text, autocomplete=current-password), a high-contrast button "Contrast check" and a same-origin iframe "/about-frame" with a password field
    And every fixture request logged with its arrival time

  # ---------- AC1: one shot per new state ----------
  Scenario: Every state of a default desktop crawl has its own image
    Given a crawl of the fixture at desktop with the default screenshots config
    When it finishes
    Then every state has a non-null screenshot
    And its file exists at <runDir>/screens/<stateId>.webp or <runDir>/screens/<stateId>.png
    And its path is "screens/<stateId>.<format>", its kind is "full-page" and its format matches the file extension
    And its width and height equal the natural size of the image decoded in Chromium
    And the number of files in screens/ equals the number of states

  Scenario: A matched or near-duplicate state gets no second shot
    Given the same crawl, which revisits known states many times
    Then screens/ holds exactly one file per state id and nothing else

  # ---------- AC2: PNG above the WebP limit ----------
  Scenario: A page taller than 16383 px is stored as PNG
    Given the state for "/tall"
    Then its pageHeight is above 16383
    And its screenshot format is "png" and the file starts with the PNG signature
    And the screenshot height equals the state's pageHeight

  Scenario: A page at or below 16383 px is stored as lossless WebP
    Given the start state "/"
    Then its screenshot format is "webp" and the file starts with "RIFF....WEBP"

  # ---------- AC3: boxes align with the image ----------
  Scenario: Sampled control boxes lie inside the image
    Given each state of the crawl
    When up to five non-hidden control boxes are sampled
    Then each box lies inside [0, width] x [0, height] of that state's image

  Scenario: The recorded scroll is the page scroll at capture
    Given the state reached through "/tall?from=bottom#end", which loads scrolled to the bottom
    Then its screenshot scrollY equals pageHeight minus the viewport height
    And the start state's scrollX and scrollY are 0
    And the image still starts at the top of the document (boxes stay in page coordinates)

  Scenario: The planted high-contrast button is where its box says
    Given the "/about" state and its control "Contrast check"
    When the image is decoded through an <img> and a canvas in Chromium
    Then the pixel at the centre of the button's box differs from the page background colour
    And it is not the mask colour

  # ---------- AC4: masks ----------
  Scenario: The password field is masked
    Given the "/about" state and its control "Password"
    Then the pixel at the centre of its box is #FF00FF in the decoded image

  Scenario: Configured selectors are masked the same way
    Given a crawl with screenshots.maskSelectors ["select"] and signature.ignoreSelectors ["nav"]
    When "/about" is captured
    Then the pixel at the centre of the "Region" select is #FF00FF
    And the pixel at the centre of a nav link is #FF00FF
    And the "Contrast check" button is not masked

  # ---------- AC5: timing and the off switch ----------
  Scenario: Capture and checkpoint time are recorded and count as crawl time
    Given the default crawl
    Then stats.screenshotSec is above 0 and stats.checkpointSec is above 0
    And stats.elapsedSec covers both (neither is subtracted as a pause)
    And screenshotSec divided by the number of shots is reported as crawl.screenshot_sec_per_state (target 2.0 s)

  Scenario: The timers survive a resume
    Given a crawl interrupted after its start state and then resumed
    Then stats.screenshotSec is not reset and stats.checkpointSec only grows
    And screens/ still holds one file per state

  Scenario: Screenshots can be switched off
    Given a crawl with screenshots { enabled: false }
    When it finishes
    Then no screens/ directory exists in the run directory
    And every State.screenshot is null and stats.screenshotSec is 0

  # ---------- AC6: config shape ----------
  Scenario Outline: buildConfig normalises the screenshots setting
    Given a config with screenshots <input>
    When buildConfig runs
    Then the result's screenshots is <result>

    Examples:
      | input                             | result                                                         |
      | (absent)                          | { enabled: true, maskSelectors: [], maxHeightPx: 32000 }       |
      | true                              | { enabled: true, maskSelectors: [], maxHeightPx: 32000 }       |
      | false                             | { enabled: false, maskSelectors: [], maxHeightPx: 32000 }      |
      | { maskSelectors: ['.secret'] }    | { enabled: true, maskSelectors: ['.secret'], maxHeightPx: 32000 } |

  Scenario: Broken screenshots settings are refused
    Given screenshots.maxHeightPx 0, -1, 1.5 or null, or maskSelectors that is not an array of non-empty strings, or screenshots that is neither a boolean nor an object
    When buildConfig runs
    Then it throws ConfigError naming the field

  Scenario: The shipped flayr config still validates
    When configs/flayr-signed-out.json is loaded
    Then it is valid and its screenshots is the default

  # ---------- AC7: the pause precedes each action ----------
  Scenario: Consecutive page requests are at least actionDelayMs apart
    Given the fixture hits log of a crawl, without the "/about-frame" sub-resource
    When two consecutive page requests are compared
    Then they are at least politeness.actionDelayMs apart

  Scenario: The pause comes before the action, not after settle
    Given a crawl with politeness.actionDelayMs 1100 (longer than settle takes on the fixture)
    Then the first request arrives at least 1100 ms after the snapshot's startedAt
    And every later page request is at least 1100 ms after the one before it

  # ---------- AC8: crawl safety is unchanged ----------
  Scenario: Risky controls stay unpressed and only GET reaches the fixture
    Given the default crawl
    Then "/deleted", "/signup-done" and "/checkout" were never requested
    And the edges for "Delete everything", "Partner site", "Get started" and "Checkout" have activated false and no target state
    And every request that reached the fixture was GET
    And at least one mutating request was aborted (stats.blockedRequests >= 1)

  Scenario: The existing crawler tests pass unchanged
    When "scripts/env.sh npm test" runs
    Then test/crawler.test.ts, including the resume test, passes without edits

  # ---------- AC9: [SEC MOD-5] private files ----------
  Scenario: Screens are private under umask 022
    Given a fixture crawl run under umask 022
    When it finishes
    Then screens/ has mode 0700
    And every image in it has mode 0600

  # ---------- AC10: [SEC MOD-6] the always-on mask set ----------
  Scenario: The always-on mask set is fixed
    Then ALWAYS_MASK is exactly "input[type=password]", "[autocomplete~=current-password]", "[autocomplete~=new-password]", "[autocomplete~=one-time-code]", "[autocomplete^=cc-]"
    And no config value can remove an entry

  Scenario: A password shown as text and a password in an iframe are masked
    Given the "/about" state of the default crawl
    Then the pixel at the centre of the "Show password" field (type=text, autocomplete=current-password) is #FF00FF
    And the pixel at the centre of the password field inside the same-origin iframe is #FF00FF

  Scenario: A field the crawler typed into is masked
    Given a page where typing into "Email" reveals a new control, and a typing rule for "email"
    When the crawler fills the field and the new state is captured
    Then the pixel at the centre of the "Email" field is #FF00FF in the new state's image
    And the same field is not masked in the state captured before typing
    And no request other than GET left the browser (typing never presses Enter)

  # ---------- AC11: [SEC MOD-6] masking fails closed ----------
  Scenario: An invalid mask selector leaves no image
    Given a crawl with screenshots.maskSelectors ["[[["]
    When a state is captured
    Then State.screenshot is null
    And no image file exists for that state
    And the crawl finishes normally

  # Review fix-loop 1: Playwright reads "a >> b" as a chain, so one configured selector joined into a
  # shared locator could turn the always-on masks into something else.
  Scenario Outline: A mask selector that is not plain CSS leaves no image
    Given a crawl that starts at "/about" with screenshots.maskSelectors [<entry>]
    When the state is captured
    Then State.screenshot is null and no screens/ directory exists
    And so no image showing the password fields was written
    And the crawl log names the entry and says it is not plain CSS
    And the crawl finishes normally

    Examples:
      | entry        |
      | "nav >> a"   |
      | "text=Home"  |
      | "css=a >> b" |
      | "//input"    |

  Scenario: Every selector is its own mask
    Given the always-on mask set and any configured selectors
    When the masks are built
    Then there is one locator per selector per frame and never a joined selector list
    And the always-on locators are built from ALWAYS_MASK alone

  Scenario: A frame that changes during the capture discards the image
    Given a frame appears, leaves or navigates between building the masks and the end of the capture
    When captureState runs
    Then it rejects and no file is written

  Scenario: A state on an excluded route is not screenshotted
    Given a crawl that starts at "/about" with excludeRoutes ["^/about"]
    When it finishes
    Then the state's screenshot is null, no image file exists and the reason is logged
    And a state on another route keeps its screenshot

  Scenario: A mask locator that throws leaves no image
    Given a page whose mask locator throws when it is resolved
    When captureState runs
    Then it rejects before page.screenshot() is called
    And no file is written, and an earlier image for that state id is removed

  Scenario: An image that cannot be measured is not stored
    Given page.screenshot() returns an empty buffer (WebP above its size limit)
    When captureState runs
    Then it rejects and no file is written

  # ---------- AC12: [SEC MOD-6] capture height cap ----------
  Scenario: A page taller than maxHeightPx is clipped
    Given a crawl that starts at "/tall" with screenshots.maxHeightPx 18000
    When "/tall" is captured
    Then the image height is 18000 and Screenshot.height is 18000, below the state's pageHeight
    And the crawl continues: the next state gets its own screenshot and the run ends without an error

  # ---------- image size parser ----------
  Scenario Outline: imageSize reads the header of <kind>
    Given a <kind> header for a 1280 x 20000 image
    Then imageSize returns its format, width 1280 and height 20000

    Examples:
      | kind       |
      | PNG        |
      | WebP VP8   |
      | WebP VP8L  |
      | WebP VP8X  |

  Scenario: imageSize rejects anything else
    Given an empty buffer, a JPEG header or a truncated PNG
    Then imageSize throws
