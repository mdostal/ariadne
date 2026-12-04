# Proof: the home view judged end to end (story proof-grade-home)

Checkpoint C1 reads this file. Everything below was run once on 2026-12-02 (UTC) on the shared host.
Sections 2 to 4 were committed before the first model call (commit `631f636`), as the audit requires
(MOD-9, MAJ-4). The vault entries are named here only as "the shared Gemini entry", "the GCP-backed
Gemini entry" and "the Claude entry".

## 1. Checkpoint C1

1. **Does Portunus resolve a vision key with no prompt, unattended? Yes.** The runner resolved the shared
   Gemini entry and the Claude entry with no terminal attached and no prompt. Each took under a second,
   from the local vault, through the Portunus library (section 6). A third entry, the GCP-backed Gemini
   entry, was refused, not prompted: gcloud returned `PERMISSION_DENIED` for this host's account on that
   entry's project. The runner exited 3 before any session started.
2. **Does a provider answer from this host with structured output? Yes: Google.** `gemini-2.5-flash` was
   requested; the provider reported `gemini-3.5-flash-lite` (Google's routing since 2026-12-01). It
   answered all 5 asks as strict JSON in its structured-output mode, and every criterion was scored.
   **Anthropic did not answer:** `claude-sonnet-4-6` returned HTTP 400 to every ask, both with and without
   temperature and thinking set (section 5).
3. **What does one judged image cost? USD 0.004238** for one image judged as one persona at 5 asks with
   Gemini (10,010 input and 494 output tokens; USD 0.00085 per call). The invocation took **9.56 s**, so
   **1.91 s per call**.

The judging track can go on with Google. Anthropic is not usable from this host until the cause of its
HTTP 400 is known (section 5, last row).

## 2. The owner's answer that applies (MAJ-4)

`docs/ui-quality/owner-decisions.md`, entry "Provider-side budget": **answered 2026-12-01: proceed on the
local controls**, with the plan's ceiling of USD 100 and no provider-side budget set. How it was given: the
orchestrator told the owner on 2026-12-02 (about 01:54Z) that it would treat that as answered unless told
otherwise, and the owner's next message did not object; it is not an explicit confirmation, and one is
requested before calibration-run spends (owner-decisions.md). The runner reads that
entry before it resolves a key (`checkOwnerDecision`). Every session record of this story carries it as
`owner_decision: { date: 2026-12-01, answer: proceed on the local controls … }`. The local controls in
force: a reservation before the first call and a settled line after (host ledger
`/pantheon/shared/ariadne/ui-quality/spend-ledger.jsonl`), metering per `simman judge` invocation, and the
ceiling and maximum cost per call read only from `scenarios/ui-quality/spend-limits.json`.

## 3. Providers: the key's tier and the provider's terms (MOD-9)

Read on **2026-12-02**, before the first call to each provider.

| Provider | Key (tier or billing state) | Training on API inputs | Human review | Retention | Label |
|---|---|---|---|---|---|
| Google (Gemini API) | The plan's shared Gemini API key, from the local vault. Its billing state **could not be read** from this host (gcloud has no billing access with this host's account), so the key is treated as possibly **unpaid (free tier)**. | Unpaid Services: "Google uses the content you submit to the Services and any generated responses to provide, improve, and develop Google products and services and machine learning technologies". Paid Services: "Google doesn't use your prompts or responses to improve our products". | Unpaid: "human reviewers may read, annotate, and process your API input and output" (disconnected from the account and key first). Paid: not mentioned. | Paid: prompts and responses are logged "for a limited period of time, solely for detecting and preventing violations of the Prohibited Use Policy"; no period stated. Unpaid: no period stated. | **Terms may allow training on inputs** (if the key is on the unpaid tier) |
| Anthropic (Claude API) | An Anthropic API key on prepaid API credits of the account (commercial API). | Commercial Terms, section B: "Anthropic may not train models on Customer Content from Services." | The retention article mentions review for safety on "Covered Models" and for inputs flagged under the Usage Policy; it does not say the review is human. | API inputs and outputs are deleted "within 30 days of receipt or generation", except flagged content (up to 2 years), feedback (5 years) and legal holds. | No training on inputs |
| OpenAI | No API key for OpenAI in the vault (the one OpenAI entry is a Codex sign-in, not an API key). | not read: not tried | | | not tried |

Sources: Gemini API Additional Terms of Service, effective 2026-03-23 (aistudio.google.com/docs/terms);
Gemini pricing page, "Used to improve our products": free tier Yes, paid tier No
(aistudio.google.com/docs/pricing); Anthropic Commercial Terms of Service, effective 2025-06-17
(anthropic.com/legal/commercial-terms); Anthropic privacy article "How long do you store my organization's
data?" (privacy.claude.com).

