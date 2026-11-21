// Contract C7, feature half: the feature inventory of a snapshot (features.json). Format and rules:
// docs/measure.md ("Features"); file shape: docs/graph-schema.md ("Sibling artifacts").
//
// A feature is a navigable area: a top-level navigation entry (a control inside a `navigation`
// landmark), its route-prefix subtree, and any dialog or wizard reached from it. featureIdFor() is
// the one id function, shared with the live approximation a flows-mode crawl uses (R13), and
// routePrefixOf() the one prefix rule. deriveFeatures() is pure; writeFeatures() writes the file.
//
// This module is reachable from src/read (src/read/artifacts.ts imports its types and version), so
// it must never reach node:sqlite, src/store.ts or playwright, and must not resolve paths from its
// own location: the UI server bundles it.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { Control, Graph, State } from '../model.ts';
import { PathEscapeError, writePrivateAtomic } from '../paths.ts';
import { parseGraphJson } from '../read/graph-json.ts';
import { NotFoundError, readBytesIn, readTextIn } from '../read/validate.ts';
import { normalizeName, normalizeRoute } from '../signature.ts';
import { stateCoverage, type CoverageCounts, type FlowId } from './scores.ts';

// ---------- C7 ----------

export type FeatureId = string;            // `${routePrefix}|${normalizeName(navLabel) ?? ''}`
export interface Feature {
  id: FeatureId; name: string; routePrefix: string; navLabel: string | null;
  states: string[]; flows: FlowId[];
  coverage: CoverageCounts & { ratio: number };
}
export interface FeaturesFile { featuresVersion: 1; snapshotId: string; graphHash: string;
  derivedAt: string; features: Feature[]; unassigned: string[] }

/** The one features.json format version this code reads and writes. */
export const FEATURES_VERSION = 1;

/**
 * The one feature id function (C7): the route prefix, '|', and the normalized nav label ('' when
 * there is none). normalizeName folds counters, so 'Inbox (3)' and 'Inbox (4)' give one id. Nothing
 * unstable (state ids, sequence numbers, timestamps) is part of it.
 */
export function featureIdFor(routePrefix: string, navLabel: string | null): FeatureId {
  return `${routePrefix}|${navLabel === null ? '' : normalizeName(navLabel)}`;
}

