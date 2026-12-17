// Test record of story rubric-core-two-personas: the content checks of its acceptance criteria 1 to 10,
// derived from specs/rubric-core-two-personas.feature. Kept with the story's records so a reviewer can
// re-run it. Reads YAML only through readYaml of scripts/ui-quality/manifest.ts. Makes no model call.
//
//   scripts/env.sh node --import tsx .pHive/episodes/ui-quality-passes/rubric-core-two-personas/check-content.ts
//
// Prints one line per check, PASS or FAIL, and exits 1 if any check fails.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MANIFEST_DIR, REPO_ROOT, VIEW_IDS, loadSizes, loadViews, readYaml } from '../../../../scripts/ui-quality/manifest.ts';

type Obj = Record<string, unknown>;
const isMap = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
let failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}
const sameSet = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((x) => b.includes(x));
const keysOf = (m: Obj) => Object.keys(m);
const oneSentence = (s: string) => !/[\r\n]/.test(s) && !/[.?!]\s+\S/.test(s);

const IDS = ['clarity', 'findability', 'hierarchy-density', 'cleanliness', 'readability', 'touch-comfort', 'feedback-recovery'];
const PERSONAS = ['desktop-operator', 'phone-check-in'];
const NOTE_PHRASE = 'do not estimate pixel sizes or contrast ratios; judge truncation, wrapping, crowding and reach';

const rubric = readYaml(join(MANIFEST_DIR, 'rubric.yaml')) as Obj;
const views = loadViews();
const sizes = loadSizes();
const viewById = new Map(views.map((v) => [v.id, v]));

// AC1: top level and criteria fields.
check('AC1 rubric top-level keys', sameSet(keysOf(rubric), ['schema', 'scale', 'criteria', 'severity', 'conditions', 'applicability']), keysOf(rubric).join(','));
check('AC1 schema is 1', rubric.schema === 1);
const scale = rubric.scale as Obj;
check('AC1 scale is { min: 1, max: 5 }', isMap(scale) && sameSet(keysOf(scale), ['min', 'max']) && scale.min === 1 && scale.max === 5);
const criteria = rubric.criteria as Obj[];
check('AC1 exactly seven criteria with the fixed ids, once each', Array.isArray(criteria) && criteria.length === 7 && sameSet(criteria.map((c) => c.id), IDS), criteria.map((c) => c.id).join(','));
const byId = Object.fromEntries(criteria.map((c) => [c.id as string, c]));
for (const c of criteria) {
  check(`AC1 ${c.id}: keys id, question, note, needs, stops, anchors`, sameSet(keysOf(c), ['id', 'question', 'note', 'needs', 'stops', 'anchors']), keysOf(c).join(','));
  const q = c.question;
  check(`AC1 ${c.id}: question is one sentence on one line, naming no persona`,
    typeof q === 'string' && oneSentence(q) && /\?$/.test(q) && !PERSONAS.some((p) => q.includes(p)), String(q));
  check(`AC1 ${c.id}: note is text`, typeof c.note === 'string' && c.note.trim() !== '');
  check(`AC1 ${c.id}: anchors have keys 1, 3, 5 only`, isMap(c.anchors) && sameSet(keysOf(c.anchors), ['1', '3', '5']));
}

// AC2: the 21 anchors against design section 3.2, character for character.
const design = readFileSync(join(REPO_ROOT, '.pHive', 'epics', 'ui-quality-passes', 'docs', 'design-discussion.md'), 'utf8').split('\n');
const start = design.findIndex((l) => l.startsWith('### 3.2 '));
const end = design.findIndex((l, i) => i > start && l.startsWith('### '));
const rows = design.slice(start, end).filter((l) => l.startsWith('| ')).slice(1) // the header row
  .filter((l) => !/^\|[-| ]+\|$/.test(l));
const table: Record<string, string[]> = {};
for (const r of rows) {
  const cells = r.split('|').slice(1, -1).map((s) => s.trim());
  const id = cells[0].replace(/\s*\(.*\)$/, '').toLowerCase().replace(/ and /g, '-').replace(/ /g, '-');
  table[id] = cells.slice(1);
}
check('AC2 design table section 3.2 has the seven criteria', sameSet(Object.keys(table), IDS), Object.keys(table).join(','));
let identical = 0;
for (const id of IDS) {
  const a = (byId[id]?.anchors ?? {}) as Obj;
  ['1', '3', '5'].forEach((k, i) => {
    const ok = a[k] === table[id]?.[i];
    if (ok) identical++;
    check(`AC2 ${id} anchor ${k} identical to the design cell`, ok, ok ? JSON.stringify(a[k]) : `rubric ${JSON.stringify(a[k])} vs design ${JSON.stringify(table[id]?.[i])}`);
  });
}
check('AC2 all 21 anchor strings identical', identical === 21, `${identical} of 21`);