Only fixture data was sent: the image is of a `data: fixture` sandbox instance (the runner refuses any
other). It shows fixture crawl sets, and the instance also holds the hostile strings of
`ui/e2e/fixtures/hostile.ts` (the snapshot under "Other snapshots"). The judge reads both as data.

## 4. Prices and the maximum cost per call

Read on **2026-12-02**. USD per 1M tokens; output prices include thinking tokens.

| Model | Input | Output | Source |
|---|---|---|---|
| `gemini-2.5-flash` | 0.30 | 2.50 | Deprecated; "Effective December 1, 2026, the endpoint automatically routes API requests to `gemini-3.5-flash-lite`", billed "at Gemini 3.5 Flash-Lite rates" (aistudio.google.com/docs/deprecations) |
| `gemini-3.5-flash-lite` | 0.30 | 2.50 | aistudio.google.com/docs/pricing, paid tier |
| `claude-sonnet-4-6` | 3.00 | 15.00 | platform.claude.com/docs/en/about-claude/pricing |

These are `PRICES` in `scripts/ui-quality/ledger.ts`.

`max_cost_per_call_usd` = **0.06**, from the dearest model this story requests (`claude-sonnet-4-6`) at
the request's limits: input at most 8,000 tokens (the image is resized by the provider to at most about
1,600 tokens; the prompt with the draft rubric and the persona is under 2,000; 8,000 is a margin) and
output at most 2,048 tokens (`max_output_tokens` of the judge, thinking off with `--thinking 0`):
8,000 × 3 / 1M + 2,048 × 15 / 1M = 0.024 + 0.0307 = USD 0.0547, rounded up to 0.06. The same figure
bounds a Gemini call: the measured Gemini call took 2,002 input tokens.

## 5. One row per provider

| | Google | Anthropic | OpenAI |
|---|---|---|---|
| Requested model | `gemini-2.5-flash` | `claude-sonnet-4-6` | not tried: no API key in the vault |
| Model the provider reported | `gemini-3.5-flash-lite` | none (no reply) | |
| Asks / valid asks | 5 / 5 | 5 / 0, then 1 / 0 | |
| Seconds per invocation (5 asks) | 9.56 | 1.34 (all failed) | |
| Seconds per call | 1.91 | 0.27 (failed) | |
| Input / output tokens per judged image | 10,010 / 494 (thinking tokens included; none were used) | 0 / 0 | |
| Cost per judged image (USD) | **0.004238** (measured tokens × published price) | 0 billed; the ledger counts 0.30 + 0.06 estimated | |
| Temperature | `0` sent and accepted | `0` sent; the request was refused (HTTP 400), and refused again without it | |
| Thinking | `0` (budget 0) sent and accepted | `0` (`{type: disabled}`) sent; refused, and refused again without it | |
| Structured output | yes (JSON response mode), accepted: 5 of 5 replies strict JSON | no (the prototype has no structured mode for Anthropic) | |
| Outcome | every criterion scored; 5 findings, each naming a region | HTTP 400 on every ask, with and without temperature and thinking. The prototype judge prints only the status, by design (MAJ-3: no response body, header or URL in its output), so the cause is not visible from here. An account-level refusal (for example a used-up credit balance) fits; a refused setting does not, since the default request failed too. To be read in the Anthropic console, or by `simman-pr1-provider-fix`. | |

## 6. How the key was resolved, and where it went (C1 question 1; SEC MOD-1, MOD-2)

Portunus's command line has no form that hands a value to a child's environment without putting it in
an argument vector (`resolve --exec`) or a file (`resolve` text mode, the file target of `inject`). So
`judge-session.ts` starts the Portunus tool's own Python (`-I -B`, its own session with no terminal, core
dumps off), passes the entry name on stdin, and calls `Resolver.resolve_call`. The value comes back on a
pipe the runner reads, and the runner puts it only in the environment of the SimMan child it spawns. That
environment is `PATH`, `HOME` and `TMPDIR` (both inside the session folder), `PLAYWRIGHT_BROWSERS_PATH`
and the one key variable. The child runs under `prlimit --core=0:0`, from an empty folder, in its own
process group.

- Unattended: yes, for the shared Gemini entry and the Claude entry.
- **Approval gate:** none of the three entries is gated (`portunus status`: `approval-gate: no`), so no
  time-boxed approval was needed and none was granted. No gate was changed.
- **The command tried first** (with the entry name replaced):
  `scripts/ui-quality/simman-smoke.ts … --key-ref <the GCP-backed Gemini entry>`. The exact failure, with
  the entry name replaced by the runner: `refused [no-unattended-key]: no unattended key: the resolver exited
  3 (resolver: BackendError: gcloud access failed for <vault entry>: ERROR:
  (gcloud.secrets.versions.access) PERMISSION_DENIED: Permission denied on resource project …)`. No session
  started and no call was made. This was a refusal, not a prompt, and the plan names a shared Gemini key,
  so the run was repeated with the shared entry, which resolved.
