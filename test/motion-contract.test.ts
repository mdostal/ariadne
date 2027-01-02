// Story motion-d22-contracts (D22, motion grading, beta): the Q5 motion.json and Q6 motion-edges.json
// contracts (strict readers, atomic 0600 writers), the `motion` config section (strict keys, left out of
// configHash) and the D22 beta boundary. Spec: .pHive/epics/motion-grading/specs/motion-d22-contracts.feature.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildConfig, ConfigError, configHash, DEFAULTS, loadConfig } from '../src/config.ts';
import {
  MOTION_EDGES_FILE, MOTION_EDGES_KIND, MOTION_FILE, MOTION_KIND, MotionContractError, motionEdgeId, motionFindingId,
  motionProbeId, parseMotionEdgesFile, parseMotionFile, readMotionEdgesFile, readMotionFile, UnsupportedMotionEdgesError,
  UnsupportedMotionError, writeMotionEdgesFile, writeMotionFile, type DeclaredAnimation, type MotionEdgesFile,
  type MotionFile, type MotionMeasures,
} from '../src/motion/contract.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'motion-contract-'));
  dirs.push(d);
  return d;
}
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const RUN = 'lab-signed-out-desktop-20261222T120000Z';
const S1 = '0123456789abcdef';
const S2 = 'fedcba9876543210';
const CARD = 'link|Open the card|0';
const HOVER = motionProbeId('hover', CARD);
const FOCUS = motionProbeId('focus', CARD);

function measures(over: Partial<MotionMeasures> = {}): MotionMeasures {
  return {
    total_ms: 160, properties: ['transform'], easings: ['cubic-bezier(0.2, 0, 0, 1)'], iterations: 1, infinite: false,
    travel_px: 2, snap_px: 0, overshoot_px: 0, scale_range: [1, 1], opacity_range: [1, 1], rotate_deg: 0, skew_deg: 0,
    transform_3d: false, pointer_tracking: false, animates_layout: false, neighbour_shift_px: 0, feedback: true,
    ...over,
  };
}

function declared(over: Partial<DeclaredAnimation> = {}): DeclaredAnimation {
  return {
    type: 'css-transition', name: 'transform', properties: ['transform'], duration_ms: 160, delay_ms: 0, iterations: 1,
    easing: 'cubic-bezier(0.2, 0, 0, 1)', finished: false,
    extents: { translate_px: 2, scale: null, opacity: null, rotate_deg: null }, element: null,
    ...over,
  };
}

