// Checkpoint write cost vs state count. Replicates the states/edges/sigParts of a real flayr
// checkpoint to N states and times exactly what Crawler.checkpoint() does:
// JSON.stringify(cp) + writePrivateAtomic(<dir>/checkpoint.json). Also times graph.json's pretty
// stringify (writeGraphJson) once per N. Usage: node --import tsx bench-checkpoint.ts <checkpoint.json> <outDir> N...
import { readFileSync, rmSync, statSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadavg } from 'node:os';
import { writePrivateAtomic } from '../../src/paths.ts';

const [src, outDir, ...ns] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const base = JSON.parse(readFileSync(src, 'utf8'));
const g0 = base.graph;
const V0 = g0.states.length;
const sigKeys = Object.keys(base.sigParts ?? {});
function build(n: number) {
  const states: any[] = [], edges: any[] = [];
  const sig: Record<string, unknown> = {};
  for (let i = 0; i < n; i++) {
    const k = Math.floor(i / V0), s = g0.states[i % V0];
    const id = k === 0 ? s.id : `${s.id}-${k}`;
    states.push({ ...s, id, parent: s.parent && k ? `${s.parent}-${k}` : s.parent });
  }
  const eReps = Math.ceil(n / V0);
  for (let k = 0; k < eReps; k++) for (const e of g0.edges) {
    if (edges.length >= Math.round((g0.edges.length / V0) * n)) break;
    edges.push(k === 0 ? e : { ...e, from: `${e.from}-${k}`, to: e.to ? `${e.to}-${k}` : e.to });
  }
  for (let i = 0; i < Math.round((sigKeys.length / V0) * n); i++) {
    const key = sigKeys[i % sigKeys.length];
    sig[i < sigKeys.length ? key : `${key}-${Math.floor(i / sigKeys.length)}`] = base.sigParts[key];
  }
  return { ...base, graph: { ...g0, states, edges }, sigParts: sig, totals: { states: n, timeSec: 0 } };
}
const reps = (n: number) => (n <= 2000 ? 5 : n <= 10000 ? 3 : 2);
console.log(JSON.stringify({ src, V0, E0: g0.edges.length, node: process.version }));
for (const nStr of ns) {
  const n = Number(nStr);
  const cp = build(n);
  const times: number[] = [], strMs: number[] = [];
  let bytes = 0, err: string | null = null;
  for (let r = 0; r < reps(n); r++) {
    try {
      const t0 = performance.now();
      const s = JSON.stringify(cp);
      const t1 = performance.now();
      writePrivateAtomic(join(outDir, 'checkpoint.json'), s);
      const t2 = performance.now();
      times.push(t2 - t0); strMs.push(t1 - t0); bytes = statSync(join(outDir, 'checkpoint.json')).size;
    } catch (e) { err = String((e as Error).message); break; }
  }
  let prettyErr: string | null = null, prettyBytes = 0, prettyMs = 0;
  try { const t0 = performance.now(); const p = JSON.stringify(cp.graph, null, 2); prettyMs = performance.now() - t0; prettyBytes = p.length; } catch (e) { prettyErr = String((e as Error).message); }
  const med = (a: number[]) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : null; };
  console.log(JSON.stringify({ n, edges: cp.graph.edges.length, bytes, writeMsMedian: med(times), writeMsAll: times.map((t) => +t.toFixed(1)), stringifyMsMedian: med(strMs), err, graphJsonPrettyBytes: prettyBytes, graphJsonPrettyMs: +prettyMs.toFixed(1), prettyErr, rssMB: Math.round(process.memoryUsage().rss / 1e6), load1: loadavg()[0].toFixed(2) }));
}
rmSync(join(outDir, 'checkpoint.json'), { force: true });
