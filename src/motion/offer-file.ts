// Contract Q8's file half (D24, motion grading, beta): the types, the version rule's errors, the strict reader and the
// bounded read of `motion-offer.json`. src/motion/offer.ts builds and writes the file and re-exports everything here, so
// its callers are unchanged. This module imports no builder code (kinds detection, the tools-judge scrub, the
// house-defaults YAML reader), so the review UI's offer page can read Q8 in-process without bundling them (story
// motion-offer-page; ARCH "decide by building").
import { join } from 'node:path';
import { readContractFile } from './read-file.ts';
import { FORBIDDEN_CHAR } from '../quality/findings-format.ts';
import { isSnapshotId } from '../read/validate.ts';
import { MOTION_LIVELINESS, MOTION_PICK_ROLES, MOTION_TRIGGERS, type MotionCatalogue, type MotionLiveliness, type MotionOptionSpec, type MotionPickRole, type MotionTrigger } from './catalogue.ts';
import { MOTION_ID_RE, optionsFitting } from './picks.ts';

/** A kind's status in the offer (detected, not-seen, ask-the-person); src/motion/kinds.ts re-exports it. */
export const KIND_STATUSES = ['detected', 'not-seen', 'ask-the-person'] as const;
export type KindStatus = (typeof KIND_STATUSES)[number];

/** One field a kind was detected from, and on how many states it held. */
export interface KindFrom {
  field: string;
  states: number;
  note?: string;
}

export const MOTION_OFFER_FILE = 'motion-offer.json';
export const MOTION_OFFER_SCHEMA = 1;
export const MOTION_OFFER_KIND = 'ariadne-motion-offer';
export const PER_KIND_DEFAULT = 10;
export const PER_KIND_MAX = 50;
export const PRIVATE_STATUSES = ['merged', 'skipped', 'failed'] as const;
export type PrivateStatus = (typeof PRIVATE_STATUSES)[number];

export interface OfferSample {
  state: string;
  path: string;
  key: string;
  role: string;
  name: string;
  css: string;
}

/** A pick elsewhere, shown as a label only. */
export interface OfferPickLabel {
  site: string;
  date: string;
  pickedBy: MotionPickRole;
}

export interface OfferOption {
  id: string;
  name: string;
  sees: string;
  liveliness: MotionLiveliness;
  trigger: MotionTrigger[];
  spec: MotionOptionSpec;
  budget: { fits: boolean; trips: string[] };
  demo: string;
  /** True only for the user's own house defaults. */
  preselected: boolean;
  rank: {
    /** Index in the user's house-defaults.yaml list for this kind, or null. */
    houseDefault: number | null;
    /** History entries with picked true. */
    pickedElsewhere: number;
    /** Mean of the history's panel means (2 decimals), or null when it has none. */
    panelMean: number | null;
  };
  picked: OfferPickLabel[];
}

/** A private @dostal/motion-transitions entry: ids, kinds, names and counts only, never code. */
export interface OfferPrivateEntry {
  id: string;
  /** From the checkout, else from tools-judge.json, else null (shown by its id). */
  name: string | null;
  source: 'private';
  kind: string;
  /** tools-judge.json motion.screens[].options[] entries for this transition. */
  spotted: number;
}

export interface OfferKind {
  kind: string;
  name: string;
  core: boolean;
  status: KindStatus;
  /** Options are offered for this kind: it was detected (no --kinds), or --kinds names it. */
  offered: boolean;
  from: KindFrom[];
  samples: OfferSample[];
  /** How many catalogue options fit the kind (all are listed when fewer than perKind). */
  available: number;
  options: OfferOption[];
  private: OfferPrivateEntry[];
}

export interface MotionOfferFile {
  schema: typeof MOTION_OFFER_SCHEMA;
  kind: typeof MOTION_OFFER_KIND;
  beta: true;
  run: string;
  target: string;
  /** The crawler's version (graph.json snapshot.ariadneVersion). */
  ariadneVersion: string;
  catalogue: { tag: string; commit: string; version: string };
  perKind: number;
  /** motion.json is beside graph.json (the motion pass ran). */
  measured: boolean;
  /** Whether the user's house-defaults.yaml was there; never its path. */
  houseDefaults: { present: boolean };
  private: { status: PrivateStatus; reason: string | null; pinned: boolean | null; note: string | null };
  kinds: OfferKind[];
}