// AC3: needs and stops.
for (const c of criteria) {
  check(`AC3 ${c.id}: needs values in {single-image, before-after, state-page}`, Array.isArray(c.needs) && c.needs.length > 0 && c.needs.every((n) => ['single-image', 'before-after', 'state-page'].includes(n as string)), JSON.stringify(c.needs));
  check(`AC3 ${c.id}: stops is first or all`, c.stops === 'first' || c.stops === 'all', String(c.stops));
}
for (const id of ['clarity', 'findability', 'hierarchy-density']) check(`AC3 ${id} has stops: first`, byId[id].stops === 'first');
for (const id of ['cleanliness', 'readability', 'touch-comfort', 'feedback-recovery']) check(`AC3 ${id} has stops: all`, byId[id].stops === 'all');
check('AC3 feedback-recovery needs [before-after, state-page]', JSON.stringify(byId['feedback-recovery'].needs) === '["before-after","state-page"]');
for (const id of IDS.filter((i) => i !== 'feedback-recovery')) check(`AC3 ${id} needs [single-image]`, JSON.stringify(byId[id].needs) === '["single-image"]');

// AC4: notes.
for (const id of ['readability', 'touch-comfort']) check(`AC4 ${id} note holds "${NOTE_PHRASE}"`, String(byId[id].note).includes(NOTE_PHRASE), String(byId[id].note));
check('AC4 cleanliness note says to judge as if all text were placeholder', /judge as if all text were placeholder/i.test(String(byId.cleanliness.note)), String(byId.cleanliness.note));
check('AC4 findability note starts "Judge the first screen only."', String(byId.findability.note).startsWith('Judge the first screen only.'));

// AC5: severity, and no pass line.
const sev = rubric.severity as Obj;
check('AC5 severity is exactly blocker, major, minor with the three definitions',
  isMap(sev) && sameSet(keysOf(sev), ['blocker', 'major', 'minor']) && sev.blocker === 'evidence for a 1' && sev.major === 'evidence for a 2 or 3' && sev.minor === 'evidence for a 4', JSON.stringify(sev));
const uncommented = readFileSync(join(MANIFEST_DIR, 'rubric.yaml'), 'utf8').split('\n').filter((l) => !l.trimStart().startsWith('#')).join('\n');
check('AC5 no pass line: no threshold, pass, minimum or gate key in the rubric', !/^\s*(threshold|pass|pass_line|min_score|minimum|gate)\s*:/m.test(uncommented));

// AC6: personas.
const personas: Record<string, Obj> = {};
for (const [id, size, device] of [['desktop-operator', 'desktop', '1440x900'], ['phone-check-in', 'phone', '390x844@2,touch']] as const) {
  const p = readYaml(join(MANIFEST_DIR, 'personas', `${id}.yaml`)) as Obj;
  personas[id] = p;
  check(`AC6 ${id}: exactly the C3 keys (no condition, no other key)`, sameSet(keysOf(p), ['schema', 'id', 'who', 'knowledge', 'goal', 'tasks', 'size', 'device', 'point_of_view', 'storage_state']), keysOf(p).join(','));
  check(`AC6 ${id}: schema 1, id, who`, p.schema === 1 && p.id === id && typeof p.who === 'string' && p.who.trim() !== '');
  check(`AC6 ${id}: knowledge is returning`, p.knowledge === 'returning');
  check(`AC6 ${id}: goal is one sentence on one line`, typeof p.goal === 'string' && oneSentence(p.goal), String(p.goal));
  const tasks = p.tasks as Obj;
  check(`AC6 ${id}: tasks keyed by view id, one sentence each`, isMap(tasks) && keysOf(tasks).length > 0 &&
    keysOf(tasks).every((v) => (VIEW_IDS as readonly string[]).includes(v)) &&
    Object.values(tasks).every((t) => typeof t === 'string' && oneSentence(t)), keysOf(tasks).join(','));
  check(`AC6 ${id}: size ${size} is an id of sizes.yaml`, p.size === size && size in sizes);
  const m = String(p.device).match(/^(\d+)x(\d+)(?:@(\d+(?:\.\d+)?))?(?:,(touch))?$/);
  const s = sizes[size];
  check(`AC6 ${id}: device "${device}" agrees with size ${size}`, p.device === device && !!m && Number(m[1]) === s.width && Number(m[2]) === s.height &&
    (m[3] === undefined ? 1 : Number(m[3])) === s.scale && (m[4] === 'touch') === s.touch, JSON.stringify(s));
  check(`AC6 ${id}: point_of_view is text, storage_state is null`, typeof p.point_of_view === 'string' && p.point_of_view.trim() !== '' && p.storage_state === null);
}

