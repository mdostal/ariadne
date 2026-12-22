# Ariadne as a Pantheon god: roadmap and design

Status: backlog (planned 2026-12-19). Each epic below still runs `/plan` before execution; this file
is the program view that ties them together.

> "Ariadne actually is one of the pantheon gods." "We want to do a deep backlog update to make sure
> that we've added in things so that it's got solid MCP skill sets, additions, and it can be called
> from and used with the rest of the Pantheon, but it is a tool framework and it also fits within one
> of our gods." "All of our gods, the goal is that they all can be and should be completely
> standalone, siloed, and capable, but we need them to work also within the pantheon."
> (operator, 2026-12-19)

## 1. Where Ariadne is today

| Area | What exists | Where |
|---|---|---|
| CLI | `crawl`, `summarize`, `measure` (+ `--background`), `features`, `breakpoints`, `jobs`, `queue`, `priorities`, `flows`, `digest`, `diff`, `parity`, `forecast`, `contrast`, `chart`, `guide route/serve/mcp`, `check`, `auth`, `pin`, `ui` | `src/cli.ts:1-19`, `src/cli/*.ts` |
| Async work | Jobs registry (atomic JobStatus files, heartbeat, cancel sentinel, crash detection) and a single-worker run queue | `src/jobs.ts`, `src/crawl/queue.ts`, story `crawl-run-queue` |
| Load awareness | Pause while the 1-minute load average is above `maxLoadAvg` (default 30); one crawl per machine via `ARIADNE_HOME/crawl.lock` | `src/config.ts:523`, `src/crawl/host-pause.ts`, `src/lock.ts` |
| MCP | One hand-rolled stdio server for the guide only: `ariadne_how_do_i`, `ariadne_goals`, `ariadne_report_drift` (newline JSON-RPC, protocol 2025-06-18) | `src/guide-mcp.ts`, `src/cli/guide.ts` |
| Review UI | Loopback Next.js app; Host check; writes only by spawning the CLI; per-launch token still open | `ui/`, `ui/proxy.ts:7`, epic `ariadne-distribution` story `ui-per-launch-token` |
| Result goals | In-place flows (`measure.flows[].goal.result`), `fakeMediaDevices` | `src/result-goal.ts`, `CHANGELOG.md` "Unreleased" |
| Site | Landing, docs (`docs/**/*.md`), self-redesign story, 22 case studies, motion kit, ripple theme switch | `site/build.mjs`, `site/cases/cases.json`, `site/src/pages/` |
| Safety | GET/HEAD/OPTIONS only, risky controls never pressed, robots.txt (RFC 9309), WebSocket/beacon/prefetch net, masks, 0700/0600 files | `README.md` "Safe by default", `docs/reference.md` "Safety and politeness" |
| Host rule | `scripts/env.sh` and `src/host-root.mjs`: every write under a host root, `/pantheon` when it exists, else `<repo>/.scratch/host` | `scripts/env.sh`, `src/host-root.mjs:19-25` |
| Distribution | `bin/ariadne.js` tsx launcher; `package.json` is `"private": true`; install = git clone + `npm ci` | `package.json`, `bin/ariadne.js`, `README.md` "Quick start" |
| Pantheon wiring | Only the Vulcan-managed rules file. No plugin manifest, no `.pantheon/smoke.yaml`, no `.claude-plugin/`, no skills directory, no events, no registry entry | `.claude/rules/pantheon-ways-of-working.md` |
| Backlog | `ariadne-distribution` (MCP, agent init, install.sh, Tauri, docs site, UI token), `ariadne-calibration` (a11y, design consistency, curves, ratings, signed-in flayr) | `.pHive/epics/` |

Outside the repo, Ariadne is driven by the dostal-tools kit `skills/ariadne-ui-overhaul`
(`kit/pass.sh`, `panel/judge.sh`, `case_to_ariadne.py`, `check_case.mjs`, `make_pack.py`,
`route_compare.py`), which ran the 23-repo UI overhaul of 2026-12-17/19. Its draft cases land in a
shared cases folder and are imported into `site/cases/`.

## 2. How the other gods do "standalone and in the Pantheon"

Read on 2026-12-19 from mnemosyne, portunus, heimdall, minerva, consus, auriga (all `dev`), the
private repos fama and pantheon-v2, and plugin-hive (`main`).

