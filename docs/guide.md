# Guide (PANT-1391, D15)

The guide answers "how do I…" from a snapshot. It finds the shortest route from the screen the
person is on to the goal. Each step carries the control's selector, label and placement, so a help
dock or chat can highlight it on the live page and a person can be walked through. Agents get the
same answer over MCP.

The guide never presses anything. It highlights a control and waits for the person to act. Risky
controls stay edges that were mapped but never pressed (D3). When one finishes a route, it is the
person's to press, and the step says so (`agentMayActivate: false`).

## Run it

```sh
# One answer in the terminal (exit 0 found, 3 not found)
npx tsx src/cli.ts guide route --config configs/flayr-signed-out.json runs/<desktop-id> runs/<phone-id> \
  --goal "how do I see pricing" --from https://flayr.social/ [--role signed-out] [--viewport phone] [--json]

# HTTP API for the help dock and chat (host/port/CORS from guide.server in the config)
npx tsx src/cli.ts guide serve --config configs/flayr-signed-out.json runs/<desktop-id> runs/<phone-id>

# MCP server over stdio, for agents
npx tsx src/cli.ts guide mcp --config configs/flayr-signed-out.json runs/<desktop-id>
```

The server loads every snapshot it is given. Each request picks one by `role` and `viewport`. The
defaults are the first role loaded and desktop, if loaded.

## Goals

A query is matched in this order:

1. **`guide.goals`** in the config: a name, optional `aliases`, and `goal` (a `StateMatch`, the
   same as `measure.flows`), `finalAction` (a regex over the click label or name of the control that
   finishes it, which is never pressed), or both. An exact name or alias scores 1. Otherwise the score is
   word overlap. Stop words ("how do I", "page", "see", …) are dropped, and plurals are lightly
   stemmed.
2. **`measure.flows`** that have a `goal` (`guide.useFlows`, on by default). A configured goal with
   the same name shadows the flow.
3. **Screens.** Overlap with headings, title, dialog names and selected tabs, then the route.
4. **Controls** whose role and name lead to no known screen, such as a mapped-but-unpressed
   "Get started". The route then ends on that control.

Candidates below `guide.minScore` (default 0.5) are dropped. Ranking is by score; on ties, goals
beat flows, flows beat screens and screens beat controls. The best candidate that can be reached
wins. The others come back as `alternatives` (up to `guide.maxAlternatives`) for "did you mean".

## Where the person is (`from`)

`from` takes a screen signature (state id) from an earlier answer, or a URL or path. A URL is
normalized like the crawler does it (`signature.ignoreQueryParams`). It maps to the base state of
that route: no dialog open, no non-default tab, the lowest depth. If it is unknown or missing, the
start page is used, and `from.how` says which (`id`, `route`, `start`, `unknown`).

## Routing

Breadth-first over edges that lead to a known state, for the fewest steps. Performed edges beat
edges inferred from an href when both are shortest. A goal with `finalAction` only counts states
that have the matching control (an edge, or a visible, enabled control the state lists), and adds it
as the last step (`final: true`).

## `GET /route?goal=…&from=…[&role=…&viewport=…&format=text]`

