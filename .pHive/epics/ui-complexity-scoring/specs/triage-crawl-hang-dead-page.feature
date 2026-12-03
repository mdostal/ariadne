# Triage (2026-12-03): a full-mode session hung for good on flayr's /docs/ai-assistants at tablet size.
# Its renderer was gone and the crawler waited on a DevTools call that never answers: every Playwright
# page call settles once a renderer dies ("Target crashed"), but a raw CDP session send to that page
# never does, and the screenshot's mask check (DOM.getDocument / DOM.querySelectorAll) is one.
# Nothing else bounded the wait: not the session limit, not a cancel, not SIGTERM.
# Tests: test/crawler-dead-page.test.ts (every scenario below); test/crawler-timeouts.test.ts keeps t-042's
# screenshot timeout through a test-only override of the tall-text rule.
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
    Examples:
      | what                                  |
      | the session limit                     |
      | a stop request (cancel, SIGINT)       |
      | SIGTERM                               |

  Scenario: no page call is unbounded
    Then every await on the page, an element of it or a DevTools session to it is raced against the page dying, the step limit and a stop

  Scenario: recovery that fails ends the chunk resumably
    Given a page that cannot be replaced (a fresh page does not open in time)
    Then the session ends interrupted with the reason and a valid checkpoint, never hanging

  Scenario: a page with one very tall text block is not shot full page
    Given a text document taller than screenshots.maxHeightPx, or with a single text block taller than the safe full-page height
    Then the state is shot at viewport height without asking the browser to lay out the whole document beyond the viewport
    And it gets a screenshotNote saying so; the cut stays derivable (Screenshot.height < State.pageHeight), as docs/graph-schema.md says

  Scenario: a job left running by a dead worker
    Given a crawl-set-chunk job whose status says running with a pid that is dead
    When a worker starts or the queue is listed
    Then the job is marked failed (crashed) with a reason naming the dead process, at once

  Scenario: the worker log says when a job fails
    Given a job that fails, at its first page or later
    Then the queue worker log has a line naming the job, the cycle and the error

  Scenario: cancel and SIGTERM end a stuck queue cycle
    Given a queue cycle whose crawl is stuck in a page step
    When the job is cancelled, or the worker gets SIGTERM
    Then the crawl ends promptly and the worker process exits
    And a cancel leaves the job cancelled; SIGTERM leaves it queued (resumable by design), never running
