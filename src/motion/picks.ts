// Contract Q7 (D24, motion grading, beta): `motion-picks.json` in a run folder, beside graph.json and
// motion-offer.json (Q8). What a person picked from the offer, one pick per kind at most, and the ratings they gave.
// Types, a strict reader and a self-checking writer only: the offer page (story motion-offer-page) writes it.
//
// Version rule (as Q5 and Q8): a reader refuses an unknown `schema` or `kind` with UnsupportedMotionPicksError, and
// every message starts with the file's name and names the field. An absent file means "nothing picked" (the reader
// returns null), never an error. A writer refuses anything its own reader would refuse.
//
// A pick is not a preference. An out-of-budget pick is marked `outsideBudget: true` with the budget rule ids it trips;
// it becomes a named preference only when story motion-human-preference (S6) lands (D22, D24). Until then no
// preferences file is written, and an accessibility trip (`reduced-motion`) never becomes a preference (D22). A private
// pick (source "private", a @dostal/motion-transitions entry) has no public budget label, so nothing proves it fits:
// it is always outsideBudget true with trips [], and its id is never a public catalogue option id.
//
// A rating has no source. Its option is either a public catalogue option, which must then fit the rating's kind (as a
// public pick must), or an id the public catalogue does not hold, read as a private entry: shape-checked only, because
// the private catalogue is not in this repo.
//
// Privacy: `pickedBy` is a role (owner, client, user, team), never a name. A note is bounded single-line text and is
// refused when it holds an e-mail address, query text, a cookie name or a credential (findings-format.ts).
import { join } from 'node:path';
import { readContractFile } from './read-file.ts';
import { writePrivateAtomic } from '../paths.ts';
import { credentialIn, FORBIDDEN_CHAR, secretIn } from '../quality/findings-format.ts';
import { isSnapshotId } from '../read/validate.ts';
import { MOTION_PICK_ROLES, type MotionCatalogue, type MotionOption, type MotionPickRole } from './catalogue.ts';

export const MOTION_PICKS_FILE = 'motion-picks.json';
export const MOTION_PICKS_SCHEMA = 1;
export const MOTION_PICKS_KIND = 'ariadne-motion-picks';
export const MOTION_PICK_SOURCES = ['public', 'private'] as const;
export type MotionPickSource = (typeof MOTION_PICK_SOURCES)[number];
/** The longest note a pick may carry. */
export const PICK_NOTE_MAX = 300;

export interface MotionPick {
  /** A catalogue kind id. */
  kind: string;
  /** A public catalogue option id that fits `kind`, or a private entry id. */
  option: string;
  source: MotionPickSource;
  /** True when the option breaks the house budget (public: trips is not empty; private: always). */
  outsideBudget: boolean;
  /** The budget rule ids the option trips (public: its catalogue label; private: always []). */
  trips: string[];
  /** The person made it their own house default (the page writes house-defaults.yaml for it). */
  myDefault: boolean;
  note: string | null;
  pickedBy: MotionPickRole;
  /** YYYY-MM-DD. */
  date: string;
}

export interface MotionRating {
  kind: string;
  option: string;
  /** 1 to 5, a whole number. */
  rating: number;
}

export interface MotionPicksFile {
  schema: typeof MOTION_PICKS_SCHEMA;
  kind: typeof MOTION_PICKS_KIND;
  run: string;
  catalogue: { commit: string };
  picks: MotionPick[];
  ratings: MotionRating[];
}

