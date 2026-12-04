Feature: flayr-judge-once: judge the signed-in crawl of the pinned flayr preview once, from its stored screenshots
  Planner decision 30: the set is the signed-in crawl of the pin (flayr PR 4983, commit a0bafa47, its own backend,
  the +clerk_test user with seeded data), all three members. The stored screenshots are cut into viewport tiles and
  judged once through the tile mode of judge-session.ts with the calibrated settings. No tile is sent before the
  owner's yes. Nothing is sent to flayr. The plan ceiling is USD 100.

  Background:
    Given the three member run folders of the pin crawl, read only
    And the pin record in the Ariadne home the run was made from (<lane>/home/pins/flayr.json beside <lane>/runs/<run>)
    And scenarios/ui-quality/judge-settings.yaml, rubric.yaml and flayr-rubric-overlay.yaml as committed at HEAD
    And the host ledger and its committed copy

  Rule: run eligibility [SEC]
    Scenario: a signed-in pin run is eligible
      Given a run folder whose graph.json snapshot names target flayr, a pin citation with repo, pr, commit, deploymentId and url,
        signIn.email matching +clerk_test@, and clerk.frontendApi on <slug>.clerk.accounts.dev
      And the pin record of the run's own Ariadne home (a regular file of mode 0600, owned by this user, in a pins folder no one else
        can write) whose environment is a Preview one and which agrees with the citation on repo, pr, branch, commit, deploymentId,
        url and recordedAt
      When the tile list is made
      Then the run is accepted and its member is its snapshot's viewport name

    Scenario Outline: any other run is refused before a tile is cut
      Given a run folder whose <field> is <value>
      When the tile list is made
      Then it is refused naming <field>, and no tile file is written
      Examples:
        | field                 | value                                   |
        | snapshot.pin          | missing (a signed-out or unpinned run)  |
        | pin record            | environment Production                  |
        | pin record            | another deploymentId than the citation  |
        | pin record            | another branch or recordedAt            |
        | pin record            | only beside the run, or passed by flag  |
        | snapshot.states       | two states with one id                  |
        | run folders           | two runs of one member                  |
        | snapshot.signIn       | missing                                 |
        | snapshot.signIn.email | not a +clerk_test address, or a list    |
        | snapshot.clerk        | a production Frontend API host          |
        | snapshot.target       | not flayr                               |
        | snapshot.startUrl     | not on the pin's origin                 |

    Scenario: the account address is never copied
      When the tile list is written
      Then it records that the role is a +clerk_test user on a development instance, and not the address

  Rule: tiling
    Scenario: a full-page screenshot is cut into viewport tiles, top to bottom
      Given a state whose screenshot is 1440 x 2000 on the desktop member (1440 x 900) and a cap of 3
      Then it gives tiles 0 and 1 at y 0 and 900, and tile 2 at y 1100, each a PNG of exactly 1440 x 900 and none padded
      And tile 2 records aligned bottom and overlap_px 700 (decision 31)
      And each tile records its source image path and SHA-256, the state id, member, route and tile index

    Scenario: a small remainder gives no extra tile
      Given a state whose screenshot is 1440 x 1900 on the desktop member and min_last_fraction 0.25
      Then it gives tiles 0 and 1 only, and 100 px below tile 1 are recorded as uncovered

    Scenario: an image narrower or wider than the viewport is not cut
      Given a state whose image is 1400 or 1500 px wide on the desktop member
      Then no tile is cut for it, and it is listed as unjudged with the reason and counted (decision 31)

    Scenario: the cap per state
      Given a state of 5 tiles and a cap of 2
      Then tiles 0 and 1 are cut and the state records 5 tiles in all, 2 listed

    Scenario: a viewport-only fallback image is one tile
      Given a state whose image is one viewport high, with a screenshotNote
      Then it gives one tile and the tile records the note

    Scenario: the capture is measured, not taken from the crawler's label
      Given the crawler stores its viewport-height fallback with kind full-page
      Then full page, viewport only or none is decided from the stored image's own measured height against the member's
        viewport height (taller: full page; one viewport or less: viewport only; null screenshot: none)
      And the tile records the measured capture and the stored label apart
      And an image whose measured size differs from the state's record is not cut and is listed as unjudged
      And the dry projection counts full-page and viewport-only images from the measured heights

    Scenario: a state with no screenshot is listed as unjudged
      Given a state whose screenshot is null with a screenshotNote
      Then no tile is cut for it, and it is listed as unjudged with its note and counted

    Scenario: the run folders do not change
      When the tile list is made
      Then the SHA-256 of every file in every run folder is the same before and after, and both lists are recorded
      And every tile is a new file under /pantheon/scratch

  Rule: projection and the stop for the owner
    Scenario: the projection is printed before any call
      Given the tile list and asks 5 from judge-settings.yaml
      When the session is projected
      Then it prints tiles x asks x the measured cost per ask (cost_per_image_usd / asks), plus the 55 set images once,
        plus the failure allowance at the worst case, and the ledger's current total
      And it prints the worst-case reservation and whether it fits the headroom

    Scenario: over the ceiling, the story stops with options
      Given a projection that would take the plan total over USD 100
      Then it stops (exit 5) and prints the options with their tile counts and costs:
        first tile per state, fewer asks (3), fewer members, one state per route

    Scenario: a dry projection on the run folders
      When flayr-tiles.ts --dry runs on run folders
      Then it prints states, images, the full-page heights in tiles (median, 90th percentile, max), and tiles and cost at caps 1, 2, 3 and uncapped
      And writes no tile

  Rule: the owner gate (decision 30)
    Scenario: no gate, no session
      Given no owner-gate record, or one for another tile list hash or overlay hash, or one without the date and wording of the yes,
        or one that is not a committed, unchanged file of the checkout, or one whose figures are not the settings' for this list
      When the tile session is started
      Then it is refused before the key and before any ledger line

    Scenario: the gate record
      Then it names who said yes, when, the wording, the option chosen, the tile list's and the overlay's SHA-256, the projection,
        the reservation, the failure allowance, the most beyond the projection ("at most USD X") and who recorded it

    Scenario: no yes for a list that cannot reserve
      Given a projection whose worst-case reservation does not fit the ledger's headroom
      Then project exits 13, gate refuses and the session refuses before any call, naming the reservation rule and checkpoint C2
        (calibration.md 10.5)

    Scenario: the story runs once: the ledger is the authority (planner ruling, review round 2 R2-M1)
      Given the spend ledger holds any line of a flayr-judge-once tile session
      When a fresh tile session is started, on that gate or on a new one
      Then it is refused (tile-session-exists) before the key and any ledger line, whatever the gate's marker says
      And it is refused the same with the marker deleted, after git clean -fdx or git stash -u, in a fresh clone, or in a
        second checkout of the repository
      And the reservation checks the rule again under the ledger lock

    Scenario Outline: a resume only of the session the ledger names as the latest
      Given a chain of tile sessions in the spend ledger
      When <run> is resumed <where>
      Then it is <outcome>

      Examples:
        | run                                                    | where                         | outcome                           |
        | a run that has a successor                             | with its resumed_by.json gone | refused (resume-not-latest)       |
        | a run that has a successor                             | in a fresh clone              | refused (resume-not-latest)       |
        | the latest run                                         | in a fresh clone              | allowed                           |
        | a session folder copied under an id the ledger lacks   | anywhere                      | refused (resume-not-latest)       |
        | the latest run whose own spend is not the ledger's     | anywhere                      | refused (resume-ledger-disagrees) |

    Scenario: no other session may be labelled with the story (review round 3, R3-M1)
      When set mode, walk mode, view mode, --list-models or simman-smoke.ts is given --story flayr-judge-once
      Then it is refused (one-run-story, exit 2) before the key and before any ledger line, naming planner decision 23
      And ledger.ts refuses a reservation of the story without the tile-mode guard, and a settlement of it without its
        reservation, whoever calls it
      And the story's one run is still there to be made

    Scenario: sessions started together (review round 3, R3-n2)
      Given three fresh tile sessions that pass the early check and reach the reservation together
      Then exactly one reservation line is written and one key resolved
      And the other two are refused (tile-session-exists) and leave no folder and no lock file

    Scenario: the refusal says how the rule is reopened
      Then tile-session-exists names the one-run rule of planner decision 23 (the owner's "judge once") and says that
        reopening it is the owner's decision, recorded by the planner, and needs a change to the code; a new gate does not

    Scenario: the markers are the readable record
      Then the gate's <gate>.used.json and a run's resumed_by.json are still written
      And the integrate step commits <gate>.used.json beside the gate record

  Rule: every tile is re-derived before the key [SEC]
    Scenario: a tile not cut from an eligible run is refused
      Given a tile list or tile made by hand: a source outside an eligible run folder (or through a link out of it), a source
        whose hash differs, a state that does not point to the source, a window that is not the tiler's, or a tile that is not
        the re-cut of its source
      When the tile session is started
      Then it is refused before the key and before any ledger line

    Scenario: the re-cut is compared on decoded pixels (R2-m4)
      Given the tile list records each tile's pixel hash (8-bit RGBA) and the image tool's version
      When a tile's file is the same pixels encoded again, its file hash updated
      Then the session is not refused
      When one pixel of a tile is changed, its file and pixel hashes updated
      Then it is refused (tile-recut-differs)
      And the source is read once: opened, hashed and cut from the same bytes

  Rule: the tile mode of judge-session.ts
    Scenario: settings from judge-settings.yaml only
      When the tile session starts
      Then provider, model, temperature, thinking and asks are the settings file's; a differing flag is refused before the key

    Scenario: the calibration set is judged once in the same session, first
      Then the set entries are judged before any tile, under the one reservation and the one model-version stop
      And the session stops before the first tile when the re-judged set is outside recal_tolerance or fails usable_if
      And after the session calibration-table.ts --recal on its folder must exit 0

    Scenario: model-version stop
      Given a report whose model.reported is not the calibrated reported_version
      Then the session stops (exit 8) and keeps no report, with no re-judge

    Scenario: session kind tiles is never a grade
      Then session.json records mode tiles, kind tiles
      And scorecard.ts readGradedSession refuses it

    Scenario: the prompt holds no route, URL or query string
      Then each child gets the tile image, view flayr, page state signed-in, and context { size, scroll_stop } only

    Scenario: resumable
      Given a tile session that was interrupted after k tiles
      When it is started again with --resume on its folder
      Then the k judged tiles (and the set) are carried with their recorded SHA-256 and not judged again
      And only the tiles not yet judged are sent
      And a run that is not the latest of its chain cannot be resumed

    Scenario: a run killed outright
      Given a tile session killed with SIGKILL after k reports (no session.json), its judge child still asleep
      Then its progress journal (written with fsync and an atomic rename after each report) holds the k reports
      And it names the judge child's process id and start time, written before the child is sent anything
      And settle-dead and --resume are refused (child-running) while that child lives, saying how to end it by its group
      And --resume refuses it until flayr-judge.ts settle-dead settles its open reservation
      And settle-dead settles from the folder: each invocation started (its stderr file, or named by the journal) at its
        report's measured usage when the report is there with its recorded SHA-256, else at its worst case
      And the resumed run carries the k reports byte for byte

    Scenario: a run killed between its reservation line and its first call (review round 3, R3-m1)
      Given a tile session writes its id, its folder, both locks and a first journal (phase reserving) before its
        reservation line
      When it is killed with SIGKILL right after that line
      Then no key was resolved and nothing was sent
      And settle-dead releases the reservation at USD 0, but not when the folder or journal shows a call or a child
      And --resume of it then runs the chain with no reason needed
      And a reservation refused under the guard leaves no folder and no lock file

    Scenario: a lock file made again is not the session's lock (review round 3, R3-m2)
      Given the journal records the device and inode of both lock files as the session took them
      When a lock file at the same path has another inode
      Then settle-dead refuses (lock-replaced)

    Scenario: a session ends its judge child
      When a tile session is stopped with SIGTERM or SIGINT
      Then it ends the recorded child by its process group, never by a pattern

    Scenario Outline: a journal made by hand settles nothing (R2-m1)
      Given a tile session holds <session folder>/session.lock and <ledger>.sessions/<id>.lock for its whole life,
        and hands the folder lock to its judge child
      When settle-dead is given <folder>
      Then it is refused (<rule>)

      Examples:
        | folder                                                             | rule                 |
        | a live session's folder with its journal naming a dead process     | still-running        |
        | a dead session's folder whose child lives, the journal not naming it | still-running      |
        | a copy of the journal in another <out>/sessions/<id>/ folder       | journal-other-folder |
        | a folder whose name is not the session id                          | journal-other-folder |
        | a journal with no process id, start time or session id             | bad-journal          |
        | a session the ledger holds no reservation of                       | unknown-session      |
      And a journal that claims nothing ran settles every invocation the folder or journal shows at its worst case, not USD 0

    Scenario: a re-judge needs a recorded reason
      Given a resumed run whose previous run has tiles that failed or were paid for and not judged
      Then those tiles are judged again only with --rejudge-reason, which is recorded and reported as a re-judge with its spend apart
      And tile mode never re-judges by itself

    Scenario: a report named but missing on disk
      Given the run to resume names a report that is missing or changed on disk
      When it is resumed without --rejudge-reason
      Then it is refused (resume-report-missing), saying the tile was paid for and is judged again only with --rejudge-reason
      And with a reason that tile is judged again as a re-judge with its own spend

    Scenario: the stop rules
      When failed calls of the chain reach the projection's failure allowance, or three tiles fail in a row,
        or the next invocation could take the chain past the projection plus the most beyond it
      Then the session stops, resumably, and records the stop rule
      And three in a row counts across a resume (the count is carried in the run's record)

    Scenario: a set entry fails
      Given a calibration set entry with no report
      Then the session exits 4 (set-incomplete, not drift) and stays resumable

  Rule: overlay, records and report
    Scenario: applicability from the overlay
      Then the rubric each tile is judged with has the criteria of rubric.yaml and the applicability of the overlay for its persona
      And a draft overlay refuses a session
      And cleanliness and hierarchy-density are asked on tile 0 only; touch-comfort is not asked (decision 31)

    Scenario: findings go to the flayr record
      Then findings go to docs/runs/<date>-flayr-judge-once.findings.json, never to docs/ui-quality/findings.json or a scorecard
      And each id is "f-" + 12 hex of sha256(canonicalJson) of its content with target flayr; text and region obey the C12 character rule

    Scenario: the report
      Then it groups counted blocker and major findings by route and member, links each to its tile and source screenshot,
        lists unscored cells and unjudged states, the model version, the SimMan SHA, the pin, the backend preparation and the total spend,
        and says the judge detects gross defects and does not grade moderate quality; routes are not ranked by score
      And it says the judge was calibrated with Ariadne's own personas and views, not flayr's
      And it lists the criteria not judged and why, with touch-comfort among them
      And it and every committed file print a route's path only, query text dropped, with the count of states per path
      And per state it gives the page px no tile covers, the states cut by the cap ("k of n tiles listed") apart from
        those with a remainder under min_last_fraction

  Rule: the one run, as the operator keeps it (review round 3, R3-n4)
    Scenario: the ledger copy and the marker are committed as soon as the first session has reserved
      When the first tile session has reserved
      Then it prints "commit now" with the ledger copy command and the marker path
      And the operator commits docs/ui-quality/spend-ledger.jsonl and <gate>.used.json then, not at integrate

  Rule: the crawl layout (R2-m3)
    Scenario: a run can be checked before tiles are cut
      When flayr-tiles.ts --check-run <run folder> is run
      Then it prints the runs folder, the Ariadne home it expects (<base>/home), the pin record path it looked for
        (present or MISSING), the snapshot's pin name and source, and eligible or NOT eligible [rule] with why
      And it exits 0 only when every run given is eligible
      And docs/ui-quality/flayr-crawl-layout.md gives the layout: ARIADNE_HOME=<X>/home, ARIADNE_RUNS=<X>/<folder>,
        the pin recorded into that home, the snapshot citing it with pin.source record
      And it spells out the shared home (ARIADNE_HOME=/pantheon/shared/ariadne/home, ARIADNE_RUNS=/pantheon/shared/ariadne/runs,
        ariadne pin record before the first chunk, --check-run after the first chunk) and that run folders are never
        moved or renamed after the crawl