```jsonc
{
  "found": true,
  "reason": null,                      // why not, when found is false
  "goal": {
    "query": "how do I buy a plan",
    "matched": { "kind": "flow", "name": "buy a plan", "description": "…", "score": 1, "finalAction": "checkout" },
    "alternatives": [{ "kind": "screen", "name": "Pricing", "score": 0.6 }]
  },
  "snapshot": { "id": "flayr-signed-out-desktop-…", "target": "flayr", "role": "signed-out", "viewport": "desktop", "appVersion": "…", "finishedAt": "…" },
  "from": { "stateId": "3f2a…", "how": "route", "input": "https://flayr.social/about", "route": "/about", "title": "…" },
  "path": ["3f2a…", "9c1d…"],          // state ids, from first
  "steps": [{
    "n": 1,
    "action": "click",                 // click | select | type | navigate
    "instruction": "Click “Pricing” link (top right)",
    "control": {
      "key": "link|Pricing|0", "role": "link", "name": "Pricing", "tag": "a",
      "selector": { "role": "link", "name": "Pricing", "nth": 0, "testId": null, "css": "nav > a:nth-of-type(2)" },
      "playwright": "getByRole('link', { name: 'Pricing', exact: true })",
      "href": "https://flayr.social/pricing",
      "box": { "x": 1100, "y": 10, "width": 60, "height": 20 },   // page px in the snapshot's viewport
      "visibility": "visible",         // visible | folded (below the fold) | hidden (opens from something else)
      "placement": "top right",        // thirds of the viewport, ", below the fold", ", in the “X” dialog"
      "inDialog": false
    },
    "value": null,                     // select: the option value; navigate: the URL; typed text is never returned
    "from": { "stateId": "3f2a…", "route": "/about", "title": "…", "entryUrl": "…" },
    "to":   { "stateId": "9c1d…", "route": "/pricing", "title": "…", "entryUrl": "…" },   // null on a finishing control
    "risk": null,                      // set on mapped-but-never-pressed controls
    "agentMayActivate": true,          // false: leave it to the person
    "final": false,
    "inferred": false                  // the edge came from an href, not a performed action
  }]
}
```

`format=text` returns the numbered plain-text version used in chat and by the CLI. Errors are
`{ "error": "…" }` with 400 (no goal) or 404 (no snapshot for that role/viewport). A query that
matches nothing is still a 200 with `found: false`.

## Other routes

| Route | What |
|---|---|
| `GET /goals` | Configured goals and key flows: name, kind, description, aliases. |
| `GET /snapshots` | Loaded snapshots: id, role, viewport, app version, counts. |
| `POST /drift` | Body `{ kind: "drift"\|"break", via, goal, snapshotId, stateId, controlKey, role, name, step, url }`. Unknown fields are dropped and strings are bounded. The URL keeps origin and path only. Appended to `guide.server.driftLog` (JSON lines). 202, or 400/413. |
| `GET /drift` | Per control: breaks, drifts, how it was found (`vias`) and the last time. Breaks come first; this is the re-crawl list. |
| `GET /client.js` | The client script (below). |
| `GET /driver.js`, `/driver.css` | Driver.js 1.14.0 (MIT) from `node_modules`, for pages that do not ship it. |
| `GET /health` | `{ ok, snapshots }`. |

CORS is allowed only for origins listed in `guide.server.corsOrigins`. The server binds to
`127.0.0.1:8790` by default. Put it behind the app's own proxy to expose it. It holds no secrets
and no user data, but the drift log is writable.

## Client script

