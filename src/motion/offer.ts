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
import type { Graph } from '../model.ts';
import { writePrivateAtomic } from '../paths.ts';
import { credentialIn, secretIn } from '../quality/findings-format.ts';
import { scrub, scrubPath, type ToolsJudgeFile } from '../judge/tools-judge.ts';
import type { MotionCatalogue, MotionLiveliness, MotionOption } from './catalogue.ts';
import { HOUSE_DEFAULTS_NAME, shownText, type HouseDefaults } from './house-defaults.ts';
import { detectKinds, kindStatus } from './kinds.ts';
import { MOTION_ID_RE, optionsFitting } from './picks.ts';
import { MOTION_OFFER_FILE, MOTION_OFFER_KIND, MOTION_OFFER_SCHEMA, parseMotionOffer, type MotionOfferFile, type OfferKind, type OfferOption, type OfferPickLabel, type OfferPrivateEntry } from './offer-file.ts';

// The file half of Q8 (types, errors, reader) lives in offer-file.ts; it is re-exported here unchanged.
export * from './offer-file.ts';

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
