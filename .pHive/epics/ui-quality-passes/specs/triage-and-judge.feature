Feature: Triage and judge (planner decision 32)
  Code decides what code can decide; the judge sees one tile per distinct screen,
  the tiles code flags for confirmation, and a seeded 10% random sample (at least 2 per member or size).
  Tile sessions and walk sessions judge only the triaged list with per-tile / per-image criteria,
  write Q3 (judged.json) into each member run folder, and never make a paid call in this story.

  Scenario: Crawl-form triage writes deterministic Q4 from findings.json
    Given a member run folder with graph.json and findings.json (Q1)
    When `ariadne check --triage <run|set> --out <folder>` runs
    Then it writes `<folder>/triage.json` (contract Q4, schema 1, kind "ariadne-triage", form "crawl")
    And every judged state lists its reason (representative, flagged with checks, random), image_sha256, tiles, and per-tile asked criteria
    And every non-judged state is listed in not_judged with its reason (same-image, same-screen naming the representative, decided-by-code, not-sampled, or unjudged with the tiler's reason)
    And running twice produces byte-identical files
    And a member with no findings.json is refused with exit 1 and nothing written

  Scenario: Research triage.mjs reproduction and check-stored-rules comparison
    Given the stored runs and the triage rule in research-flag test mode (triage.mjs definitions)
    When triage runs in test mode
    Then it reproduces triage.mjs counts on the signed-in sample (20 states / 21 tiles) and any synthetic/stored run
    And with check-stored-rules findings.json the counts and explained differences are recorded

  Scenario: Random share comes only from scenarios/ui-quality/triage.yaml
    Given scenarios/ui-quality/triage.yaml with r 0.10, min 2, and a committed seed
    When triage runs repeatedly on the same member with an unchanged seed
    Then the exact same random states are selected every time
    And no CLI flag or environment variable overrides r, min, or seed

  Scenario: Capture-index form selects first C1 page state plus seeded random share
    Given a capture index (C5), the view manifest (C1), and the C8 known-failure files at its build
    When capture-index triage runs for desktop and phone
    Then per size it picks each view's first C1 page state plus max(2, ceil(0.10 * remaining)) by seeded hash
    And every judged image asks hierarchy-density and cleanliness, plus readability when a geometry check-3/check-10 or sweep check-7 C8 file matches that view and size
    And on baseline index 4a8ab68 (56 desktop and 56 phone states over 18 views) it selects 22 desktop and 22 phone images
    And given an earlier session's list, it includes at least all earlier image keys and their criteria

  Scenario: Tiler cuts only listed tiles and leaves run folders unchanged
    Given a Q4 crawl triage list and eligible runs
    When the tiler runs with --triage
    Then it cuts only the listed tiles with viewport-size windows, never padded, bottom-aligned last tile, and min_last_fraction
    And it re-derives every tile from its source before any judge call
    And every file of every run folder has identical SHA-256 hashes before and after

  Scenario: [SEC] Tiler accepts exactly three eligibility classes and refuses all else
    Given runs of class (a) signed-in flayr pin, (b) ariadne-ui loopback with C6 instance record, and (c) approved signed-out public target
    When the tiler checks eligibility
    Then valid runs of all three classes are accepted
    And any run missing one required field in any class (or an unapproved target, non-loopback ariadne-ui, or signed-in public target) is refused

  Scenario: Tile session asks per-tile criteria, supports all three story labels, and writes Q3
    Given a tile list built from a triage list, a confirmed overlay, and a fake SimMan provider
    When a tile session runs under story e2e-self-grade, e2e-public-sample, or flayr-full
    Then each tile is judged with exactly its listed criteria (subset of the overlay), never chosen by the model
    And a tile listing a criterion outside the triage or overlay is refused before any call
    And the calibration set is re-judged once as calibrated and drift-checked
    And only flayr-full enforces the one-run ledger guard
    And on clean completion, judged.json (Q3) is written into each member run folder with cells, counted findings under the C12 character rule, report names, not_judged, criteria_not_judged, spend, and images, leaving all other run-folder files unchanged

  Scenario: Walk mode accepts a capture-index triage list and scorecard distinguishes not-asked from unscored
    Given a capture-index triage list and a fake SimMan provider
    When walk mode runs with --triage
    Then it judges exactly the listed image and persona pairs with the listed criteria and records them in session.json
    And scorecard.ts labels criteria not asked as "not asked (decision 32)" separately from "unscored"

  Scenario: Overlays require ui-designer confirmation and encode readability/cleanliness/tablet rules
    Given flayr-rubric-overlay.yaml, overlays/ariadne-ui.yaml, and overlays/public-template.yaml
    When a session starts with a draft overlay
    Then it is refused before any key or ledger line
    And flayr asks readability on flagged tiles only and keeps cleanliness on tile 0 unless cleanliness_on_flagged_later_tiles is true with a recorded designer reading
    And ariadne-ui maps desktop to desktop-operator and phone to phone-check-in with empty tasks, leaving tablet not judged with reason "no calibrated persona at tablet"

  Scenario: Projection prints per-member size rates, calibration set, reservation, ledger, and story stop line
    Given a Q4 triage list (crawl or capture-index) and a story label
    When flayr-judge.ts project runs with --triage and --story
    Then it prints images per member and size at calibration.md 10.1 rates (desktop 0.0515, phone/tablet 0.0682) scaled by asks/5, the 55 calibration images at 0.055717, failure allowance, reservation (images x 1.5 x 0.055717), ledger total, and the decision-32 story stop line
    And makes no paid call and writes no ledger line

  Scenario: [SEC] No secrets or query text in outputs and strict separation of non-Ariadne results
    Given any triage.json, tile-list.json, prompt input, or judged.json
    When written or verified
    Then any credential, cookie name/value, sign-in address, email, or URL query text is refused by the check-stored-rules scan
    And route strings are paths only
    And non-Ariadne results never write to docs/ui-quality/findings.json or any scorecard
    And scorecard.ts refuses any session of kind "tiles"

  Scenario: [Review round 1] The verified class decides who may be judged, and nothing is made where it may not be
    Given a verified run list of one eligibility class
    When another class's story label, another target's overlay, or a no-call story label is given in any mode
    Then it is refused before the owner gate, any reservation and any key
    And a public run without a signed-out role and a recorded absence of storage state is refused
    And a self run whose instance record has another origin or no C6 mode is refused
    And an --out that overlaps an input run folder is refused by the tiler, tile mode and check --triage before anything is created

  Scenario: [Review round 1] A tile session counts only when everything it publishes was written
    Given a finished tile session
    When the secret scan, a member write or calibration-table.ts --recal fails
    Then session.json records a non-zero exit and every earlier judged.json is as it was

  Scenario: [Review round 1] Nothing asked earlier or flagged by code is dropped silently
    Given an --earlier list with an image key the new index lacks, a sampled state with a flagged later tile, or a criterion the baseline did not ask
    Then the missing key is refused, the flagged tile is cut, and the baseline side reads "not asked (decision 32)"

  Scenario: [Review round 2] A publication of judged.json that died is never read as done
    Given a publisher that exits after any of its durable steps
    Then a reader answers pending for every run whose publication is unfinished
    And recovery completes or undoes it, never while another process holds a run folder

  Scenario: [Review round 2] A path is checked as it is written
    Given an --out with a symbolic link followed by a parent component
    Then it is refused before anything is created

  Scenario: [Review round 2] Several public sites share one session, each under its own confirmed overlay
    Given two approved signed-out sites that use the same state id and route
    Then each tile is asked under its own site's overlay and persona, and each run's Q3 cites that overlay

  Scenario: [Review round 2] Nothing over the line, rejected or left out passes silently
    Then a session over its story stop line is refused before reservation and key
    And a report whose rendered output fails the secret scan writes nothing
    And a state the owner's selection drops is in Q3 as owner-excluded
    And a resume that never launches a browser does not record that stored credentials were loaded

  Scenario: [Review round 3] A resume runs under exactly the overlay and rubric the session started under
    Given a failed tile session, with or without an owner gate
    When an overlay or the rubric differs by any byte, a comment included
    Then --resume is refused before any reservation or key

  Scenario: [Review round 3] A session that judged everything is published without a call
    Given a session that died around its settlement, or whose publication failed
    When flayr-judge.ts publish --session runs with its reports and inputs unchanged
    Then judged.json is published to every run with no key, no call, no reservation and no ledger line
    And a changed report, a changed input or an unsettled session is refused

  Scenario: [Review round 3] A link whose target holds a parent component cannot lead an output into an input
    Given a symbolic link a into a run subfolder and a symbolic link b to a/..
    Then an --out through b is refused before anything is created

  Scenario: [Review round 3] A publication with no record is not discarded once anything was replaced
    Given a publisher that died after its first rename and whose publication.json is gone
    Then recovery from any member is refused, and nothing is removed

  Scenario: [Review round 4] Nothing is published while an image has no report
    Given a tile session with a failed tile
    When it is resumed without --rejudge-reason
    Then the resume exits non-zero, names the tile and --rejudge-reason, and writes neither completed.json nor judged.json
    And once the tile is judged and the result published, a resume answers that it is published already

  Scenario: [Review round 4] A publisher that dies while it stages blocks nothing
    Given a publisher that dies before a run's staged files are in place
    Then recovery of that run is not refused, and the next run removes the staging folder
