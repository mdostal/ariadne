// The view manifest (contracts C1 and C15): the 18 view files, the sizes table and the loader
// scripts/ui-quality/manifest.ts, which is the only reader of both. Every YAML file is read through the
// loader; this test only copies and edits bytes in scratch copies.
// Spec: .pHive/epics/ui-quality-passes/specs/view-manifest.feature
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertRouteWalk, crossReferences, describe as describeValue, fillRoute, gateOf, loadManifest, loadSizes, loadThresholds, loadViews,
  ManifestError, manifestSha256, MAX_FILE_BYTES, MAX_JSON_BYTES, MAX_YAML_NODES, PRIMARY_FALLBACK, primarySelectors, readYaml, routeFiles,
  routeWalk, sizesForCheck, VIEW_IDS, type ViewEntry,
} from '../scripts/ui-quality/manifest.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const VIEWS = join(REPO, 'scenarios', 'ui-quality', 'views');

const IDS = [
  'home', 'set', 'features', 'flows-table', 'flow-detail', 'suggestions', 'viewport-compare', 'states-table', 'state-detail',
  'app-overview', 'app-graph', 'progress', 'job', 'priorities', 'not-found', 'viewer-graph', 'viewer-table', 'guide-card',
];

const made: string[] = [];
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});
function scratch(): string {
  const d = mkdtempSync(join(tmpdir(), 'ariadne-view-manifest-'));
  made.push(d);
  return d;
}

/** A scratch copy of the views folder with state-detail.yaml's text changed by `edit`. */
function viewsWith(edit: (text: string) => string): { dir: string; file: string } {
  const dir = join(scratch(), 'views');
  cpSync(VIEWS, dir, { recursive: true });
  const file = join(dir, 'state-detail.yaml');
  const before = readFileSync(file, 'utf8');
  const after = edit(before);
  assert.notEqual(after, before, 'the edit changed the file');
  writeFileSync(file, after);
  return { dir, file };
}

/** A thresholds file in the C9 shape whose exception_rules are inline-link and equivalent. */
function thresholdsFile(): string {
  const p = join(scratch(), 'thresholds.yaml');
  writeFileSync(
    p,
    [
      'schema: 1',
      'source: design-discussion-3.5',
      'target_min_px: 44',
      'exception_rules:',
      '  inline-link: { min_px: 24, scope: global }',
      '  equivalent:  { measure: mirror, scope: per-view }',
      'check_sizes:',
      '  check-1:  [phone, tablet, reflow, half-window]',
      '  check-11: [phone]',
      '',
    ].join('\n'),
  );
  return p;
}

const manifest = loadManifest();
const entries = manifest.entries;
const byId = new Map(entries.map((e) => [e.id, e]));
const entry = (id: string): ViewEntry => {
  const e = byId.get(id as ViewEntry['id']);
  assert.ok(e, `entry ${id}`);
  return e;
};
const routes = entries.filter((e) => e.kind === 'route');

describe('eighteen entries, one file each, no personas', () => {
  test('the loader returns exactly the 18 ids', () => {
    assert.deepEqual([...VIEW_IDS].sort(), [...IDS].sort());
    assert.deepEqual(entries.map((e) => e.id).sort(), [...IDS].sort());
    assert.equal(entries.length, 18);
  });

  test('each file is named <id>.yaml, has schema 1 and no personas key', () => {
    assert.deepEqual(readdirSync(VIEWS).sort(), IDS.map((i) => `${i}.yaml`).sort());
    for (const e of entries) {
      assert.equal(e.schema, 1, e.id);
      assert.ok(!('personas' in e), `${e.id} has no personas field`);
      const text = readFileSync(join(VIEWS, `${e.id}.yaml`), 'utf8');
      assert.doesNotMatch(text, /^\s*personas\s*:/m, `${e.id}.yaml has no personas key`);
      assert.match(text, /^schema: 1$/m, `${e.id}.yaml has schema: 1`);
    }
  });
});

// viewer-findings reserves the Quality entry for a subsequent seed version (story C1 ruling).
const pendingQualityRoute = 'ui/app/sets/[setId]/quality/page.tsx';
// The self-redesign (pass 1) moved the crawl sets list from / to /sets; / is now the inbox and keeps the
// home entry. The Sets list gets its own entry with the next manifest and seed version, like Quality.
const pendingSetsRoute = 'ui/app/sets/page.tsx';
// The motion offer page (plan motion-grading, story motion-offer-page) is a beta route outside the 18 C1
// views; like Quality and Sets, its entry waits for a manifest and seed version that seeds an offer.
const pendingOfferRoute = 'ui/app/motion/offer/[id]/page.tsx';
const pending = [pendingOfferRoute, pendingQualityRoute, pendingSetsRoute];

