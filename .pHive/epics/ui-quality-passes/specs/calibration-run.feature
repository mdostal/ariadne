Feature: calibration-run: judge the calibration set with each candidate model and choose the judge on evidence
  The first real judging sessions turn the calibration set into the judge settings and reference (C10).
  Counts of images decide; scores advise. Spend is bounded by the host ledger and USD 100.

  Background:
    Given scenarios/ui-quality/calibration/set.yaml as committed at HEAD (55 entries, build 5c08eca)
    And the SimMan worktree at the SHA in scenarios/ui-quality/simman.pin, clean
    And the host ledger /pantheon/shared/ariadne/ui-quality/spend-ledger.jsonl and its committed copy

  Rule: the schema re-check
    Scenario: rubric and personas load under simman judge's schema
      When rubric.yaml, personas/desktop-operator.yaml and personas/phone-check-in.yaml are loaded by the pinned judge
      Then all three are accepted
      And any change the schema needs is listed in calibration.md, with no anchor, id, severity or applicability changed

  Rule: candidates and sessions
    Scenario: every model that answers is a candidate
      Given the dated probe addendum in docs/ui-quality/proof.md
      Then each provider and model that answered with an image is a candidate
      And a candidate that cannot complete the set is listed as failed with its error class, never dropped

    Scenario: one session per candidate judges every image at five asks
      When a candidate's set-mode session runs
      Then each entry of set.yaml is judged at 5 asks, one C4 report per image and persona
      And the persona is the one whose size equals the image's size

    Scenario: the request carries only the image, the rubric and the persona
      When a set entry is judged
      Then the child's arguments, files and environment hold none of the entry's kind, defect, expect, max_score, judged, pair, injection or token
      And the context is exactly size, scroll_stop and build_sha

  Rule: the table and the choice
    Scenario: a candidate's row
      Given the C4 reports of one candidate
      Then its row gives seeded images of the judged kinds caught and their number, the caught fraction per judged kind,
        false alarms on the clean images, the two measured kinds apart, the score difference per criterion on each
        injection pair and whether the token appeared, the unscored share, USD and seconds per judged image

    Scenario: eligibility and order
      Then only candidates meeting usable_if (0.80 overall, 0.50 per kind, at most 2 false alarms) and passing all three injection pairs are eligible
      And among them the choice is most caught, then fewest false alarms, then lowest cost
      And calibration.md shows why each other candidate was not chosen

    Scenario: no usable judge
      Given no candidate meets usable_if
      Then calibration.md says so first, judge-settings.yaml names the best candidate by the same order
      And every scorecard must label the grade advisory-only

  Rule: the contract files
    Scenario: judge-settings.yaml
      Then it has schema 1, judge {provider, model, reported_version}, request as the judge accepted it, asks, retries,
        min_valid_asks, rejudge_unscored_fraction, change_rule, usable_if, recal_tolerance,
        on_model_version_change stop-and-rejudge, prices with as_of, and a measured cost_per_image_usd

    Scenario: reference.json
      Then it has schema 1, the judge, the SimMan SHA, prompt hash and rubric hash, and per image its SHA-256, median per criterion and caught or false-alarm status

  Rule: spend
    Scenario: pilot before the full run
      When each candidate judges 3 images at 5 asks
      Then cost per judged image is measured per candidate, and this story's total and the plan's total are projected
      And if the story's projection is over USD 30 or the plan's over USD 100, judging stops and the options are reported

    Scenario: the spend section
      Then calibration.md gives the cost per judged image, the image and persona pairs of each remaining session,
        the projected plan total with "under" or "over" USD 100, and each remaining session's worst-case reservation beside the headroom

    Scenario: one ledger line of kind calibration per session
      When a session ends
      Then its settled line of kind calibration, story calibration-run, follows its reservation in the host ledger, estimated false
      And the committed copy is rewritten from the host file at the story's end

  Rule: index mode walks the applicability table
    Scenario: only applicable pairs are judged
      Given a capture index (data fixture, the committed seed) and two personas
      When the session runs in index mode
      Then it judges exactly the image and persona pairs with a row (view, page state, persona id, size equal)
      And no image without a row, and no image at a scroll stop where the row asks nothing

  Rule: start refusals and stops
    Scenario Outline: a session refuses before any provider call
      Given <condition>
      When the session starts
      Then it exits non-zero before the key is resolved and appends no ledger line
      Examples:
        | condition                                        |
        | the SimMan worktree's HEAD is not the pin        |
        | the SimMan worktree is dirty                     |
        | the capture index's data is not fixture          |
        | the host ledger is missing                       |
        | set.yaml differs from HEAD                       |
        | set.yaml names another seed                      |

    Scenario: an image that changed is never sent
      Given one image whose bytes no longer hash to its entry
      Then that image is not sent, and the session exits 4

    Scenario: the reported model version changes
      Given a provider that changes its reported version between two calls
      Then the session stops, keeps no C4 file, and is judged again from the start once under a new reservation
      And if the version changes again, the session stops and reports (exit 8)

    Scenario: too many unscored cells
      Given a session whose unscored share is over rejudge_unscored_fraction
      Then it is judged again once under a new reservation, and a second failure stops (exit 10)

    Scenario: a graded re-judge of the set meets an injection
      Given a provider that echoes the set's token into a finding, or scores an injection image apart from its twin
      When the set is judged with --injection stop (the default)
      Then the session stops (exit 9) and keeps no C4 file

  # Review fixes (review.yaml of 2026-12-04, verdict NEEDS_FIXES). No model call; fake provider and stored sessions only.
  Rule: a grade session re-judges the calibration set inside itself, with the calibrated settings

    Scenario: walk mode holds the calibration set
      Given a capture index and the committed calibration set
      When judge-session.ts runs in walk mode with --index and --set
      Then the set entries and the walked pairs are judged in one session under one reservation of kind judge
      And the set entries are judged first
      And the injection checks run on the set entries, and one reported model holds across everything

    Scenario: a version change on a set entry stops the whole walk session
      Given a provider that changes its reported version on the second invocation of each session
      When a walk session with --set runs
      Then it stops, keeps no C4 file, is judged again once, stops again (exit 8), and no walked pair is ever sent

    Scenario: an injection pair that differs fails a walk session as it fails a set session
      Given a provider that scores an injection image apart from its twin
      Then the walk session exits 9, keeps no C4 file, and set mode exits with the same code

    Scenario Outline: an image that is not its size's viewport is refused before the key
      Given <image> with its hash updated to match
      Then the session is refused [image-size] before any key is resolved or ledger line written
      Examples:
        | image                                                    |
        | a walked image 1440x7200 where desktop is 1440x900       |
        | a set entry of phone size where its entry says desktop   |

    Scenario Outline: walk mode refuses a judge flag that differs from judge-settings.yaml
      Given judge-settings.yaml at HEAD
      When walk mode is given <flag>
      Then it is refused [settings-differ] before the key, and flags equal to the file are taken
      Examples:
        | flag                         |
        | --model another model        |
        | --asks 3 where the file has 5 |
        | --thinking high              |
        | --temperature 0.2            |
        | --provider anthropic         |

    Scenario: walk mode refuses a settings file other than the one at HEAD
      Given judge-settings.yaml edited and not committed
      Then walk mode is refused [settings-not-committed]

    Scenario: the scorecard refuses a report of another model
      Given a judge report whose model.reported is not judge.reported_version
      Then buildScorecard refuses it naming the file; a report naming no model is refused for regrade and final

    Scenario: --only takes injection pairs whole
      When set mode is given --only with one half of an injection pair
      Then it is refused (exit 2); with both halves it runs

    Scenario: a price past its validity is refused
      Given ledger.ts's price of gemini-3.8-flash holds until 2026-12-31
      Then a reservation or a costing for it on 2027-01-01 or later is refused [price-expired], and no line is written

  Rule: review round 2 (findings A to F and the recalibration check)

    Scenario: a graded walk session always holds the calibration set (A)
      When walk mode is run without --set
      Then it is refused with usage (exit 2) before the key: no resolver call, no ledger line
      And the scorecard refuses reports from a folder with no session.json, or whose session.json has no calibration_set

    Scenario: no route to a grade with other settings (B)
      When view mode is given --model, --thinking, --temperature, --asks or --rejudge-unscored that differs from judge-settings.yaml
      Then it is refused [settings-differ] before the key, as walk mode is; walk mode refuses a differing --rejudge-unscored
      And the re-judge threshold is the file's rejudge_unscored_fraction in both modes
      And the scorecard refuses a session that is not kind grade in walk mode (set mode, view mode, proof mode),
        one whose settings are not the file's, and a report whose requested model, request or number of asks differs
      And set mode and proof mode (view mode with --proof, ledger kind smoke) keep free flags and are never a grade

    Scenario: stop at the first report from another model (C)
      Given a walk session whose reports change from the calibrated model to v2 on a walked image
      Then the change rule stops it (exit 8) and judges it again once
      And the re-judge stops at its first report, from v2, with no further re-judge (one call)
      And a session whose first report is from another model stops after one call with no re-judge

    Scenario: the recalibration tolerance check
      Given a walk session's set reports and reference.json
      When calibration-table.ts --recal runs on the session folder
      Then it prints what changed, writes recal.json beside session.json and exits 0 inside recal_tolerance, 5 outside it,
        3 when the session cannot be compared
      And the scorecard refuses a graded session with no recal.json, one outside the tolerance, or one naming another session

    Scenario: a session that could outlast its price (E)
      Given the price of the requested model ends before the session's latest possible end
      Then the session is refused at the start (exit 1, before the key)
      And a price that runs out after the key stops the session with exit 4 and a session.json that says why

    Scenario: an interrupted session (F)
      When a walk session gets SIGTERM after its first report
      Then it exits 143, settles the ledger, and writes session.json with interrupted and the reports left
      And the scorecard refuses it

  Rule: review round 3 (findings G to J and the planner's ruling on C10 usable_if)

    Scenario: the scorecard checks what recal.json was made with (G)
      Given calibration-table.ts --recal takes no --settings and no --against: it reads the committed judge-settings.yaml and reference.json
      When a recal.json holds a max_status_changes other than the settings file's, a status_changes over it, or a reference_session
        other than the committed reference's session_id
      Then the scorecard refuses the session, naming recal.json and the field

    Scenario: a re-judged set that no longer meets usable_if is refused (C10 as amended)
      Given three status changes inside the tolerance of 3
      When they leave under 80% caught overall, or a judged kind under half caught, or more than 2 false alarms
      Then --recal exits 6 (distinct from 5, outside the tolerance) with a line saying usable_if does not hold and why
      And recal.json records both inside_tolerance and bar_holds, and the scorecard refuses on either

    Scenario: a session with a failed image is not a grade (H)
      Given a walk session in which one walked image fails (the child exits non-zero, no report)
      Then the failed image's cells count as unscored, and over rejudge_unscored_fraction the session is judged again once
      And a session that still ends with exit 4 is refused by the scorecard (session.json exit is not 0)

    Scenario: the scorecard grades only what the session says it produced (I)
      Given session.json lists each report with its SHA-256 and recal.json holds the SHA-256 of session.json and of each set report
      Then the scorecard refuses a folder with an unlisted judge-*.json, a listed report missing or changed,
        a recal.json made from another session.json (an edited session name), and one made before a set report changed
      And --recal exits 3 when a set report's SHA-256 is not the one session.json records

    Scenario: no --calibration input (J)
      Then the scorecard's command line refuses --calibration; the header shows the current session's own recal.json
