// Reading a snapshot's derived sibling artifacts (C11): features.json and walkthroughs.json (C7),
// and a target's uncommitted overlay (C6, ARIADNE_HOME/targets/<target>/overlay.json).
//
// Like everything under src/read: no path to node:sqlite, every id is checked by its validator in
// validate.ts, and every file is read through openIn() (readTextIn), which refuses a symlink or a
// path outside the runs root (NotFoundError here). loadFeaturesIn takes a root, so it is not
// re-exported from src/read/index.ts; createReadApi() calls it with the root it was given. The same
// holds for loadWalkthroughsIn, loadOverlayIn (which takes ARIADNE_HOME) and loadSuggestionsIn /
// readSetSuggestionsIn (the runs root and ARIADNE_HOME; flows-accept-cli).
import { ConfigError } from '../config.ts';
import type { CrawlSetManifest } from '../crawl/crawl-set-types.ts';
import { readOverlayIn, type Overlay } from '../crawl/overlay-format.ts';
import { WALKTHROUGHS_VERSION, type WalkthroughsFile } from '../crawl/walkthrough.ts';
import { FEATURES_VERSION, type FeaturesFile } from '../measure/features.ts';
import { parseSuggestionsFile, SuggestionsFileError, type Suggestion } from '../measure/suggest.ts';
import { PathEscapeError } from '../paths.ts';
import { readCrawlSetManifest } from './sets.ts';
import { isFileIn, isSetId, isSnapshotId, isTargetSlug, NotFoundError, readTextIn } from './validate.ts';

/** features.json has a featuresVersion this code does not read: `ariadne features <run-dir>` rewrites it. */
export class UnsupportedFeaturesError extends Error {}

/** walkthroughs.json has a walkthroughsVersion this code does not read (a newer Ariadne wrote it). */
export class UnsupportedWalkthroughsError extends Error {}

/** A short form of a caller's value for an error message. The value can be anything, so it is never converted. */
function shown(v: unknown): string {
  return typeof v === 'string' ? JSON.stringify(v.slice(0, 80)) : `(a ${v === null ? 'null' : typeof v})`;
}

/**
 * C11 loadFeatures for snapshot `id` under `runsRoot`: its features.json, or null when the snapshot
 * has none yet (features are derived after the crawl). Throws NotFoundError for a malformed id, an
 * unknown snapshot (no graph.json and no checkpoint.json), or a directory or file that is a symlink
 * or resolves outside the runs root; UnsupportedFeaturesError for another featuresVersion; the
 * parser's error for a corrupt file. Writes nothing. @internal src/read/index.ts only (takes a root).
 */
export function loadFeaturesIn(runsRoot: string, id: string): FeaturesFile | null {
  const text = readArtifactIn(runsRoot, id, 'features.json');
  if (text === null) return null;
  const file = JSON.parse(text) as FeaturesFile | null;
  if (file?.featuresVersion !== FEATURES_VERSION) {
    throw new UnsupportedFeaturesError(`Unsupported featuresVersion ${file?.featuresVersion} (expected ${FEATURES_VERSION}); re-derive with \`ariadne features\``);
  }
  return file;
}

/**
 * The text of sibling artifact `name` of snapshot `id`, or null when the snapshot has none. Throws
 * NotFoundError for a malformed id, an unknown snapshot (no graph.json and no checkpoint.json), or a
 * directory or file that is a symlink or resolves outside the runs root.
 */
function readArtifactIn(runsRoot: string, id: string, name: 'features.json' | 'walkthroughs.json'): string | null {
  const notFound = (): NotFoundError => new NotFoundError(`No snapshot ${shown(id)}`);
  if (!isSnapshotId(id)) throw notFound();
  try {
    const text = readTextIn(runsRoot, id, name);
    if (text === null && !isFileIn(runsRoot, id, 'graph.json') && !isFileIn(runsRoot, id, 'checkpoint.json')) throw notFound();
    return text;
  } catch (e) {
    if (e instanceof PathEscapeError) throw notFound();
    throw e;
  }
}

/**
 * C11 loadWalkthroughs for snapshot `id` under `runsRoot`: its walkthroughs.json, or null when it has
 * none (only flows-mode and --flows-first crawls write one). Throws NotFoundError as loadFeaturesIn
 * does, UnsupportedWalkthroughsError for another walkthroughsVersion or a file that is not a
 * WalkthroughsFile, and the parser's error for a corrupt file. Writes nothing. @internal
 * src/read/index.ts only (takes a root).
 */
export function loadWalkthroughsIn(runsRoot: string, id: string): WalkthroughsFile | null {
  const text = readArtifactIn(runsRoot, id, 'walkthroughs.json');
  if (text === null) return null;
  const file = JSON.parse(text) as WalkthroughsFile | null;
  if (file?.walkthroughsVersion !== WALKTHROUGHS_VERSION) {
    throw new UnsupportedWalkthroughsError(`Unsupported walkthroughsVersion ${String(file?.walkthroughsVersion)} (expected ${WALKTHROUGHS_VERSION})`);
  }
  if (!Array.isArray(file.walkthroughs) || typeof file.snapshotId !== 'string') {
    throw new UnsupportedWalkthroughsError(`walkthroughs.json of ${shown(id)} is not a WalkthroughsFile (snapshotId and walkthroughs[] are required)`);
  }
  return file;
}