describe('the route walk matches route files to entries by source', () => {
  test('the walk sees the 17 page.tsx files and not-found.tsx', () => {
    const files = routeFiles();
    assert.equal(files.length, 18);
    assert.equal(files.filter((f) => f.endsWith('/page.tsx')).length, 17);
    assert.ok(files.includes('ui/app/not-found.tsx'));
  });

  test('each route has one entry, with Offer, Quality and Sets pending the next seed version', () => {
    assert.equal(routes.length, 15);
    const walk = routeWalk(entries);
    assert.deepEqual(walk, { unclaimed: pending, claimedTwice: [], strays: [] });
    assert.deepEqual(routes.map((e) => e.source).sort(), routeFiles().filter((file) => !pending.includes(file)));
  });

  test('a planted route file with no entry fails the check, which names the file', () => {
    const copy = join(scratch(), 'app');
    cpSync(join(REPO, 'ui', 'app'), copy, { recursive: true });
    mkdirSync(join(copy, 'planted', '[x]'), { recursive: true });
    writeFileSync(join(copy, 'planted', '[x]', 'page.tsx'), 'export default function P() { return null; }\n');
    assert.deepEqual(routeWalk(entries, copy).unclaimed, [pendingOfferRoute, 'ui/app/planted/[x]/page.tsx', pendingQualityRoute, pendingSetsRoute]);
    assert.throws(() => assertRouteWalk(entries, copy), /route file ui\/app\/planted\/\[x\]\/page\.tsx has no view entry/);
  });

  test('the walk also sees page.ts, page.js and page.jsx and a nested not-found file', () => {
    const copy = join(scratch(), 'app');
    cpSync(join(REPO, 'ui', 'app'), copy, { recursive: true });
    for (const [dir, name] of [['a', 'page.js'], ['b', 'page.jsx'], ['c', 'page.ts'], ['sets', 'not-found.tsx']]) {
      mkdirSync(join(copy, dir), { recursive: true });
      writeFileSync(join(copy, dir, name), 'export default function P() { return null; }\n');
    }
    assert.deepEqual(routeWalk(entries, copy).unclaimed, ['ui/app/a/page.js', 'ui/app/b/page.jsx', 'ui/app/c/page.ts', pendingOfferRoute, pendingQualityRoute, 'ui/app/sets/not-found.tsx', pendingSetsRoute]);
    assert.throws(() => assertRouteWalk(entries, copy), /route file ui\/app\/sets\/not-found\.tsx has no view entry/);
  });

  test('a route entry whose source is not a route file fails the check, which names it', () => {
    const moved = entries.map((e) => (e.id === 'job' ? { ...e, source: 'ui/app/jobs/[id]/JobPageView.tsx' } : e));
    assert.throws(() => assertRouteWalk(moved), /view job names source ui\/app\/jobs\/\[id\]\/JobPageView\.tsx, which is not a route file/);
    assert.throws(() => assertRouteWalk(moved), /route file ui\/app\/jobs\/\[id\]\/page\.tsx has no view entry/);
  });
});

