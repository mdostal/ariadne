import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readGraphJson, writeGraphJson, writeGraphSqlite } from '../src/store.ts';
import { SCHEMA_VERSION, type Graph } from '../src/model.ts';
import { summarize, summaryMarkdown } from '../src/summary.ts';

export function sampleGraph(): Graph {
  const control = (key: string, risk: Graph['states'][0]['controls'][0]['risk'] = null) => ({
    key, role: 'button', name: key, tag: 'button',
    selector: { role: 'button', name: key, nth: 0, testId: null, css: 'button' },
    box: { x: 1, y: 2, width: 3, height: 4 }, visibility: 'visible' as const, disabled: false, inDialog: false,
    href: null, risk, riskReason: risk ? 'test' : null,
  });
  return {
    snapshot: {
      id: 'snap-1', schemaVersion: SCHEMA_VERSION, target: 't', startUrl: 'https://x.test/', appVersion: 'v1',
      role: 'signed-out', viewport: { name: 'desktop', width: 1280, height: 800 }, startedAt: '2026-11-16T00:00:00Z',
      finishedAt: '2026-11-16T00:01:00Z', status: 'complete', stopReason: null, ariadneVersion: '0.1.0',
      budget: { maxStates: 10 },
      stats: { actionsPerformed: 1, actionsFailed: 0, replays: 0, unreachableStates: 0, blockedRequests: 2, nearDuplicateMerges: 0, budgetSkips: 0, elapsedSec: 60 },
    },
    states: [
      { id: 'a', url: 'https://x.test/', route: '/', title: 'Home', headings: ['Hi'], dialogs: [], selectedTabs: [], depth: 0, entryUrl: 'https://x.test/', parent: null, via: null, textLength: 10, pageHeight: 900, controls: [control('Open'), control('Delete', 'destructive')], discoveredAt: 'x', explored: true, actionsCapped: 0 },
      { id: 'b', url: 'https://x.test/', route: '/', title: 'Home', headings: [], dialogs: ['Menu'], selectedTabs: [], depth: 1, entryUrl: null, parent: 'a', via: { type: 'click', controlKey: 'Open', value: null }, textLength: 10, pageHeight: 900, controls: [control('Open'), control('Close'), control('Pricing')], discoveredAt: 'x', explored: true, actionsCapped: 0 },
    ],
    edges: [
      { from: 'a', to: 'b', action: { type: 'click', controlKey: 'Open', value: null }, label: 'click Open', activated: true, risk: null, targetUrl: null, note: null },
      { from: 'a', to: null, action: { type: 'click', controlKey: 'Delete', value: null }, label: 'click Delete', activated: false, risk: 'destructive', targetUrl: null, note: 'test' },
    ],
  };
}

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