- **Mnemosyne:** stdio MCP `bin/mnemosyne-mcp.mjs` (18 tools) is a thin client of its HTTP service;
  `skills/mnemosyne-standalone/SKILL.md` health-checks `/healthz` (2 s), starts the service only if it
  is down ("never a second instance"), and maps each action 1:1 onto an HTTP route;
  `bin/mnemosyne-agent.mjs` (`agent init|status --harness claude|codex`) registers MCP and copies
  skills idempotently; `.pantheon/smoke.yaml`; Pantheon behaviour only when `PANTHEON_API_URL` is set.
- **Portunus:** FastMCP stdio (`src/portunus/mcp_server.py`, `portunus mcp`), never returns a secret
  value; skills shipped as package data and copied by `portunus agent init`; `manifest.json` (Pantheon
  plugin manifest); `server.json` + `glama.json` + `publish-mcp.yml` for the MCP Registry; write token
  file for its HTTP UI (`PORTUNUS_WRITE_TOKEN_FILE`); `curl …/install.sh | bash`.
- **Heimdall:** stdio MCP (`src/api/mcp-server.ts`), `agent_skills/heimdall-*`, operator token on
  writes through core's god proxy; routes LLM lanes (`POST /route`), not HTTP traffic.
- **Minerva:** runner god with MCP (`startRun{idea,target_repo}`, `getRunStatus`, …) and
  `minerva agent init`; Pantheon adapter turns on only when core-api is set and
  `GET /api/plugins/minerva` says enabled (`src/pantheon-adapter.ts`), `MINERVA_PANTHEON_ADAPTER=on|off`.
- **Consus:** operator-token guard on an explicit route list, `OPEN_WRITE_ROUTES` exemptions and a
  test that fails on any write route in neither list (`server/auth/operator-routes.ts`); standalone
  keeps them open; outbound caller token fetched through core `/api/secrets/inject`, memory only.
- **Auriga:** read-only MCP; review squad (`src/router/lib/review-squad.mjs`, `review-gate.mjs`)
  with a `ux` perspective that today runs `/hive:design-review` or visual-qa. That is the natural
  socket for an Ariadne UI-quality gate.
- **Fama (private):** the closest template. `.claude-plugin/plugin.json` with `skills` and
  `mcpServers: {fama: {command: "fama", args: ["mcp"]}}`, `<god> serve|mcp|status|agent init`, a
  hand-rolled stdio MCP that is only a client of its loopback `/v1` API (enforced by an
  architecture test), SQLite standalone, compose service under Pantheon.
- **pantheon-v2 contract (private):** `docs/PANTHEON-CONTRACTS.md` is the author's guide. A god is
  listed in `pantheon.gods.yaml` (role, phase, shape, port, health_endpoint, gate_steps, optional
  `proxy:` routes) and `plugins.manifest.yaml` (kind god, slot, start, entrypoint, compose_services,
  source_kind, ref), has a fixed port in `docs/PORTS.md`, a caller entry in
  `config/pantheon-callers.yaml` if it writes to core-api, and optionally a UI mount in
  `pantheon.web-plugins.json` and an MCP connector in `pantheon.connectors.yaml`. Writes to other
  gods go through core-api only (never Multica, Consus or Mnemosyne directly). Run telemetry goes to
  `POST /api/gods/<god>/run-events` (`{schema_version, run_id, status, duration_ms, questions,
  escalations, kpis}`), typed feed events to `POST /api/feed/events/webhook?origin=<god>`. The
  operator token travels as `x-pantheon-operator-token` (or Bearer) and is fetched through
  `/api/secrets/inject` into a per-god secrets dir, read once and kept in memory.
- **plugin-hive:** Multica agents and skills come from `.pHive/multica/agents.yaml` and
  `.pHive/multica/skills-export.yaml`, reconciled by `hive/lib/multica-bootstrap/`. Ariadne appears
  in neither.

Ariadne appears in none of the Pantheon registries today. It is mentioned only incidentally in
pantheon-v2 docs (the GigRadar audit ticket and an autopilot lane list).

### The god-pattern checklist

Every god is expected to satisfy these. The right-hand column is Ariadne's gap and the story that
closes it.

