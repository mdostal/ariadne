// The capture scenario generator of plan ui-quality-passes (story capture-route-views).
//
// Pure: view-manifest entries (C1), the resolved sizes table (C15) and a seed index (C16) in; SimMan
// scenario documents out. scripts/ui-quality/capture.ts calls it and writes the documents under the capture
// root's scenarios/ folder (writeScenarios); nothing here is committed and no scenario goes into the
// repository.
//
//   generateScenarios({ entries, sizes, seedIndex }) -> { captures, skipped }
//
// Inputs. `entries` are manifest entries the caller has already chosen (capture.ts drops those whose kind has
// no URL in the state file). `sizes` is the loader's resolved table. `seedIndex` is the seed's
// seed-index.json, read with readSeedIndex (schema 1, exactly the keys of C16, refused otherwise).
//
// What is generated. One scenario per entry, page state and size, for the sizes of CAPTURE_SIZES the entry
// lists (Step 2 captures at desktop, phone, tablet and half-window). Each scenario has exactly three steps:
//   1. goto <the entry's route, its {params} filled from the seed-index entry (manifest.ts fillRoute)>
//   2. capture viewport-0, viewport: true   -> the judged, viewport-sized image at scroll stop 0
//   3. capture full                          -> the full-page image (full.png), never judged
//      or, at a touch size, look full with FULL_LOOK_STOPS -> viewport images down the page, which capture.ts
//      stitches into full.png (stitch.ts). A full-page screenshot drops touch emulation in Chromium, so a
//      touch size's full.png would show the mouse layout (finding VQM-08 of visual-qa-mobile).
// and no other act: checkScenario refuses a document with any act but `goto`, `capture` and that one `look`, a
// goto that is not a path on the instance (it must start with one "/"), a capture name other than those two,
// a look other than FULL_LOOK_STOPS under the name full, or a key a step or the document does not need. There is no `baseUrl`: the base URL is passed by capture.ts from the
// state file. Scroll stops beyond 0, the dark condition, judged looks and act runs belong to later stories.
//
// The States table's density query. states-table.loaded shows its six groups only with a `cols` query naming
// the four state-level families (review of seed-worst-case-fixture, 2026-12-02); the default Overview preset
// shows four. DENSITY_QUERY adds that query to the goto of that page state, and of no other.
//
// What is skipped. A page state whose seed-index entry is `clock: restamped` is never captured (its job
// heartbeat is rewritten by `start`, so the page depends on the clock); it is listed with that reason and
// is not part of the expected count. A page state with no seed-index entry, or whose route parameters the
// entry does not give, is listed too, but stays in the expected count (`counted: true`), so the capture's
// count check fails on it: the manifest asks for an image the seed cannot give.
//
// Device strings come from the sizes table only: `<width>x<height>`, then `@<scale>` when the scale is not 1,
// then `,touch` for a touch size, the form SimMan's --device takes and its run report's `device` repeats.
//
// Output paths, relative to the capture root (C5's path scheme): the images of a scenario go to
// `<view>/<page_state>/<size>/light/` as 0.png and full.png; the scenario file is
// `scenarios/<view>/<page_state>/<size>.yaml`. A scenario file is written as JSON (valid YAML; SimMan reads it
// with js-yaml) after one comment line, so no YAML writer is imported here.
import { closeSync, constants, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fillRoute, type Size, type SizesTable, type ViewEntry, type ViewKind } from './manifest.ts';

/** The sizes Step 2 captures (C15 ids). */
export const CAPTURE_SIZES = ['desktop', 'phone', 'tablet', 'half-window'] as const;
/** The colour condition Step 2 captures; dark comes with roster-full-act-scenarios. */
export const CONDITION = 'light';
/** The scroll stop Step 2 captures (an index into the entry's scroll_stops). */
export const SCROLL_STOP = 0;
/** The two capture names of a generated scenario, and the files they become under the capture root. */
export const VIEWPORT_CAPTURE = 'viewport-0';
export const FULL_CAPTURE = 'full';
export const VIEWPORT_FILE = `${SCROLL_STOP}.png`;
export const FULL_FILE = 'full.png';
/**
 * The scroll stops of the full-page look at a touch size: 12, evenly from top to bottom. They cover a page up to
 * 12 viewports tall (10,128 CSS px on phone, 12,288 on tablet; the tallest capture of 2026-12-20 was 4,803 px);
 * a taller page leaves rows uncovered and its run fails (stitch.ts).
 */