describe('field shapes', () => {
  for (const id of IDS) {
    test(`${id}: kind, page_states, primary, scroll_stops and the lists`, () => {
      const e = entry(id);
      assert.ok(['route', 'viewer', 'guide'].includes(e.kind));
      const states = Object.entries(e.page_states);
      assert.ok(states.length > 0);
      for (const [name, key] of states) assert.equal(key, `${id}.${name}`);
      assert.equal(typeof e.primary, 'string');
      assert.ok(e.primary.trim().length > 0);
      assert.ok(Array.isArray(e.scroll_stops) && e.scroll_stops[0] === 0);
      for (const f of e.scroll_stops) assert.ok(typeof f === 'number' && f >= 0 && f <= 1);
      for (const k of ['sizes', 'checks', 'tests', 'exceptions', 'budgets'] as const) assert.ok(Array.isArray(e[k]), `${id}.${k} is a list`);
      assert.ok(e.sizes.length > 0 && e.checks.length > 0);
      if (e.kind === 'route') assert.ok(e.tests.length > 0);
      assert.ok(existsSync(join(REPO, e.source)), `${id} source ${e.source} exists`);
      for (const s of e.sizes) assert.ok(s in manifest.sizes);
    });
  }

  test('route entries: the four capture sizes, seed worst-case, every gate check, tree and modes', () => {
    for (const e of routes) {
      assert.deepEqual(e.sizes, ['desktop', 'phone', 'tablet', 'half-window'], e.id);
      assert.equal(e.seed, 'worst-case', e.id);
      for (const c of [1, 2, 3, 5, 7, 8, 9, 10, 11]) assert.ok(e.checks.includes(c), `${e.id} lists check ${c}`);
      assert.ok(e.tests.includes('tree') && e.tests.includes('modes'), e.id);
    }
    const with4 = routes.filter((e) => e.checks.includes(4)).map((e) => e.id).sort();
    const with6 = routes.filter((e) => e.checks.includes(6)).map((e) => e.id).sort();
    const keyboard = routes.filter((e) => e.tests.includes('keyboard')).map((e) => e.id).sort();
    assert.deepEqual(with4, ['flows-table', 'states-table', 'viewport-compare']);
    assert.deepEqual(with6, ['flow-detail', 'state-detail', 'viewport-compare']);
    assert.deepEqual(keyboard, ['app-overview', 'flow-detail', 'flows-table', 'home', 'set', 'states-table', 'viewport-compare']);
  });

  test('exceptions and budgets as the story fixes them', () => {
    assert.deepEqual(entry('state-detail').exceptions, [{ check: 2, selector: '.ov-box', rule: 'equivalent', mirror: '.items-list .item-ref' }]);
    assert.deepEqual(entry('app-graph').exceptions, [{ check: 2, selector: '.graph-canvas', rule: 'equivalent', mirror: '.graph-items .graph-item' }]);
    for (const e of entries) if (e.id !== 'state-detail' && e.id !== 'app-graph') assert.deepEqual(e.exceptions, [], e.id);
    assert.deepEqual(entry('states-table').budgets, ['states-html-bytes', 'states-dom-nodes']);
    assert.deepEqual(entry('app-graph').budgets, ['graph-second-visit-layout-runs']);
    assert.deepEqual(entry('progress').budgets, ['progress-polls-per-minute']);
    for (const e of entries) if (!['states-table', 'app-graph', 'progress'].includes(e.id)) assert.deepEqual(e.budgets, [], e.id);
  });
});

describe('the three non-route entries', () => {
  test('viewer-graph and viewer-table list checks 1, 2, 3, 7 and 8; guide-card 1, 2, 3 and 7; all at desktop and phone', () => {
    for (const id of ['viewer-graph', 'viewer-table']) {
      assert.equal(entry(id).kind, 'viewer');
      assert.deepEqual(entry(id).checks, [1, 2, 3, 7, 8]);
      assert.equal(entry(id).source, 'src/viewer/index.html');
    }
    assert.equal(entry('guide-card').kind, 'guide');
    assert.deepEqual(entry('guide-card').checks, [1, 2, 3, 7]);
    assert.equal(entry('guide-card').source, 'src/guide-client/guide.js');
    for (const id of ['viewer-graph', 'viewer-table', 'guide-card']) {
      assert.deepEqual(entry(id).sizes, ['desktop', 'phone']);
      assert.equal(entry(id).seed, 'default');
    }
    assert.equal(entry('viewer-graph').route, '/');
    assert.equal(entry('viewer-table').route, '/table/');
    assert.equal(entry('guide-card').route, '/');
  });
});

