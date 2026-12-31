# The dostal-tools UI judge: `ariadne judge`

`ariadne judge` runs three tools from [dostal-tools](https://github.com/mdostal/dostal-tools-internal) on a
stored crawl and writes `tools-judge.json` (contract J1) beside `graph.json` in each member run folder.
`ariadne summarize` then prints the three results after the dead clicks and error screens. Decisions: [D23](decisions.md#d23-the-dostal-tools-ui-judge-2026-12-28)
and, for the CTA check, [D24](decisions.md#d24-the-motion-option-catalogue-and-the-offer-2026-12-28-epic-motion-grading-rev-41).

```
ariadne judge <run-dir|set-dir|set-id> [--compliance-url <url>] [--profile sells,kids,ugc,email,ai,accounts]
              [--no-compliance] [--no-motion] [--no-cta] [--no-browser]
ariadne summarize <run-dir|graph.json>     # adds "Compliance", "Motion options" and "Calls to action" when tools-judge.json is there
```

| Part | Tool | What it reports | What it is not |
|---|---|---|---|
| Compliance | `prelaunch-compliance-check` (`scripts/compliance/prelaunch_check.py --format result-v1`) | The 20 items of the Braxcode checklist (R1-R20) and the tool's sourced extras (E1-E10): privacy, terms, cookie banner and consent, refunds, COPPA, DMCA, CAN-SPAM, GPC, AI disclosure, and accessibility through axe-core and a Tab walk. Each item is `found` (with the URL), `not_found`, `issues`, `needs_human` or `n/a`, and comes with its evidence. | Legal advice. A lawyer reviews the final policy text. It is not a finding of `ariadne check`, a gate, or part of the score. |
| Motion options | `@dostal/motion-transitions` (`auditMotion(fromAriadneGraph(graph))`) | The high-craft transitions that are candidates on each screen, ranked by impact × confidence. Examples: a destructive control that could use hold to confirm, a submit that could use button to progress, tabs that could use a sliding pill, a list that could use a skeleton handoff, and menus that could be origin-aware. Each option names its kind in the package's catalogue (`catalogueKind`, e.g. `solid-buttons`) from 0.1.5 on. | Failures. These are options. Stored crawl data cannot show whether a transition is already built, so presence is always `not-checked`. |
| Calls to action | the CTA check (`scripts/ui/cta_check.mjs --graph graph.json [--primary FILE]`) | Each screen's main actions with a generic label, one that would fit any button and says nothing of the result ("Learn more", "Get started", ...), each with the tool's hint for a better label. With a `contrast.json` that has UI-law samples, the main actions are the primary-styled ones (below); otherwise the tool picks them by its own rule. | Failures or a score. These are suggestions. "More than one primary action" is not measured here: the summary cites `measures.json` (PANT-3229). |

## Where the tools come from

`configs/dostal-tools.json` pins the repo and a full commit SHA. Ariadne holds no copy of the tools' code.

```sh
scripts/env.sh scripts/dostal-tools.sh        # clone or update <ARIADNE_HOME>/deps/dostal-tools-internal/<ref>
ARIADNE_DOSTAL_TOOLS_DIR=/path/to/checkout ariadne judge runs/<id>   # or use a checkout you already have
```

- The repo is private, so fetching it needs git access (gh auth or a credential helper).
- When there is no checkout, all three parts are written as `skipped`, with the reason. The command still exits 0.
- A checkout at a commit without the CTA script still gives compliance and motion; the cta part is `skipped`, naming the missing script.
- A checkout at a commit other than the pin prints a warning. The file records both commits (`dostal_tools.ref`, `dostal_tools.head`, `dostal_tools.pinned`).
- To bump the pin, change `ref` (and `tag`) in `configs/dostal-tools.json`. Then run `npm test` with `ARIADNE_DOSTAL_TOOLS_DIR` set, so the test "real package at the pin" in `test/judge.test.ts` runs against the real package.
- `tag` is informational. The pin `e787555` is a few commits after the tag `motion-transitions-v0.1.5`: the motion package is the same, and the commit adds the CTA check.
- The compliance part needs `python3` (or `ARIADNE_PYTHON`) and Playwright with Chromium. It finds Playwright the same way the tool does: from a local `node_modules`, or else from `npm root -g`. Set `AXE_CORE_PATH` to an `axe.min.js` when axe-core is not installed next to the tool. Ariadne's own `node_modules/axe-core/axe.min.js` works.

## What it touches

- **Motion:** stored files only: `graph.json`. No browser, no network.
- **Calls to action:** the tool runs once per member, on that member's own `graph.json`, in graph mode: no browser, no network, never a URL.
  - It reads `contrast.json` and `measures.json` beside `graph.json` when they are there, to build `--primary`: per state, the names of the actions the contrast pass saw filled at the UI-law threshold or more against their surround (`measures.json`'s `config.laws.primaryMinRatio`, else 3:1), in any theme the pass checked. A state with no such action gets no entry, so the tool falls back to its own rule there (and says so in the part's `note`). No `contrast.json`, or no usable sample, means no `--primary`.
  - The `--primary` file holds page text, so it is written mode 0600 in a fresh folder under `TMPDIR` and removed, with the folder, when the tool ends, whether it passed or failed. It is never written to the run folder.
  - Exit 2 from the tool makes the part `failed` ("bad input ..."); exit 3 (no browser, which graph mode should never need) makes it `skipped` ("browser unavailable"); any other failure (exit 1, a crash, a time limit of 5 minutes, output that is not JSON or of another kind or schema) makes it `failed` with a short reason. None of these changes the exit code.
  - `--no-cta` skips the part and does not run the tool.
- **Compliance:** it runs once per invocation and its result is shared by every member of a set.
  - It renders the site in headless Chromium on this host, signed out. The URL is the crawl's start URL origin, or `--compliance-url`.
  - It follows the site's legal links (other domains included, never social platforms), reads its JS bundles, and probes common legal paths and the app-store listings.
  - It sends GETs only, never fills or submits a form, and never signs in.
  - It runs outside Ariadne's crawl safety layers (D23), so run it on the host the crawl ran on, never on the owner's desktop host.
  - `--no-browser` makes it read served HTML only, and then nothing is ever reported `not_found`.
- **Writes:** `tools-judge.json` only, mode 0600, by an atomic rename (plus the temporary `--primary` file above, outside the run folder). It never changes `graph.json`, `findings.json` or any other file, and `ariadne check` never reads `tools-judge.json`.
- **Exit codes:** 0 when every member was written. 1 when a member has no `graph.json` or a file was refused (secret-shaped text left in the compliance or motion part; the cta part then fails on its own instead), and then nothing is written. 2 on a usage error.

## The file (contract J1)

```
{ schema: 1, kind: "ariadne-tools-judge", run, target, member: { name, width, height },
  dostal_tools: { repo, ref, head, pinned } | null,
  compliance: { status: "checked" | "skipped" | "failed", reason?, url?, rendered?, tool_version?,
                counts?: { found, not_found, issues, needs_human, "n/a" },
                items?: [ { id, label, category: "legal" | "accessibility", status, evidence, url? } ],
                axe?: [ { page, ran, violations: [ { id, impact, nodes } ] } ], notice? },
  motion: { status, reason?, version?, detectors_version?, facts?: "stored" | "live",
            screens?: [ { state, path, options: [ Option ] } ],
            ranked?: [ Option & { state, path } ]   (at most RANKED_MAX = 50),
            totals?: { "<transition>": { screens, controls, present } } },
  cta?: { status, reason?, tool_version?, note?,
          screens?: [ { state, path, actions: [ { name, hint } ] } ] } }

Option: { transition, name, impact (1-5), confidence: high | medium | low, score, presence, controls: [ { key?, role, name } ],
          matched, why, use, catalogueKind? }
```

- **Version rule** (as Q1): a reader refuses an unknown `schema` or `kind`. A field added later is optional: `cta` and `catalogueKind` came later, so a file without them is read as before, and the summary says the CTA check was not run. A `cta` part of another shape is refused as unsupported: a `status` other than `checked`, `skipped` or `failed`, a `reason`, `note` or `tool_version` that is there but not a string, or `screens` and `actions` that are not the lists above.
- **What the parts are built from:** the compliance part is built from `dostal-compliance-result` schema 1, the motion part from `dostal-motion-audit` schema 1, and the cta part from `dostal-cta-result` schema 1. Any input with another kind or schema is refused (for the cta part, the part is then `failed` with the kind and schema it got). Broken CTA output is refused too, never coerced, and the part is `failed` with a reason naming the field: a screen that is not an object or has no string `id`, a `route` that is not a string, `findings` that are missing or not a list, a finding without a string `name` and `hint`, `notes` that are not strings, a `tool_version` that is not a string.
- **The cta part is mapped, not copied.** A screen's `state` is the tool's screen id (the Ariadne state id), and `path` is that state's route from the graph. An action keeps only `name` and `hint`. Screens with nothing flagged are left out. `catalogueKind` comes from the motion package's catalogue by transition id, and is absent when the catalogue has no kind for it (an older package).
- **Privacy:** these rules apply before writing:
  - Every name, evidence text, hint and URL is scrubbed. E-mail-shaped text and the sign-in address (in any letter case) become `<redacted>`, whatever form the @ takes: `@`, `%40`, `%2540`, `&#64;`, `&#x40;`, `&commat;` (with any leading zeros and in any letter case) or the fullwidth `＠`. The writer's own check (below) knows the same forms. Query strings are dropped. Cookie-header and session-cookie names are neutralised. C12 characters are removed. Text is cut at 300 characters, except a CTA hint, which quotes the page's heading and is cut at 600 characters.
  - A path, in the cta part and the motion part alike, is the state's route without its query or fragment, and each of its `/` segments is scrubbed on its own (`/u/<redacted>/home`). The `#` of `&#64;` or `&#x40;` does not start a fragment, so such an address is redacted whole, never cut to a part of it. The primary-action counts the summary takes from `measures.json` print their routes by the same rule, and the line is left out if anything secret-shaped is still in it.
  - A spawned tool (the compliance check and the CTA check) gets a short allow-list of the environment, never all of it: `PATH`, `HOME`, `TMPDIR`, `LANG`, `LC_ALL`, `LC_CTYPE`, `NODE_PATH`, and what the compliance check needs to render pages (`PLAYWRIGHT_BROWSERS_PATH`, the `XDG_*` folders, `AXE_CORE_PATH`, `SSL_CERT_FILE`, npm's prefix and cache for `npm root -g`, and `DBUS_SESSION_BUS_ADDRESS`). A key such as `CLERK_SECRET_KEY` or `GITHUB_TOKEN` in the caller's environment never reaches it (`TOOL_ENV_KEYS` in `src/judge/dostal-tools.ts`).
  - The CTA tool's note is made the same way as a failure reason (below): every path in it is cut to its last part.
  - A tool's error text in a `reason` keeps one line: for a crash, the error's own message (`TypeError: ...`), never the script's location, the source line Node echoes, or the stack. Every path in it is cut to its last part before it is scrubbed: `file://` URLs, the run folder, the checkout, `TMPDIR` and the home folder (even with spaces in them), `~/` paths, other absolute paths and Windows paths.
  - Hints quote the page's own text, such as the heading above an action. Ariadne removes only e-mail-shaped text and the sign-in address from them; a person's name or a phone number on the page stays in. Read the hints before you commit a summary of a signed-in crawl.
  - The writer then refuses the whole file (nothing written) if it still holds the sign-in address, an e-mail-shaped string, query text, a cookie name or a credential. The cta part is the exception, because the CTA check never fails judge: when its text (a hint, name, path, state, note or reason) still holds any of those after the scrub, that part alone becomes `{ status: "failed", reason: "<field> text could not be cleaned" }` (for example `hint text could not be cleaned`), and the rest of the file is written.

## In the report

After the dead-click and error-screen tables, `ariadne summarize` adds three sections:

1. **Compliance: legal and accessibility.** It shows the URL, the counts, a table of every `not_found` or `issues` item with its kind, status and evidence, and the items that need a person.
2. **Motion options: missing high-craft transitions (suggestions, not failures).** It shows one row per transition and route, ranked: impact, the controls (deduplicated by name, with the total count), why it matters, and what to use (`HoldToConfirmButton from @dostal/motion-transitions/react`, ...). A count of screens per transition follows the table.
3. **Calls to action (suggestions).** Right after the motion options: a table of each screen's flagged actions with the route, the state, the label and the hint, then the tool's note when there is one. When `measures.json` (from `ariadne digest`, with UI-law samples) is beside the run, a line gives each screen's primary-styled action count per theme as `measures.json` counted it (PANT-3229); it is not re-measured from `contrast.json`. A skipped or failed part shows its status and reason, and a file from before the CTA check says the check was not run.
