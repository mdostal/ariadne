// Contract Q8 (D24, motion grading, beta): `motion-offer.json` in a run folder, beside graph.json. What
// `ariadne motion offer` found: every catalogue kind once, with its status (detected, not-seen, ask-the-person), the
// stored fields it came from, a few scrubbed sample controls, and for each offered kind up to N public options from
// the pinned catalogue, ranked, plus the private entries listed apart (they never count toward N).
//
// Ranking (D24), first key wins: the user's own house-defaults.yaml (file order; only these are preselected), then
// how often the option was picked elsewhere (every catalogue history entry with picked true), then the panel's mean
// over its history (none last), then liveliness (calm, lively, playful), then catalogue order. Someone else's pick is a
// label (site, date, pickedBy role), never a preselection.
//
// Version rule (as Q5): a reader refuses an unknown `schema` or `kind` with UnsupportedMotionOfferError, and every
// message starts with the file's name. An absent file is "not offered" (null). The writer refuses what its reader
// would refuse, and refuses a file that would still hold secret- or credential-shaped text after the scrub
// (OfferRefused, nothing written). No timestamp: the same inputs give the same bytes.
//
// buildOffer is pure (no I/O, no clock, no network); src/motion/cli.ts reads the files and writes the result.
import { join } from 'node:path';
import { readContractFile } from './read-file.ts';
import type { Graph } from '../model.ts';
import { writePrivateAtomic } from '../paths.ts';
import { credentialIn, FORBIDDEN_CHAR, secretIn } from '../quality/findings-format.ts';
import { isSnapshotId } from '../read/validate.ts';
import { scrub, scrubPath, type ToolsJudgeFile } from '../judge/tools-judge.ts';
import { MOTION_LIVELINESS, MOTION_PICK_ROLES, MOTION_TRIGGERS, type MotionCatalogue, type MotionLiveliness, type MotionOption, type MotionOptionSpec, type MotionPickRole, type MotionTrigger } from './catalogue.ts';
import { HOUSE_DEFAULTS_NAME, shownText, type HouseDefaults } from './house-defaults.ts';
import { detectKinds, KIND_STATUSES, kindStatus, type KindFrom, type KindStatus } from './kinds.ts';
import { MOTION_ID_RE, optionsFitting } from './picks.ts';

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
/** The offer would hold secret- or credential-shaped text; nothing is written. */
export class OfferRefused extends Error {}

// ---------- building the offer (pure) ----------

/** The private entries the checkout gave, or why there are none. Reasons are already free of home paths. */
export type PrivateSource =
  | { status: 'merged'; pinned: boolean; entries: { id: string; kind: string; name: string | null }[] }
  | { status: 'skipped' | 'failed'; reason: string };

export interface OfferInputs {
  graph: Graph;
  /** contrast.json beside the run, or null. */
  contrast: unknown;
  /** The primary threshold (primaryThreshold of measures.json). */
  threshold: number;
  judge: ToolsJudgeFile | null;
  /** Why tools-judge.json is null: absent, or there but refused. */
  judgeMissing: 'absent' | 'refused' | null;
  catalogue: MotionCatalogue;
  pin: { tag: string; commit: string };
  houseDefaults: HouseDefaults | null;
  measured: boolean;
  perKind: number;
  /** --kinds: the offered kinds, replacing the detected ones; null to offer the detected kinds. */
  kinds: readonly string[] | null;
  private: PrivateSource;
  /** The run's sign-in address, redacted from page text (signInAddress). */
  address: string | null;
}

const LIVELINESS_ORDER: Record<MotionLiveliness, number> = { calm: 0, lively: 1, playful: 2 };
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The house-default ids per kind that the catalogue holds and that fit the kind, and a warning for each entry skipped:
 * a kind id that is not a catalogue kind (the whole entry), an option that is not an id at all, one the catalogue does
 * not hold, or one that does not fit its kind. Text from the file is printed only through shownText.
 */
