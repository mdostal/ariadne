// listRuns() (the home page's crawl-set listing, src/read/sets.ts) timed over a runs root: it reads
// and parses every run's graph.json and reads and hashes every scores.json on each call.
// Usage: node --import tsx bench-list.ts <runsRoot> [reps]
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { loadavg } from 'node:os';
import { createReadApi } from '../../src/read/index.ts';
const [root, repsStr = '3'] = process.argv.slice(2);
let bytes = 0, runs = 0;
for (const d of readdirSync(root)) { if (d === 'sets') continue; runs++; for (const f of ['graph.json', 'scores.json']) { try { bytes += statSync(join(root, d, f)).size; } catch {} } }
const api = createReadApi({ runsRoot: root, home: process.env.ARIADNE_HOME!, curvesRepo: null } as any);
const ts: number[] = [];
for (let i = 0; i < Number(repsStr); i++) { const t0 = performance.now(); api.listRuns(); ts.push(Math.round(performance.now() - t0)); }
console.log(JSON.stringify({ root, runs, graphPlusScoresMB: Math.round(bytes / 1e6), listRunsMs: ts, msPerMB: +(ts[ts.length - 1] / (bytes / 1e6)).toFixed(2), load1: loadavg()[0].toFixed(2) }));
