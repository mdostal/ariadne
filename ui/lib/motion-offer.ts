import "server-only";
// The motion offer page's loader (story motion-offer-page, D24, beta): snapshot id -> run folder (as ui/lib/read.ts
// resolves snapshots: the read library must know the snapshot), the pinned catalogue, the run's motion-offer.json (Q8)
// and motion-picks.json (Q7), motion.json's stats when the offer says it was measured, and per option the catalogue
// extras the page shows (reducedMotion, hoverTwin). It returns one typed view model; the page renders it.
//
// The src/motion readers are imported in-process (the build and ui/scripts/check-trace.mjs accept them; ARCH "decide by
// building"). Paths are explicit and computed at call time: the pin is configs/motion-catalogue.json imported as data
// at build time (never MOTION_CATALOGUE_PIN_FILE, which is derived from import.meta.url and wrong inside the bundle),
// the catalogue is <ARIADNE_HOME>/deps/motion-catalogue/<commit>/... through homePath, and the run folder is confined
// under the runs root. Nothing here writes, spawns or fetches.
//
// States: not-found (the page calls notFound()), no-offer, refused (a plain message, never a path or a home folder),
// and ok. "Catalogue not fetched" is an ok state with `catalogue: "not-fetched"`: the offer is still checked by its
// own reader, against a catalogue made of the offer's own kind and option ids, so every string is still bounded and
// free of control characters; only the demos, the reducedMotion text and saving are off.
import { lstatSync } from "node:fs";
import { join } from "node:path";
import pinJson from "../../configs/motion-catalogue.json";
import { confine, runsRoot } from "../../src/paths.ts";
import { pinnedCataloguePath, readMotionCatalogue, type MotionCatalogue, type MotionCataloguePin } from "../../src/motion/catalogue.ts";
import { MOTION_FILE, parseMotionFile } from "../../src/motion/contract.ts";
import { MOTION_OFFER_FILE, MOTION_OFFER_MAX_BYTES, parseMotionOffer, type MotionOfferFile, type OfferKind } from "../../src/motion/offer-file.ts";
import { MOTION_PICKS_FILE, MOTION_PICKS_MAX_BYTES, parseMotionPicks, type MotionPick, type MotionRating } from "../../src/motion/picks.ts";
import { readContractFile } from "../../src/motion/read-file.ts";
import { demoEmbedPath, demoHostOrigin, privateDemoAvailable, privateDemoPath, privateDemoSandbox, publicDemoSandbox } from "../../src/motion/demo-origin.ts";
import { isSnapshotId, isStateId, loadGraph, NotFoundError } from "@/lib/read";

// ---------- the view model (also imported, as types only, by the client components) ----------

export interface OfferDemo {
  /** The embed URL on the demo host (motion allowed). */
  src: string;
  /** The same URL with motion=reduce. */
  reduceSrc: string;
  /** The frame's sandbox: exactly allow-scripts for a public demo; allow-scripts allow-same-origin for a private one. */
  sandbox: string;
}

export interface OfferPageOption {
  id: string;
  name: string;
  sees: string;
  liveliness: string;
  trigger: string[];
  spec: { durationMs: number; easing: string; travelPx: number; scale: [number, number] | null; properties: string[] };
  budget: { fits: boolean; trips: string[] };
  preselected: boolean;
  panelMean: number | null;
  picked: { site: string; date: string; pickedBy: string }[];
  /** From the pinned catalogue by id (Q8 does not carry it); null when the catalogue is not fetched. */
  reducedMotion: string | null;
  hoverTwin: string | null;
  hasHover: boolean;
  demo: OfferDemo | null;
}

export interface OfferPagePrivate {
  id: string;
  name: string | null;
  spotted: number;
  demo: OfferDemo | null;
}

export interface OfferPageShot {
  state: string;
  src: string;
  href: string;
  role: string;
  name: string;
  path: string;
  samples: number;
}

export interface OfferPageKind {
  kind: string;
  name: string;
  status: OfferKind["status"];
  offered: boolean;
  from: { field: string; states: number; note?: string }[];
  available: number;
  options: OfferPageOption[];
  private: OfferPagePrivate[];
  shot: OfferPageShot | null;
}

export type DemoState = "on" | "host-off" | "not-fetched";

export interface OfferPageData {
  state: "ok";
  id: string;
  target: string;
  catalogue: { tag: string; commit: string; version: string; fetched: boolean };
  demos: DemoState;
  measured: { statesMeasured: number; statesTotal: number; probes: number } | "not-measured" | "unreadable";
  houseDefaults: { present: boolean; kinds: number };
  /**
   * The private merge as the "Private entries" tile shows it: its status, whether the checkout is pinned, and counts.
   * Q8's private.reason and private.note (the CLI's own words: a path, a full commit hash, a how-to) stay on the server;
   * `ariadne motion offer` prints them.
   */
  private: { status: MotionOfferFile["private"]["status"]; pinned: boolean | null; entries: number; spotted: number };
  fold: { width: number; height: number };
  kinds: OfferPageKind[];
  saved: { picks: MotionPick[]; ratings: MotionRating[] } | null;
  /** motion-picks.json is there but its reader refused it: the page works, Save is off (never overwritten). */
  picksUnreadable: boolean;
}

