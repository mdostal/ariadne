// Pass 1 of the own-UI redesign: the one exception (besides the progress bar) to the motion rules: "nothing animates beyond the progress bar" until 2026-12-19, the motion budget of ui/app/motion.css since (the
// motion guard, test/ui-motion-guard.test.ts) is the logo fold, allowed by the owner's pass-1 brief to play
// once on the empty, first-run home and never under reduced motion. The fold is a requestAnimationFrame loop
// that sets SVG attributes, which the motion guard's CSS and Web Animations patterns do not see, so this
// guard keeps the exception exactly that wide: requestAnimationFrame appears in ui/app and ui/lib only in
// app/components/LogoFold.tsx; that file reads prefers-reduced-motion and stops by itself; and only the
// home page's first-run branch renders it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const UI = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'ui');
const SKIP = new Set(['node_modules', '.next', 'test-results', 'playwright-report']);
const FOLD = 'app/components/LogoFold.tsx';

function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(name)) out.push(p);
  }
  return out;
}

const rel = (p: string) => relative(UI, p).split(sep).join('/');
const served = () => [...files(join(UI, 'app')), ...files(join(UI, 'lib'))];

test('pass 1: requestAnimationFrame is used in ui/app and ui/lib only by the logo fold', () => {
  const users = served().filter((f) => /\brequestAnimationFrame\s*\(/.test(readFileSync(f, 'utf8'))).map(rel);
  assert.deepEqual(users, [FOLD]);
});

test('pass 1: the logo fold reads prefers-reduced-motion, runs for a fixed time and cancels its frame', () => {
  const src = readFileSync(join(UI, FOLD), 'utf8');
  assert.match(src, /matchMedia\("\(prefers-reduced-motion: reduce\)"\)\.matches/);
  assert.match(src, /const DURATION_MS = 2800;/);
  assert.match(src, /if \(ms < DURATION_MS\) frame = requestAnimationFrame\(tick\);/);
  assert.match(src, /cancelAnimationFrame\(frame\)/);
});

test('pass 1: only the home page renders the fold, once, in its first-run (no crawl set) branch', () => {
  const importers = served().filter((f) => /from "\.\/components\/LogoFold"|from "@\/app\/components\/LogoFold"|components\/LogoFold"/.test(readFileSync(f, 'utf8'))).map(rel);
  assert.deepEqual(importers, ['app/page.tsx']);
  const page = readFileSync(join(UI, 'app', 'page.tsx'), 'utf8');
  assert.equal(page.match(/<LogoFold\b/g)?.length, 1);
  const branch = page.indexOf('if (inbox.setCount === 0 && inbox.total === 0) {');
  const fold = page.indexOf('<LogoFold');
  assert.ok(branch > 0 && fold > branch && fold < page.indexOf('return (\n    <div className="inbox-cols md">'), 'the fold sits in the first-run branch');
});
