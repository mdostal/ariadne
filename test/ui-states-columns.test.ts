// ui-states-table: the column model behind ColumnPicker and the States table (ui/lib/columns.ts), the
// palette source guard (AC7) and the one-page-file rule for /snapshots/[id]/states (AC8).
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-states-table.feature
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REGISTRY } from '../src/measure/leaves/registry.ts';
import {
  canAddLeaf, canAddScores, clampSelection, familiesOf, FLOWS_PRESET_REASON, GROUP_LIMIT_TEXT, groupCount, MAX_GROUPS, parseCols,
  presetOf, presetsFor, serializeCols, type ColumnFamily, type Selection,
} from '../ui/lib/columns.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const UI = join(REPO, 'ui');

const FAMILIES = familiesOf(REGISTRY.leaves);

/** Six families of two leaves each: State + 6 families = 7 groups, so Scores would be the eighth. */
const SIX: ColumnFamily[] = ['items', 'groupings', 'levels', 'connectivity', 'path', 'visual'].map((f) => ({
  id: f, label: f, leaves: [{ id: `${f}.a`, family: f, label: 'a', unit: 'count' }, { id: `${f}.b`, family: f, label: 'b', unit: 'count' }],
}));
const none: Selection = { leaves: [], families: false, complexity: false };

test('families come from the leaf registry, in registry order, state leaves only', () => {
  assert.deepEqual(FAMILIES.map((f) => [f.id, f.label, f.leaves.length]), [['items', 'Items', 13], ['groupings', 'Groupings', 5], ['levels', 'Levels', 2], ['connectivity', 'Connectivity', 4]]);
  assert.deepEqual(FAMILIES[0].leaves[0], { id: 'items.controls', family: 'items', label: 'controls', unit: 'count' });
  assert.deepEqual(familiesOf([{ id: 'path.steps', family: 'path', level: 'flow', unit: 'count' }]), []);
});

test('presets: Overview, Items, Structure apply registered leaves plus Scores; Flows is disabled with its reason', () => {
  const p = presetsFor(FAMILIES);
  assert.deepEqual(p.map((x) => x.label), ['Overview', 'Items', 'Structure', 'Flows']);
  assert.deepEqual(p[0].selection, {
    leaves: ['items.controls', 'items.actions', 'items.inputs', 'items.links', 'groupings.landmarks', 'groupings.clusters'], families: true, complexity: true,
  });
  assert.deepEqual(p[1].selection?.leaves, FAMILIES[0].leaves.map((l) => l.id));
  // Structure = every registered Groupings, Levels and Connectivity state leaf (brief.md presets table).
  assert.deepEqual(p[2].selection?.leaves, FAMILIES.filter((f) => ['groupings', 'levels', 'connectivity'].includes(f.id)).flatMap((f) => f.leaves.map((l) => l.id)));
  assert.equal(p[3].selection, null);
  assert.equal(p[3].reason, FLOWS_PRESET_REASON);
  assert.equal(FLOWS_PRESET_REASON, 'Flows columns are per flow: open the Flows table');
  assert.equal(presetOf(p[1].selection as Selection, p), 'items');
  assert.equal(presetOf({ ...(p[1].selection as Selection), complexity: false }, p), null);
});

test('information groups: State, each family with a visible leaf, and Scores', () => {
  assert.equal(groupCount(none, FAMILIES), 1);
  assert.equal(groupCount({ leaves: ['items.controls', 'items.actions'], families: false, complexity: true }, FAMILIES), 3);
  assert.equal(groupCount(presetsFor(FAMILIES)[0].selection as Selection, FAMILIES), 4);
});

test('AC5: at 7 groups, every control that would add an 8th is disabled; the limit text is fixed', () => {
  assert.equal(MAX_GROUPS, 7);
  assert.equal(GROUP_LIMIT_TEXT, '7 groups shown. Remove a group to add another.');
  // State + five families + Scores = 7.
  const seven: Selection = { leaves: ['items.a', 'groupings.a', 'levels.a', 'connectivity.a', 'path.a'], families: true, complexity: false };
  assert.equal(groupCount(seven, SIX), 7);
  assert.equal(canAddLeaf(seven, SIX, 'visual.a'), false, 'a sixth family would be the eighth group');
  assert.equal(canAddLeaf(seven, SIX, 'items.b'), true, 'a leaf of a family already shown adds no group');
  assert.equal(canAddScores(seven, SIX), true, 'Scores already shows: complexity adds no group');
  // State + six families = 7: Scores would be the eighth.
  const sixFamilies: Selection = { leaves: SIX.map((f) => `${f.id}.a`), families: false, complexity: false };
  assert.equal(groupCount(sixFamilies, SIX), 7);
  assert.equal(canAddScores(sixFamilies, SIX), false);
  // Below the limit everything can be added.
  assert.equal(canAddLeaf(none, SIX, 'visual.a'), true);
  assert.equal(canAddLeaf(none, SIX, 'nosuch.leaf'), false);
});

test('a cols value asking for more than 7 groups is clamped: State and Scores first, then families in registry order', () => {
  const all = serializeCols({ leaves: SIX.flatMap((f) => f.leaves.map((l) => l.id)), families: true, complexity: true });
  const sel = parseCols(all, SIX) as Selection;
  assert.equal(groupCount(sel, SIX), 7);
  assert.deepEqual(sel.leaves, ['items.a', 'items.b', 'groupings.a', 'groupings.b', 'levels.a', 'levels.b', 'connectivity.a', 'connectivity.b', 'path.a', 'path.b']);
  assert.ok(sel.families && sel.complexity);
});