/**
 * C11 loadOverlay for `target` under `home` (ARIADNE_HOME): its overlay.json, parsed and validated
 * (src/crawl/overlay-format.ts), or null when the target has none. The target is checked with isTargetSlug
 * before any path is built, and the file is opened through openIn() (resolveIn/confine), so a target
 * directory or overlay.json that is a symlink, or anything resolving outside `home`, is refused:
 * NotFoundError, reading nothing outside it (SEC MOD-4). Throws UnsupportedOverlayError for another
 * overlayVersion and OverlayError (a ConfigError) for a file that fails validation. Writes nothing.
 * @internal src/read/index.ts only (takes a root).
 */
export function loadOverlayIn(home: string, target: string): Overlay | null {
  if (!isTargetSlug(target)) throw new NotFoundError(`No target ${shown(target)}`);
  try {
    return readOverlayIn(home, target);
  } catch (e) {
    if (e instanceof PathEscapeError) throw new NotFoundError(`No overlay for target ${shown(target)}`);
    throw e;
  }
}

// ---------- suggestions (C11 loadSuggestions, flows-accept-cli) ----------

/** A suggestion's status in the target overlay: 'new' when the overlay has no entry for it. */
export type SuggestionStatus = 'new' | 'accepted' | 'rejected';

/** C11 loadSuggestions row: a member's Suggestion, deduped by id across the set, with its overlay status and the viewports that found it. */
export type SetSuggestion = Suggestion & { status: SuggestionStatus; viewports: string[] };

/** The file name the crawler writes in each run directory (SUGGESTIONS_FILE in src/crawler.ts, which src/read must not import). */
const SUGGESTIONS_JSON = 'suggestions.json';

/**
 * The suggestions of crawl set `setId` under `runsRoot`, with the set's manifest (for its target).
 * The set id is checked with isSetId and set.json read by readCrawlSetManifest (openIn, confined);
 * each member's suggestions.json is read through readTextIn (openIn: confined to the runs root, no
 * symlink anywhere below it) and parsed by parseSuggestionsFile with the member's snapshot id. A member
 * that is pending, has no suggestions.json, or whose run directory or file is a symlink, resolves
 * outside the runs root or fails validation is skipped, so one bad member never hides the others and
 * nothing outside the runs root is read. Suggestions are deduped by id: the first member (manifest
 * order) that has it gives the row, and `viewports` lists every member's viewport name that has it, in
 * manifest order. `status` comes from overlay.suggestionStatus of the set's target (ARIADNE_HOME,
 * loadOverlayIn): 'new' when absent. Ordered by score (descending), then the earliest firstSeenAt of
 * any member that has it (ascending: found earlier first), then id.
 * Throws NotFoundError for a malformed, unknown or symlinked set id, or an overlay that is refused
 * (loadOverlayIn); OverlayError for an overlay that fails validation. Writes nothing.
 * @internal src/read/index.ts and src/cli/flows.ts only (takes roots).
 */
export function readSetSuggestionsIn(runsRoot: string, home: string, setId: string): { manifest: CrawlSetManifest; suggestions: SetSuggestion[] } {
  const refused = (): NotFoundError => new NotFoundError(`No crawl set ${shown(setId)}`);
  if (!isSetId(setId)) throw refused();
  let manifest: CrawlSetManifest;
  try {
    manifest = readCrawlSetManifest(runsRoot, setId);
  } catch (e) {
    if (e instanceof ConfigError || e instanceof PathEscapeError) throw refused();
    throw e;
  }
  const byId = new Map<string, { s: Suggestion; viewports: string[]; firstSeen: string }>();
  for (const member of manifest.members) {
    const file = memberSuggestionsIn(runsRoot, member.snapshotId);
    if (file === null) continue;
    for (const s of file) {
      const known = byId.get(s.id);
      if (known === undefined) {
        byId.set(s.id, { s, viewports: [member.viewportName], firstSeen: s.firstSeenAt });
        continue;
      }
      if (!known.viewports.includes(member.viewportName)) known.viewports.push(member.viewportName);
      // firstSeenAt is a validated UTC ISO string (YYYY-MM-DDTHH:mm:ss.sssZ): it sorts as text.
      if (s.firstSeenAt < known.firstSeen) known.firstSeen = s.firstSeenAt;
    }
  }
  const overlay = loadOverlayIn(home, manifest.target);
  const statusOf = (id: string): SuggestionStatus => (Object.hasOwn(overlay?.suggestionStatus ?? {}, id) ? overlay!.suggestionStatus[id].status : 'new');
  const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  const suggestions = [...byId.values()]
    .sort((a, b) => b.s.score - a.s.score || cmp(a.firstSeen, b.firstSeen) || cmp(a.s.id, b.s.id))
    .map(({ s, viewports }) => ({ ...s, status: statusOf(s.id), viewports }));
  return { manifest, suggestions };
}

/** The suggestions of member run directory `snapshotId`, or null when it has none that can be read (see readSetSuggestionsIn). */
function memberSuggestionsIn(runsRoot: string, snapshotId: string | null): Suggestion[] | null {
  if (snapshotId === null || !isSnapshotId(snapshotId)) return null;
  let text: string | null;
  try {
    text = readTextIn(runsRoot, snapshotId, SUGGESTIONS_JSON);
  } catch (e) {
    if (e instanceof PathEscapeError) return null;
    throw e;
  }
  if (text === null) return null;
  try {
    return parseSuggestionsFile(text, snapshotId).suggestions;
  } catch (e) {
    if (e instanceof SuggestionsFileError) return null;
    throw e;
  }
}

/** C11 loadSuggestions for crawl set `setId`: readSetSuggestionsIn(...).suggestions. @internal src/read/index.ts only (takes roots). */
export function loadSuggestionsIn(runsRoot: string, home: string, setId: string): SetSuggestion[] {
  return readSetSuggestionsIn(runsRoot, home, setId).suggestions;
}