function q5(): MotionFile {
  return {
    schema: 1,
    kind: MOTION_KIND,
    run: RUN,
    crawler: '0.3.1',
    rules_version: '0.1.0',
    stats: {
      started_at: '2026-12-22T12:00:00.000Z', updated_at: '2026-12-22T12:01:30.000Z', complete: true, sessions: 1,
      states_total: 3, states_measured: 2, probes: 3, frames: 6, settle_ms: 840, settle_capped: 0, blocked_requests: 1,
      limits: { max_states: 200, max_probes_per_state: 12, settle_cap_ms: 3000 },
    },
    probes: [
      {
        id: 'load', state: S1, type: 'load', control: null, frequency_class: 'once',
        enter: {
          declared: [declared({
            type: 'css-animation', name: 'spin', properties: ['transform'], duration_ms: 1000, iterations: null, easing: 'linear',
            extents: { translate_px: null, scale: null, opacity: null, rotate_deg: 360 },
            element: { role: 'progressbar', box: { x: 10, y: 20, width: 32, height: 32 }, busy: false, pause_control: false },
          }), declared({ name: 'opacity', properties: ['opacity'], duration_ms: 300, finished: true, extents: { translate_px: null, scale: null, opacity: [0, 1], rotate_deg: null } })],
          measures: measures({ total_ms: 1000, iterations: 0, infinite: true, travel_px: 0, rotate_deg: 360, pointer_tracking: null, feedback: null }),
        },
        exit: null,
        reduce: null,
        frames: [],
        computed_transitions: null,
      },
      {
        id: HOVER, state: S1, type: 'hover', control: CARD, frequency_class: 'occasional',
        enter: { declared: [declared()], measures: measures() },
        exit: { declared: [declared()], measures: measures({ pointer_tracking: false }) },
        reduce: { declared: [], measures: measures({ total_ms: 0, properties: [], easings: [], iterations: 0, travel_px: 0 }) },
        frames: [0, 19, 39, 63, 95, 159].map((at, i) => ({ phase: 'enter' as const, at_ms: at, path: `motion/${S1}/${HOVER}/f${i}.webp` })),
        computed_transitions: [{ property: 'all', duration_ms: 160 }],
      },
      {
        id: FOCUS, state: S1, type: 'focus', control: CARD, frequency_class: 'occasional',
        enter: { declared: [], measures: measures({ total_ms: 0, properties: [], easings: [], iterations: 0, travel_px: 0, pointer_tracking: null, feedback: false }) },
        exit: { declared: [], measures: measures({ total_ms: 0, properties: [], easings: [], iterations: 0, travel_px: 0, pointer_tracking: null, feedback: false }) },
        reduce: null,
        frames: [],
        computed_transitions: [{ property: 'transform', duration_ms: 160 }, { property: 'box-shadow', duration_ms: 160 }],
      },
    ],
    findings: [
      {
        id: motionFindingId(RUN, S1, HOVER, 'motion-far'), check: 'motion-far', class: 'advisory', severity: 'minor', state: S1,
        probe: HOVER, edge: null, evidence: 'hover travel 12 px (over 8 px)',
      },
      {
        id: motionFindingId(RUN, S1, HOVER, 'motion-transition-all'), check: 'motion-transition-all', class: 'decisive', severity: 'minor', state: S1,
        probe: HOVER, edge: null, evidence: 'link|Open the card|0: transition all 160ms (Vercel guidelines: never transition: all)',
      },
      {
        id: motionFindingId(RUN, S1, motionEdgeId(S1, 'click', 'button|Open|0', S2), 'motion-flight'), check: 'motion-flight', class: 'advisory',
        severity: 'minor', state: S1, probe: null, edge: motionEdgeId(S1, 'click', 'button|Open|0', S2), evidence: 'dialog translate 400 px (over 160 px)',
      },
    ],
    not_reachable: [{ state: S2, reason: 'no entry URL' }],
    not_measurable: [{ state: S1, probe: motionProbeId('hover', 'link|Canvas|0'), reason: 'requestAnimationFrame motion (not visible to getAnimations)' }],
  };
}

function q6(): MotionEdgesFile {
  return {
    schema: 1,
    kind: MOTION_EDGES_KIND,
    run: RUN,
    crawler: '0.3.1',
    signed_in: true,
    stats: { started_at: '2026-12-22T12:00:00.000Z', updated_at: '2026-12-22T12:05:00.000Z', sessions: 2, presses_observed: 2, animations: 1, observe_ms: 42 },
    edges: [
      {
        id: motionEdgeId(S1, 'click', 'button|Open|0', S2), from: S1, to: S2, action: 'click', control: 'button|Open|0',
        started: [declared({
          type: 'css-animation', name: 'dialog-in', properties: ['opacity', 'transform'], duration_ms: 280, easing: 'ease-out',
          extents: { translate_px: 400, scale: [0.96, 1], opacity: [0, 1], rotate_deg: null },
          element: { role: 'dialog', box: { x: 400, y: 200, width: 640, height: 480 }, busy: false, pause_control: false },
        })],
      },
      { id: motionEdgeId(S2, 'navigate', null, null), from: S2, to: null, action: 'navigate', control: null, started: [] },
    ],
  };
}

const mode = (p: string): number => statSync(p).mode & 0o777;

// ---------- Q5 and Q6: round trip, 0600 ----------

test('Q5: a valid motion.json written and read back is equal, and the file is 0600', () => {
  const dir = tmp();
  const file = q5();
  writeMotionFile(dir, file);
  const path = join(dir, MOTION_FILE);
  assert.equal(mode(path), 0o600);
  assert.deepEqual(readMotionFile(dir, RUN), file);
  assert.deepEqual(parseMotionFile(readFileSync(path, 'utf8')), file);
  // Atomic: no temp file is left beside it.
  assert.deepEqual(readdirSync(dir), [MOTION_FILE]);
});

test('Q6: a valid motion-edges.json written and read back is equal, and the file is 0600', () => {
  const dir = tmp();
  const file = q6();
  writeMotionEdgesFile(dir, file);
  const path = join(dir, MOTION_EDGES_FILE);
  assert.equal(mode(path), 0o600);
  assert.deepEqual(readMotionEdgesFile(dir, RUN), file);
  assert.deepEqual(readdirSync(dir), [MOTION_EDGES_FILE]);
});

