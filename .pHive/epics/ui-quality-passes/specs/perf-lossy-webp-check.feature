Feature: t-051, lossy WebP screenshots only if the mask and overlay checks hold
  The crawler stores screenshots as lossless WebP (quality 100), and PNG above 16,383 px.
  Lossy WebP at quality 0.8 would be smaller. It ships only if two checks hold on re-encoded
  fixture images. The checks decide the outcome, not the builder.

  Background:
    Given the fixture crawl that test/screenshot.test.ts makes (WebP up to 16,383 px, PNG above)

  Scenario: Re-encode the fixture screenshots and report bytes
    When scripts/perf/reencode.mjs --out <dir under /pantheon/scratch> runs on the crawl's screens
    Then each WebP is written to <dir> as lossy WebP at quality 0.8
    And each PNG is copied to <dir> unchanged
    And the script prints input bytes, output bytes, their ratio and the mean bytes per image
    And no input file is rewritten in place
    And an out folder that holds an input is refused

  Scenario: Mask check
    Given the encoder set to quality 80 for WebP in the working tree only
    When test/screenshot.test.ts runs with no assertion changed and no colour tolerance added
    Then every masked point decodes to exactly #FF00FF in these tests:
      | AC4 [SEC MOD-6]: password fields are masked                                 |
      | AC4: screenshots.maskSelectors and signature.ignoreSelectors                |
      | [SEC MOD-6] a field the crawler typed into is masked                        |
      | [SEC MOD-6] in Chromium: a password in a closed shadow root                 |
    And a single differing pixel verdict fails the check

  Scenario: Overlay check
    Given a scratch copy of the e2e fixture runs root whose WebP screens are the q0.8 re-encodes
    When test/overlay.test.ts and ui/e2e/state-detail.spec.ts run with no assertion edited
    Then the screenshot route serves the image
    And its natural size equals the recorded width and height
    And the Controls overlay's boxes and list render

  Scenario: Both checks hold, the change ships
    Given the mask check and the overlay check both hold
    Then src/crawl/screenshot.ts stores WebP at quality 80 up to 16,383 px and PNG above
    And only the 'VP8L' lossless assertion in test/screenshot.test.ts changes
    And docs/decisions.md gains an entry and docs/graph-schema.md says new crawls are lossy, old snapshots stay lossless

  Scenario: A check fails, the story goes to triage
    Given the mask check or the overlay check fails
    Then git status shows no change under src/, test/, docs/ or ui/
    And the report holds which check failed, the failing tests, the decoded pixel values and the byte figures
    And the story result reads "sent to triage"
    And t-051 stays inbox in .pHive/triage/queue.yaml, which this story does not edit

  Scenario: Crawl safety holds either way
    When test/screenshot.test.ts runs
    Then 'AC7: consecutive page requests are at least actionDelayMs apart' passes
    And 'AC8: risky controls stay unpressed and only GET reaches the fixture' passes