- **The browser held the key** during the keyed `simman run` of the proof capture (MOD-2). At this pin
  `simman run` refuses to start without a key and makes one hosted verify call per step other than
  `capture`; Playwright's browser inherits the child's environment. The scenario was a relative `goto` and a
  `capture` only (lint of MOD-4), on a fixture instance.
- While each keyed child ran, the instance's processes were read every 500 ms for the five key variable
  names and the key value: 13 reads during the capture run and 19 during the Gemini judging, with no
  holder (`env_checks` in each session record).
- After each child exited, every file of the session folder was searched for the key value: no hit in any
  session. The runner relays nothing of a child's output.

## 7. The image

- Instance: `scripts/ui-sandbox.sh start --mode look` (started by the smoke run, from the build of
  `69b77ed`, now `b060145` after the rebase; `build` passed its trace check with `0ff7397`, then
  cherry-picked, now on the integration branch).
  `state.json`: `data: fixture`, `stub: deny-all`, `content_sha256: 83d32bcb1d2a643079a5627681b792366c048f5231971130f038ea91c436a221`,
  `seed_id: null`, `build_dir: null`. `start` populated it by running `ui/e2e/fixtures/make-runs.ts`;
  this story ran no generator and wrote nothing under its `home/` or `runs/`.
- `GET /` returned 200 and lists both crawl sets: set B ("Unfinished crawl", "Not measured", desktop
  and mobile) and set A ("Stale scores", desktop, tablet "Stale: graph changed", mobile). The xss-fixture
  snapshot is under "Other snapshots". The page is not its empty state.
- Captured by `simman run scenarios/ui-quality/proof/home.yaml --base-url http://127.0.0.1:3310 --device
  1440x900 --captures <session>/captures --json` at SimMan `c81d15e14d65111ec0b39f18e9b9c79a30298ee1`:
  exit 0, 2 of 2 steps passed, 6.9 s.
- Stored at `/pantheon/scratch/ariadne/ui-quality/proof/capture/home.png` (mode 0600; folder 0700), a
  1440×900 PNG (a full-page capture; the page fits the viewport),
  **SHA-256 `b50e608c62d5081e6c19005d0018624bb24495149468463e4c8dd58569b6e7bd`**. Its capture index
  `/pantheon/scratch/ariadne/ui-quality/proof/capture/index.json` reads `data: fixture`, `seed_id: null`
  and the instance's `content_sha256`. It is not committed.
- Page-text check (MOD-9) before the image was kept: the text of `/` holds none of `/home/`, the OS user
  name, the host name, `/pantheon/shared/` or a line of `scenarios/ui-quality/page-text-deny.txt`.
  **Host strings knowingly shown:** the port, in the header chip "loopback only · 127.0.0.1:3310". The
  instance path is not shown on the home view.
- The instance's `content_sha256` matched again after the run and after the judging. The instance was
  stopped with `scripts/ui-sandbox.sh stop`; no process of it remained.

## 8. The judgement (the first real C4, draft shape)

`/pantheon/scratch/ariadne/ui-quality/proof/sessions/proof-grade-home-20261202T065405Z-1ad0b649/judge-0.json`
(persona `desktop-operator`, view `home`, page state `loaded`, `simman_sha` `c81d15e…`).

| Criterion | Scores (5 asks) | Median | Range | Status |
|---|---|---|---|---|
| clarity | 5 5 5 5 4 | 5 | 4–5 | scored |
| findability | 5 4 4 4 4 | 4 | 4–5 | scored |
| hierarchy-density | 5 4 4 4 4 | 4 | 4–5 | scored |
| cleanliness | 5 5 5 5 5 | 5 | 5–5 | scored |
| readability | 5 5 5 5 4 | 5 | 4–5 | scored |

