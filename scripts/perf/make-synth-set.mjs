// Builds a synthetic crawl set K times the size of a real one, for read-path timing only.
// Each member's graph.json is copied K times (new 16-hex state ids, routes prefixed /c<k>), every
// edge remapped inside its copy, and 1 in 8 traversable edges re-pointed at the same state in the
// next copy, so the copies form one connected app. Usage:
//   node make-synth-set.mjs <runsRoot> <srcSetId> <newSetId> <K> <newSuffixTs>
// --states N in place of <K> gives every member exactly N states: K = ceil(N / its states) copies, then the
// first N states in copy order are kept (whole copies, then the head of the last copy in the member's own
// state order); an edge with an endpoint outside them is dropped and a parent outside them becomes null.
//   node make-synth-set.mjs <runsRoot> <srcSetId> <newSetId> --states N <newSuffixTs>
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const args = process.argv.slice(2);
const N = args[3] === '--states' ? Number(args.splice(3, 2, null)[1]) : null;
if (N !== null && !(Number.isInteger(N) && N > 0)) { console.error('--states N: N must be a whole number above 0'); process.exit(2); }
const [root, srcSet, newSet, Kstr, ts] = args;
const Kall = Number(Kstr);
const set = JSON.parse(readFileSync(join(root, 'sets', srcSet, 'set.json'), 'utf8'));
const nid = (id, k) => (k === 0 ? id : createHash('sha256').update(`${id}:${k}`).digest('hex').slice(0, 16));
const out = { ...set, id: newSet, members: [] };
for (const m of set.members) {
  const g = JSON.parse(readFileSync(join(root, m.snapshotId, 'graph.json'), 'utf8'));
  const newId = m.snapshotId.replace(/\d{8}T\d{6}Z$/, ts);
  const K = N === null ? Kall : Math.ceil(N / g.states.length);
  const states = [], edges = [];
  for (let k = 0; k < K; k++) {
    for (const s of g.states) {
      const pre = k === 0 ? '' : `/c${k}`;
      states.push({ ...s, id: nid(s.id, k), parent: s.parent && nid(s.parent, k), route: pre + s.route, url: s.url.replace(/^(https?:\/\/[^/]+)/, `$1${pre}`), screenshot: null });
    }
    let i = 0;
    for (const e of g.edges) {
      const cross = e.to && (i++ % 8 === 7);
      edges.push({ ...e, from: nid(e.from, k), to: e.to && nid(e.to, cross ? (k + 1) % K : k) });
    }
  }
  if (N !== null) {
    states.length = N;
    const keep = new Set(states.map((s) => s.id));
    for (const s of states) if (s.parent && !keep.has(s.parent)) s.parent = null;
    let j = 0;
    for (const e of edges) if (keep.has(e.from) && (!e.to || keep.has(e.to))) edges[j++] = e;
    edges.length = j;
  }
  const snap = { ...g.snapshot, id: newId, crawlSet: newSet };
  mkdirSync(join(root, newId), { recursive: true, mode: 0o700 });
  writeFileSync(join(root, newId, 'graph.json'), JSON.stringify({ snapshot: snap, states, edges }, null, 2), { mode: 0o600 });
  out.members.push({ ...m, snapshotId: newId, runDir: join(root, newId) });
  console.log(newId, states.length, 'states', edges.length, 'edges');
}
mkdirSync(join(root, 'sets', newSet), { recursive: true, mode: 0o700 });
writeFileSync(join(root, 'sets', newSet, 'set.json'), JSON.stringify(out, null, 2), { mode: 0o600 });
