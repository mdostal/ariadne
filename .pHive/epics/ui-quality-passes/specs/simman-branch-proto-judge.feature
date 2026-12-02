# Story simman-branch-proto-judge (epic ui-quality-passes, step 1).
# Written from the story's acceptance criteria before implementation. AC numbers follow their order in
# stories/simman-branch-proto-judge.yaml. "simman:" paths are in the SimMan worktree (branch
# integration/judge, cut from main at c7d8643); bare paths are in Ariadne.
# Tests: simman:engine/__tests__/judge.test.mjs, test/ui-quality-simman-public.test.ts.
Feature: SimMan integration branch and a prototype judge of a stored image
  One append-only branch in the public SimMan repository carries a prototype `simman judge`. Nothing
  about the private project or this host reaches that repository, no tag is pushed, and the key the
  judge holds reaches no output.

  # ---------- AC1: the branch ----------
  Scenario: The integration branch is cut from the base commit
    Given firefly-events/simman with main at c7d8643
    When the story is integrated
    Then the remote has exactly one new branch, integration/judge
    And "git merge-base origin/main integration/judge" prints c7d8643

  Scenario: The branch is append-only from its first push
    Given integration/judge on the remote
    When a later push is made
    Then it is a fast-forward
    And no push uses --force, and the branch is never rebased or reset

  # ---------- AC2: no tag ----------
  Scenario: No tag reaches the remote
    Given "git ls-remote --tags origin" listed v0.1.1 and v0.2.0 before the story
    When the story is integrated
    Then it lists exactly the same two tags

  # ---------- AC3: the C4 draft ----------
  Scenario: The judge prints one JSON object in the C4 draft shape
    Given a PNG file, a draft rubric file and a draft persona file
    When "simman judge <png> --rubric <file> --persona <file>" runs against a fake provider
    Then stdout holds one JSON object
    And it has schema 1, the image with role "subject", its path as given and the SHA-256 of its bytes
    And the persona id, the requested and the reported model, and the request settings
    And one cell per criterion the rubric lists, the findings with their ask index, and the usage

  Scenario: The loaders make no provider call
    Given a draft rubric and a draft persona
    When loadRubric and loadPersona read them
    Then both return without a provider call
    And a copy with an unknown criterion id is rejected
    And a copy with an unknown key is rejected

  # ---------- AC4: its own call path, usage, model version, four flags ----------
  Scenario: The judge calls the provider itself
    Given engine/judge.mjs
    When its imports are read
    Then it imports neither engine/providers.mjs nor engine/flow-runner.mjs

  Scenario Outline: Usage and the reported model version reach the output
    Given a fake <provider> that reports a model version and token counts
    When the judge runs with --provider <provider> and 2 asks
    Then model.reported is the version the fake reported
    And usage.calls is 2, usage.retries is 0, and the token counts are the sums over both replies

    Examples:
      | provider  |
      | google    |
      | anthropic |
      | openai    |

  Scenario Outline: Provider, model, temperature and thinking come from the flags
    Given a fake <provider>
    When the judge runs with --provider <provider> --model <model> --temperature 0.4 --thinking <thinking>
    Then the request names <model>, carries temperature 0.4 and the thinking setting
    And request.temperature is 0.4 and request.thinking is <thinking> in the output
    And without --temperature and --thinking the request holds neither, and both are null in the output

    Examples:
      | provider  | model         | thinking |
      | google    | vision-model  | 512      |
      | anthropic | vision-model  | 1024     |
      | openai    | vision-model  | low      |

  Scenario: --provider anthropic does not resolve to a Gemini model
    Given no --model flag
    When the judge runs with --provider anthropic
    Then the model it requests is not a Gemini model

  # ---------- AC5: strict JSON only; findings before scores ----------
  Scenario: A reply that is not strict JSON gives an unscored cell
    Given a fake provider whose reply is prose, or JSON inside a code fence
    When the judge runs
    Then every cell has status "unscored", every entry of scores is null, and median and range are null
    And no number from the reply text appears in any cell

  Scenario: One invalid ask does not unscore the cell
    Given a fake provider whose second reply of three is not JSON
    When the judge runs with 3 asks
    Then each cell's scores are [n, null, n], valid_asks is 2 and status is "scored"

  Scenario: A score outside the scale or not an integer is not a number in the output
    Given a reply that gives 9, 3.5 or "3" for a criterion on a scale of 1 to 5
    Then that ask's entry for the criterion is null

  Scenario: The prompt asks for findings before scores
    Given the prompt the judge sends
    When it is inspected
    Then the instruction to list findings comes before the instruction to score
    And in the reply shape it shows, "findings" comes before "scores"
    And the persona appears once, as a header, and each criterion question is the rubric's text unchanged

  # ---------- AC6: SimMan's unit tests ----------
  Scenario: Every unit test holds
    Given the integration worktree after "PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 scripts/env.sh npm --prefix <worktree> ci --ignore-scripts"
    When "scripts/env.sh npm --prefix <worktree> test" runs
    Then every test holds, including every test that held at c7d8643

  # ---------- AC7 and AC15 [SEC MOD-3]: what the branch may hold ----------
  Scenario: Only the three files changed
    When "git diff --name-only c7d8643..integration/judge" runs
    Then it lists cli/run.mjs, engine/__tests__/judge.test.mjs and engine/judge.mjs and nothing else

  Scenario: The package files are untouched
    When "git diff c7d8643..integration/judge -- package.json package-lock.json" runs
    Then it prints nothing
    And the diff adds no image and no file under scenarios/ or docs/
    And the test fixtures are generic and written inline in the test file

  Scenario: Nothing about the private project or the host is in the branch
    When "git log -p c7d8643..integration/judge" is searched
    Then it holds no image, no "/pantheon" path and no vault entry name

  # ---------- AC8 [SEC MAJ-3]: the canary ----------
  Scenario Outline: The key reaches no output
    Given a canary key in every key variable and in the role config
    And a fake provider that <behaviour>
    When "simman judge" runs
    Then the canary is in none of stdout, stderr or the message of any error thrown

    Examples:
      | behaviour                                                |
      | answers normally                                         |
      | answers 401 with a body that echoes the request headers  |
      | fails with a network error whose message holds the URL   |
      | returns non-JSON for every ask                           |

  Scenario: The canary test has a fixed name
    Then engine/__tests__/judge.test.mjs has a test named "judge canary: the key reaches no output"

  # ---------- AC9 [SEC MAJ-3]: header only, fixed host ----------
  Scenario Outline: The key travels in a header to the provider's fixed host
    Given the hosted provider <provider>
    When the judge calls it
    Then the request URL is https, its host is <host>, and it has no query string
    And the key is in the <header> request header and nowhere in the URL or the body
    And the request does not follow a redirect

    Examples:
      | provider  | host                              | header          |
      | google    | generativelanguage.googleapis.com | x-goog-api-key  |
      | anthropic | api.anthropic.com                 | x-api-key       |
      | openai    | api.openai.com                    | authorization   |

  Scenario: Nothing changes the host of a hosted provider
    Given base-URL and endpoint variables set in the environment
    When the judge calls a hosted provider
    Then the host is still the provider's fixed host
    And an --endpoint or --base-url flag is refused before any call
    And a model name that holds "/", "?", "#" or "@" is refused before any call

  Scenario: A config that gives a hosted provider an endpoint is rejected
    Given a role config with an endpoint
    When the judge is asked to run
    Then it refuses before any call

  # ---------- AC10 [SEC MAJ-3]: exact key set ----------
  Scenario: The output holds exactly the keys of the C4 draft
    When the keys of the output are listed
    Then the top level is schema, images, persona, model, request, cells, findings, usage
    And images[] is role, path, sha256; model is requested, reported
    And request is temperature, thinking, max_output_tokens, structured_output
    And cells[] is criterion, scores, median, range, valid_asks, status
    And findings[] is ask, criterion, severity, region, text; usage is calls, retries, input_tokens, output_tokens
    And a key the provider adds to a finding or to its reply is not copied into the output

  # ---------- AC11 [SEC MOD-7]: the pre-push hook ----------
  Scenario: The hook refuses a tag
    Given a clone whose remote is a local bare repository, with scripts/ui-quality/simman-pre-push.sh installed in its common git directory
    When a tag v9.9.9 is pushed
    Then the push is refused and the bare repository has no tag

  Scenario: The hook refuses a push to main
    When "git push origin HEAD:refs/heads/main" runs in that clone
    Then the push is refused and main in the bare repository has not moved

  Scenario: The hook covers every worktree
    Given a second worktree of that clone
    When a tag or a commit for main is pushed from it
    Then the push is refused

  Scenario: A branch push with its refspec in full goes through
    When "git push origin HEAD:refs/heads/integration/judge" runs in that clone
    Then the bare repository has the branch at the pushed commit

  Scenario: The hook is installed before the first push
    Given the SimMan repository
    When the first push of this story is about to run
    Then "simman-pre-push.sh --check <repository>" holds
    And the push names its refspec in full: HEAD:refs/heads/integration/judge

  # ---------- AC12 [SEC MOD-7]: version and tags ----------
  Scenario: The version is frozen
    When package.json is read at each commit of integration/judge after c7d8643
    Then "version" is "0.2.0" on every one

  Scenario: The tag list is read around each push
    When a push runs
    Then "git ls-remote --tags origin" was read before it and after it, and the two lists are equal

  # ---------- AC13 [SEC MOD-8]: the public-content check ----------
  Scenario Outline: The check finds a forbidden string wherever it is planted
    Given a commit range whose <place> holds <string>
    When scripts/ui-quality/simman-public-check.ts runs on the range
    Then it exits non-zero and names the rule and the place

    Examples:
      | place                        | string                                  |
      | diff content                 | /pantheon                               |
      | diff content                 | /home/                                  |
      | diff content                 | the host name                           |
      | diff content                 | the OS user name                        |
      | diff content                 | portunus                                |
      | diff content                 | {{secret:                               |
      | diff content                 | .pHive                                  |
      | diff content                 | ariadne, in any case                    |
      | diff content                 | the real target's name                  |
      | diff content                 | a story id of this epic                 |
      | diff content                 | 127.0.0.1:33                            |
      | diff content                 | AIza plus 35 characters                 |
      | diff content                 | a string with the sk- prefix            |
      | diff content                 | a string with the sk-ant- prefix        |
      | added file name              | a forbidden string                      |
      | commit message               | a forbidden string                      |
      | author field                 | the OS user name                        |
      | committer field              | the host name                           |
      | text chunk of an added image | a forbidden string, plain or compressed |

  Scenario: The check reads a PR text file
    Given a text file that holds a forbidden string
    When the check runs with --text <file>
    Then it exits non-zero

  Scenario: A clean range passes, and a string removed later is still found
    Given a range with nothing forbidden
    Then the check exits 0
    Given a range where one commit adds a forbidden string and the next removes it
    Then the check exits non-zero

  Scenario: The check fails closed
    Given a range that cannot be resolved, an empty range, or no story ids to read
    Then the check exits non-zero and says why

  Scenario: The check does not print a key
    Given a range that holds a key-shaped string
    Then the output names the rule and the place, and does not hold the string

  # ---------- AC14 [SEC MOD-8]: the check runs before the push ----------
  Scenario: Nothing is sent when the check fails
    Given a push in this story
    When it is about to run
    Then simman-public-check.ts ran first on the exact outgoing range, and the push runs only when it exited 0
    And the story opens no PR, so no PR text exists

  # ---------- Review fixes (review marker of 2026-12-02) ----------
  Scenario Outline: An integration branch is append-only at the hook
    Given integration/judge on a local bare clone at a commit the local branch no longer contains
    When "<push>" runs
    Then the hook refuses it and nothing is sent

    Examples:
      | push                                                                 |
      | git push --force origin HEAD:refs/heads/integration/judge            |
      | git push --force-with-lease origin HEAD:refs/heads/integration/judge |
      | git push origin +HEAD:refs/heads/integration/judge                   |
      | git push origin :refs/heads/integration/judge                        |

  Scenario: A remote SHA that is not in the local repository is refused
    Given someone else moved integration/judge and nothing was fetched
    When a forced push to it runs
    Then the hook refuses it and asks for a fetch

  Scenario: The hook runs the public check itself and fails closed
    Given the hook installed with --install
    When a ref is pushed
    Then the hook runs simman-public-check.ts on <remote SHA, or the merge-base with main>..<pushed SHA> and on the destination ref name
    And a hit, a check that cannot run, or a range with no merge-base refuses the push

  Scenario: Every binary, image or compressed file is refused unless allowlisted
    Given a commit that adds a PNG, an SVG, a gzip stream, a zip, a font or a file with a NUL byte
    When the public check reads the range
    Then each is a hit, and only an allowlist entry with its path and blob lets it through

  Scenario: Vault entry names are rules, by name only
    Given the Portunus registry is readable with no prompt
    Then its entry names are rules joined with the plan's list, and a hit never prints the name
    And when neither the registry nor a list can be read, the check does not run

  Scenario: The key never leaves the judge, even when a provider echoes it
    Given a fake provider that answers 200 with a reply echoing the request headers
    When the judge runs for each provider, in process and in a child process
    Then stdout and stderr hold "[redacted]" where the key was, and never the key
    And a write straight to file descriptor 2 in the child is caught by the canary test