export const FULL_LOOK_STOPS: readonly number[] = Array.from({ length: 12 }, (_, k) => k / 11);
/** The only acts a generated scenario may hold. */
export const ALLOWED_ACTS = ['goto', 'capture', 'look'] as const;
/** Every act SimMan knows (engine/scenario.mjs ACT_KEYS); each but ALLOWED_ACTS is refused. */
export const SIMMAN_ACTS = ['fill', 'tapRole', 'tapText', 'goto', 'wait', 'vision', 'capture', 'look'] as const;
/** Query strings added to the goto of one page state (seed-index key), and to no other. */
export const DENSITY_QUERY: Readonly<Record<string, string>> = {
  'states-table.loaded': 'cols=items.controls,groupings.clusters,levels.minSteps,connectivity.outDegree,families,complexity',
};
/** No seed index larger than this is read. */
export const MAX_SEED_INDEX_BYTES = 1024 * 1024;

export type Clock = 'static' | 'restamped';
export interface SeedEntry { params: Record<string, string>; clock: Clock }
export interface SeedIndex { schema: 1; seed_id: string; sets: Record<string, Record<string, SeedEntry>> }

export interface ScenarioStep { action: string; expected: string; do: Record<string, unknown> }
export interface ScenarioDoc { id: string; steps: ScenarioStep[] }

/** One planned capture: a view, page state and size, its scenario and where its files go. */
export interface PlannedCapture {
  view: string;
  kind: ViewKind;
  page_state: string;
  size: string;
  /** The seed-index key, `<view>.<page_state>`. */
  seed_key: string;
  /** The goto path on the instance (route filled, density query added). */
  path: string;
  /** SimMan's --device value for the size. */
  device: string;
  /** The folder of the two images, relative to the capture root: <view>/<page_state>/<size>/light. */
  dir: string;
  /** The scenario file, relative to the capture root. */
  scenario_file: string;
  scenario: ScenarioDoc;
}

/** A page state that is not captured, with the reason. `counted` keeps it in the expected count. */
export interface Skipped { view: string; page_state: string; sizes: string[]; reason: string; counted: boolean }

export class GenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GenError';
  }
}

const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const sameKeys = (o: Record<string, unknown>, keys: readonly string[]): boolean => {
  const got = Object.keys(o).sort();
  const want = [...keys].sort();
  return got.length === want.length && got.every((k, i) => k === want[i]);
};

/** A seed index (C16) from its parsed JSON: schema 1 and exactly the keys C16 names, or GenError. */
export function parseSeedIndex(doc: unknown, file = 'seed-index.json'): SeedIndex {
  if (!isMap(doc) || !sameKeys(doc, ['schema', 'seed_id', 'sets'])) throw new GenError(`${file}: does not hold exactly schema, seed_id and sets`);
  if (doc.schema !== 1) throw new GenError(`${file}: unknown schema; this reader knows schema 1`);
  if (typeof doc.seed_id !== 'string' || !/^[0-9a-f]{64}$/.test(doc.seed_id)) throw new GenError(`${file}: seed_id is not 64 hex characters`);
  if (!isMap(doc.sets)) throw new GenError(`${file}: sets is not an object`);
  const sets: Record<string, Record<string, SeedEntry>> = {};
  for (const [name, keys] of Object.entries(doc.sets)) {
    if (!isMap(keys)) throw new GenError(`${file}: sets.${name} is not an object`);
    const out: Record<string, SeedEntry> = {};
    for (const [key, e] of Object.entries(keys)) {
      if (!isMap(e) || !sameKeys(e, ['params', 'clock'])) throw new GenError(`${file}: sets.${name}.${key} does not hold exactly params and clock`);
      if (e.clock !== 'static' && e.clock !== 'restamped') throw new GenError(`${file}: sets.${name}.${key}.clock is not static or restamped`);
      if (!isMap(e.params) || Object.values(e.params).some((v) => typeof v !== 'string')) throw new GenError(`${file}: sets.${name}.${key}.params is not a map of strings`);
      out[key] = { params: { ...(e.params as Record<string, string>) }, clock: e.clock };
    }
    sets[name] = out;
  }
  return { schema: 1, seed_id: doc.seed_id, sets };
}

/** Reads a seed index: a regular file of at most MAX_SEED_INDEX_BYTES, opened once, then parseSeedIndex. */
export function readSeedIndex(path: string): SeedIndex {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  } catch (e) {
    throw new GenError(`${path}: cannot be opened (${(e as NodeJS.ErrnoException).code ?? 'error'})`);
  }
  let text = '';
  try {
    if (!fstatSync(fd).isFile()) throw new GenError(`${path}: is not a regular file`);
    const buf = Buffer.alloc(MAX_SEED_INDEX_BYTES + 1);
    let got = 0;
    while (got < buf.length) {
      const n = readSync(fd, buf, got, buf.length - got, null);
      if (n === 0) break;
      got += n;
    }
    if (got > MAX_SEED_INDEX_BYTES) throw new GenError(`${path}: is over ${MAX_SEED_INDEX_BYTES} bytes`);
    text = buf.subarray(0, got).toString('utf8');
  } finally {
    closeSync(fd);
  }
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new GenError(`${path}: is not valid JSON`);
  }
  return parseSeedIndex(doc, path);
}