// AC7 to AC10: applicability.
const app = rubric.applicability as Obj;
const allowed: Record<string, string[]> = {
  'desktop-operator': ['findability', 'hierarchy-density', 'cleanliness', 'readability'],
  'phone-check-in': ['findability', 'hierarchy-density', 'cleanliness', 'readability', 'touch-comfort'],
};
let shapeOk = isMap(app);
const bad: string[] = [];
let cells = 0;
for (const [view, states] of Object.entries(app ?? {})) {
  const entry = viewById.get(view);
  if (!entry) { bad.push(`unknown view ${view}`); continue; }
  if (!isMap(states)) { shapeOk = false; continue; }
  for (const [state, row] of Object.entries(states)) {
    if (!(state in entry.page_states)) bad.push(`${view}.${state} is not in its C1 entry`);
    if (!isMap(row)) { shapeOk = false; continue; }
    for (const [persona, list] of Object.entries(row)) {
      if (!PERSONAS.includes(persona)) { bad.push(`${view}.${state}: persona ${persona}`); continue; }
      if (!Array.isArray(list) || list.length === 0 || new Set(list).size !== list.length) { bad.push(`${view}.${state}.${persona}: empty or repeated list`); continue; }
      for (const c of list) if (!allowed[persona].includes(c as string)) bad.push(`${view}.${state}.${persona}: ${String(c)}`);
      cells += list.length;
    }
  }
}
const missing: string[] = [];
for (const v of views) for (const state of Object.keys(v.page_states)) for (const persona of PERSONAS) {
  const row = (app?.[v.id] as Obj | undefined)?.[state] as Obj | undefined;
  if (!row?.[persona]) missing.push(`${v.id}.${state}.${persona}`);
}
check('AC7 keyed view -> page state -> persona -> list of criteria', shapeOk);
check('AC7 every view id is one of C1\'s 18, every page state one its entry lists, only the two personas, only the allowed criteria (touch-comfort on the phone only)', bad.length === 0, bad.join('; '));
check('AC7 every page state has a row for both personas except job.running (clock restamped, never captured)',
  JSON.stringify(missing) === JSON.stringify(['job.running.desktop-operator', 'job.running.phone-check-in']), missing.join(','));

const findErr: string[] = [];
for (const persona of PERSONAS) {
  const tasks = personas[persona].tasks as Obj;
  for (const [view, states] of Object.entries(app)) for (const [state, row] of Object.entries(states as Obj)) {
    const list = ((row as Obj)[persona] ?? []) as string[];
    if (list.includes('findability') && !(view in tasks)) findErr.push(`${view}.${state}.${persona} has findability but no task`);
  }
}
check('AC8 no findability without a task, and every findability entry has a task in the persona file', findErr.length === 0, findErr.join('; '));
const unused: string[] = [];
for (const persona of PERSONAS) for (const view of Object.keys(personas[persona].tasks as Obj)) {
  const any = Object.values((app[view] ?? {}) as Obj).some((row) => (((row as Obj)[persona] ?? []) as string[]).includes('findability'));
  if (!any) unused.push(`${persona}:${view}`);
}
check('AC8 (consistency) every task has at least one findability entry', unused.length === 0, unused.join(','));

for (const view of ['viewer-graph', 'viewer-table', 'guide-card']) {
  const states = app[view] as Obj;
  const ok = isMap(states) && Object.values(states).every((row) =>
    sameSet(keysOf(row as Obj), PERSONAS) &&
    JSON.stringify((row as Obj)['desktop-operator']) === '["cleanliness","readability"]' &&
    JSON.stringify((row as Obj)['phone-check-in']) === '["cleanliness","readability","touch-comfort"]');
  check(`AC9 ${view}: desktop cleanliness+readability, phone cleanliness+readability+touch-comfort`, ok);
}

const flat = JSON.stringify(app);
check('AC10 clarity and feedback-recovery appear in no row', !flat.includes('"clarity"') && !flat.includes('"feedback-recovery"'));
check('AC10 conditions is an empty map (no dark entry)', isMap(rubric.conditions) && keysOf(rubric.conditions as Obj).length === 0);

console.log(`\napplicable cells: ${cells} (view x page state x persona x criterion)`);
console.log(failed === 0 ? 'ALL CHECKS PASS' : `${failed} CHECK(S) FAILED`);
process.exit(failed === 0 ? 0 : 1);
