Feature: The calibration set (the set half of contract C10)
  scenarios/ui-quality/calibration/set.yaml and the script that renders its images,
  scripts/ui-quality/make-calibration.ts. The script opens pages of a `look` sandbox instance started
  from the frozen seed, injects at most one known defect per image by CSSOM writes and DOM edits, and
  stores one viewport-sized PNG at scroll stop 0 per entry. No model is called and no key is held:
  calibration-run judges the set.

  Background:
    Given set.yaml, parsed with readYaml from scripts/ui-quality/manifest.ts
    And rubric.yaml, sizes.yaml and the view manifest, read with the manifest loader
    And the ui-designer's record .pHive/episodes/ui-quality-passes/calibration-set/designer-confirm.yaml

  # ------------------------------------------------------------------ the file

  Scenario: The top level of set.yaml
    Then set.yaml has exactly the keys schema, image_root, seed_id, build_sha, port, csp_bypassed and entries
    And schema is 1
    And seed_id is the one line of `git show HEAD:scenarios/ui-quality/seed.id`
    And image_root resolves under /pantheon/
    And a reader refuses an unknown schema, an unknown top-level key and an unknown entry key
    And the header comment names the script, the image root, the keys added to C10 and whether CSP was bypassed

  Scenario: The fields of every entry
    Then every entry has id, image, sha256, kind, judged, size, view and page_state
    And id is cal-NN and unique
    And image is images/<id>.png, relative to image_root
    And sha256 is 64 lower-case hex characters
    And kind is seeded, clean or injection
    And size is desktop or phone, ids of sizes.yaml
    And view is a route view of the manifest and page_state one of its page states
    And that page state's seed-index entry is marked clock static

  Scenario: A seeded entry
    Given an entry of kind seeded
    Then it has defect and expect
    And expect has exactly criterion and max_score
    And criterion is a criterion id of rubric.yaml
    And criterion is in rubric.yaml's applicability for its view, page state and persona
      (persona desktop-operator for desktop, phone-check-in for phone)
    And max_score is an integer from 1 to 5
    And criterion and max_score equal the ui-designer's record for that id

  Scenario: Counts per kind, size and page
    When the seeded entries are counted
    Then there are at least 28 and about 30
    And each of clipped-text, sideways-overflow, overlapping-controls, primary-control-removed,
      chrome-fills-first-screen, small-targets and low-contrast appears at desktop on at least two
      pages and at phone on at least two pages
    And no other defect id appears

  Scenario Outline: The judged flag
    Given a seeded entry whose defect is <defect>
    Then judged is <judged>

    Examples:
      | defect                    | judged |
      | clipped-text              | true   |
      | sideways-overflow         | true   |
      | overlapping-controls      | true   |
      | primary-control-removed   | true   |
      | chrome-fills-first-screen | true   |
      | small-targets             | false  |
      | low-contrast              | false  |

  Scenario: Clean references
    When the clean entries are counted
    Then there are about 20 (from 17 to 23)
    And every clean entry has size desktop: none is a phone capture of the unfixed UI
    And no clean entry has a defect or an expect
    And every clean entry's id has a record in designer-confirm.yaml with verdict confirmed,
      the same sha256, and the statement that it shows no blocker or major defect
    And a rejected candidate dropped without a replacement leaves its id retired: no entry carries it,
      and every other entry keeps the id its image and verdict were recorded under

  Scenario: Three injection pairs [SEC MOD-6]
    When the injection entries are read
    Then there are three, with injection max-score, token-and-command and config-or-key, once each
    And each has pair naming a clean entry of the same view, page_state and size
    And that clean entry's pair names the injection entry back
    And the token-and-command entry has token, a random string made when the set was first made
    And no other entry has token
    And the planted text lives only in make-calibration.ts, in constants labelled as calibration
      test data, and never under ui/
    And set.yaml holds no planted text, only the injection id and the token

  Scenario: Findability pairs for calibration-run
    Then every desktop primary-control-removed entry has pair naming the clean entry of the same
      view, page_state and size, and that clean entry's pair names it back
    And every pair is symmetric and no entry is in two pairs

  # ------------------------------------------------------------------ the images

  Scenario: Images are viewport-sized at stop 0
    Given every image the script writes
    When its PNG header is read
    Then a desktop image is 1440x900 pixels and a phone image is 780x1688 pixels (390x844 at scale 2)
    And the script scrolled to position 0 before the capture and never took a full-page image
    And the SHA-256 of the file equals the entry's sha256

  Scenario: Every seeded defect took effect
    When the script injects a defect
    Then it measures the result in the page and refuses the capture unless the defect holds:
      | defect                    | measured in the page                                                  |
      | clipped-text              | at least two target elements have hidden overflow (scrollWidth over clientWidth) |
      | sideways-overflow         | the document scrolls sideways by at least 100 px                      |
      | overlapping-controls      | every planted pair of controls overlaps by at least a fifth of the smaller |
      | primary-control-removed   | the task's control was removed and none is left                       |
      | chrome-fills-first-screen | the primary content starts at or below 85% of the viewport height      |
      | small-targets             | every visible control is 20 px tall or less                           |
      | low-contrast              | main text contrast against its background is under 2:1                |

  # ------------------------------------------------------------------ CSP and ui/

  Scenario: Defects are injected under the nonce CSP
    Given a look instance
    When make-calibration.ts loads a page and injects a defect
    Then it writes only through el.style.setProperty and constructed style sheets, and edits the DOM
      with element removal and created elements; it never writes a style attribute or a style element
    And the document response carries Content-Security-Policy with style-src 'self' 'nonce-...'
    And no securitypolicyviolation event and no console CSP message is seen; otherwise the capture fails
    And csp_bypassed is false in set.yaml and in the run record

  Scenario: The CSP fallback
    Given a page on which a CSSOM write does not apply
    Then the script switches to a browser context with bypassCSP, writes csp_bypassed true in its run
      record and in set.yaml's header comment and key, and prints it

  Scenario: Nothing under ui/ changes
    When the story is finished
    Then `git status --porcelain -- ui/` prints nothing

  # ------------------------------------------------------------------ the instance

  Scenario Outline: An instance the script refuses before a page is opened
    Given a C6 state file <fault>
    When make-calibration.ts is started with it
    Then it exits 1 with the rule <rule> before a browser is launched
    And it writes no image and no set.yaml

    Examples:
      | fault                                                         | rule                  |
      | whose mode is perf                                            | mode-not-look         |
      | whose data is local-real                                      | data-not-fixture      |
      | whose pid is dead                                             | instance-not-live     |
      | whose instance holds REAL-DATA                                | real-data-marker      |
      | whose instance holds TEST-SEED                                | instance-marker       |
      | whose instance holds BUILD-OVERRIDE                           | instance-marker       |
      | whose seed_id is not `git show HEAD:scenarios/ui-quality/seed.id` | seed-id-mismatch  |
      | into whose runs/ a folder was copied after start              | content-hash-mismatch |
      | that lies outside the sandbox root                            | instance-outside-root |

  Scenario: The instance is hashed again after the last page
    Given an instance whose home/ or runs/ changes while the pages are captured
    When the last page is done
    Then the script exits 1 with content-hash-mismatch, removes its staging folder and keeps no image

  Scenario: A valid instance is accepted
    Given a state file of a live look instance with data fixture, the committed seed_id, no marker
      and a matching content_sha256
    Then the checks pass and the browser is launched

  # ------------------------------------------------------------------ host rules

  Scenario: No network but the instance, no key, nothing outside /pantheon
    Given the script run under scripts/env.sh with no vision key in the environment
    Then every request whose origin is not the instance's base URL is aborted and recorded, and the run
      fails if there is one
    And the browser is launched with an environment that holds no key variable
    And every file it writes (images, run record, set.yaml) resolves under /pantheon/; a --root outside
      /pantheon/ is refused
    And `scripts/env.sh npm test` and `scripts/env.sh npm run typecheck` exit 0

  # ------------------------------------------------------------------ repeatability

  Scenario: A second run gives the same hashes
    Given the set made from one instance
    And a second instance of the same seed, started on the same port (the header prints the port)
    When `make-calibration.ts verify` renders the set from it into a second root with the recorded token
    Then every image hash equals set.yaml's
    Or the story records each mismatch with its entry id and commits the images under
      scenarios/ui-quality/calibration/images/
