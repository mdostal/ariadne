// Breakpoint detection for the `auto` viewport spec (C10 BreakpointReport, D9 `auto`).
//
// detectBreakpoints() loads one URL read-only in the probe browser (src/crawl/probe-browser.ts: the
// crawl's safety layers, stricter), waits for it to settle and reads the min-width / max-width
// boundaries of every readable style sheet's media rules (CSSMediaRule.media, @import, nested rules
// and a sheet's own media list). A sheet whose cssRules throws (cross-origin without CORS) is counted
// in unreadableSheets and turns on the resize probe: the viewport steps through PROBE_WIDTHS, takes a
// layout fingerprint at each, and bisects to 1 px where adjacent fingerprints differ. Detection never
// clicks, types, follows a link or fetches CSS text itself.
//
// buildBands() and autoViewports() turn the widths into crawl-set members (`auto-<pick>`). The
// crawl-set runner calls detectBreakpoints once per new `auto` set, under the set's lock.
import { buildConfig, ConfigError, signedInProbeRefusal, type CrawlConfig, type ResolvedViewport } from '../config.ts';
import { waitForLoad } from '../lock.ts';
import type { BreakpointReport } from './crawl-set-types.ts';
import { openProbePage, ProbeRefusedError, type ProbePage } from './probe-browser.ts';
import { ROBOTS_MAX_CRAWL_DELAY_SEC, ROBOTS_TIMEOUT_MS } from './robots.ts';

export { ProbeRefusedError } from './probe-browser.ts';

/**
 * What a signed-in config does instead of `auto` (round-2 review N6): its viewports are listed. Not a
 * signed-out probe of the same origin: on a Clerk development instance a fresh browser is sent through
 * the dev-browser handshake (a redirect the probe refuses) and then to the sign-in page, so it would
 * measure the sign-in page, never the signed-in app's own style sheets.
 */
export const AUTO_SIGNED_IN_HINT = 'List the viewports explicitly instead of auto (desktop, tablet, mobile or WxH: auto prefers 1440, 768 and 390).';

/** Widths the resize probe visits, in CSS px (story design decision). */
export const PROBE_WIDTHS: readonly number[] = [320, 360, 390, 414, 480, 600, 640, 720, 768, 820, 900, 960, 1024, 1180, 1280, 1366, 1440, 1600, 1920];
/** At most this many extra resizes bisect one bracket of PROBE_WIDTHS. */
export const MAX_BISECT_STEPS = 10;
/** Reported widths are limited to this range. */
export const MIN_BREAKPOINT_PX = 200;
export const MAX_BREAKPOINT_PX = 2560;
/** An `auto` set has at most this many members. */
export const MAX_AUTO_BANDS = 6;
/** Picks prefer these preset widths (mobile, tablet, desktop), so auto runs compare with explicit ones. */
const PRESET_PICKS = [390, 768, 1440];
/** The px size of 1em / 1rem in a media query (the initial font size). */
const EM_PX = 16;
/** The probe's viewport height. */
const PROBE_HEIGHT = 900;
/** What the page phase may take on top of navigation and settle: sheet read, ~45 resizes, browser start. */
export const DETECT_PAGE_BUDGET_MS = 60_000;
/** Caps on what the page hands back (a hostile or huge page must not flood the process). */
export const MAX_MEDIA_TEXTS = 2000;
export const MAX_MEDIA_TEXT_CHARS = 1000;
/** Style rules the sheet pass visits at most, over all sheets. */
export const MAX_RULES_VISITED = 50_000;
export const MAX_FINGERPRINT_ELEMENTS = 5000;
export const MAX_FINGERPRINT_CHARS = 400_000;
/** Separates the fields of the sheet pass's result string (U+001F, the unit separator). */
const SHEET_SEP = '\u001f';
/** The sheet pass's result string: a short header and MAX_MEDIA_TEXTS texts, each with its separator. */
export const MAX_SHEET_RESULT_CHARS = 64 + MAX_MEDIA_TEXTS * (MAX_MEDIA_TEXT_CHARS + 1);

