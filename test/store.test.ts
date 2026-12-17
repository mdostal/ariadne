import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { encodeJsonWithin, isStringLengthError, JsonSizeError, MAX_JSON_CHARS, readGraphJson, SIZE_CEILING_FRACTION, writeGraphJson, writeGraphSqlite } from '../src/store.ts';
import { summarize, summaryMarkdown } from '../src/summary.ts';
import { sampleGraph } from './helpers.ts';

test('JSON round-trips and rejects other schema versions', () => {
  const d = mkdtempSync(join(tmpdir(), 'ariadne-store-'));
  const g = sampleGraph();
  writeGraphJson(g, join(d, 'g.json'));
  assert.deepEqual(readGraphJson(join(d, 'g.json')), g);
  writeGraphJson({ ...g, snapshot: { ...g.snapshot, schemaVersion: 999 } }, join(d, 'bad.json'));
  assert.throws(() => readGraphJson(join(d, 'bad.json')), /schemaVersion/);
});

// Performance audit (Epic 1), size limit: spec .pHive/epics/ui-complexity-scoring/specs/perf-string-ceiling.feature
test('size limit: MAX_JSON_CHARS is V8\'s string limit; encodeJsonWithin refuses JSON over a limit in characters or UTF-8 bytes with JsonSizeError, never a bare RangeError', () => {
  assert.equal(MAX_JSON_CHARS, 2 ** 29 - 24);
  assert.equal(SIZE_CEILING_FRACTION, 0.8);
  const ascii = encodeJsonWithin({ a: 1 }, 7, 'x');
  assert.deepEqual([ascii.bytes.toString('utf8'), ascii.size], ['{"a":1}', 7]);
  assert.throws(() => encodeJsonWithin({ a: 1 }, 6, 'x'), (e: unknown) => e instanceof JsonSizeError && e instanceof RangeError &&
    /Invalid string length: x would pass the string limit \(6 characters or UTF-8 bytes\)/.test((e as Error).message));
  // Non-ASCII: the JSON "地図状態遷移記録" is 10 characters and 26 UTF-8 bytes. Its size is the byte
  // count, and a limit it meets in characters but not in bytes refuses it.
  const cjk = encodeJsonWithin('地図状態遷移記録', 26, 'cjk');
  assert.deepEqual([JSON.stringify('地図状態遷移記録').length, cjk.bytes.length, cjk.size], [10, 26, 26]);
  assert.throws(() => encodeJsonWithin('地図状態遷移記録', 25, 'cjk'), JsonSizeError, 'within the limit in characters (10), over it in bytes (26)');
  // V8's own error at the real limit is recognised (and wrapped by encodeJsonWithin).
  let v8: unknown = null;
  try {
    'x'.repeat(MAX_JSON_CHARS + 1);
  } catch (e) {
    v8 = e;
  }
  assert.ok(isStringLengthError(v8), String(v8));
  assert.ok(!isStringLengthError(new RangeError('Maximum call stack size exceeded')));
});

test('size limit: graph.json is pretty-printed while that fits the limit, else compact JSON, which readGraphJson reads the same', () => {
  const d = mkdtempSync(join(tmpdir(), 'ariadne-store-'));
  const g = sampleGraph();
  const pretty = JSON.stringify(g, null, 2);
  const compact = JSON.stringify(g);
  const bytes = (t: string): number => Buffer.byteLength(t, 'utf8');
  assert.deepEqual(writeGraphJson(g, join(d, 'pretty.json')), { size: bytes(pretty), pretty: true });
  assert.equal(readFileSync(join(d, 'pretty.json'), 'utf8'), pretty);
  assert.deepEqual(writeGraphJson(g, join(d, 'compact.json'), bytes(pretty) - 1), { size: bytes(compact), pretty: false });
  assert.equal(readFileSync(join(d, 'compact.json'), 'utf8'), compact);
  assert.deepEqual(readGraphJson(join(d, 'compact.json')), g);
  // Neither fits: JsonSizeError, and the previous file is left as it was.
  writeFileSync(join(d, 'kept.json'), pretty);
  assert.throws(() => writeGraphJson(g, join(d, 'kept.json'), bytes(compact) - 1), JsonSizeError);
  assert.equal(readFileSync(join(d, 'kept.json'), 'utf8'), pretty);
  assert.throws(() => writeGraphJson(g, join(d, 'none.json'), 10), JsonSizeError);
  assert.equal(existsSync(join(d, 'none.json')), false);
  // A non-ASCII graph is measured in bytes: a limit of its compact character count refuses it; one of
  // its compact byte count takes it, compact.
  const n = sampleGraph();
  n.states[0].title = '画面'.repeat(500);
  const nc = JSON.stringify(n);
  assert.ok(bytes(nc) > nc.length + 1000);
  assert.throws(() => writeGraphJson(n, join(d, 'cjk.json'), nc.length), JsonSizeError, 'within the limit in characters, over it in bytes');
  assert.deepEqual(writeGraphJson(n, join(d, 'cjk.json'), bytes(nc)), { size: bytes(nc), pretty: false });
  assert.equal(readGraphJson(join(d, 'cjk.json')).states[0].title, '画面'.repeat(500));
});