describe('the loader rejects a bad view file and names the file and the reason', () => {
  const rejects = (dir: string, thresholdsPath: string | undefined, reason: RegExp) => {
    assert.throws(
      () => loadViews({ viewsDir: dir, thresholdsPath }),
      (err: unknown) => {
        assert.ok(err instanceof ManifestError, 'a ManifestError');
        assert.match(err.file, /state-detail\.yaml$/);
        assert.match(err.message, /state-detail\.yaml/);
        assert.match(err.reason, reason);
        return true;
      },
    );
  };

  test('the unchanged copy loads, with and without the thresholds file', () => {
    const { dir } = viewsWith((t) => `${t}\n`);
    assert.equal(loadViews({ viewsDir: dir }).length, 18);
    assert.equal(loadViews({ viewsDir: dir, thresholdsPath: thresholdsFile() }).length, 18);
  });

  test('an unknown key', () => {
    rejects(viewsWith((t) => `${t}colour: red\n`).dir, undefined, /unknown key "colour"/);
  });

  test('schema: 2', () => {
    rejects(viewsWith((t) => t.replace(/^schema: 1$/m, 'schema: 2')).dir, undefined, /unknown schema number 2/);
  });

  test('a size id that is not in sizes.yaml', () => {
    rejects(viewsWith((t) => t.replace('sizes: [desktop, phone, tablet, half-window]', 'sizes: [desktop, phone, tablet, half-window, watch]')).dir, undefined, /unknown size "watch"/);
  });

  test('a personas key', () => {
    rejects(viewsWith((t) => `${t}personas: [phone-check-in]\n`).dir, undefined, /personas key/);
  });

  test('an exception rule that is not a key of exception_rules in the supplied thresholds file', () => {
    rejects(viewsWith((t) => t.replace('rule: equivalent', 'rule: nearby')).dir, thresholdsFile(), /unknown rule "nearby".*exception_rules/);
  });

  test('[SEC MIN-3] a file over 64 KiB (65 KiB)', () => {
    const { dir, file } = viewsWith((t) => `${t}# ${'x'.repeat(65 * 1024 - t.length - 3)}\n`);
    assert.equal(statSync(file).size, 65 * 1024);
    assert.ok(statSync(file).size > MAX_FILE_BYTES);
    rejects(dir, undefined, /over the 65536-byte \(64 KiB\) limit/);
  });
});

describe('the cross-reference report', () => {
  const kinds = (status: string) => manifest.report.filter((r) => r.status === status);

  test('without a seed index, thresholds file or budgets file: every page-state key, exception rule and budget id is not yet checkable', () => {
    const pending = manifest.report.filter((r) => r.kind !== 'size');
    const expected = entries.reduce((n, e) => n + Object.keys(e.page_states).length + e.exceptions.length + e.budgets.length, 0);
    assert.equal(pending.length, expected);
    for (const r of pending) assert.equal(r.status, 'not yet checkable', `${r.view} ${r.kind} ${r.ref}`);
    assert.deepEqual(kinds('valid').map((r) => r.kind).filter((k) => k !== 'size'), [], 'nothing but a size is valid');
    assert.deepEqual(kinds('invalid'), []);
    for (const r of manifest.report.filter((x) => x.kind === 'size')) assert.equal(r.status, 'valid');
  });

  test('target paths that do not exist are not yet checkable, never valid', () => {
    const d = scratch();
    const r = crossReferences(entries, {
      sizes: manifest.sizes, seedIndexPath: join(d, 'seed-index.json'), thresholdsPath: join(d, 'thresholds.yaml'), budgetsPath: join(d, 'budgets.json'),
    });
    for (const x of r.filter((y) => y.kind !== 'size')) assert.equal(x.status, 'not yet checkable');
  });

  test('stand-in seed index, thresholds and budgets: each reference is reported valid or invalid', () => {
    const d = scratch();
    const worst: Record<string, unknown> = {};
    const dflt: Record<string, unknown> = {};
    for (const e of entries) {
      for (const key of Object.values(e.page_states)) {
        if (key === 'states-table.stale' || key === 'viewer-graph.loaded') continue;
        (e.seed === 'default' ? dflt : worst)[key] = { params: {}, clock: 'static' };
      }
    }
    worst['viewer-graph.loaded'] = { params: {}, clock: 'static' }; // under the wrong set: invalid
    const seedIndexPath = join(d, 'seed-index.json');
    writeFileSync(seedIndexPath, JSON.stringify({ schema: 1, seed_id: 'stand-in', sets: { 'worst-case': worst, default: dflt } }));
    const budgetsPath = join(d, 'budgets.json');
    writeFileSync(
      budgetsPath,
      JSON.stringify({
        schema: 1,
        budgets: ['states-html-bytes', 'states-dom-nodes', 'graph-second-visit-layout-runs'].map((id) => ({ id, metric: 'm', view: 'v', comparator: '<=', value: null })),
      }),
    );
    const thresholdsPath = thresholdsFile();
    const bent = entries.map((e) => (e.id === 'app-graph' ? { ...e, exceptions: [{ ...e.exceptions[0], rule: 'nearby' }] } : e));
    const report = crossReferences(bent, { sizes: manifest.sizes, seedIndexPath, thresholdsPath, budgetsPath });

    const invalid = report.filter((r) => r.status === 'invalid').map((r) => `${r.kind} ${r.view} ${r.ref}`).sort();
    assert.deepEqual(invalid, [
      'budget progress progress-polls-per-minute',
      'exception-rule app-graph nearby',
      'page-state states-table states-table.stale',
      'page-state viewer-graph viewer-graph.loaded',
    ]);
    assert.deepEqual(report.filter((r) => r.status === 'not yet checkable'), []);
    const valid = report.filter((r) => r.status === 'valid');
    assert.ok(valid.some((r) => r.kind === 'exception-rule' && r.view === 'state-detail' && r.ref === 'equivalent'));
    assert.ok(valid.some((r) => r.kind === 'budget' && r.ref === 'states-dom-nodes'));
    assert.ok(valid.some((r) => r.kind === 'page-state' && r.ref === 'job.failed'));
    assert.ok(valid.some((r) => r.kind === 'page-state' && r.ref === 'guide-card.loaded'));
    assert.equal(valid.length + invalid.length, report.length);

    // loadManifest passes the same files through, and its load-time rule check accepts the committed rules.
    const full = loadManifest({ seedIndexPath, thresholdsPath, budgetsPath });
    assert.equal(full.report.filter((r) => r.status === 'invalid').length, 3);
  });

  test('a size id missing from the table is reported invalid', () => {
    const bent = entries.map((e) => (e.id === 'home' ? { ...e, sizes: [...e.sizes, 'watch'] } : e));
    const r = crossReferences(bent, { sizes: manifest.sizes }).filter((x) => x.status === 'invalid');
    assert.deepEqual(r.map((x) => `${x.view} ${x.ref}`), ['home watch']);
  });

  test('gate and check sizes as C1 gives them', () => {
    const sd = entry('state-detail');
    assert.deepEqual(gateOf(sd), { checks: sd.checks, tests: ['tree', 'modes'], budgets: [] });
    const t = loadThresholds(thresholdsFile());
    assert.ok(t);
    assert.deepEqual(sizesForCheck(sd, 11, t), ['phone']);
    assert.deepEqual(sizesForCheck(sd, 3, t), ['desktop', 'phone', 'tablet', 'half-window']);
    assert.deepEqual(sizesForCheck(sd, 3, null), sd.sizes);
  });
});

