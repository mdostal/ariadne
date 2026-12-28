# The dostal-tools UI judge: `ariadne judge`

`ariadne judge` runs two tools from [dostal-tools](https://github.com/mdostal/dostal-tools-internal) on a
stored crawl and writes `tools-judge.json` (contract J1) beside `graph.json` in each member run folder.
`ariadne summarize` then prints both results after the dead clicks and error screens. Decision: [D23](decisions.md#d23-the-dostal-tools-ui-judge-2026-12-28).

```
ariadne judge <run-dir|set-dir|set-id> [--compliance-url <url>] [--profile sells,kids,ugc,email,ai,accounts]
              [--no-compliance] [--no-motion] [--no-browser]
ariadne summarize <run-dir|graph.json>     # adds "Compliance" and "Motion options" when tools-judge.json is there
```

| Part | Tool | What it reports | What it is not |
|---|---|---|---|
| Compliance | `prelaunch-compliance-check` (`scripts/compliance/prelaunch_check.py --format result-v1`) | The 20 items of the Braxcode checklist (R1-R20) and the tool's sourced extras (E1-E10): privacy, terms, cookie banner and consent, refunds, COPPA, DMCA, CAN-SPAM, GPC, AI disclosure, and accessibility through axe-core and a Tab walk. Each item is `found` (with the URL), `not_found`, `issues`, `needs_human` or `n/a`, and comes with its evidence. | Legal advice. A lawyer reviews the final policy text. It is not a finding of `ariadne check`, a gate, or part of the score. |
| Motion options | `@dostal/motion-transitions` (`auditMotion(fromAriadneGraph(graph))`) | The high-craft transitions that are candidates on each screen, ranked by impact × confidence. Examples: a destructive control that could use hold to confirm, a submit that could use button to progress, tabs that could use a sliding pill, a list that could use a skeleton handoff, and menus that could be origin-aware. | Failures. These are options. Stored crawl data cannot show whether a transition is already built, so presence is always `not-checked`. |

## Where the tools come from

`configs/dostal-tools.json` pins the repo and a full commit SHA. Ariadne holds no copy of the tools' code.

```sh
scripts/env.sh scripts/dostal-tools.sh        # clone or update <ARIADNE_HOME>/deps/dostal-tools-internal/<ref>
ARIADNE_DOSTAL_TOOLS_DIR=/path/to/checkout ariadne judge runs/<id>   # or use a checkout you already have
```

- The repo is private, so fetching it needs git access (gh auth or a credential helper).
- When there is no checkout, both parts are written as `skipped`, with the reason. The command still exits 0.
- A checkout at a commit other than the pin prints a warning. The file records both commits (`dostal_tools.ref`, `dostal_tools.head`, `dostal_tools.pinned`).
- To bump the pin, change `ref` (and `tag`) in `configs/dostal-tools.json`. Then run `npm test` with `ARIADNE_DOSTAL_TOOLS_DIR` set, so the last test of `test/judge.test.ts` runs against the real package.
- The compliance part needs `python3` (or `ARIADNE_PYTHON`) and Playwright with Chromium. It finds Playwright the same way the tool does: from a local `node_modules`, or else from `npm root -g`. Set `AXE_CORE_PATH` to an `axe.min.js` when axe-core is not installed next to the tool. Ariadne's own `node_modules/axe-core/axe.min.js` works.

## What it touches

- **Motion:** stored files only: `graph.json`. No browser, no network.
- **Compliance:** it runs once per invocation and its result is shared by every member of a set.
  - It renders the site in headless Chromium on this host, signed out. The URL is the crawl's start URL origin, or `--compliance-url`.
  - It follows the site's legal links (other domains included, never social platforms), reads its JS bundles, and probes common legal paths and the app-store listings.
  - It sends GETs only, never fills or submits a form, and never signs in.
  - It runs outside Ariadne's crawl safety layers (D23), so run it on the host the crawl ran on, never on the owner's desktop host.
  - `--no-browser` makes it read served HTML only, and then nothing is ever reported `not_found`.
- **Writes:** `tools-judge.json` only, mode 0600, by an atomic rename. It never changes `graph.json`, `findings.json` or any other file.
- **Exit codes:** 0 when every member was written. 1 when a member has no `graph.json` or a file was refused, and then nothing is written. 2 on a usage error.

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
            totals?: { "<transition>": { screens, controls, present } } } }

Option: { transition, name, impact (1-5), confidence: high | medium | low, score, presence, controls: [ { key?, role, name } ],
          matched, why, use }
```

- **Version rule** (as Q1): a reader refuses an unknown `schema` or `kind`. A field added later is optional.
- **What the parts are built from:** the compliance part is built from `dostal-compliance-result` schema 1, and the motion part from `dostal-motion-audit` schema 1. Either input with another kind or schema is refused.
- **Privacy:** these rules apply before writing:
  - Every name, evidence text and URL is scrubbed. E-mail-shaped text and the sign-in address become `<redacted>`. Query strings are dropped. Cookie-header and session-cookie names are neutralised. C12 characters are removed. Text is cut at 300 characters.
  - A path is the state's route without its query.
  - The writer then refuses the whole file (nothing written) if it still holds the sign-in address, an e-mail-shaped string, query text, a cookie name or a credential.

## In the report

After the dead-click and error-screen tables, `ariadne summarize` adds two sections:

1. **Compliance: legal and accessibility.** It shows the URL, the counts, a table of every `not_found` or `issues` item with its kind, status and evidence, and the items that need a person.
2. **Motion options: missing high-craft transitions (suggestions, not failures).** It shows one row per transition and route, ranked: impact, the controls (deduplicated by name, with the total count), why it matters, and what to use (`HoldToConfirmButton from @dostal/motion-transitions/react`, ...). A count of screens per transition follows the table.