/** The URL cannot be loaded: it does not answer, or answers with an HTTP error. */
export class BreakpointsUnreachableError extends Error {}
/** Detection passed its deadline (a page that blocks its own main thread): the probe browser was closed. Reported as not-found. */
export class BreakpointsTimeoutError extends BreakpointsUnreachableError {}
/** Detection was stopped (its AbortSignal fired, e.g. SIGINT in a crawl set): the probe browser was closed. */
export class BreakpointsAbortedError extends Error {}

/**
 * The detection deadline for a config: every bounded step at its bound (robots.txt fetches, polite
 * pauses at the Crawl-delay cap, the navigation, the settle) plus DETECT_PAGE_BUDGET_MS. The host-load
 * wait (D4) comes before it and is not counted.
 */
export function detectTimeoutMs(cfg: Pick<CrawlConfig, 'politeness'>): number {
  const pause = Math.max(cfg.politeness.actionDelayMs, ROBOTS_MAX_CRAWL_DELAY_SEC * 1000);
  return 2 * (ROBOTS_TIMEOUT_MS + pause) + cfg.politeness.navigationTimeoutMs + cfg.politeness.settleTimeoutMs + DETECT_PAGE_BUDGET_MS;
}

/**
 * [SEC MIN-1] Only http: and https: URLs are probed. Checked before any browser starts and before
 * robots.txt is fetched. Throws ConfigError; returns the parsed URL.
 */
export function checkProbeUrl(url: string): URL {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new ConfigError(`Invalid URL ${JSON.stringify(String(url).slice(0, 200))}: not a URL`);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new ConfigError(`Invalid URL ${JSON.stringify(String(url).slice(0, 200))}: only http: and https: URLs can be probed (got ${u.protocol})`);
  }
  return u;
}

function toPx(value: string, unit: string): number {
  const n = Number(value);
  return unit.toLowerCase() === 'px' ? n : n * EM_PX;
}

const MIN_MAX_RE = /(?<![-\w])(min|max)-width\s*:\s*([\d.]+)(px|em|rem)/gi;
const WIDTH_OP_RE = /(?<![-\w])width\s*(>=|<=|>|<)\s*([\d.]+)(px|em|rem)/gi;
const OP_WIDTH_RE = /([\d.]+)(px|em|rem)\s*(>=|<=|>|<)\s*width(?![-\w])/gi;
const FLIP: Record<string, string> = { '>=': '<=', '<=': '>=', '>': '<', '<': '>' };

/**
 * The breakpoint widths one media condition names, each as the first width of a band (a min-width
 * boundary): `min-width: W` and `width >= W` give ceil(W); `max-width: W`, `width <= W` and
 * `width > W` give floor(W)+1; `width < W` gives ceil(W). em and rem count 16 px. Device widths,
 * heights and other features give nothing.
 */
export function parseMediaWidths(mediaText: string): number[] {
  const out: number[] = [];
  const fromOp = (op: string, px: number): number => (op === '>=' || op === '<' ? Math.ceil(px) : Math.floor(px) + 1);
  for (const m of mediaText.matchAll(MIN_MAX_RE)) {
    const px = toPx(m[2], m[3]);
    if (Number.isFinite(px)) out.push(m[1].toLowerCase() === 'min' ? Math.ceil(px) : Math.floor(px) + 1);
  }
  for (const m of mediaText.matchAll(WIDTH_OP_RE)) {
    const px = toPx(m[2], m[3]);
    if (Number.isFinite(px)) out.push(fromOp(m[1], px));
  }
  for (const m of mediaText.matchAll(OP_WIDTH_RE)) {
    const px = toPx(m[1], m[2]);
    if (Number.isFinite(px)) out.push(fromOp(FLIP[m[3]], px));
  }
  return out;
}