export function houseDefaultsFor(catalogue: MotionCatalogue, hd: HouseDefaults | null): { byKind: Map<string, string[]>; warnings: string[] } {
  const byKind = new Map<string, string[]>();
  const warnings: string[] = [];
  const ids = new Set(catalogue.options.map((o) => o.id));
  const kindIds = new Set(catalogue.kinds.map((k) => k.id));
  for (const [kind, list] of Object.entries(hd?.defaults ?? {})) {
    if (!MOTION_ID_RE.test(kind) || !kindIds.has(kind)) {
      warnings.push(`${HOUSE_DEFAULTS_NAME}: kind ${shownText(kind)} is not a kind of the pinned catalogue; its ${list.length} option${list.length === 1 ? '' : 's'} skipped`);
      continue;
    }
    const fits = new Set(optionsFitting(catalogue, kind).map((o) => o.id));
    const ok: string[] = [];
    for (const id of list) {
      if (!MOTION_ID_RE.test(id)) warnings.push(`${HOUSE_DEFAULTS_NAME}: option ${shownText(id)} (kind ${kind}) is not an option id; skipped`);
      else if (!ids.has(id)) warnings.push(`${HOUSE_DEFAULTS_NAME}: option ${shownText(id)} (kind ${kind}) is not in the pinned catalogue; skipped`);
      else if (!fits.has(id)) warnings.push(`${HOUSE_DEFAULTS_NAME}: option ${shownText(id)} does not fit kind ${kind}; skipped`);
      else ok.push(id);
    }
    byKind.set(kind, ok);
  }
  return { byKind, warnings };
}

/** The options of one kind, ranked (D24), every one of them (the caller takes the first N). */
export function rankOptions(catalogue: MotionCatalogue, kind: string, houseDefaults: readonly string[] = []): OfferOption[] {
  const ranked = optionsFitting(catalogue, kind).map((o, idx) => {
    const hd = houseDefaults.indexOf(o.id);
    const means = o.history.map((h) => h.panelMean).filter((m): m is number => m !== null);
    const picks = o.history.filter((h) => h.picked);
    return { o, idx, hd: hd < 0 ? null : hd, picked: picks.length, mean: means.length ? round2(means.reduce((a, b) => a + b, 0) / means.length) : null, picks };
  });
  ranked.sort((a, b) =>
    (a.hd ?? Infinity) - (b.hd ?? Infinity)
    || b.picked - a.picked
    || (a.mean === null ? (b.mean === null ? 0 : 1) : b.mean === null ? -1 : b.mean - a.mean)
    || LIVELINESS_ORDER[a.o.liveliness] - LIVELINESS_ORDER[b.o.liveliness]
    || a.idx - b.idx);
  return ranked.map(({ o, hd, picked, mean, picks }) => offerOption(o, hd, picked, mean, picks.map((h) => ({ site: h.site, date: h.date, pickedBy: h.pickedBy! }))));
}

function offerOption(o: MotionOption, hd: number | null, picked: number, mean: number | null, labels: OfferPickLabel[]): OfferOption {
  return {
    id: o.id, name: o.name, sees: o.sees, liveliness: o.liveliness, trigger: [...o.trigger], spec: structuredClone(o.spec),
    budget: { fits: o.budget.fits, trips: [...o.budget.trips] }, demo: o.demo, preselected: hd !== null,
    rank: { houseDefault: hd, pickedElsewhere: picked, panelMean: mean }, picked: labels,
  };
}

/**
 * The offer for one run: the Q8 file, the warnings to print (house defaults skipped) and the notes for stdout (private
 * entries spotted here under a kind that is not offered, which the file does not list).
 */