/** A motion-picks.json that breaks the format. */
export class MotionPicksError extends Error {}
/** motion-picks.json has a `schema` or `kind` this code does not read. */
export class UnsupportedMotionPicksError extends MotionPicksError {}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
/** The shape of a public option id or a private entry id (motion-offer.json, motion-picks.json, the offer). */
export const MOTION_ID_RE = /^[a-z0-9][a-z0-9-]{0,80}$/;
const SHA_RE = /^[0-9a-f]{40}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real calendar date in YYYY-MM-DD form. */
export function isPickDate(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  const m = v.match(DATE_RE);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

/** The options of `kind` in the catalogue, in catalogue order: its own and those that also fit it. */
export function optionsFitting(catalogue: MotionCatalogue, kind: string): MotionOption[] {
  return catalogue.options.filter((o) => o.kind === kind || o.alsoFits.includes(kind));
}

/**
 * Parses a motion-picks.json text. `file` names it in every message; `catalogue` is the pinned catalogue the picks
 * were made from (kind ids, public option ids and their budget labels are checked against it); `expectedRun`, when
 * given, must equal `run`. Throws UnsupportedMotionPicksError for another schema or kind, MotionPicksError otherwise.
 */
export function parseMotionPicks(text: string, file: string, catalogue: MotionCatalogue, expectedRun?: string): MotionPicksFile {
  const fail = (field: string, rule: string): never => {
    throw new MotionPicksError(`${file}: ${field} ${rule}`);
  };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new MotionPicksError(`${file}: is not valid JSON: ${(e as Error).message}`);
  }
  if (!isObj(raw)) throw new MotionPicksError(`${file}: must be a JSON object`);
  if (raw.schema !== MOTION_PICKS_SCHEMA) throw new UnsupportedMotionPicksError(`${file}: unsupported schema ${JSON.stringify(raw.schema)} (expected ${MOTION_PICKS_SCHEMA})`);
  if (raw.kind !== MOTION_PICKS_KIND) throw new UnsupportedMotionPicksError(`${file}: unsupported kind ${JSON.stringify(raw.kind)} (expected ${MOTION_PICKS_KIND})`);
  if (!isSnapshotId(raw.run)) fail('run', `must be a snapshot id (got ${JSON.stringify(raw.run)})`);
  const run = raw.run as string;
  if (expectedRun !== undefined && run !== expectedRun) throw new MotionPicksError(`${file}: is for run ${run}, not ${expectedRun}`);
  const cat = isObj(raw.catalogue) ? raw.catalogue : fail('catalogue', 'must be an object');
  if (typeof cat.commit !== 'string' || !SHA_RE.test(cat.commit)) fail('catalogue.commit', 'must be a full commit SHA (40 lowercase hex)');

  const kinds = new Set(catalogue.kinds.map((k) => k.id));
  const ruleIds = new Set(catalogue.budget.rules.map((r) => r.id));
  const kindOf = (v: unknown, f: string): string => {
    if (typeof v !== 'string' || !kinds.has(v)) fail(f, `must be a catalogue kind id (got ${JSON.stringify(v)})`);
    return v as string;
  };
  const bool = (v: unknown, f: string): boolean => (typeof v === 'boolean' ? v : fail(f, 'must be true or false'));
  const publicOption = (kind: string, v: unknown, f: string): MotionOption => {
    const o = typeof v === 'string' ? optionsFitting(catalogue, kind).find((x) => x.id === v) : undefined;
    return o ?? fail(f, `must be a catalogue option id that fits ${kind} (got ${JSON.stringify(v)})`);
  };
  const optionId = (v: unknown, f: string): string => (typeof v === 'string' && MOTION_ID_RE.test(v) ? v : fail(f, 'must be an id (a-z, 0-9 and -)'));
  const publicIds = new Set(catalogue.options.map((o) => o.id));

  if (!Array.isArray(raw.picks)) fail('picks', 'must be an array');
  const picked = new Set<string>();
  const picks = (raw.picks as unknown[]).map((v, i): MotionPick => {
    const f = `picks[${i}]`;
    const p = isObj(v) ? v : fail(f, 'must be an object');
    const kind = kindOf(p.kind, `${f}.kind`);
    if (picked.has(kind)) fail(`${f}.kind`, `repeats ${kind}: one pick per kind`);
    picked.add(kind);
    if (typeof p.source !== 'string' || !(MOTION_PICK_SOURCES as readonly string[]).includes(p.source)) {
      fail(`${f}.source`, `must be one of ${MOTION_PICK_SOURCES.join(', ')} (got ${JSON.stringify(p.source)})`);
    }
    const source = p.source as MotionPickSource;
    const outsideBudget = bool(p.outsideBudget, `${f}.outsideBudget`);
    if (!Array.isArray(p.trips)) fail(`${f}.trips`, 'must be an array');
    const trips = (p.trips as unknown[]).map((t, k) => (typeof t === 'string' && ruleIds.has(t) ? t : fail(`${f}.trips[${k}]`, `must be a budget rule id (${[...ruleIds].join(', ')})`)));
    let option: string;
    if (source === 'public') {
      const o = publicOption(kind, p.option, `${f}.option`);
      option = o.id;
      if (outsideBudget !== trips.length > 0) fail(`${f}.outsideBudget`, `must be ${trips.length > 0} when trips has ${trips.length} rule(s)`);
      if (JSON.stringify([...trips].sort()) !== JSON.stringify([...o.budget.trips].sort())) {
        fail(`${f}.trips`, `must be the option's budget label ${JSON.stringify(o.budget.trips)}`);
      }
    } else {
      option = optionId(p.option, `${f}.option`);
      // A public option marked private would skip its budget label (trips [] whatever the label says).
      if (publicIds.has(option)) fail(`${f}.option`, `is a public catalogue option (${option}); a private pick names a private entry id`);
      if (!outsideBudget) fail(`${f}.outsideBudget`, 'must be true for a private pick (no public budget label proves it fits)');
      if (trips.length) fail(`${f}.trips`, 'must be [] for a private pick');
    }
    let note: string | null = null;
    if (p.note !== null) {
      if (typeof p.note !== 'string' || p.note.trim() === '') fail(`${f}.note`, 'must be null or a non-empty string');
      const n = p.note as string;
      if ([...n].length > PICK_NOTE_MAX) fail(`${f}.note`, `is longer than ${PICK_NOTE_MAX} characters`);
      if (FORBIDDEN_CHAR.test(n)) fail(`${f}.note`, 'contains a control, format or line-separator character');
      const secret = secretIn(n, null) ?? credentialIn(n);
      if (secret !== null) fail(`${f}.note`, `holds ${secret}`);
      note = n;
    }
    if (typeof p.pickedBy !== 'string' || !(MOTION_PICK_ROLES as readonly string[]).includes(p.pickedBy)) {
      fail(`${f}.pickedBy`, `must be a role (${MOTION_PICK_ROLES.join(', ')}), never a name`);
    }
    if (!isPickDate(p.date)) fail(`${f}.date`, 'must be a date (YYYY-MM-DD)');
    return {
      kind, option, source, outsideBudget, trips, myDefault: bool(p.myDefault, `${f}.myDefault`), note,
      pickedBy: p.pickedBy as MotionPickRole, date: p.date as string,
    };
  });

  if (!Array.isArray(raw.ratings)) fail('ratings', 'must be an array');
  const rated = new Set<string>();
  const ratings = (raw.ratings as unknown[]).map((v, i): MotionRating => {
    const f = `ratings[${i}]`;
    const r = isObj(v) ? v : fail(f, 'must be an object');
    const kind = kindOf(r.kind, `${f}.kind`);
    const option = optionId(r.option, `${f}.option`);
    // A public option must fit the kind, as a public pick must; an id the catalogue does not hold is a private entry.
    if (publicIds.has(option)) publicOption(kind, option, `${f}.option`);
    const key = `${kind}\u0000${option}`;
    if (rated.has(key)) fail(f, `repeats ${kind} ${option}`);
    rated.add(key);
    if (!Number.isInteger(r.rating) || (r.rating as number) < 1 || (r.rating as number) > 5) fail(`${f}.rating`, 'must be a whole number from 1 to 5');
    return { kind, option, rating: r.rating as number };
  });

  return { schema: MOTION_PICKS_SCHEMA, kind: MOTION_PICKS_KIND, run, catalogue: { commit: cat.commit as string }, picks, ratings };
}