export class MotionOfferError extends Error {}
/** motion-offer.json has a `schema` or `kind` this code does not read. */
export class UnsupportedMotionOfferError extends MotionOfferError {}

// ---------- the reader ----------

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const SHA_RE = /^[0-9a-f]{40}$/;
const SEMVER_RE = /^\d+\.\d+\.\d+$/;
const TEXT_MAX = 2000;

/**
 * Parses a motion-offer.json text. `file` names it in every message; `catalogue` is the pinned catalogue (every kind id
 * and option id is checked against it, and every catalogue kind must appear once); `expectedRun`, when given, must
 * equal `run`. Throws UnsupportedMotionOfferError for another schema or kind, MotionOfferError otherwise.
 */
export function parseMotionOffer(text: string, file: string, catalogue: MotionCatalogue, expectedRun?: string): MotionOfferFile {
  const fail = (field: string, rule: string): never => {
    throw new MotionOfferError(`${file}: ${field} ${rule}`);
  };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new MotionOfferError(`${file}: is not valid JSON: ${(e as Error).message}`);
  }
  if (!isObj(raw)) throw new MotionOfferError(`${file}: must be a JSON object`);
  if (raw.schema !== MOTION_OFFER_SCHEMA) throw new UnsupportedMotionOfferError(`${file}: unsupported schema ${JSON.stringify(raw.schema)} (expected ${MOTION_OFFER_SCHEMA})`);
  if (raw.kind !== MOTION_OFFER_KIND) throw new UnsupportedMotionOfferError(`${file}: unsupported kind ${JSON.stringify(raw.kind)} (expected ${MOTION_OFFER_KIND})`);

  const obj = (v: unknown, f: string): Obj => (isObj(v) ? v : fail(f, 'must be an object'));
  const arr = (v: unknown, f: string): unknown[] => (Array.isArray(v) ? v : fail(f, 'must be an array'));
  const bool = (v: unknown, f: string): boolean => (typeof v === 'boolean' ? v : fail(f, 'must be true or false'));
  const int = (v: unknown, f: string, min = 0, max = Number.MAX_SAFE_INTEGER): number =>
    (Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : fail(f, `must be a whole number from ${min} to ${max}`));
  /** A string (empty allowed when `empty`), bounded, with no control or format character. */
  const str = (v: unknown, f: string, empty = false): string => {
    if (typeof v !== 'string' || (!empty && v.trim() === '')) fail(f, empty ? 'must be a string' : 'must be a non-empty string');
    const s = v as string;
    if (s.length > TEXT_MAX) fail(f, `is longer than ${TEXT_MAX} characters`);
    if (FORBIDDEN_CHAR.test(s)) fail(f, 'contains a control, format or line-separator character');
    return s;
  };
  const strOrNull = (v: unknown, f: string): string | null => (v === null ? null : str(v, f));
  const oneOf = <T extends string>(v: unknown, f: string, known: readonly T[]): T =>
    (typeof v === 'string' && (known as readonly string[]).includes(v) ? (v as T) : fail(f, `must be one of ${known.join(', ')} (got ${JSON.stringify(v)})`));
  const num = (v: unknown, f: string): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fail(f, 'must be a number >= 0'));
  const numOrNull = (v: unknown, f: string): number | null => (v === null ? null : typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 10 ? v : fail(f, 'must be null or a number from 0 to 10'));

  if (raw.beta !== true) fail('beta', 'must be true');
  if (!isSnapshotId(raw.run)) fail('run', `must be a snapshot id (got ${JSON.stringify(raw.run)})`);
  const run = raw.run as string;
  if (expectedRun !== undefined && run !== expectedRun) throw new MotionOfferError(`${file}: is for run ${run}, not ${expectedRun}`);
  const cat = obj(raw.catalogue, 'catalogue');
  if (typeof cat.commit !== 'string' || !SHA_RE.test(cat.commit)) fail('catalogue.commit', 'must be a full commit SHA (40 lowercase hex)');
  if (typeof cat.version !== 'string' || !SEMVER_RE.test(cat.version)) fail('catalogue.version', 'must be a semver string');
  const pv = obj(raw.private, 'private');
  const hd = obj(raw.houseDefaults, 'houseDefaults');
  const hdPresent = bool(hd.present, 'houseDefaults.present');
  const perKind = int(raw.perKind, 'perKind', 1, PER_KIND_MAX);

  const known = new Map(catalogue.kinds.map((k) => [k.id, k]));
  const seen = new Set<string>();
  const kinds = arr(raw.kinds, 'kinds').map((v, i): OfferKind => {
    const f = `kinds[${i}]`;
    const k = obj(v, f);
    if (typeof k.kind !== 'string' || !known.has(k.kind)) fail(`${f}.kind`, `must be a catalogue kind id (got ${JSON.stringify(k.kind)})`);
    const kind = k.kind as string;
    if (seen.has(kind)) fail(`${f}.kind`, `repeats ${kind}`);
    seen.add(kind);
    const fitting = new Map(optionsFitting(catalogue, kind).map((o) => [o.id, o]));
    const available = int(k.available, `${f}.available`);
    const optionList = arr(k.options, `${f}.options`);
    // Never more than N, and never more than the kind has.
    if (optionList.length > perKind) fail(`${f}.options`, `holds ${optionList.length} options, more than perKind ${perKind}`);
    if (optionList.length > available) fail(`${f}.options`, `holds ${optionList.length} options, more than available ${available}`);
    const options = optionList.map((x, j): OfferOption => {
      const g = `${f}.options[${j}]`;
      const o = obj(x, g);
      if (typeof o.id !== 'string' || !fitting.has(o.id)) fail(`${g}.id`, `must be a catalogue option id that fits ${kind} (got ${JSON.stringify(o.id)})`);
      const sp = obj(o.spec, `${g}.spec`);
      const b = obj(o.budget, `${g}.budget`);
      const rk = obj(o.rank, `${g}.rank`);
      const houseDefault = rk.houseDefault === null ? null : int(rk.houseDefault, `${g}.rank.houseDefault`);
      const preselected = bool(o.preselected, `${g}.preselected`);
      // D24: only the user's own house defaults are preselected; someone else's pick is a label, never a preselection.
      if (houseDefault !== null && !hdPresent) fail(`${g}.rank.houseDefault`, 'must be null when houseDefaults.present is false');
      if (preselected !== (houseDefault !== null)) fail(`${g}.preselected`, `must be ${houseDefault !== null} (only the user's own house defaults are preselected, D24)`);
      return {
        id: o.id as string, name: str(o.name, `${g}.name`), sees: str(o.sees, `${g}.sees`),
        liveliness: oneOf(o.liveliness, `${g}.liveliness`, MOTION_LIVELINESS),
        trigger: arr(o.trigger, `${g}.trigger`).map((t, n) => oneOf(t, `${g}.trigger[${n}]`, MOTION_TRIGGERS)),
        spec: {
          durationMs: num(sp.durationMs, `${g}.spec.durationMs`), easing: str(sp.easing, `${g}.spec.easing`), travelPx: num(sp.travelPx, `${g}.spec.travelPx`),
          scale: sp.scale === null ? null : (arr(sp.scale, `${g}.spec.scale`).map((n) => (typeof n === 'number' ? n : fail(`${g}.spec.scale`, 'must be null or [min, max]'))) as [number, number]),
          properties: arr(sp.properties, `${g}.spec.properties`).map((p, n) => str(p, `${g}.spec.properties[${n}]`)),
        },
        budget: { fits: bool(b.fits, `${g}.budget.fits`), trips: arr(b.trips, `${g}.budget.trips`).map((t, n) => str(t, `${g}.budget.trips[${n}]`)) },
        demo: str(o.demo, `${g}.demo`), preselected,
        rank: {
          houseDefault,
          pickedElsewhere: int(rk.pickedElsewhere, `${g}.rank.pickedElsewhere`), panelMean: numOrNull(rk.panelMean, `${g}.rank.panelMean`),
        },
        picked: arr(o.picked, `${g}.picked`).map((p, n) => {
          const q = obj(p, `${g}.picked[${n}]`);
          return { site: str(q.site, `${g}.picked[${n}].site`), date: str(q.date, `${g}.picked[${n}].date`), pickedBy: oneOf(q.pickedBy, `${g}.picked[${n}].pickedBy`, MOTION_PICK_ROLES) };
        }),
      };
    });
    return {
      kind, name: str(k.name, `${f}.name`), core: bool(k.core, `${f}.core`), status: oneOf(k.status, `${f}.status`, KIND_STATUSES), offered: bool(k.offered, `${f}.offered`),
      from: arr(k.from, `${f}.from`).map((x, j) => {
        const o = obj(x, `${f}.from[${j}]`);
        return { field: str(o.field, `${f}.from[${j}].field`), states: int(o.states, `${f}.from[${j}].states`, 1), ...(o.note === undefined ? {} : { note: str(o.note, `${f}.from[${j}].note`) }) };
      }),
      samples: arr(k.samples, `${f}.samples`).map((x, j) => {
        const o = obj(x, `${f}.samples[${j}]`);
        const at = `${f}.samples[${j}]`;
        return { state: str(o.state, `${at}.state`), path: str(o.path, `${at}.path`), key: str(o.key, `${at}.key`, true), role: str(o.role, `${at}.role`, true), name: str(o.name, `${at}.name`, true), css: str(o.css, `${at}.css`, true) };
      }),
      available,
      options,
      private: arr(k.private, `${f}.private`).map((x, j): OfferPrivateEntry => {
        const at = `${f}.private[${j}]`;
        const o = obj(x, at);
        if (typeof o.id !== 'string' || !MOTION_ID_RE.test(o.id)) fail(`${at}.id`, 'must be an id (a-z, 0-9 and -)');
        if (o.source !== 'private') fail(`${at}.source`, 'must be private');
        if (o.kind !== kind) fail(`${at}.kind`, `must be ${kind}`);
        return { id: o.id as string, name: strOrNull(o.name, `${at}.name`), source: 'private', kind, spotted: int(o.spotted, `${at}.spotted`) };
      }),
    };
  });
  for (const id of known.keys()) if (!seen.has(id)) fail('kinds', `must list every catalogue kind once (${id} is missing)`);

  return {
    schema: MOTION_OFFER_SCHEMA, kind: MOTION_OFFER_KIND, beta: true, run,
    target: str(raw.target, 'target'), ariadneVersion: str(raw.ariadneVersion, 'ariadneVersion'),
    catalogue: { tag: str(cat.tag, 'catalogue.tag'), commit: cat.commit as string, version: cat.version as string },
    perKind, measured: bool(raw.measured, 'measured'),
    houseDefaults: { present: hdPresent },
    private: {
      status: oneOf(pv.status, 'private.status', PRIVATE_STATUSES), reason: strOrNull(pv.reason, 'private.reason'),
      pinned: pv.pinned === null ? null : bool(pv.pinned, 'private.pinned'), note: strOrNull(pv.note, 'private.note'),
    },
    kinds,
  };
}

/** The most a motion-offer.json may hold; a larger file is refused unread. */
export const MOTION_OFFER_MAX_BYTES = 8 * 1024 * 1024;

/** `<runDir>/motion-offer.json`, or null when the run has none. Read with readContractFile: a symbolic link, a FIFO or anything not a regular file, or a file over MOTION_OFFER_MAX_BYTES is refused unread. Errors name the file. */
export function readMotionOffer(runDir: string, catalogue: MotionCatalogue, expectedRun?: string): MotionOfferFile | null {
  const path = join(runDir, MOTION_OFFER_FILE);
  let text: string | null;
  try {
    text = readContractFile(path, MOTION_OFFER_MAX_BYTES);
  } catch (e) {
    throw new MotionOfferError(`${path}: ${(e as Error).message}`, { cause: e });
  }
  if (text === null) return null;
  return parseMotionOffer(text, path, catalogue, expectedRun);
}
