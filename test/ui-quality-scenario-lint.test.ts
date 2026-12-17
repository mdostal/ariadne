// The scenario lint of plan ui-quality-passes (audit finding MOD-4; story proof-grade-home). Every YAML file
// under scenarios/ui-quality/ is read, and the test fails on: a `baseUrl` key; a `goto` with an absolute URL
// (scenarios/ui-quality/smoke/simman-pr2-read-only.yaml excepted); any value holding `{{waitFile:`; a
// non-null `storage_state` or `storageState`; a `vision` step outside the files lintScenario allows
// (scenarios/ui-quality/smoke/simman-pr4-provider-shape-judge-role.yaml and the five files under
// scenarios/ui-quality/act/). It also fails if a file under scripts/ui-quality/ starts SimMan's plan
// synthesizer. Each fault is planted in a scratch copy of the tree and refused; the proof scenario passes.
// Specs: .pHive/epics/ui-quality-passes/specs/proof-grade-home.feature ([SEC MOD-4]).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GOTO_URL_ALLOWED, lintAll, lintScenario, VISION_ALLOWED } from '../scripts/ui-quality/simman-smoke.ts';
import { readYaml } from '../scripts/ui-quality/manifest.ts';
import { HOST_SCRATCH, underRoot } from './helpers/host-root.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
assert.ok(underRoot(resolve(tmpdir())), 'host rule: run tests via scripts/env.sh');
const BASE = mkdtempSync(join(tmpdir(), 'ariadne-scenario-lint-'));
after(() => rmSync(BASE, { recursive: true, force: true }));

/** A scratch copy of scenarios/ui-quality/ and scripts/ui-quality/ to plant faults in. */
function scratchTree(name: string): string {
  const root = join(BASE, name);
  cpSync(join(REPO, 'scenarios', 'ui-quality'), join(root, 'scenarios', 'ui-quality'), { recursive: true });
  cpSync(join(REPO, 'scripts', 'ui-quality'), join(root, 'scripts', 'ui-quality'), { recursive: true });
  return root;
}
function plant(root: string, rel: string, text: string): void {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
}

test('[SEC MOD-4] every YAML file under scenarios/ui-quality/ and every script under scripts/ui-quality/ passes the lint', () => {
  assert.deepEqual(lintAll(REPO), []);
});

test('[SEC MOD-4] the proof scenario is a relative goto and a capture only', () => {
  const rel = 'scenarios/ui-quality/proof/home.yaml';
  const doc = readYaml(join(REPO, rel)) as { steps: { do: Record<string, unknown> }[]; baseUrl?: unknown };
  assert.deepEqual(lintScenario(rel, doc), []);
  assert.deepEqual(doc.steps.map((s) => Object.keys(s.do)), [['goto'], ['capture']]);
  assert.equal(doc.steps[0]?.do.goto, '/');
  assert.equal(doc.baseUrl, undefined);
});

const STEP = (act: string): string => `id: planted\nsteps:\n  - action: a\n    expected: b\n    do: ${act}\n`;
const FAULTS: [string, string, string][] = [
  ['base-url', 'scenarios/ui-quality/smoke/planted.yaml', 'id: planted\nbaseUrl: http://127.0.0.1:3200\nsteps: []\n'],
  ['goto-url', 'scenarios/ui-quality/smoke/planted.yaml', STEP('{ goto: "http://127.0.0.1:3200/" }')],
  ['goto-url', 'scenarios/ui-quality/smoke/planted.yaml', STEP('{ goto: { url: "/x" } }')],
  ['wait-file', 'scenarios/ui-quality/smoke/planted.yaml', STEP('{ fill: { field: "name", value: "{{waitFile:/home/x}}" } }')],
  ['storage-state', 'scenarios/ui-quality/personas/planted.yaml', `id: planted\nstorage_state: ${HOST_SCRATCH}/state.json\n`],
  ['storage-state', 'scenarios/ui-quality/smoke/planted.yaml', 'id: planted\nstorageState: ./state.json\nsteps: []\n'],
  ['vision-step', 'scenarios/ui-quality/smoke/planted.yaml', STEP('{ vision: "the Measure button" }')],
  ['vision-step', 'scenarios/ui-quality/proof/home.yaml', STEP('{ vision: "the Measure button" }')],
];

for (const [rule, rel, text] of FAULTS) {
  test(`[SEC MOD-4] a planted ${rule} in ${rel} is refused`, () => {
    const root = scratchTree(`${rule}-${rel.replace(/\W/g, '_')}`);
    plant(root, rel, text);
    const faults = lintAll(root);
    assert.ok(faults.some((f) => f.rule === rule && f.file === rel), JSON.stringify(faults));
  });
}

test('[SEC MOD-4] a script under scripts/ui-quality/ that starts the plan synthesizer is refused', () => {
  const word = ['synth', 'esize'].join('');
  for (const text of [`spawn(node, [bin, '${word}', url, goal]);\n`, `# simman ${word} http://x "goal"\n`]) {
    const root = scratchTree(`synth-${text.length}`);
    plant(root, 'scripts/ui-quality/planted.ts', text);
    assert.ok(lintAll(root).some((f) => f.rule === 'synthesize' && f.file === 'scripts/ui-quality/planted.ts'));
  }
});

test('[SEC MOD-4] the named exceptions hold: a vision step in an allowed file and a goto url in the read-only smoke file pass', () => {
  for (const rel of VISION_ALLOWED) assert.deepEqual(lintScenario(rel, readYamlText(STEP('{ vision: "the Measure button" }'))), []);
  for (const rel of GOTO_URL_ALLOWED) assert.deepEqual(lintScenario(rel, readYamlText(STEP('{ goto: "http://127.0.0.1:9/" }'))), []);
});

function readYamlText(text: string): unknown {
  const f = join(BASE, `doc-${Math.random().toString(16).slice(2)}.yaml`);
  writeFileSync(f, text);
  return readYaml(f);
}
