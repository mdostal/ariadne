// Persists a snapshot graph as JSON and as SQLite. Schema: docs/graph-schema.md.
import { constants as bufferConstants } from 'node:buffer';
import { closeSync, renameSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { Graph } from './model.ts';
import { openPrivateExclusive, writePrivateAtomic } from './paths.ts';

/** Atomic write: a crash mid-write never leaves a half-written file behind. The file is private (0600). */
export function writeFileAtomic(path: string, data: string | Uint8Array): void {
  writePrivateAtomic(path, data);
}

/**
 * V8's maximum string length (2^29-24 on 64-bit Node). graph.json and checkpoint.json are each built
 * as one JSON string, so neither can have more characters; and Node's `readFileSync(path, 'utf8')`
 * refuses a file of more UTF-8 bytes (ERR_STRING_TOO_LONG). So both counts are held to it
 * (docs/graph-schema.md, "Size limit"). Readers of these files decode with
 * `readFileSync(path).toString('utf8')`, which has no byte limit.
 */
export const MAX_JSON_CHARS: number = bufferConstants.MAX_STRING_LENGTH;

/**
 * The share of the limit at which a crawl stops exploring (stopReason `size-ceiling`): the last
 * checkpoint.json reached it in characters or UTF-8 bytes, so the final checkpoint and graph.json
 * (written compact when the pretty form would not fit) still fit.
 */
export const SIZE_CEILING_FRACTION = 0.8;

/** A JSON file over the limit in characters or UTF-8 bytes: V8's `RangeError: Invalid string length`, or over an injected (test) limit. */
export class JsonSizeError extends RangeError {
  constructor(what: string, limit: number) {
    super(`Invalid string length: ${what} would pass the string limit (${limit} characters or UTF-8 bytes)`);
    this.name = 'JsonSizeError';
  }
}

/** True for V8's string-length RangeError (from JSON.stringify or a concatenation) and for JsonSizeError. */
export function isStringLengthError(e: unknown): boolean {
  return e instanceof JsonSizeError || (e instanceof RangeError && /Invalid string length/.test(e.message));
}

/** A JSON document encoded once: its UTF-8 bytes, and its size, max(characters, bytes). */
export interface EncodedJson {
  bytes: Buffer;
  size: number;
}

/**
 * `value` as JSON, encoded to UTF-8 once, or JsonSizeError when its characters or its bytes would pass
 * `limit` (V8 throws at MAX_JSON_CHARS characters itself; a smaller limit is a test hook). Never throws
 * a bare RangeError.
 */
export function encodeJsonWithin(value: unknown, limit: number, what: string, indent?: number): EncodedJson {
  let s: string;
  try {
    s = JSON.stringify(value, null, indent);
  } catch (e) {
    if (isStringLengthError(e)) throw new JsonSizeError(what, limit);
    throw e;
  }
  if (s.length > limit) throw new JsonSizeError(what, limit);
  // Measure before allocating, so a too-large pretty attempt never builds a buffer it throws away.
  if (Buffer.byteLength(s, 'utf8') > limit) throw new JsonSizeError(what, limit);
  const bytes = Buffer.from(s, 'utf8');
  return { bytes, size: Math.max(s.length, bytes.length) };
}

/**
 * Writes graph.json: pretty-printed (2 spaces) while that fits the limit, else compact JSON (about 0.6x
 * the size; readers parse either). Throws JsonSizeError when neither fits; the file is then unchanged.
 */
export function writeGraphJson(graph: Graph, path: string, limit: number = MAX_JSON_CHARS): { size: number; pretty: boolean } {
  let enc: EncodedJson;
  let pretty = true;
  try {
    enc = encodeJsonWithin(graph, limit, 'graph.json', 2);
  } catch (e) {
    if (!(e instanceof JsonSizeError)) throw e;
    enc = encodeJsonWithin(graph, limit, 'graph.json');
    pretty = false;
  }
  writeFileAtomic(path, enc.bytes);
  return { size: enc.size, pretty };
}

// The reader lives in src/read (JSON only, no node:sqlite) so the UI can import it; see D2.
export { readGraphJson } from './read/graph-json.ts';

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
  robots_json TEXT,
  app_version_changes_json TEXT,
  used_storage_state INTEGER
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
  word_count INTEGER,
  section_count INTEGER,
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
function jsonOrNull(v: object | null | undefined): string | null {
  // Review round 2 (N1): undefined (a key missing from a hand-edited or older snapshot) is stored as
  // NULL; SQLite cannot bind undefined, and one such value failed every graph.sqlite write.
  return v === null || v === undefined ? null : JSON.stringify(v);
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
      `INSERT INTO snapshots VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      s.id, s.schemaVersion, s.target, s.startUrl, s.appVersion, s.role, s.viewport.name,
      s.viewport.width, s.viewport.height,
      s.viewport.class, s.crawlSet, s.mode, s.theme, s.configHash, s.measureConfigHash, s.exemplar,
      s.startedAt, s.finishedAt, s.status, s.stopReason,
      s.ariadneVersion, JSON.stringify(s.budget), JSON.stringify(s.stats),
      jsonOrNull(s.robots),
      // t-044: absent (no change seen) is NULL.
      s.appVersionChanges && s.appVersionChanges.length > 0 ? JSON.stringify(s.appVersionChanges) : null,
      boolOrNull(s.usedStorageState ?? null),
    );
    const insState = db.prepare(`INSERT INTO states VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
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
        st.wordCount ?? null, st.sectionCount ?? null,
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