export type OfferPageView =
  | { state: "not-found" }
  | { state: "no-offer"; id: string; target: string }
  | { state: "refused"; id: string; target: string }
  | OfferPageData;

// ---------- reading ----------

const SHA_RE = /^[0-9a-f]{40}$/;
const REPO_PATH_RE = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;
/** motion.json may be large (probes and findings); the page reads its stats only. */
const MOTION_FILE_MAX_BYTES = 32 * 1024 * 1024;

/** configs/motion-catalogue.json, bundled as data, with the checks readMotionCataloguePin makes; null when it breaks them. */
function pin(): MotionCataloguePin | null {
  const p = pinJson as Record<string, unknown>;
  const keys = ["repo", "tag", "commit", "catalogue", "budget"] as const;
  if (!keys.every((k) => typeof p[k] === "string")) return null;
  const out = p as unknown as MotionCataloguePin;
  if (!SHA_RE.test(out.commit)) return null;
  for (const k of ["catalogue", "budget"] as const) {
    const v = out[k];
    if (!REPO_PATH_RE.test(v) || v.includes("..") || `/${v.toLowerCase()}/`.includes("/.git/")) return null;
  }
  return out.catalogue.includes("/") ? out : null;
}

/**
 * A catalogue made of the offer's own kind and option ids, used only when the pinned catalogue is not fetched, so the
 * offer's reader still checks every field (shape, bounds, characters). It holds no budget, reducedMotion or history.
 */
function catalogueFromOffer(text: string): MotionCatalogue | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const kinds = (raw as { kinds?: unknown })?.kinds;
  if (!Array.isArray(kinds)) return null;
  const kindIds: string[] = [];
  const options: { id: string; kind: string; alsoFits: string[] }[] = [];
  for (const k of kinds) {
    const id = (k as { kind?: unknown })?.kind;
    if (typeof id !== "string") return null;
    kindIds.push(id);
    const opts = (k as { options?: unknown }).options;
    if (Array.isArray(opts)) for (const o of opts) if (typeof (o as { id?: unknown })?.id === "string") options.push({ id: (o as { id: string }).id, kind: id, alsoFits: [] });
  }
  return { kinds: kindIds.map((id) => ({ id, name: id, core: false })), options } as unknown as MotionCatalogue;
}

/** The snapshot's run folder, or null when the read library does not know the snapshot (the page's 404). */
function runFolder(id: string): { dir: string; target: string; fold: { width: number; height: number } } | null {
  if (!isSnapshotId(id)) return null;
  let fold = { width: 0, height: 0 };
  let target = "";
  try {
    const snap = loadGraph(id).snapshot;
    const vp = snap?.viewport;
    if (vp && Number.isFinite(vp.width) && Number.isFinite(vp.height)) fold = { width: vp.width, height: vp.height };
    if (typeof snap?.target === "string") target = snap.target;
  } catch (e) {
    if (e instanceof NotFoundError) return null;
    // A graph that is there but unreadable: the snapshot exists; the offer decides what shows.
  }
  try {
    const root = runsRoot();
    return { dir: confine(root, join(root, id)), target, fold };
  } catch {
    return null;
  }
}

function measuredOf(dir: string, id: string): OfferPageData["measured"] {
  try {
    const text = readContractFile(join(dir, MOTION_FILE), MOTION_FILE_MAX_BYTES);
    if (text === null) return "not-measured";
    const s = parseMotionFile(text, MOTION_FILE, id).stats;
    return { statesMeasured: s.states_measured, statesTotal: s.states_total, probes: s.probes };
  } catch {
    return "unreadable";
  }
}

function demoFor(origin: string | null, commit: string, optionId: string): OfferDemo | null {
  if (origin === null) return null;
  return { src: origin + demoEmbedPath(commit, optionId, { reduce: false }), reduceSrc: origin + demoEmbedPath(commit, optionId, { reduce: true }), sandbox: publicDemoSandbox };
}

function privateDemoFor(origin: string | null, entryId: string): OfferDemo | null {
  if (origin === null) return null;
  // One page serves every entry; the #<id> anchor picks the demo (CONTRACT, demo host).
  const path = privateDemoPath(entryId);
  const hash = `#${encodeURIComponent(entryId)}`;
  return { src: `${origin}${path}${hash}`, reduceSrc: `${origin}${path}?motion=reduce${hash}`, sandbox: privateDemoSandbox };
}

