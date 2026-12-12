# Triage (2026-12-03): a full-mode session hung for good on flayr's /docs/ai-assistants at tablet size.
# Its renderer was gone and the crawler waited on a DevTools call that never answers: every Playwright
# page call settles once a renderer dies ("Target crashed"), but a raw CDP session send to that page
# never does, and the screenshot's mask check (DOM.getDocument / DOM.querySelectorAll) is one.
# Nothing else bounded the wait: not the session limit, not a cancel, not SIGTERM.
# Tests: test/crawler-dead-page.test.ts (every scenario below); test/crawler-timeouts.test.ts keeps t-042's
# screenshot timeout (the long read may now keep the viewport-height shot taken after it).
# Amended after review (NEEDS_FIXES, same day): findings 1 to 7a, marked below.
Feature: A dead or stuck page ends the step, not the session

  Background:
    Given a full-mode crawl of a local fixture (no real site in any test)

  Scenario: the renderer dies in the middle of a capture
    Given the page's renderer is killed between the shot and the mask check that follows it
    When the crawler records the new state
    Then the state is recorded with what was collected, no image, and screenshotNote saying the renderer died during the capture
    And the death is recorded in stats.pageTimeoutLog against the state
    And the crawl goes on in a fresh page and the session completes

  Scenario: the renderer dies while a state is explored
    Given the page's renderer is killed as an action is about to be performed
    Then the attempt at the state ends like a page timeout: it stays queued, is tried again later, and the crawl goes on in a fresh page

  Scenario: a page step that never settles
    Given a page whose button starts a script that never yields, so no page call is answered
    When the crawler presses it and collects the page
    Then the collect is cut off after the page step limit and recorded as a stuck step
    And the crawl goes on in a fresh page and the session completes

  Scenario Outline: the session ends promptly while a step is stuck
    Given a page step that never settles
    When <what> arrives during it
    Then the session ends within a few seconds, status interrupted, with a valid checkpoint
    And the state being explored stays queued at the head with its untried actions
    And nothing is recorded as a page timeout while the stop is due (no page "closed by itself" under SIGTERM)
    Examples:
      | what                                  |
      | the session limit                     |
      | a stop request (cancel, SIGINT)       |
      | SIGTERM                               |

  Scenario: the session-end app version check after the session limit cut a step (review, finding 4)
    Given states were recorded since the start page last confirmed the build
    When the session limit cuts a stuck page step
    Then the session-end check still runs, on a fresh page, every step of it bounded

  Scenario: no page call is unbounded
    Then every await on the page, an element of it or a DevTools session to it is raced against the page dying, the step limit and a stop
    And every Playwright call in a module a session or a queue cycle uses is inside a bounding helper, a handler, discarded, or justified at the call (test/unbounded-calls.ts parses src/ with the TypeScript checker)

  Scenario: a browser that does not close (review, finding 5)
    Given the browser does not answer its close within 30 s
    Then it is logged and its process killed, by the pid the browser reported at launch, and it is gone

  Scenario: recovery that fails ends the chunk resumably
    Given a page that cannot be replaced (a fresh page does not open in time)
    Then the session ends interrupted with the reason and a valid checkpoint, never hanging

  Scenario: a very tall page is shot full page; a full-page shot that times out gets a viewport-height shot (review, finding 3)
    Given a page holding a very tall run of text
    Then it is shot full page under the capture timeout, with no note
    And only when that shot times out (on a page scrolled to its top) is a viewport-height shot taken, with a screenshotNote saying so, the timeout recorded against the state, and the cut derivable (Screenshot.height < State.pageHeight)

  Scenario: a job left running by a dead worker
    Given a crawl-set-chunk job whose status says running with a pid that is dead
    When a worker starts, or the queue is listed once the job's heartbeat is over 30 s old
    Then the job is marked failed (crashed) with a reason naming the dead process
    But a job whose heartbeat is fresh is left running by `queue list` (its worker may be in another pid namespace)

  Scenario: the run queue's version probe on a start page that never settles (review, finding 1)
    Given a start page that loads and then never answers
    Then the probe is cut at its step bound, or within a second of a cancel or a signal, and no probe browser is left
    And the version is unknown: under queue.appVersionChange "refuse" (with a previous version) the chunk is not run and the job backs off, failing after 3 such cycles; under "warn" the chunk runs

  Scenario: the worker log says when a job fails
    Given a job that fails, at its first page or later
    Then the queue worker log has a line naming the job, the cycle and the error

  Scenario: cancel and SIGTERM end a stuck queue cycle
    Given a queue cycle whose crawl is stuck in a page step
    When the job is cancelled, or the worker gets SIGTERM
    Then the crawl ends promptly and the worker process exits
    And a cancel leaves the job cancelled; SIGTERM, SIGINT and SIGHUP leave it queued (resumable by design), never running
    And no browser process the worker started is left, after any of them or SIGKILL