/**
 * A public pick of `option` for `kind` with its budget label filled from the catalogue: `trips` is the option's
 * budget.trips and `outsideBudget` is true when it trips any rule. Throws MotionPicksError for an option that is not
 * in the catalogue or does not fit the kind.
 */
export function publicPick(catalogue: MotionCatalogue, p: Omit<MotionPick, 'source' | 'outsideBudget' | 'trips'>): MotionPick {
  const o = optionsFitting(catalogue, p.kind).find((x) => x.id === p.option);
  if (!o) throw new MotionPicksError(`${MOTION_PICKS_FILE}: option ${JSON.stringify(p.option)} is not a catalogue option that fits ${p.kind}`);
  return { ...p, source: 'public', outsideBudget: o.budget.trips.length > 0, trips: [...o.budget.trips] };
}

/** The most a motion-picks.json may hold; a larger file is refused unread. */
export const MOTION_PICKS_MAX_BYTES = 1024 * 1024;

/** `<runDir>/motion-picks.json`, or null when the run has none. Read with readContractFile: a symbolic link, a FIFO or anything not a regular file, or a file over MOTION_PICKS_MAX_BYTES is refused unread. Errors name the file. */
export function readMotionPicks(runDir: string, catalogue: MotionCatalogue, expectedRun?: string): MotionPicksFile | null {
  const path = join(runDir, MOTION_PICKS_FILE);
  let text: string | null;
  try {
    text = readContractFile(path, MOTION_PICKS_MAX_BYTES);
  } catch (e) {
    throw new MotionPicksError(`${path}: ${(e as Error).message}`, { cause: e });
  }
  if (text === null) return null;
  return parseMotionPicks(text, path, catalogue, expectedRun);
}

/**
 * Writes `<runDir>/motion-picks.json` atomically, mode 0600 (writePrivateAtomic), after its own reader has accepted
 * the text: a file the reader would refuse is a MotionPicksError and nothing is written. Writes no preferences file.
 */
export function writeMotionPicks(runDir: string, file: MotionPicksFile, catalogue: MotionCatalogue): void {
  const path = join(runDir, MOTION_PICKS_FILE);
  const checked = parseMotionPicks(`${JSON.stringify(file, null, 2)}\n`, path, catalogue, file.run);
  writePrivateAtomic(path, `${JSON.stringify(checked, null, 2)}\n`);
}
