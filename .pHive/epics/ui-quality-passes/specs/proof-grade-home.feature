Feature: proof-grade-home: desktop-operator scores the home view against the sandbox
  The first live judging path: a fail-closed sandbox serves the home view on fixture data, SimMan at a
  pinned SHA captures it once, and the prototype judge scores it as desktop-operator. The key comes from
  Portunus into the judging child's environment only; spend is reserved and settled in one host ledger.

  Background:
    Given scenarios/ui-quality/spend-limits.json reads { schema: 1, ceiling_usd: 100, max_cost_per_call_usd: 0.06 }
    And the host ledger is /pantheon/shared/ariadne/ui-quality/spend-ledger.jsonl, mode 0600, outside every git worktree

  # ---- the story's own criteria

  Scenario: an unattended key, or a recorded "cannot"
    Given a shell with no terminal attached
    When judge-session.ts asks Portunus for a vision key
    Then the key reaches the child process with no prompt and the run continues
    But when Portunus prompts, refuses or has no such key, the runner exits non-zero without starting a session
    And docs/ui-quality/proof.md records the command tried, the failure without any secret, and "no unattended key"

  Scenario: the key is in the child only, and a leaking child is caught
    Given a stand-in resolver that hands over a canary key and a stand-in simman that writes it to stdout, stderr and its report
    When judge-session.ts runs it
    Then the runner's own stdout and stderr hold no canary
    And the child's raw output exists only in files of mode 0600 under the session's scratch folder
    And every file the session wrote that holds the canary is deleted, no C4 file is stored and no pin is written
    And the runner exits non-zero and says "key value found in output; rotate the key" without the value

  Scenario: sandbox processes hold no key while a keyed child runs
    Given a keyed child is running against an instance
    When /proc/<pid>/environ of every process of the instance is read
    Then none holds GEMINI_API_KEY, GOOGLE_API_KEY, GOOGLE_GENERATIVE_AI_API_KEY, OPENAI_API_KEY or ANTHROPIC_API_KEY

  Scenario: the instance holds fixture data
    Given a look instance started by scripts/ui-sandbox.sh start
    Then GET / on its base URL is 200 and lists set A and set B
    And state.json reads data: fixture and carries content_sha256

  Scenario: one goto-and-capture image of /
    Given the pinned SimMan worktree and the base URL from state.json after the liveness check
    When scenarios/ui-quality/proof/home.yaml runs with device 1440x900
    Then one PNG of / is stored under /pantheon/scratch/ariadne/ui-quality/proof/
    And the scenario's only acts are goto (a relative path) and capture

  Scenario: a score per applicable criterion and a region per finding
    When simman judge runs on that image with the draft rubric and desktop-operator through judge-session.ts
    Then every criterion of the draft rubric has a median from 1 to 5, or status unscored
    And every finding names a region of the image

  Scenario: one row per provider in proof.md
    Then each provider tried has the requested and reported model, seconds per call, tokens, USD per judged image
    And which of temperature, thinking and structured output it accepted, with values
    And a provider that could not be tried has a row saying why

  Scenario Outline: session pre-checks refuse before any key
    Given <fault>
    When judge-session.ts starts
    Then it exits non-zero, the resolver is never started and the ledger gains no line
    Examples:
      | fault                                                  |
      | the SimMan worktree's HEAD differs from simman.pin     |
      | the SimMan worktree has an untracked file              |
      | the host ledger file is missing                        |
      | the ledger sum plus the reservation exceeds the ceiling |

  Scenario Outline: the four data refusals
    Given <input>
    When <script> is given it
    Then it exits non-zero before it resolves a key or starts SimMan
    Examples:
      | input                                  | script           |
      | a state file whose data is local-real  | judge-session.ts |
      | a state file whose data is local-real  | simman-smoke.ts  |
      | a capture index whose data is not fixture | judge-session.ts |
      | a capture index whose data is not fixture | simman-smoke.ts  |

  Scenario: the smoke run's order
    When simman-smoke.ts succeeds with the proof scenario
    Then npm test held in the SimMan worktree at the candidate SHA, with the judge canary test passing
    And a data: fixture instance was started
    And the scenario ran against its base URL with exit 0 and the image was written
    And a reserved ledger line came before the scenario and its settled line of kind smoke after
    And only then scenarios/ui-quality/simman.pin was written: one line, the 40-character SHA

  Scenario: ledger lines have the C14 shape
    Then every line of the host ledger has exactly schema, ts, session_id, phase, story, kind, provider, model,
      calls, input_tokens, output_tokens, usd, estimated
    And a line whose tokens did not come from a provider reply has estimated: true
    And docs/ui-quality/spend-ledger.jsonl is byte-identical to the host file, and no file stores a running total

  Scenario: nothing outside /pantheon
    Then nothing new is under /home, /root, /tmp or /var/tmp, the instance is stopped, and npm test and typecheck exit 0

  # ---- security plan audit criteria, in the story's order

  Scenario: [SEC MAJ-1] the allowlist argv once the pin has --allow-origin
    Given a stand-in simman whose usage text lists --allow-origin
    Then simman run carries --allow-origin once for each origin of base_url and the non-null viewer, guide and guide host URLs
    But a stand-in without the flag in its usage gets no --allow-origin

  Scenario: [SEC MAJ-1] a foreign page_origin fails the run
    Given a run report with one step whose page_origin is not an instance origin
    Then simman-smoke.ts exits non-zero and does not move the pin
    And a report without page_origin is accepted only while the pinned usage has no --report

  Scenario: [SEC MAJ-2] the state file is checked against the instance
    Then a local-real state hand-edited to fixture is refused (REAL-DATA marker)
    And a fixture instance into whose runs/ a snapshot folder was copied after start is refused (content hash)
    And a seed whose embedded id differs from scenarios/ui-quality/seed.id is refused
    And each refusal comes before a key is resolved or SimMan starts

  Scenario: [SEC MAJ-2] the capture index is checked, and each image just before upload
    Then an index without seed_id or content_sha256 is refused, and seed_id null only for the session proof-grade-home
    And an image altered after its index was written is never sent, and the session exits non-zero

  Scenario: [SEC MAJ-3] the leaking stand-in (as above)

  Scenario: [SEC MAJ-3] the judge canary test must have run
    Given npm test at the candidate SHA did not run or did not pass "judge canary: the key reaches no output"
    Then simman-smoke.ts fails step 1

  Scenario: [SEC MAJ-4] reserve before, settle after
    Then a session appends a reserved line of its worst case under the lock before its first call
    And a settled line with the same session_id when it ends
    And a runner killed mid-session leaves its reservation counted
    And of two sessions started at the same moment the second sees the first's reservation

  Scenario: [SEC MAJ-4] metering inside the session
    Given a stand-in simman that reports high usage
    Then the runner stops before the invocation that would pass the ceiling, settles, and exits with its own code

  Scenario: [SEC MAJ-4] one host ledger
    Then ledger.ts sums only the host file, refuses a missing host file or a committed copy with a line the host lacks
    And a second worktree with an older committed copy gets the same sum

  Scenario: [SEC MAJ-4] no override of the ceiling
    When a session is started with --ceiling 1000 or UIQ_CEILING_USD=1000
    Then the refusal is unchanged
    And an estimated line's usd is calls x max_cost_per_call_usd, never 0 when calls is above 0

  Scenario: [SEC MAJ-4] the owner's answer gates the first call
    Given owner-decisions.md whose 'Provider-side budget' entry is still open
    Then judge-session.ts exits non-zero and the resolver is never started

  Scenario: [SEC MOD-1] the child's environment is an allowlist
    Given a caller shell with NODE_OPTIONS, NODE_EXTRA_CA_CERTS, HTTPS_PROXY, SIMMAN_MLX_URL, MLX_URL, BASE_URL and all five key names set
    Then the child's environ holds only PATH, HOME, TMPDIR, PLAYWRIGHT_BROWSERS_PATH and the provider's one key variable

  Scenario: [SEC MOD-1] no key in any argv, no core dumps, no file forms
    Then no argument of any process started holds the key, the child's core-file limit is 0
    And the three scripts hold no `inject --target file`, no temp-file resolution and no command that prints a value

  Scenario: [SEC MOD-1] a gated entry gets a time-boxed approval (recorded in proof.md)

  Scenario: [SEC MOD-2] the keyed run's scenario is goto and capture only, and proof.md says the browser held the key

  Scenario: [SEC MOD-3] ignored files and planted config
    Then git status --porcelain --ignored in the worktree lists nothing but node_modules/
    And a planted simman.config.yaml or .simmanrc.json is refused before a key is resolved

  Scenario: [SEC MOD-3] an empty working directory
    Given a simman.config.yaml in the Ariadne checkout naming provider mlx and an endpoint
    Then simman runs from an empty folder under the session and the stand-in endpoint gets no request

  Scenario: [SEC MOD-3] the lock-file hash
    Then npm ci --ignore-scripts with PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 records node_modules/.uiq-package-lock.sha256
    And a session refuses a worktree whose package-lock.json no longer has that hash

  Scenario: [SEC MOD-3] the pin moves forward only
    Then a candidate that is not a descendant of the previous pin (first pin: of c7d8643) is refused
    And a candidate that changes package.json's version is refused
    And the candidate must be reachable from the remote integration branch after a fetch

  Scenario: [SEC MOD-4] the scenario lint
    Then a baseUrl key, a goto url, a {{waitFile: value, a non-null storage state and an unlisted vision step each fail
    And a script under scripts/ui-quality/ that invokes simman synthesize fails, and the proof scenario passes

  Scenario: [SEC MOD-4] a storage-state path outside the instance is refused before SimMan starts

  Scenario: [SEC MOD-9] terms before the first call, and page text before an image is kept
    Then proof.md records each key's tier and the provider's terms on training, human review and retention with the date read
    And a page whose text holds /home/, the user name, the host name, /pantheon/shared/ or a deny-list line keeps no image

  Scenario: [SEC MOD-10] signals end the child and the instance
    When judge-session.ts or simman-smoke.ts gets SIGTERM or SIGINT, or fails
    Then its child's process group has ended and the instance it started is stopped within ten seconds

  Scenario: [SEC MIN-1] modes
    Then the scripts run under umask 077: session and capture folders 0700; reports, child output, images and the host ledger 0600

  Scenario: [SEC MOD-7, MIN-5] owner decisions
    Then docs/ui-quality/owner-decisions.md lists MAJ-4 (answered 2026-12-01: proceed on the local controls, ceiling USD 100),
      MIN-5 (open, gates nothing) and MOD-7 (open, gates nothing), each with what it asks and what it gates
