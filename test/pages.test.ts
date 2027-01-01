// `ariadne pages`: it must find each planted fault in a real browser, and pass a page without any.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { runPages, pagesCommand } from '../src/cli/pages.ts';
import { parsePagesConfig } from '../src/pages/config.ts';
import { reportText, type PagesReport } from '../src/pages/report.ts';
import { bandsOf, worstRatio } from '../src/pages/measure.ts';

const html = (css: string, body: string, script = ''): string =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>t</title><style>:root{color-scheme:light dark}body{margin:8px;background:#fff;color:#111}@media(prefers-color-scheme:dark){body{background:#111;color:#eee}}${css}</style><body>${body}<script>${script}</script></body></html>`;

const allowOnlyItsOwnStyle = (page: string): string =>
  page.replace('sha256-POLICY', `sha256-${createHash('sha256').update(/<style>(.*?)<\/style>/s.exec(page)![1]!).digest('base64')}`);

const PAGES: Record<string, string> = {
  'index.html': html(
    '@keyframes in{from{transform:translateY(20px)}}h1{animation:in .3s}a{transition:color .25s}@media(prefers-reduced-motion:reduce){h1{animation:none}}',
    '<h1>Fine</h1><a href="#x" style="color:inherit">link</a>',
  ),
  'sub/dim.html': html('p{color:#111}@media(prefers-color-scheme:dark){p{color:#444}}', '<p>only bad in dark</p>'),
  'sub/loop.html': html('@keyframes spin{to{transform:rotate(1turn)}}i{display:block;width:9px;height:9px;animation:spin 1s linear infinite}', '<i></i><p>text</p>'),
  'sub/script.html': html('i{position:absolute}', '<i>o</i>', 'let n=0;const f=()=>{document.querySelector("i").style.left=(n++%50)+"px";requestAnimationFrame(f)};f()'),
  // A canvas drawn once by a library that keeps asking for frames, and one drawn on every frame.
  'sub/still.html': html('', '<canvas></canvas><p>text</p>', 'document.querySelector("canvas").getContext("2d").fillRect(0,0,9,9);const f=()=>requestAnimationFrame(f);f()'),
  'sub/drawn.html': html('', '<canvas></canvas><p>text</p>', 'const c=document.querySelector("canvas").getContext("2d");let n=0;const f=()=>{c.clearRect(0,0,99,99);c.fillRect(n++%50,0,9,9);requestAnimationFrame(f)};f()'),
  'sub/slide.html': html('html{scroll-behavior:smooth}@keyframes in{from{transform:translateX(9px)}}p{animation:in .4s}', '<p>slides for everyone</p>'),
  'sub/wide.html': html('div{width:700px;height:9px}', '<div></div><p>wide on a phone</p>'),
  'sub/shift.html': html('', '<b></b><p>pushed down</p>', 'setTimeout(()=>{document.querySelector("b").style.cssText="display:block;height:600px"},300)'),
  'sub/picture.html': html('p{color:#888;background:linear-gradient(#999,#777)}', '<p>text on a gradient</p>'),
  // A strict content policy: the tool has to measure this page too.
  'sub/policy.html': allowOnlyItsOwnStyle(html('p{color:#111;background:linear-gradient(#fff,#eee)}', '<p>text on a gradient</p>').replace('<title>', `<meta http-equiv="Content-Security-Policy" content="style-src 'sha256-POLICY'"><title>`)),
  // Taller than one picture can be, with its last words outside a scroll box.
  'sub/long.html': html('p{color:#111;background:linear-gradient(#fff,#eee)}div{height:60000px}section{height:40px;overflow:auto}section p{margin-top:300px}', '<p>first</p><div></div><section tabindex="0"><p>last</p></section>'),
  'sub/chip.html': html('p{color:#333;background:linear-gradient(#fff,#eee)}code{border:3px solid #444;padding:4px 0}a{color:#333;text-decoration:underline 3px #444}', '<p>words<code>c</code>words <a href="#x">link</a></p>'),
  'sub/throws.html': html('', '<p>x</p>', 'throw new Error("planted")'),
  'dialog.html': html('dialog{color:#aaa;background:#fff}', '<button>open</button><dialog><p>pale words</p></dialog>', 'document.querySelector("button").onclick=()=>document.querySelector("dialog").showModal()'),
};

function site(t: { after(f: () => void): void }): string {
  const root = mkdtempSync(join(tmpdir(), 'ariadne-pages-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'docs/sub'), { recursive: true });
  for (const [f, text] of Object.entries(PAGES)) writeFileSync(join(root, 'docs', f), text);
  return root;
}
const config = (extra = {}) => JSON.stringify({ repo: 'fixture', sites: [{ name: 'docs', static: 'docs', pages: [{ path: 'dialog.html', name: 'the open dialog', click: ['?#only-on-phones', 'button'], waitFor: 'button' }] }], ...extra });

test('pages: finds each planted fault, on every page of the folder, and only those', async (t) => {
  const root = site(t);
  const cfg = parsePagesConfig(config({ reviewed: [{ page: 'docs/sub/wide.html', kind: 'overflow', why: 'a planted table' }] }), root);
  const r: PagesReport = await runPages(cfg, { widths: [390, 1280], jobs: 4, log: () => {} });
  const found = r.findings.map((f) => `${f.kind} ${f.page}`).sort();
  assert.deepEqual([...new Set(found)], [
    'contrast docs/sub/dim.html',
    'contrast docs/the open dialog',
    'contrast-pixels docs/sub/picture.html',
    'layout-shift docs/sub/shift.html',
    'overflow docs/sub/wide.html',
    'page-error docs/sub/throws.html',
    'reduced-loop docs/sub/drawn.html',
    'reduced-loop docs/sub/loop.html',
    'reduced-loop docs/sub/script.html',
    'reduced-motion docs/sub/slide.html',
    'reduced-smooth-scroll docs/sub/slide.html',
  ]);
  const by = (k: string, p: string) => r.findings.find((f) => f.kind === k && f.page === p)!;
  assert.deepEqual(by('contrast', 'docs/sub/dim.html').at, ['390 dark', '1280 dark']);
  assert.ok(by('overflow', 'docs/sub/wide.html').at.every((a) => a.startsWith('390')));
  assert.equal(by('overflow', 'docs/sub/wide.html').accepted, 'a planted table');
  assert.equal(r.ok, false);
  assert.equal(r.pages.length, Object.keys(PAGES).length + 1);
  assert.equal(r.motion.endlessLoops, 3);
  assert.equal(r.motion.longestTransitionMs, 250);
  assert.equal(r.motion.longestAnimationMs, 400);
  assert.ok(r.contrast.failures >= 4);
  assert.equal(r.contrast.undecidedOpen, 0);
  const text = reportText(r);
  assert.match(text, /\*\*Fails: 10 open findings\.\*\*/);
  assert.match(text, /\| docs\/ \| `in` on `h1`, 300 ms \|/);
});

test('pages: the command writes both files, exits 0 on a clean page and 1 on a fault', async (t) => {
  const root = site(t);
  const file = join(root, 'pages.json');
  writeFileSync(file, config());
  const out = join(root, 'out');
  const run = (only: string) => pagesCommand(['--config', file, '--root', root, '--out', out, '--only', only, '--widths', '390']);
  assert.equal(await run('docs/sub/dim'), 1);
  const partial = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8')) as PagesReport;
  assert.deepEqual([partial.ok, partial.partial], [false, 'docs/sub/dim']);
  writeFileSync(file, JSON.stringify({ repo: 'fixture', sites: [{ name: 'docs', static: 'docs' }], leftOut: Object.keys(PAGES).filter((p) => p !== 'index.html').map((p) => ({ page: `docs/${p}`, why: 'not in this test' })) }));
  assert.equal(await run('docs/'), 0);
  const saved = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8')) as PagesReport;
  assert.equal(saved.kind, 'ariadne-pages');
  assert.deepEqual(saved.pages, ['docs/']);
  assert.match(readFileSync(join(out, 'report.md'), 'utf8'), /\*\*Passes\.\*\*[\s\S]*## Left out/);
  assert.equal(await pagesCommand(['--config', file]), 2);
});

test('pages: a run that is ended early ends the servers it started', async (t) => {
  const root = site(t);
  // The server writes its pid down, so the test can look whether it is gone.
  writeFileSync(join(root, 'serve.mjs'), `import { createServer } from 'node:http'; import { writeFileSync } from 'node:fs';
createServer((q, r) => r.end('<p>x</p>')).listen(0, '127.0.0.1', () => writeFileSync('server.json', JSON.stringify({ pid: process.pid })));
setTimeout(() => process.exit(), 120000);`);
  const file = join(root, 'pages.json');
  // Nothing answers on port 9, so the run is still waiting for its server when it is ended.
  writeFileSync(file, JSON.stringify({ repo: 'fixture', sites: [{ name: 'app', url: 'http://127.0.0.1:9/', servers: [{ command: [process.execPath, 'serve.mjs'] }], pages: [{ path: '' }] }] }));
  const run = spawn(process.execPath, ['bin/ariadne.js', 'pages', '--config', file, '--root', root, '--out', join(root, 'out')], { stdio: 'ignore' });
  const over = once(run, 'exit');
  const up = join(root, 'server.json');
  for (let i = 0; i < 600 && !existsSync(up); i++) await sleep(100);
  const { pid } = JSON.parse(readFileSync(up, 'utf8')) as { pid: number };
  run.kill('SIGTERM');
  assert.equal((await over)[0], 143);
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (let i = 0; i < 50 && alive(); i++) await sleep(100);
  assert.equal(alive(), false);
});

test('pages config: a contrast failure cannot be accepted, and a site stays inside the repo', (t) => {
  const root = site(t);
  assert.throws(() => parsePagesConfig(config({ reviewed: [{ kind: 'contrast', why: 'no' }] }), root), /fixed, not accepted/);
  assert.throws(() => parsePagesConfig(JSON.stringify({ repo: 'x', sites: [{ name: 'a', static: '../..' }] }), root), /inside the repo/);
  assert.throws(() => parsePagesConfig(JSON.stringify({ repo: 'x', sites: [{ name: 'a' }] }), root), /either static or url/);
});

test('worstRatio: only the pixels under a letter count, and a box without letters has no ratio', () => {
  type Img = Parameters<typeof worstRatio>[0];
  const img = (...px: number[]) => ({ width: px.length, height: 1, data: new Uint8Array(px.flatMap((v) => [v, v, v, 255])) }) as unknown as Img;
  const bare = img(255, 0, 255), text = img(0, 0, 255), box = { x: 0, y: 0, w: 3, h: 1 };
  // The black pixel in the middle is a border next to the letter, not behind it.
  assert.equal(worstRatio(bare, text, box, [0, 0, 0, 1]), 21);
  assert.equal(worstRatio(img(255, 100, 255), img(0, 0, 255), box, [0, 0, 0, 1]), 3.55);
  assert.equal(worstRatio(bare, text, { ...box, x: 1 }, [0, 0, 0, 1]), null);
});

test('bandsOf: every box is in a strip, near ones share one, and none is too tall', () => {
  const box = (y: number, h = 20) => ({ x: 5, y, w: 50, h });
  const page = { w: 390, h: 9000 };
  assert.deepEqual(bandsOf([box(8000), box(10), box(150)], page), [{ x: 0, y: 10, width: 390, height: 160 }, { x: 0, y: 8000, width: 390, height: 20 }]);
  const many = bandsOf(Array.from({ length: 80 }, (_, i) => box(i * 100)), page, 1000);
  assert.ok(many.length >= 8 && many.every((b) => b.height <= 1000));
  assert.deepEqual(bandsOf([box(9100), box(-50)], page), []);
});
