Feature: ariadne judge wires the pinned dostal-tools at motion-transitions 0.1.5 plus the CTA check (motion grading, S9)
  The pin moves to the dostal-tools-internal commit that has both the 0.1.5 motion package and the CTA
  check. tools-judge.json (J1) stays schema 1 and gains two optional fields: catalogueKind on each motion
  option, and a cta part built from the CTA tool run in graph mode. The cta part follows J1's privacy
  rules and the same skip and fail posture as compliance. ariadne summarize gains a "Calls to action
  (suggestions)" section; ariadne check never reads the judge's file.
  Tests: test/judge.test.ts (pin, J1 fields, parts, parse, check, "real package at the pin") and
  test/judge-cta.test.ts (the cta part, --primary, tool exit codes, privacy, the summary section).

  # --- The pin and the checkout (test/judge.test.ts) ---

  Scenario: The pin names the commit that has both tools
    Given configs/dostal-tools.json
    When it is read with readPin
    Then ref is e787555ea09d240089e744d5979bcf63c160ef10 and tag is motion-transitions-v0.1.5
    And cta is scripts/ui/cta_check.mjs beside the motion and compliance paths
    And a pin whose cta path is absolute or holds ".." is refused
    And a pin whose motion, compliance or cta path is empty, holds a backslash or starts with a drive letter is refused

  Scenario: A checkout without the CTA script still gives motion and compliance
    Given a checkout that has the motion package and the compliance script but no CTA script
    When ariadne judge runs
    Then the checkout is not reported missing
    And motion and compliance are built as usual
    And the cta part is skipped with a reason naming the missing script
    And judge exits 0

  # --- catalogueKind on motion options (test/judge.test.ts) ---

  Scenario: Each motion option carries its catalogue kind
    Given a motion package whose catalogue maps hold-to-confirm to solid-buttons
    When ariadne judge runs on the judge fixture
    Then every hold-to-confirm option, in screens and in ranked, has catalogueKind "solid-buttons"

  Scenario: An option with no catalogue entry has no catalogueKind
    Given a motion option whose transition is not in the package's catalogue
    When the motion part is built
    Then that option has no catalogueKind key at all
    And the motion part is still checked

  Scenario: An older motion package without catalogue kinds writes options without the field
    Given a motion package whose catalogue entries carry no catalogueKind
    When the motion part is built
    Then no option has a catalogueKind key

  # --- Reading J1 (test/judge.test.ts) ---

  Scenario: An old tools-judge.json without cta or catalogueKind is accepted
    Given a schema 1 tools-judge.json with compliance and motion but no cta part and no catalogueKind
    When it is parsed with parseJudge
    Then it is accepted
    And its cta part reads as absent

  Scenario: A new tools-judge.json with a cta part round trips
    Given a tools-judge.json written by this judge with a checked cta part
    When it is parsed with parseJudge
    Then it is accepted
    And the cta part equals what was written

  # --- The tools' environment (test/judge.test.ts) ---

  Scenario: A spawned tool sees only the allow-listed environment, never a planted secret
    Given CLERK_SECRET_KEY, GITHUB_TOKEN and AWS_SECRET_ACCESS_KEY are set in judge's environment
    When the CTA check and the compliance check are spawned (stand-ins that report the names they see)
    Then neither sees any of those names
    And each sees PATH, TMPDIR and LANG, and no name outside the allow-list

  # --- Parts skipped (test/judge.test.ts) ---

  Scenario: No checkout skips all three parts with the reason
    Given no dostal-tools checkout at the pin and ARIADNE_DOSTAL_TOOLS_DIR not set
    When ariadne judge runs
    Then compliance, motion and cta are each "skipped" with the same missing-checkout reason
    And tools-judge.json is written
    And judge exits 0

  Scenario: --no-cta skips only the cta part
    Given a usable checkout
    When ariadne judge runs with --no-cta
    Then the cta part is "skipped" with reason "--no-cta"
    And the CTA tool is not run
    And compliance and motion are what they would be without the flag

  # --- ariadne check is untouched (test/judge.test.ts) ---

  Scenario: ariadne check gives the same findings and exit code after a judge run
    Given a run folder where ariadne check has written findings.json
    When ariadne judge runs on it, with a checked cta part, and ariadne check runs again
    Then the second check exits with the same code as the first
    And findings.json is byte for byte the same

  # --- Motion part privacy (test/judge.test.ts) ---

  Scenario: The motion part redacts an e-mail or the sign-in address with its @ encoded
    Given a motion audit whose screen route, control key, control name and why text hold an e-mail address and the sign-in address
    And their @ is written as @, %40, %2540, &#64;, &#064;, &#x40;, &#X40;, &#x0040;, &commat;, &COMMAT; or the fullwidth ＠
    When the motion part is built
    Then each of them reads "<redacted>" and the path keeps its segments, as "/u/<redacted>/<redacted>/home"
    And the writer accepts the file

  # --- The real package (test/judge.test.ts) ---

  Scenario: real package at the pin
    Given ARIADNE_DOSTAL_TOOLS_DIR points at a dostal-tools-internal checkout at the pinned ref
    And the test is skipped with a reason when the variable is not set
    And a contrast.json beside the fixture where one of its two states has a primary-styled action above the threshold and the other has none
    When ariadne judge runs on the judge fixture with the real tools and --no-compliance
    Then tools-judge.json has dostal_tools.pinned true
    And the motion package version is 0.1.5 and every motion option has a catalogueKind
    And the cta part is checked
    And a generic main action in the fixture, such as "Learn more", appears with a hint that quotes its label
    And the cta note gives the tool's fallback count, 1 of 2 screens

  # --- The cta part (test/judge-cta.test.ts) ---

  Scenario: The CTA tool runs on each member's own graph, never on a URL
    Given a run with two members
    When ariadne judge runs
    Then the CTA tool is called once per member with that member's graph.json in graph mode
    And it is never given a URL
    And each member's tools-judge.json holds its own cta part

  Scenario: The tool's result is mapped, not passed through
    Given the CTA tool returns screens with id, route, title, counts and findings
    When the cta part is built
    Then the part is "checked"
    And each screen becomes { state, path, actions } with state from the screen id and path from the graph's route
    And each action holds only name and hint
    And screens with no flagged actions are left out

  Scenario: The tool's fallback note is kept
    Given the CTA tool's result has a note (an invented string in the test)
    When the cta part is built
    Then the part's note holds that note

  Scenario: A path in the tool's note is cut to its last part, as in a failure reason
    Given the CTA tool's notes name files in the run folder, the checkout and the home folder
    When the cta part is built
    Then each path in the note is cut to its last part

  # --- Privacy (test/judge-cta.test.ts) ---

  Scenario: Paths lose query strings and fragments
    Given a state whose route is "/library?tab=all#top"
    When the cta part is built
    Then that screen's path is "/library"

  Scenario: E-mail addresses and the sign-in address are redacted
    Given a CTA result whose action names, hints and routes hold an e-mail address and the member's sign-in address
    When the cta part is built
    Then each of them reads "<redacted>"
    And the path keeps its segments, as "/u/<redacted>/<redacted>"
    And tools-judge.json is written

  Scenario: A path keeps its shape when one segment holds an e-mail
    Given a screen the graph does not know, whose route is "/u/Ann.Lee@Example.com/home?x=1#top"
    When the cta part is built
    Then its path is "/u/<redacted>/home"

  Scenario: An e-mail or the sign-in address with its @ encoded is redacted in a path, a name and a hint
    Given a CTA result whose route, action name and hint hold an e-mail address and the sign-in address
    And their @ is written as @, %40, %2540, &#64;, &#064;, &#x40;, &#X40;, &#x0040;, &commat;, &COMMAT; or the fullwidth ＠
    When the cta part is built
    Then each of them reads "<redacted>" and the path is "/u/<redacted>/<redacted>/home"
    And the writer accepts the file

  Scenario: The sign-in address is redacted in any letter case, so the member is still written
    Given a member signed in as "tester@localhost"
    And a CTA result whose name, hint and route hold that address in other letter cases
    When ariadne judge runs
    Then each of them reads "<redacted>"
    And tools-judge.json is written and holds the address in no letter case

  Scenario: Hints are cut at 600 characters and names at 300
    Given a hint of 900 characters and a name of 400 characters
    When the cta part is built
    Then the hint is 600 characters ending in "…"
    And a hint of 420 characters is kept whole
    And the name is cut at 300 characters
    And docs/judge.md names the 600-character hint cap

  Scenario: Text the scrub cannot clean in a part other than cta refuses the file
    Given a compliance result whose evidence still holds a credential after scrubbing
    When ariadne judge runs
    Then no tools-judge.json is written for any member
    And judge exits 1

  Scenario Outline: Text the scrub cannot clean in the cta part fails only that part, and judge exits 0
    Given the CTA tool gives <text> that still holds a credential after scrubbing
    When ariadne judge runs
    Then each member's cta part is "failed" with reason "<field> text could not be cleaned" and nothing else
    And compliance and motion are written as they are
    And judge exits 0

    Examples:
      | text                                       | field  |
      | a hint (a bearer credential)               | hint   |
      | an action name (an API key)                | name   |
      | a route (a JWT)                            | path   |
      | a note (a credential value)                | note   |
      | a failure reason (an authorization header) | reason |

  # --- --primary from contrast.json (test/judge-cta.test.ts) ---

  Scenario: --primary names the primary-styled actions per state, across themes
    Given contrast.json with state "home" where light has "Save" at 4.0:1 and "Open" at 1.5:1
    And dark has "Get started" at exactly 3.0:1
    And no measures.json
    When ariadne judge runs
    Then the CTA tool is given a --primary file whose "home" entry is "Save" and "Get started"
    And "Open" is not in it

  Scenario: measures.json sets the threshold
    Given contrast.json with an action at 3.5:1 on state "home"
    And measures.json whose config.laws threshold is 4.5
    When ariadne judge runs
    Then that action is not in the --primary file

  Scenario: A state with no primary action is left out of the primary file
    Given contrast.json where state "lib" has only actions below the threshold
    And state "home" has a sample only from a theme that was not checked
    When ariadne judge runs
    Then the --primary file has no "lib" entry and no "home" entry, not even an empty list

  Scenario: No contrast.json means no --primary
    Given a run folder without contrast.json
    When ariadne judge runs
    Then the CTA tool is called without --primary

  Scenario: The primary file is private, under TMPDIR and removed
    Given contrast.json with primary actions
    When ariadne judge runs, once with the tool succeeding and once with it failing
    Then while the tool runs the primary file is under TMPDIR with mode 0600
    And after the run, in both cases, the file is gone
    And the run folder holds no file but tools-judge.json beside its inputs

  # --- The tool's exit codes and output (test/judge-cta.test.ts) ---

  Scenario Outline: The CTA tool's outcome sets the cta part, and judge still exits 0
    Given the CTA tool <outcome>
    When ariadne judge runs
    Then the cta part is "<status>" <reason>
    And compliance and motion are unaffected
    And judge exits 0

    Examples:
      | outcome                                    | status  | reason                                   |
      | exits 0 with a valid result                | checked | with no reason                           |
      | exits 2                                    | failed  | with reason "bad input"                  |
      | exits 3                                    | skipped | with reason "browser unavailable"        |
      | exits 1                                    | failed  | with a reason                            |
      | crashes or cannot be started               | failed  | with a reason                            |
      | runs past its time limit                   | failed  | with a reason                            |
      | prints text that is not JSON               | failed  | with a reason                            |
      | prints a result of another kind or schema  | failed  | with a reason naming the kind or schema  |
      | prints a broken result                     | failed  | with a reason naming the broken field    |

  Scenario: Broken tool output is refused, not coerced
    Given a CTA result with a finding whose name or hint is missing or not a string, a finding that is not an object, findings that are not a list or missing, a screen that is not an object, a screen id or route that is not a string, notes that are not strings, or a tool_version that is not a string
    When the cta part is built
    Then it is refused with a reason that names the field, never its value
    And through ariadne judge the cta part is "failed" with that reason and judge exits 0

  Scenario: A failure reason is short and private
    Given the CTA tool exits 1 with stderr holding an absolute path and an e-mail address
    When the cta part is built
    Then the reason is at most 300 characters
    And it holds no e-mail address

  Scenario: A crashed tool's reason keeps only the error line, never its source, location or stack
    Given the stderr Node prints for an uncaught error in an ES module: a file:// location, the echoed source line, a caret, "TypeError: ...", stack lines and the Node version
    When the reason is made
    Then it holds only the "TypeError: ..." line
    And a tool's own "cta_check: ..." line is kept as it is

  Scenario: A real crash of the tool, in folders with spaces, gives a short and private reason
    Given a checkout and a run folder whose paths hold spaces
    And a CTA script that throws a TypeError naming the graph file
    When ariadne judge runs
    Then the cta part is "failed" with reason "CTA check exited 1: TypeError: cannot use graph.json"
    And the reason holds no file:// URL, source text, folder name, caret, stack line or Node version

  Scenario: Paths in a reason are cut to their last part: spaces, ~/, home, file:// and Windows
    Given error texts naming a run folder with spaces, a ~/ path, a path in the home folder and in TMPDIR, a file:// URL and a Windows path
    When the reason is made
    Then each path is cut to its last part

  # --- ariadne summarize (test/judge-cta.test.ts) ---

  Scenario: The summary lists flagged calls to action after Motion options
    Given a tools-judge.json with a checked cta part
    When ariadne summarize runs on the run
    Then a "Calls to action (suggestions)" section comes right after the Motion options section
    And it lists, per screen, each flagged action with its hint

  Scenario: The summary says why the CTA check did not give results
    Given a tools-judge.json whose cta part is skipped or failed with a reason
    When ariadne summarize runs
    Then the "Calls to action (suggestions)" section gives the status and the reason

  Scenario: The summary cites measures.json's primary-action counts instead of measuring
    Given a checked cta part and a measures.json with primary-action counts per screen
    And a contrast.json that would give different counts
    When ariadne summarize runs
    Then the section gives each screen's primary-action count from measures.json and cites PANT-3229

  Scenario: The counts line follows the J1 path rule: no query, fragment, e-mail or sign-in address
    Given a member signed in as "tester@localhost"
    And a measures.json whose routes hold that address in another case, an e-mail address, a query and a fragment
    When ariadne summarize runs
    Then the counts line prints those routes as "/u/<redacted>/home" and "/team/<redacted>/library"
    And a route the scrub cannot clean (a credential) leaves the whole line out

  Scenario: No measures.json, no counts line
    Given a checked cta part and no measures.json, or one written before PANT-3229 without UI laws
    When ariadne summarize runs
    Then the section has no primary-action counts line

  Scenario: An old tools-judge.json without cta says the CTA check was not run
    Given a tools-judge.json without a cta part
    When ariadne summarize runs
    Then the "Calls to action (suggestions)" section says the CTA check was not run
    And the Compliance and Motion options sections are as before

  Scenario: A hand-edited cta part of another shape is refused as unsupported, and summarize still prints
    Given a tools-judge.json whose cta part is not an object with a status of "checked", "skipped" or "failed", whose reason, note or tool_version is there but not a string, or whose screens or actions are not lists of the right shape
    When it is read
    Then it is refused as not ariadne-tools-judge schema 1
    And ariadne summarize notes that and prints without the judge sections