| # | Checklist item | Ariadne today | Closed by |
|---|---|---|---|
| 1 | Own repo and SDLC: `dev` working branch, release PRs to `main`, never vendored into the host | Yes (`dev`, `main`) | none |
| 2 | Runs fully standalone; Pantheon mode switches on only when a core-api URL is set and the plugin is enabled, with an env override | Standalone yes, no switch | `pan-mode-switch` |
| 3 | One core, thin surfaces (CLI, stdio MCP, HTTP, skills) calling the same functions; an architecture test keeps it so | CLI only; guide MCP has its own path | `mcp-ops-core` |
| 4 | Portable defaults: state under `~/.<god>` or an env var, loopback binds, no host paths | `/pantheon` auto-detected; repo-relative fallback | `sa-portable-roots` |
| 5 | Stdio MCP server with read-only annotations, safe write tools, long work as job ids | Guide-only MCP | `ariadne-mcp` epic |
| 6 | Skills (`SKILL.md`, name + description) incl. a `<god>-standalone` skill | None | `skill-standalone` |
| 7 | `<god> agent init|status --harness claude|codex` (idempotent) and `.claude-plugin/plugin.json` | None | `skill-packaging` |
| 8 | One-line installer and/or package registry install; docs a stranger can follow | git clone only, `private: true` | `sa-npm-package`, `sa-install-sh`, `sa-docs-strangers` |
| 9 | A fixed port in `docs/PORTS.md`, fast `/healthz` plus deep `/health` | No service | `pan-serve-http` |
| 10 | `.pantheon/smoke.yaml` for post-deploy checks | None | `pan-smoke-and-manifest` |
| 11 | Entries in `pantheon.gods.yaml` and `plugins.manifest.yaml` (and `pantheon.web-plugins.json` if it has a UI) | None | `pan-smoke-and-manifest`, `pan-ui-mount` (cross-repo PRs) |
| 12 | Writes guarded by the operator token under Pantheon (401 bad, 503 unresolvable); a local write token standalone; route-list test | n/a (no HTTP writes) | `pan-auth` |
| 13 | Writes to other gods only through core-api; a caller entry in `config/pantheon-callers.yaml` | n/a | `pan-run-events`, `pan-mnemosyne` |
| 14 | Run telemetry to `run-events`; typed feed events; optional subscriptions | None | `pan-run-events` |
| 15 | Secrets only through Portunus (core `/api/secrets/inject` under Pantheon) and never in args, logs or artifacts | Clerk test user via `ariadne auth`, 0600 files | `pan-portunus-secrets` |
| 16 | Multica project named after the god from phase `building`; optional runner entry and exported skills | Tickets exist (PANT-*), no project | `pan-multica` |
| 17 | Ways of working: Vulcan rules file, local test gate, Mnemosyne scope | Rules file yes | none |

## 3. Architecture decisions for this program

