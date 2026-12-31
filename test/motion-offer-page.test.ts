// Story motion-offer-page (AC2): the source of the story metric motion.offer.page_saves ("kinds saved on the lab",
// target: all offered kinds). Spec: .pHive/epics/motion-grading/specs/motion-offer-page.feature, scenario "A save
// writes motion-picks.json with ratings, one pick per kind and a note per kind" (its last line names this metric).
//
// Requirement: AC2. Type: happy_path. Framework: node:test. Platform: node (the CLI the review UI spawns).
//
// A fixture run (synthetic graph, no crawl) gets a motion-offer.json built by buildOffer over the pinned fixture
// catalogue (test/helpers/motion-catalogue-home.ts) and written by writeMotionOffer. The test reads the offer back,
// picks one option in every offered kind, rates it and writes a note, and saves the body the way the page's save
// does: through the route's own parse (ui/lib/motion-picks.ts), its call (picksCall) and runAriadne with ARIADNE_BIN
// set to the real CLI, so `ariadne motion picks --json -- <snapshot id>` runs with the body on stdin. The metric is
// the number of offered kinds that motion-picks.json holds a pick for; it must equal the number of offered kinds.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAriadne } from '../ui/lib/ariadne.ts';
import { parseMotionPicksBody, picksCall } from '../ui/lib/motion-picks.ts';
import { parseMotionCatalogue, readMotionCataloguePin } from '../src/motion/catalogue.ts';
import { MOTION_OFFER_FILE, parseMotionOffer } from '../src/motion/offer-file.ts';
import { buildOffer, motionOfferText, writeMotionOffer } from '../src/motion/offer.ts';
import { MOTION_PICKS_FILE, parseMotionPicks } from '../src/motion/picks.ts';
import { graph, state } from './chart-helpers.ts';
import { MOTION_FIXTURE, seedPinnedCatalogue } from './helpers/motion-catalogue-home.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ID = 'snap-1';
const made: string[] = [];
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});
const tmp = (p: string) => {
  const d = mkdtempSync(join(tmpdir(), `ariadne-offer-page-${p}-`));
  made.push(d);
  return d;
};

async function withEnv<T>(vars: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const saved: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) saved[k] = process.env[k];
  for (const [k, v] of Object.entries(vars)) if (v === undefined) delete process.env[k];
  else process.env[k] = v;
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

test('AC2 (metric motion.offer.page_saves): a save from the offer page holds a pick for every offered kind', { timeout: 240_000 }, async (t) => {
  const home = tmp('home');
  const runs = tmp('runs');
  seedPinnedCatalogue(home);
  const catalogue = parseMotionCatalogue(readFileSync(MOTION_FIXTURE.catalogue, 'utf8'), MOTION_FIXTURE.catalogue);
  const run = join(runs, ID);
  mkdirSync(run, { recursive: true });
  const g = graph([state('0000000000000001', { route: '/' })], [], ID);
  writeFileSync(join(run, 'graph.json'), JSON.stringify(g));
  const built = buildOffer({
    graph: g, contrast: null, threshold: 3, judge: null, judgeMissing: 'absent', catalogue, pin: readMotionCataloguePin(), houseDefaults: null,
    measured: false, perKind: 50, kinds: ['solid-buttons', 'rows-lists'],
    private: { status: 'merged', pinned: true, entries: [{ id: 'invented-hold', kind: 'solid-buttons', name: 'Invented hold' }] }, address: null,
  }).file;
  writeMotionOffer(run, motionOfferText(built, catalogue, null));

  // What the page reads: the offer file on disk, through Q8's reader.
  const offer = parseMotionOffer(readFileSync(join(run, MOTION_OFFER_FILE), 'utf8'), MOTION_OFFER_FILE, catalogue, ID);
  const offered = offer.kinds.filter((k) => k.offered && k.options.length > 0);
  assert.ok(offered.length >= 2, `the fixture offers kinds (${offered.map((k) => k.kind).join(', ')})`);

  // One pick per offered kind (its first option, rank order), a rating and a note for each, as the page sends them.
  const body = {
    run: ID, pickedBy: 'owner',
    picks: offered.map((k) => ({ kind: k.kind, option: k.options[0].id, source: 'public', myDefault: false, note: `Chosen for ${k.kind}.` })),
    ratings: offered.map((k) => ({ kind: k.kind, option: k.options[0].id, rating: 4 })),
  };
  const parsed = parseMotionPicksBody(body);
  assert.ok(parsed.ok, 'the route\'s own parse accepts the page\'s body');
  const call = picksCall(parsed.value);
  const env = await withEnv({ ARIADNE_BIN: join(REPO, 'bin', 'ariadne.js'), ARIADNE_HOME: home, ARIADNE_RUNS: runs, NODE_TEST_CONTEXT: undefined }, () =>
    runAriadne<{ written: string[]; date: string }>(call.pair, call.options, call.positionals, { stdin: call.stdin }));
  assert.equal(env.ok, true, JSON.stringify(env));
  assert.deepEqual(env.data?.written, ['motion-picks.json']);

  const file = parseMotionPicks(readFileSync(join(run, MOTION_PICKS_FILE), 'utf8'), MOTION_PICKS_FILE, catalogue, ID);
  const savedKinds = new Set(file.picks.map((p) => p.kind));
  const pageSaves = offered.filter((k) => savedKinds.has(k.kind)).length;
  t.diagnostic(`motion.offer.page_saves = ${pageSaves} of ${offered.length} offered kinds`);
  assert.equal(pageSaves, offered.length, 'motion.offer.page_saves: every offered kind is saved');
  assert.deepEqual([...savedKinds].sort(), offered.map((k) => k.kind).sort(), 'and no kind that was not offered');
  for (const k of offered) {
    const p = file.picks.find((x) => x.kind === k.kind)!;
    assert.equal(p.option, k.options[0].id, k.kind);
    assert.equal(p.note, `Chosen for ${k.kind}.`, k.kind);
    assert.equal(p.pickedBy, 'owner', k.kind);
    assert.match(p.date, /^\d{4}-\d{2}-\d{2}$/, k.kind);
  }
  assert.equal(file.ratings.length, offered.length);
});