describe('the loader is the only reader of the manifest files', () => {
  const SKIP = new Set(['node_modules', '.next', 'test-results', 'playwright-report', '.git']);
  const CODE = /\.(ts|tsx|js|jsx|mjs|cjs|sh|py)$/;
  const PARSER = ['js', 'yaml'].join('-');
  /** An import or require of the YAML parser (built from pieces so this file holds no such import). */
  const PARSER_IMPORT = new RegExp(`(from\\s*|require\\(\\s*|import\\(\\s*)['"]${PARSER}['"]`);
  /** A path into the manifest: the views folder or the sizes table. */
  const MANIFEST_PATH = /ui-quality\/views|ui-quality['"]?\s*,\s*['"]views|sizes\.yaml/;
  const LOADER = 'scripts/ui-quality/manifest.ts';
  const THIS_TEST = 'test/ui-quality-manifest.test.ts';

  /** Each code file under `root` that reads the manifest paths or imports the parser other than through the loader. */
  function readers(root: string): string[] {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (SKIP.has(name)) continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (CODE.test(name)) files.push(p);
      }
    };
    for (const top of ['src', 'scripts', 'test', 'ui', 'bin', 'spikes']) if (existsSync(join(root, top))) walk(join(root, top));
    const out: string[] = [];
    for (const f of files) {
      const rel = relative(root, f).split(sep).join('/');
      if (rel === LOADER) continue;
      const text = readFileSync(f, 'utf8');
      if (PARSER_IMPORT.test(text)) out.push(`${rel}: imports ${PARSER}`);
      if (rel !== THIS_TEST && MANIFEST_PATH.test(text)) out.push(`${rel}: names a manifest path`);
    }
    return out.sort();
  }

  test('no other code reads scenarios/ui-quality/views/ or sizes.yaml, and only the loader imports the parser', () => {
    assert.deepEqual(readers(REPO), []);
  });

  test('the search finds a planted reader and allows a script that uses readYaml', () => {
    const root = scratch();
    mkdirSync(join(root, 'scripts', 'ui-quality'), { recursive: true });
    const w = (name: string, text: string) => writeFileSync(join(root, 'scripts', 'ui-quality', name), text);
    w('scorecard.ts', `// Parses judge-settings.yaml with the ${PARSER} rules of the loader.\nimport { readYaml } from './manifest.ts';\nreadYaml('scenarios/ui-quality/judge-settings.yaml');\n`);
    w('direct.ts', `import { load } from '${PARSER}';\nload('a: 1');\n`);
    w('required.cjs', `const y = require('${PARSER}');\n`);
    w('views.ts', `readFileSync(join('scenarios', 'ui-quality', 'views', 'home.yaml'));\n`);
    w('sizes.ts', `readFileSync('scenarios/ui-quality/sizes.yaml');\n`);
    assert.deepEqual(readers(root), [
      `scripts/ui-quality/direct.ts: imports ${PARSER}`,
      `scripts/ui-quality/required.cjs: imports ${PARSER}`,
      'scripts/ui-quality/sizes.ts: names a manifest path',
      'scripts/ui-quality/views.ts: names a manifest path',
    ]);
  });
});

