import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readGraphJson, writeGraphJson, writeGraphSqlite } from '../src/store.ts';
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
