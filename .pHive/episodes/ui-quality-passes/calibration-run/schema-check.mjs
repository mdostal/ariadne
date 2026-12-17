// Record of story calibration-run (AC1 and the rubric review criterion): loads rubric.yaml and both personas through
// the pinned SimMan judge's own loaders (no provider, no key), checks every seeded entry's criterion is asked, and
// builds the prompt of each desktop findability pair. Run:
//   scripts/env.sh node .pHive/episodes/ui-quality-passes/calibration-run/schema-check.mjs <simman worktree at the pin> <this checkout>
// Loads the rubric and personas through the pinned SimMan judge's own loaders (no provider, no key), selects the
// criteria of every set entry, and builds the prompt of each findability pair to show the task reaches it.
import { readFileSync } from 'node:fs';
const [simman, repo] = process.argv.slice(2);
const J = await import(`${simman}/engine/judge.mjs`);
const yaml = { parse: (await import(`${simman}/node_modules/js-yaml/dist/js-yaml.mjs`)).load };
const r = J.loadRubricFile(`${repo}/scenarios/ui-quality/rubric.yaml`);
const pd = J.loadPersonaFile(`${repo}/scenarios/ui-quality/personas/desktop-operator.yaml`);
const pp = J.loadPersonaFile(`${repo}/scenarios/ui-quality/personas/phone-check-in.yaml`);
console.log('loaded: rubric', r.hash ?? '', 'personas', pd.persona.id, pp.persona.id);
const set = yaml.parse(readFileSync(`${repo}/scenarios/ui-quality/calibration/set.yaml`, 'utf8'));
const bySize = { desktop: pd.persona, phone: pp.persona };
let bad = 0;
const crit = {};
for (const e of set.entries) {
  const persona = bySize[e.size];
  const c = J.selectCriteria(r.rubric, { view: e.view, pageState: e.page_state, personaId: persona.id, kind: 'single', context: { size: e.size, scroll_stop: 0 } });
  const ids = c.map((x) => x.id);
  crit[e.id] = ids;
  if (e.expect && !ids.includes(e.expect.criterion)) { bad++; console.log('MISSING', e.id, e.expect.criterion, ids.join(',')); }
}
console.log('entries', set.entries.length, 'expect criterion asked for every seeded entry:', bad === 0);
for (const [a, b] of [['cal-13', 'cal-50'], ['cal-14', 'cal-32'], ['cal-15', 'cal-54'], ['cal-16', 'cal-31']]) {
  const e = set.entries.find((x) => x.id === a);
  const p = J.buildPrompt({ rubric: r.rubric, persona: pd.persona, criteria: J.selectCriteria(r.rubric, { view: e.view, pageState: e.page_state, personaId: pd.persona.id, kind: 'single', context: {} }), view: e.view, context: { size: 'desktop', scroll_stop: 0 } });
  const task = pd.persona.tasks?.[e.view] ?? null;
  console.log(`pair ${a}/${b} view ${e.view}: task ${task === null ? 'NONE' : 'present'}; in prompt: ${task !== null && p.includes(task)}; findability asked: ${crit[a].includes('findability')}`);
}
