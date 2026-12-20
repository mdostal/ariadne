# Story drift-skeletons-error (epic ui-quality-passes, step 6, wave 4).
# Written from the story's acceptance criteria. The measurement is a recorded decision, not a timed test;
# the rest is ui/e2e/errors.spec.ts.
Feature: A route-level error panel, static image placeholders, and skeletons only where the wait is real

  Scenario: The wait of each route view is measured on the round-1 build
    Given a perf instance of the round-1 build serving the worst-case seed
    When scripts/perf/wait-measure.mjs runs with the instance's state file
    Then each of the 15 route views is loaded at its manifest seed's `loaded` page state, warmed up, then ten times
    And each load records the time from navigation start to the view's `primary` content being visible,
      and on the App graph to its canvas leaving the idle and layout phases
    And the record names the build SHA, the seed id, the mode, the size and the load average, under /pantheon/scratch

  Scenario: The one-second rule makes the list
    Then a view is listed exactly when the minimum of its ten loads is over 1000 ms
    And a view within 10% of the line is named borderline

  Scenario: Only listed views have a skeleton
    Given the list is empty
    Then no page file changes, there is no Skeleton component and no skeleton markup
    And `find ui/app -name loading.tsx` prints nothing

  Scenario: A listed view keeps its 404s
    Given a view on the list
    When its page is requested with an unknown id and with a malformed id
    Then the status is 404 and the 404 page is shown
    And its skeleton sits in a role="status" region with hidden text "Loading <view>…", with no animation

  Scenario: A page that throws shows the route-level error panel
    Given a job status file from a newer Ariadne (a failed job whose error code this UI has no text for)
    When its job page is requested
    Then the page reads "Could not read this job", a designed cause and "Nothing was changed."
    And Retry is a link to the same URL, and following it requests that URL again
    And the page shows no error message, digest, stack trace or file path
    And axe reports no violation in light or in dark, and no CSP violation is raised

  Scenario: Image placeholders are static
    Given a screenshot or thumbnail that has not loaded yet
    Then its reserved box has a height and a flat fill of the --paper token, with no animation and no fill transition
    And a missing or broken image still shows the existing text