/** SimMan's --device value for a size: WxH, @scale when not 1, ,touch for a touch size. */
export function deviceString(size: Size): string {
  return `${size.width}x${size.height}${size.scale !== 1 ? `@${size.scale}` : ''}${size.touch ? ',touch' : ''}`;
}

/** The goto path of a page state: the route filled from the seed-index params, plus its density query. */
export function capturePath(entry: ViewEntry, seedKey: string, params: Record<string, string>): string {
  const filled = fillRoute(entry.route, params);
  const q = DENSITY_QUERY[seedKey];
  return q === undefined ? filled : `${filled}${filled.includes('?') ? '&' : '?'}${q}`;
}

/**
 * The scenario of one capture: goto the path, capture the viewport, capture the whole page. At a touch size the
 * whole page is a look at FULL_LOOK_STOPS (viewport images, which keep touch emulation) that capture.ts stitches.
 */
export function scenarioFor(view: string, pageState: string, size: string, path: string, touch = false): ScenarioDoc {
  return {
    id: `capture-${view}-${pageState}-${size}`,
    steps: [
      { action: `Open the ${view} view in its ${pageState} page state`, expected: 'The page is shown', do: { goto: path } },
      { action: `Store the visible part of the page at scroll stop ${SCROLL_STOP}`, expected: 'An image of the viewport is stored', do: { capture: VIEWPORT_CAPTURE, viewport: true } },
      touch
        ? { action: 'Store the whole page as viewport images down the page', expected: 'One viewport image per scroll stop is stored', do: { look: FULL_CAPTURE, stops: [...FULL_LOOK_STOPS] } }
        : { action: 'Store the whole page', expected: 'A full-page image is stored', do: { capture: FULL_CAPTURE } },
    ],
  };
}

/** Is the scenario's full page a look to stitch (a touch size), rather than one full-page capture? */
export const fullIsLook = (doc: ScenarioDoc): boolean => isMap(doc.steps[2]?.do) && Object.hasOwn(doc.steps[2].do, 'look');

/** The acts of a scenario document's steps, in order (the keys of each `do` that SimMan treats as acts). */
export function scenarioActs(doc: unknown): string[] {
  const steps = isMap(doc) && Array.isArray(doc.steps) ? doc.steps : [];
  return steps.flatMap((s) => (isMap(s) && isMap(s.do) ? Object.keys(s.do).filter((k) => (SIMMAN_ACTS as readonly string[]).includes(k)) : []));
}

/**
 * Throws GenError unless `doc` is a capture scenario: keys id and steps only; each step keys action, expected
 * and do only; each `do` one goto of a path on the instance, one capture named viewport-0 (with
 * viewport: true) or full (with nothing else), or one look named full at FULL_LOOK_STOPS; no other act and no
 * other key.
 */
export function checkScenario(doc: unknown): void {
  const bad = (what: string): GenError => new GenError(`not a capture scenario: ${what}`);
  if (!isMap(doc) || !sameKeys(doc, ['id', 'steps'])) throw bad('the document does not hold exactly id and steps');
  if (typeof doc.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(doc.id)) throw bad('id is not a kebab name');
  if (!Array.isArray(doc.steps) || doc.steps.length === 0) throw bad('steps is not a non-empty list');
  for (const [i, s] of doc.steps.entries()) {
    if (!isMap(s) || !sameKeys(s, ['action', 'expected', 'do'])) throw bad(`step ${i} does not hold exactly action, expected and do`);
    if (typeof s.action !== 'string' || typeof s.expected !== 'string') throw bad(`step ${i} action or expected is not text`);
    const d = s.do;
    if (!isMap(d)) throw bad(`step ${i} do is not a mapping`);
    const acts = Object.keys(d).filter((k) => (SIMMAN_ACTS as readonly string[]).includes(k));
    if (acts.length !== 1 || !(ALLOWED_ACTS as readonly string[]).includes(acts[0] ?? '')) throw bad(`step ${i} is not one goto, capture or look`);
    if (acts[0] === 'look') {
      const stops = d.stops;
      if (!sameKeys(d, ['look', 'stops']) || d.look !== FULL_CAPTURE || !Array.isArray(stops) || stops.length !== FULL_LOOK_STOPS.length
        || stops.some((f, k) => f !== FULL_LOOK_STOPS[k])) throw bad(`step ${i} look is not ${FULL_CAPTURE} at the full-page stops alone`);
    } else if (acts[0] === 'goto') {
      if (!sameKeys(d, ['goto']) || typeof d.goto !== 'string' || !/^\/(?!\/)/.test(d.goto) || /[\s\\]/.test(d.goto)) throw bad(`step ${i} goto is not a path on the instance`);
    } else if (d.capture === VIEWPORT_CAPTURE) {
      if (!sameKeys(d, ['capture', 'viewport']) || d.viewport !== true) throw bad(`step ${i} capture ${VIEWPORT_CAPTURE} is not viewport: true alone`);
    } else if (d.capture === FULL_CAPTURE) {
      if (!sameKeys(d, ['capture'])) throw bad(`step ${i} capture ${FULL_CAPTURE} takes no option`);
    } else {
      throw bad(`step ${i} capture name is neither ${VIEWPORT_CAPTURE} nor ${FULL_CAPTURE}`);
    }
  }
}