test('an absent file reads as "motion not measured" (null), not an error', () => {
  const dir = tmp();
  assert.equal(readMotionFile(dir), null);
  assert.equal(readMotionEdgesFile(dir), null);
});

// ---------- Unknown schema or kind ----------

test('Q5: schema 2 or another kind is refused with UnsupportedMotionError naming the file', () => {
  const dir = tmp();
  const path = join(dir, MOTION_FILE);
  for (const over of [{ schema: 2 }, { kind: 'ariadne-quality-findings' }, { kind: MOTION_EDGES_KIND }, { schema: '1' }]) {
    writeFileSync(path, JSON.stringify({ ...q5(), ...over }));
    assert.throws(() => readMotionFile(dir), (e: unknown) => e instanceof UnsupportedMotionError && e.message.includes(path), JSON.stringify(over));
    assert.throws(() => parseMotionFile(JSON.stringify({ ...q5(), ...over })), (e: unknown) => e instanceof UnsupportedMotionError && e.message.includes(MOTION_FILE));
  }
});

test('Q6: schema 2 or another kind is refused with UnsupportedMotionEdgesError naming the file', () => {
  const dir = tmp();
  const path = join(dir, MOTION_EDGES_FILE);
  for (const over of [{ schema: 2 }, { kind: MOTION_KIND }, { kind: undefined }]) {
    writeFileSync(path, JSON.stringify({ ...q6(), ...over }));
    assert.throws(() => readMotionEdgesFile(dir), (e: unknown) => e instanceof UnsupportedMotionEdgesError && e.message.includes(path), JSON.stringify(over));
  }
});

test('a file for another run, or one that is not JSON, is refused naming the file', () => {
  assert.throws(() => parseMotionFile(JSON.stringify(q5()), MOTION_FILE, 'other-run'), /motion\.json is for run lab-signed-out-desktop-20261222T120000Z, not other-run/);
  assert.throws(() => parseMotionFile('{', 'runs/x/motion.json'), (e: unknown) => e instanceof MotionContractError && /runs\/x\/motion\.json is not valid JSON/.test((e as Error).message));
  assert.throws(() => parseMotionEdgesFile('[]'), /motion-edges\.json must be a JSON object/);
});

// ---------- Strict fields ----------

function refusedQ5(edit: (f: MotionFile) => void, pattern: RegExp): void {
  const f = q5();
  edit(f);
  assert.throws(() => parseMotionFile(JSON.stringify(f)), (e: unknown) => e instanceof MotionContractError && pattern.test((e as Error).message));
}

test('Q5 refuses a probe that breaks its type rules', () => {
  refusedQ5((f) => { f.probes[0].control = CARD; }, /probes\[0\]\.control must be null for a load probe/);
  refusedQ5((f) => { f.probes[1].control = null; }, /probes\[1\]\.control is required for a hover probe/);
  refusedQ5((f) => { f.probes[1].id = FOCUS; }, /probes\[1\]\.id must be/);
  refusedQ5((f) => { f.probes[1].id = '../graph'; }, /probes\[1\]\.id must be/);
  refusedQ5((f) => { f.probes[0].frequency_class = 'frequent'; }, /frequency_class must be "once" for a load probe/);
  refusedQ5((f) => { f.probes[1].frequency_class = 'once'; }, /frequency_class must be "once" for a load probe and only for it/);
  refusedQ5((f) => { f.probes[0].exit = structuredClone(f.probes[0].enter); }, /probes\[0\]\.exit must be null for a load probe/);
  refusedQ5((f) => { f.probes[2].enter.measures.pointer_tracking = true; }, /pointer_tracking must be null for a focus probe/);
  refusedQ5((f) => { f.probes[0].enter.measures.feedback = true; }, /feedback must be null for a load probe/);
  refusedQ5((f) => { f.probes.push(structuredClone(f.probes[1])); }, /repeats probe hover-/);
  refusedQ5((f) => { f.probes[1].state = 'Home'; }, /probes\[1\]\.state must be a state id/);
});