Findings (5, each naming a region; the text is the model's, quoted as data):

| Ask | Criterion | Severity | Region |
|---|---|---|---|
| 1 | findability | minor | "second crawl set, tablet row" |
| 2 | findability | minor | "second crawl set card, right side" |
| 3 | findability | minor | "second crawl set card, right side" |
| 4 | findability | major | "second crawl set, middle/right area" |
| 4 | readability | minor | "first crawl set, middle row for mobile viewport" |

The major finding appears in one ask of five, so under C4's counting rule (three of five) it would not
count. These are proof scores of a draft rubric, not a baseline.

## 9. The draft rubric (scratch only)

`/pantheon/scratch/ariadne/ui-quality/proof/rubric-draft.yaml`. `rubric-core-two-personas` writes the real
`scenarios/ui-quality/rubric.yaml`. Applied criteria for `home` / `loaded` / `desktop-operator`: clarity,
findability, hierarchy-density, cleanliness, readability. Touch comfort (touch personas only) and feedback
and recovery (act runs or state pages only) do not apply. Anchors are copied from the design discussion,
section 3.2. Its questions and notes:

```yaml
- id: clarity
  question: "Can this user say what the screen is for, and what every visible number means, from the screenshot alone?"
- id: findability
  question: "Is the next step toward this user's task visible and recognisable as a control?"
  note: "Judge the first screen only."
- id: hierarchy-density
  question: "Does the eye land on the title and then the primary content, without chrome or controls crowding it out?"
- id: cleanliness
  question: "Is the layout clean: nothing cut, overlapping or misaligned?"
  note: "Judge as if all text were placeholder."
- id: readability
  question: "Is the text this user needs readable at this size?"
  note: "Text only. Do not estimate pixel sizes or contrast ratios; judge truncation, wrapping, crowding and reach."
```

## 10. Spend

The host ledger holds 10 lines, all of story `proof-grade-home` (reserved then settled for each of 5
runs). `docs/ui-quality/spend-ledger.jsonl` is its byte copy. **The ledger sum is USD 0.484238.**
No file stores that figure; `ledger.ts sum` prints it.

| Run (session id) | Kind | Settled calls | Settled USD | What really happened |
|---|---|---|---|---|
| `…064338Z-4f2d8c17` | smoke | 1 (estimated) | 0.06 | **No call**: the key was not resolved. The smoke run counted its call before resolving the key; fixed in `b060145` (it now settles 0). The line stays: the ledger is append-only. |
| `…064936Z-dd61a947` | smoke | 1 (estimated) | 0.06 | One Gemini verify call (no token figures at this SimMan) |
| `…065405Z-1ad0b649` | judge, google | 5 (measured) | 0.004238 | 5 Gemini calls |
| `…065426Z-6f5ec78d` | judge, anthropic | 5 (estimated) | 0.30 | 5 requests refused with HTTP 400, not billed |
| `…065446Z-d90b0a6e` | judge, anthropic | 1 (estimated) | 0.06 | 1 request refused with HTTP 400, not billed |

Actual provider spend: about USD 0.005 (the measured Gemini judging plus one verify call of a few
thousand tokens). Every estimated line follows the rule `calls × max_cost_per_call_usd`, so the ledger
overstates. Plan total against the USD 100 ceiling: USD 0.484238 counted.

## 11. Commands run (in order)

All Ariadne commands ran through the lane wrapper (`scripts/env.sh`). Entry names are replaced.

1. `scripts/ui-sandbox.sh build`: refused by its postbuild trace check at `635c579`; passed after
   `0ff7397` (cherry-picked at the time; the lane is now rebased on the integration branch, which holds it).
2. `node --import tsx scripts/ui-quality/ledger.ts init`: created the host ledger, mode 0600.
3. `node --import tsx scripts/ui-quality/simman-smoke.ts --story proof-grade-home --mode look --scenario
   scenarios/ui-quality/proof/home.yaml --simman /pantheon/code/worktrees/simman/pin-c81d15e --candidate
   c81d15e14d65111ec0b39f18e9b9c79a30298ee1 --device 1440x900 --out /pantheon/scratch/ariadne/ui-quality/proof
   --key-ref <the GCP-backed Gemini entry> --keep-instance`: exit 3, no unattended key (section 6). The
   instance it started was stopped.
4. The same with `--key-ref <the shared Gemini entry>`: exit 0. Step 1: `npm ci --ignore-scripts`
   (`PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`), `node_modules/.uiq-package-lock.sha256` written; `npm test` held,
   278 of 278. **`judge canary: the key reaches no output` ran and passed at `c81d15e`** (MAJ-3). Steps 2 to
   6 as in section 7; the pin was written last.
5. `node --import tsx scripts/ui-quality/judge-session.ts --index …/proof/capture/index.json --state
   …/i-3310/state.json --simman /pantheon/code/worktrees/simman/pin-c81d15e --rubric …/proof/rubric-draft.yaml
   --persona scenarios/ui-quality/personas/desktop-operator.yaml --provider google --thinking 0 --temperature 0
   --asks 5 --key-ref <the shared Gemini entry> --story proof-grade-home --session proof-grade-home --view home
   --page-state loaded --out /pantheon/scratch/ariadne/ui-quality/proof`: exit 0. (Since calibration-run's review
   round 2, view mode takes its settings from `judge-settings.yaml`; this proof session's free flags are proof mode:
   the same command with `--proof`, ledger kind `smoke`, never a grade.)
6. The same with `--provider anthropic --key-ref <the Claude entry>`: exit 4 (HTTP 400 on every ask).
7. The same with `--provider anthropic --asks 1` and no `--thinking` or `--temperature`: exit 4 (HTTP 400).
8. `scripts/ui-sandbox.sh stop …/i-3310/state.json`; `ledger.ts copy`.

## 12. The security plan audit's findings for this story

| Finding | Where it is met |
|---|---|
| MAJ-1 (origins) | Before the PR 2 pin the flag is not passed (the usage text at `c81d15e` has no `--allow-origin`; the run's flags were `--base-url --device --captures --json`), and the scenario lint is the only confinement. Tests: "[C17, SEC MAJ-1] the smoke run in order …" (argv with a stand-in whose usage lists the flag), "[SEC MAJ-1] a run report with a foreign page_origin fails the run and moves no pin …". |
| MAJ-2 (fixture data) | Tests: "[AC data] the four data refusals …", "[SEC MAJ-2] a local-real state hand-edited to fixture, a runs/ folder copied in after start, and a foreign seed id are refused", "[SEC MAJ-2] a capture index without seed_id or content_sha256 …", "[SEC MAJ-2] an image changed after its index was written is never sent …". |
| MAJ-3 (key in output) | Tests: "[SEC MAJ-3] a stand-in simman that leaks its key …", "[SEC MAJ-3] step 1 fails unless npm test ran and passed the judge canary test". Live: the canary test passed at `c81d15e`; no session file held the key. |
| MAJ-4 (spend) | Tests: the five "the spend ledger" tests, "[SEC MAJ-4] an owner-decisions.md whose provider-side budget entry is still open …", "[C14, SEC MAJ-4] a missing host ledger is refused", "[SEC MAJ-4] metering: a stand-in that reports high usage …". Owner's answer: section 2. |
| MOD-1 (child environment) | Tests: "[SEC MOD-1] the child's environment is the allowlist …", "[SEC MOD-1] no argument of any process holds the key; core dumps are off; no file or terminal form …", "[MOD-1, sandbox] while a keyed child runs …". Approval gate: section 6. |
| MOD-2 (browser holds the key) | Section 6: the browser held the key during the proof capture; the scenario is goto and capture only. |
| MOD-3 (pin check) | Tests: "[C7] a worktree whose HEAD is not the pin …", "[C7, SEC MOD-3] an untracked file, a planted simman.config.yaml or .simmanrc.json, or a changed lock file …", "[SEC MOD-3] simman runs from an empty folder …", "[SEC MOD-3] the pin moves forward only …". Live: `c81d15e` is a descendant of `c7d8643`, reachable from `origin/integration/judge` after a fetch, with no change to version, dependencies, files, bin or scripts. |
| MOD-4 (scenario lint) | `test/ui-quality-scenario-lint.test.ts` (12 tests); "[SEC MOD-4] a storage-state path outside the instance is refused before SimMan starts". |
| MOD-9 (terms, page text) | Sections 3 and 7; test "[SEC MOD-9] page text: each denied string is found, and a captured page that shows one keeps no image". |
| MOD-10 (signals) | Tests: "[SEC MOD-10] SIGTERM ends the child, what it started and the session …", "[SEC MOD-10] SIGTERM during the smoke run ends simman, what it started, and the instance". |
| MIN-1 (modes) | Test "[C4, SEC MIN-1] a judged image: … folders 0700, files 0600"; the smoke test checks the capture folder and image; live: the host ledger, session folders and files are 0600 / 0700. |
| MIN-5, MOD-7 (owner) | `docs/ui-quality/owner-decisions.md`: open, gating nothing. |

## 13. Writes outside /pantheon

Compared against a marker taken before the first live command (`find -newer`); corrected after the
security review. `/root` is not readable by this account; nothing here writes there. Caused by this story's
code or commands:

- **Portunus's audit log** (`~/.portunus/audit.log`, `.clock`): every resolution through the runner's
  resolver appends to Portunus's tamper-evident audit chain, by design. At the time of the live run the
  resolver passed no `USER`, so those entries name the actor `unknown`; the resolver now passes `USER` and
  `DOSTAL_TASK=<session id>` (security review fix 6).
- **gcloud's `~/.config/gcloud/gce`**: rewritten during the refused attempt with the GCP-backed Gemini
  entry, when gcloud probed for the GCE metadata server. The resolver now sets
  `CLOUDSDK_CORE_CHECK_GCE_METADATA=false` (fix 6). The earlier text of this section said no file under
  gcloud's folder changed; that was wrong.
- `~/.portunus/liveness-status.json` (and its `.lock`): **new**, created by one manual
  `portunus liveness check` of the Claude entry while looking into the HTTP 400 (it has no Anthropic
  adapter). It is Portunus's own state file; left in place.

Not owed to this story: two new entries in `/tmp/node-compile-cache` at 00:52:36 local are npm's own
(`@npmcli/…`, `open-url.js`) in a cache of 45,095 entries shared by the host. This story's npm runs were
at 00:44 and 00:49, with `TMPDIR` inside the session folder. The rest is other applications' caches
(browser, chat client, T3).

## 14. Security review fixes (after the live run; no model call)

The security review (`.pHive/episodes/ui-quality-passes/proof-grade-home/review.yaml`) found no leak of the
real key. Its fixes, with their tests in `test/ui-sandbox.test.ts` ("security review fixes"):

1. **A key written as `\uXXXX` escapes.** The session-wide key search now also reads files with escapes
   as decoded JSON; every child JSON the runner parses is checked again after parsing (`readChildJson`);
   runner messages name a report field (`flowPassed`, `steps[i].page_origin`, `model.reported`), never its
   value; `smoke.json` goes through the checked writer before the key is dropped.
2. **The runner's own core dumps.** `main` runs `prlimit --pid <self> --core=0:0` first, and `resolveKey`
   refuses (exit 3, `core-dumps-on`) unless `/proc/self/limits` then reads 0.
3. **Worst-case settling.** A judge invocation is charged its worst case (asks x 4) before it starts and
   keeps it unless its report gives the usage; the key is resolved before any charge. A smoke step counts
   its worst case (a vision step 10: 3 tap attempts of up to 3 grounding calls, and a verify), and a run
   whose report does not account for every step settles the whole reservation.
4. **The ledger lock** is a kernel lock (flock) on a descriptor the runner opens itself: `flock -x -w N 3`
   locks it and exits, and only closing that descriptor or the runner's death releases it (round 2 of the
   review: a lock held by a helper process was freed when the helper was killed). A stale or planted lock
   file is never taken over.
5. **The resolver's interpreter** is `<passwd home>/.local/share/uv/tools/pantheon-portunus/bin/python`,
   never looked up on PATH.
6. **Resolver writes**: as section 13.
7. **Owner-decision provenance**: section 2 and owner-decisions.md.
8. Nits: a leading newline when the ledger's last line lacks one; an estimated line must carry
   usd = calls x max_cost_per_call_usd on read; a multi-line owner answer is kept whole; a resolver error
   repeats no entry name, account e-mail or project id.

The live figures above (sections 1 to 12) were measured before these fixes and are unchanged by them.

## 15. Anthropic still answers HTTP 400 (noted by simman-pr4-provider-shape-judge-role, 2026-12-02)

The Claude entry's requests have been refused with **HTTP 400 on every ask** (sections 1 and 5: with and
without temperature and thinking, 6 requests in all). Nothing since has changed that: no later story has sent
an Anthropic request, and this story sent none (its smoke run is Gemini only). The **prototype judge shows
only the status** (`anthropic HTTP 400`), by design (MAJ-3: no body, header or URL in its output), so the
cause is still not visible from here. SimMan's own adapters, from the PR 1 pin on, add the provider's short
error type to the message (`anthropic HTTP 400 (<type>)`, after the key-fragment filter), and from PR 4 every
adapter also returns the model version and token usage; but the judge that calibration and grading use is
still the prototype until `simman-pr5-judge-stored-image`, which should carry that short reason too. Until the
cause is read in the Anthropic console, the judging track stays on Google.

