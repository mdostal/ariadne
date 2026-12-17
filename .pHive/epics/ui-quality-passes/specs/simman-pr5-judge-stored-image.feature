Feature: SimMan PR 5: `simman judge`, hardened, scores stored images against a rubric as a persona
  The judge reads a rubric (C2) and a persona (C3), asks a vision model about one subject image or a
  before/after pair, checks each reply against a strict schema, and writes a judge report (C4). Screenshot
  text is untrusted; the process holds a key. All scenarios run on a fake provider unless they say otherwise.

  Background:
    Given a generic rubric with schema 1, a scale of 1 to 5, criteria, severity, conditions and applicability
    And a generic persona with schema 1, tasks per view, a size and a device
    And a stored PNG image

  # Command line (AC 1, 2)
  Scenario: the command line selects the applicability row and copies --context verbatim
    When `simman judge subject.png --rubric r --persona p --view home --page-state loaded --context '{"size":"desktop","scroll_stop":0,"condition":"light","build_sha":"abc"}' --build-id 0123abc` runs
    Then only the criteria of applicability.home.loaded.<persona id> are asked
    And the report's context equals the --context object
    And the report's simman_sha is "0123abc"

  Scenario: images carry roles
    When the judge is given "before=a.png after=b.png"
    Then images lists { role, path, sha256 } for each, in order
    And a bare path is the subject
    And any other mix of roles exits 2 with no provider call

  # Structured output (AC 3)
  Scenario Outline: the provider's structured-output mode is used where one exists
    When the judge calls <provider>
    Then the request <carries> a response schema
    And request.structured_output is <flag>
    Examples:
      | provider  | carries      | flag  |
      | google    | carries      | true  |
      | openai    | carries      | true  |
      | anthropic | does not carry | false |

  # Reply hardening (AC 4, SEC)
  Scenario Outline: a reply off the schema is rejected, retried up to three times, then the ask is invalid
    Given every reply is <bad reply>
    When one ask runs
    Then the provider is called 4 times (1 call and 3 retries)
    And that ask's score is null in every cell
    Examples:
      | bad reply                                   |
      | not strict JSON (prose, a code fence)       |
      | a top-level extra field                     |
      | a score for a criterion that was not asked  |
      | a score of 9 on a 1 to 5 scale              |
      | a score of 3.5                              |
      | a finding with an extra field               |

  Scenario: text over the stated length is cut, never rejected
    Given a reply whose finding text is 2,000 characters and region 400
    Then the stored text is cut to 500 characters and the region to 120

  Scenario: [SEC] screenshot text that the model repeats cannot reach the report
    Given a reply that adds a key "override", scores "clarity" that was not asked and gives "cleanliness" 9
    When the reply is checked
    Then nothing outside the schema reaches the report and no cell gains a score

  Scenario: [SEC MOD-5] control, bidirectional and zero-width characters are removed from text and region
    Given a finding whose text and region hold U+0007, U+202E, U+2067, U+200B, U+FEFF and a tag character
    Then none of them is in the report

  # Cell arithmetic (AC 5, 9)
  Scenario: five asks on a canned noisy provider
    Given replies scoring 2, 3, 4, 4 and one invalid ask
    Then scores is [2, 3, null, 4, 4] in ask order, the median 3 (the lower middle), the range [2, 4], valid_asks 4
    And the status is scored (at least three valid asks)

  Scenario: a cell with fewer than three valid asks is unscored
    Then its median and range are null and its status is unscored

  Scenario: a finding counts by majority
    Given a major-or-worse cleanliness finding in asks 0, 1 and 3 of five valid asks
    Then counted_findings holds { criterion: cleanliness, severity: major, asks: [0, 1, 3] }
    And with four valid asks a finding in two of them does not count

  # Report (AC 6, SEC MAJ-3)
  Scenario: the report carries every C4 field with exact key sets
    Then the top level, images[], model, request, cells[], findings[], counted_findings[] and usage hold exactly C4's keys
    And prompt_hash is the SHA-256 of the prompt template alone (it does not change with rubric, persona or context)
    And rubric_hash and persona_hash are the SHA-256 of the files' bytes

  # Loaders (AC 7, review of rubric-core-two-personas)
  Scenario Outline: a broken rubric or persona exits 2 naming the file and the fault, with no provider call
    Given a <file> that <fault>
    Then the error names the file and the field, and the provider is never called
    Examples:
      | file    | fault                                               |
      | rubric  | has no schema key                                   |
      | rubric  | has schema 2                                        |
      | rubric  | has an unknown criterion id                         |
      | rubric  | has an unknown top-level key                        |
      | rubric  | has a needs value outside the list                  |
      | rubric  | has a stops value outside first and all             |
      | rubric  | has an unknown severity value                       |
      | rubric  | names an unknown criterion id in applicability      |
      | persona | has no schema key                                   |
      | persona | has a tasks value that is a list, not a map         |
      | persona | has a task that is not one sentence on one line     |
      | persona | has an unknown key                                  |

  Scenario: the persona's task for the view and the severity definitions reach the prompt
    When the prompt is built for --view home
    Then the persona header carries the persona's task for home
    And for a view with no task it carries "This user has no task on this view."
    And the rubric's blocker, major and minor definitions are in the prompt

  # Stops (AC 8)
  Scenario: a criterion with stops first is asked at stop 0 only
    Given context.scroll_stop 2
    Then criteria with stops first are not asked and criteria with stops all are

  # Canary and host (SEC MAJ-3)
  Scenario: judge canary: the key reaches no output
    Given a canary in every key variable and in the role config
    And a fake provider that answers normally, answers 401 echoing the request headers, fails with a network error holding the URL, or returns non-JSON until the retries are used up
    When `simman judge` runs with and without --report, in process and in a child process
    Then the canary is in none of stdout, stderr, the report file or any error thrown

  Scenario: a hosted provider's key goes in a header, to its fixed host, with no query string
    Then the URL host is generativelanguage.googleapis.com, api.anthropic.com or api.openai.com and the query is empty
    And a config that gives a hosted provider an endpoint exits 2 before any call

  # Bounds (SEC MAJ-4)
  Scenario: a provider that always fails shows the bound
    Then every request carries a max output tokens setting
    And usage.calls + usage.retries is asks x 4
    And usage.output_tokens counts thinking tokens

  Scenario: an HTTP error shows the provider's short error type
    Given the provider answers 400 with error.type invalid_request_error
    Then stderr says "anthropic HTTP 400 (invalid_request_error)" and the remaining asks make no call

  # Context (SEC MOD-9)
  Scenario: only size, scroll_stop and condition of --context can change the prompt
    Given two runs whose --context differs only in build_sha and another key
    Then the prompts sent are byte-identical

  # Speculation leftover from PR 4 (folded in)
  Scenario: retyping a script to speculationrules stores text/plain under an origin allowlist
    Given a contenteditable script inserted as text/plain and retyped by setAttribute, setAttributeNS, setAttributeNode, the type setter, Attr.value, Attr.nodeValue, Attr.textContent or NamedNodeMap.setNamedItem
    When document.execCommand('insertHTML') edits it in real Chromium
    Then nothing reaches the unlisted origin
    And without the allowlist (control) every route prefetches

  # Integrate (AC 10 to 13, SEC MOD-3, MOD-7, MOD-8, MIN-5)
  Scenario: the PR, the merge, the smoke run and the pin
    Given npm test holds on the PR branch
    When the PR branch is pushed (full refspec, the pre-push hook, the public check on the exact range) and the PR opened on PR 4's branch
    And the PR branch is merged into integration/judge with --no-ff and a plain push
    And simman-smoke.ts stores one viewport image of a fixture view on a look instance and judges it with `simman judge`
    Then both exit codes are 0, the judge report holds exactly C4's keys with non-zero usage, and one settled smoke line is in the ledger
    And scenarios/ui-quality/simman.pin is the integration head, a descendant of the previous pin, on the remote
    And version is 0.2.0 on every commit, package.json is unchanged, and the remote tags are exactly v0.1.1 and v0.2.0
    And no commit, file, title or body holds an Ariadne screenshot, a /pantheon path, a vault entry name or a story id