/**
 * One scenario per entry, page state and capture size, and the page states that are skipped. Pure; throws
 * GenError only on a size id missing from `sizes` (the loader has refused those already).
 */
export function generateScenarios(o: { entries: readonly ViewEntry[]; sizes: SizesTable; seedIndex: SeedIndex }): { captures: PlannedCapture[]; skipped: Skipped[] } {
  const captures: PlannedCapture[] = [];
  const skipped: Skipped[] = [];
  for (const entry of o.entries) {
    const sizeIds = (CAPTURE_SIZES as readonly string[]).filter((s) => entry.sizes.includes(s));
    for (const s of sizeIds) if (!o.sizes[s]) throw new GenError(`size ${s} of ${entry.id} is not in the sizes table`);
    for (const [pageState, seedKey] of Object.entries(entry.page_states)) {
      const seed = o.seedIndex.sets[entry.seed]?.[seedKey];
      if (seed === undefined) {
        skipped.push({ view: entry.id, page_state: pageState, sizes: sizeIds, reason: `no seed-index entry ${seedKey} under sets.${entry.seed}`, counted: true });
        continue;
      }
      if (seed.clock !== 'static') {
        skipped.push({ view: entry.id, page_state: pageState, sizes: sizeIds, reason: `the seed-index entry ${seedKey} is clock: ${seed.clock}; only clock: static page states are captured`, counted: false });
        continue;
      }
      let path: string;
      try {
        path = capturePath(entry, seedKey, seed.params);
      } catch (e) {
        skipped.push({ view: entry.id, page_state: pageState, sizes: sizeIds, reason: (e as Error).message, counted: true });
        continue;
      }
      for (const size of sizeIds) {
        const scenario = scenarioFor(entry.id, pageState, size, path, (o.sizes[size] as Size).touch);
        checkScenario(scenario);
        captures.push({
          view: entry.id, kind: entry.kind, page_state: pageState, size, seed_key: seedKey, path,
          device: deviceString(o.sizes[size] as Size),
          dir: `${entry.id}/${pageState}/${size}/${CONDITION}`,
          scenario_file: `scenarios/${entry.id}/${pageState}/${size}.yaml`,
          scenario,
        });
      }
    }
  }
  return { captures, skipped };
}

/** The text of a scenario file: one comment line, then the document as JSON (which is YAML). */
export function scenarioText(c: PlannedCapture): string {
  return `# Generated by scripts/ui-quality/gen-scenarios.ts for ${c.view} ${c.page_state} at ${c.size}; ${fullIsLook(c.scenario) ? 'goto, capture and the full-page look' : 'goto and capture'} only.\n${JSON.stringify(c.scenario, null, 2)}\n`;
}

/**
 * Writes each scenario under `root` (folders 0700, files 0600) and returns the absolute paths. A file that
 * exists already is kept when its text is the same, and refused (GenError) when it differs: the same build,
 * seed and manifest always give the same scenarios, and a scenario file is never rewritten.
 */
export function writeScenarios(root: string, captures: readonly PlannedCapture[]): string[] {
  return captures.map((c) => {
    checkScenario(c.scenario);
    const file = join(root, c.scenario_file);
    const text = scenarioText(c);
    if (existsSync(file)) {
      if (readFileSync(file, 'utf8') !== text) throw new GenError(`${c.scenario_file} exists with other content; a scenario file is never rewritten`);
      return file;
    }
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, text, { mode: 0o600, flag: 'wx' });
    return file;
  });
}
