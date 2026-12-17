// Code against the calibration set (story code-calibration): scripts/ui-quality/code-calibration.ts. The counting is
// checked on made-up results, the section on the committed ones, and the measuring on small local pages in a real
// browser (a loopback server; no sandbox instance, no model, no key). The live run over the 52 pages is the story's
// test record; its results are committed, and the section of docs/ui-quality/calibration.md must be what they give.
// Every file this test writes is under a temporary folder below the host root (the lane's TMPDIR).
// Spec: .pHive/epics/ui-quality-passes/specs/code-calibration.feature
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import {
  checkPage, CODE_KINDS, countFindings, DOC_REL, EXIT, judgeRowOf, KIND_CHECKS, main, outcomeOf, placeSection, readResults, RECORD_REL,
  renderPage, renderSection, resultsJson, runFilesOf, sectionIn, SECTION_BEGIN, SECTION_END, tally,
  type Deps, type FindingCount, type ImageResult, type Measured, type PageRender,
} from '../scripts/ui-quality/code-calibration.ts';
import { DEFECT_IDS, loadSet, SET_REL, type DefectId, type InstanceState, type Job, type PwLaunch } from '../scripts/ui-quality/make-calibration.ts';
import { CHECKS } from '../src/quality/rules.ts';
import { HOST_SCRATCH, HOST_SHARED, underRoot } from './helpers/host-root.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const at = (rel: string): string => join(REPO, rel);
const SET_TEXT = readFileSync(at(SET_REL), 'utf8');
const set = loadSet(at(SET_REL));

assert.ok(underRoot(resolve(tmpdir())), 'host rule: run tests via scripts/env.sh');
const BASE = mkdtempSync(join(tmpdir(), 'ariadne-code-calibration-'));
after(() => rmSync(BASE, { recursive: true, force: true }));

const f = (check: FindingCount['check'], cls: FindingCount['class'], severity: FindingCount['severity'], count = 1): FindingCount => ({ check, class: cls, severity, count });
let n = 0;
const seeded = (defect: DefectId, findings: FindingCount[], o: Partial<ImageResult> = {}): ImageResult => ({
  id: `cal-${String(++n).padStart(2, '0')}`, kind: 'seeded', size: 'desktop', view: 'home', page_state: 'loaded', defect,
  planter: { ok: true, detail: 'held' }, findings, unplanted: [], alarms: [], ...o,
});
const clean = (findings: FindingCount[]): ImageResult => ({ ...seeded('clipped-text', findings), kind: 'clean', defect: null, planter: null, unplanted: null });

// ------------------------------------------------------------------------------------------ counting

