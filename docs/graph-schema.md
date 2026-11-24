# Graph schema (schemaVersion 1)

One crawl run is one **snapshot**: a single target, role and viewport, at one app version and
time. A run writes these files to `runs/<snapshot-id>/`:

| File | What it is |
|---|---|
| `graph.json` | The canonical snapshot (shape below). |
| `graph.sqlite` | The same data as SQLite, for queries. |
| `checkpoint.json` | `{ graph, queue, sigParts }`: everything needed to `--resume`. |
| `contrast.json` | Written by `ariadne contrast`: `ContrastReport` (`src/contrast.ts`), `states[stateId][theme]` = status, failure count and failing elements with box, colours, WCAG ratio and APCA Lc. See [measures.md](measures.md#contrast-pass). |
| `measures.json` | Written by `ariadne measure`: `MeasuresReport` (`src/measure.ts`), per-screen measures and score terms, per-flow measures, dead ends. |

The guide (`ariadne guide`, [guide.md](guide.md)) reads `graph.json` only. Its drift reports go to
one JSON-lines file for all snapshots (`guide.server.driftLog`, default `runs/guide-drift.jsonl`).
Each line is `{ at, kind, via, goal, snapshotId, stateId, controlKey, role, name, step, url }`.

The snapshot id is `<target>-<role>-<viewport>-<UTC yyyymmddThhmmssZ>`, e.g.
`flayr-signed-out-desktop-20261117T004608Z`. Types live in `src/model.ts`; keep that file and this
document in sync. Bump `SCHEMA_VERSION` on any breaking change. Readers reject other versions.

## JSON

```jsonc
{
  "snapshot": {
    "id": "flayr-signed-out-desktop-20261117T004608Z",
    "schemaVersion": 1,
    "target": "flayr",
    "startUrl": "https://flayr.social/",
    "appVersion": "vercel:dpl_99yM7Wv796UTnSXoMqimhbS9CGE4", // null if not detectable
    "role": "signed-out",
    "viewport": { "name": "desktop", "width": 1280, "height": 800 },
    "startedAt": "2026-11-17T00:46:08.000Z",
    "finishedAt": "…",              // null while running
    "status": "complete",           // running | complete | budget-exhausted | interrupted
    "stopReason": null,             // e.g. "time limit 1800s", "caps hit: 12 new states skipped, 40 actions capped", "session limit 500s (resume to continue)"
    "ariadneVersion": "0.1.0",
    "budget": { "maxStates": 150, "maxDepth": 5, "timeLimitSec": 1800, "perRouteCap": 6, "maxActionsPerState": 60, "maxSelectOptions": 2 },
    "stats": {
      "actionsPerformed": 0, "actionsFailed": 0, "replays": 0, "unreachableStates": 0,
      "blockedRequests": 0, "nearDuplicateMerges": 0, "budgetSkips": 0,
      "elapsedSec": 0               // crawl time, summed across resumes, excluding host-load pauses
    }
  },
  "states": [ /* State */ ],
  "edges":  [ /* Edge */ ]
}
```

**Status values:**

- `complete`: the queue emptied and no cap cut anything.
- `budget-exhausted`: a budget stopped the crawl (time or states), or caps skipped some states or
  actions.
- `interrupted`: stopped by `--session-limit`, SIGINT/SIGTERM or an error. It can be resumed.

### State

| Field | Meaning |
|---|---|
| `id` | Signature (16 hex chars). The same screen state gets the same id across runs. |
| `url` | URL when first seen. |
| `route` | Normalized route (see Signature), e.g. `/u/:id/posts?tab=media`. |
| `title`, `headings` | Document title and up to 10 h1/h2 texts. |
| `dialogs` | Accessible names of open modal dialogs. A modal is its own state. |
| `selectedTabs` | Names of selected `role=tab` elements. Each tab is its own state. |
| `depth` | BFS depth from the start state. |
| `entryUrl` | URL that reproduces the state on a fresh load, or `null` if it is reachable only by replay. |
| `parent`, `via` | The state and action (`ActionRef`) that first reached this state. Replay = reach(parent) + via. |
| `textLength`, `pageHeight` | Body text length and document height (px). Rough "weight" measures. |
| `wordCount` | Words of visible body text (tokens with a letter or digit). Absent before PANT-1388. |
| `sectionCount` | Visible landmarks and sectioning elements, or visible h2/h3 headings if more. Absent before PANT-1388. |
| `controls` | Every interactive control on the screen (Control, below). |
| `discoveredAt` | ISO time. |
| `explored` | All candidate actions were tried (or capped). |
| `actionsCapped` | Candidate actions skipped by `maxActionsPerState`. |
| `screenshot` | JPEG path relative to the run directory (`screenshots/<id>.jpg`), when the crawl ran with `screenshots: true`. Absent or `null` otherwise. Added in PANT-1389 for the chart. |

### Control

| Field | Meaning |
|---|---|
| `key` | `role|name|nth`: unique within the state. `nth` is the index among same role+name controls in DOM order. |
| `role` | ARIA role (explicit, or implicit from the tag). |
| `name` | Accessible name (approximation of the accname algorithm: aria-labelledby, aria-label, label, text, alt, title, placeholder). |
| `tag` | Lower-case tag name. |
| `selector` | `{ role, name, nth, testId, css }`, in order of preference: `getByRole(role, { name, exact: true }).nth(nth)` first, then `data-testid`, then the CSS path as a last resort. |
| `box` | `{ x, y, width, height }` in page coordinates (CSS px, scroll-independent). |
| `visibility` | `visible` (in the first viewport), `folded` (rendered, but below or right of the first viewport), or `hidden` (not rendered, zero size, or `display:none`, `visibility:hidden` or `aria-hidden`). |
| `disabled`, `inDialog` | Flags. |
| `required` | Form fields only: `required` attribute or `aria-required="true"`. Absent before PANT-1388. |
| `href` | Resolved link target, if any. |
| `risk` | `null`, or why it is mapped but never pressed: `destructive`, `outbound`, `form-submit`, `session`, `download`. |
| `riskReason` | Human-readable reason, e.g. `name matches destructive pattern /publish/`. |

### Edge

| Field | Meaning |
|---|---|
| `from` | Source state id. |
| `to` | Target state id, or `null` for blocked, outbound and budget edges. |
| `action` | `{ type: click|select|type|navigate, controlKey, value }`. `value` is the option for select, the text for type, the URL for navigate, and the link href for a link click. |
| `label` | e.g. `click button "Open menu"`, `select combobox "Region" = "eu"`. |
| `activated` | `true` if the crawler really performed the action. |
| `risk` | As for Control. Also `outbound` for activated actions that left the app. |
| `targetUrl` | Where a blocked, outbound or budget edge goes, if known. |
| `note` | See below. |

**Edge notes:**

| `note` | `activated` | Meaning |
|---|---|---|
| `null` | true | A normal transition. |
| a risk reason | false | A risky control (`risk` set). Mapped, never pressed. |
| `inferred-from-href` | false | A link to the entry URL of a known state. The target is certain, so it was not clicked again. |
| `new-tab` | true | The action opened a new tab (closed at once). |
| `left-app` | true | The action navigated off the allowed origins. The crawler went back. |
| `budget:max-states` / `budget:per-route` | true | It led to a new state that was not recorded because of a cap. |

Actions that do not change the state (no-ops, and toggles that reverted) produce no edge.

## Signature

`id = sha256(JSON.stringify({ route, dialogs, tabs, controls })).slice(0, 16)`, where:

- **route** is the URL normalized as follows:
  - path segments that look like ids (numbers, UUIDs, long hex, opaque mixed ids such as Convex
    or Clerk ids, `prefix_xxx` ids) become `:id`;
  - query params that match `signature.ignoreQueryParams` (utm_*, fbclid, gclid, _rsc,
    redirect_url, __clerk*) are dropped;
  - id-like query values become `:id`;
  - the query is sorted;
  - a `#/…` hash route is kept, and plain `#anchor` is dropped.
- **dialogs** and **tabs** are sorted, deduped, normalized names.
- **controls** is the sorted SET of `role:normalizedName` over non-hidden controls outside
  `signature.ignoreSelectors`. Normalized names are lower-case, have digit runs replaced by `#`,
  have whitespace collapsed, and are cut to 80 chars. Using a set means "10 Like buttons" and
  "12 Like buttons" are the same state, while an open menu (new controls) is a new state.

**Near-duplicates.** A new signature on the same route, with the same dialogs and tabs, whose
control set has Jaccard similarity ≥ `signature.similarityThreshold` (default 0.85) with a known
state is merged into that state (`stats.nearDuplicateMerges`), but only if **both** sides have
controls the other lacks (rotating content). A strict superset or subset is always a different
state.

## SQLite

The tables mirror the JSON. Every row carries `snapshot_id`, so several snapshots can be loaded
into one database for diffing. Each run writes a fresh file. JSON-valued columns end in `_json`.

```sql
snapshots(id PK, schema_version, target, start_url, app_version, role, viewport_name,
          viewport_width, viewport_height, started_at, finished_at, status, stop_reason,
          ariadne_version, budget_json, stats_json)
states(snapshot_id, id, url, route, title, headings_json, dialogs_json, selected_tabs_json, depth,
       entry_url, parent, via_json, text_length, page_height, control_count,
       visible_control_count, discovered_at, explored, actions_capped, word_count, section_count,
       PK(snapshot_id, id))
controls(snapshot_id, state_id, key, role, name, tag, selector_nth, test_id, css, x, y, width,
         height, visibility, disabled, in_dialog, href, risk, risk_reason, required,
         PK(snapshot_id, state_id, key))
edges(snapshot_id, seq, from_state, to_state, action_type, control_key, action_value, label,
      activated, risk, target_url, note,  PK(snapshot_id, seq))
-- indexes: states(snapshot_id, route), edges(snapshot_id, from_state), edges(snapshot_id, to_state),
--          controls(snapshot_id, risk)
```

`visible_control_count` counts non-hidden controls (visible plus folded). Booleans are 0 or 1.
The exact DDL is `SQL_SCHEMA` in `src/store.ts`.

Example: the heaviest screens.

```sql
SELECT route, title, control_count FROM states WHERE snapshot_id = ? ORDER BY control_count DESC LIMIT 20;
```

### Measures tables

`ariadne measure` adds (drops and recreates) three tables in the run's `graph.sqlite`. The DDL is
`MEASURES_SQL` in `src/measure-out.ts`; definitions are in [measures.md](measures.md).

```sql
screen_measures(snapshot_id, state_id, route, score, heavy, heavy_reasons_json, controls,
                controls_above_fold, controls_hidden, words, words_estimated, sections, fields,
                required_fields, optional_fields, depth, modals, links_out, contrast_json,
                contrast_failures, dead_end, terms_json,  PK(snapshot_id, state_id))
flow_measures(snapshot_id, name, found, reason, steps, clicks, typing_fields, screens, branches,
              dead_ends, long, long_reasons_json, path_json,  PK(snapshot_id, name))
contrast_failures(snapshot_id, state_id, theme, target, html, x, y, width, height, fg, bg, ratio,
                  required, apca)
```

Example: heavy screens and what makes them heavy.

```sql
SELECT route, score, heavy_reasons_json, terms_json FROM screen_measures
 WHERE heavy = 1 ORDER BY score DESC;
```
