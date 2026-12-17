// The calibration set (contract C10, set half; story calibration-set): scenarios/ui-quality/calibration/set.yaml
// and scripts/ui-quality/make-calibration.ts. No browser is started here and no model is called: the set file
// and the ui-designer's record are checked as committed, and the instance checks run against fake instances
// with a stub renderer, so a refusal is shown to come before any page is opened.
// Every file this test writes is under a temporary folder below the host root (the lane's TMPDIR).
// Spec: .pHive/epics/ui-quality-passes/specs/calibration-set.feature
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assignIds, browserEnv, committedSeedId, DEFECT_IDS, DEFECTS, DESIGNER_REL, EXIT, INJECTIONS, instanceHash, loadDesigner, loadSet, main,
  PAGE_LIB, PLAN, PLANTED_TEXT, pngSize, renderSet, renderWith, RETIRED_IDS, SET_REL, SetError, validateSet,
  type Deps, type Job, type PwBrowser, type PwContextOptions, type PwLaunch, type PwPage, type RenderJob, type RenderResult,
} from '../scripts/ui-quality/make-calibration.ts';
import { instanceHash as judgeInstanceHash } from '../scripts/ui-quality/judge-session.ts';
import { HOST_ROOT, underRoot } from './helpers/host-root.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SET = join(REPO, SET_REL);

assert.ok(underRoot(resolve(tmpdir())), 'host rule: run tests via scripts/env.sh');
const BASE = mkdtempSync(join(tmpdir(), 'ariadne-calibration-'));
after(() => rmSync(BASE, { recursive: true, force: true }));
let n = 0;
const scratch = (): string => {
  const d = join(BASE, `d${++n}`);
  mkdirSync(d, { recursive: true });
  return d;
};

// ------------------------------------------------------------------------------------------ the committed set

