# `ariadne mcp`: design notes

Program view: `.pHive/roadmap/ariadne-god.md` (decisions D-G1 to D-G4). Stories: `../epic.yaml`.

## What exists

`src/guide-mcp.ts` is a hand-rolled stdio server (newline-delimited JSON-RPC 2.0, protocol
2025-06-18, accepts 2024-11-05 and 2025-03-26) with three read-only tools over finished snapshots.
`src/cli/guide.ts` starts it as `ariadne guide mcp`. Long work already has a home: `src/jobs.ts`
(JobStatus files with heartbeat, cancel sentinel, crash detection) and `src/crawl/queue.ts` (one
worker, FIFO, round-robin crawl-set chunks, single lock owner).

## How the other gods shape their MCP servers

| God | Transport | Core | Long work |
|---|---|---|---|
| Mnemosyne | stdio, `@modelcontextprotocol/sdk` | thin client of its HTTP service (`ensureRunning()` first) | bulk reindex jobs over HTTP; not exposed as MCP tools |
| Portunus | stdio, FastMCP | in-process library; never returns a secret value | prompts return a pending handoff, then a second call |
| Fama (private) | stdio, hand-rolled 2025-06-18 | client of its loopback `/v1` API only (architecture test) | jobs via its API |
| Minerva | stdio | runner; `startRun` then `getRunStatus` | runs with ids, questions, resume |
| Heimdall / Auriga | stdio | service API; Auriga's is read-only | none |

Ariadne takes Minerva's job shape (start returns an id, status polls) and Fama's discipline (surfaces
call one core, enforced by a test), but runs in-process like Portunus because it has no service yet.

## Tool set

| Tool | Kind | Calls |
|---|---|---|
| `ariadne_runs_list`, `ariadne_run_show` | read | `src/read` (listSnapshots, loadGraph) |
| `ariadne_digest` | read (computes, no browser) | `digest` |
| `ariadne_states_top` | read | `rankStates` (`src/read/scores.ts`) |
| `ariadne_flows` | read | flow records and `results.json` (result goals) |
| `ariadne_check` | read | `check` (findings.json) |
| `ariadne_compare` | read | `diff`, later `case-compare` (matched routes, first arrival) |
| `ariadne_screenshot` | read, image content | `screenshotPath` |
| `ariadne_crawl_start`, `ariadne_measure_start`, `ariadne_contrast_start`, `ariadne_chart_start` | job | queue / jobs registry |
| `ariadne_job_status`, `ariadne_job_cancel`, `ariadne_queue_status` | job control | `src/jobs.ts`, `src/crawl/queue.ts` |
| `ariadne_flows_suggest`, `ariadne_flow_goal_set`, `ariadne_flow_goal_check` | overlay write / read | `src/cli/flows.ts`, target overlay |
| `ariadne_case_build`, `ariadne_case_check` | write to a drafts dir / read | `ariadne-case-pipeline` |
| `ariadne_how_do_i`, `ariadne_goals`, `ariadne_report_drift` | guide | `src/guide-server.ts` |

Names keep the guide's `ariadne_` prefix. Output is text summaries with file paths; large artifacts
are resources, not inline text.

## Safety model

1. **Who decides what can be crawled.** A person, through `ariadne targets add <config>`. The MCP
   server accepts loopback origins and registered targets only (decision 3 in the roadmap is the
   operator's to confirm). `ARIADNE_MCP_ALLOWED_ORIGINS` extends it.
2. **What an agent cannot change.** Tool schemas have no field for `blockMutatingRequests`,
   `respectRobots`, mask removal, credentials or budgets above `budget.hardMaxStates`. A test walks
   every tool schema to prove it. Crawls run with the registered config's safety block unchanged.
3. **Paths.** Every path or id argument goes through `confine()` (`src/paths.ts`) against the runs
   root or `ARIADNE_HOME`.
4. **Secrets.** Signed-in crawls name an auth profile created by `ariadne auth`. Under Pantheon,
   credentials come through Portunus (`ariadne-pantheon` `pan-portunus-secrets`); no value ever
   passes through MCP arguments or results.
5. **Audit.** `ARIADNE_HOME/mcp-audit.jsonl` (0600) records tool, argument hash, result code and job
   id.
6. **Host load.** Job tools enqueue; the queue's load pause and (later) host slots apply.

## Open questions for /plan

- Does the newest MCP protocol revision change resources or progress semantics we rely on? The
  `mcp-protocol` spike checks before building.
- Should `ariadne_crawl_start` accept an inline config for loopback-only targets (handy for agents
  testing a dev server they just started)? Proposed: yes, loopback only, with the full default
  safety block and no auth.