export function buildOffer(inp: OfferInputs): { file: MotionOfferFile; warnings: string[]; notes: string[] } {
  const { graph: g, catalogue, address } = inp;
  const kindIds = catalogue.kinds.map((k) => k.id);
  const detected = detectKinds(g, inp.contrast, inp.threshold, inp.judge, kindIds);
  const { byKind, warnings } = houseDefaultsFor(catalogue, inp.houseDefaults);
  const judgeChecked = inp.judge?.motion?.status === 'checked';
  const judgeOptions = judgeChecked ? (inp.judge!.motion.screens ?? []).flatMap((s) => s.options ?? []) : [];

  let note: string | null = null;
  if (inp.private.status === 'merged' && !judgeChecked) {
    note = inp.judge
      ? `tools-judge.json motion part is ${inp.judge.motion?.status ?? 'missing'}, so spotted here is 0`
      : inp.judgeMissing === 'refused' ? 'tools-judge.json was refused, so spotted here is 0' : 'no tools-judge.json (run ariadne judge), so spotted here is 0';
  }

  const kinds = catalogue.kinds.map((k): OfferKind => {
    const status = kindStatus(k.id, detected);
    const offered = inp.kinds ? inp.kinds.includes(k.id) : status === 'detected';
    const d = detected.get(k.id);
    const all = rankOptions(catalogue, k.id, byKind.get(k.id));
    const priv = inp.private.status === 'merged' && offered
      ? inp.private.entries.filter((e) => e.kind === k.id).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((e): OfferPrivateEntry => {
        const fromJudge = judgeOptions.find((o) => o.transition === e.id && typeof o.name === 'string' && o.name.trim())?.name ?? null;
        const name = e.name ?? fromJudge;
        return { id: e.id, name: name === null ? null : scrub(name, address, 80), source: 'private', kind: k.id, spotted: judgeOptions.filter((o) => o.transition === e.id).length };
      })
      : [];
    return {
      kind: k.id, name: k.name, core: k.core, status, offered,
      from: d ? d.from.map((f) => ({ ...f })) : [],
      samples: (d?.samples ?? []).map(({ state: s, control: c }) => ({
        state: scrub(s.id, address, 120), path: scrubPath(s.route, address), key: scrub(c.key, address, 120),
        role: scrub(c.role, null, 40), name: scrub(c.name, address, 120), css: scrub(String(c.selector?.css ?? ''), address, 300),
      })),
      available: all.length,
      options: offered ? all.slice(0, inp.perKind) : [],
      private: priv,
    };
  });

  // A private entry is listed only under an offered kind. Say so when one spotted here sits under a catalogue kind that
  // is not offered, so it is not silently lost (--kinds offers that kind).
  const notes: string[] = [];
  if (inp.private.status === 'merged') {
    const unoffered = new Set(kinds.filter((k) => !k.offered).map((k) => k.kind));
    const hidden = inp.private.entries.filter((e) => unoffered.has(e.kind) && judgeOptions.some((o) => o.transition === e.id));
    if (hidden.length) {
      const under = [...new Set(hidden.map((e) => e.kind))].sort();
      notes.push(`${hidden.length} private ${hidden.length === 1 ? 'entry' : 'entries'} spotted here ${hidden.length === 1 ? 'is' : 'are'} under kinds not offered (${under.join(', ')}); --kinds offers them`);
    }
  }

  const s = g.snapshot;
  const file: MotionOfferFile = {
    schema: MOTION_OFFER_SCHEMA, kind: MOTION_OFFER_KIND, beta: true,
    run: s.id, target: s.target, ariadneVersion: s.ariadneVersion,
    catalogue: { tag: inp.pin.tag, commit: inp.pin.commit, version: catalogue.version },
    perKind: inp.perKind, measured: inp.measured, houseDefaults: { present: inp.houseDefaults !== null },
    private: inp.private.status === 'merged'
      ? { status: 'merged', reason: null, pinned: inp.private.pinned, note }
      : { status: inp.private.status, reason: inp.private.reason, pinned: null, note: null },
    kinds,
  };
  return { file, warnings, notes };
}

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

/**
 * The file's text (2-space JSON, final newline), after its own reader has accepted it. Refuses (OfferRefused) a file
 * that would still hold the sign-in address, e-mail, query or cookie text or a credential after the scrub.
 */
export function motionOfferText(file: MotionOfferFile, catalogue: MotionCatalogue, address: string | null): string {
  const checked = parseMotionOffer(JSON.stringify(file), MOTION_OFFER_FILE, catalogue, file.run);
  const text = `${JSON.stringify(checked, null, 2)}\n`;
  const kind = secretIn(text.replace(/<redacted>/g, ''), address) ?? credentialIn(text);
  if (kind) throw new OfferRefused(`${MOTION_OFFER_FILE} for ${file.run} would hold ${kind}; nothing written`);
  return text;
}

/** Writes `<runDir>/motion-offer.json` atomically, mode 0600, from motionOfferText. */
export function writeMotionOffer(runDir: string, text: string): void {
  writePrivateAtomic(join(runDir, MOTION_OFFER_FILE), text);
}
