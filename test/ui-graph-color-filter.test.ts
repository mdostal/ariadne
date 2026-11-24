// ui-graph-color-filter: the App graph's filter and URL rules (ui/lib/graph-filter.ts), the hand-computed
// quantiles the e2e expects (checked here against src/read/scores.ts quantilesOf, the one quantile rule),
// and source guards on the new UI files (no inline style, no colour literal, palette tokens only).
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-graph-color-filter.feature
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ScoresFile } from '../src/measure/scores.ts';
import { quantilesOf } from '../src/read/scores.ts';
import {
  asBand, asCoverageFilter, asPrefix, asScope, graphQuery, inBand, isFiltered, keptNodes, NO_FILTERS, routeMatches, routePrefixes,
} from '../ui/lib/graph-filter.ts';
import { quintileBin } from '../ui/lib/scale.ts';

const UI = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'ui');

// ---------- the e2e fixture's items.controls values (ui/e2e/fixtures/graph-color-set.ts), restated ----------

const PAGE: (number | 'n/a' | 'failed' | null)[] = [10, 80, 95, 120, 30, 18, 45, 22, 60, 12, 70, 50, 'n/a', 'failed', null];
const FOLD: (number | 'n/a' | 'failed' | null)[] = [3, 9, 4, 12, 7, 2, 11, 5, 1, 6, 10, 8, 'n/a', 'failed', null];
const BIN_PAGE = [1, 4, 5, 5, 2, 2, 3, 2, 4, 1, 4, 3, null, null, null];
const BIN_FOLD = [2, 4, 2, 5, 3, 1, 5, 2, 1, 3, 4, 4, null, null, null];
const COVERAGE = ['complete', 'complete', 'complete', 'partial', 'complete', 'unexplored', ...Array(9).fill('complete')] as const;
const ROUTES = ['/', '/compose', '/compose/review', '/compose', '/settings', '/settings/profile', '/settings/billing', '/help', '/help/faq', '/about', '/blog', '/blog/post', '/status', '/xss/x', '/legal'];

function scoresFile(): ScoresFile {
  const lv = (raw: number | 'n/a' | 'failed' | null) =>
    raw === null ? undefined : typeof raw === 'number' ? { value: raw, status: 'ok', coverage: null, error: null } : { value: null, status: raw, coverage: null, error: null };
  const states: Record<string, unknown> = {};
  PAGE.forEach((p, i) => {
    const byScope: Record<string, unknown> = {};
    if (lv(FOLD[i])) byScope.fold = lv(FOLD[i]);
    if (lv(p)) byScope.page = lv(p);
    states[`s${i + 1}`] = { route: ROUTES[i], title: `T${i + 1}`, coverage: COVERAGE[i], leaves: Object.keys(byScope).length ? { 'items.controls': byScope } : {} };
  });
  return { states } as unknown as ScoresFile;
}

test('AC1/AC6: the hand-computed quintile bins equal quantilesOf (src/read/scores.ts) at each scope', () => {
  for (const [scope, bins] of [['page', BIN_PAGE], ['fold', BIN_FOLD]] as const) {
    const q = quantilesOf([{ snapshotId: 'snap', scores: scoresFile() }], scope)['items.controls@state' as keyof ReturnType<typeof quantilesOf>];
    const got = PAGE.map((_, i) => (Object.hasOwn(q, `snap:s${i + 1}`) ? quintileBin(q[`snap:s${i + 1}`]) : null));
    assert.deepEqual(got, bins, scope);
    // n/a, failed and absent get no quantile and are not counted: n = 12.
    assert.equal(Object.keys(q).length, 12);
  }
});

test('AC5: coverage complete + top 25 % keeps s2 and s3; top 10 % keeps s4 only; prefix /settings keeps three', () => {
  const qs = quantilesOf([{ snapshotId: 'snap', scores: scoresFile() }], 'page')['items.controls@state' as keyof ReturnType<typeof quantilesOf>];
  const quantiles = PAGE.map((_, i) => qs[`snap:s${i + 1}`] ?? null);
  const nodes = ROUTES.map((route, i) => ({ route, coverage: COVERAGE[i] }));
  assert.deepEqual(keptNodes(nodes, quantiles, { cov: 'complete', prefix: '', band: '25' }), [1, 2]);
  assert.deepEqual(keptNodes(nodes, quantiles, { cov: 'all', prefix: '', band: '25' }), [1, 2, 3]);
  assert.deepEqual(keptNodes(nodes, quantiles, { cov: 'all', prefix: '', band: '10' }), [3]);
  assert.deepEqual(keptNodes(nodes, quantiles, { cov: 'complete', prefix: '', band: '10' }), []);
  assert.deepEqual(keptNodes(nodes, quantiles, { cov: 'all', prefix: '/settings', band: 'all' }), [4, 5, 6]);
  assert.equal(keptNodes(nodes, quantiles, NO_FILTERS).length, 15);
  // No quantiles (the colour is not a leaf): the band keeps everything.
  assert.equal(keptNodes(nodes, null, { cov: 'all', prefix: '', band: '10' }).length, 15);
});

