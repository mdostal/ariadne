// The landed rubric (C2) and personas (C3) through SimMan's own judge loader and prompt builder (story
// simman-pr5-judge-stored-image; the rubric review routed these checks to it). SimMan holds the schema; the content
// stays here and is never copied into SimMan. No provider call: the loader and the prompt builder are pure.
//
// The SimMan checkout is UIQ_SIMMAN_WT when set, else the pinned worktree /pantheon/code/worktrees/simman/pin-<first 7 of the pin>.
// A pin from before PR 5 (no loadRubricFile) skips the file with a reason.
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HOST_ROOT } from './helpers/host-root.ts';

const REPO = resolve(fileURLToPath(import.meta.url), '..', '..');
const UIQ = join(REPO, 'scenarios', 'ui-quality');
const RUBRIC = join(UIQ, 'rubric.yaml');
const PERSONAS = { 'desktop-operator': join(UIQ, 'personas', 'desktop-operator.yaml'), 'phone-check-in': join(UIQ, 'personas', 'phone-check-in.yaml') };
const pin = readFileSync(join(UIQ, 'simman.pin'), 'utf8').trim();
const WT = process.env.UIQ_SIMMAN_WT ? resolve(process.env.UIQ_SIMMAN_WT) : join(HOST_ROOT, 'code/worktrees/simman', `pin-${pin.slice(0, 7)}`);
const JUDGE = join(WT, 'engine', 'judge.mjs');

type Judge = Record<string, (...a: never[]) => unknown> & Record<string, unknown>;
let judge: Judge | null = null;
let why = '';
if (!existsSync(JUDGE)) why = `no SimMan judge at ${WT}`;
else {
  const m = (await import(pathToFileURL(JUDGE).href)) as Judge;
  if (typeof m.loadRubricFile !== 'function' || typeof m.selectCriteria !== 'function') why = `the SimMan at ${WT} has no C2/C3 loader (a pin before PR 5)`;
  else judge = m;
}

const DIR = mkdtempSync(join(tmpdir(), 'uiq-judge-loader-'));
after(() => rmSync(DIR, { recursive: true, force: true }));

interface Rubric { criteria: { id: string; stops: string; needs: string[] }[]; severity: Record<string, string>; applicability: Record<string, Record<string, Record<string, string[]>>> }
interface Persona { id: string; tasks: Record<string, string> }
const call = <T>(name: string, ...args: unknown[]): T => (judge?.[name] as unknown as (...a: unknown[]) => T)(...args);