/** Everything the offer page shows for snapshot `id`. Never throws for a file problem: it returns a state. */
export function loadMotionOfferPage(id: string): OfferPageView {
  const run = runFolder(id);
  if (run === null) return { state: "not-found" };
  const thePin = pin();
  if (thePin === null) return { state: "refused", id, target: run.target };

  let offerText: string | null;
  try {
    offerText = readContractFile(join(run.dir, MOTION_OFFER_FILE), MOTION_OFFER_MAX_BYTES);
  } catch {
    return { state: "refused", id, target: run.target };
  }
  if (offerText === null) return { state: "no-offer", id, target: run.target };

  let catalogue: MotionCatalogue | null;
  try {
    catalogue = readMotionCatalogue(pinnedCataloguePath(thePin));
  } catch {
    return { state: "refused", id, target: run.target };
  }
  const fetched = catalogue !== null;
  const checkWith = catalogue ?? catalogueFromOffer(offerText);
  if (checkWith === null) return { state: "refused", id, target: run.target };

  let offer: MotionOfferFile;
  try {
    offer = parseMotionOffer(offerText, MOTION_OFFER_FILE, checkWith, id);
  } catch {
    return { state: "refused", id, target: run.target };
  }
  // An offer built from another catalogue than the pin is not shown (its ids and labels may differ).
  if (offer.catalogue.commit !== thePin.commit) return { state: "refused", id, target: offer.target };

  let saved: OfferPageData["saved"] = null;
  let picksUnreadable = false;
  try {
    const text = readContractFile(join(run.dir, MOTION_PICKS_FILE), MOTION_PICKS_MAX_BYTES);
    if (text !== null) {
      const p = parseMotionPicks(text, MOTION_PICKS_FILE, checkWith, id);
      if (p.catalogue.commit !== thePin.commit) picksUnreadable = true;
      else saved = { picks: p.picks, ratings: p.ratings };
    }
  } catch {
    picksUnreadable = true;
  }

  const origin = fetched ? demoHostOrigin() : null;
  const demos: DemoState = !fetched ? "not-fetched" : origin === null ? "host-off" : "on";
  const byId = new Map((catalogue?.options ?? []).map((o) => [o.id, o]));
  // A private demo is framed only when the judge's checkout was read (merged) and its demo page is on this machine.
  const privateFrames = origin !== null && offer.private.status === "merged" && offer.kinds.some((k) => k.private.length > 0) && privateDemoAvailable();
  const commit = offer.catalogue.commit;
  const snap = encodeURIComponent(id);

  const kinds: OfferPageKind[] = offer.kinds.map((k) => {
    const first = k.samples[0];
    const shot: OfferPageShot | null = first && isStateId(first.state)
      ? {
        state: first.state,
        src: `/api/screenshot/${snap}/${encodeURIComponent(first.state)}`,
        href: `/snapshots/${snap}/states/${encodeURIComponent(first.state)}`,
        role: first.role, name: first.name, path: first.path, samples: k.samples.length,
      }
      : null;
    return {
      kind: k.kind, name: k.name, status: k.status, offered: k.offered, from: k.from, available: k.available, shot,
      options: k.options.map((o) => {
        const c = byId.get(o.id);
        return {
          id: o.id, name: o.name, sees: o.sees, liveliness: o.liveliness, trigger: [...o.trigger], spec: o.spec, budget: o.budget,
          preselected: o.preselected, panelMean: o.rank.panelMean, picked: o.picked,
          reducedMotion: c?.reducedMotion ?? null, hoverTwin: c?.hoverTwin ?? null, hasHover: o.trigger.includes("hover"),
          demo: demoFor(origin, commit, o.id),
        };
      }),
      private: k.private.map((e) => ({ id: e.id, name: e.name, spotted: e.spotted, demo: privateFrames ? privateDemoFor(origin, e.id) : null })),
    };
  });

  const entries = kinds.reduce((n, k) => n + k.private.length, 0);
  const spotted = kinds.reduce((n, k) => n + k.private.reduce((m, e) => m + (e.spotted > 0 ? 1 : 0), 0), 0);
  return {
    state: "ok", id, target: offer.target,
    catalogue: { ...offer.catalogue, fetched },
    demos,
    measured: offer.measured ? measuredOf(run.dir, id) : "not-measured",
    houseDefaults: { present: offer.houseDefaults.present, kinds: offer.kinds.filter((k) => k.options.some((o) => o.preselected)).length },
    private: { status: offer.private.status, pinned: offer.private.pinned, entries, spotted },
    fold: run.fold,
    kinds,
    saved,
    picksUnreadable,
  };
}

/** Whether snapshot `id`'s run folder holds a motion-offer.json (the snapshot page's small link); never throws. */
export function hasMotionOffer(id: string): boolean {
  if (!isSnapshotId(id)) return false;
  try {
    const root = runsRoot();
    return lstatSync(confine(root, join(root, id, MOTION_OFFER_FILE)), { throwIfNoEntry: false }) !== undefined;
  } catch {
    return false;
  }
}