test('parseCols: unknown tokens dropped, registry order kept, nothing echoed; absent means the default preset', () => {
  assert.equal(parseCols(undefined, FAMILIES), null);
  assert.equal(parseCols(['items.controls'], FAMILIES), null);
  assert.deepEqual(parseCols('groupings.clusters,<script>,items.controls,../x,complexity', FAMILIES), {
    leaves: ['items.controls', 'groupings.clusters'], families: false, complexity: true,
  });
  assert.deepEqual(parseCols('', FAMILIES), none);
  const sel: Selection = { leaves: ['items.controls', 'groupings.clusters'], families: true, complexity: false };
  assert.deepEqual(parseCols(serializeCols(sel), FAMILIES), sel);
  assert.deepEqual(clampSelection(sel, FAMILIES), sel);
});

// ---------- AC7: palette colours only from the globals.css tokens ----------

const TABLE_SOURCES = [
  'app/components/ScoreScale.tsx',
  'app/components/score-scale.css',
  'app/components/ColumnPicker.tsx',
  'app/snapshots/[id]/states/page.tsx',
  'app/snapshots/[id]/states/states-table.css',
  'lib/columns.ts',
  'lib/scale.ts',
  // ui-viewport-compare: the shared cells and the compare view use the same palette rules.
  'app/components/LeafCells.tsx',
  'lib/leaf-cells.ts',
  'app/components/ScreenshotThumb.tsx',
  'app/sets/[setId]/compare/page.tsx',
  'app/sets/[setId]/compare/compare.css',
];
const PALETTE_VARS = [1, 2, 3, 4, 5].flatMap((n) => [`--relative-q${n}`, `--score-${n}`]);
const COLOUR_LITERAL = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\boklch\(|\boklab\(|\blab\(|\blch\(/;

test('AC7: ScoreScale and the States table sources hold no colour literal and reference only the ten palette tokens', () => {
  for (const rel of TABLE_SOURCES) {
    const text = readFileSync(join(UI, rel), 'utf8');
    assert.doesNotMatch(text, COLOUR_LITERAL, `${rel} has a colour literal`);
    for (const m of text.matchAll(/var\((--(?:relative|score)[\w-]*)\)/g)) assert.ok(PALETTE_VARS.includes(m[1]), `${rel}: ${m[1]} is not a palette token`);
    // No palette token is declared outside globals.css.
    assert.doesNotMatch(text, /--(?:relative|score|scale)[\w-]*\s*:/, `${rel} declares a palette token`);
  }
  const css = readFileSync(join(UI, 'app/components/score-scale.css'), 'utf8');
  for (const v of PALETTE_VARS) assert.ok(css.includes(`var(${v})`), `score-scale.css maps a step onto ${v}`);
  // ScoreScale maps bins to classes, not to colour values: its maps hold class names only.
  const tsx = readFileSync(join(UI, 'app/components/ScoreScale.tsx'), 'utf8');
  assert.match(tsx, /RELATIVE_CLASS: Record<Step, string> = \{ 1: "rel-q1", 2: "rel-q2", 3: "rel-q3", 4: "rel-q4", 5: "rel-q5" \}/);
  assert.match(tsx, /SCORE_CLASS: Record<Step, string> = \{ 1: "score-1", 2: "score-2", 3: "score-3", 4: "score-4", 5: "score-5" \}/);
  assert.doesNotMatch(tsx, /style=\{/, 'no inline style (the CSP would block it, and colours belong to the tokens)');
});

test('ui-viewport-compare: the compare view, its thumbnail and the shared cells carry no inline style (CSP)', () => {
  for (const rel of TABLE_SOURCES.filter((f) => f.endsWith('.tsx'))) {
    assert.doesNotMatch(readFileSync(join(UI, rel), 'utf8'), /\bstyle=\{/, `${rel} has an inline style`);
  }
});

test('AC7: ui/app/globals.css declares exactly the ten palette tokens and two scale inks, in light and dark', () => {
  const css = readFileSync(join(UI, 'app/globals.css'), 'utf8');
  const declared = [...css.matchAll(/(--(?:relative|score|scale)[\w-]*)\s*:/g)].map((m) => m[1]);
  const expected = [...PALETTE_VARS, '--scale-ink-a', '--scale-ink-b'].sort();
  assert.deepEqual([...new Set(declared)].sort(), expected);
  assert.equal(declared.length, expected.length * 2, 'each token once in light and once in dark');
});

test('AC8: /snapshots/[id]/states has exactly one page file (the minimal index was replaced, not duplicated)', () => {
  const dir = join(UI, 'app', 'snapshots', '[id]', 'states');
  const pages = readdirSync(dir).filter((f) => /^page\.(t|j)sx?$/.test(f));
  assert.deepEqual(pages, ['page.tsx']);
  const src = readFileSync(join(dir, 'page.tsx'), 'utf8');
  assert.match(src, /States table/);
  assert.match(src, /notFound\(\)/);
  // The page reads through the facade only and computes no score.
  assert.doesNotMatch(src, /@ariadne\/read|complexityScore|scoreSnapshot|quantilesOf/);
});
