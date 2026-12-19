# Ariadne inside the Pantheon: design notes

Program view: `.pHive/roadmap/ariadne-god.md` (checklist rows 2, 9 to 16; decisions D-G2, D-G5).
Stories: `../epic.yaml`. pantheon-v2 is a private repository; this doc names its contract files and
routes, nothing more.

## Shape

Ariadne becomes a `service`-shaped god: `ariadne serve` on port 8760 (proposed), a compose service
`ariadne` under Pantheon, and the same CLI, stdio MCP and skills standalone. The service hosts the
queue worker, so Pantheon callers enqueue work over HTTP and poll job ids, the same shape the MCP job
tools use.

```
             +--------------------------- src/ops (one core) ---------------------------+
 CLI --------|  crawl/measure/contrast/chart start -> queue + jobs     read: runs, digest |
 stdio MCP --|  compare / gate / check / cases                         flows, check       |
 serve /v1 --|                                                                            |
 serve /mcp -+----------------------------------------------------------------------------+
                         |                                   (Pantheon mode only)
                         v
                   src/pantheon/  --> core-api: plugins, secrets/inject, run-events,
                                       feed webhook, memory, ideas
```

## How other gods call Ariadne

| Caller | How | Story |
|---|---|---|
| Auriga review squad (`src/router/lib/review-squad.mjs`, `ux` perspective) | runs `ariadne gate` for repos with `.ariadne/gate.json`; result goes into the review | `pan-auriga-gate` (Auriga change proposed) |
| Pantheon merge gate (`gate_steps` in `pantheon.gods.yaml` / client repos) | `{step: ui-quality, command: ariadne gate ...}` | `pan-auriga-gate` |
| Minerva | takes a `--plan-brief` as `startRun{idea, target_repo}`; Ariadne raises ideas through core-api only when policy allows | `pan-minerva-feed` |
| Mnemosyne | receives compact results through core-api; Ariadne recalls baselines | `pan-mnemosyne` |
| Portunus | supplies sign-in credentials by reference through core `/api/secrets/inject` | `pan-portunus-secrets` |
| Heimdall | picks a model lane only for the optional panel; crawls never use a model | `pan-heimdall-lanes` |
| Consus | its operator-token pattern is copied for Ariadne's write routes | `pan-auth` |
| Pantheon `/mcp` | read tools through `pantheon.connectors.yaml` | `pan-connector` |
| Pantheon app (Janus) | review UI mounted under `/ariadne` | `pan-ui-mount` |
| Argus | gets Ariadne KPIs through core's run-events forwarding | `pan-run-events` |

## Proposed registry entries (for pantheon-v2's owners)

`pantheon.gods.yaml`, under `gods:`:

```yaml
  - name: ariadne
    repo: mdostal/ariadne      # public; branches main, dev
    human_merge: false
    local: ariadne
    role: "UI god: maps every screen and flow of a web app, measures complexity, contrast and flow cost, guides users and agents through it, and gates UI regressions. Standalone CLI/MCP first."
    phase: building
    shape: service             # `ariadne serve` (:8760, open GET /healthz)
    working_branch: dev
    capabilities: [ui-map, ui-measure, ui-contrast, ui-flows, ui-gate, ui-guide, ui-case-study]
    health_endpoint: http://127.0.0.1:8760/healthz
    api_version: v1
    port: 8760
    transport: http
    multica_agent: null
    multica_project: null      # created by the reconciler at building
    gate_steps: []             # filled per repo once pan-auriga-gate ships
    proxy:
      base_url: http://ariadne:8760
      base_url_env: ARIADNE_URL
      operator_token: true
      routes:
        - {path: /runs, upstream: /v1/runs, methods: [GET]}
        - {path: /jobs, upstream: /v1/jobs, methods: [GET, POST]}
        - {path: /gate, upstream: /v1/gate, methods: [POST]}
```

`plugins.manifest.yaml`:

```yaml
  - name: ariadne
    kind: god
    slot: ui-quality           # needs the new slot; else omit slot
    shape: service
    repo: mdostal/ariadne
    branch: dev
    role: "UI god (map, measure, gate)"
    status: building
    start: node
    port: 8760
    entrypoint: "bin/ariadne.js serve"
    compose_services: [ariadne]
    source_kind: git
    ref: dev
```

`docs/PORTS.md`: `| Ariadne (UI god) | **8760** | bin/ariadne.js serve | node |`.

`config/pantheon-callers.yaml`: caller `ariadne`, kind `god`, token selector
`provider=pantheon,kind=caller-token,caller=ariadne`, routes `POST /api/gods/ariadne/run-events`,
`POST /api/feed/events/webhook`, the memory write route and the idea route, inject dir for
`ariadne`.

Later: `pantheon.web-plugins.json` (`/ariadne`), `pantheon.connectors.yaml` (type `mcp`), and a
`ui-quality` entry in `contracts/l2/slots/catalog.ts` with a service descriptor
`{id: ariadne, type: service, capabilities, health_endpoint, api_version: v1, port: 8760, transport: http}`.

## Security notes for the plan audit

- Bind loopback by default; the container passes `--host 0.0.0.0` on the compose network only.
- Writes start browser work against real apps, so they need the operator token under Pantheon and a
  local token standalone; reads stay open on loopback, as Mnemosyne's do.
- Crawl targets started through `/v1` or MCP follow the same registered-target rule as stdio MCP
  (`ariadne-mcp` `mcp-safety`); Pantheon cannot widen safety either.
- Events and memories carry figures and ids only: no screenshots, no URLs with query tokens, no
  credential names.
