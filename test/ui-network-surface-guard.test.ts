// The Ariadne UI's network surface stays inside what SimMan's --read-only and --allow-origin confine.
// The security review of simman-pr2-read-only (round 2) found that the only things still getting past
// those flags are WebSockets opened by workers, speculation rules inserted in a few DOM ways, and a
// service worker running before the policy. The UI uses none of them today apart from one pure-compute
// layout worker (allowed by exact text below); this guard keeps it so: it fails on workers, service workers, WebSockets, EventSource and speculation rules anywhere under ui/
// source (app, lib, proxy.ts). Tests and e2e helpers are not part of the served UI and are not scanned.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ROOTS = ['ui/app', 'ui/lib', 'ui/proxy.ts'];
const EXT = /\.(?:ts|tsx|js|jsx|mjs|cjs|css|html)$/;

export const NETWORK_SURFACE_RULES: Array<[string, RegExp]> = [
  ['worker', /\bnew\s+(?:Shared)?Worker\s*\(/],
  ['service worker', /\bserviceWorker\s*\.\s*register\s*\(/],
  ['WebSocket', /\bnew\s+WebSocket\s*\(/],
  ['EventSource', /\bnew\s+EventSource\s*\(/],
  ['speculation rules', /speculationrules|Speculation-Rules/i],
  // document.write can still re-enable speculation rules past SimMan's page script (review of simman-pr3).
  ['document.write', /\bdocument\s*\.\s*write(?:ln)?\s*\(/],
];

function walk(p: string, out: string[]): void {
  const st = statSync(p);
  if (st.isDirectory()) {
    for (const e of readdirSync(p)) if (e !== 'node_modules' && e !== '.next') walk(join(p, e), out);
  } else if (EXT.test(p)) out.push(p);
}

/**
 * The one allowed worker: the graph view's ELK layout worker, pure computation. It is allowed by exact
 * text only (the line that creates it), and its own file must be the ELK import alone, so a second worker,
 * or any network call added to this one, fails the guard. A dedicated worker's requests are covered by
 * SimMan's browser-level backstop; only a socket opened from a worker would escape, and this file has none.
 */
export const ALLOWED_WORKER = {
  creator: 'ui/lib/graph-layout.ts',
  line: 'workerFactory: () => new Worker(new URL("./elk-layout.worker.ts", import.meta.url), { name: "elk-layout" }),',
  file: 'ui/lib/elk-layout.worker.ts',
  code: ['import "elkjs/lib/elk-worker.min.js";'],
};

export function scanNetworkSurface(files: Array<{ path: string; text: string }>): string[] {
  const hits: string[] = [];
  for (const f of files) {
    let text = f.text;
    if (f.path === ALLOWED_WORKER.creator) {
      const lines = text.split('\n');
      const at = lines.findIndex((l) => l.trim() === ALLOWED_WORKER.line);
      if (at >= 0) lines[at] = '';
      text = lines.join('\n');
    }
    if (f.path === ALLOWED_WORKER.file) {
      // Its comment describes how the worker is created; only its code lines are scanned, and they must be
      // exactly the ELK import.
      const code = f.text.split('\n').map((l) => l.trim()).filter((l) => l !== '' && !l.startsWith('//'));
      if (JSON.stringify(code) !== JSON.stringify(ALLOWED_WORKER.code)) hits.push(`allowed worker changed: ${f.path}`);
      text = code.join('\n');
    }
    for (const [rule, re] of NETWORK_SURFACE_RULES) if (re.test(text)) hits.push(`${rule}: ${f.path}`);
  }
  return hits;
}

test('network surface: the UI source starts no worker, service worker, WebSocket, EventSource or speculation rules', () => {
  const files: string[] = [];
  for (const r of ROOTS) walk(join(REPO, r), files);
  assert.ok(files.length > 50, `walked ${files.length} files`);
  const hits = scanNetworkSurface(files.map((p) => ({ path: relative(REPO, p), text: readFileSync(p, 'utf8') })));
  assert.deepEqual(hits, []);
});

test('network surface: each planted use is reported with its rule and file', () => {
  const planted = [
    ['a.tsx', 'const w = new Worker(url);'],
    ['b.ts', 'const s = new SharedWorker("x.js");'],
    ['c.tsx', 'navigator.serviceWorker.register("/sw.js")'],
    ['d.ts', 'const ws = new WebSocket("ws://127.0.0.1:1");'],
    ['e.ts', 'const es = new EventSource("/events");'],
    ['f.tsx', '<script type="speculationrules">{}</script>'],
    ['g.ts', 'headers.set("Speculation-Rules", "/rules.json")'],
    ['h.tsx', 'document.write("<p>x</p>")'],
  ].map(([path, text]) => ({ path, text }));
  const hits = scanNetworkSurface(planted);
  assert.equal(hits.length, planted.length, hits.join('\n'));
  for (const p of planted) assert.ok(hits.some((h) => h.endsWith(`: ${p.path}`)), p.path);
  assert.deepEqual(scanNetworkSurface([{ path: 'ok.ts', text: 'const workerCount = 3; // a WebSocketish name' }]), []);
  // The allowed worker: its exact creating line passes; a second worker in the same file does not; a
  // network call added to the worker file is reported.
  const creator = { path: ALLOWED_WORKER.creator, text: `  ${ALLOWED_WORKER.line}\n` };
  assert.deepEqual(scanNetworkSurface([creator]), []);
  assert.equal(scanNetworkSurface([{ ...creator, text: `${creator.text}const w2 = new Worker("x.js");\n` }]).length, 1);
  const workerFile = { path: ALLOWED_WORKER.file, text: `${ALLOWED_WORKER.code[0]}\nfetch("/x");\n` };
  assert.deepEqual(scanNetworkSurface([workerFile]), [`allowed worker changed: ${ALLOWED_WORKER.file}`]);
});
