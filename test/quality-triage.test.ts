import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { deflateSync } from 'node:zlib';
import {
  TRIAGE_SCHEMA,
  TRIAGE_KIND,
  readTriageConfig,
  readOverlayTriageOptions,
  triageRunCrawl,
  triageCaptureIndex,
  parseTriageFile,
  assertNoSecrets,
  writeTriageFile,
  TriageError,
  TriageSecError,
} from '../src/quality/triage.ts';
import { checkCommand } from '../src/quality/cli.ts';
import { HOST_ROOT, HOST_SCRATCH } from './helpers/host-root.ts';

const REPO = process.cwd();
const TMP = mkdtempSync(join(tmpdir(), 'ariadne-triage-test-'));
after(() => rmSync(TMP, { recursive: true, force: true }));

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]!;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function makePng(w: number, h: number, seedByte: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const rowLen = 1 + w * 3;
  const raw = Buffer.alloc(rowLen * h);
  for (let y = 0; y < h; y++) {
    raw[y * rowLen] = 0;
    raw[y * rowLen + 1] = seedByte & 0xff;
    raw[y * rowLen + 2] = (seedByte * 7 + y) & 0xff;
    raw[y * rowLen + 3] = (seedByte * 13) & 0xff;
  }
  const idat = deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

interface SyntheticStateSpec {
  id: string;
  route: string;
  dialogs?: string[];
  shot?: { w: number; h: number; seed: number } | null;
  controls?: Array<{
    key: string;
    role: string;
    name: string;
    box: { x: number; y: number; width: number; height: number };
    navLandmark?: string | null;
  }>;
}

interface SyntheticFinding {
  state: string;
  path: string;
  check: string;
  class: 'decisive' | 'judge-confirms';
  severity: 'major' | 'minor' | 'info';
  boxes: Array<{ x: number; y: number; width: number; height: number }>;
  tiles: number[];
  controls?: string[];
  evidence?: string;
}

function makeSyntheticRun(opts: {
  dirName: string;
  target?: string;
  member?: string;
  vw?: number;
  vh?: number;
  signIn?: string | null;
  states: SyntheticStateSpec[];
  findings?: SyntheticFinding[] | null;
}): string {
  const dir = join(TMP, opts.dirName);
  const shots = join(dir, 'screenshots');
  mkdirSync(shots, { recursive: true });
  const vw = opts.vw ?? 100;
  const vh = opts.vh ?? 100;
  const member = opts.member ?? 'desktop';
  const target = opts.target ?? 'demo';
  const runId = opts.dirName;

  const states = opts.states.map((s) => {
    let screenshot: { path: string; width: number; height: number } | null = null;
    if (s.shot !== null) {
      const sh = s.shot ?? { w: vw, h: vh, seed: s.id.charCodeAt(0) };
      const rel = `screenshots/${s.id}.png`;
      writeFileSync(join(dir, rel), makePng(sh.w, sh.h, sh.seed));
      screenshot = { path: rel, width: sh.w, height: sh.h };
    }
    return {
      id: s.id,
      route: s.route,
      url: `https://example.test${s.route}`,
      title: s.id,
      dialogs: (s.dialogs ?? []).map((title) => ({ title })),
      screenshot,
      controls: (s.controls ?? []).map((c) => ({
        key: c.key,
        role: c.role,
        name: c.name,
        box: c.box,
        navLandmark: c.navLandmark ?? null,
        visibility: 'visible',
      })),
    };
  });

  const graph = {
    snapshot: {
      id: runId,
      schemaVersion: 2,
      target,
      viewport: { name: member, width: vw, height: vh },
      startUrl: 'https://example.test/',
      ...(opts.signIn ? { signIn: { email: opts.signIn } } : {}),
    },
    states,
    edges: [],
  };
  writeFileSync(join(dir, 'graph.json'), JSON.stringify(graph, null, 2));

  if (opts.findings !== null) {
    const findingsDoc = {
      schema: 1,
      kind: 'ariadne-quality-findings',
      rules_version: '1.0.0',
      run: runId,
      target,
      member: { name: member, width: vw, height: vh },
      signed_in: Boolean(opts.signIn),
      facts: 'stored',
      findings: (opts.findings ?? []).map((f, idx) => ({
        id: `q-${String(idx).padStart(12, '0')}`,
        state: f.state,
        path: f.path,
        check: f.check,
        class: f.class,
        severity: f.severity,
        boxes: f.boxes,
        tiles: f.tiles,
        controls: f.controls ?? [],
        evidence: f.evidence ?? f.check,
      })),
      undecided: {},
      excluded: [],
    };
    writeFileSync(join(dir, 'findings.json'), JSON.stringify(findingsDoc, null, 2));
  }
  return dir;
}

describe('triage-and-judge [AC1, AC3, AC12]: crawl form, determinism, config-only rule, SEC', () => {
  test('[AC1] emits Q4 triage.json with all judged and not_judged reasons, per-tile criteria, and byte-identical determinism', () => {
    const dir = makeSyntheticRun({
      dirName: 'syn-desktop-1',
      vw: 100,
      vh: 100,
      states: [
        { id: 's1', route: '/home?tab=overview', shot: { w: 100, h: 100, seed: 11 } },
        { id: 's2', route: '/home?tab=dup', shot: { w: 100, h: 100, seed: 11 } },
        { id: 's3', route: '/home?tab=second', shot: { w: 100, h: 100, seed: 12 } },
        { id: 's4', route: '/home?tab=flagged', shot: { w: 100, h: 250, seed: 13 } },
        { id: 's5', route: '/broken', shot: null },
        { id: 's6', route: '/narrow', shot: { w: 80, h: 100, seed: 14 } },
        { id: 's7', route: '/list', shot: { w: 100, h: 100, seed: 20 } },
        { id: 's8', route: '/list?p=2', shot: { w: 100, h: 100, seed: 21 } },
        { id: 's9', route: '/list?p=3', shot: { w: 100, h: 100, seed: 22 } },
        { id: 's10', route: '/list?p=4', shot: { w: 100, h: 100, seed: 23 } },
        { id: 's11', route: '/list?p=5', shot: { w: 100, h: 100, seed: 24 } },
        { id: 's12', route: '/list?p=6', shot: { w: 100, h: 100, seed: 25 } },
      ],
      findings: [
        {
          state: 's4',
          path: '/home',
          check: 'overlap',
          class: 'judge-confirms',
          severity: 'major',
          boxes: [{ x: 10, y: 120, width: 40, height: 30 }],
          tiles: [1],
        },
        {
          state: 's8',
          path: '/list',
          check: 'page-overflow',
          class: 'decisive',
          severity: 'major',
          boxes: [{ x: 0, y: 0, width: 120, height: 100 }],
          tiles: [0],
        },
        {
          state: 's9',
          path: '/list',
          check: 'target-size',
          class: 'decisive',
          severity: 'minor',
          boxes: [{ x: 5, y: 5, width: 10, height: 10 }],
          tiles: [0],
        },
        {
          state: 's10',
          path: '/list',
          check: 'target-size',
          class: 'decisive',
          severity: 'minor',
          boxes: [{ x: 5, y: 5, width: 10, height: 10 }],
          tiles: [0],
        },
      ],
    });

    const out1 = join(TMP, 'out-1');
    const out2 = join(TMP, 'out-2');
    const ov = join(REPO, 'scenarios', 'ui-quality', 'flayr-rubric-overlay.yaml');
    const c1 = checkCommand(['--triage', dir, '--overlay', ov, '--out', out1]);
    const c2 = checkCommand(['--triage', dir, '--overlay', ov, '--out', out2]);
    assert.equal(c1, 0);
    assert.equal(c2, 0);

    const raw1 = readFileSync(join(out1, 'triage.json'), 'utf8');
    const raw2 = readFileSync(join(out2, 'triage.json'), 'utf8');
    assert.equal(raw1, raw2, 'two runs must produce byte-identical triage.json');
    assert.ok(!raw1.includes('?tab='), 'query string must be stripped from paths');

    const parsed = parseTriageFile(raw1);
    assert.equal(parsed.schema, TRIAGE_SCHEMA);
    assert.equal(parsed.kind, TRIAGE_KIND);
    assert.equal(parsed.form, 'crawl');
    assert.equal(parsed.rule.r, 0.1);
    assert.equal(parsed.rule.min, 2);
    assert.match(parsed.rule.seed_sha256, /^[0-9a-f]{64}$/);
    assert.equal(parsed.members.length, 1);

    const m = parsed.members[0]!;
    assert.equal(m.judged.length + m.not_judged.length, 12);

    const jById = new Map(m.judged.map((x) => [x.state, x]));
    const njById = new Map(m.not_judged.map((x) => [x.state, x]));

    const j4 = jById.get('s4');
    assert.ok(j4, 'flagged state s4 must be judged');
    assert.equal(j4.path, '/home');
    assert.ok(j4.flags.includes('overlap'));
    const t0 = j4.tiles.find((t) => t.index === 0);
    const t1 = j4.tiles.find((t) => t.index === 1);
    assert.ok(t0 && t1, 's4 should judge tile 0 and flagged tile 1');
    assert.deepEqual(t1.asked, ['readability'], 'flagged later tile asks readability only');

    assert.equal(njById.get('s2')?.reason, 'same-image');
    assert.equal(njById.get('s5')?.reason, 'unjudged');
    assert.match(njById.get('s5')?.detail ?? '', /no screenshot/i);
    assert.equal(njById.get('s6')?.reason, 'unjudged');
    assert.match(njById.get('s6')?.detail ?? '', /80 px wide/i);

    const randomStates = m.judged.filter((x) => x.reason === 'random');
    assert.equal(randomStates.length, 2);

    const njReasons = new Set(m.not_judged.map((x) => x.reason));
    assert.ok(njReasons.has('same-image'));
    assert.ok(njReasons.has('unjudged'));
    assert.ok(njReasons.has('decided-by-code') || njReasons.has('same-screen') || njReasons.has('not-sampled'));
  });

  test('[AC1] refuses a member run with no findings.json and writes nothing', () => {
    const dir = makeSyntheticRun({
      dirName: 'no-findings-run',
      states: [{ id: 's1', route: '/', shot: { w: 100, h: 100, seed: 1 } }],
      findings: null,
    });
    const out = join(TMP, 'out-missing-findings');
    const code = checkCommand(['--triage', dir, '--out', out]);
    assert.equal(code, 1);
    assert.equal(existsSync(join(out, 'triage.json')), false);
  });

  test('[review F10] check --triage refuses an --out beneath an input folder and creates nothing there', () => {
    const dir = makeSyntheticRun({ dirName: 'f10-triage-run', states: [{ id: 's1', route: '/', shot: { w: 100, h: 100, seed: 1 } }], findings: [] });
    const before = readdirSync(dir).sort();
    assert.equal(checkCommand(['--triage', dir, '--out', join(dir, 'triage-out')]), 1);
    assert.deepEqual(readdirSync(dir).sort(), before);
    const out = join(TMP, 'f10-triage-ok');
    assert.equal(checkCommand(['--triage', dir, '--out', out]), 0, 'the same run triages into a folder apart from it');
    assert.equal(existsSync(join(out, 'triage.json')), true);
  });

  test('[review 2, F2] an --out with a symlink followed by a parent component is refused before anything is created', () => {
    const dir = makeSyntheticRun({ dirName: 'r2-f2-run', states: [{ id: 's1', route: '/', shot: { w: 100, h: 100, seed: 1 } }], findings: [] });
    mkdirSync(join(dir, 'sub'));
    const base = mkdtempSync(join(TMP, 'r2-f2-'));
    symlinkSync(join(dir, 'sub'), join(base, 'link'));
    // Not join(): it would collapse the `..` that the file system applies after the link (here: into the run).
    const probe = `${base}/link/../out`;
    const before = readdirSync(dir).sort();
    assert.throws(() => writeTriageFile(probe, '{}\n', { inputs: [dir] }), TriageError);
    assert.equal(checkCommand(['--triage', dir, '--out', probe]), 1);
    assert.deepEqual(readdirSync(dir).sort(), before, 'nothing in the run');
    assert.deepEqual(readdirSync(base), ['link']);
  });

  test('[review 2, F3] check --triage takes one overlay per site, each applied to the runs of its target', () => {
    const runs = ['site-a', 'site-b'].map((target) => makeSyntheticRun({ dirName: `r2-f3-${target}`, target, states: [{ id: 's1', route: '/', shot: { w: 100, h: 100, seed: 1 } }], findings: [] }));
    const overlays = ['site-a', 'site-b'].map((target) => {
      const file = join(TMP, `r2-f3-${target}.yaml`);
      writeFileSync(file, [`target: ${target}`, 'tiling: { min_last_fraction: 0.25 }', ...(target === 'site-b' ? ['not_judged_members: { desktop: "no persona here" }'] : []), ''].join('\n'));
      return file;
    });
    const out = join(TMP, 'r2-f3-out');
    assert.equal(checkCommand(['--triage', ...runs, '--overlay', overlays.join(','), '--out', out]), 0);
    const { members } = parseTriageFile(readFileSync(join(out, 'triage.json'), 'utf8')) as { members: { target: string; judged: unknown[] }[] };
    assert.deepEqual(members.map((m) => [m.target, m.judged.length]), [['site-a', 1], ['site-b', 0]]);
    const repeated = join(TMP, 'r2-f3-repeated');
    assert.equal(checkCommand(['--triage', ...runs, '--overlay', overlays[0]!, '--overlay', overlays[1]!, '--out', repeated]), 0);
    assert.equal(readFileSync(join(repeated, 'triage.json'), 'utf8'), readFileSync(join(out, 'triage.json'), 'utf8'));
    for (const [args, name] of [[[...runs, '--overlay', `${overlays[0]},${overlays[0]}`], 'twice'], [[runs[0]!, '--overlay', overlays.join(',')], 'unused'], [[...runs, runs[0]!, '--overlay', `${overlays[1]},${join(REPO, 'scenarios', 'ui-quality', 'flayr-rubric-overlay.yaml')}`], 'uncovered']] as const) {
      const refused = join(TMP, `r2-f3-${name}`);
      assert.equal(checkCommand(['--triage', ...args, '--out', refused]), 1, name);
      assert.equal(existsSync(join(refused, 'triage.json')), false, name);
    }
  });

  test('[AC3] r, min, seed come only from triage.yaml: CLI refuses --r/--min/--seed and env vars have no effect', () => {
    const cfg = readTriageConfig(REPO);
    assert.equal(cfg.r, 0.1);
    assert.equal(cfg.min, 2);
    assert.equal(typeof cfg.seed, 'string');
    assert.ok(cfg.seed.length > 0);

    for (const flag of ['--r', '--min', '--seed']) {
      const code = checkCommand(['--triage', flag, '0.5', '--out', join(TMP, 'bad-flag')]);
      assert.notEqual(code, 0, `expected CLI to refuse ${flag}`);
    }

    const prevR = process.env.TRIAGE_R;
    const prevSeed = process.env.TRIAGE_SEED;
    process.env.TRIAGE_R = '0.99';
    process.env.TRIAGE_SEED = 'override';
    try {
      const cfg2 = readTriageConfig(REPO);
      assert.deepEqual(cfg2, cfg);
    } finally {
      if (prevR === undefined) delete process.env.TRIAGE_R;
      else process.env.TRIAGE_R = prevR;
      if (prevSeed === undefined) delete process.env.TRIAGE_SEED;
      else process.env.TRIAGE_SEED = prevSeed;
    }
  });

  test('[AC10] ariadne-ui overlay marks tablet member as not_judged with "no calibrated persona at tablet"', () => {
    const tabletDir = makeSyntheticRun({
      dirName: 'ariadne-tablet-1',
      target: 'ariadne-ui',
      member: 'tablet',
      vw: 768,
      vh: 1024,
      states: [{ id: 't1', route: '/runs', shot: { w: 768, h: 1024, seed: 3 } }],
      findings: [],
    });
    const ov = readOverlayTriageOptions(join(REPO, 'scenarios', 'ui-quality', 'overlays', 'ariadne-ui.yaml'));
    const { member } = triageRunCrawl(tabletDir, readTriageConfig(REPO), ov);
    assert.equal(member.judged.length, 0);
    assert.equal(member.not_judged_reason, 'no calibrated persona at tablet');
    assert.equal(member.not_judged[0]?.detail, 'no calibrated persona at tablet');
  });

  test('[AC12] SEC scan refuses query strings, emails, sign-in address, and cookie names in triage output', () => {
    assert.throws(() => assertNoSecrets('{"path":"/x?token=abc"}', null, 'triage.json'), /query/i);
    assert.throws(() => assertNoSecrets('{"note":"user@example.com"}', null, 'triage.json'), /email/i);
    assert.throws(() => assertNoSecrets('{"note":"Set-Cookie: sid=1"}', null, 'triage.json'), /cookie/i);
    assert.throws(() => assertNoSecrets('{"note":"__clerk_db_jwt"}', null, 'triage.json'), /cookie/i);
    assert.throws(() => assertNoSecrets('{"note":"hello alice+test"}', 'alice+test', 'triage.json'), /sign-in/i);
    assert.doesNotThrow(() => assertNoSecrets('{"note":"Need help? Cookie settings"}', null, 'triage.json'));
    // [review F4] Provider token formats (Anthropic, OpenAI, GitHub, JWT) are refused.
    assert.throws(() => assertNoSecrets('{"text":"sk-ant-api03-FakeSynthTokenValue1234567890"}', null, 'judged.json'), TriageSecError);
    assert.throws(() => assertNoSecrets('{"text":"sk-proj-FakeSynthOpenAIToken1234567890"}', null, 'judged.json'), TriageSecError);
    assert.throws(() => assertNoSecrets('{"text":"ghp_FakeSynthGitHubToken1234567890"}', null, 'judged.json'), TriageSecError);
    assert.throws(() => assertNoSecrets('{"text":"eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c"}', null, 'judged.json'), TriageSecError);
  });

  test('[review F11] sampled (random) states carrying a below-fold flag keep flagged later tiles in production triage', () => {
    const dir = makeSyntheticRun({
      dirName: 'f11-random-flagged',
      vw: 100,
      vh: 100,
      states: [
        { id: 's0', route: '/dash', shot: { w: 100, h: 200, seed: 11 } },
        { id: 's1', route: '/dash', shot: { w: 100, h: 200, seed: 22 } },
      ],
      findings: [
        // Same below-fold judge-confirms finding on both distinct states of the same route:
        // s0 is representative (tiles [0, 1]); s1 has no fresh flag so it enters random sample (min=2) and must STILL get tiles [0, 1].
        { state: 's0', path: '/dash', check: 'overlap', class: 'judge-confirms', severity: 'major', boxes: [{ x: 10, y: 120, width: 40, height: 20 }], tiles: [1], controls: ['btn:A', 'btn:B'] },
        { state: 's1', path: '/dash', check: 'overlap', class: 'judge-confirms', severity: 'major', boxes: [{ x: 10, y: 120, width: 40, height: 20 }], tiles: [1], controls: ['btn:A', 'btn:B'] },
      ],
    });
    const { member } = triageRunCrawl(dir, readTriageConfig(REPO));
    const rep = member.judged.find((j) => j.state === 's0')!;
    const sampled = member.judged.find((j) => j.state === 's1')!;
    assert.equal(rep.reason, 'representative');
    assert.equal(sampled.reason, 'random');
    assert.deepEqual(rep.tiles.map((t) => t.index), [0, 1]);
    assert.deepEqual(sampled.tiles.map((t) => t.index), [0, 1], 'sampled flagged state must also include its flagged below-fold tile');
    assert.deepEqual(sampled.tiles[1]!.asked, ['readability']);
  });
});

describe('triage-and-judge [AC2]: reproduction of research triage.mjs', () => {
  test('[AC2] researchFlagsMode matches triage.mjs overlap/edge/doc-overflow rules on synthetic crawl', () => {
    const dir = makeSyntheticRun({
      dirName: 'research-syn',
      vw: 100,
      vh: 100,
      states: [
        {
          id: 'r1',
          route: '/a',
          shot: { w: 100, h: 250, seed: 1 },
          controls: [
            { key: 'b1', role: 'button', name: 'Save', box: { x: 10, y: 120, width: 40, height: 30 } },
            { key: 'b2', role: 'button', name: 'Cancel', box: { x: 20, y: 125, width: 40, height: 30 } },
          ],
        },
        { id: 'r2', route: '/a', shot: { w: 100, h: 100, seed: 2 } },
        { id: 'r3', route: '/a', shot: { w: 100, h: 100, seed: 3 } },
        { id: 'r4', route: '/a', shot: { w: 100, h: 100, seed: 4 } },
      ],
      findings: null,
    });
    const { member } = triageRunCrawl(dir, readTriageConfig(REPO), { researchFlagsMode: true });
    const j1 = member.judged.find((j) => j.state === 'r1');
    assert.ok(j1);
    assert.deepEqual(j1.tiles.map((t) => t.index), [0, 1]);
    assert.equal(member.judged.length, 3);
  });

  test('[AC2] reproduces triage.mjs on host stored signed-in sample (20 states / 21 tiles) when present', (t) => {
    const sample = `${HOST_SCRATCH}/ariadne/lanes/signin/live-runs/flayr-trial-desktop-20261204T231033Z`;
    if (!existsSync(join(sample, 'graph.json'))) {
      t.skip('host signed-in sample not present');
      return;
    }
    const { member } = triageRunCrawl(sample, readTriageConfig(REPO), { researchFlagsMode: true });
    const tiles = member.judged.reduce((a, j) => a + j.tiles.length, 0);
    assert.equal(member.judged.length, 20);
    assert.equal(tiles, 21);
  });

  test('[AC2] reproduces triage.mjs on host flayr-trial runs and compares against check-stored-rules when present', (t) => {
    const desk = `${HOST_ROOT}/shared/ariadne/runs/flayr-trial-desktop-20261205T015150Z`;
    const tab = `${HOST_ROOT}/shared/ariadne/runs/flayr-trial-tablet-20261205T022154Z`;
    const mob = `${HOST_ROOT}/shared/ariadne/runs/flayr-trial-mobile-20261205T031205Z`;
    if (!existsSync(join(desk, 'findings.json'))) {
      t.skip('host flayr-trial runs not present');
      return;
    }
    const cfg = readTriageConfig(REPO);
    const ov = readOverlayTriageOptions(join(REPO, 'scenarios', 'ui-quality', 'flayr-rubric-overlay.yaml'));
    const expectedResearch: Array<[string, number, number]> = [
      [desk, 55, 62],
      [tab, 61, 67],
      [mob, 20, 24],
    ];
    for (const [dir, wantStates, wantTiles] of expectedResearch) {
      const m = triageRunCrawl(dir, cfg, { ...ov, researchFlagsMode: true }).member;
      assert.equal(m.judged.length, wantStates, dir);
      assert.equal(m.judged.reduce((a, j) => a + j.tiles.length, 0), wantTiles, dir);
    }
    const qDesk = triageRunCrawl(desk, cfg, ov).member;
    const qTab = triageRunCrawl(tab, cfg, ov).member;
    const qMob = triageRunCrawl(mob, cfg, ov).member;
    assert.equal(qDesk.judged.length, 55);
    assert.equal(qDesk.judged.reduce((a, j) => a + j.tiles.length, 0), 62);
    assert.equal(qTab.judged.length, 60);
    assert.equal(qTab.judged.reduce((a, j) => a + j.tiles.length, 0), 61);
    assert.equal(qMob.judged.length, 20);
    assert.equal(qMob.judged.reduce((a, j) => a + j.tiles.length, 0), 20);
    for (const [member, states, ratio] of [[qDesk, 86, 0.7209], [qTab, 97, 0.6289], [qMob, 29, 0.6897]] as const) {
      const allStates = member.judged.length + member.not_judged.length;
      assert.equal(allStates, states);
      const tiles = member.judged.reduce((count, row) => count + row.tiles.length, 0);
      assert.equal(Number((tiles / allStates).toFixed(4)), ratio);
    }
  });
});

describe('triage-and-judge [AC4]: capture-index form & earlier-session preservation', () => {
  test('[AC4] selects first page state per view + max(2, ceil(0.10 * rem)), readability from C8 checks, and preserves --earlier', () => {
    const capDir = join(TMP, 'cap-build-1');
    const viewsDir = join(TMP, 'cap-views-1');
    const kfDir = join(TMP, 'cap-kf-1');
    mkdirSync(capDir, { recursive: true });
    mkdirSync(viewsDir, { recursive: true });
    mkdirSync(join(kfDir, 'geometry'), { recursive: true });
    mkdirSync(join(kfDir, 'sweep'), { recursive: true });

    const views = ['app-graph', 'app-overview', 'features'];
    const pageStates = ['loaded', 'empty', 'error', 'partial'];

    const images: any[] = [];
    for (const size of ['desktop', 'phone']) {
      for (const view of views) {
        for (const ps of pageStates) {
          const fname = `${view}--${ps}--${size}.png`;
          const buf = makePng(size === 'desktop' ? 64 : 32, 32, images.length + 1);
          writeFileSync(join(capDir, fname), buf);
          images.push({
            view,
            page_state: ps,
            size,
            kind: 'viewport',
            condition: 'light',
            scroll_stop: 0,
            path: fname,
            sha256: createHash('sha256').update(buf).digest('hex'),
          });
        }
      }
    }
    const indexPath = join(capDir, 'index.json');
    writeFileSync(indexPath, JSON.stringify({
      schema: 1,
      build_sha: 'deadbeef0123456789abcdef0123456789abcdef',
      sizes: {
        desktop: { width: 1440, height: 900 },
        phone: { width: 390, height: 844 },
      },
      images,
    }, null, 2));

    // C8 known-failure files
    writeFileSync(join(kfDir, 'geometry', 'runs-check-3.json'), JSON.stringify({
      schema: 1,
      family: 'geometry',
      view: 'app-overview',
      check: 'check-3',
      sizes: ['desktop'],
    }));
    writeFileSync(join(kfDir, 'sweep', 'flows-check-7.json'), JSON.stringify({
      schema: 1,
      family: 'sweep',
      view: 'features',
      check: 'check-7',
      sizes: ['phone'],
    }));

    const cfg = readTriageConfig(REPO);
    const { file: tri } = triageCaptureIndex({
      indexFile: indexPath,
      config: cfg,
      knownFailuresDir: kfDir,
      repoRoot: REPO,
    });
    assert.equal(tri.form, 'capture-index');
    assert.equal(tri.members.length, 2);

    const desk = tri.members.find((m) => m.member.name === 'desktop')!;
    const phone = tri.members.find((m) => m.member.name === 'phone')!;
    assert.equal(desk.judged.length, 5);
    assert.equal(phone.judged.length, 5);

    for (const v of views) {
      assert.equal(desk.judged.find((j) => j.view === v && j.page_state === 'loaded')?.reason, 'representative');
    }
    const runsDesk = desk.judged.find((j) => j.view === 'app-overview' && j.page_state === 'loaded')!;
    const homeDesk = desk.judged.find((j) => j.view === 'app-graph' && j.page_state === 'loaded')!;
    assert.deepEqual(runsDesk.tiles[0]!.asked, ['hierarchy-density', 'cleanliness', 'readability']);
    assert.deepEqual(homeDesk.tiles[0]!.asked, ['hierarchy-density', 'cleanliness']);

    const flowsPhone = phone.judged.find((j) => j.view === 'features' && j.page_state === 'loaded')!;
    assert.deepEqual(flowsPhone.tiles[0]!.asked, ['hierarchy-density', 'cleanliness', 'readability']);

    // Earlier session retains an unsampled key + its criteria
    const unsampled = desk.not_judged[0]!;
    const earlierPath = join(TMP, 'earlier-session.json');
    writeFileSync(earlierPath, JSON.stringify({
      schema: 1,
      triage: {
        judged: [
          {
            size: 'desktop',
            view: unsampled.view,
            page_state: unsampled.page_state,
            asked: ['hierarchy-density', 'cleanliness', 'readability'],
          },
        ],
      },
    }));
    const { file: tri2 } = triageCaptureIndex({
      indexFile: indexPath,
      config: cfg,
      knownFailuresDir: kfDir,
      repoRoot: REPO,
      earlierFile: earlierPath,
    });
    const desk2 = tri2.members.find((m) => m.member.name === 'desktop')!;
    const retained = desk2.judged.find((j) => j.view === unsampled.view && j.page_state === unsampled.page_state);
    assert.ok(retained, 'earlier session key must be retained');
    assert.ok(retained.tiles[0]!.asked.includes('readability'), 'earlier criteria must be retained');

    // [review F8] An --earlier key missing from the new capture index must be refused, not silently dropped.
    const missingEarlierPath = join(TMP, 'earlier-missing.json');
    writeFileSync(missingEarlierPath, JSON.stringify({
      triage: {
        judged: [
          {
            size: 'desktop',
            view: 'deleted-view',
            page_state: 'gone-state',
            asked: ['hierarchy-density', 'cleanliness'],
          },
        ],
      },
    }));
    assert.throws(
      () => triageCaptureIndex({
        indexFile: indexPath,
        config: cfg,
        knownFailuresDir: kfDir,
        repoRoot: REPO,
        earlierFile: missingEarlierPath,
      }),
      (e: unknown) => e instanceof TriageError && e.message.includes("desktop/deleted-view/gone-state"),
    );
  });

  test('[AC4] selects 22 desktop and 22 phone images on host baseline capture index 4a8ab68 when present', (t) => {
    const idx = `${HOST_SCRATCH}/ariadne/ui-quality/captures/4a8ab68152862f39dfe70a25ba474eac157a75b6/index.json`;
    if (!existsSync(idx)) {
      t.skip('host baseline capture index 4a8ab68 not present');
      return;
    }
    const { file: tri } = triageCaptureIndex({ indexFile: idx, config: readTriageConfig(REPO), repoRoot: REPO });
    const desk = tri.members.find((m) => m.member.name === 'desktop')!;
    const phone = tri.members.find((m) => m.member.name === 'phone')!;
    assert.equal(desk.judged.length, 22);
    assert.equal(phone.judged.length, 22);
    assert.equal(desk.not_judged.length, 34);
    assert.equal(phone.not_judged.length, 34);
  });
});