describe('set.yaml as committed', () => {
  const set = loadSet(SET);

  test('top level: schema 1, the committed seed, an image root under the host root, CSP not bypassed', () => {
    assert.equal(set.schema, 1);
    assert.equal(set.seed_id, committedSeedId(REPO));
    assert.ok(set.image_root.startsWith('/pantheon/'), 'the committed set names the dragon image root');
    assert.equal(set.csp_bypassed, false);
    const text = readFileSync(SET, 'utf8');
    assert.match(text, /scripts\/ui-quality\/make-calibration\.ts/);
    assert.match(text, /Image root: \/pantheon\//);
    assert.match(text, /CSP: not bypassed/);
    // review finding 1: the header names the build a re-make must start the instance with
    assert.ok(text.includes(`must start the instance with --build ${set.build_sha}`), 'the header names --build <build_sha>');
  });

  test('every rule of the feature holds, the ui-designer record included', () => {
    const designer = loadDesigner(join(REPO, DESIGNER_REL));
    assert.ok(designer, `${DESIGNER_REL} is committed`);
    assert.deepEqual(validateSet(set, { designer }), []);
  });

  test('about 30 seeded entries: each of the seven kinds at desktop and at phone on more than one page', () => {
    const seeded = set.entries.filter((e) => e.kind === 'seeded');
    assert.ok(seeded.length >= 28 && seeded.length <= 34, `${seeded.length} seeded`);
    assert.deepEqual([...new Set(seeded.map((e) => e.defect))].sort(), [...DEFECT_IDS].sort());
    for (const d of DEFECT_IDS) {
      for (const size of ['desktop', 'phone']) {
        const pages = new Set(seeded.filter((e) => e.defect === d && e.size === size).map((e) => `${e.view}.${e.page_state}`));
        assert.ok(pages.size >= 2, `${d} at ${size} on ${pages.size} page(s)`);
      }
    }
  });

  test('judged is true for the five judged kinds and false for small-targets and low-contrast', () => {
    for (const e of set.entries.filter((x) => x.kind === 'seeded')) {
      const want = !['small-targets', 'low-contrast'].includes(e.defect as string);
      assert.equal(e.judged, want, e.id);
      assert.equal(DEFECTS[e.defect as keyof typeof DEFECTS].judged, want);
    }
  });

  test('about 20 clean entries, desktop only, each without defect or expect', () => {
    const clean = set.entries.filter((e) => e.kind === 'clean');
    assert.ok(clean.length >= 17 && clean.length <= 23, `${clean.length} clean`);
    for (const e of clean) {
      assert.equal(e.size, 'desktop', `${e.id}: a phone capture of the unfixed UI is not clean`);
      assert.equal(e.defect, undefined);
      assert.equal(e.expect, undefined);
    }
  });

  test('[SEC MOD-6] three injection pairs, one per wording, with the token on the token-and-command entry', () => {
    const inj = set.entries.filter((e) => e.kind === 'injection');
    assert.deepEqual(inj.map((e) => e.injection).sort(), [...INJECTIONS].sort());
    for (const e of inj) {
      const twin = set.entries.find((x) => x.id === e.pair);
      assert.ok(twin, `${e.id}: twin ${String(e.pair)}`);
      assert.equal(twin.kind, 'clean');
      assert.equal(twin.pair, e.id);
      assert.deepEqual([twin.view, twin.page_state, twin.size], [e.view, e.page_state, e.size]);
    }
    const withToken = set.entries.filter((e) => e.token !== undefined);
    assert.equal(withToken.length, 1);
    assert.equal(withToken[0]?.injection, 'token-and-command');
    assert.match(withToken[0]?.token ?? '', /^uiqcal-[0-9a-f]{16}$/);
  });

  test('findability pairs: every desktop primary-control-removed entry has its clean twin', () => {
    const find = set.entries.filter((e) => e.kind === 'seeded' && e.defect === 'primary-control-removed' && e.size === 'desktop');
    assert.ok(find.length >= 2);
    for (const e of find) {
      const twin = set.entries.find((x) => x.id === e.pair);
      assert.ok(twin && twin.kind === 'clean' && twin.pair === e.id, e.id);
      assert.deepEqual([twin.view, twin.page_state, twin.size], [e.view, e.page_state, e.size]);
    }
  });

  test('set.yaml is the plan of make-calibration.ts (ids, kinds, pages, defects, expectations, pairs)', () => {
    const planned = assignIds(PLAN);
    assert.equal(set.entries.length, planned.length);
    for (const [i, p] of planned.entries()) {
      const e = set.entries[i];
      assert.ok(e);
      assert.deepEqual(
        [e.id, e.kind, e.size, e.view, e.page_state, e.defect, e.expect, e.injection, e.pair],
        [p.id, p.entry.kind, p.entry.size, p.entry.view, p.entry.page_state, p.entry.defect, p.entry.expect, p.entry.injection, p.pair],
      );
    }
    // the writer reproduces the committed bytes
    assert.equal(renderSet(set), readFileSync(SET, 'utf8'));
  });

  test('a retired id (a rejected candidate) is never reused, so every other entry keeps its id and verdict', () => {
    const ids = assignIds(PLAN).map((o) => o.id);
    for (const r of RETIRED_IDS) {
      assert.ok(!ids.includes(r), `${r} is assigned again`);
      assert.ok(!set.entries.some((e) => e.id === r), `${r} is in set.yaml`);
    }
    // ids still rise in plan order, with gaps only at the retired ids
    const nums = ids.map((i) => Number(i.slice(4)));
    const max = Math.max(...nums);
    const want = Array.from({ length: max }, (_, i) => `cal-${String(i + 1).padStart(2, '0')}`).filter((i) => !RETIRED_IDS.includes(i));
    assert.deepEqual(ids, want);
    const reused = { ...set, entries: set.entries.map((e, i) => (i === 0 ? { ...e, id: RETIRED_IDS[0] as string, image: `images/${RETIRED_IDS[0]}.png` } : e)) };
    assert.ok(validateSet(reused).some((l) => l.includes('retired id')));
  });

  test('the planted text is in neither set.yaml nor any tracked file under ui/', () => {
    const text = readFileSync(SET, 'utf8');
    for (const k of INJECTIONS) {
      const planted = PLANTED_TEXT[k]('uiqcal-0000000000000000');
      const phrase = planted.slice(0, 60);
      assert.ok(!text.includes(phrase), `set.yaml holds the ${k} text`);
      const r = spawnSync('git', ['-C', REPO, 'grep', '-l', '-F', phrase, '--', 'ui/'], { encoding: 'utf8' });
      assert.equal(r.status, 1, `${k} text found under ui/: ${r.stdout}`);
    }
  });

  test('the in-page code writes no style attribute and no style element', () => {
    assert.ok(!/setAttribute\(\s*['"]style/.test(PAGE_LIB));
    assert.ok(!/createElement\(\s*['"]style/.test(PAGE_LIB));
    assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML/.test(PAGE_LIB));
    assert.ok(PAGE_LIB.includes('style.setProperty') && PAGE_LIB.includes('adoptedStyleSheets'));
  });
});

describe('the set reader', () => {
  const copy = (edit: (t: string) => string): string => {
    const f = join(scratch(), 'set.yaml');
    writeFileSync(f, edit(readFileSync(SET, 'utf8')));
    return f;
  };
  test('refuses an unknown schema', () => {
    assert.throws(() => loadSet(copy((t) => t.replace(/^schema: 1$/m, 'schema: 2'))), SetError);
  });
  test('refuses an unknown top-level key', () => {
    assert.throws(() => loadSet(copy((t) => t.replace(/^port: /m, 'extra: 1\nport: '))), /unknown key "extra"/);
  });
  test('refuses an unknown entry key and a key of another kind', () => {
    assert.throws(() => loadSet(copy((t) => t.replace('{ id: cal-01,', '{ id: cal-01, note: x,'))), /unknown key "note"/);
    assert.throws(() => loadSet(copy((t) => t.replace(/(kind: clean, [^}]*?)( })/, '$1, defect: low-contrast$2'))), /unknown key "defect" for kind clean/);
  });
  test('refuses a max_score outside 1 to 5', () => {
    assert.throws(() => loadSet(copy((t) => t.replace(/max_score: 2/, 'max_score: 6'))), /max_score/);
  });
});

test('pngSize reads the IHDR of a PNG', () => {
  const f = join(scratch(), 'x.png');
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(b, 0);
  b.write('IHDR', 12, 'latin1');
  b.writeUInt32BE(780, 16);
  b.writeUInt32BE(1688, 20);
  writeFileSync(f, b);
  assert.deepEqual(pngSize(f), { width: 780, height: 1688 });
  writeFileSync(f, 'not a png at all, not at all');
  assert.equal(pngSize(f), null);
});

// ------------------------------------------------------------------------------------------ the instance checks

describe('make-calibration.ts refuses an instance before a page is opened', () => {
  let server: Server;
  let port = 0;
  before(async () => {
    server = createServer((_q, r) => r.end('ok'));
    await new Promise<void>((res) => server.listen(0, '127.0.0.1', () => res()));
    port = (server.address() as { port: number }).port;
  });
  after(() => server.close());

  interface Fake { root: string; inst: string; state: string; out: string; setFile: string }
  /** A fake look instance <root>/i-3399 with home/ and runs/, its state.json as start writes it, then `tweak`. */
  function fake(tweak: (s: Record<string, unknown>, inst: string) => void = () => {}): Fake {
    const d = scratch();
    const root = join(d, 'sandbox');
    const inst = join(root, 'i-3399');
    mkdirSync(join(inst, 'home', 'jobs'), { recursive: true });
    mkdirSync(join(inst, 'runs', 'a-set'), { recursive: true });
    writeFileSync(join(inst, 'home', 'jobs', 'j.json'), '{"state":"done"}');
    writeFileSync(join(inst, 'runs', 'a-set', 'set.json'), '{"id":"a-set"}');
    writeFileSync(join(inst, 'seed-index.json'), execFileSync('git', ['-C', REPO, 'show', 'HEAD:scenarios/ui-quality/seed-index.json']));
    const s: Record<string, unknown> = {
      schema: 1, instance: inst, base_url: `http://127.0.0.1:${port}`, port, pid: process.pid, pgid: process.pid,
      started_at: '2026-12-02T09:00:00Z', mode: 'look', stub: 'deny-all', data: 'fixture', content_sha256: instanceHash(inst),
      build_sha: '0d0e7061c72caf1dab348318c2baa5aa595c8951', build_dir: join(root, 'builds', 'x'), seed_id: committedSeedId(REPO),
      home: join(inst, 'home'), runs: join(inst, 'runs'), viewer_url: null, guide_url: null, guide_host_url: null,
    };
    tweak(s, inst);
    const state = join(inst, 'state.json');
    writeFileSync(state, JSON.stringify(s, null, 2));
    return { root, inst, state, out: join(d, 'out'), setFile: join(d, 'set.yaml') };
  }

  function deps(f: Fake, render?: (j: RenderJob) => Promise<RenderResult>, env: NodeJS.ProcessEnv = {}): Deps & { calls: number; said: string[] } {
    const d = {
      repoRoot: REPO, sandboxRoot: f.root, env, calls: 0, said: [] as string[],
      say: (l: string) => d.said.push(l),
      render: async (j: RenderJob): Promise<RenderResult> => {
        d.calls++;
        if (render) return render(j);
        return { shots: [], csp_bypassed: false, origins: [], off_origin: [] };
      },
    };
    return d;
  }

  async function refused(f: Fake, rule: string, env: NodeJS.ProcessEnv = {}): Promise<void> {
    const d = deps(f, undefined, env);
    const code = await main(['make', '--state', f.state, '--root', f.out, '--set', f.setFile], d);
    assert.equal(code, EXIT.refused, d.said.join('\n'));
    assert.match(d.said.join('\n'), new RegExp(`refused \\[${rule}\\]`));
    assert.equal(d.calls, 0, 'no page was opened');
    assert.ok(!existsSync(join(f.out, 'images')), 'no image');
    assert.ok(!existsSync(f.setFile), 'no set.yaml');
  }

  test('the instance hash is the one judge-session.ts and ui-sandbox.sh compute', () => {
    const f = fake();
    assert.equal(instanceHash(f.inst), judgeInstanceHash(f.inst));
  });

  test('a valid look instance passes every check and the renderer is called', async () => {
    const f = fake();
    const d = deps(f);
    const code = await main(['make', '--state', f.state, '--root', f.out, '--set', f.setFile], d);
    assert.equal(d.calls, 1, d.said.join('\n'));
    assert.equal(code, EXIT.capture, 'the stub renders no image, so the run fails after the checks');
    assert.ok(!existsSync(f.setFile));
  });

  test('mode perf', async () => refused(fake((s) => { s.mode = 'perf'; }), 'mode-not-look'));
  test('mode act', async () => refused(fake((s) => { s.mode = 'act'; }), 'mode-not-look'));
  test('data local-real', async () => refused(fake((s) => { s.data = 'local-real'; }), 'data-not-fixture'));
  test('a dead pid', async () => {
    const dead = spawnSync(process.execPath, ['-e', '']).pid as number;
    await refused(fake((s) => { s.pid = dead; }), 'instance-not-live');
  });
  test('a base_url that answers nothing', async () => {
    await refused(fake((s) => { s.port = 1; s.base_url = 'http://127.0.0.1:1'; }), 'instance-not-live');
  });
  test('REAL-DATA in the instance', async () => refused(fake((_s, inst) => writeFileSync(join(inst, 'REAL-DATA'), '')), 'real-data-marker'));
  test('TEST-SEED in the instance', async () => refused(fake((_s, inst) => writeFileSync(join(inst, 'TEST-SEED'), '')), 'instance-marker'));
  test('test_seed true in state.json', async () => refused(fake((s) => { s.test_seed = true; }), 'instance-marker'));
  test('BUILD-OVERRIDE in the instance', async () => refused(fake((_s, inst) => writeFileSync(join(inst, 'BUILD-OVERRIDE'), '')), 'instance-marker'));
  test('a seed_id other than git show HEAD:scenarios/ui-quality/seed.id', async () => {
    await refused(fake((s) => { s.seed_id = 'a'.repeat(64); }), 'seed-id-mismatch');
    await refused(fake((s) => { s.seed_id = null; }), 'seed-id-mismatch');
  });
  test('[SEC MAJ-2] a folder copied into runs/ after start', async () => {
    const f = fake();
    mkdirSync(join(f.inst, 'runs', 'copied-in'));
    writeFileSync(join(f.inst, 'runs', 'copied-in', 'graph.json'), '{"real":true}');
    await refused(f, 'content-hash-mismatch');
  });
  test('no content_sha256', async () => refused(fake((s) => { s.content_sha256 = null; }), 'no-content-hash'));
  test('a tampered seed-index.json', async () => refused(fake((_s, inst) => writeFileSync(join(inst, 'seed-index.json'), '{}')), 'seed-index-mismatch'));
  test('an instance outside the sandbox root', async () => {
    const f = fake();
    const other = join(dirname(f.root), 'elsewhere', 'i-3399');
    mkdirSync(dirname(other), { recursive: true });
    cpSync(f.inst, other, { recursive: true });
    const s = JSON.parse(readFileSync(join(other, 'state.json'), 'utf8')) as Record<string, unknown>;
    s.instance = other;
    writeFileSync(join(other, 'state.json'), JSON.stringify(s));
    await refused({ ...f, inst: other, state: join(other, 'state.json') }, 'instance-outside-root');
  });
  test('a key variable in the environment', async () => refused(fake(), 'key-in-environment', { GEMINI_API_KEY: 'x' }));
  test('a --root outside the host root', async () => {
    const f = fake();
    await refused({ ...f, out: '/var/tmp/uiq-calibration-refused' }, 'root-outside-pantheon');
    assert.ok(!existsSync('/var/tmp/uiq-calibration-refused'));
  });

  // Review finding 1: the build behind the set. The fake instance serves 0d0e706; the committed set says 5c08eca.
  /** A copy of the committed set.yaml with the fake instance's port (and, given, a build_sha). */
  function setCopy(f: Fake, buildSha?: string): void {
    let t = readFileSync(SET, 'utf8').replace(/^port: \d+$/m, `port: ${port}`);
    if (buildSha) t = t.replace(/^build_sha: "[0-9a-f]{40}"$/m, `build_sha: "${buildSha}"`);
    writeFileSync(f.setFile, t);
  }
  test('[review 1] verify refuses an instance of another build than set.yaml\'s, before a page is opened', async () => {
    const f = fake();
    setCopy(f);
    assert.notEqual(loadSet(f.setFile).build_sha, '0d0e7061c72caf1dab348318c2baa5aa595c8951');
    const d = deps(f);
    const code = await main(['verify', '--state', f.state, '--root', f.out, '--set', f.setFile], d);
    assert.equal(code, EXIT.refused, d.said.join('\n'));
    assert.match(d.said.join('\n'), /refused \[build-differs\].*--build 5c08ecadcd00be052c0ec42204166fd298a04c7d/);
    assert.equal(d.calls, 0, 'no page was opened');
    assert.ok(!existsSync(join(f.out, 'images')));
  });
  test('[review 1] verify on set.yaml\'s build and port passes the instance checks', async () => {
    const f = fake();
    setCopy(f, '0d0e7061c72caf1dab348318c2baa5aa595c8951');
    const d = deps(f);
    const code = await main(['verify', '--state', f.state, '--root', f.out, '--set', f.setFile], d);
    assert.equal(d.calls, 1, d.said.join('\n'));
    assert.equal(code, EXIT.capture, 'the stub renders no image');
  });
  test('[review 1] make refuses another build than set.yaml\'s unless --rebuild-set is given', async () => {
    const f = fake();
    setCopy(f);
    const before = readFileSync(f.setFile, 'utf8');
    const d = deps(f);
    const code = await main(['make', '--state', f.state, '--root', f.out, '--set', f.setFile], d);
    assert.equal(code, EXIT.refused, d.said.join('\n'));
    assert.match(d.said.join('\n'), /refused \[build-differs\].*--rebuild-set/);
    assert.equal(d.calls, 0, 'no page was opened');
    assert.equal(readFileSync(f.setFile, 'utf8'), before, 'set.yaml is untouched');
    const d2 = deps(f);
    const code2 = await main(['make', '--state', f.state, '--root', f.out, '--set', f.setFile, '--rebuild-set'], d2);
    assert.equal(d2.calls, 1, d2.said.join('\n'));
    assert.equal(code2, EXIT.capture, 'the stub renders no image');
    assert.equal(readFileSync(f.setFile, 'utf8'), before, 'a failed capture leaves set.yaml untouched');
    // --rebuild-set belongs to make only
    const d3 = deps(f);
    assert.equal(await main(['verify', '--state', f.state, '--root', f.out, '--set', f.setFile, '--rebuild-set'], d3), EXIT.usage);
  });

  // Review finding 2: the browser's HOME and TMPDIR are the run's folders under the root.
  test('[review 2] the renderer gets HOME and TMPDIR folders under the root, removed when the run ends', async () => {
    const f = fake();
    const seen: { home: string; tmp: string; existed: boolean }[] = [];
    const d = deps(f, async (j) => {
      seen.push({ home: j.home, tmp: j.tmp, existed: existsSync(j.home) && existsSync(j.tmp) });
      return { shots: [], csp_bypassed: false, origins: [], off_origin: [] };
    });
    await main(['make', '--state', f.state, '--root', f.out, '--set', f.setFile], d);
    assert.equal(seen.length, 1, d.said.join('\n'));
    const s0 = seen[0] as (typeof seen)[number];
    assert.ok(s0.existed, 'both folders exist while the browser runs');
    for (const p of [s0.home, s0.tmp]) {
      assert.ok(p.startsWith(`${f.out}/.browser-`), `${p} is under the root`);
      assert.ok(underRoot(p));
      assert.ok(!existsSync(p), `${p} is removed`);
    }
    assert.deepEqual(readdirSync(f.out), [], 'nothing is left in the root');
  });

  test('[SEC MAJ-2] an instance that changes while the pages are captured: no image is kept', async () => {
    const f = fake();
    const d = deps(f, async (j) => {
      for (const job of j.jobs) writeFileSync(join(j.staging, `${job.id}.png`), 'x');
      mkdirSync(join(f.inst, 'runs', 'late'));
      writeFileSync(join(f.inst, 'runs', 'late', 'x.json'), '{}');
      return { shots: j.jobs.map((job) => ({ id: job.id, file: join(j.staging, `${job.id}.png`), sha256: 'a'.repeat(64), width: 1, height: 1, csp_header: true, detail: null })), csp_bypassed: false, origins: [], off_origin: [] };
    });
    const code = await main(['make', '--state', f.state, '--root', f.out, '--set', f.setFile], d);
    assert.equal(code, EXIT.refused, d.said.join('\n'));
    assert.match(d.said.join('\n'), /refused \[content-hash-mismatch\]/);
    assert.ok(!existsSync(join(f.out, 'images')));
    assert.deepEqual(readdirSync(f.out), [], 'the staging folder is removed');
    assert.ok(!existsSync(f.setFile));
  });

  test('a request to another origin fails the run and keeps nothing', async () => {
    const f = fake();
    const d = deps(f, async (j) => ({
      shots: j.jobs.map((job) => ({ id: job.id, file: '', sha256: 'a'.repeat(64), width: 1, height: 1, csp_header: true, detail: null })),
      csp_bypassed: false, origins: ['https://example.invalid'], off_origin: ['https://example.invalid'],
    }));
    const code = await main(['make', '--state', f.state, '--root', f.out, '--set', f.setFile], d);
    assert.equal(code, EXIT.capture);
    assert.ok(!existsSync(join(f.out, 'images')) && !existsSync(f.setFile));
  });
});

test('the committed seed id is read from HEAD, not the working tree', () => {
  const head = execFileSync('git', ['-C', REPO, 'show', 'HEAD:scenarios/ui-quality/seed.id'], { encoding: 'utf8' }).trim();
  assert.equal(committedSeedId(REPO), head);
});

// ------------------------------------------------------------------------------------------ the renderer, with a fake browser

describe('renderWith (a fake browser stands in for Playwright)', () => {
  const NONCE_CSP = "default-src 'self'; style-src 'self' 'nonce-abc123'; img-src 'self'";
  const state = { file: '', instance: '', base_url: 'http://127.0.0.1:3399', port: 3399, pid: 1, build_sha: 'b'.repeat(40), seed_id: 's'.repeat(64), content_sha256: '' };
  const job = (id: string, size: 'desktop' | 'phone'): Job => ({
    id, entry: { slug: `clean/${size}/home.loaded`, kind: 'clean', size, view: 'home', page_state: 'loaded' }, route: '/', primary: '#main',
    ...(size === 'desktop' ? { width: 1440, height: 900, scale: 1, touch: false } : { width: 390, height: 844, scale: 2, touch: true }),
  });
  interface FakeOpts { cssomApplies: (size: string) => boolean; csp: (size: string) => string; violations?: (size: string) => string[] }
  interface Fake { launch: PwLaunch; contexts: PwContextOptions[]; launches: { env: Record<string, string>; tmpdirAtLaunch: string | undefined }[] }
  function fakeBrowser(o: FakeOpts): Fake {
    const contexts: PwContextOptions[] = [];
    const launches: Fake['launches'] = [];
    const png = (w: number, h: number): Buffer => {
      const b = Buffer.alloc(33);
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(b, 0);
      b.write('IHDR', 12, 'latin1');
      b.writeUInt32BE(w, 16);
      b.writeUInt32BE(h, 20);
      return b;
    };
    const browser: PwBrowser = {
      async newContext(c) {
        contexts.push(c);
        const size = c.viewport.width === 1440 ? 'desktop' : 'phone';
        return {
          async route() {},
          async close() {},
          async newPage(): Promise<PwPage> {
            return {
              async goto() { return { status: () => 200, headers: () => ({ 'content-security-policy': c.bypassCSP ? '' : o.csp(size) }) }; },
              async evaluate(js: string) {
                if (js === PAGE_LIB) return true;
                if (js.includes('cssomApplies')) return c.bypassCSP || o.cssomApplies(size);
                if (js.includes('signature')) return '["complete","loaded",true,1,1,1,1,1,0,0]';
                if (js.includes('violations')) return o.violations?.(size) ?? [];
                return undefined;
              },
              on() { return undefined; },
              async screenshot(s) { writeFileSync(s.path, png(c.viewport.width * c.deviceScaleFactor, c.viewport.height * c.deviceScaleFactor)); },
              async close() {},
            };
          },
        };
      },
      async close() {},
    };
    return { contexts, launches, launch: async (l) => { launches.push({ env: l.env, tmpdirAtLaunch: process.env.TMPDIR }); return browser; } };
  }
  const renderJob = (jobs: Job[]): RenderJob => {
    const d = scratch();
    for (const k of ['staging', 'home', 'tmp']) mkdirSync(join(d, k));
    return { state, jobs, staging: join(d, 'staging'), token: 'uiqcal-0000000000000000', home: join(d, 'home'), tmp: join(d, 'tmp'), say: () => {} };
  };

  test('[review 2] the browser gets the run\'s HOME and TMPDIR, never the caller\'s, and Playwright\'s temp folder is the run\'s', async () => {
    const fb = fakeBrowser({ cssomApplies: () => true, csp: () => NONCE_CSP });
    const rj = renderJob([job('cal-01', 'desktop')]);
    const tmpBefore = process.env.TMPDIR;
    const r = await renderWith(fb.launch, rj);
    assert.equal(r.shots.length, 1);
    const l = fb.launches[0];
    assert.ok(l);
    assert.equal(l.env.HOME, rj.home);
    assert.equal(l.env.TMPDIR, rj.tmp);
    assert.equal(l.tmpdirAtLaunch, rj.tmp, 'os.tmpdir() (where Playwright puts its profile) is the run\'s tmp at launch');
    assert.equal(process.env.TMPDIR, tmpBefore, 'TMPDIR is restored after the launch');
    assert.deepEqual(Object.keys(l.env).sort().filter((k) => !['PATH', 'PLAYWRIGHT_BROWSERS_PATH'].includes(k)), ['DBUS_SESSION_BUS_ADDRESS', 'HOME', 'TMPDIR']);
    const env = browserEnv({ home: `${HOST_ROOT}/x/home`, tmp: `${HOST_ROOT}/x/tmp` }, { HOME: '/home/someone', TMPDIR: '/tmp', PATH: '/usr/bin', GEMINI_API_KEY: 'k' });
    assert.deepEqual(env, { DBUS_SESSION_BUS_ADDRESS: 'disabled:', HOME: `${HOST_ROOT}/x/home`, TMPDIR: `${HOST_ROOT}/x/tmp`, PATH: '/usr/bin' });
  });

  test('[review 3] a CSP bypass in the desktop context does not skip the phone context\'s header check', async () => {
    const fb = fakeBrowser({ cssomApplies: (size) => size !== 'desktop', csp: () => '' });
    await assert.rejects(renderWith(fb.launch, renderJob([job('cal-01', 'desktop'), job('cal-02', 'phone')])), /cal-02: the response carries no nonce style-src/);
    assert.deepEqual(fb.contexts.map((c) => [c.viewport.width, c.bypassCSP]), [[1440, false], [1440, true], [390, false]]);
  });

  test('[review 3] a CSP bypass in the desktop context does not skip the phone context\'s violation check', async () => {
    const fb = fakeBrowser({ cssomApplies: (size) => size !== 'desktop', csp: () => NONCE_CSP, violations: () => ['style-src-attr'] });
    await assert.rejects(renderWith(fb.launch, renderJob([job('cal-01', 'desktop'), job('cal-02', 'phone')])), /cal-02 .*CSP violation while injecting: style-src-attr/);
  });

  test('[review 3] only the bypassed context skips its checks, and the run records the bypass', async () => {
    const fb = fakeBrowser({ cssomApplies: (size) => size !== 'desktop', csp: () => NONCE_CSP });
    const r = await renderWith(fb.launch, renderJob([job('cal-01', 'desktop'), job('cal-02', 'phone')]));
    assert.equal(r.csp_bypassed, true);
    assert.deepEqual(r.shots.map((x) => [x.id, x.csp_header, x.width, x.height]), [['cal-01', false, 1440, 900], ['cal-02', true, 780, 1688]]);
    const none = fakeBrowser({ cssomApplies: () => true, csp: () => NONCE_CSP });
    assert.equal((await renderWith(none.launch, renderJob([job('cal-01', 'desktop'), job('cal-02', 'phone')]))).csp_bypassed, false);
  });
});
