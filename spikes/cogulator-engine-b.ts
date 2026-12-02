// Spike and on-demand equivalence check (cogulator-engine-b-spike, docs/decisions.md D12).
//
// Engine B (src/measure/engines/cogulator.ts) times a FlowPath with a copy of Cogulator's operator
// table and does not run Cogulator. This script runs the real Cogulator processor on the same
// models and fails if any number differs. It is NOT part of `npm test` (it needs a clone of
// Cogulator, which the repository does not depend on). Run it when the table or the model of a step
// changes, and before moving COGULATOR_COMMIT:
//
//   mkdir -p /pantheon/scratch/ariadne/cogulator-spike
//   git clone https://github.com/Cogulator/Cogulator.git /pantheon/scratch/ariadne/cogulator-spike/repo
//   git -C /pantheon/scratch/ariadne/cogulator-spike/repo checkout e1fd3ff4b0ebb69ec2e3bcaa3f93322caab101b0
//   scripts/env.sh npx tsx spikes/cogulator-engine-b.ts --cogulator /pantheon/scratch/ariadne/cogulator-spike/repo \
//     [--out spikes/cogulator-engine-b-result.json] [scores.json ...]
//   rm -rf /pantheon/scratch/ariadne/cogulator-spike
//
// With no scores.json it checks two hand-built joined paths (mouse and touch). With one or more, it
// checks every stored FlowRecord.path of each file, and engine B against the stored timings.B.
// No network, no browser, nothing written but --out. Exit 0: everything agrees. Exit 1: a difference.
// Exit 2: no usable clone.
//
// What it checks:
//   - the clone is at COGULATOR_COMMIT, and its default operators hold our eleven rows unchanged;
//   - Cogulator profiles each model with no modelling error, reports the operator we wrote on every
//     line with the milliseconds engine B charged, and its total task time is engine B's seconds;
//   - Cogulator's engine runs headless: it touches no browser or Electron global (no shim);
//   - two runs of engine B are deep-equal;
//   - how long engine B takes per flow.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  COGULATOR_COMMIT, COGULATOR_OP_MAP, cogulatorModel, ENGINE_B_VERSION, timeCogulator,
} from '../src/measure/engines/cogulator.ts';
import { COGULATOR_OPERATORS, type CogulatorOperatorId } from '../src/measure/engines/cogulator-operators.ts';
import { presetInForce } from '../src/measure/engines/in-force.ts';
import { DEFAULT_PRESETS, timeKlm, timingLabel, type KlmContext } from '../src/measure/engines/klm.ts';
import type { EnginePreset, FlowPath, PathStep, PathTiming } from '../src/measure/engines/types.ts';
import type { ScoresFile } from '../src/measure/scores.ts';
import type { ActionRef, Control } from '../src/model.ts';

const args = process.argv.slice(2);
let outPath: string | null = null;
const oi = args.indexOf('--out');
if (oi >= 0) { outPath = args[oi + 1]; args.splice(oi, 2); }
const ci = args.indexOf('--cogulator');
if (ci < 0 || !args[ci + 1]) { console.error('usage: tsx spikes/cogulator-engine-b.ts --cogulator <clone of Cogulator at the pinned commit> [--out file] [scores.json ...]'); process.exit(2); }
const clone = resolve(args[ci + 1]);
args.splice(ci, 2);

