// The browser suite's slots: ARIADNE_E2E_SLOT (1, 2 or 3; 1 when unset) sets the suite's three ports,
// its root and its lock file (ui/e2e/env.ts). Each case loads env.ts in a child process, because the
// module reads the variable once, when it is loaded.
// Spec: .pHive/epics/ui-quality-passes/specs/e2e-per-lane-ports.feature
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOST_SCRATCH } from './helpers/host-root.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PRINT = "import('./ui/e2e/env.ts').then((m) => console.log(JSON.stringify(m.default ?? m)))";

interface SlotEnv {
  E2E_SLOT: number; E2E_PORT: number; FRAMER_PORT: number; NO_REPO_CURVES_PORT: number; BASE_URL: string;
  E2E_ROOT: string; E2E_HOME: string; E2E_RUNS: string; RUNS_SUMMARY: string; STUB_LOG: string; SERVER_LOG: string;
  SLOT_LOCK: string;
}

/** Loads ui/e2e/env.ts with ARIADNE_E2E_SLOT set to `slot` (undefined = not in the environment). */
function load(slot: string | undefined): { status: number | null; stderr: string; env: SlotEnv | null } {
  const env = { ...process.env };
  delete env.ARIADNE_E2E_SLOT;
  if (slot !== undefined) env.ARIADNE_E2E_SLOT = slot;
  const r = spawnSync(process.execPath, ['--import', 'tsx', '-e', PRINT], { cwd: REPO, env, encoding: 'utf8' });
  return { status: r.status, stderr: r.stderr, env: r.status === 0 ? (JSON.parse(r.stdout) as SlotEnv) : null };
}

function loaded(slot: string | undefined): SlotEnv {
  const r = load(slot);
  assert.equal(r.status, 0, r.stderr);
  return r.env!;
}

const SLOTS = [
  { slot: '1', ports: [3301, 3302, 3303], root: 'ariadne-ui-e2e' },
  { slot: '2', ports: [3304, 3305, 3306], root: 'ariadne-ui-e2e-2' },
  { slot: '3', ports: [3307, 3308, 3309], root: 'ariadne-ui-e2e-3' },
];

test('with no slot variable the suite is in slot 1: ports 3301 to 3303 and the root $TMPDIR/ariadne-ui-e2e, as before slots', () => {
  const e = loaded(undefined);
  assert.equal(e.E2E_SLOT, 1);
  assert.deepEqual([e.E2E_PORT, e.FRAMER_PORT, e.NO_REPO_CURVES_PORT], [3301, 3302, 3303]);
  assert.equal(e.BASE_URL, 'http://127.0.0.1:3301');
  assert.equal(e.E2E_ROOT, join(tmpdir(), 'ariadne-ui-e2e'));
  assert.equal(e.E2E_HOME, join(tmpdir(), 'ariadne-ui-e2e', 'home'));
  assert.equal(e.E2E_RUNS, join(tmpdir(), 'ariadne-ui-e2e', 'runs'));
  assert.equal(e.RUNS_SUMMARY, join(tmpdir(), 'ariadne-ui-e2e', 'make-runs.json'));
  assert.equal(e.STUB_LOG, join(tmpdir(), 'ariadne-ui-e2e', 'stub.log'));
  assert.equal(e.SERVER_LOG, join(tmpdir(), 'ariadne-ui-e2e', 'server.log'));
});

for (const { slot, ports, root } of SLOTS) {
  test(`slot ${slot} takes ports ${ports.join(', ')}, the root $TMPDIR/${root} and its own lock`, () => {
    const e = loaded(slot);
    const k = Number(slot);
    assert.equal(e.E2E_SLOT, k);
    assert.deepEqual([e.E2E_PORT, e.FRAMER_PORT, e.NO_REPO_CURVES_PORT], ports);
    assert.deepEqual([e.E2E_PORT, e.FRAMER_PORT, e.NO_REPO_CURVES_PORT], [3301 + 3 * (k - 1), 3302 + 3 * (k - 1), 3303 + 3 * (k - 1)]);
    assert.equal(e.BASE_URL, `http://127.0.0.1:${ports[0]}`);
    assert.equal(e.E2E_ROOT, join(tmpdir(), root));
    for (const [name, tail] of [['E2E_HOME', 'home'], ['E2E_RUNS', 'runs'], ['RUNS_SUMMARY', 'make-runs.json'], ['STUB_LOG', 'stub.log'], ['SERVER_LOG', 'server.log']] as const) {
      assert.equal(e[name], join(e.E2E_ROOT, tail), name);
    }
    assert.equal(e.SLOT_LOCK, `${HOST_SCRATCH}/ariadne/ui-quality/slots/slot-${slot}.lock`);
  });
}

test('no two slots share a port, a root or a lock, and no port reaches 3310 (where the sandbox range starts)', () => {
  const all = SLOTS.map(({ slot }) => loaded(slot));
  const ports = all.flatMap((e) => [e.E2E_PORT, e.FRAMER_PORT, e.NO_REPO_CURVES_PORT]);
  assert.deepEqual([...ports].sort((a, b) => a - b), [3301, 3302, 3303, 3304, 3305, 3306, 3307, 3308, 3309]);
  assert.ok(ports.every((p) => p < 3310 && p !== 3200));
  assert.equal(new Set(all.map((e) => e.E2E_ROOT)).size, 3);
  assert.equal(new Set(all.map((e) => e.SLOT_LOCK)).size, 3);
  // No root is inside another: deleting one slot's root cannot reach another slot's files.
  for (const a of all) for (const b of all) if (a !== b) assert.ok(!b.E2E_ROOT.startsWith(`${a.E2E_ROOT}/`));
});

for (const value of ['', '0', '4', '10', '-1', '01', '2.0', '1e0', 'two', ' 2', '2 ', '1,2']) {
  test(`ARIADNE_E2E_SLOT=${JSON.stringify(value)} is refused with a message that names the variable`, () => {
    const r = load(value);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /ARIADNE_E2E_SLOT must be 1, 2 or 3/);
  });
}