describe('counting', () => {
  const MAJOR = f('clipped-text', 'decisive', 'major', 3);

  test('every kind names real checks; the five code-decided kinds leave out overlap and primary control removed', () => {
    assert.deepEqual(Object.keys(KIND_CHECKS).sort(), [...DEFECT_IDS].sort());
    for (const c of Object.values(KIND_CHECKS).flat()) assert.ok((CHECKS as readonly string[]).includes(c), c);
    assert.deepEqual(DEFECT_IDS.filter((d) => !CODE_KINDS.includes(d)), ['overlapping-controls', 'primary-control-removed']);
  });

  test('countFindings groups by check, class and severity in a fixed order, whatever the input order', () => {
    const list = [f('target-size', 'decisive', 'minor'), f('contrast', 'decisive', 'major'), f('target-size', 'decisive', 'major'), f('contrast', 'decisive', 'major')];
    const want = [f('contrast', 'decisive', 'major', 2), f('target-size', 'decisive', 'major'), f('target-size', 'decisive', 'minor')];
    assert.deepEqual(countFindings(list), want);
    assert.deepEqual(countFindings([...list].reverse()), want);
  });

  test('caught: decisive wins over a flag; a flag alone is a flag; a finding of another check is a miss', () => {
    const flag = f('edge-overflow', 'judge-confirms', 'minor');
    assert.equal(outcomeOf(seeded('sideways-overflow', [f('page-overflow', 'decisive', 'major'), flag])), 'decisive');
    assert.equal(outcomeOf(seeded('sideways-overflow', [flag])), 'flag');
    assert.equal(outcomeOf(seeded('sideways-overflow', [MAJOR])), 'missed');
    assert.equal(outcomeOf(seeded('overlapping-controls', [f('fixed-overlay', 'judge-confirms', 'minor')])), 'flag');
    assert.throws(() => outcomeOf(clean([])), /not a seeded image/);
  });

  test('primary control removed is never caught or missed, and is outside the caught fraction', () => {
    const r = seeded('primary-control-removed', [MAJOR]);
    assert.equal(outcomeOf(r), 'not-decidable');
    const t = tally([r, seeded('clipped-text', [MAJOR])]);
    const row = t.kinds.find((k) => k.defect === 'primary-control-removed');
    assert.deepEqual([row?.seeded, row?.decisive, row?.flag, row?.missed], [1, 0, 0, 0]);
    assert.equal(t.code.seeded, 1);
    assert.equal(t.code.fraction, 1);
  });

  test('an image whose planter check failed is listed and in no count', () => {
    const bad = seeded('clipped-text', [], { planter: { ok: false, detail: '1 of 9 text elements cut' }, unplanted: null });
    const t = tally([bad, seeded('clipped-text', [MAJOR]), seeded('clipped-text', [])]);
    const row = t.kinds[0];
    assert.deepEqual([row?.defect, row?.seeded, row?.decisive, row?.missed, row?.not_counted], ['clipped-text', 2, 1, 1, [bad.id]]);
    assert.equal(t.code.fraction, 0.5);
  });

  test('the fraction counts decisive catches only, over the five kinds; flags of the other kinds do not enter it', () => {
    const t = tally([
      seeded('clipped-text', [MAJOR]), seeded('low-contrast', [f('contrast-review', 'judge-confirms', 'minor')]), seeded('small-targets', []),
      seeded('chrome-fills-first-screen', [f('chrome-share', 'decisive', 'major')]), seeded('overlapping-controls', [f('overlap', 'judge-confirms', 'minor')]),
    ]);
    assert.deepEqual([t.code.seeded, t.code.decisive, t.code.flag, t.code.missed, t.code.fraction], [4, 2, 1, 1, 0.5]);
    assert.equal(tally([]).code.fraction, null);
  });

  test('a decisive finding the page always had is told from one the defect added', () => {
    const big = f('target-size', 'decisive', 'major', 5);
    const before = f('target-size', 'decisive', 'major', 2);
    const [same, more, fresh] = [seeded('small-targets', [before], { unplanted: [before] }), seeded('small-targets', [big], { unplanted: [before] }), seeded('small-targets', [big])];
    const { already, added } = tally([same, more, fresh]).code;
    assert.deepEqual(already, [same.id, more.id]);
    assert.deepEqual(added, [more.id, fresh.id]);
  });

  test('false alarm: a decisive major finding on a clean image, once per image and under each check', () => {
    const two = clean([f('target-size', 'decisive', 'major', 2), f('chrome-share', 'decisive', 'major')]);
    const one = clean([f('target-size', 'decisive', 'major')]);
    const none = clean([f('target-size', 'decisive', 'minor', 9), f('heavy-screen', 'decisive', 'info'), f('overlap', 'judge-confirms', 'minor')]);
    const t = tally([two, one, none, seeded('low-contrast', [f('contrast', 'decisive', 'major')])]);
    assert.equal(t.clean, 3);
    assert.deepEqual(t.false_alarms, [two.id, one.id]);
    assert.deepEqual(t.false_alarms_by_check, [
      { check: 'chrome-share', images: [two.id], findings: 1 }, { check: 'target-size', images: [two.id, one.id], findings: 3 },
    ]);
  });
});

// ------------------------------------------------------------------------------------------ the section