/** De-duplicated, sorted, limited to MIN_BREAKPOINT_PX..MAX_BREAKPOINT_PX. */
export function normaliseWidths(widths: readonly number[]): number[] {
  return [...new Set(widths.filter((w) => Number.isInteger(w) && w >= MIN_BREAKPOINT_PX && w <= MAX_BREAKPOINT_PX))].sort((a, b) => a - b);
}

/**
 * Bands from sorted widths w1..wn: [0, w1-1], [w1, w2-1], ..., [wn, null]. pick is the largest preset
 * width (390, 768, 1440) inside the band, else floor((min+max)/2); the open band picks max(min, 1440).
 * More than MAX_AUTO_BANDS bands keep the widest ones (the open band counts as widest; a tie keeps
 * the lower band), in order.
 */
export function buildBands(widths: readonly number[]): BreakpointReport['bands'] {
  const ws = normaliseWidths(widths);
  const bands: BreakpointReport['bands'] = [];
  let min = 0;
  for (const w of ws) {
    bands.push(closedBand(min, w - 1));
    min = w;
  }
  bands.push({ min, max: null, pick: Math.max(min, 1440) });
  if (bands.length <= MAX_AUTO_BANDS) return bands;
  const span = (b: BreakpointReport['bands'][number]): number => (b.max === null ? Infinity : b.max - b.min + 1);
  const kept = [...bands].sort((a, b) => span(b) - span(a) || a.min - b.min).slice(0, MAX_AUTO_BANDS);
  return kept.sort((a, b) => a.min - b.min);
}

function closedBand(min: number, max: number): BreakpointReport['bands'][number] {
  const preset = PRESET_PICKS.filter((p) => p >= min && p <= max).at(-1);
  return { min, max, pick: preset ?? Math.floor((min + max) / 2) };
}

/**
 * The crawl-set members for a report: one per band, named `auto-<pick>`, source 'auto'. Class by
 * pick width: < 600 mobile (isMobile, hasTouch, height 844), 600-1023 tablet (isMobile, hasTouch,
 * height 1024), >= 1024 desktop (height 900). Heights are the presets'.
 */
export function autoViewports(report: Pick<BreakpointReport, 'bands'>): ResolvedViewport[] {
  return report.bands.map(({ pick }): ResolvedViewport => {
    const name = `auto-${pick}`;
    if (pick < 600) return { name, width: pick, height: 844, isMobile: true, hasTouch: true, class: 'mobile', source: 'auto' };
    if (pick < 1024) return { name, width: pick, height: 1024, isMobile: true, hasTouch: true, class: 'tablet', source: 'auto' };
    return { name, width: pick, height: 900, class: 'desktop', source: 'auto' };
  });
}

/**
 * The report from both passes. source: 'stylesheets' when no sheet was unreadable, 'matchMedia' when
 * some were and the readable sheets named no width (only the probe found widths), 'mixed' otherwise.
 */
export function buildReport(url: string, sheetWidths: readonly number[], probeWidths: readonly number[], unreadableSheets: number): BreakpointReport {
  const fromSheets = normaliseWidths(sheetWidths);
  const source: BreakpointReport['source'] = unreadableSheets === 0 ? 'stylesheets' : fromSheets.length === 0 ? 'matchMedia' : 'mixed';
  const widths = normaliseWidths([...fromSheets, ...probeWidths]);
  return { url, source, unreadableSheets, widths, bands: buildBands(widths) };
}

// ---------- in-page scripts (strings: nothing the TS compiler adds reaches the page) ----------

/**
 * Media texts of every readable sheet, rule and import, and how many sheets were readable or not, as
 * ONE string: `<unreadable>,<readable>` then each text, every field after a U+001F separator.
 * The page's own scripts ran first and may have replaced any built-in or installed setters on
 * Array.prototype and Object.prototype, so the script builds no array or object at all (an index or
 * property write would call such a setter) and calls no method a page can redefine on its result: it
 * concatenates primitive strings and checks their length. At most MAX_MEDIA_TEXTS texts of at most
 * MAX_MEDIA_TEXT_CHARS each (MAX_SHEET_RESULT_CHARS in all), MAX_RULES_VISITED rules and sheets in all.
 * There is no seen-sheets list: browsers refuse @import cycles, and the depth cap and the rule budget
 * bound the walk anyway. Split by sheetResultOf.
 */
