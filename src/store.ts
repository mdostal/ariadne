// Persists a snapshot graph as JSON and as SQLite. Schema: docs/graph-schema.md.
import { closeSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { Graph } from './model.ts';
import { SCHEMA_VERSION } from './model.ts';
import { openPrivateExclusive, writePrivateAtomic } from './paths.ts';

/** Atomic write: a crash mid-write never leaves a half-written file behind. The file is private (0600). */
export function writeFileAtomic(path: string, data: string): void {
  writePrivateAtomic(path, data);
}

export function writeGraphJson(graph: Graph, path: string): void {
  writeFileAtomic(path, JSON.stringify(graph, null, 2));
}

export function readGraphJson(path: string): Graph {
  const g = JSON.parse(readFileSync(path, 'utf8')) as Graph;
  if (g.snapshot?.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(`Unsupported graph schemaVersion ${g.snapshot?.schemaVersion} (expected ${SCHEMA_VERSION})`);
  }
  return g;
}

export const SQL_SCHEMA = `
CREATE TABLE IF NOT EXISTS snapshots (
  id TEXT PRIMARY KEY,
  schema_version INTEGER NOT NULL,
  target TEXT NOT NULL,
  start_url TEXT NOT NULL,
  app_version TEXT,
  role TEXT NOT NULL,
  viewport_name TEXT NOT NULL,
  viewport_width INTEGER NOT NULL,
  viewport_height INTEGER NOT NULL,
  viewport_class TEXT NOT NULL,
  crawl_set TEXT,
  mode TEXT NOT NULL,
  theme TEXT NOT NULL,
  config_hash TEXT NOT NULL,
  measure_config_hash TEXT,
  exemplar TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL,
  stop_reason TEXT,
  ariadne_version TEXT NOT NULL,
  budget_json TEXT NOT NULL,
  stats_json TEXT NOT NULL,
  robots_json TEXT
);
CREATE TABLE IF NOT EXISTS states (
  snapshot_id TEXT NOT NULL REFERENCES snapshots(id),
  id TEXT NOT NULL,
  url TEXT NOT NULL,
  route TEXT NOT NULL,
  title TEXT,
  headings_json TEXT NOT NULL,
  dialogs_json TEXT NOT NULL,
  selected_tabs_json TEXT NOT NULL,
  depth INTEGER NOT NULL,
  entry_url TEXT,
  parent TEXT,
  via_json TEXT,
  text_length INTEGER NOT NULL,
  page_height INTEGER NOT NULL,
  control_count INTEGER NOT NULL,
  visible_control_count INTEGER NOT NULL,
  discovered_at TEXT NOT NULL,
  explored INTEGER NOT NULL,
  actions_capped INTEGER NOT NULL,
  depth_capped INTEGER NOT NULL,
  screenshot_json TEXT,
  landmarks_json TEXT,
  step_markers_json TEXT,
  styles_json TEXT,
  contrast_samples_json TEXT,
  audits_json TEXT,
  PRIMARY KEY (snapshot_id, id)
);
CREATE TABLE IF NOT EXISTS controls (
  snapshot_id TEXT NOT NULL,
  state_id TEXT NOT NULL,
  key TEXT NOT NULL,
  role TEXT NOT NULL,
  name TEXT NOT NULL,
  tag TEXT NOT NULL,
  selector_nth INTEGER NOT NULL,
  test_id TEXT,
  css TEXT NOT NULL,
  x INTEGER NOT NULL,
  y INTEGER NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  visibility TEXT NOT NULL,
  disabled INTEGER NOT NULL,
  in_dialog INTEGER NOT NULL,
  href TEXT,
  risk TEXT,
  risk_reason TEXT,
  required INTEGER,
  group_id TEXT,
  landmark INTEGER,
  nav_landmark INTEGER,
  PRIMARY KEY (snapshot_id, state_id, key)
);
CREATE TABLE IF NOT EXISTS edges (
  snapshot_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  from_state TEXT NOT NULL,
  to_state TEXT,
  action_type TEXT NOT NULL,
  control_key TEXT,
  action_value TEXT,
  label TEXT NOT NULL,
  activated INTEGER NOT NULL,
  risk TEXT,
  target_url TEXT,
  note TEXT,
  PRIMARY KEY (snapshot_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_states_route ON states(snapshot_id, route);
CREATE INDEX IF NOT EXISTS idx_edges_from ON edges(snapshot_id, from_state);
CREATE INDEX IF NOT EXISTS idx_edges_to ON edges(snapshot_id, to_state);
CREATE INDEX IF NOT EXISTS idx_controls_risk ON controls(snapshot_id, risk);
`;

/** A nullable nested value as a *_json column: JSON text, or NULL. */
function jsonOrNull(v: object | null): string | null {
  return v === null ? null : JSON.stringify(v);
}

/** A nullable boolean as an INTEGER column: 1, 0 or NULL. */
function boolOrNull(v: boolean | null): number | null {
  return v === null ? null : v ? 1 : 0;
}

/** Writes the graph to a fresh SQLite file (replacing any previous file at `path`). */
export function writeGraphSqlite(graph: Graph, path: string): void {
  const tmp = `${path}.tmp-${process.pid}`;
  rmSync(tmp, { force: true });
  // Create the file 0600 before SQLite opens it, so it is never readable by anyone else.
  closeSync(openPrivateExclusive(tmp));
  const db = new DatabaseSync(tmp);
  try {
    db.exec(SQL_SCHEMA);
    db.exec('BEGIN');
    const s = graph.snapshot;
    db.prepare(
      `INSERT INTO snapshots VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      s.id, s.schemaVersion, s.target, s.startUrl, s.appVersion, s.role, s.viewport.name,
      s.viewport.width, s.viewport.height,
      s.viewport.class, s.crawlSet, s.mode, s.theme, s.configHash, s.measureConfigHash, s.exemplar,
      s.startedAt, s.finishedAt, s.status, s.stopReason,
      s.ariadneVersion, JSON.stringify(s.budget), JSON.stringify(s.stats),
      jsonOrNull(s.robots),
    );
    const insState = db.prepare(`INSERT INTO states VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const insControl = db.prepare(`INSERT OR IGNORE INTO controls VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    for (const st of graph.states) {
      insState.run(
        s.id, st.id, st.url, st.route, st.title, JSON.stringify(st.headings), JSON.stringify(st.dialogs),
        JSON.stringify(st.selectedTabs), st.depth, st.entryUrl, st.parent, st.via ? JSON.stringify(st.via) : null, st.textLength,
        st.pageHeight, st.controls.length, st.controls.filter((c) => c.visibility !== 'hidden').length,
        st.discoveredAt, st.explored ? 1 : 0, st.actionsCapped,
        st.depthCapped ? 1 : 0,
        jsonOrNull(st.screenshot), jsonOrNull(st.landmarks), jsonOrNull(st.stepMarkers), jsonOrNull(st.styles),
        jsonOrNull(st.contrastSamples), jsonOrNull(st.audits),
      );
      for (const c of st.controls) {
        insControl.run(
          s.id, st.id, c.key, c.role, c.name, c.tag, c.selector.nth, c.selector.testId, c.selector.css,
          c.box.x, c.box.y, c.box.width, c.box.height, c.visibility, c.disabled ? 1 : 0, c.inDialog ? 1 : 0,
          c.href, c.risk, c.riskReason,
          boolOrNull(c.required), c.groupId, c.landmark, c.navLandmark,
        );
      }
    }
    const insEdge = db.prepare(`INSERT INTO edges VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
    graph.edges.forEach((e, i) => {
      insEdge.run(
        s.id, i, e.from, e.to, e.action.type, e.action.controlKey, e.action.value, e.label,
        e.activated ? 1 : 0, e.risk, e.targetUrl, e.note,
      );
    });
    db.exec('COMMIT');
  } finally {
    db.close();
  }
  renameSync(tmp, path);
}
