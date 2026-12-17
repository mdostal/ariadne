// Test record of story rubric-core-two-personas, acceptance criterion 11: SimMan's rubric and persona
// loader at the pinned SHA reads the three files, and rejects deliberately broken copies. The loader
// (engine/judge.mjs loadRubric, loadPersona) reads a file and checks it; it makes no provider call and
// this script resolves no key. calibration-run re-checks the files after SimMan PR 5 owns the schema.
//
//   scripts/env.sh node .pHive/episodes/ui-quality-passes/rubric-core-two-personas/check-simman-loader.mjs <simman worktree>
//
// Broken copies are written under $TMPDIR and removed at the end. Exits 1 if any check fails.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = resolve(import.meta.dirname, '..', '..', '..', '..');
const wt = resolve(process.argv[2] ?? '');
const pin = readFileSync(join(repo, 'scenarios', 'ui-quality', 'simman.pin'), 'utf8').trim();
const git = (...a) => execFileSync('git', ['-C', wt, ...a], { encoding: 'utf8' }).trim();
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };

check(`SimMan worktree HEAD is the pin ${pin}`, git('rev-parse', 'HEAD') === pin, git('rev-parse', 'HEAD'));
check('SimMan worktree is clean (nothing written there)', git('status', '--porcelain') === '');

const judge = await import(pathToFileURL(join(wt, 'engine', 'judge.mjs')).href);
const files = {
  rubric: join(repo, 'scenarios', 'ui-quality', 'rubric.yaml'),
  desktop: join(repo, 'scenarios', 'ui-quality', 'personas', 'desktop-operator.yaml'),
  phone: join(repo, 'scenarios', 'ui-quality', 'personas', 'phone-check-in.yaml'),
};
const accepts = (name, fn) => {
  try { const r = fn(); check(`${name} loads without error`, true, r); } catch (e) { check(`${name} loads without error`, false, e.message); }
};
const rejects = (name, fn, want) => {
  try { fn(); check(`${name} is rejected`, false, 'loaded'); } catch (e) { check(`${name} is rejected`, want.test(e.message), `${e.name}: ${e.message}`); }
};

accepts('rubric.yaml', () => { const r = judge.loadRubric(files.rubric); return `${r.criteria.length} criteria: ${r.criteria.map((c) => c.id).join(', ')}; scale ${r.scale.min}-${r.scale.max}`; });
accepts('personas/desktop-operator.yaml', () => { const p = judge.loadPersona(files.desktop); return `id ${p.id}, knowledge ${p.knowledge}`; });
accepts('personas/phone-check-in.yaml', () => { const p = judge.loadPersona(files.phone); return `id ${p.id}, knowledge ${p.knowledge}`; });

const dir = mkdtempSync(join(tmpdir(), 'rubric-broken-'));
try {
  const rubricText = readFileSync(files.rubric, 'utf8');
  const variants = [
    ['broken copy: unknown criterion id (touch-comfort renamed thumb-reach)', 'rubric',
      rubricText.replace('  - id: touch-comfort\n', '  - id: thumb-reach\n'), /unknown criterion id "thumb-reach"/],
    ['broken copy: unknown top-level key (pass_line)', 'rubric',
      rubricText.replace('severity:\n', 'pass_line: 3\nseverity:\n'), /rubric: unknown key "pass_line"/],
    ['broken copy: unknown criterion key (weight on clarity)', 'rubric',
      rubricText.replace('    stops: first\n', '    stops: first\n    weight: 2\n'), /criteria\[0\]: unknown key "weight"/],
    ['broken copy: unknown anchor key (anchor 2)', 'rubric',
      rubricText.replace('    anchors:\n      1:', '    anchors:\n      2: "between"\n      1:'), /anchors: unknown key "2"/],
    ['broken copy: persona with a condition key', 'persona',
      readFileSync(files.phone, 'utf8').replace('storage_state: null\n', 'storage_state: null\ncondition: dark\n'), /persona: unknown key "condition"/],
  ];
  for (const [name, kind, text, want] of variants) {
    const f = join(dir, `${kind}.yaml`);
    writeFileSync(f, text);
    check(`${name}: the copy differs from the committed file`, text !== readFileSync(kind === 'rubric' ? files.rubric : files.phone, 'utf8'));
    rejects(name, () => (kind === 'rubric' ? judge.loadRubric(f) : judge.loadPersona(f)), want);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
check('SimMan worktree still clean after the run', git('status', '--porcelain') === '');
console.log(failed === 0 ? 'ALL CHECKS PASS' : `${failed} CHECK(S) FAILED`);
process.exit(failed === 0 ? 0 : 1);