const SHEET_SCRIPT = `(() => {
  const MAX = ${MAX_MEDIA_TEXTS}, LEN = ${MAX_MEDIA_TEXT_CHARS}, SEP = ${JSON.stringify(SHEET_SEP)};
  let budget = ${MAX_RULES_VISITED};
  let texts = '';
  let count = 0;
  let unreadable = 0;
  let readable = 0;
  const add = (m) => {
    if (count < MAX && typeof m === 'string' && m.length > 0 && m.length <= LEN) {
      texts = texts + SEP + m;
      count = count + 1;
    }
  };
  const textOf = (list) => { try { return list ? list.mediaText : ''; } catch (e) { return ''; } };
  const walkSheet = (s, depth) => {
    if (!s || budget <= 0 || depth > 32) return;
    budget = budget - 1;
    add(textOf(s.media));
    let rules = null;
    try { rules = s.cssRules; } catch (e) { unreadable = unreadable + 1; return; }
    if (rules == null) { unreadable = unreadable + 1; return; }
    readable = readable + 1;
    walkRules(rules, depth);
  };
  const walkRules = (rules, depth) => {
    if (depth > 32 || !rules) return;
    const n = rules.length;
    for (let i = 0; i < n && budget > 0; i++) {
      budget = budget - 1;
      const r = rules[i];
      if (!r) continue;
      if (typeof CSSImportRule !== 'undefined' && r instanceof CSSImportRule) {
        add(textOf(r.media));
        walkSheet(r.styleSheet, depth + 1);
        continue;
      }
      if (typeof CSSMediaRule !== 'undefined' && r instanceof CSSMediaRule) add(textOf(r.media));
      let inner = null;
      try { inner = r.cssRules; } catch (e) { inner = null; }
      if (inner && inner.length) walkRules(inner, depth + 1);
    }
  };
  const sheets = document.styleSheets;
  const n = sheets ? sheets.length : 0;
  for (let i = 0; i < n && budget > 0; i++) walkSheet(sheets[i], 0);
  return '' + unreadable + ',' + readable + texts;
})()`;

/**
 * A layout fingerprint: for each rendered nav, header, main, aside, button, a, input, select and
 * [role] element (the first MAX_FINGERPRINT_ELEMENTS), its tag and the discrete layout properties a
 * media query switches (display, position, float, flex-direction; the parent's display and
 * flex-direction). Box sizes are left out: a fixed-width box's share of the viewport drifts with every
 * width and would invent breakpoints. At most MAX_FINGERPRINT_CHARS long, capped like SHEET_SCRIPT.
 */
const FINGERPRINT_SCRIPT = `(() => {
  const MAXE = ${MAX_FINGERPRINT_ELEMENTS}, MAXC = ${MAX_FINGERPRINT_CHARS};
  const v = (x) => (typeof x === 'string' && x.length <= 40 ? x : '?');
  const els = document.querySelectorAll('nav, header, main, aside, button, a, input, select, [role]');
  const n = els ? els.length : 0;
  let out = '';
  for (let i = 0; i < n && i < MAXE; i++) {
    const el = els[i];
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    if (cs.display !== 'contents' && el.getClientRects().length === 0) continue;
    const p = el.parentElement ? getComputedStyle(el.parentElement) : null;
    const piece = v(el.tagName) + ':' + v(cs.display) + ':' + v(cs.position) + ':' + v(cs.float) + ':' + v(cs.flexDirection) + ':' + (p ? v(p.display) + ':' + v(p.flexDirection) : ':');
    if (typeof piece !== 'string' || out.length + piece.length + 1 > MAXC) break;
    out += '|' + piece;
  }
  return out;
})()`;

/**
 * The sheet pass's result string, split and checked again on this side (length, counts, caps): the page
 * may have tampered with it. Anything but a string is an empty result.
 */
