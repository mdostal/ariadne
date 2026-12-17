// Checks 2 (target size and gap) and 3 (text size) on the viewer and guide views (story viewer-guide-checks,
// planner decisions 25 and 28). They are the checks of the same number that geometry.spec.ts runs on the
// route views, not a narrower copy:
//   - the in-page measurement is the shared probe, ui/e2e/mobile/geometry-probe.ts (the 8px gap between
//     standalone controls, the inline-link exception at its own minimum, form-control text, and the 16px
//     rule for text-entry inputs, selects and textareas at touch sizes);
//   - every number, and which numbers a check reads, comes from C9 (scenarios/ui-quality/thresholds.yaml,
//     through scripts/ui-quality/thresholds.ts) by the probe module's sizeCheckThresholds/sizeCheckArgs, as
//     geometry.spec.ts does; a threshold that is null skips the check, and a skip never counts as holding;
//   - the sizes are the ones the scorecard's gate asks for (scripts/ui-quality/scorecard.ts requiredCoverage):
//     C9 check_sizes (check 2: phone, tablet, tablet-landscape), else the view's C1 entry sizes (check 3:
//     desktop and phone), each a C15 size (the sizes file the manifest loader reads).
import type { TestContext } from 'node:test';
import type { Page } from 'playwright';
import { loadSizes, loadThresholds, loadViews, sizesForCheck, THRESHOLDS_PATH, type ViewEntry } from '../scripts/ui-quality/manifest.ts';
import { requiredCoverage } from '../scripts/ui-quality/scorecard.ts';
import { readThresholds, thresholdValue } from '../scripts/ui-quality/thresholds.ts';
import { probe, sizeCheckArgs, sizeCheckThresholds, type ProbeResult } from '../ui/e2e/mobile/geometry-probe.ts';
import type { SizeId } from './known-failures.ts';

/** C15, the sizes table. */
export const C15 = loadSizes();
/** C9, the check thresholds. */
export const C9 = readThresholds();
/** C9's check sizes, as the manifest loader and the scorecard read them. */
export const C9_CHECK_SIZES = loadThresholds(THRESHOLDS_PATH);
const ENTRIES = new Map<string, ViewEntry>(loadViews({ thresholdsPath: THRESHOLDS_PATH }).map((e) => [e.id, e]));

/** The C1 entry of a view. */
export function entryOf(view: string): ViewEntry {
  const e = ENTRIES.get(view);
  if (!e) throw new Error(`no C1 entry for ${view}`);
  return e;
}

/** A C15 size as Playwright browser-context options (a touch size is also mobile, as the sandbox config sets it). */
export function contextSize(size: SizeId): { viewport: { width: number; height: number }; deviceScaleFactor: number; hasTouch: boolean; isMobile: boolean } {
  const s = C15[size];
  if (!s) throw new Error(`no C15 size ${size}`);
  return { viewport: { width: s.width, height: s.height }, deviceScaleFactor: s.scale, hasTouch: s.touch, isMobile: s.touch };
}

/** Where check 2 or check 3 runs for a view: the sizes the gate asks for (C9 check_sizes, else the entry's sizes). */
export function sizeCheckSizes(view: string, n: 2 | 3): SizeId[] {
  return sizesForCheck(entryOf(view), n, C9_CHECK_SIZES) as SizeId[];
}

/** The "check-<n>@<size>" items of checks 2 and 3 the gate requires for a view (scorecard requiredCoverage). */
export function gateSizeChecks(view: string): string[] {
  return requiredCoverage(entryOf(view), C9_CHECK_SIZES, null).checks.filter((c) => /^check-[23]@/.test(c)).sort();
}

/** A C9 threshold's value, for titles and messages; throws if it is not set. */
export function c9(name: string): number {
  const v = thresholdValue(C9, name);
  if (v === null) throw new Error(`C9 ${name} is not set`);
  return v;
}

/**
 * Runs the shared probe for check 2 or check 3 on the loaded page, at a size, with every number from C9;
 * `within` narrows it to one element (the guide card over its host page). Returns null after skipping the
 * test when a threshold the check needs is not set. A page the probe cannot measure throws a plain Error,
 * which the known-failure rule never takes for the expected failure.
 */
export async function runSizeCheck(t: TestContext, page: Page, view: string, n: 2 | 3, size: SizeId, within?: string): Promise<ProbeResult | null> {
  const touch = contextSize(size).hasTouch;
  const unset = sizeCheckThresholds(n, touch).filter((k) => thresholdValue(C9, k) === null);
  if (unset.length > 0) {
    t.skip(`C9 threshold(s) not set: ${unset.join(', ')}`);
    return null;
  }
  const equivalent = entryOf(view).exceptions.filter((e) => e.check === 2 && e.rule === 'equivalent').map((e) => ({ selector: e.selector, mirror: e.mirror }));
  const args = { ...sizeCheckArgs(n, touch, (k) => thresholdValue(C9, k) as number, n === 2 ? equivalent : []), ...(within ? { within } : {}) };
  const res = await page.evaluate(probe, args);
  if (res.broken) throw new Error(`${view} check-${n} at ${size}: the page cannot be measured: ${res.broken}`);
  t.diagnostic(`${view} check-${n} at ${size}: ${[...res.notes, ...res.problems].join('; ')}`);
  return res;
}