// ---------- the real Cogulator, from the clone ----------
interface CogStep { operator: string; resource: string; time: number; lineNo: number }
interface CogProfile { totalTaskTime: number; steps: CogStep[]; errors: { type: string; lineNo: number }[] }
interface CogEngine {
  profileModel(input: { source: string }): CogProfile;
  parseOperators(): { resource: string; operator: string; time: number; timeModifier: string }[];
}
let head = '';
try { head = execFileSync('git', ['-C', clone, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { /* reported below */ }
if (head !== COGULATOR_COMMIT) { console.error(`${clone} is at ${head || 'no commit'}, not at ${COGULATOR_COMMIT}`); process.exit(2); }
const real = createRequire(import.meta.url)(join(clone, 'packages', 'modeling-engine', 'src', 'index.js')) as CogEngine;

// ---------- criterion 2: does the engine reach for a browser or Electron global? ----------
const WATCHED = ['window', 'document', 'G', '$', 'jQuery', 'navigator', 'localStorage', 'electron', 'ipcRenderer'];
const touched: string[] = [];
for (const name of WATCHED) {
  if (name in globalThis) continue;
  Object.defineProperty(globalThis, name, { configurable: true, get() { touched.push(name); return undefined; } });
}

// ---------- the paths ----------
function control(name: string, y = 100): Control {
  return {
    key: `button|${name}|0`, role: 'button', name, tag: 'button', selector: { role: 'button', name, nth: 0, testId: null, css: 'button' },
    box: { x: 100, y, width: 120, height: 32 }, visibility: 'visible', disabled: false, inDialog: false, href: null, risk: null, riskReason: null,
    required: null, groupId: null, landmark: null, navLandmark: null,
  };
}
const step = (from: string, to: string | null, type: ActionRef['type'], c: Control | null, value: string | null = null, segment = 0): PathStep =>
  ({ from, to, action: { type, controlKey: c?.key ?? null, value }, control: c, blocked: to === null, segment });
/** A joined path: click, type below the fold, select, a blocked press that ends segment 0, then a click in segment 1. */
const handPath = (viewport: FlowPath['viewport']): FlowPath => ({
  flowId: 'spike', seams: [4], viewport,
  steps: [
    step('home', 'list', 'click', control('List')),
    step('list', 'form', 'type', control('Name', 2000), 'hello'),
    step('form', 'end', 'select', control('Kind'), 'opt'),
    step('end', null, 'click', control('Save')),
    step('member-home', 'member-end', 'click', control('Publish'), null, 1),
  ],
});
const HAND_CHOICE: Record<string, number> = { home: 0.61, list: 0.74, form: 0.5, end: 0.66, 'member-home': 0.9 };

interface Case { name: string; path: FlowPath; preset: EnginePreset; presetName: string; ctx: KlmContext; storedB: PathTiming | null }
const cases: Case[] = [];
if (args.length === 0) {
  const ctx: KlmContext = { choiceSec: (id) => HAND_CHOICE[id] ?? null };
  cases.push({ name: 'hand-built, mouse@1', path: handPath({ name: 'desktop', width: 1280, height: 800, class: 'desktop' }), preset: DEFAULT_PRESETS['mouse@1'], presetName: 'mouse@1', ctx, storedB: null });
  cases.push({ name: 'hand-built, touch@1', path: handPath({ name: 'mobile', width: 390, height: 844, isMobile: true, hasTouch: true, class: 'mobile' }), preset: DEFAULT_PRESETS['touch@1'], presetName: 'touch@1', ctx, storedB: null });
}
for (const file of args) {
  const scores = JSON.parse(readFileSync(file, 'utf8')) as ScoresFile;
  for (const f of Object.values(scores.flows ?? {})) {
    if (f.path === null) continue;
    const { name, preset } = presetInForce(scores.measureConfig, f.path.viewport.class);
    // The choice times engine A stored, by state: the same numbers measure handed both engines.
    const stored = new Map<string, number>();
    for (const o of f.timings.A?.operators ?? []) if (o.op === 'CHOICE') stored.set(f.path.steps[o.step].from, o.seconds);
    cases.push({ name: `${file} ${f.id}`, path: f.path, preset, presetName: name, ctx: { choiceSec: (id) => stored.get(id) ?? null }, storedB: f.timings.B ?? null });
  }
}

// ---------- the table ----------
let failed = false;
const fail = (what: string): void => { failed = true; console.error(`DIFFERENT: ${what}`); };
const upstream = new Map(real.parseOperators().map((o) => [o.operator.toLowerCase(), o]));
for (const [id, row] of Object.entries(COGULATOR_OPERATORS)) {
  const u = upstream.get(id);
  if (u === undefined || u.operator !== row.name || u.resource !== row.resource || u.time !== row.ms) fail(`operator ${row.name}: ours ${row.resource} ${row.ms}, Cogulator's ${u ? `${u.resource} ${u.time}` : 'missing'}`);
}
console.log(`operator table: ${Object.keys(COGULATOR_OPERATORS).length} rows compared with Cogulator's ${upstream.size} at ${COGULATOR_COMMIT.slice(0, 7)}`);

// ---------- run ----------
const round = (n: number): number => Math.round(n * 1000) / 1000;
const mapping = new Map<CogulatorOperatorId, string>();
const results = cases.map((c) => {
  const model = cogulatorModel(c.path, c.preset, c.ctx);
  const b = timeCogulator(c.path, c.preset, c.ctx);
  const a = timeKlm(c.path, c.preset, c.ctx);
  const deterministic = isDeepStrictEqual(b, timeCogulator(c.path, c.preset, c.ctx));
  if (!deterministic) fail(`${c.name}: two runs of engine B differ`);
  const matchesStored = c.storedB === null ? null : isDeepStrictEqual(c.storedB, b);
  if (matchesStored === false) fail(`${c.name}: engine B is not the stored timings.B`);

  // The real processor on the same text.
  const profile = real.profileModel({ source: model.map((l) => l.text).join('\n') });
  const written = model.filter((l) => l.operator !== null);
  let agrees = profile.errors.length === 0 && profile.steps.length === written.length;
  for (const e of profile.errors) fail(`${c.name}: Cogulator refuses line ${e.lineNo} (${e.type}): ${model[e.lineNo]?.text}`);
  for (const st of profile.steps) {
    const line = model[st.lineNo];
    if (line === undefined || line.operator !== st.operator.toLowerCase() || line.ms !== st.time) {
      agrees = false;
      fail(`${c.name}: line ${st.lineNo} "${line?.text}": ours ${line?.operator} ${line?.ms} ms, Cogulator's ${st.operator} ${st.time} ms`);
    }
  }
  if (profile.totalTaskTime !== Math.round(b.seconds * 1000)) { agrees = false; fail(`${c.name}: Cogulator's task time ${profile.totalTaskTime} ms, engine B ${b.seconds} s`); }
  for (const l of written) mapping.set(l.operator as CogulatorOperatorId, COGULATOR_OP_MAP[l.operator as CogulatorOperatorId]);

  const perStep = c.path.steps.map((s, i) => ({
    step: i, action: s.action.type, blocked: s.blocked, segment: s.segment,
    A: round(a.operators.filter((o) => o.step === i).reduce((n, o) => n + o.seconds, 0)),
    B: round(b.operators.filter((o) => o.step === i).reduce((n, o) => n + o.seconds, 0)),
  }));
  console.log(`\n== ${c.name}: ${c.path.steps.length} steps, ${written.length} operators`);
  console.log(`A ${round(a.seconds)} ${timingLabel(a, c.presetName)}`);
  console.log(`B ${round(b.seconds)} ${timingLabel(b, c.presetName)}   B - A ${round(b.seconds - a.seconds)}   B / A ${a.seconds > 0 ? round(b.seconds / a.seconds) : 'n/a'}`);
  for (const p of perStep) console.log(`  step ${p.step} ${p.action}${p.blocked ? ' (blocked)' : ''} seg ${p.segment}: A ${p.A}  B ${p.B}`);
  console.log(`Cogulator agrees line by line and in total: ${agrees} (${profile.totalTaskTime} ms); deterministic ${deterministic}${matchesStored === null ? '' : `; equals stored timings.B ${matchesStored}`}`);
  return {
    name: c.name, preset: c.presetName, steps: c.path.steps.length, model: model.map((l) => l.text),
    A: { seconds: a.seconds, version: a.version }, B: { seconds: b.seconds, version: b.version, operators: b.operators },
    cogulatorTotalMs: profile.totalTaskTime, cogulatorAgrees: agrees, perStep, deterministic, matchesStored,
  };
});

if (cases.length > 0 && args.length === 0) console.log(`\nThe Cogulator model of "${cases[0].name}":\n${results[0].model.join('\n')}`);
console.log('\nCogulator operator -> C5 op');
const table = [...mapping].map(([operator, c5]) => ({ operator: COGULATOR_OPERATORS[operator].name, ms: COGULATOR_OPERATORS[operator].ms, perCharacter: COGULATOR_OPERATORS[operator].perCharacter, c5, native: !['look', 'cognitive_processor'].includes(operator) }));
for (const r of table) console.log(`  ${r.operator.padEnd(20)} ${r.c5}${r.native ? '' : '   (no C5 counterpart: M, named in the note)'}`);
console.log(`\nbrowser/Electron globals Cogulator touched while profiling: ${touched.length === 0 ? 'none (no shim)' : touched.join(', ')}`);
if (touched.length > 0) fail('Cogulator needed a browser or Electron global');

// ---------- cost of engine B ----------
let costMsPer10Steps: number | null = null;
if (cases.length > 0) {
  const c = cases[0];
  const ten: FlowPath = { ...c.path, seams: [], steps: Array.from({ length: 10 }, (_, i) => ({ ...c.path.steps[i % c.path.steps.length], segment: 0 })) };
  const runs = 2000;
  for (let i = 0; i < 200; i++) timeCogulator(ten, c.preset, c.ctx);
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < runs; i++) timeCogulator(ten, c.preset, c.ctx);
  costMsPer10Steps = Number(process.hrtime.bigint() - t0) / 1e6 / runs;
  console.log(`engine B on a 10-step flow: ${costMsPer10Steps.toFixed(4)} ms a run (${runs} runs, this machine, now)`);
}

if (outPath !== null) {
  writeFileSync(outPath, `${JSON.stringify({ cogulatorCommit: COGULATOR_COMMIT, version: ENGINE_B_VERSION, node: process.version, globalsTouched: touched, shimLines: 0, costMsPer10Steps, mapping: table, results }, null, 2)}\n`);
  console.log(`wrote ${outPath}`);
}
if (failed) { console.error('\nFAILED: engine B and Cogulator differ, see above'); process.exitCode = 1; } else console.log('\nOK: engine B equals Cogulator on every model');