Load it on the page (it bundles the crawler's in-page collector, so names are computed the same way):

```html
<link rel="stylesheet" href="https://guide.example/driver.css">       <!-- optional -->
<script src="https://guide.example/driver.js"></script>               <!-- optional -->
<script src="https://guide.example/client.js" data-ariadne-resume data-ariadne-server="https://guide.example"></script>
<script>
  // From the help dock: ask and walk.
  AriadneGuide.start('connect an ad account', { server: 'https://guide.example' });
  // From chat or an agent that already has a RouteAnswer:
  AriadneGuide.walk(answer, { server: 'https://guide.example' });
  AriadneGuide.stop();
</script>
```

For each step it:

1. **Finds the control live** with collect.js's resolve ladder: the exact `role|name|nth` key, then
   test id, then the CSS path (same role), then the same role and name at another index, then the
   href (same role), then a loose name (same role, case-folded, digits ignored, containing). It
   only counts rendered elements and skips the guide's own overlay. It polls until
   `resolveTimeoutMs` (default 4 s), because menus and dialogs animate in.
2. **Reports drift** when anything past the key or test id matched (`POST /drift`, kind `drift`
   with `via`), and still highlights the element.
3. **Re-routes** when nothing matched: it asks `/route` again from `location.href`. If that gives
   a different first step, the walk continues on the new route (at most `maxReroutes`, default 2).
   Otherwise it reports a **break**, shows "I can't find “X” on this page", and stops.
4. **Highlights** with Driver.js when it is loaded. Its `highlight()` takes `element` as a
   function, so it draws around the element we resolved. Otherwise it uses a small built-in ring
   and card that let clicks through. `highlighter` can be `'driver'`, `'builtin'` or your own
   `{ show(el, { title, text }), clear() }`.
5. **Advances** when the person clicks the element (or changes it, for selects and fields). It
   never clicks for them. Before a click that loads a new page, progress is saved in
   `sessionStorage`. `AriadneGuide.resume()` (or `data-ariadne-resume` on the script tag)
   continues the walk on the next page for up to 10 minutes.

Options: `server`, `role`, `viewport`, `highlighter`, `resolveTimeoutMs`, `pollMs`, `settleMs`,
`maxReroutes`, `reportDrift`, `persist`, `persistTtlMs`, `text` (all strings, for localisation),
and the hooks `onStep(step, { element, via })`, `onDrift(info)`, `onBreak(info)`, `onDone(answer)`
and `onStop(reason)`. Escape or the close button stops the walk. The built-in card's Stop
button is a 44x44 target with its own focus outline (set on the element, so a host page that removes
outlines cannot hide it), the card fits a 320px-wide screen, and the ring has no transition when the
person asks for reduced motion.

Drift reports carry the page origin and path, never the query string. The client sends no
cookies (`credentials: 'omit'`).

## MCP

`ariadne guide mcp` speaks MCP over stdio (newline-delimited JSON-RPC: `initialize`, `ping`,
`tools/list`, `tools/call`). Logs go to stderr. Tools:

| Tool | Input | Output |
|---|---|---|
| `ariadne_how_do_i` | `goal`, `from?`, `role?`, `viewport?` | Text steps plus the `RouteAnswer` as `structuredContent`. |
| `ariadne_goals` | none | Goals, flows and loaded snapshots. |
| `ariadne_report_drift` | the `POST /drift` fields | `recorded` |

The agent drives the browser with Playwright MCP (D0). Each step's `control.playwright` is a role
and name locator for it, and `selector` has the fallbacks. An agent must not activate a step with
`agentMayActivate: false`.

```json
{ "mcpServers": { "ariadne": { "command": "npx", "args": ["tsx", "src/cli.ts", "guide", "mcp", "--config", "configs/flayr-signed-out.json", "runs/<id>"] } } }
```

## Config (`guide`)

| Key | Default | |
|---|---|---|
| `goals` | `[]` | `{ name, description?, aliases?, goal?, finalAction? }` |
| `useFlows` | `true` | Also answer with `measure.flows` that have a `goal`. |
| `minScore` | `0.5` | Below this, a candidate is not a match. |
| `maxAlternatives` | `3` | "Did you mean" list length. |
| `stopWords` | see `src/config.ts` | Dropped before word matching. |
| `server.host`, `server.port` | `127.0.0.1`, `8790` | |
| `server.corsOrigins` | `[]` | Exact origins, or `"*"`. |
| `server.driftLog` | `runs/guide-drift.jsonl` | `""` turns drift logging off. |
| `server.maxBodyBytes` | `16384` | Largest `POST /drift` body. |

## flayr

The help dock and chat live in the flayr repo. To wire them up, serve the guide next to the app,
add the app's origin to `corsOrigins`, load `client.js` (and Driver.js, which flayr can bundle
itself), and call `AriadneGuide.start(question)` from the dock. Chat can call `GET /route` and
hand the answer to `AriadneGuide.walk`, or reply with `format=text`.

Answers are only as good as the snapshot. Signed-out flayr answers come from a signed-out crawl.
Signed-in answers need a signed-in crawl with our own test users on dev.flayr.social (PANT-1390).
