# Triage t-042 (page timeouts) and t-044 (app version during a chunk). Tests:
# test/crawler-timeouts.test.ts, test/crawler-app-version.test.ts, test/queue.test.ts (t-044, t-031).
Feature: One slow page never fails a chunk, and a redeploy during a chunk is detected

  Scenario: t-042 a page that hangs on revisit and a screenshot that times out
    Given the fixture's /v2/hang/ section, whose Docs page hangs after its first load and whose stall-shot page's screenshot never finishes
    When a full-mode session crawls it
    Then each timeout is recorded in stats.pageTimeoutLog against its state, with the URL
    And the crawler continues in a fresh page with every page-level safety layer
    And Guide, Guide part two and Notes are explored with screenshots
    And the session completes and counts as a chunk, with only GET requests sent

  Scenario: t-042 the app goes down
    Given a session that has recorded three states
    When every request from then on hangs
    Then after 5 page timeouts in a row the session stops resumably ("page timeouts: 5 in a row")
    And the state being explored stays queued and unexplored, and the chunk is not counted

  Scenario Outline: t-044 a redeploy mid-session (every page carries the version)
    Given queue.appVersionChange <policy>
    When the app version flips after the third state is recorded
    Then the change is recorded in snapshot.appVersionChanges with confirmedStates 3 and no suspect state
    And with refuse the session ends before anything of the new build is recorded and a queued job fails stale-graph
    And with warn the crawl goes on and the job records the change
    Examples:
      | policy |
      | refuse |
      | warn   |

  Scenario: t-044 only the start page carries the version
    Given the version is on the start page alone
    When it flips mid-session and no page shows it again
    Then the session-end check of the start page records the change and marks the unconfirmed states
    And after 10 unconfirmed states a periodic start-page check does the same mid-session

  # Fix round 1 (review NEEDS_FIXES)

  Scenario: t-042 an entry URL that only timed out is kept
    Given the Flaky page, whose entry URL hangs on its next two requests and then answers
    When reaching it times out on both tries and the click replay reaches it
    Then the state keeps its entry URL

  Scenario: t-042 a state lost to timeouts stays queued, then is given up
    Given the Docs page, which hangs on every revisit
    When three attempts at it end in page timeouts
    Then it stayed queued between them and is then recorded in stats.givenUpStates with its URL

  Scenario: t-042 the app goes down mid-hub, then comes back
    When every request hangs once the hub and Docs are recorded
    Then the session stops with the hub unexplored, its untried actions pending and its attempts refunded (fix round 3)
    And a resume once the app is back explores the hub and finds Notes

  Scenario: t-042 a timed-out capture of a very tall page does not hold the next navigation
    Given a 65,000 px text page and timeouts relative to this host's capture time
    When its screenshot times out
    Then no navigation times out afterwards (without the fresh page, the next page.goto does)

  Scenario: t-044 a manual resume after a redeploy under refuse
    Given a snapshot recorded on fixture-1 and the app redeployed to fixture-2
    When `ariadne crawl --resume` runs
    Then the start page is checked first, the session is refused before anything is recorded and the CLI exits 1

  # Fix round 3 (review round 2 NEEDS_OPTIMIZATION)

  Scenario: t-042 an outage does not use up a state's attempts
    Given the app goes down mid-hub and the session stops after 5 timeouts in a row
    Then the attempts charged since the last page that loaded are refunded and none is persisted
    When a resume times out on its first page loads and then the app answers
    Then the hub is explored, Notes is found through it, and the hub is never given up

  Scenario: t-042 a timed-out state is not retried back to back
    Given the Docs page, which hangs on every revisit
    Then between two attempts at it 3 other states have their turn, when that many are queued

  Scenario: t-042 a navigation interrupted by another navigation
    When a page load fails with "Navigation to ... is interrupted by another navigation to ..."
    Then it is recorded like a page timeout and the crawl goes on in a fresh page
    And 5 of them in a row end the session resumably, their attempts refunded

  Scenario: t-044 an older checkpoint whose first run named an --app-version label
    Given a checkpoint without appVersion and a snapshot.appVersion that is a label
    When it is resumed without a label under refuse
    Then the start page's version becomes the reference, no change is recorded and the session records on