test('size limit: readGraphJson reads a graph.json of more UTF-8 bytes than V8\'s string limit (fewer characters), which readFileSync(path, "utf8") refuses', () => {
  const d = mkdtempSync(join(tmpdir(), 'ariadne-store-big-'));
  const file = join(d, 'graph.json');
  try {
    const g = sampleGraph();
    // 'é' is 1 character and 2 UTF-8 bytes: about 268 M characters, just over MAX_JSON_CHARS in bytes.
    g.states[0].title = 'é'.repeat(Math.ceil(MAX_JSON_CHARS / 2) + 1024);
    const text = JSON.stringify(g);
    const buf = Buffer.from(text, 'utf8');
    assert.ok(text.length < MAX_JSON_CHARS && buf.length > MAX_JSON_CHARS, `${text.length} chars, ${buf.length} bytes`);
    // The writer refuses it (bytes over the limit), so a crawl never writes one ...
    assert.throws(() => encodeJsonWithin(g, MAX_JSON_CHARS, 'graph.json'), JsonSizeError);
    // ... but a reader handed one (written by hand, or by another tool) still reads it.
    writeFileSync(file, buf);
    assert.throws(() => readFileSync(file, 'utf8'), (e: unknown) => (e as { code?: string }).code === 'ERR_STRING_TOO_LONG');
    const back = readGraphJson(file);
    assert.equal(back.states[0].title.length, g.states[0].title.length);
    assert.equal(back.snapshot.id, g.snapshot.id);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('SQLite holds snapshot, states, controls and edges', () => {
  const d = mkdtempSync(join(tmpdir(), 'ariadne-store-'));
  const p = join(d, 'g.sqlite');
  writeGraphSqlite(sampleGraph(), p);
  writeGraphSqlite(sampleGraph(), p); // overwrite is fine
  const db = new DatabaseSync(p);
  assert.deepEqual({ ...db.prepare('SELECT role, viewport_width, app_version FROM snapshots').get() }, { role: 'signed-out', viewport_width: 1280, app_version: 'v1' });
  assert.equal((db.prepare('SELECT count(*) n FROM states').get() as { n: number }).n, 2);
  assert.equal((db.prepare('SELECT count(*) n FROM controls').get() as { n: number }).n, 5);
  assert.equal((db.prepare("SELECT count(*) n FROM controls WHERE risk='destructive'").get() as { n: number }).n, 1);
  const blocked = db.prepare('SELECT to_state, activated FROM edges WHERE risk IS NOT NULL').get() as { to_state: null; activated: number };
  assert.deepEqual({ ...blocked }, { to_state: null, activated: 0 });
  db.close();
});

// PANT-1388 (merged from main): the optional wordCount and sectionCount of a state.
test('wordCount and sectionCount round-trip through graph.json and the word_count / section_count columns; absent is NULL', () => {
  const d = mkdtempSync(join(tmpdir(), 'ariadne-store-'));
  const g = sampleGraph();
  g.states[0].wordCount = 42;
  g.states[0].sectionCount = 3;
  writeGraphJson(g, join(d, 'g.json'));
  const back = readGraphJson(join(d, 'g.json'));
  assert.deepEqual(back, g);
  assert.ok(!('wordCount' in back.states[1]) && !('sectionCount' in back.states[1]), 'an older state keeps neither key');
  writeGraphSqlite(g, join(d, 'g.sqlite'));
  const db = new DatabaseSync(join(d, 'g.sqlite'));
  const rows = db.prepare('SELECT id, word_count, section_count FROM states ORDER BY id').all() as { id: string; word_count: number | null; section_count: number | null }[];
  db.close();
  assert.deepEqual(rows.map((r) => ({ ...r })), [{ id: 'a', word_count: 42, section_count: 3 }, { id: 'b', word_count: null, section_count: null }]);
});

test('summary counts and ranks the heaviest screens', () => {
  const s = summarize(sampleGraph());
  assert.equal(s.states, 2);
  assert.equal(s.blockedEdges, 1);
  assert.equal(s.heaviest[0].id, 'b');
  assert.equal(s.dialogsStates, 1);
  const md = summaryMarkdown(sampleGraph());
  assert.match(md, /Top 2 heaviest screens/);
  assert.match(md, /\[dialog: Menu\]/);
});