test('Q5 refuses measures that are not finite, ranges out of order, and unknown enum values', () => {
  refusedQ5((f) => { f.probes[1].enter.measures.travel_px = -1; }, /travel_px must be a finite number >= 0/);
  refusedQ5((f) => { (f.probes[1].enter.measures as { total_ms: unknown }).total_ms = '160'; }, /total_ms must be a finite number/);
  refusedQ5((f) => { f.probes[1].enter.measures.scale_range = [1.1, 0.9]; }, /scale_range must be \[min, max\] with min <= max/);
  refusedQ5((f) => { (f.probes[1].type as string) = 'click'; }, /probes\[1\]\.type must be one of load, hover, focus/);
  refusedQ5((f) => { (f.findings[0].class as string) = 'judge'; }, /findings\[0\]\.class must be one of decisive, advisory, preference/);
  refusedQ5((f) => { (f.findings[0].check as string) = 'motion-fun'; }, /findings\[0\]\.check must be one of/);
  refusedQ5((f) => { f.rules_version = 'v1'; }, /rules_version must be a semver string/);
});

test('Q5 frame paths stay inside motion/<state>/<probe>/', () => {
  for (const bad of ['../graph.json', `motion/${S1}/${HOVER}/../../x.webp`, `motion/${S2}/${HOVER}/f0.webp`, `motion/${S1}/${HOVER}/f0.svg`, `/etc/passwd`]) {
    refusedQ5((f) => { f.probes[1].frames[0].path = bad; }, /frames\[0\]\.path must be motion\//);
  }
});

test('Q5 findings point at a probe, except motion-flight, which points at a Q6 edge', () => {
  refusedQ5((f) => { f.findings[0].probe = null; }, /findings\[0\]\.probe must be a probe id for motion-far/);
  refusedQ5((f) => { f.findings[0].edge = f.findings[2].edge; }, /findings\[0\]\.edge must be null for motion-far/);
  refusedQ5((f) => { f.findings[2].edge = null; }, /findings\[2\]\.edge must be a Q6 edge record id/);
  refusedQ5((f) => { f.findings[2].probe = HOVER; }, /findings\[2\]\.probe must be null for motion-flight/);
  refusedQ5((f) => { f.findings[1].probe = null; }, /findings\[1\]\.probe must be a probe id for motion-transition-all/);
});

test('free text holding private data or control characters is refused, and the writer then writes nothing', () => {
  refusedQ5((f) => { f.findings[0].evidence = 'hover on the card of jo@example.com'; }, /evidence holds an email-shaped string/);
  refusedQ5((f) => { f.not_reachable[0].reason = 'redirected to /x?token=abc'; }, /reason holds query text/);
  refusedQ5((f) => { f.probes[1].control = 'link|Open‮card|0'; }, /control contains a control, format or line-separator character/);
  refusedQ5((f) => { f.findings[0].evidence = 'x'.repeat(301); }, /evidence is longer than 300 characters/);
  const dir = tmp();
  const bad = q5();
  bad.findings[0].evidence = 'Authorization: Bearer abcdefghijklmnop';
  assert.throws(() => writeMotionFile(dir, bad), MotionContractError);
  assert.equal(existsSync(join(dir, MOTION_FILE)), false);
  assert.deepEqual(readdirSync(dir), []);
});

test('Q6 refuses a press without its control, a repeated record and a bad state id', () => {
  const refused = (edit: (f: MotionEdgesFile) => void, pattern: RegExp): void => {
    const f = q6();
    edit(f);
    assert.throws(() => parseMotionEdgesFile(JSON.stringify(f)), pattern);
  };
  refused((f) => { f.edges[0].control = null; }, /edges\[0\]\.control is required for a click press/);
  refused((f) => { f.edges.push(structuredClone(f.edges[0])); }, /edges\[2\]\.id repeats e-/);
  refused((f) => { f.edges[0].to = 'nowhere'; }, /edges\[0\]\.to must be a state id/);
  refused((f) => { f.edges[0].started[0].extents.scale = [1, 0.5]; }, /extents\.scale must be \[min, max\] with min <= max/);
  refused((f) => { (f as { signed_in: unknown }).signed_in = 'yes'; }, /signed_in must be true or false/);
});

test('fields a later revision adds are ignored (version rule), so a newer minor file still reads', () => {
  const f = { ...q5(), extra: { later: 1 }, probes: q5().probes.map((p) => ({ ...p, later: true })) };
  assert.deepEqual(parseMotionFile(JSON.stringify(f)), q5());
});

// ---------- PANT-3585: the computed transition-property a probe reads for motion-transition-all ----------

test('a probe carries the control\'s computed transitions; a file written before they were added reads them as null', () => {
  const read = parseMotionFile(JSON.stringify(q5()));
  assert.deepEqual(read.probes.map((p) => p.computed_transitions), [
    null, [{ property: 'all', duration_ms: 160 }], [{ property: 'transform', duration_ms: 160 }, { property: 'box-shadow', duration_ms: 160 }],
  ]);
  const older = { ...q5(), probes: q5().probes.map(({ computed_transitions: _, ...p }) => p) };
  assert.deepEqual(parseMotionFile(JSON.stringify(older)).probes.map((p) => p.computed_transitions), [null, null, null]);
});

test('Q5 refuses computed transitions on a load probe, and entries with no property, a long one or a negative duration', () => {
  refusedQ5((f) => { f.probes[0].computed_transitions = [{ property: 'all', duration_ms: 0 }]; }, /probes\[0\]\.computed_transitions must be null for a load probe/);
  refusedQ5((f) => { (f.probes[1] as { computed_transitions: unknown }).computed_transitions = 'all'; }, /probes\[1\]\.computed_transitions must be an array/);
  refusedQ5((f) => { f.probes[1].computed_transitions![0].property = ''; }, /computed_transitions\[0\]\.property must be a non-empty string/);
  refusedQ5((f) => { f.probes[1].computed_transitions![0].property = 'a'.repeat(65); }, /computed_transitions\[0\]\.property is longer than 64 characters/);
  refusedQ5((f) => { f.probes[1].computed_transitions![0].property = 'all\u202e'; }, /property contains a control, format or line-separator character/);
  refusedQ5((f) => { f.probes[1].computed_transitions![0].duration_ms = -1; }, /computed_transitions\[0\]\.duration_ms must be a finite number >= 0/);
});

test('motion-transition-all is a probe check: its finding names a hover or focus probe and no edge', () => {
  const f = parseMotionFile(JSON.stringify(q5()));
  const hit = f.findings.find((x) => x.check === 'motion-transition-all')!;
  assert.equal(hit.probe, HOVER);
  assert.equal(hit.edge, null);
  refusedQ5((g) => { g.findings[1].edge = g.findings[2].edge; }, /findings\[1\]\.edge must be null for motion-transition-all/);
});

test('probe and edge ids are stable and safe as path segments', () => {
  assert.equal(motionProbeId('load', null), 'load');
  assert.equal(motionProbeId('hover', CARD), HOVER);
  assert.match(HOVER, /^hover-[0-9a-f]{12}$/);
  assert.notEqual(HOVER.slice(6), FOCUS.slice(6));
  assert.throws(() => motionProbeId('focus', null), MotionContractError);
  assert.match(motionEdgeId(S1, 'click', 'button|Open|0', S2), /^e-[0-9a-f]{12}$/);
  assert.equal(motionEdgeId(S1, 'click', 'button|Open|0', S2), motionEdgeId(S1, 'click', 'button|Open|0', S2));
});

// ---------- The motion config section ----------

const base = { target: 'fixture', startUrl: 'http://127.0.0.1:1/', politeness: { maxLoadAvg: 30 } };
/** The default hash test/config.test.ts pins for this base since 31f9794: the new section must not move it. */
const PINNED_DEFAULT_HASH = '888a02c1e51b762436501771debdc13722ba9c9404d016971b44520c3995dbe1';

test('motion is off by default (beta), with the planned defaults', () => {
  assert.deepEqual(DEFAULTS.motion, {
    enabled: false, observeCrawl: false, maxProbesPerState: 12, maxStates: 200, settleCapMs: 3000,
    panel: { keyEnv: 'ANTHROPIC_API_KEY', maxUsd: null, judges: null, command: null },
  });
  assert.equal(buildConfig(base).motion.enabled, false);
});

test('configHash leaves the whole motion section out, enabled included', () => {
  const plain = buildConfig(base);
  assert.equal(configHash(plain), PINNED_DEFAULT_HASH, 'the default hash is unchanged by the new section');
  const on = buildConfig({
    ...base,
    motion: {
      enabled: true, observeCrawl: true, maxProbesPerState: 3, maxStates: 50, settleCapMs: 500,
      panel: { keyEnv: 'MY_KEY', maxUsd: 5, judges: 'judges.yaml', command: ['my-panel', '--json'] },
    },
  });
  assert.equal(configHash(on), configHash(plain));
  assert.equal(configHash(buildConfig({ ...base, motion: { enabled: true } })), configHash(plain));
  // A config object without the section at all (an older caller) hashes the same.
  const { motion: _m, ...without } = plain;
  assert.equal(configHash(without as never), configHash(plain));
});

test('an unknown motion key is refused, naming the known ones', () => {
  assert.throws(
    () => buildConfig({ ...base, motion: { enable: true } } as never),
    (e: unknown) => e instanceof ConfigError && e.message.includes('motion.enable is not a setting (known: enabled, observeCrawl, maxProbesPerState, maxStates, settleCapMs, panel)'),
  );
  assert.throws(
    () => buildConfig({ ...base, motion: { panel: { key: 'x' } } } as never),
    /motion\.panel\.key is not a setting \(known: keyEnv, maxUsd, judges, command\)/,
  );
});

test('a config file with an unknown motion key does not load', () => {
  const dir = tmp();
  const path = join(dir, 't.json');
  writeFileSync(path, JSON.stringify({ ...base, motion: { enabled: true, maxFrames: 6 } }));
  assert.throws(() => loadConfig(path), (e: unknown) => e instanceof ConfigError && /motion\.maxFrames is not a setting \(known: /.test((e as Error).message));
  writeFileSync(path, JSON.stringify({ ...base, motion: { enabled: true, settleCapMs: 1000 } }));
  assert.equal(loadConfig(path).motion.settleCapMs, 1000);
});

test('motion values are checked: booleans, bounds, the beta switch, and the panel runs on the user\'s own key and limit', () => {
  const refused = (motion: unknown, pattern: RegExp): void => {
    assert.throws(() => buildConfig({ ...base, motion } as never), (e: unknown) => e instanceof ConfigError && pattern.test((e as Error).message));
  };
  refused({ enabled: 'yes' }, /motion\.enabled must be true or false/);
  refused({ observeCrawl: true }, /motion\.observeCrawl needs motion\.enabled true/);
  refused({ maxProbesPerState: 0 }, /motion\.maxProbesPerState must be a whole number from 1 to 200/);
  refused({ maxStates: 5001 }, /motion\.maxStates must be a whole number from 1 to 5000/);
  refused({ settleCapMs: 2.5 }, /motion\.settleCapMs must be a whole number from 0 to 60000/);
  refused({ panel: 'on' }, /motion\.panel must be \{ keyEnv, maxUsd, judges, command \}/);
  refused({ panel: { maxUsd: 0 } }, /motion\.panel\.maxUsd must be null or a number of US dollars > 0/);
  refused({ panel: { command: 'my-panel --json' } }, /motion\.panel\.command must be null or a non-empty argv array/);
  refused({ panel: { judges: '' } }, /motion\.panel\.judges must be null or the path of a judges file/);
  // A key pasted where the variable's name belongs is refused, and never echoed.
  const key = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz';
  assert.throws(
    () => buildConfig({ ...base, motion: { panel: { keyEnv: key } } }),
    (e: unknown) => e instanceof ConfigError && /motion\.panel\.keyEnv must name an environment variable/.test(e.message) && !e.message.includes(key),
  );
  const ok = buildConfig({ ...base, motion: { enabled: true, observeCrawl: true, panel: { maxUsd: 2.5, command: ['panel'] } } });
  assert.equal(ok.motion.panel.keyEnv, 'ANTHROPIC_API_KEY');
  assert.equal(ok.motion.panel.maxUsd, 2.5);
});

// ---------- D22 ----------

test('D22 states the beta boundary and that thresholds change only by owner decision', () => {
  const doc = readFileSync(join(REPO, 'docs/decisions.md'), 'utf8');
  const start = doc.indexOf('## D22.');
  assert.ok(start >= 0, 'docs/decisions.md has a D22');
  const next = doc.indexOf('\n## ', start + 1);
  const d22 = doc.slice(start, next < 0 ? undefined : next).replace(/\s+/g, ' ');
  assert.match(d22, /motion grading/i);
  assert.match(d22, /beta/i);
  assert.match(d22, /off by default/i);
  assert.match(d22, /outside the complexity score/i);
  assert.match(d22, /outside `ariadne check`['’]s findings, triage and (quality )?gates/i);
  assert.match(d22, /thresholds[^.]*change only by an owner decision/i);
  assert.match(d22, /left out of `configHash`/);
});
