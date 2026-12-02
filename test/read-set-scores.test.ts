// ui-app-overview: C11 loadSetScores (src/read/set-scores.ts, through createReadApi), the read the App
// overview's per-viewport completeness columns come from.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-app-overview.feature (read library scenarios).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createReadApi, NoScoresError, NotFoundError, UnsupportedScoresError, type SetScoresFile } from '../src/read/index.ts';

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-set-scores-${prefix}-`));
  made.push(d);
  return d;
}
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

const SET = 'ov-signed-out-set-20261122T000000Z';
const OTHER_SET = 'other-signed-out-set-20261122T000000Z';
const sha = (s: string): string => createHash('sha256').update(s).digest('hex');

function setScores(setId = SET): SetScoresFile {
  return {
    scoresVersion: 1, setId, measuredAt: '2026-11-22T00:00:00.000Z',
    members: [
      { snapshotId: 'desk', viewportName: 'desktop', viewportClass: 'desktop', scoresHash: sha('ds'), graphHash: sha('dg') },
      { snapshotId: 'mob', viewportName: 'mobile', viewportClass: 'mobile', scoresHash: sha('ms'), graphHash: sha('mg') },
    ],
    sameRoute: {},
    featureCompleteness: {
      '/compose|publish': { desk: { complete: 2, partial: 0, unexplored: 0 }, mob: { complete: 1, partial: 1, unexplored: 0 } },
      '/legal|': { mob: { complete: 1, partial: 0, unexplored: 0 } },
    },
  };
}

function manifest(id: string): string {
  const vp = (name: string, cls: string, width: number) => ({ name, class: cls, width, height: 900, isMobile: false, hasTouch: false, source: 'preset' });
  return JSON.stringify({
    setVersion: 1, id, target: 'ov', role: 'signed-out', mode: 'bounded', configPath: 'c.json', configHash: 'x',
    createdAt: '2026-11-22T00:00:00Z', status: 'complete', breakpoints: null,
    viewports: [vp('desktop', 'desktop', 1440), vp('mobile', 'mobile', 390)],
    members: [
      { viewportName: 'desktop', snapshotId: 'desk', runDir: null, status: 'complete' },
      { viewportName: 'mobile', snapshotId: 'mob', runDir: null, status: 'complete' },
    ],
  });
}

/** A runs root with crawl set SET (set.json, and scores-set.json when `file` is given) and the api over it. */
function runsRoot(file: string | null): { base: string; root: string; api: ReturnType<typeof createReadApi> } {
  const base = tmp('root');
  const root = join(base, 'runs');
  mkdirSync(join(root, 'sets', SET), { recursive: true });
  writeFileSync(join(root, 'sets', SET, 'set.json'), manifest(SET));
  if (file !== null) writeFileSync(join(root, 'sets', SET, 'scores-set.json'), file);
  return { base, root, api: createReadApi({ runsRoot: root, home: join(base, 'home'), curvesRepo: null }) };
}

const isNotFound = (e: unknown): boolean => e instanceof NotFoundError;

test('loadSetScores returns the validated scores-set.json, featureCompleteness keyed by feature then member snapshot id', () => {
  const { api } = runsRoot(JSON.stringify(setScores(), null, 2));
  const f = api.loadSetScores(SET);
  assert.deepEqual(f, setScores());
  assert.deepEqual(f.featureCompleteness['/compose|publish'].mob, { complete: 1, partial: 1, unexplored: 0 });
  assert.deepEqual(f.members.map((m) => m.viewportName), ['desktop', 'mobile']);
  assert.equal(api.loadSetScores.length, 1, 'takes a set id only');
});

test('a set never measured as a set is NoScoresError (a NotFoundError); a damaged file is UnsupportedScoresError, not not-found', () => {
  assert.throws(() => runsRoot(null).api.loadSetScores(SET), (e) => e instanceof NoScoresError && isNotFound(e));
  const broken: [string, string][] = [
    ['{ not json', 'not JSON'],
    [JSON.stringify({ ...setScores(), scoresVersion: 2 }), 'another scoresVersion'],
    [JSON.stringify({ ...setScores(), extra: 1 }), 'an unknown key'],
    [JSON.stringify(setScores(OTHER_SET)), "another set's file"],
    [JSON.stringify({ ...setScores(), featureCompleteness: { f: { nobody: { complete: 1, partial: 0, unexplored: 0 } } } }), 'a non-member snapshot id'],
  ];
  for (const [text, why] of broken) {
    assert.throws(() => runsRoot(text).api.loadSetScores(SET), (e) => e instanceof UnsupportedScoresError && !isNotFound(e), why);
  }
});

test('[SEC MOD-4] hostile set ids, a symlinked set directory and a symlinked scores-set.json are not-found', () => {
  const { base, root, api } = runsRoot(JSON.stringify(setScores()));
  // A valid set outside the runs root, reached by '..', an absolute path or a symlinked set directory.
  const outside = join(base, 'outside', OTHER_SET);
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, 'set.json'), manifest(OTHER_SET));
  writeFileSync(join(outside, 'scores-set.json'), JSON.stringify(setScores(OTHER_SET)));
  symlinkSync(outside, join(root, 'sets', OTHER_SET));
  for (const id of ['../x', `../outside/${OTHER_SET}`, outside, '/etc/passwd', OTHER_SET, `${SET}/..`, 'a'.repeat(300), '']) {
    assert.throws(() => api.loadSetScores(id), isNotFound, id);
  }
  // scores-set.json itself a symlink to a valid file outside the runs root.
  const linked = runsRoot(null);
  writeFileSync(join(linked.base, 'elsewhere.json'), JSON.stringify(setScores()));
  symlinkSync(join(linked.base, 'elsewhere.json'), join(linked.root, 'sets', SET, 'scores-set.json'));
  assert.throws(() => linked.api.loadSetScores(SET), (e) => isNotFound(e) && !(e instanceof NoScoresError));
  // Non-string input never reaches a path.
  for (const v of [null, undefined, 42, { id: SET }]) assert.throws(() => api.loadSetScores(v as unknown as string), isNotFound, String(v));
  // The control: the real set still reads.
  assert.equal(api.loadSetScores(SET).setId, SET);
});
