Feature: Signed-out flayr.social re-crawled as a 3-viewport crawl set on dragon
  An operational story: the first real v2 crawl set of flayr.social signed-out at desktop 1440x900,
  tablet 768x1024 and mobile 390x844, in resumable `--session-limit 900` sessions, with the
  per-member summaries (timings and storage) committed under docs/runs/. The only tracked files that
  change are configs/flayr-signed-out.json and docs/runs/.

  Background:
    Given every command runs through scripts/env.sh (on a lane: lane-env.sh, which calls it)
    And the config keeps blockMutatingRequests true, actionDelayMs 1000, maxLoadAvg 30,
      excludeRoutes ["^/api/", "^/sign-out"] and the 2026-11-17 budget
      (maxStates 150, maxDepth 5, timeLimitSec 1800, perRouteCap 6)
    And there is no sign-in and dev.flayr.social is never crawled

  # ---------- AC1: robots decision ----------

  Scenario: robots.txt allows the baseline paths, so it is honoured
    Given https://flayr.social/robots.txt fetched once with UA 'Ariadne-crawler'
    When it returns 200 and disallows none of the paths the 2026-11-17 runs explored
      (/, marketing pages, pricing, case studies, roadmap, help, docs, legal)
    Then configs/flayr-signed-out.json has safety.respectRobots true and no robotsOptOutReason
    And `ariadne crawl` config validation passes

  Scenario: robots.txt blocks the baseline or fails, so flayr opts out with a reason
    Given robots.txt returns 5xx or disallows a path the 2026-11-17 runs explored
    Then safety.respectRobots is false
    And safety.robotsOptOutReason is non-empty and names flayr as our own target
    And config validation passes
    # Not taken in this run (robots.txt returned 200 and allows the baseline); kept as the rule.

  # ---------- AC2: set completion ----------

  Scenario: The set finishes over several resumed sessions
    Given the updated config
    When the set is started with `crawl --config configs/flayr-signed-out.json
      --viewports desktop,tablet,mobile --session-limit 900`
    And it is resumed with `--resume-set <setId> --session-limit 900` until done
    Then runs/sets/<setId>/set.json has status 'complete'
    And it has three members (desktop, tablet, mobile) whose status is 'complete' or 'budget-exhausted'
    And every member graph.json has schemaVersion 2, snapshot.crawlSet = setId,
      the matching viewport.class and a non-null snapshot.robots

  # ---------- AC3: per-member safety checks ----------

  Scenario: No risky edge was ever pressed
    Given each member graph.json
    When the one-off check script reads it
    Then no edge with a non-null risk has activated true
    And stats.blockedRequests is greater than 0

  Scenario: Every recorded screenshot exists
    Given each member graph.json
    Then every non-null State.screenshot path exists under that member's run dir

  Scenario: Password fields are masked in screenshots
    Given a state whose controls include a password input (if any)
    When its screenshot is inspected
    Then no password field is visible unmasked (painted #FF00FF)

  # ---------- AC4: host rule and politeness ----------

  Scenario: Sessions are polite and stay under /pantheon
    When the sessions ran
    Then each started only through scripts/env.sh
    And at most one Ariadne crawl ran at a time (the crawl lock)
    And politeness.actionDelayMs stayed 1000
    And the run directories, screenshots, TMPDIR and caches are under /pantheon
    And nothing new appeared in /home/mdostal, /tmp or /root

  # ---------- AC5: summaries ----------

  Scenario: Each member has a summary with timings and storage
    Given the finished set
    When `ariadne summarize` writes docs/runs/<date>-flayr-signed-out-{desktop,tablet,mobile}.md
    Then each has an appended 'Timings and storage' table with: sessions, elapsedSec,
      actionsPerformed, states, sec per state, screenshotSec total and per state,
      checkpointSec total and per state, robots.disallowedHits, blocked edges by kind
      (including robots and excluded) and `du -sb` of screens/

  # ---------- AC6: README ----------

  Scenario: The runs index is updated
    Then docs/runs/README.md has three new index rows
    And a 'Manual schedule (until the 2a queue)' section with the exact commands, session length and gap rules
    And a comparison note: state counts vs 2026-11-17 desktop 104 and phone 113,
      with any drop above 25% for the same class explained (robots, excluded edges, viewport size)
    And flayr's robots status (honoured)

  # ---------- AC7: commit scope ----------

  Scenario: Only the config and docs/runs change
    When `git status` is read
    Then only configs/flayr-signed-out.json and docs/runs/ changed (besides .pHive bookkeeping)
    And no file under runs/ is tracked
    And docs/runs/ contains no image files