describe('the landed rubric and personas through SimMan\'s judge loader', { skip: judge === null ? why : false }, () => {
  test('rubric.yaml and both personas load with the schema SimMan owns', () => {
    const { rubric, sha256 } = call<{ rubric: Rubric; sha256: string }>('loadRubricFile', RUBRIC);
    assert.match(sha256, /^[0-9a-f]{64}$/);
    assert.deepEqual(Object.keys(rubric.severity), ['blocker', 'major', 'minor']);
    assert.ok(rubric.criteria.length === 7);
    for (const [id, file] of Object.entries(PERSONAS)) {
      const { persona } = call<{ persona: Persona }>('loadPersonaFile', file);
      assert.equal(persona.id, id);
      assert.ok(Object.keys(persona.tasks).length > 0);
    }
  });

  test('every applicability row builds a prompt whose header carries the persona\'s task for the view (or says it has none) and the severity definitions', () => {
    const { rubric } = call<{ rubric: Rubric }>('loadRubricFile', RUBRIC);
    const personas = Object.fromEntries(Object.entries(PERSONAS).map(([id, f]) => [id, call<{ persona: Persona }>('loadPersonaFile', f).persona]));
    let rows = 0;
    for (const [view, states] of Object.entries(rubric.applicability)) {
      for (const [state, byPersona] of Object.entries(states)) {
        for (const [pid, list] of Object.entries(byPersona)) {
          const persona = personas[pid];
          assert.ok(persona, `${view}.${state}: persona ${pid} has no file`);
          // The rubric's own rule: findability only where the persona has a task for the view.
          if (list.includes('findability')) assert.ok(persona.tasks[view], `${view}.${state}.${pid}: findability without a task`);
          const criteria = call<{ id: string }[]>('selectCriteria', rubric, { view, pageState: state, personaId: pid, kind: 'single', context: { scroll_stop: 0 } });
          assert.deepEqual(criteria.map((c) => c.id).sort(), [...list].sort(), `${view}.${state}.${pid}`);
          const prompt = call<string>('buildPrompt', { rubric, persona, criteria, view, context: { size: 'desktop', scroll_stop: 0 } });
          const task = persona.tasks[view];
          if (task) assert.ok(prompt.includes(`Task on this screen: ${task}`), `${view}.${pid}: the task is missing`);
          else assert.ok(prompt.includes('this user has no task on this view'), `${view}.${pid}: the no-task line is missing`);
          for (const [sev, def] of Object.entries(rubric.severity)) assert.ok(prompt.includes(`- ${sev}: ${def}`), `${view}.${pid}: severity ${sev}`);
          rows++;
        }
      }
    }
    assert.ok(rows >= 100, `${rows} rows`);
  });

  test('[SEC MOD-9] with the landed files, a context that differs only outside size, scroll_stop and condition gives the same prompt', () => {
    const { rubric } = call<{ rubric: Rubric }>('loadRubricFile', RUBRIC);
    const { persona } = call<{ persona: Persona }>('loadPersonaFile', PERSONAS['phone-check-in']);
    const criteria = call<unknown[]>('selectCriteria', rubric, { view: 'home', pageState: 'loaded', personaId: 'phone-check-in', kind: 'single', context: {} });
    const a = call<string>('buildPrompt', { rubric, persona, criteria, view: 'home', context: { size: 'phone', scroll_stop: 0, condition: 'light', build_sha: 'a'.repeat(40) } });
    const b = call<string>('buildPrompt', { rubric, persona, criteria, view: 'home', context: { size: 'phone', scroll_stop: 0, condition: 'light', build_sha: 'b'.repeat(40), seed: 'x' } });
    assert.equal(a, b);
    assert.ok(!a.includes('a'.repeat(40)));
  });

  const broken: [string, string, (t: string) => string, RegExp][] = [
    ['rubric', 'no schema key', (t) => t.replace(/^schema: 1\n/m, ''), /rubric: schema is required/],
    ['rubric', 'an unknown severity value', (t) => t.replace('  minor: "evidence for a 4"\n', '  minor: "evidence for a 4"\n  critical: "evidence for a 0"\n'), /rubric severity: unknown severity value "critical"/],
    ['rubric', 'an unknown criterion id in applicability', (t) => t.replace('desktop-operator: [findability, hierarchy-density, cleanliness, readability]', 'desktop-operator: [findability, tidiness]'), /applicability\.home\.loaded\.desktop-operator: unknown criterion id "tidiness"/],
    ['desktop-operator', 'no schema key', (t) => t.replace(/^schema: 1\n/m, ''), /persona: schema is required/],
    ['desktop-operator', 'a tasks value that is a list', (t) => t.replace(/^tasks:\n( {2}.*\n)+/m, 'tasks:\n  - "Find the crawl set that needs attention and open it"\n'), /persona: tasks must be a mapping of view ids/],
    ['phone-check-in', 'a tasks value that is one sentence', (t) => t.replace(/^tasks:\n( {2}.*\n)+/m, 'tasks: "Check on a crawl"\n'), /persona: tasks must be a mapping of view ids/],
  ];
  for (const [which, what, edit, want] of broken) {
    test(`a copy of ${which === 'rubric' ? 'rubric.yaml' : `personas/${which}.yaml`} with ${what} is refused, naming the file and the field`, () => {
      const src = which === 'rubric' ? RUBRIC : PERSONAS[which as keyof typeof PERSONAS];
      const text = edit(readFileSync(src, 'utf8'));
      assert.notEqual(text, readFileSync(src, 'utf8'), 'the edit changed nothing');
      const f = join(DIR, `${which}-${broken.findIndex((b) => b[1] === what && b[0] === which)}.yaml`);
      writeFileSync(f, text);
      assert.throws(() => call(which === 'rubric' ? 'loadRubricFile' : 'loadPersonaFile', f), (e: Error) => e.message.startsWith(`${f}: `) && want.test(e.message));
    });
  }
});