/** The path part of a normalized route: query and hash dropped ('/' when nothing is left). */
function pathOf(route: string): string {
  return route.split(/[?#]/, 1)[0] || '/';
}

/** `base` as a directory ('/v2/') and as a route ('/v2'); the root is '/' in both forms. */
function baseForms(base: string): { dir: string; route: string } {
  const route = pathOf(base).replace(/\/+$/, '') || '/';
  return { dir: route === '/' ? '/' : `${route}/`, route };
}

/**
 * The base every route prefix is taken relative to (PLANNER DECISION 2026-11-22, feature-inventory
 * review): the start URL's normalized path with a trailing '/', except when its last segment looks
 * like a file (contains a '.'): then that segment's parent directory. Query and hash are ignored.
 * '/v2' -> '/v2/', '/v2/' -> '/v2/', '/app/index.html' -> '/app/', '/' -> '/'. A path the URL itself
 * ends with '/' (e.g. '/v2.1/') is a directory: its last segment is empty, so it never looks like a file.
 */
export function routeBaseOf(startUrl: string): string {
  const path = pathOf(normalizeRoute(startUrl, { ignoreQueryParams: [] }));
  const raw = new URL(startUrl).pathname;
  const last = raw.endsWith('/') ? '' : (raw.split('/').pop() ?? '');
  if (last.includes('.')) {
    const parent = path.slice(0, path.lastIndexOf('/'));
    return baseForms(parent || '/').dir;
  }
  return baseForms(path).dir;
}

/**
 * The route prefix of a normalized route (C7): the base plus the first path segment of the route
 * below it, with query and hash dropped. A route equal to the base gives the base (as a route:
 * '/v2', or '/'). A route outside the base gives '/' plus its first segment. `base` may be given
 * with or without its trailing '/'. With the root base this is the plain '/' + first-segment rule.
 */
export function routePrefixOf(route: string, base: string): string {
  const path = pathOf(route);
  const b = baseForms(base);
  if (path === b.route) return b.route;
  const below = path.startsWith(b.dir) ? path.slice(b.dir.length) : null;
  if (below !== null) return b.dir + below.split('/')[0];
  const first = path.split('/')[1] ?? '';
  return `/${first}`;
}

// ---------- derivation ----------

/**
 * What deriveFeatures needs from a walkthrough (C7 Walkthrough, owned by crawl-mode-flows in
 * src/crawl/walkthrough.ts): which flow it walked and which feature it was reached in.
 */
export interface WalkthroughRef { flowId: FlowId; featureId: FeatureId | null }

/** What deriveFeatures returns: every FeaturesFile field that depends on the graph alone. */
export type DerivedFeatures = Pick<FeaturesFile, 'features' | 'unassigned'>;

interface NavEntry { routePrefix: string; navLabel: string | null }

/**
 * The navigation entry a control is, or null. Only non-hidden, non-risky controls inside a
 * navigation landmark count. A link counts when it is same-origin (prefix from its href). A control
 * without an href counts when an activated edge from `state` leads to a state on another route
 * (prefix from that state's route); one that stays on the route is a toggle (a menu button), not an
 * entry.
 */
interface EntryContext {
  origin: string;
  base: string;
  byId: Map<string, State>;
  /** The target of the first activated edge per `${from}\0${controlKey}`. */
  activatedTo: Map<string, string>;
}

function navEntryOf(c: Control, state: State, ctx: EntryContext): NavEntry | null {
  if (c.navLandmark === null || c.visibility === 'hidden' || c.risk !== null) return null;
  const navLabel = c.name.trim() || null;
  if (c.href !== null) {
    let url: URL;
    try {
      url = new URL(c.href);
    } catch {
      return null;
    }
    if (url.origin !== ctx.origin) return null;
    return { routePrefix: routePrefixOf(normalizeRoute(url.href, { ignoreQueryParams: [] }), ctx.base), navLabel };
  }
  const to = ctx.activatedTo.get(`${state.id}\0${c.key}`);
  const target = to === undefined ? undefined : ctx.byId.get(to);
  if (!target || target.route === state.route) return null;
  return { routePrefix: routePrefixOf(target.route, ctx.base), navLabel };
}

/**
 * The feature inventory of `graph`. Pure and deterministic: the same graph (and walkthroughs) gives
 * the same result. Nav entries come from states with depth <= 1, one feature per route prefix; the
 * first entry by (state order, navLandmark index, control order) names it. Each state goes to (1)
 * the feature whose routePrefix equals routePrefixOf(state.route, base) (the same rule the live
 * approximation uses, R13), else (2) the feature of its nearest ancestor (State.parent) assigned by
 * (1), else (3) unassigned (PLANNER DECISION 2026-11-22, feature-inventory review). Coverage uses the one rule
 * (stateCoverage). `walkthroughs` fills Feature.flows; null leaves every flows list empty.
 */
export function deriveFeatures(graph: Graph, walkthroughs: readonly WalkthroughRef[] | null): DerivedFeatures {
  const startUrl = graph.snapshot.startUrl;
  const base = routeBaseOf(startUrl);
  const byId = new Map(graph.states.map((s) => [s.id, s]));
  const activatedTo = new Map<string, string>();
  for (const e of graph.edges) {
    const key = `${e.from}\0${e.action.controlKey}`;
    if (e.activated && e.to !== null && e.action.controlKey !== null && !activatedTo.has(key)) activatedTo.set(key, e.to);
  }
  const ctx: EntryContext = { origin: new URL(startUrl).origin, base, byId, activatedTo };

  // Nav entries, in (state order, navLandmark index, control order); the first per prefix wins.
  const entries = new Map<string, NavEntry>();
  for (const s of graph.states) {
    if (s.depth > 1) continue;
    const ordered = s.controls
      .map((c, i) => ({ c, i }))
      .filter(({ c }) => c.navLandmark !== null)
      .sort((a, b) => (a.c.navLandmark as number) - (b.c.navLandmark as number) || a.i - b.i);
    for (const { c } of ordered) {
      const e = navEntryOf(c, s, ctx);
      if (e && !entries.has(e.routePrefix)) entries.set(e.routePrefix, e);
    }
  }
  const prefixes = [...entries.keys()];

  // (1) The feature whose prefix equals the state's own route prefix.
  const direct = new Map<string, string>();
  for (const s of graph.states) {
    const prefix = routePrefixOf(s.route, base);
    if (entries.has(prefix)) direct.set(s.id, prefix);
  }
  // (2) Nearest ancestor assigned by (1); (3) unassigned.
  const statesOf = new Map<string, string[]>(prefixes.map((p) => [p, []]));
  const unassigned: string[] = [];
  for (const s of graph.states) {
    let prefix = direct.get(s.id);
    const seen = new Set([s.id]);
    for (let p = s.parent; prefix === undefined && p !== null && !seen.has(p); p = byId.get(p)?.parent ?? null) {
      seen.add(p);
      prefix = direct.get(p);
    }
    if (prefix === undefined) unassigned.push(s.id);
    else statesOf.get(prefix)!.push(s.id);
  }

  const features = prefixes.map((routePrefix): Feature => {
    const { navLabel } = entries.get(routePrefix)!;
    const id = featureIdFor(routePrefix, navLabel);
    const states = statesOf.get(routePrefix)!;
    const counts: CoverageCounts = { complete: 0, partial: 0, unexplored: 0 };
    for (const sid of states) counts[stateCoverage(byId.get(sid)!)]++;
    const flows = [...new Set((walkthroughs ?? []).filter((w) => w.featureId === id).map((w) => w.flowId))];
    return {
      id, name: navLabel ?? routePrefix, routePrefix, navLabel, states, flows,
      coverage: { ...counts, ratio: states.length === 0 ? 0 : counts.complete / states.length },
    };
  });
  return { features, unassigned };
}

/** The whole features.json for `graph`, parsed from `graphBytes` (graphHash is their sha256). */
export function featuresFileFor(graph: Graph, graphBytes: Uint8Array, walkthroughs: readonly WalkthroughRef[] | null, now: Date = new Date()): FeaturesFile {
  return {
    featuresVersion: FEATURES_VERSION,
    snapshotId: graph.snapshot.id,
    graphHash: createHash('sha256').update(graphBytes).digest('hex'),
    derivedAt: now.toISOString(),
    ...deriveFeatures(graph, walkthroughs),
  };
}

function inRunDir<T>(runDir: string, file: string, read: (dir: string, f: string) => T): T {
  try {
    return read(runDir, file);
  } catch (e) {
    if (e instanceof PathEscapeError) throw new NotFoundError(`No ${file} in ${runDir}`);
    throw e;
  }
}

/**
 * The walkthrough refs of `runDir`/walkthroughs.json (C7 WalkthroughsFile), or null when there is
 * none. Throws for another walkthroughsVersion or a corrupt file.
 */
function readWalkthroughRefs(runDir: string): WalkthroughRef[] | null {
  const text = inRunDir(runDir, 'walkthroughs.json', readTextIn);
  if (text === null) return null;
  const file = JSON.parse(text) as { walkthroughsVersion?: unknown; walkthroughs?: unknown } | null;
  if (file?.walkthroughsVersion !== 1 || !Array.isArray(file.walkthroughs)) {
    throw new Error(`Unsupported walkthroughs.json in ${runDir} (expected walkthroughsVersion 1)`);
  }
  return (file.walkthroughs as WalkthroughRef[]).map((w) => ({ flowId: w.flowId, featureId: w.featureId ?? null }));
}

export interface WriteFeaturesOptions {
  /** Walkthroughs to fill Feature.flows; default: `runDir`/walkthroughs.json when present, else none. */
  walkthroughs?: readonly WalkthroughRef[] | null;
  /** derivedAt; defaults to the current time. */
  now?: Date;
}

/**
 * Derives the features of the snapshot in `runDir` (its graph.json) and writes `runDir`/features.json
 * atomically (0600), replacing any earlier one. Takes no lock. Throws NotFoundError when `runDir` has
 * no graph.json (or it is a symlink), and the reader's error for another schemaVersion. A running
 * crawl's checkpoint is not derived.
 */
export function writeFeatures(runDir: string, opts: WriteFeaturesOptions = {}): FeaturesFile {
  const bytes = inRunDir(runDir, 'graph.json', readBytesIn);
  if (bytes === null) throw new NotFoundError(`No graph.json in ${runDir}`);
  const graph = parseGraphJson(bytes.toString('utf8'));
  const walkthroughs = opts.walkthroughs !== undefined ? opts.walkthroughs : readWalkthroughRefs(runDir);
  const file = featuresFileFor(graph, bytes, walkthroughs, opts.now);
  writePrivateAtomic(join(runDir, 'features.json'), JSON.stringify(file, null, 2));
  return file;
}
