Feature: flayr-judge-once: judge the signed-in crawl of the pinned flayr preview once, from its stored screenshots
  Planner decision 30: the set is the signed-in crawl of the pin (flayr PR 4983, commit a0bafa47, its own backend,
  the +clerk_test user with seeded data), all three members. The stored screenshots are cut into viewport tiles and
  judged once through the tile mode of judge-session.ts with the calibrated settings. No tile is sent before the
  owner's yes. Nothing is sent to flayr. The plan ceiling is USD 100.

  Background:
    Given the three member run folders of the pin crawl, read only
    And the pin record of the pin (ARIADNE_HOME/pins/flayr.json)
    And scenarios/ui-quality/judge-settings.yaml, rubric.yaml and flayr-rubric-overlay.yaml as committed at HEAD
    And the host ledger and its committed copy

  Rule: run eligibility [SEC]
    Scenario: a signed-in pin run is eligible
      Given a run folder whose graph.json snapshot names target flayr, a pin citation with repo, pr, commit, deploymentId and url,
        signIn.email matching +clerk_test@, and clerk.frontendApi on <slug>.clerk.accounts.dev
      And a pin record whose environment is a Preview one and which agrees with the citation on repo, pr, commit, deploymentId and url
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
        | snapshot.signIn       | missing                                 |
        | snapshot.signIn.email | not a +clerk_test address               |
        | snapshot.clerk        | a production Frontend API host          |
        | snapshot.target       | not flayr                               |
        | snapshot.startUrl     | not on the pin's origin                 |

    Scenario: the account address is never copied
      When the tile list is written
      Then it records that the role is a +clerk_test user on a development instance, and not the address

  Rule: tiling
    Scenario: a full-page screenshot is cut into viewport tiles, top to bottom
      Given a state whose screenshot is 1440 x 2000 on the desktop member (1440 x 900) and a cap of 3
      Then it gives tiles 0, 1 and 2, each a PNG of exactly 1440 x 900
      And tile 2 holds 200 px of the page and 700 px of padding in the source's bottom-left colour, recorded as padded_px 700
      And each tile records its source image path and SHA-256, the state id, member, route and tile index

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
      Given no owner-gate record, or one for another tile list hash, or one without the date and wording of the yes
      When the tile session is started
      Then it is refused before the key and before any ledger line

    Scenario: the gate record
      Then it names who said yes, when, the wording, the option chosen, the tile list's SHA-256 and who recorded it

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

    Scenario: a re-judge needs a recorded reason
      Given a resumed run whose previous run has tiles that failed
      Then those tiles are judged again only with --rejudge-reason, which is recorded with their spend apart

  Rule: overlay, records and report
    Scenario: applicability from the overlay
      Then the rubric each tile is judged with has the criteria of rubric.yaml and the applicability of the overlay for its persona
      And a draft overlay refuses a session

    Scenario: findings go to the flayr record
      Then findings go to docs/runs/<date>-flayr-judge-once.findings.json, never to docs/ui-quality/findings.json or a scorecard
      And each id is "f-" + 12 hex of sha256(canonicalJson) of its content with target flayr; text and region obey the C12 character rule

    Scenario: the report
      Then it groups counted blocker and major findings by route and member, links each to its tile and source screenshot,
        lists unscored cells and unjudged states, the model version, the SimMan SHA, the pin, the backend preparation and the total spend,
        and says the judge detects gross defects and does not grade moderate quality; routes are not ranked by score
