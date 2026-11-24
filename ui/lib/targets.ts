import "server-only";
// The Priorities editor's server side (ui-priorities-editor): which targets the UI knows and how their
// overlay reads. Reads only through @/lib/read (listCrawlSets, loadOverlay, C11). A target is known when
// a readable crawl set names it or it has an overlay; anything else is the 404 page (and a 404 from
// /api/priorities), so the UI never starts an overlay for a name it has never seen.
import { isTargetSlug, listCrawlSets, loadOverlay, UnsupportedOverlayError, type Overlay } from "./read";

export type OverlayRead = { kind: "ok"; overlay: Overlay | null } | { kind: "unsupported" } | { kind: "unreadable" };

/** The overlay of a slug `target`, or the designed reason it cannot be shown. Never throws. */
export function readTargetOverlay(target: string): OverlayRead {
  try {
    return { kind: "ok", overlay: loadOverlay(target) };
  } catch (e) {
    // NotFoundError (an overlay that is a symlink or resolves outside ARIADNE_HOME), OverlayError (it
    // fails validation), OverlayBusyError, I/O errors: all "could not read"; another version is its own state.
    return { kind: e instanceof UnsupportedOverlayError ? "unsupported" : "unreadable" };
  }
}

/** Whether a readable crawl set under the runs root has target `target`. False when the runs root cannot be read. */
export function hasCrawlSet(target: string): boolean {
  try {
    return listCrawlSets().some((s) => s.readable && s.target === target);
  } catch {
    return false;
  }
}

/** A slug target that a readable crawl set names or that has an overlay file (even an unreadable one). */
export function isKnownTarget(target: string, read: OverlayRead = readTargetOverlay(target)): boolean {
  if (!isTargetSlug(target)) return false;
  return read.kind !== "ok" || read.overlay !== null || hasCrawlSet(target);
}