test('inBand: thresholds 0.75 and 0.9; no quantile is inside "all" only', () => {
  assert.equal(inBand(0.75, '25'), true);
  assert.equal(inBand(0.7499, '25'), false);
  assert.equal(inBand(0.9, '10'), true);
  assert.equal(inBand(0.89, '10'), false);
  assert.equal(inBand(null, 'all'), true);
  assert.equal(inBand(null, '25'), false);
  assert.equal(inBand(undefined, '10'), false);
});

test('route prefixes: every leading path, sorted, "/" left out; matching is by path segment', () => {
  assert.deepEqual(routePrefixes(['/', '/a/b/c', '/a', '/ab', 'odd', '', '/a/b']), ['/a', '/a/b', '/a/b/c', '/ab', 'odd']);
  assert.equal(routeMatches('/a', '/a'), true);
  assert.equal(routeMatches('/a/b', '/a'), true);
  assert.equal(routeMatches('/ab', '/a'), false);
  assert.equal(routeMatches('/x', ''), true);
});

test('URL parameters are allowlisted: anything unknown falls back to the default, never echoed', () => {
  assert.equal(asCoverageFilter('partial'), 'partial');
  for (const bad of ['<script>', 'COMPLETE', undefined, ['complete'], 3]) assert.equal(asCoverageFilter(bad), 'all');
  assert.equal(asBand('10'), '10');
  for (const bad of ['5', '100', '<b>', undefined]) assert.equal(asBand(bad), 'all');
  assert.equal(asScope('page'), 'page');
  assert.equal(asScope('whole'), 'fold');
  const prefixes = routePrefixes(ROUTES);
  assert.equal(asPrefix('/settings', prefixes), '/settings');
  for (const bad of ['/nope', '/settings/', '"><img src=x>', undefined]) assert.equal(asPrefix(bad, prefixes), '');
  assert.equal(isFiltered(NO_FILTERS), false);
  assert.equal(isFiltered({ ...NO_FILTERS, prefix: '/a' }), true);
});

test('graphQuery: defaults left out, scope and curves first (viewQuery order), values encoded', () => {
  const base = { color: '', scope: 'fold' as const, curves: 'current', cov: 'all' as const, prefix: '', band: 'all' as const };
  assert.equal(graphQuery(base, ''), '');
  assert.equal(
    graphQuery({ ...base, color: 'items.controls', scope: 'page', curves: 'none', cov: 'complete', prefix: '/a b', band: '25' }, '?scope=page&curves=none'),
    '?scope=page&curves=none&color=items.controls&cov=complete&prefix=%2Fa+b&band=25',
  );
});

// ---------- guards on the new sources ----------

const NEW_SOURCES = ['app/components/GraphColorControls.tsx', 'app/components/GraphFilters.tsx', 'lib/graph-filter.ts', 'lib/graph-color.ts'];
const COLOUR_LITERAL = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\boklch\(|\boklab\(/;

test('[SEC MAJ-1] the colour and filter sources have no inline style and no colour literal', () => {
  for (const rel of NEW_SOURCES) {
    const text = readFileSync(join(UI, rel), 'utf8');
    assert.doesNotMatch(text, /\bstyle=\{/, `${rel} has an inline style`);
    assert.doesNotMatch(text, COLOUR_LITERAL, `${rel} has a colour literal`);
  }
  const graph = readFileSync(join(UI, 'app/components/AppGraph.tsx'), 'utf8');
  assert.doesNotMatch(graph, /\bstyle=\{/, 'AppGraph has an inline style');
  // The fills are the globals.css palette tokens, read by name; no palette value is written here.
  assert.match(graph, /--relative-q\$\{s\}/);
  assert.match(graph, /--score-\$\{s\}/);
});

test('no scoring in the browser: the client graph files import no read-library runtime and compute no quantile', () => {
  for (const rel of ['app/components/AppGraph.tsx', 'app/components/GraphColorControls.tsx', 'app/components/GraphFilters.tsx', 'lib/graph-filter.ts']) {
    const text = readFileSync(join(UI, rel), 'utf8');
    assert.doesNotMatch(text, /from "@\/lib\/read"|from "@ariadne\/read"/, `${rel} imports the read library`);
    assert.doesNotMatch(text, /quantilesOf|leafQuantiles\(|loadScores\(/, `${rel} computes quantiles or scores`);
    // Only type imports from graph-color.ts (which imports the read library's runtime helpers).
    for (const m of text.matchAll(/^import (.*) from "@\/lib\/graph-color";$/gm)) assert.match(m[1], /^type /, `${rel} imports graph-color at run time`);
  }
});