describe('the section of calibration.md', () => {
  const doc = readFileSync(at(DOC_REL), 'utf8');
  const record = readFileSync(at(RECORD_REL), 'utf8');
  const results = readResults(record, set, SET_TEXT);
  const judge = judgeRowOf(doc);

  test('the committed section is exactly what the committed results give, after section 13, and is stable when written again', () => {
    const section = renderSection(results, judge);
    assert.equal(sectionIn(doc), section);
    assert.equal(renderSection(readResults(record, set, SET_TEXT), judgeRowOf(doc)), section, 'the same results give the same bytes');
    assert.equal(placeSection(doc, section), doc);
    assert.ok(doc.indexOf('\n## 13. Evidence') < doc.indexOf(SECTION_BEGIN) && doc.endsWith(`${SECTION_END}\n`));
    assert.equal(resultsJson(results), record, 'the record is a results.json as the script writes it');
  });

  test('the results are of every seeded and clean entry, on the set\'s seed and build', () => {
    assert.equal(results.images.filter((i) => i.kind === 'seeded').length, 30);
    assert.equal(results.images.filter((i) => i.kind === 'clean').length, 22);
    assert.deepEqual([results.seed_id, results.build_sha], [set.seed_id, set.build_sha]);
    for (const i of results.images) assert.equal(i.alarms.length, i.kind === 'clean' ? i.findings.filter((x) => x.class === 'decisive' && x.severity === 'major').reduce((a, x) => a + x.count, 0) : 0, i.id);
  });

  test('Hydrogen\'s column is section 5\'s, and agrees with reference.json for every kind', () => {
    const ref = JSON.parse(readFileSync(at('scenarios/ui-quality/calibration/reference.json'), 'utf8')) as { images: Record<string, { caught?: boolean; false_alarm?: boolean }> };
    for (const d of DEFECT_IDS) {
      const mine = set.entries.filter((e) => e.defect === d);
      assert.deepEqual(judge.caught[d], { caught: mine.filter((e) => ref.images[e.id]?.caught).length, of: mine.length }, d);
    }
    assert.equal(judge.false_alarms, set.entries.filter((e) => e.kind === 'clean' && ref.images[e.id]?.false_alarm).length);
    assert.throws(() => judgeRowOf(doc.replace('| `gemini-4-hydrogen` | `gemini-4-hydrogen` |', '| `other` | `other` |')), /no-judge-row.*gemini-4-hydrogen/);
  });

  test('one row per seeded kind, the 0.80 line, decision 29, and primary control removed as not decidable', () => {
    const section = renderSection(results, judge);
    const t = tally(results.images);
    const rows = section.split('### 14.2')[1]?.split('### 14.3')[0]?.split('\n').filter((l) => /^\| (?!Kind)/.test(l)) ?? [];
    assert.equal(rows.length, DEFECT_IDS.length);
    assert.match(section, new RegExp(`Caught: ${t.code.decisive} of the ${t.code.seeded} seeded images \\(${(t.code.fraction as number).toFixed(2)}\\)`));
    assert.match(section, /0\.80 reference line/);
    assert.match(section, /change nothing in decision 29/);
    assert.match(section, /\*\*Primary control removed: not decidable by code without a declared primary control\.\*\*/);
    assert.match(section.replace(/\n/g, ' '), /diff of two crawls/);
  });

  test('the text follows the results: misses under the line, a failed planter, no false alarm', () => {
    const images = results.images.map((i): ImageResult => i.id === 'cal-01' ? { ...i, planter: { ok: false, detail: '1 of 21 text elements cut' }, findings: [], unplanted: null }
      : i.kind === 'clean' ? { ...i, findings: [], alarms: [] } : { ...i, findings: i.defect === 'clipped-text' || i.defect === 'low-contrast' ? [] : i.findings });
    const section = renderSection({ ...results, images }, judge).replace(/\n/g, ' ');
    assert.match(section, /Caught: 12 of the 19 seeded images \(0\.63\)\*\* .*; under the 0\.80 reference line/);
    assert.match(section, /Missed: 7\./);
    assert.match(section, /Not counted, because the planter's own in-page check failed on the live page: cal-01 \(1 of 21 text elements cut\)\./);
    assert.match(section, /False alarms: 0 of the 22 clean images/);
  });

  test('placing it: added once at the end, then replaced; nothing else in the document moves; a lone marker is refused', () => {
    const bare = '# Doc\n\ntext $& $1\n';
    const a = `${SECTION_BEGIN}\nold $&\n${SECTION_END}`;
    const b = `${SECTION_BEGIN}\nnew $1 $&\n${SECTION_END}`;
    const once = placeSection(bare, a);
    assert.equal(once, `# Doc\n\ntext $& $1\n\n${a}\n`);
    assert.equal(placeSection(`${once}tail\n`, b), `# Doc\n\ntext $& $1\n\n${b}\ntail\n`);
    assert.throws(() => placeSection(`${bare}${SECTION_BEGIN}\n`, a), /does not hold/);
  });

  test('section --write and --check through the command line; results of another set are refused', async () => {
    const said: string[] = [];
    const deps = { ...fakeDeps(), say: (l: string) => void said.push(l) };
    const md = join(BASE, 'calibration.md');
    writeFileSync(md, doc.slice(0, doc.indexOf(SECTION_BEGIN)));
    assert.equal(await main(['section', '--results', at(RECORD_REL), '--check', md], deps), EXIT.differs);
    assert.equal(await main(['section', '--results', at(RECORD_REL), '--write', md], deps), EXIT.ok);
    assert.equal(readFileSync(md, 'utf8'), doc);
    assert.equal(await main(['section', '--results', at(RECORD_REL), '--check', md], deps), EXIT.ok);
    const other = join(BASE, 'other.json');
    writeFileSync(other, record.replace(/"set_sha256": "\w+"/, `"set_sha256": "${'0'.repeat(64)}"`));
    assert.equal(await main(['section', '--results', other, '--write', md], deps), EXIT.refused);
    assert.equal(readFileSync(md, 'utf8'), doc);
    writeFileSync(other, resultsJson({ ...results, images: results.images.slice(1) }));
    assert.equal(await main(['section', '--results', other], deps), EXIT.refused);
    assert.match(said.at(-1) ?? '', /set-differs/);
    assert.equal(await main(['section'], deps), EXIT.usage);
    assert.equal(await main(['section', '--nope'], deps), EXIT.usage);
    assert.equal(await main([], deps), EXIT.usage);
  });
});

// ------------------------------------------------------------------------------------------ measuring a live page

const STATE: InstanceState = { file: '', instance: '', base_url: 'http://127.0.0.1:1', port: 1, pid: 1, build_sha: set.build_sha, seed_id: set.seed_id, content_sha256: '' };

function fakeDeps(): Deps {
  return {
    repoRoot: REPO, sandboxRoot: BASE, env: {}, now: () => new Date('2026-12-12T00:00:00Z'), say: () => {},
    checkState: async () => STATE, renderer: async () => { throw new Error('no browser may start'); },
  };
}

describe('measuring (a real browser on loopback pages)', () => {
  let server: Server;
  let state: InstanceState;
  let k = 0;
  const launch = chromium.launch.bind(chromium) as unknown as PwLaunch;
  const job = (path: string, entry: Partial<Job['entry']>, size: 'desktop' | 'phone' = 'phone'): Job => ({
    id: 'cal-99', entry: { slug: 'test', kind: 'clean', size, view: 'home', page_state: 'loaded', ...entry }, route: path, primary: '#main',
    ...(size === 'desktop' ? { width: 1440, height: 900, scale: 1, touch: false } : { width: 390, height: 844, scale: 2, touch: true }),
  });
  const render = (j: Job): Promise<PageRender> => renderPage(launch, state, join(BASE, `work-${++k}`), j);
  const findings = (j: Job, m: Measured | null) => {
    assert.ok(m, 'the page was measured');
    const run = `page-${++k}`;
    const dir = join(BASE, run);
    const file = checkPage(dir, runFilesOf(run, m, { baseUrl: state.base_url, size: { name: j.entry.size, width: j.width, height: j.height, touch: j.touch }, at: '2026-12-12T00:00:00Z' }));
    for (const name of ['graph.json', 'quality-facts.json', 'findings.json']) assert.ok(existsSync(join(dir, name)), name);
    return file;
  };

  before(async () => {
    server = createServer((req, res) => {
      const extra = req.url === '/off-origin' ? '<img src="http://127.0.0.1:9/x.png" alt="x" width="50" height="50">' : '';
      res.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': "default-src 'self'; style-src 'self' 'nonce-abc'; img-src *" });
      res.end(`<!doctype html><html lang="en"><head><title>T</title><meta name="viewport" content="width=device-width, initial-scale=1, minimum-scale=1"><style nonce="abc">
        body{margin:0;font:16px/1.5 sans-serif;color:#111;background:#fff} button{width:120px;height:48px}</style></head>
        <body><header class="topbar">Top</header><main id="main"><h1>Heading words here</h1><p>Some longer text in a paragraph</p><button>Save</button>${extra}</main></body></html>`);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;
    state = { ...STATE, base_url: `http://127.0.0.1:${port}`, port };
  });
  after(() => new Promise((r) => server.close(r)));

  test('the set\'s planter runs, then the crawler\'s facts and axe reach the live rules; without the defect nothing is found', async () => {
    const bare = job('/', {});
    const b = await render(bare);
    assert.equal(b.planter, null);
    const without = findings(bare, b.measured);
    assert.equal(without.facts, 'stored+live');
    assert.deepEqual(countFindings(without.findings), []);
    assert.deepEqual(without.undecided.contrast, undefined, 'axe ran');

    for (const [defect, params, check] of [
      ['sideways-overflow', { target: '#main', width: '980px' }, 'page-overflow'],
      ['low-contrast', {}, 'contrast'],
      ['clipped-text', { targets: '#main h1, #main p', width: '6ch' }, 'clipped-text'],
    ] as const) {
      const j = job('/', { kind: 'seeded', defect, params });
      const r = await render(j);
      assert.equal(r.planter?.ok, true, defect);
      const found = findings(j, r.measured).findings;
      assert.ok(found.some((x) => x.check === check && x.class === 'decisive'), `${defect}: ${JSON.stringify(countFindings(found))}`);
    }
    assert.deepEqual(b.off_origin, []);
  });

  test('a planter whose own check fails is reported, not measured; another failure is an error', async () => {
    const r = await render(job('/', { kind: 'seeded', defect: 'overlapping-controls', params: { pairs: [{ a: '#main a', ai: 0, b: '#main button', bi: 0 }] } }));
    assert.deepEqual(r.planter, { ok: false, detail: 'pair 0: control missing' });
    assert.equal(r.measured, null);
    await assert.rejects(render(job('/', { view: 'not-found' })), /answered 200, not 404/);
  });

  test('a request to another origin is aborted and reported', async () => {
    const r = await render(job('/off-origin', {}));
    assert.deepEqual(r.off_origin, ['http://127.0.0.1:9']);
  });

  test('run: every seeded and clean entry once, each seeded page again with nothing planted, one result per image', async () => {
    const m = (await render(job('/', {}))).measured as Measured;
    const asked: string[] = [];
    const out = join(BASE, 'out');
    const deps: Deps = {
      ...fakeDeps(),
      renderer: async () => async (j) => {
        asked.push(`${j.id} ${j.entry.kind}`);
        if (j.id === 'cal-02') return { planter: { ok: false, detail: 'nothing cut' }, measured: null, csp_bypassed: false, off_origin: [] };
        return { planter: j.entry.kind === 'seeded' ? { ok: true, detail: 'held' } : null, measured: m, csp_bypassed: false, off_origin: [] };
      },
    };
    // The temporary folder is under /pantheon/scratch on this host (the lane's TMPDIR).
    assert.equal(await main(['run', '--state', 'state.json', '--out', out], deps), EXIT.ok);
    const r = readResults(readFileSync(join(out, 'results.json'), 'utf8'), set, SET_TEXT);
    assert.equal(r.images.length, 52);
    assert.deepEqual(asked.slice(0, 4), ['cal-01 seeded', 'cal-01 clean', 'cal-02 seeded', 'cal-03 seeded'], 'a failed planter is not measured');
    assert.equal(asked.length, 30 + 29 + 22);
    assert.ok(!asked.some((a) => /cal-5[567]/.test(a)), 'no injection entry');
    assert.deepEqual(tally(r.images).kinds[0]?.not_counted, ['cal-02']);
    assert.ok(existsSync(join(out, 'pages', 'cal-01.unplanted', 'findings.json')) && !existsSync(join(out, 'pages', 'cal-02')));
  });

  test('run is refused before a browser: a key in the environment, an --out outside scratch, another build; a stray request fails it', async () => {
    const said: string[] = [];
    const deps: Deps = { ...fakeDeps(), say: (l) => void said.push(l) };
    const out = join(BASE, 'refused');
    const go = (o: Partial<Deps>, to = out): Promise<number> => main(['run', '--state', 'state.json', '--out', to], { ...deps, ...o });
    assert.equal(await go({ env: { GEMINI_API_KEY: 'not-a-real-key' } }), EXIT.refused);
    assert.match(said.at(-1) ?? '', /key-in-environment.*GEMINI_API_KEY/);
    assert.ok(!said.join().includes('not-a-real-key'), 'the value is never printed');
    for (const to of ['/tmp/x', `${HOST_SHARED}/x`, `${HOST_SCRATCH}/../shared/x`]) {
      assert.equal(await go({}, to), EXIT.refused, to);
      assert.match(said.at(-1) ?? '', /out-outside-scratch/);
    }
    assert.equal(await go({ checkState: async () => ({ ...STATE, build_sha: 'b'.repeat(40) }) }), EXIT.refused);
    assert.match(said.at(-1) ?? '', /build-differs/);
    assert.equal(existsSync(out), false, 'nothing was written');
    assert.equal(await main(['run'], deps), EXIT.usage);
    const stray = { planter: null, measured: null, csp_bypassed: false, off_origin: ['http://elsewhere.test'] };
    assert.equal(await go({ renderer: async () => async () => stray }), EXIT.failed);
    assert.match(said.at(-1) ?? '', /another origin were aborted: http:\/\/elsewhere\.test/);
    assert.equal(existsSync(join(out, 'results.json')), false);
    const foreign = join(BASE, 'foreign-dir');
    mkdirSync(foreign, { recursive: true });
    writeFileSync(join(foreign, 'keep.txt'), 'important');
    assert.equal(await go({}, foreign), EXIT.refused);
    assert.match(said.at(-1) ?? '', /out-not-empty/);
    assert.equal(readFileSync(join(foreign, 'keep.txt'), 'utf8'), 'important');
  });
});

// ------------------------------------------------------------------------------------------ the geometry spec

test('geometry.spec.ts measures checks 2, 9 and 10 with quality.js and resets the scroll itself, before the call', () => {
  const spec = readFileSync(at('ui/e2e/mobile/geometry.spec.ts'), 'utf8');
  const module = readFileSync(at('src/browser/quality.js'), 'utf8');
  assert.match(spec, /SHARED_MODULE_CHECKS: readonly number\[\] = \[2, 9, 10\]/);
  assert.match(spec, /"src", "browser", "quality\.js"/);
  assert.match(spec, /\$\{SCROLL_TO_TOP\}; return \(\$\{QUALITY_SRC\}\)\(\)\.probe\(/);
  assert.equal(spec.match(/page\.evaluate\(probe, /g)?.length, 1, 'geometry-probe.ts only through measure()');
  assert.doesNotMatch(module, /\.scrollTo\(|\.scrollBy\(|\.scrollIntoView\(|\.scroll(?:Top|Left)\s*=[^=]/);
  // Pin the vendored parity reference to the live geometry-probe.ts so the two cannot silently drift.
  const ref = readFileSync(at('test/fixtures/geometry-probe-reference.ts'), 'utf8');
  const live = readFileSync(at('ui/e2e/mobile/geometry-probe.ts'), 'utf8');
  const marker = '// ---------------------------------------------------------------------------------------------\n';
  const idx = ref.indexOf(marker);
  assert.ok(idx >= 0, 'reference header marker present');
  assert.equal(ref.slice(idx + marker.length), live, 'geometry-probe-reference.ts matches ui/e2e/mobile/geometry-probe.ts');
});