## 16. Addendum 2026-12-03: which models answer from this host (story calibration-run)

The owner asked for a solid judge, so calibration-run probed the providers' strong models before calibrating.
This section was committed before the first call of the probe (MOD-9, MAJ-4); the results follow in 16.3.

### 16.1 Terms and keys, read again on 2026-12-03 before the first call

- **Google**: Gemini API Additional Terms of Service, still effective 2026-03-23 (aistudio.google.com/docs/terms):
  the unpaid and paid clauses quoted in section 3 are unchanged. The key is the shared Gemini entry of
  section 3; its billing state still cannot be read from this host. The pricing page now lists Gemini 4 Carbon
  and Gemini 4 Neon as "not available on the Free tier", so a reply from either is evidence that the key is
  on the paid tier, where Google does not use prompts or responses to improve its products. Label until then:
  **terms may allow training on inputs**.
- **Anthropic**: Commercial Terms of Service, still effective 2025-06-17 (anthropic.com/legal/commercial-terms):
  "Anthropic may not train models on Customer Content from Services." The key is the Claude entry of section 3
  (an Anthropic API key on the account's prepaid credits). Label: **no training on inputs**.
- **OpenAI**: still no OpenAI API key in the vault; not tried.
- Only fixture images are sent: the calibration set (`scenarios/ui-quality/calibration/set.yaml`), rendered
  from a `data: fixture` look instance of build `5c08eca`; each image's SHA-256 is checked against the set
  immediately before it is sent.

### 16.2 What is probed, and how

- The model list each key can see (one unbilled GET of the provider's model list, run by
  `judge-session.ts --list-models` in the keyed child; recorded in the ledger as one call at USD 0).
- Then one call per model (`judge-session.ts --set … --only cal-31 --asks 1 --probe`: one clean desktop image,
  one ask), every call in the ledger: Google's strongest vision model and its current flash model as the list
  names them, and `claude-opus-5-5`, `claude-sonnet-5-5` and `claude-haiku-5-5`.
- Request settings: neither temperature nor thinking is sent (each model's default), because the Claude 5.5
  models refuse any non-default temperature and Opus and Sonnet 5.5 refuse `thinking: {type: disabled}`
  (platform.claude.com, thinking docs, read 2026-12-03). The output-token limit is SimMan's 2,048.
- Recorded per model: the model the provider reports (not only the one requested), whether the reply was
  strict JSON, structured output on or off, tokens, cost and seconds.

### 16.3 Prices read on 2026-12-03 (USD per 1M tokens; output includes thinking)

| Model | Input | Output | Source |
|---|---|---|---|
| `gemini-4-carbon` | 4.00 | 20.00 | aistudio.google.com/docs/pricing, paid tier (no free tier) |
| `gemini-4-neon` | 3.00 | 15.00 | same (no free tier) |
| `gemini-4-hydrogen` | 1.50 | 7.50 | same |
| `gemini-3.8-flash` | 0.75 | 3.75 | same; through 2026-12-31, then 1.50 / 7.50 |
| `claude-opus-5-5` | 4.00 | 20.00 | platform.claude.com/docs/en/about-claude/pricing |
| `claude-sonnet-5-5` | 2.00 | 10.00 | same |
| `claude-haiku-5-5` | 0.10 | 0.50 | same (prompts up to 100,000 tokens) |

These are added to `PRICES` in `scripts/ui-quality/ledger.ts`. `max_cost_per_call_usd` stays 0.06 (the
owner's file): at the request's limits (8,000 input, 2,048 output tokens) a call to `claude-opus-5-5` or
`gemini-4-carbon` could cost USD 0.073, so the per-call figure no longer bounds a single worst-case call of
those two models; the per-invocation metering (asks x 4 x 0.06) still bounds every invocation, and a measured
call costs far less (16.4).
- **A second Anthropic key** (added 2026-12-03 after the Claude entry's three probe calls each returned HTTP 400
  `invalid_request_error` with default settings): the vault's shared Anthropic entry ("the shared Anthropic
  entry"), an Anthropic API key of the commercial API, so the same Commercial Terms apply (no training on inputs).
  Its account and credit state cannot be read from here. One probe call with `claude-haiku-5-5` first; the other
  two models only if it answers.

### 16.4 Results (2026-12-03, 22:38 to 22:44 UTC)

Model lists (one unbilled GET each): the shared Gemini entry sees 67 models, among them `gemini-4-carbon`
(Google's strongest), `gemini-4-neon`, `gemini-4-hydrogen` and `gemini-3.8-flash` (the current flash); the
Claude entry sees 14, among them `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`, `claude-fable-5-2`
and still `claude-sonnet-4-6`, so the HTTP 400 of section 5 was not a retired model.

| Requested | Key | Settings sent | Reported model | Outcome | Calls | Tokens in / out | USD | Seconds |
|---|---|---|---|---|---|---|---|---|
| `gemini-4-carbon` | shared Gemini | none (defaults) | `gemini-4-carbon` | 1 valid ask after 3 replies rejected as not strict JSON: thinking used the 2,048-token output limit | 4 | 10,584 / 7,957 | 0.201476 | 149.11 |
| `gemini-4-carbon` | shared Gemini | thinking `low` | `gemini-4-carbon` | strict JSON, structured output on, every criterion scored | 1 | 2,646 / 355 | 0.017684 | 7.67 |
| `gemini-3.8-flash` | shared Gemini | none (defaults) | `gemini-3.8-flash` | strict JSON, structured output on; 1,746 of 2,048 output tokens used | 1 | 2,186 / 1,746 | 0.008187 | 26.35 |
| `gemini-3.8-flash` | shared Gemini | thinking `low` | `gemini-3.8-flash` | strict JSON, structured output on, every criterion scored | 1 | 2,186 / 150 | 0.002202 | 16.09 |
| `claude-opus-5-5` | Claude | none | none | `anthropic HTTP 400 (invalid_request_error)` | 1 | 0 / 0 | 0 billed (ledger 0.24 estimated) | 0.65 |
| `claude-sonnet-5-5` | Claude | none | none | `anthropic HTTP 400 (invalid_request_error)` | 1 | 0 / 0 | 0 billed (ledger 0.24 estimated) | 0.65 |
| `claude-haiku-5-5` | Claude | none | none | `anthropic HTTP 400 (invalid_request_error)` | 1 | 0 / 0 | 0 billed (ledger 0.24 estimated) | 0.43 |
| `claude-haiku-5-5` | shared Anthropic | none | none | `HTTP 401 (authentication_error)` | 1 | 0 / 0 | 0 billed (ledger 0.24 estimated) | 0.29 |

- **Google answers with structured output and an image** from both models. `gemini-4-carbon` answered, and it
  has no free tier, so **the shared Gemini key is on the paid tier**: under the paid terms Google does not use
  prompts or responses to improve its products. The label of section 3 moves to **no training on inputs**
  for this key.
- **Anthropic does not answer from this host.** The Claude entry's requests are refused with
  `invalid_request_error` even for Haiku 5.5 at every default; the request body is the minimal one (model,
  max_tokens, one user message with the image and the text), so a refused setting does not explain it. An
  account-level refusal (a used-up credit balance) fits, as in section 5; it has to be read in the Anthropic
  console. The shared Anthropic entry's key is refused as unauthenticated (revoked or wrong).
- **Candidates for calibration-run:** `gemini-4-carbon` and `gemini-3.8-flash`, each with thinking `low`
  (Carbon's default thinking does not fit the 2,048-token limit; Flash's default came within 302 tokens of it).
  Neither temperature nor thinking budget is sent. `gemini-4-neon`, `gemini-4-hydrogen` and `claude-fable-5-2`
  were seen in the lists and not probed.
- Ledger: 10 sessions of story calibration-run (2 lists, 8 probes), USD 1.189549 counted, of which USD 0.96 is
  the estimated worst case of the four refused Anthropic probes (nothing billed; each settled at its worst case of
  4 calls, the rule for an invocation without a plausible report).

### 16.5 Addendum 2026-12-03 (later): `gemini-4-neon` and `gemini-4-hydrogen`, before their first call

The orchestrator asked for the two models seen in the list and not probed, since a mid-priced model that judges
well may be what lets the plan fit its ceiling. This addendum is committed before the first call to either.

- **Terms and key**: the shared Gemini entry of 16.1, whose key 16.4 showed to be on the paid tier (Carbon has
  no free tier and answered). Under the paid terms quoted in section 3, Google does not use prompts or responses
  to improve its products. Label for both models: **no training on inputs**. Only fixture images of the
  calibration set are sent, each hash checked against `set.yaml` immediately before it is sent.
- **Prices** (read on 2026-12-03, 16.3; already in `PRICES` of `scripts/ui-quality/ledger.ts`), USD per 1M tokens,
  output including thinking: `gemini-4-neon` 3.00 input / 15.00 output (no free tier); `gemini-4-hydrogen`
  1.50 / 7.50. At the request's limits (8,000 input, 2,048 output tokens) a worst-case call costs USD 0.0547
  (Neon) and USD 0.0274 (Hydrogen), both inside `max_cost_per_call_usd` 0.06.
- **Probe**, exactly as 16.2: `judge-session.ts --set … --only cal-31 --asks 1 --probe`, one clean desktop image,
  one ask, structured output, the reported model recorded, each session in the ledger. Settings: thinking `low`
  first, the setting the two answering models needed (16.4); neither temperature nor a thinking budget is sent.
  If a model refuses `low`, one more probe with no thinking setting.
- **Pilot** on each model that answers: the 3 images of the earlier pilot (`cal-05`, `cal-21`, `cal-40`) at five
  asks, the same settings, for cost and seconds per judged image. Then every answering candidate is calibrated on
  the whole set (`docs/ui-quality/calibration.md`), within the story's own cap of USD 30 set by the orchestrator.

### 16.6 Results of 16.5 (2026-12-03, 22:59 to 23:07 UTC)

| Requested | Key | Settings sent | Reported model | Outcome | Calls | Tokens in / out | USD | Seconds |
|---|---|---|---|---|---|---|---|---|
| `gemini-4-neon` | shared Gemini | thinking `low` | `gemini-4-neon` | strict JSON, structured output on, every criterion scored, after 1 reply rejected as not strict JSON | 2 | 5,298 / 4,017 | 0.076149 | 43.37 |
| `gemini-4-hydrogen` | shared Gemini | thinking `low` | `gemini-4-hydrogen` | strict JSON, structured output on, every criterion scored | 1 | 2,649 / 1,587 | 0.015876 | 8.22 |

Pilot (`cal-05`, `cal-21`, `cal-40`, five asks, thinking `low`; unscored share 0 on both):

| Model | USD per judged image | Seconds per judged image | Tokens in / out (3 images) |
|---|---|---|---|
| `gemini-4-neon` | 0.147005 | 77.88 | 39,705 / 21,460 |
| `gemini-4-hydrogen` | 0.057770 | 38.15 | 39,705 / 15,167 |

- **Both answer with structured output and an image**, and both report the model requested. They join
  `gemini-4-carbon` and `gemini-3.8-flash` as candidates for calibration-run.
- Neon at thinking `low` spends more output tokens than Carbon (about 1,430 per ask against 340), so it costs
  more per judged image than Carbon although its price per token is lower.
- Ledger: 4 sessions (2 probes, 2 pilots), USD 0.70635; host ledger total USD 3.105235 after them.