describe('bounded reading and parsing', () => {
  /** A 9x9 alias bomb: 9 levels, each a list of 9 aliases to the level below (9^9 leaves). */
  const BOMB = ['l0: &l0 [x, x, x, x, x, x, x, x, x]', ...Array.from({ length: 8 }, (_, i) => `l${i + 1}: &l${i + 1} [${Array(9).fill(`*l${i}`).join(', ')}]`)].join('\n');

  test('a view file with an alias bomb is refused quickly, naming the file', () => {
    const { dir } = viewsWith((t) => t.replace(/^page_states: .*$/m, `${BOMB}\npage_states: *l8`));
    assert.ok(statSync(join(dir, 'state-detail.yaml')).size < 4096);
    const t0 = process.hrtime.bigint();
    assert.throws(
      () => loadViews({ viewsDir: dir }),
      (err: unknown) => err instanceof ManifestError && /state-detail\.yaml$/.test(err.file) && new RegExp(`over ${MAX_YAML_NODES} nodes`).test(err.reason),
    );
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    assert.ok(ms < 2000, `refused in ${ms.toFixed(0)} ms`);
  });

  test('readYaml is exported with the same rules: byte cap, node budget, file named', () => {
    const d = scratch();
    const ok = join(d, 'ok.yaml');
    writeFileSync(ok, 'schema: 1\nlist: [1, 2, 3]\n');
    assert.deepEqual(readYaml(ok), { schema: 1, list: [1, 2, 3] });
    assert.throws(() => readYaml(ok, { maxBytes: 10 }), (e: unknown) => e instanceof ManifestError && e.file.endsWith('ok.yaml') && /over the 10-byte/.test(e.reason));
    assert.throws(() => readYaml(ok, { maxNodes: 3 }), /over 3 nodes/);
    const bomb = join(d, 'bomb.yaml');
    writeFileSync(bomb, `${BOMB}\n`);
    assert.throws(() => readYaml(bomb), (e: unknown) => e instanceof ManifestError && e.file.endsWith('bomb.yaml'));
    const tagged = join(d, 'tagged.yaml');
    writeFileSync(tagged, 'f: !!js/function "function () {}"\n');
    assert.throws(() => readYaml(tagged), /not valid YAML/);
  });

  test('a file that is not a regular file is refused without reading it', () => {
    const d = scratch();
    const link = join(d, 'zero.yaml');
    symlinkSync('/dev/zero', link);
    const t0 = process.hrtime.bigint();
    assert.throws(() => readYaml(link), /is not a regular file/);
    assert.throws(() => readYaml(d), /is not a regular file/);
    assert.ok(Number(process.hrtime.bigint() - t0) / 1e6 < 2000);
    const { dir } = viewsWith((t) => `${t}\n`);
    rmSync(join(dir, 'home.yaml'));
    symlinkSync('/dev/zero', join(dir, 'home.yaml'));
    assert.throws(() => loadViews({ viewsDir: dir }), (e: unknown) => e instanceof ManifestError && /home\.yaml$/.test(e.file) && /not a regular file/.test(e.reason));
  });

  test('the JSON targets are bounded too: a seed index over 1 MiB or a link to /dev/zero is refused', () => {
    const d = scratch();
    const big = join(d, 'seed-index.json');
    writeFileSync(big, `{"schema":1,"sets":{},"pad":"${'x'.repeat(MAX_JSON_BYTES)}"}`);
    assert.throws(() => crossReferences(entries, { sizes: manifest.sizes, seedIndexPath: big }), /seed-index\.json: file is over the 1048576-byte/);
    const link = join(d, 'budgets.json');
    symlinkSync('/dev/zero', link);
    assert.throws(() => crossReferences(entries, { sizes: manifest.sizes, budgetsPath: link }), /budgets\.json: is not a regular file/);
  });

  test('messages describe a parsed value by type and at most 80 characters', () => {
    assert.equal(describeValue(2), 'number 2');
    assert.equal(describeValue('ab'), 'string "ab"');
    assert.equal(describeValue('y'.repeat(500)), `string "${'y'.repeat(80)}…"`);
    assert.equal(describeValue([1, 2]), 'a list of 2 items');
    assert.equal(describeValue({ a: 1 }), 'a mapping of 1 key');
    assert.equal(describeValue(null), 'null');
    const { dir } = viewsWith((t) => t.replace(/^schema: 1$/m, `schema: "${'z'.repeat(5000)}"`));
    assert.throws(() => loadViews({ viewsDir: dir }), (e: unknown) => e instanceof ManifestError && e.message.length < 300 && /unknown schema string/.test(e.reason));
  });
});

