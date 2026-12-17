// ui-read-lib-bridge: the trace check (ui/scripts/check-trace.mjs) against synthetic standalone
// outputs and UI source trees with planted faults, the safe-URL rule behind CrawledLink, the trace
// sentinel, the turbopackIgnore marks in src/paths.ts, and D8's packaging half.
// The same check runs against the real production build in ui/e2e/read-bridge.spec.ts.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-read-lib-bridge.feature
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { READ_API_VERSION } from '../src/read/index.ts';
import { isHttpUrl } from '../ui/lib/safe-url.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const UI = join(REPO, 'ui');
const CHECK = join(UI, 'scripts', 'check-trace.mjs');

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-trace-${prefix}-`));
  made.push(d);
  return d;
}
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** A minimal standalone output: server.js plus one server chunk carrying the bundled read library's export table. */
function standalone(chunk = 'e.s(["NotFoundError",0,v,"READ_API_VERSION",0,1,"createReadApi",0,function(){}]);'): string {
  const d = join(tmp('standalone'), 'standalone');
  write(join(d, 'ui', 'server.js'), 'require("next");\n');
  write(join(d, 'ui', '.next', 'server', 'chunks', 'read.js'), `${chunk}\n`);
  write(join(d, 'ui', 'node_modules', 'next', 'package.json'), '{"name":"next"}\n');
  return d;
}

function check(standaloneDir: string, uiDir = UI): { status: number | null; out: string } {
  const r = spawnSync(process.execPath, [CHECK, '--standalone', standaloneDir, '--ui', uiDir], { encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

/** A copy of the UI sources that check-trace reads (app, lib, proxy.ts), with a sibling src/read. */
function uiCopy(): string {
  const root = tmp('ui');
  for (const f of ['app', 'lib', 'proxy.ts']) cpSync(join(UI, f), join(root, 'ui', f), { recursive: true });
  return join(root, 'ui');
}

// ---------- AC1: the trace check ----------

test('check-trace passes on a standalone output whose server chunk carries the read library', () => {
  const r = check(standalone());
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /read library found \(READ_API_VERSION in ui\/\.next\/server\/chunks\/read\.js\)/);
  assert.match(r.out, /check-trace: ok/);
});

test('check-trace also accepts a traced src/read file holding the sentinel (the unbundled shape)', () => {
  const d = standalone('module.exports = require("../../../src/read/index.js");');
  write(join(d, 'src', 'read', 'index.js'), 'export const READ_API_VERSION = 1;\n');
  const r = check(d);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /READ_API_VERSION in src\/read\/index\.js/);
});

test("a planted `import 'node:sqlite'` anywhere in the standalone output fails the check", () => {
  for (const where of [join('ui', '.next', 'server', 'chunks', 'read.js'), join('ui', 'node_modules', 'some-dep', 'index.js'), join('ui', 'server.js')]) {
    const d = standalone();
    write(join(d, where), `${readFileSyncSafe(join(d, where))}\nimport 'node:sqlite';\n`);
    const r = check(d);
    assert.equal(r.status, 1, where);
    assert.ok(r.out.includes(`check-trace: FAIL ${where} contains "node:sqlite"`), r.out);
  }
});

test('a symlink cannot hide a node:sqlite file from the scan', () => {
  const d = standalone();
  const outside = join(tmp('outside'), 'hidden.js');
  write(outside, "const { DatabaseSync } = require('node:sqlite');\n");
  symlinkSync(outside, join(d, 'ui', '.next', 'server', 'chunks', 'linked.js'));
  const r = check(d);
  assert.equal(r.status, 1);
  assert.match(r.out, /linked\.js contains "node:sqlite"/);
});

test('a standalone output without the read library fails the check', () => {
  for (const chunk of [
    'e.s(["NotFoundError",0,v]);', // no sentinel at all
    'if(1!==D.READ_API_VERSION)throw Error("x");', // only the facade's own (unquoted) access: the library is not behind it
  ]) {
    const r = check(standalone(chunk));
    assert.equal(r.status, 1, chunk);
    assert.match(r.out, /FAIL the read library is missing/);
  }
});

test('a whole-project trace (UI sources, e2e or the sqlite side of src/ in the output) fails the check', () => {
  for (const rel of ['ui/e2e/guards.spec.ts', 'ui/scripts/check-bind.mjs', 'ui/app/page.tsx', 'ui/proxy.ts', 'src/store.ts', 'src/crawler.ts']) {
    const d = standalone();
    write(join(d, rel), '// copied\n');
    const r = check(d);
    assert.equal(r.status, 1, rel);
    assert.match(r.out, /something made Next trace the whole project/, rel);
  }
});

test('a directory that is not a standalone output fails with a clear message', () => {
  const r = check(tmp('empty'));
  assert.equal(r.status, 1);
  assert.match(r.out, /is not a standalone output/);
});

// ---------- AC5: the server-only facade ----------

test('ui/lib/read.ts starts with `import "server-only"` and is the only module that imports the read library', () => {
  const facade = readFileSync(join(UI, 'lib', 'read.ts'), 'utf8');
  assert.match(facade.split('\n')[0] ?? '', /^import "server-only";$/);
  assert.equal(check(standalone()).status, 0, 'the real UI sources pass the static facade checks');
});

test('the static facade checks fail on each planted fault', () => {
  const plants: [string, string, RegExp][] = [
    ['app/planted/page.tsx', 'import { createReadApi } from "@ariadne/read";\nexport default function P() { return null; }\n', /ui\/app\/planted\/page\.tsx imports the read library directly/],
    ['lib/planted.ts', 'export { listSnapshots } from "../../src/read/index.ts";\n', /ui\/lib\/planted\.ts imports the read library directly/],
    ['app/planted/dyn.ts', 'export const m = () => import("@ariadne/read");\n', /ui\/app\/planted\/dyn\.ts imports the read library directly/],
    ['app/planted/client.tsx', '"use client";\nimport { listSnapshots } from "@/lib/read";\nexport const C = () => listSnapshots().length;\n', /ui\/app\/planted\/client\.tsx is a client module and imports ui\/lib\/read\.ts/],
    ['app/planted/client2.tsx', "// a comment first\n'use client';\nimport { readApi } from '../../lib/read';\nexport const C = () => readApi();\n", /ui\/app\/planted\/client2\.tsx is a client module and imports ui\/lib\/read\.ts/],
  ];
  for (const [rel, code, re] of plants) {
    const ui = uiCopy();
    assert.equal(check(standalone(), ui).status, 0, 'the copy starts clean');
    write(join(ui, rel), code);
    const r = check(standalone(), ui);
    assert.equal(r.status, 1, rel);
    assert.match(r.out, re, rel);
  }
  // The facade without its server-only import.
  const ui = uiCopy();
  const facade = join(ui, 'lib', 'read.ts');
  writeFileSync(facade, readFileSync(facade, 'utf8').replace('import "server-only";\n', ''));
  const r = check(standalone(), ui);
  assert.equal(r.status, 1);
  assert.match(r.out, /ui\/lib\/read\.ts does not start with `import "server-only"`/);
});

test('a client module may import types from src/ (erased) and server modules may use the facade', () => {
  const ui = uiCopy();
  write(join(ui, 'app', 'ok', 'client.tsx'), '"use client";\nimport type { JobStatus } from "../../../src/jobs.ts";\nexport const C = (j: JobStatus) => j.id;\n');
  write(join(ui, 'app', 'ok', 'page.tsx'), 'import { listSnapshots } from "@/lib/read";\nexport default function P() { return listSnapshots().length; }\n');
  const r = check(standalone(), ui);
  assert.equal(r.status, 0, r.out);
});

// ---------- the sentinel and the tracing marks ----------

test('READ_API_VERSION is 1 (the version ui/lib/read.ts expects)', () => {
  assert.equal(READ_API_VERSION, 1);
  assert.match(readFileSync(join(UI, 'lib', 'read.ts'), 'utf8'), /const EXPECTED_READ_API_VERSION = 1;/);
});

test("src/paths.ts marks both env-built roots turbopackIgnore, so Next does not trace the whole project", () => {
  const text = readFileSync(join(REPO, 'src', 'paths.ts'), 'utf8');
  assert.match(text, /resolve\(\/\*turbopackIgnore: true\*\/ process\.env\.ARIADNE_HOME/);
  assert.match(text, /resolve\(\/\*turbopackIgnore: true\*\/ process\.env\.ARIADNE_RUNS/);
});

test('the build runs the trace check after copying the static assets', () => {
  const pkg = JSON.parse(readFileSync(join(UI, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
  assert.equal(pkg.scripts.postbuild, 'node scripts/copy-standalone-assets.mjs && node scripts/check-trace.mjs');
  const cfg = readFileSync(join(UI, 'next.config.mjs'), 'utf8');
  for (const s of ['output: "standalone"', 'outputFileTracingRoot: repoRoot', 'turbopack: { root: repoRoot }', 'experimental: { externalDir: true }']) {
    assert.ok(cfg.includes(s), s);
  }
});

// ---------- SEC MOD-1: the safe-URL rule behind CrawledLink ----------

test('[SEC MOD-1] isHttpUrl accepts only absolute http: and https: URLs', () => {
  for (const ok of ['https://example.com/', 'http://127.0.0.1:3000/a?b=1#c', 'HTTPS://EXAMPLE.COM/x']) assert.equal(isHttpUrl(ok), true, ok);
  for (const bad of [
    'javascript:window.__xss=1', 'JavaScript:alert(1)', ' javascript:alert(1)', 'java\tscript:alert(1)', 'javascript\n:alert(1)',
    'data:text/html,<script>1</script>', 'vbscript:msgbox(1)', 'file:///etc/passwd', 'blob:https://example.com/x', 'ftp://example.com/',
    '//evil.example/', '/relative', 'relative', 'https://exa mple.com/', '', 'x'.repeat(9000), null, undefined, 42, {},
  ]) {
    assert.equal(isHttpUrl(bad), false, String(bad).slice(0, 40));
  }
});

// ---------- AC6: D8 ----------

test('docs/decisions.md D8 records the packaging path, the commands, the root rule and the fallback trigger', () => {
  const doc = readFileSync(join(REPO, 'docs', 'decisions.md'), 'utf8');
  const start = doc.indexOf('### D8, packaging half');
  assert.ok(start > 0, 'D8 has its packaging half');
  const d8 = doc.slice(start);
  for (const s of [
    'Path taken: Turbopack tracing config. No `packages/read` workspace.',
    'scripts/env.sh npm --prefix ui run build',
    'node ui/scripts/check-trace.mjs',
    'Roots come only from `src/paths.ts`.',
    'No root, path or file name ever comes from request input',
    'Fallback trigger',
    'turbopackIgnore',
  ]) {
    assert.ok(d8.includes(s), s);
  }
});

function readFileSyncSafe(p: string): string {
  try {
    return readFileSync(p, 'utf8');
  } catch {
    return '';
  }
}