- **D-G1 One ops core, four surfaces.** A new `src/ops/` layer exposes one typed function per
  capability (start crawl, start measure, start contrast, digest, chart, compare, check, job status
  and cancel, runs, cases). The CLI, `ariadne mcp`, `ariadne serve` and the skills call it and add no
  logic. An architecture test (Fama's pattern) fails if `src/mcp/` or `src/serve/` imports the
  crawler directly. Grill point: the CLI already owns most argument handling; moving it is the
  biggest single story (`mcp-ops-core`).
- **D-G2 Stdio MCP first, in-process; HTTP later.** Unlike Mnemosyne and Fama, Ariadne has no
  long-running service today, and its async work already lives in file-based jobs and a queue. The
  stdio server therefore calls the ops core in-process and enqueues long work; it never holds the
  crawl lock itself. `ariadne serve` (HTTP, Pantheon wave) reuses the same core and can also serve
  MCP over streamable HTTP for Pantheon's connector registry.
- **D-G3 Keep the hand-rolled MCP transport.** `src/guide-mcp.ts` is hand-rolled to keep the
  dependency list short (Fama does the same). It is generalised into `src/mcp/protocol.ts` with
  resources and progress notifications. `mcp-protocol` re-checks this against
  `@modelcontextprotocol/sdk` before building; switching is allowed if conformance tests get simpler.
- **D-G4 Agents never widen safety.** No MCP tool, skill or HTTP route can turn off
  `blockMutatingRequests`, robots.txt, masks or the hard ceilings. Those stay in config files a
  person wrote, as today. MCP crawls are limited to an origin allowlist that defaults to loopback.
- **D-G5 Pantheon code is a leaf.** Everything that talks to core-api lives in `src/pantheon/` and is
  loaded only in Pantheon mode. The ops core never imports it (architecture test).
- **D-G6 Kit logic moves into Ariadne; judgment stays pluggable.** `pass.sh`, `route_compare.py`,
  `make_pack.py`, `case_to_ariadne.py` and `check_case.mjs` become Ariadne commands. The persona
  panel becomes an optional module with a pluggable judge command. The motion kit and logo generator
  stay in dostal-tools.
- **D-G7 Own browser store.** Ariadne installs Playwright browsers into its own store and never runs
  an install that can garbage-collect another tool's revisions.

## 4. Epics in roadmap order

Sizes: S is up to a day, M is 2 to 3 days, L is about a week of one agent lane. `launch: critical`
must land before the public launch (target: the week of 2027-01-04); `nice` helps the launch if time
allows; `after` follows it.

| Order | Epic | Why here | Launch-critical stories |
|---|---|---|---|
| 1 | [`ariadne-overhaul-friction`](../epics/ariadne-overhaul-friction/epic.yaml) | Cheap fixes that every stranger would hit in the first hour | `fr-where-and-env-names`, `fr-hash-routes`, `fr-non-html-links`, `fr-config-extend`, `fr-contrast-fresh`, `fr-mask-style`, `fr-hashed-config-fields`, `fr-ui-sandbox-node` |
| 2 | [`ariadne-standalone`](../epics/ariadne-standalone/epic.yaml) | A launch needs `npm i -g` and docs a stranger can follow, with no `/pantheon` assumptions | `sa-portable-roots`, `sa-browsers`, `sa-doctor`, `sa-npm-package`, `sa-install-sh`, `sa-load-default`, `sa-docs-strangers` |
| 3 | [`ariadne-mcp`](../epics/ariadne-mcp/epic.yaml) | "UI quality your agent can call" is the launch story; the guide MCP proves the transport | `mcp-ops-core`, `mcp-protocol`, `mcp-read-tools`, `mcp-job-tools`, `mcp-safety`, `mcp-conformance` |
| 4 | [`ariadne-skills`](../epics/ariadne-skills/epic.yaml) | Makes the MCP usable from Claude Code and Codex in one command | `skill-standalone`, `skill-packaging` |
| 5 | [`ariadne-god-identity`](../epics/ariadne-god-identity/epic.yaml) | Launch copy: a Pantheon god that is also a standalone framework | `god-naming`, `god-readme-copy`, `god-site-pantheon-page` |
| 6 | [`ariadne-case-pipeline`](../epics/ariadne-case-pipeline/epic.yaml) | Turns the overhaul kit into product features (pass, compare, pack, case build/check/publish, panel) | none (`case-pass-command` is `nice`) |
| 7 | [`ariadne-pantheon`](../epics/ariadne-pantheon/epic.yaml) | Service shape, auth, events, memory, secrets, Auriga gate, Minerva feed, registry entries | none |
| 8 | [`ariadne-distribution`](../epics/ariadne-distribution/epic.yaml) (updated) | Desktop app and release workflow once the CLI, MCP and service are stable | none |
| 9 | [`ariadne-calibration`](../epics/ariadne-calibration/epic.yaml) (unchanged) | Scoring calibration and signed-in crawls; its G3 credential gate now uses `pan-portunus-secrets` | none |

### Waves

- **Wave 0, launch (2026-12-20 to about 2027-01-04).** Every `launch: critical` story in epics 1
  to 5, in this order of lanes, which can run in parallel:
  1. friction fixes (epic 1), which are independent of each other;
  2. `sa-portable-roots`, then `sa-browsers`, `sa-doctor` and `sa-load-default`, then `sa-npm-package`,
     then `sa-install-sh`;
  3. `mcp-ops-core`, then `mcp-protocol`, then `mcp-read-tools` and `mcp-job-tools` together with
     `mcp-safety`, then `mcp-conformance`;
  4. `skill-standalone` and `skill-packaging` once `mcp-job-tools` exists;
  5. `god-naming` first (it fixes names the other lanes use), then the copy stories and
     `sa-docs-strangers` last, because they describe what shipped.
- **Wave 1, January.** The rest of epics 1 to 4, then epic 6 (pass → compare → pack → case
  build/check/publish → panel), the UI-overhaul and case-study skills, MCP resources and case tools.
- **Wave 2, Pantheon.** Epic 7: `ariadne serve`, mode switch, auth, smoke and registry entries,
  run events, then the consumers (Auriga gate, Minerva feed, Mnemosyne, Portunus, Heimdall, UI
  mount, connector).
- **Wave 3.** Desktop app (epic 8), then calibration (epic 9).

## 5. Decisions the operator owns

1. **npm name.** `ariadne` is taken on npm (a 0.1.1 package). Recommended: `@mdostal/ariadne` with
   the `ariadne` bin; fallback `ariadne-ui`. Needed by `sa-npm-package`.
2. **Publish at launch?** npm publish (with provenance) versus GitHub-only install for the launch.
   The backlog assumes npm.
3. **Default MCP crawl reach.** Recommended: loopback plus origins a person registered with
   `ariadne targets add` (D-G4). The alternative, any origin with robots respected, is friendlier
   but lets any agent point Ariadne at third-party sites.
4. **Port for `ariadne serve`.** Proposed 8760 (unused in `docs/PORTS.md`, `pantheon.gods.yaml` and
   the compose file on 2026-12-19; 8740 is the Janus shell).
5. **Panel versus Proteus.** The 30-persona panel becomes an optional Ariadne module (`case-panel-module`).
   Proteus (spec phase, a persona-swarm god) overlaps. Recommended: keep the panel small and
   pluggable in Ariadne, and let it delegate to Proteus once Proteus is live.
6. **A `ui-quality` L2 slot.** pantheon-v2's slot catalog has no slot for UI quality. Adding one is
   a pantheon-v2 decision (see section 6).

## 6. Proposed changes in other repos (not made here)

Owned by those repos; listed so their owners can pick them up. Concrete entries are in the
`ariadne-pantheon` design doc.

- **pantheon-v2:** an `ariadne` entry in `pantheon.gods.yaml` (phase `building`, shape `service`,
  port 8760, `health_endpoint` `/healthz`, a `proxy:` block for `/v1/*` reads and job starts with
  `operator_token: true`, `gate_steps` left empty until `pan-auriga-gate`); an entry in
  `plugins.manifest.yaml` (kind god, slot `ui-quality` or none, start `node`, compose service
  `ariadne`); port 8760 in `docs/PORTS.md`; a caller in `config/pantheon-callers.yaml` (routes
  `run-events`, feed webhook, memory write); later `pantheon.web-plugins.json` (`/ariadne`) and
  `pantheon.connectors.yaml` (type `mcp`, read tools); optionally `ui-quality` in
  `contracts/l2/slots/catalog.ts`.
- **plugin-hive:** export `ariadne-standalone` and `ariadne-judge-flow` in
  `.pHive/multica/skills-export.yaml` once they exist.
- **auriga:** in `src/router/lib/review-squad.mjs`, let the `ux` perspective run `ariadne gate` when
  the target repo declares an Ariadne config (`pan-auriga-gate`).
- **dostal-tools:** replace `skills/ariadne-ui-overhaul/kit` scripts with calls to the Ariadne
  commands as they ship, then reduce the skill to a pointer (`skill-ui-overhaul`).
- **mdostal-tools-hub / Sanity tool doc:** list Ariadne under the Pantheon umbrella as a god that
  stands alone (`god-tools-hub-card`).

## 7. Sources

- This repo: `src/cli.ts`, `src/guide-mcp.ts`, `src/jobs.ts`, `src/crawl/queue.ts`, `src/paths.ts`,
  `src/host-root.mjs`, `scripts/env.sh`, `package.json`, `README.md`, `docs/reference.md`,
  `.pHive/epics/ariadne-distribution/epic.yaml`, `.pHive/epics/ariadne-calibration/epic.yaml`.
- Other gods (default branch `dev`): mnemosyne `bin/mnemosyne-mcp.mjs`, `bin/mnemosyne-agent.mjs`,
  `skills/mnemosyne-standalone/SKILL.md`, `.pantheon/smoke.yaml`; portunus
  `src/portunus/mcp_server.py`, `src/portunus/agent_setup.py`, `manifest.json`, `server.json`;
  heimdall `src/api/mcp-server.ts`; minerva `src/mcp-server.ts`, `src/pantheon-adapter.ts`; consus
  `server/auth/operator-routes.ts`, `server/auth/operator-token-guard.ts`,
  `server/adapters/pantheon/operator-token.ts`; auriga `src/router/lib/review-squad.mjs`,
  `src/router/lib/review-gate.mjs`, `docs/review-squad.md`.
- pantheon-v2 (private, `dev`): `docs/PANTHEON-CONTRACTS.md`, `pantheon.gods.yaml`,
  `plugins.manifest.yaml`, `docs/PORTS.md`, `config/pantheon-callers.yaml`, `core/api/events.ts`,
  `core/api/god-run-events.ts`, `core/api/middleware/operator-token.ts`, `docs/connectors.md`.
- plugin-hive (`main`): `hive/lib/multica-bootstrap/index.mjs`, `.pHive/multica/skills-export.yaml`.
- The 2026-12-17/19 overhaul: dostal-tools `skills/ariadne-ui-overhaul/` (`SKILL.md`, `kit/pass.sh`,
  `kit/README.md`, `panel/`), its program brief, follow-ups and motion-rollout notes, and the
  children's PR bodies. Friction items are cited per story in `ariadne-overhaul-friction`.