export function sheetResultOf(raw: unknown): { media: string[]; unreadable: number; readable: number } {
  if (typeof raw !== 'string') return { media: [], unreadable: 0, readable: 0 };
  const [head, ...texts] = raw.slice(0, MAX_SHEET_RESULT_CHARS).split(SHEET_SEP);
  const counts = head.match(/^(\d{1,6}),(\d{1,6})$/);
  const count = (v: string | undefined): number => Math.min(Number(v ?? 0), MAX_RULES_VISITED);
  const media = texts.slice(0, MAX_MEDIA_TEXTS).filter((m) => m.length > 0 && m.length <= MAX_MEDIA_TEXT_CHARS);
  return { media, unreadable: counts ? count(counts[1]) : 0, readable: counts ? count(counts[2]) : 0 };
}

/** A fingerprint, checked again on this side: a string of at most MAX_FINGERPRINT_CHARS ('' otherwise). */
export function fingerprintOf(raw: unknown): string {
  return typeof raw === 'string' ? raw.slice(0, MAX_FINGERPRINT_CHARS) : '';
}

const SETTLE_SCRIPT = 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))';

/** unbounded-ok: runs only inside detectBreakpoints's work, raced against its deadline and abort signal (via detectOn and probeWidths). */
async function fingerprintAt(probe: ProbePage, width: number): Promise<string> {
  await probe.page.setViewportSize({ width, height: PROBE_HEIGHT });
  await probe.page.evaluate(SETTLE_SCRIPT);
  return fingerprintOf(await probe.page.evaluate(FINGERPRINT_SCRIPT));
}

/**
 * The resize probe: a fingerprint at each PROBE_WIDTHS entry; where two adjacent ones differ (checked
 * twice, so a flicker is not a breakpoint), bisect to the first width whose fingerprint differs from
 * the lower one, in at most MAX_BISECT_STEPS resizes.
 */
// unbounded-ok: runs only inside detectBreakpoints's work (via detectOn), raced against its deadline and abort signal.
async function probeWidths(probe: ProbePage): Promise<number[]> {
  const fps: string[] = [];
  for (const w of PROBE_WIDTHS) fps.push(await fingerprintAt(probe, w));
  const found: number[] = [];
  for (let i = 1; i < PROBE_WIDTHS.length; i++) {
    if (fps[i] === fps[i - 1]) continue;
    let lo = PROBE_WIDTHS[i - 1];
    let hi = PROBE_WIDTHS[i];
    const low = await fingerprintAt(probe, lo);
    if (low === (await fingerprintAt(probe, hi))) continue; // it did not persist
    for (let step = 0; hi - lo > 1 && step < MAX_BISECT_STEPS; step++) {
      const mid = Math.floor((lo + hi) / 2);
      if ((await fingerprintAt(probe, mid)) === low) lo = mid;
      else hi = mid;
    }
    found.push(hi);
  }
  return found;
}

export interface DetectOptions {
  log?: (m: string) => void;
  /** Stops detection: the probe browser is closed and BreakpointsAbortedError thrown. */
  signal?: AbortSignal;
  /** The deadline in ms (default detectTimeoutMs(cfg)). */
  timeoutMs?: number;
  /** Tests: the probe browser. */
  openProbe?: typeof openProbePage;
}

/**
 * Loads `url` once, read-only, and reports its breakpoints. `cfg` supplies the safety, politeness,
 * robots and user-agent settings (default: the built-in defaults). Throws ConfigError for a URL that
 * is not http(s) (before any browser starts), ProbeRefusedError when robots.txt (or safety, for a
 * redirect hop) refuses it, BreakpointsUnreachableError when it does not load or answers >= 400,
 * BreakpointsTimeoutError (a BreakpointsUnreachableError) past the deadline, and
 * BreakpointsAbortedError when `signal` fires. On every exit the probe browser is closed.
 */
