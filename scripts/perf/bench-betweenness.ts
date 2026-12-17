// Brandes betweenness (the suggester's betweenness-entry pass) vs graph size, and the cadence's
// cumulative cost over a crawl. Part 1: the real flayr graphs (traversable simple view). Part 2:
// synthetic graphs of V states with the real graphs' out-degree distribution, half the out-edges
// kept inside a 150-state "copy" of the app and half to random states, so the graph is one strongly
// connected component like a nav-heavy app (every BFS reaches every state: the O(V*E) worst case).
// Usage: node --import tsx bench-betweenness.ts <graph.json>... -- V...
import { readFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { betweenness } from '../../src/measure/leaves/connectivity.ts';
import { buildTraversableGraph, simpleView, type SimpleGraph } from '../../src/measure/graph.ts';
import { betweennessInterval } from '../../src/measure/suggest.ts';

const argv = process.argv.slice(2);
const sep = argv.indexOf('--');
const files = argv.slice(0, sep), sizes = argv.slice(sep + 1).map(Number);
const degs: number[] = [];
const time = (g: SimpleGraph) => { const t0 = performance.now(); betweenness(g); return performance.now() - t0; };
const edgesOf = (g: SimpleGraph) => g.out.reduce((a, o) => a + o.length, 0);
for (const f of files) {
  const j = JSON.parse(readFileSync(f, 'utf8'));
  const graph = j.graph ?? j;
  const g = simpleView(buildTraversableGraph(graph));
  const E = edgesOf(g);
  g.out.forEach((o) => degs.push(o.length));
  const ts = [time(g), time(g), time(g), time(g), time(g)].sort((a, b) => a - b);
  console.log(JSON.stringify({ file: f.split('/').slice(-2, -1)[0], V: g.n, Esimple: E, msMedian: +ts[2].toFixed(2), nsPerVE: +((ts[2] * 1e6) / (g.n * E)).toFixed(1), load1: loadavg()[0].toFixed(2) }));
}
// deterministic PRNG
let seed = 42; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
function synth(V: number): SimpleGraph {
  const out: number[][] = [], inn: number[][] = Array.from({ length: V }, () => []);
  for (let v = 0; v < V; v++) {
    const d = degs[v % degs.length];
    const s = new Set<number>();
    const blk = Math.floor(v / 150) * 150;
    for (let i = 0; i < d; i++) {
      const w = i % 2 === 0 ? blk + Math.floor(rnd() * Math.min(150, V - blk)) : Math.floor(rnd() * V);
      if (w !== v) s.add(w);
    }
    if (v + 1 < V) s.add(v + 1); else s.add(0); // a ring: strongly connected
    out.push([...s]); for (const w of s) inn[w].push(v);
  }
  return { n: V, out, in: inn };
}
const fits: { V: number; E: number; ms: number }[] = [];
for (const V of sizes) {
  const g = synth(V); const E = edgesOf(g);
  const reps = V <= 2000 ? 3 : 1;
  const ts: number[] = []; for (let r = 0; r < reps; r++) ts.push(time(g));
  ts.sort((a, b) => a - b); const ms = ts[Math.floor(ts.length / 2)];
  fits.push({ V, E, ms });
  console.log(JSON.stringify({ synthV: V, Esimple: E, EperV: +(E / V).toFixed(2), msAll: ts.map((t) => +t.toFixed(0)), nsPerVE: +((ms * 1e6) / (V * E)).toFixed(1), load1: loadavg()[0].toFixed(2) }));
}
// Cadence: passes over a crawl growing one state at a time to Vmax, each pass costing c*V*E(V),
// E(V) = V * meanDegree. Reported with the ns/(V*E) of the largest synthetic run.
const meanDeg = degs.reduce((a, b) => a + b, 0) / degs.length + 1;
const last = fits[fits.length - 1];
const c = (last.ms * 1e6) / (last.V * last.E);
for (const Vmax of [1000, 5000, 10000, 20000]) {
  let since = 0, passes = 0, totalNs = 0, maxPassS = 0;
  for (let V = 1; V <= Vmax; V++) {
    since++;
    if (since >= betweennessInterval(25, V)) { since = 0; passes++; const ns = c * V * V * meanDeg; totalNs += ns; maxPassS = Math.max(maxPassS, ns / 1e9); }
  }
  console.log(JSON.stringify({ cadenceVmax: Vmax, passes, totalCpuS: +(totalNs / 1e9).toFixed(1), finalPassS: +(c * Vmax * Vmax * meanDeg / 1e9).toFixed(1), maxPassS: +maxPassS.toFixed(1), nsPerVE: +c.toFixed(1), meanDegSimple: +meanDeg.toFixed(2) }));
}
