// Pixel change per screen for `ariadne diff` (PANT-3584, D19 amendment): compares the two runs' own
// screenshots (screens/<stateId>.webp|png, D8) of states present in both snapshots. No baseline store
// of our own and no browser: odiff reads the two stored files and writes a diff image into the new run
// directory. The result is reported in diff.md as "Looks different"; it is not in the score, the
// headline or --fail-on-notable (the same boundary as motion beta, D22). Definitions: docs/diff.md.
//
// Masking happens at capture, not here: screenshots.maskSelectors, signature.ignoreSelectors and the
// always-on masks are painted over in both runs' images before they are stored (D8), so a clock or an
// avatar listed there is the same flat colour on both sides. A files-only diff cannot resolve a CSS
// selector, so it never masks anything itself.
import { chmodSync, existsSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { compare, type ODiffResult } from 'odiff-bin';
import type { DiffPixelsConfig } from './config.ts';
import { screenshotKind } from './crawl/screenshot.ts';
import type { Graph, State } from './model.ts';
import { confine, ensurePrivateDir } from './paths.ts';
import { isScreenshotPath, isStateId } from './read/validate.ts';

/** Where the diff images go, relative to the new run directory. */
export const PIXEL_DIFF_DIR = 'pixel-diff';

export type PixelStatus =
  /** Both images compared; under `minPercent` of the pixels changed. */
  | 'same'
  /** Both images compared; at least `minPercent` of the pixels changed. */
  | 'different'
  /** Same width and kind of shot, a different height: the page got longer or shorter. Not compared pixel by pixel. */
  | 'resized'
  /** The two images cannot be compared: another viewport, width or kind of shot. Never counted as a change. */
  | 'not-comparable'
  /** A side has no readable image for the state. */
  | 'no-image';

export interface PixelScreen {
  id: string;
  route: string;
  title: string;
  status: PixelStatus;
  /** Share of changed pixels in the whole image, 0-100 (odiff's diff count over the image area, rounded to 3 decimals); null unless compared. */
  percent: number | null;
  changedPixels: number | null;
  /** The diff image relative to the new run directory (pixel-diff/<stateId>.png), when one was written. */
  diffImage: string | null;
  /** Why the screen was not compared, or what changed in its size. */
  note: string | null;
  old: { width: number; height: number } | null;
  new: { width: number; height: number } | null;
}

export interface PixelReport {
  /** 'changed': the screens the diff lists as more complex or simpler; 'all': every screen in both snapshots. */
  scope: DiffPixelsConfig['scope'];
  /** Set when no screen can be compared at all (another target, role or viewport). */
  notComparable: string | null;
  /** Every screen looked at, 'different' first (largest change first), then resized, then the rest. */
  screens: PixelScreen[];
}

export interface PixelSide {
  graph: Graph;
  runDir: string;
}

const ORDER: Record<PixelStatus, number> = { different: 0, resized: 1, 'not-comparable': 2, 'no-image': 3, same: 4 };

/** Why the two snapshots' images cannot be compared at all, or null. */
export function snapshotsNotComparable(a: Graph, b: Graph): string | null {
  const sa = a.snapshot;
  const sb = b.snapshot;
  if (sa.target !== sb.target) return `target ${sa.target} vs ${sb.target}`;
  if (sa.role !== sb.role) return `role ${sa.role} vs ${sb.role}`;
  const va = sa.viewport;
  const vb = sb.viewport;
  if (va.name !== vb.name || va.width !== vb.width || va.height !== vb.height) {
    return `viewport ${va.name} ${va.width}x${va.height} vs ${vb.name} ${vb.width}x${vb.height}`;
  }
  return null;
}

/** The absolute path of a state's stored image, or the reason there is none. */
function imageOf(s: State, side: PixelSide): { file: string } | { why: string } {
  const shot = s.screenshot;
  if (!shot) return { why: s.screenshotNote ? `no image: ${s.screenshotNote}` : 'no image' };
  if (!isScreenshotPath(shot.path)) return { why: `image path ${JSON.stringify(shot.path)} is not one file in screens/` };
  let file: string;
  try {
    file = confine(side.runDir, shot.path);
  } catch {
    return { why: `image ${shot.path} resolves outside the run directory` };
  }
  try {
    if (!statSync(file).isFile()) return { why: `image ${shot.path} is not a file` };
  } catch {
    return { why: `image ${shot.path} is missing` };
  }
  return { file };
}

/** The state ids to compare under `scope`: the given changed ids, or every state in both snapshots. */
export function pixelTargets(a: Graph, b: Graph, scope: DiffPixelsConfig['scope'], changedIds: string[]): string[] {
  const inA = new Set(a.states.map((s) => s.id));
  const both = b.states.filter((s) => inA.has(s.id)).map((s) => s.id);
  if (scope === 'all') return both;
  const wanted = new Set(changedIds);
  return both.filter((id) => wanted.has(id));
}

/**
 * Compares the stored images of `ids` (states present in both snapshots) and writes a diff image per
 * changed screen to `<b.runDir>/pixel-diff/<stateId>.png` (directory 0700, file 0600). An image left
 * there by an earlier diff of the screen is removed first, so a file present always belongs to this run.
 */
export async function comparePixels(a: PixelSide, b: PixelSide, ids: string[], cfg: DiffPixelsConfig): Promise<PixelReport> {
  const notComparable = snapshotsNotComparable(a.graph, b.graph);
  const ia = new Map(a.graph.states.map((s) => [s.id, s]));
  const ib = new Map(b.graph.states.map((s) => [s.id, s]));
  const screens: PixelScreen[] = [];
  for (const id of ids) {
    const so = ia.get(id);
    const sn = ib.get(id);
    if (!so || !sn) continue;
    const size = (s: State): { width: number; height: number } | null => (s.screenshot ? { width: s.screenshot.width, height: s.screenshot.height } : null);
    const base: PixelScreen = {
      id, route: sn.route, title: sn.title, status: 'not-comparable', percent: null, changedPixels: null, diffImage: null, note: null, old: size(so), new: size(sn),
    };
    if (notComparable) {
      screens.push({ ...base, note: notComparable });
      continue;
    }
    const fo = imageOf(so, a);
    const fn = imageOf(sn, b);
    if ('why' in fo || 'why' in fn) {
      screens.push({ ...base, status: 'no-image', note: ['why' in fo ? `old: ${fo.why}` : null, 'why' in fn ? `new: ${fn.why}` : null].filter(Boolean).join('; ') });
      continue;
    }
    const ko = screenshotKind(so);
    const kn = screenshotKind(sn);
    if (ko !== kn) {
      screens.push({ ...base, note: `${ko} shot vs ${kn} shot` });
      continue;
    }
    if (base.old!.width !== base.new!.width) {
      screens.push({ ...base, note: `image width ${base.old!.width} vs ${base.new!.width} px` });
      continue;
    }
    if (base.old!.height !== base.new!.height) {
      screens.push({ ...base, status: 'resized', note: `height ${base.old!.height} → ${base.new!.height} px` });
      continue;
    }
    screens.push(await compareOne(base, fo.file, fn.file, b.runDir, cfg));
  }
  screens.sort((x, y) => ORDER[x.status] - ORDER[y.status] || (y.percent ?? 0) - (x.percent ?? 0) || x.route.localeCompare(y.route) || x.id.localeCompare(y.id));
  return { scope: cfg.scope, notComparable, screens };
}

async function compareOne(base: PixelScreen, oldFile: string, newFile: string, runDir: string, cfg: DiffPixelsConfig): Promise<PixelScreen> {
  // State ids are hex signatures; anything else never names a file we write.
  if (!isStateId(base.id)) return { ...base, status: 'not-comparable', note: 'state id is not a signature' };
  // Created 0700 before odiff writes into it, so the image is never readable by others before the chmod below.
  ensurePrivateDir(confine(runDir, join(runDir, PIXEL_DIFF_DIR)));
  const rel = `${PIXEL_DIFF_DIR}/${base.id}.png`;
  const out = confine(runDir, join(runDir, rel));
  rmSync(out, { force: true });
  let r: ODiffResult;
  try {
    r = await compare(oldFile, newFile, out, { threshold: cfg.threshold, antialiasing: true, failOnLayoutDiff: true, noFailOnFsErrors: true });
  } catch (e) {
    rmSync(out, { force: true });
    return { ...base, status: 'no-image', note: `odiff could not read the images: ${String((e as Error)?.message ?? e).split('\n')[0]}` };
  }
  if (r.match) {
    rmSync(out, { force: true });
    return { ...base, status: 'same', percent: 0, changedPixels: 0 };
  }
  if (r.reason === 'layout-diff') {
    rmSync(out, { force: true });
    return { ...base, status: 'resized', note: 'the decoded images differ in size' };
  }
  if (r.reason === 'file-not-exists') {
    rmSync(out, { force: true });
    return { ...base, status: 'no-image', note: `missing: ${r.file}` };
  }
  // odiff rounds diffPercentage to 2 decimals; the count and the image size give the exact share.
  const area = base.new!.width * base.new!.height;
  const exact = area > 0 ? (r.diffCount / area) * 100 : r.diffPercentage;
  const percent = Math.round(exact * 1000) / 1000;
  const different = exact >= cfg.minPercent;
  let diffImage: string | null = null;
  if (different && existsSync(out)) {
    chmodSync(out, 0o600);
    diffImage = rel;
  } else rmSync(out, { force: true });
  return { ...base, status: different ? 'different' : 'same', percent, changedPixels: r.diffCount, diffImage };
}
