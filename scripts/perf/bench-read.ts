// The read library's per-request work for the states table (loadScores + leafQuantiles), cold
// (first call in the process) and warm (cached parse/score; bytes still read and hashed), split
// into the raw read+sha256 of the files and the rest. Usage: node --import tsx bench-read.ts <runsRoot> <setId> <snapshotId>...
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { loadavg } from 'node:os';
import { createReadApi } from '../../src/read/index.ts';
const [root, setId, ...ids] = process.argv.slice(2);
const api = createReadApi({ runsRoot: root, home: process.env.ARIADNE_HOME!, curvesRepo: null } as any);
const t = (f: () => unknown) => { const t0 = performance.now(); f(); return +(performance.now() - t0).toFixed(1); };
for (const id of ids) {
  const g = (api as any).loadGraph ? null : null;
  const cls = JSON.parse(readFileSync(join(root, id, 'graph.json'), 'utf8')).snapshot.viewport.class;
  const cold = t(() => api.loadScores(id));
  const warm = [t(() => api.loadScores(id)), t(() => api.loadScores(id)), t(() => api.loadScores(id))];
  const qCold = t(() => api.leafQuantiles(setId, { viewportClass: cls, scope: 'page' }));
  const qWarm = [t(() => api.leafQuantiles(setId, { viewportClass: cls, scope: 'page' })), t(() => api.leafQuantiles(setId, { viewportClass: cls, scope: 'page' }))];
  const hashMs = t(() => { for (const f of ['scores.json', 'graph.json']) createHash('sha256').update(readFileSync(join(root, id, f))).digest('hex'); });
  console.log(JSON.stringify({ id, cls, loadScoresColdMs: cold, loadScoresWarmMs: warm, quantilesColdMs: qCold, quantilesWarmMs: qWarm, readPlusSha256ScoresAndGraphMs: hashMs, rssMB: Math.round(process.memoryUsage().rss / 1e6), load1: loadavg()[0].toFixed(2) }));
}