export async function detectBreakpoints(url: string, cfg?: CrawlConfig, opts: DetectOptions = {}): Promise<BreakpointReport> {
  checkProbeUrl(url);
  const config = cfg ?? buildConfig({ target: 'breakpoints', startUrl: url });
  // Round-2 review N6: never a signed-in session in the probe browser (no live guard, no relay).
  const refusal = signedInProbeRefusal(config, 'Breakpoint detection', AUTO_SIGNED_IN_HINT);
  if (refusal !== null) throw new ConfigError(refusal);
  const log = opts.log ?? (() => {});
  const aborted = (): BreakpointsAbortedError => new BreakpointsAbortedError(`Breakpoint detection of ${url} was stopped`);
  // D4: the host-load wait comes first and is not part of the deadline.
  await waitForLoad(config.politeness, log, undefined, () => opts.signal?.aborted ?? false);
  if (opts.signal?.aborted) throw aborted();
  const timeoutMs = opts.timeoutMs ?? detectTimeoutMs(config);
  let probe: ProbePage | null = null;
  let closed = false;
  const work = (async (): Promise<BreakpointReport> => {
    // startUrlAsRoot: `url` is a crawl's start URL (`--viewports auto`) or the one the user named, so
    // it and its redirects are judged as Crawler.root() judges them (request block and robots.txt).
    // unbounded-ok: this work is raced against the deadline and the abort signal below (Promise.race([work, stop])).
    const p = await (opts.openProbe ?? openProbePage)(config, { url, viewport: { width: PROBE_WIDTHS.at(-1)!, height: PROBE_HEIGHT }, startUrlAsRoot: true, log });
    probe = p;
    if (closed) throw aborted(); // the deadline or the signal came while Chromium started
    // unbounded-ok: this work is raced against the deadline and the abort signal below (Promise.race([work, stop])).
    return detectOn(p, url, config, log);
  })();
  work.catch(() => {}); // after a deadline or a stop, its late rejection is expected
  let timer: NodeJS.Timeout | undefined;
  let onAbort: (() => void) | undefined;
  const stop = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new BreakpointsTimeoutError(`Breakpoint detection of ${url} timed out after ${timeoutMs} ms`)), timeoutMs);
    onAbort = () => reject(aborted());
    opts.signal?.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([work, stop]);
  } finally {
    closed = true;
    clearTimeout(timer);
    if (onAbort) opts.signal?.removeEventListener('abort', onAbort);
    await (probe as ProbePage | null)?.close();
    // Chromium was still starting: close it once it is up.
    void work.then(() => {}, () => {}).finally(() => (probe as ProbePage | null)?.close());
  }
}

/** unbounded-ok: runs only inside detectBreakpoints's work, raced against its deadline and abort signal (Promise.race([work, stop])). */
async function detectOn(probe: ProbePage, url: string, config: CrawlConfig, log: (m: string) => void): Promise<BreakpointReport> {
  let status: number | null = null;
  try {
    status = (await probe.goto(url, { hostLoadWait: false }))?.status() ?? null;
  } catch (e) {
    if (e instanceof ProbeRefusedError && e.kind !== 'unreachable') throw e;
    throw new BreakpointsUnreachableError(`Cannot load ${url}: ${(e as Error).message.split('\n')[0]}`);
  }
  if (status !== null && status >= 400) throw new BreakpointsUnreachableError(`Cannot load ${url}: HTTP ${status}`);
  await probe.page.waitForLoadState('networkidle', { timeout: config.politeness.settleTimeoutMs }).catch(() => {});
  const sheets = sheetResultOf(await probe.page.evaluate(SHEET_SCRIPT));
  const sheetWidths = sheets.media.flatMap(parseMediaWidths);
  const probed = sheets.unreadable > 0 ? await probeWidths(probe) : [];
  const report = buildReport(url, sheetWidths, probed, sheets.unreadable);
  log(`breakpoints ${url}: ${report.widths.join(', ') || 'none'} (${report.source}, ${sheets.readable} readable and ${sheets.unreadable} unreadable sheets)`);
  return report;
}
