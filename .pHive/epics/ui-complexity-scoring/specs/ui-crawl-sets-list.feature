Feature: Crawl sets list, crawl set page and minimal states index (ui-crawl-sets-list)
  The UI's home view lists every crawl set (C10 set.json) with its viewport members, their state and
  coverage counts, and badges for unfinished crawls, running jobs, stale scores and not-measured
  members (G1 brief view 1a). Each set opens a crawl set page (view 1b), and each member links to a
  minimal states index for its snapshot (view 1c). The read library fills the facts (C11
  listCrawlSets, SnapshotSummary coverage, chunksCompleted and scores.stale); Badges.tsx owns their
  display. No scores, colour scales, sorting, filters or Measure buttons appear.

  Background:
    Given every command runs through scripts/env.sh (the lane wrapper in a lane)

  # ---------- AC5: read library (test/read-sets.test.ts) ----------

  Scenario: The pinned coverage rule, applied per state
    Given a hand-built snapshot with states that are unexplored, explored with actionsCapped > 0,
      explored and depth-capped, explored with neither cap, and unexplored with both caps
    When listCrawlSets() summarises it as a set member
    Then unexplored = !explored, partial = explored && (actionsCapped > 0 || depthCapped),
      complete = explored && actionsCapped == 0 && !depthCapped
    And a depth-capped state counts as partial
    And src/read/sets.ts exports that one rule (stateCoverage), the same function src/measure uses

  Scenario Outline: chunksCompleted comes only from a CheckpointV2
    Given a member whose checkpoint.json is <checkpoint>
    When listCrawlSets() runs
    Then that member's chunksCompleted is <chunks>

    Examples:
      | checkpoint                                                   | chunks |
      | absent                                                       | 0      |
      | the crawler's v1 shape { graph, queue, sigParts }            | 0      |
      | { checkpointVersion: 2, chunk: { completed: 3, ... }, graph } | 3      |
      | checkpointVersion 2 with chunk.completed not a whole number  | 0      |
      | not JSON                                                     | 0      |

  Scenario: scores.present and scores.stale follow scores.json and the C2 staleness check
    Given members with no scores.json, a fresh scores.json, and a scores.json written before graph.json changed
    When listCrawlSets() runs
    Then the first has scores { present: false, stale: null }
    And the second has scores { present: true, stale: null }
    And the third has scores { present: true, stale: "graph-changed" }
    And listSnapshots() reports the same scores for the same snapshots

  Scenario: A scores-set.json member hash that no longer matches marks the set's scores stale
    Given a measured set whose scores-set.json lists a member scoresHash that differs from that member's scores.json bytes
    When listCrawlSets() runs
    Then the set's scoresSetStale is true
    And with matching hashes it is false, and with no scores-set.json it is false

  Scenario: running comes from an active job's queue file, not from set.status
    Given set B with status "unfinished"
    And ARIADNE_HOME/jobs/<id>.json is an active job (queued or running)
    And ARIADNE_HOME/queue/<id>.json is a QueueJob with setId = set B's id
    When listCrawlSets() runs
    Then set B has running = true and every other set running = false
    And a finished job (done, failed or cancelled) with the same queue file gives running = false
    And an active job with no queue file, or a queue file naming another set, gives running = false
    And a queue file that is a symlink out of ARIADNE_HOME is ignored

  Scenario: Sets are listed newest first, with one viewport row per manifest viewport
    Given set A (desktop, tablet, mobile, all crawled) created before set B (desktop crawled, mobile pending)
    When listCrawlSets() runs
    Then it returns [B, A] with id, target, role, mode, createdAt and status from set.json
    And B.viewports lists desktop (crawled, snapshot id) and mobile (pending, snapshot id null)
    And B.members holds the SnapshotSummary of desktop only

  Scenario: One bad set never breaks the list
    Given a set directory whose set.json is malformed, and a directory under sets/ that is not a set id
    When listCrawlSets() runs
    Then the malformed set is listed as an UnreadableCrawlSet: id, createdAt (from the id) and running only (readable: false)
    And the directory that is not a set id is not listed
    And a sets/ directory that is a symlink out of the runs root lists nothing

  Scenario: A member whose graph cannot be read is not summarised
    Given a set member whose graph.json has a non-string target or viewport name
    When listCrawlSets() and listSnapshots() run
    Then neither returns a SnapshotSummary for it (no crash, no non-string field reaches the UI)

  Scenario: The home view reads each member graph once
    Given sets A and B, a loose snapshot and a copy stamped with set A that its manifest does not list
    When listRuns() runs
    Then it returns listCrawlSets() and, as others, the two snapshots outside every manifest
    And every graph.json is opened exactly once
    And a finished snapshot's v1 checkpoint.json is read only to its first 64 bytes

  Scenario: "Not measured" comes from a typed error, never a message
    Given a snapshot with no scores.json, a measured one whose graph.json is a symlink out of the runs root,
      a measured one whose scores.json is such a symlink, and an unknown id
    When loadScores runs on each
    Then only the first throws NoScoresError; the others throw a plain NotFoundError

  Scenario: No module under src/read imports node:sqlite
    When the import graph is walked from src/read/index.ts and from src/read/sets.ts
    Then no module reached imports node:sqlite, src/store.ts, src/crawler.ts, src/lock.ts or playwright

  Scenario: The front door stays id-only
    Then createReadApi() exposes listCrawlSets, which takes no arguments
    And src/read/index.ts exports nothing new that takes a path or a root

  # ---------- AC1-AC4: '/' on the production standalone build (ui/e2e/crawl-sets.spec.ts) ----------

  Scenario: Both sets are listed newest first with their member rows
    Given the e2e runs root holds set A (fixture at desktop, tablet, mobile, measured) and set B (desktop crawled, mobile pending)
    When '/' loads
    Then the h1 reads "Crawl sets" and shows the count 2
    And set B's panel comes before set A's
    And each panel shows target, role, a mode tag, the created time and an "Open set" link
    And each member row shows viewport name and class, crawl status, state count and coverage counts
      (complete, partial, unexplored, each an icon plus a number with a text equivalent)
    And each crawled member row has a "States" link to /snapshots/<id>/states

  Scenario: Unfinished crawl and pending
    When '/' renders
    Then set B carries the "Unfinished crawl" badge
    And set B's mobile row shows "pending" and dashes for its counts
    And set A carries no "Unfinished crawl" badge

  Scenario: Stale scores and not measured
    Given the e2e generator rewrote set A's tablet graph.json bytes after measuring
    When '/' renders
    Then set A carries the "Stale scores" badge
    And set A's tablet row shows "Stale: graph changed"
    And set A's desktop and mobile rows show "Measured"
    And set B's desktop row (crawled, no scores.json) shows "Not measured"

  Scenario: Running replaces Unfinished crawl
    Given ARIADNE_HOME/jobs/<id>.json is a running job and ARIADNE_HOME/queue/<id>.json has setId = set B's id
    When '/' renders
    Then set B shows "Running" and not "Unfinished crawl"
    And removing the job brings "Unfinished crawl" back

  Scenario: Loose snapshots are listed under Other snapshots
    When '/' renders
    Then snapshots that belong to no listed set (the xss-fixture snapshot) are listed under "Other snapshots"
      with a States link each
    And no payload runs (XSS harness; '/' shows ids, slugs and counts only)

  # ---------- crawl set page (brief view 1b) ----------

  Scenario: Open set
    When "Open set" is followed for set A
    Then /sets/<set A id> shows the breadcrumb "Crawl sets › fixture · signed-out", the h1, the set badges,
      fact tiles (mode, config path) and the members table with a States link per crawled member
    And an unknown set id returns 404

  # ---------- AC6: states index (brief view 1c) ----------

  Scenario: A member link opens the states index
    When the States link of set A's desktop member is followed
    Then /snapshots/<id>/states lists every state of that snapshot
      with route, title, dialogs, discovery depth, control count and a coverage label (icon plus word)
    And each route links to /snapshots/<id>/states/<stateId>

  Scenario: Crawled text on the states index is shown literally
    Given the synthetic xss-fixture snapshot
    When /snapshots/<xss id>/states loads with the XSS harness armed
    Then both text payloads are visible as literal text, no dialog fired and window.__xss is undefined

  Scenario: A damaged graph does not break the states index
    Given a snapshot whose states hold null and non-object entries, a state with non-string fields,
      and a snapshot.crawlSet that is not a set id
    When /snapshots/<id>/states loads
    Then it answers 200 with one row per object state, odd fields shown as nothing,
      and no set link in the breadcrumb
    And '/' still renders and leaves that snapshot out

  Scenario Outline: Bad snapshot ids return 404
    When <path> is requested
    Then the response is 404 with the "Not found" page

    Examples:
      | path                                   |
      | /snapshots/a..b/states                 |
      | /snapshots/..%2F..%2Fetc/states        |
      | /snapshots/no-such-snapshot/states     |

  # ---------- AC7: accessibility ----------

  Scenario: Zero axe violations and badges in words
    When '/', /sets/<set A id>, /snapshots/<id>/states and the xss states index are scanned with @axe-core/playwright
      (wcag2a, wcag2aa, wcag21a, wcag21aa), in light and dark colour schemes
    Then there are zero violations
    And every badge has its meaning in visible text next to an aria-hidden icon

  # ---------- carried over: scores and curves assertions moved off '/' ----------

  Scenario: The measured copy's scores line and the curves line live on its states index
    Given the measured copy "scores-e2e" (ui/e2e/scores-curves.spec.ts)
    When /snapshots/scores-e2e/states loads, with and without ARIADNE_CURVES_REPO
    Then [data-scores] and [data-curves] read as they did on '/' before (uncalibrated, the curves name, unavailable)

  # ---------- AC8 ----------

  Scenario: Every gate passes and the sandbox HOME stays empty
    When typecheck, the targeted unit tests, `npm --prefix ui run build` (check-trace) and `npm --prefix ui run test:e2e` run
    Then all pass and posttest:e2e finds the sandbox HOME empty