describe('primary and page states', () => {
  test('check 11 and capture use primary where it matches, else #main', () => {
    assert.equal(PRIMARY_FALLBACK, '#main');
    for (const e of entries) {
      assert.deepEqual(primarySelectors(e), [e.primary, '#main']);
      assert.match(readFileSync(join(VIEWS, `${e.id}.yaml`), 'utf8'), /check 11 and capture use #main instead/, e.id);
    }
  });
});

describe('page states per brief rule (g)', () => {
  const EXPECTED: Record<string, string[]> = {
    home: ['loaded'],
    set: ['loaded', 'stale', 'not-measured'],
    features: ['loaded', 'empty', 'error'],
    'flows-table': ['loaded', 'empty', 'stale', 'not-measured'],
    'flow-detail': ['loaded', 'partial', 'stale', 'not-found'],
    suggestions: ['loaded', 'empty', 'error'],
    'viewport-compare': ['loaded', 'stale', 'not-measured'],
    'states-table': ['loaded', 'empty', 'error', 'partial', 'stale', 'not-measured'],
    'state-detail': ['loaded', 'stale', 'not-measured', 'error'],
    'app-overview': ['loaded', 'partial', 'stale', 'not-measured', 'error'],
    'app-graph': ['loaded', 'empty', 'error', 'partial', 'stale', 'not-measured'],
    progress: ['loaded'],
    job: ['loaded', 'queued', 'failed', 'cancelled', 'not-responding', 'running', 'error'],
    priorities: ['loaded', 'empty', 'error'],
    'not-found': ['loaded'],
    'viewer-graph': ['loaded'],
    'viewer-table': ['loaded'],
    'guide-card': ['loaded'],
  };

  test('each entry lists the page states its view has and stored data can select', () => {
    for (const e of entries) assert.deepEqual(Object.keys(e.page_states), EXPECTED[e.id], e.id);
  });

  test('every route entry has a loaded page state', () => {
    for (const e of routes) assert.ok('loaded' in e.page_states, e.id);
  });

  test('comments name the states no seed can select, and the missing loading and error boundary', () => {
    for (const e of routes) {
      const text = readFileSync(join(VIEWS, `${e.id}.yaml`), 'utf8');
      assert.match(text, /no loading\.tsx and no error\.tsx at\n# 7567073/, `${e.id}.yaml names the missing loading and error boundary`);
    }
    for (const id of ['home', 'progress']) {
      const text = readFileSync(join(VIEWS, `${id}.yaml`), 'utf8');
      assert.match(text, /no seed can select them by route parameters/, `${id}.yaml`);
      assert.match(text, /empty state/, `${id}.yaml`);
      assert.match(text, /error panel/, `${id}.yaml`);
    }
    assert.match(readFileSync(join(VIEWS, 'job.yaml'), 'utf8'), /cancel-requested is reached by pressing Cancel/);
    // Planner ruling (seed-worst-case-fixture): their error panels need an I/O error inside the reader.
    for (const id of ['flows-table', 'viewport-compare']) {
      assert.match(readFileSync(join(VIEWS, `${id}.yaml`), 'utf8'), /No error page state: no stored seed can produce it/, `${id}.yaml`);
    }
  });
});

describe('the sizes table (C15)', () => {
  test('schema 1 and exactly the eight ids with their values', () => {
    assert.match(readFileSync(join(REPO, 'scenarios', 'ui-quality', 'sizes.yaml'), 'utf8'), /^schema: 1$/m);
    assert.deepEqual(loadSizes(), {
      desktop: { width: 1440, height: 900, scale: 1, touch: false },
      'desktop-suite': { width: 1280, height: 720, scale: 1, touch: false },
      phone: { width: 390, height: 844, scale: 2, touch: true },
      tablet: { width: 768, height: 1024, scale: 2, touch: true },
      'tablet-landscape': { width: 1024, height: 768, scale: 2, touch: true },
      'half-window': { width: 720, height: 900, scale: 1, touch: false },
      reflow: { width: 320, height: 844, scale: 2, touch: true },
      zoom: { width: 720, height: 450, scale: 2, touch: false },
    });
  });

  test('a sizes table with an unknown key or schema is rejected', () => {
    const d = scratch();
    const text = readFileSync(join(REPO, 'scenarios', 'ui-quality', 'sizes.yaml'), 'utf8');
    writeFileSync(join(d, 'a.yaml'), text.replace(/^schema: 1$/m, 'schema: 2'));
    assert.throws(() => loadSizes(join(d, 'a.yaml')), /unknown schema number 2/);
    writeFileSync(join(d, 'b.yaml'), text.replace('zoom:             { width: 720,', 'zoom:             { dpi: 2, width: 720,'));
    assert.throws(() => loadSizes(join(d, 'b.yaml')), /unknown key "dpi" in size "zoom"/);
  });
});

describe('route fill and the manifest hash', () => {
  test('fillRoute replaces every {name} with the URI-encoded param and names a missing one', () => {
    const vc = entry('viewport-compare');
    assert.equal(
      fillRoute(vc.route, { setId: 'fixture-set-20261201T000000Z', snapshotId: 'a b', stateId: 's/1' }),
      '/sets/fixture-set-20261201T000000Z/compare?snapshot=a%20b&state=s%2F1',
    );
    assert.throws(() => fillRoute(vc.route, { setId: 'x', snapshotId: 'y' }), /no value for the param \{stateId\}/);
    assert.equal(fillRoute(entry('home').route, {}), '/');
  });

  test('the SHA-256 is stable and changes when one file changes', () => {
    assert.match(manifest.sha256, /^[0-9a-f]{64}$/);
    assert.equal(manifestSha256(), manifest.sha256);
    const { dir } = viewsWith((t) => `${t}\n`);
    assert.notEqual(manifestSha256({ viewsDir: dir }), manifest.sha256);
  });
});

describe('[SEC MIN-3] the parser is pinned and used safely', () => {
  test('package.json names js-yaml at an exact version that the lock file holds', () => {
    const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));
    const v = pkg.dependencies['js-yaml']; // a runtime dependency: the npm package ships manifest.ts
    assert.match(v, /^\d+\.\d+\.\d+$/, 'an exact version, no range');
    assert.match(pkg.devDependencies['@types/js-yaml'], /^\d+\.\d+\.\d+$/);
    const lock = JSON.parse(readFileSync(join(REPO, 'package-lock.json'), 'utf8'));
    assert.equal(lock.packages['node_modules/js-yaml'].version, v);
    assert.equal(lock.packages[''].dependencies['js-yaml'], v);
  });

  test('the loader parses with the default schema and defines no custom tag', () => {
    const src = readFileSync(join(REPO, 'scripts', 'ui-quality', 'manifest.ts'), 'utf8');
    assert.match(src, /load\(text, \{ schema: DEFAULT_SCHEMA/);
    assert.doesNotMatch(src, /new Type\(|\.extend\(|FAILSAFE_SCHEMA|JSON_SCHEMA|CORE_SCHEMA|loadAll\(/);
  });
});
