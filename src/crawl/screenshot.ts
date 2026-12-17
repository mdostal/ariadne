// One full-page screenshot per state, with the mask set applied. Used only by the crawler.
//
// The shot is taken straight after the state's final collect and never touches the page: no click,
// no focus, no scroll. Boxes and the image are both in page coordinates, so they map 1:1.
// Masking fails closed (SEC MOD-6). Nothing is written when a mask selector is not plain CSS or
// cannot be resolved, when an element that must be masked sits in a closed shadow root (no selector
// reaches it), or when a frame, a document or a masked rectangle changes while the shot is taken.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { CDPSession, ElementHandle, Frame, Locator, Page } from 'playwright';
import { notPlainCss } from '../css-selector.ts';
import type { Screenshot } from '../model.ts';
import { confine, ensurePrivateDir, writePrivateAtomic } from '../paths.ts';

/** The directory, inside a run directory, that holds the images. `Screenshot.path` starts with it. */
export const SCREENS_DIR = 'screens';

/** Playwright's default mask colour, fixed here so tests and readers can rely on it. */
export const MASK_COLOR = '#FF00FF';

/** WebP's largest width or height. A taller page is stored as PNG. */
export const WEBP_MAX_PX = 16383;

/** Upper bound for a single capture; a page that never settles must not stall the crawl. */
export const CAPTURE_TIMEOUT_MS = 30_000;

/**
 * Upper bound for every other call of a capture: a page evaluate, a mask locator read, a DevTools send.
 * None of these has a timeout of its own, and a DevTools send to a page whose renderer died never
 * answers at all (dead-page triage, 2026-12-03: a tablet session on flayr hung for good in the mask
 * check after the shot).
 */
export const CAPTURE_STEP_TIMEOUT_MS = 60_000;

/**
 * Review of the dead-page change (finding 3): the timeout of the viewport-height shot taken after a
 * full-page shot timed out. Round 2 (N1, N3): that shot is taken in the fresh page the crawler opens
 * after the timeout (the state's URL loaded again), never in the renderer that just timed out: a
 * renderer still grinding on the full-page shot (flayr: 232 s) timed that second shot out too. A full-page shot makes Chromium lay out the whole document at once
 * (captureBeyondViewport); measured on dragon on 2026-12-03, pages of 27,000 to 60,000 px of text shot
 * full page in 1.4 to 4 s inside the crawler's own context, while in a plain Playwright page at 768 or
 * 1440 px wrapped text over about 45,000 px did not finish within 30 to 60 s, whether it was one text
 * node, highlighted spans or <br> lines (and flayr's 109,250 px /docs/ai-assistants.md, a text/plain
 * page, took 232 s at 768 px). No rule on the page's shape predicts which; so every page is shot full
 * page under its timeout first, and only a shot that times out gets this second, viewport-height try.
 */
export const FALLBACK_SHOT_TIMEOUT_MS = 10_000;

/**
 * Masked in every frame of every shot, open shadow roots included, whatever the config says
 * (SEC MOD-6). Config and Epic 2 may add selectors; nothing can remove one of these. Where one
 * matches inside a closed shadow root, which no selector reaches, the state gets no image.
 */
export const ALWAYS_MASK: readonly string[] = Object.freeze([
  'input[type=password]',
  '[autocomplete~=current-password]',
  '[autocomplete~=new-password]',
  '[autocomplete~=one-time-code]',
  '[autocomplete^=cc-]',
]);

/** A field the crawler filled through a typing rule, and the document it is in. */
export interface TypedField {
  /** `performance.timeOrigin` of the field's document: equal for as long as that document lives. */
  doc: number;
  /** CSS selectors that each match the field: `#id`, `tag[name="…"]` and its path from the root. */
  selectors: string[];
}

export interface CaptureOptions {
  /** `<runDir>/<SCREENS_DIR>`. Created 0700 on the first image. */
  dir: string;
  stateId: string;
  /** The state's `pageHeight` from its final collect. */
  pageHeight: number;
  /** `screenshots.maxHeightPx`: the capture is clipped to this height. */
  maxHeightPx: number;
  /**
   * CSS selectors masked besides ALWAYS_MASK: `signature.ignoreSelectors` and `screenshots.maskSelectors`.
   * Each must be plain CSS (see notPlainCss); they add masks and can never take one away.
   */
  masks: string[];
  /** Fields the crawler typed into. Only those of the current document are masked. */
  typed?: TypedField[];
  /** The page.screenshot timeout (default CAPTURE_TIMEOUT_MS; tests shorten it). */
  timeoutMs?: number;
  /** The bound on every other call of the capture (default CAPTURE_STEP_TIMEOUT_MS). */
  stepTimeoutMs?: number;
  /**
   * Review round 2 (N3): a viewport-height shot (not full page), for a state whose full-page shot timed
   * out, in the fresh page the crawler loaded it in again. Only from the document's top-left corner: a
   * page scrolled away from its top throws. `timeoutMs` is then the viewport shot's timeout
   * (the crawler passes FALLBACK_SHOT_TIMEOUT_MS).
   */
  viewportOnly?: boolean;
  /**
   * Aborted by a caller that gave up on the capture: nothing is written after that, and the capture
   * throws at its next step. A capture the crawler abandoned can therefore never leave an image behind
   * for a state it recorded without one.
   */
  signal?: AbortSignal;
  /**
   * Told when the full-page shot timed out (Playwright's timeout, or its step bound) on a page scrolled
   * to its top, just before that error is thrown. The crawler records the timeout (t-042: the capture
   * may still be running in the renderer), opens a fresh page, and takes the viewport-height shot there
   * (viewportOnly). A page scrolled away from its top gets no second try: its image would not start at
   * the document's top-left corner.
   */
  onFullPageTimeout?: (e: unknown) => void;
  /** Test seam (dead-page triage): runs between the shot and the mask check after it. */
  afterShot?: () => Promise<void> | void;
}

/**
 * Removes every image file of `stateId` under `dir` (review round 2, N6): a state the crawler does not
 * record (a stop that came due while it was being added) must leave no image behind, or a later
 * session would find an image without a state. Throws only for a state id that leaves `dir`.
 */
export function dropStateImages(dir: string, stateId: string): void {
  for (const ext of ['webp', 'png']) rmSync(confine(dir, join(dir, `${stateId}.${ext}`)), { force: true });
}

/**
 * A capture step ended without its call settling: the renderer is gone, the page closed, the step
 * passed its bound, or the caller aborted the capture.
 */
export class CaptureStepError extends Error {
  constructor(readonly why: 'crashed' | 'closed' | 'stuck' | 'aborted', message: string) {
    super(message);
  }
}

/** The bound every capture step runs under (Guard), built by guardFor. */
type Guard = <T>(what: string, call: () => Promise<T>, ms?: number) => Promise<T>;

/**
 * The guard of one capture of `page`: each step is raced against the renderer dying ('crash'), the page
 * closing, `stepMs` (or the step's own bound) and `signal`. A step that lost the race is left running,
 * its outcome dropped. `dispose` removes the page listeners.
 */
function guardFor(page: Page, stepMs: number, signal?: AbortSignal): { guard: Guard; dispose(): void } {
  let dead: 'crashed' | 'closed' | null = null;
  const waiters = new Set<() => void>();
  const wake = (): void => { for (const w of waiters) w(); };
  const onCrash = (): void => { dead = 'crashed'; wake(); };
  const onClose = (): void => { dead ??= 'closed'; wake(); };
  page.on('crash', onCrash);
  page.on('close', onClose);
  signal?.addEventListener('abort', wake);
  const failure = (what: string): CaptureStepError | null => {
    if (signal?.aborted) return new CaptureStepError('aborted', `the capture was abandoned during the ${what}`);
    if (dead === 'crashed') return new CaptureStepError('crashed', `the page's renderer died during the ${what}`);
    if (dead === 'closed') return new CaptureStepError('closed', `the page closed during the ${what}`);
    return null;
  };
  const guard: Guard = async (what, call, ms = stepMs) => {
    const before = failure(what);
    if (before) throw before;
    type Out<T> = { ok: true; v: T } | { ok: false; e: unknown } | { stop: true } | { stuck: true };
    let timer: NodeJS.Timeout | undefined;
    let waiter: (() => void) | undefined;
    let p: Promise<Awaited<ReturnType<typeof call>>>;
    try {
      p = call() as Promise<Awaited<ReturnType<typeof call>>>;
    } catch (e) {
      p = Promise.reject(e);
    }
    const out = await Promise.race<Out<Awaited<ReturnType<typeof call>>>>([
      p.then((v) => ({ ok: true as const, v }), (e: unknown) => ({ ok: false as const, e })),
      new Promise((r) => { timer = setTimeout(() => r({ stuck: true }), ms); }),
      new Promise((r) => { waiter = () => r({ stop: true }); waiters.add(waiter); }),
    ]);
    clearTimeout(timer);
    if (waiter) waiters.delete(waiter);
    if ('ok' in out && out.ok) return out.v;
    if ('stuck' in out) throw new CaptureStepError('stuck', `the ${what} did not settle within ${Math.round(ms / 100) / 10} s`);
    throw failure(what) ?? (out as { e: unknown }).e;
  };
  return {
    guard,
    dispose: () => {
      page.off('crash', onCrash);
      page.off('close', onClose);
      signal?.removeEventListener('abort', wake);
      waiters.clear();
    },
  };
}

/**
 * Reads the pixel size from a PNG (IHDR) or WebP (VP8, VP8L or VP8X) header. Throws for anything
 * else, including the empty buffer Chromium returns for a WebP above its size limit.
 */
export function imageSize(buf: Uint8Array): { format: 'webp' | 'png'; width: number; height: number } {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  const tag = (at: number, len = 4): string => b.toString('latin1', at, at + len);
  let size: { format: 'webp' | 'png'; width: number; height: number } | null = null;
  if (b.length >= 24 && tag(0, 8) === '\x89PNG\r\n\x1a\n' && tag(12) === 'IHDR') {
    size = { format: 'png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  } else if (b.length >= 30 && tag(0) === 'RIFF' && tag(8) === 'WEBP') {
    const chunk = tag(12);
    if (chunk === 'VP8X') {
      size = { format: 'webp', width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
    } else if (chunk === 'VP8L' && b[20] === 0x2f) {
      const bits = b.readUInt32LE(21);
      size = { format: 'webp', width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    } else if (chunk === 'VP8 ' && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) {
      size = { format: 'webp', width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    }
  }
  if (!size || size.width < 1 || size.height < 1) throw new Error(`not a PNG or WebP image (${b.length} bytes)`);
  return size;
}

/**
 * Describes the element about to be filled, so that later shots of its document can mask it.
 * Read-only. The function runs in the page: it must stay one arrow function with no named inner
 * function, because tsx would wrap a named one in a helper that does not exist in the page.
 * unbounded-ok: its one caller bounds it (Crawler.perform, bounded('action')).
 */
export async function typedField(el: ElementHandle<Element>): Promise<TypedField> {
  return el.evaluate((node) => {
    const selectors: string[] = [];
    const tag = CSS.escape(node.tagName.toLowerCase());
    if (node.id) selectors.push('#' + CSS.escape(node.id));
    const name = node.getAttribute('name');
    if (name) selectors.push(tag + '[name="' + CSS.escape(name) + '"]');
    const path: string[] = [];
    for (let cur: Element | null = node; cur; cur = cur.parentElement) {
      const parent: Element | null = cur.parentElement;
      const t = CSS.escape(cur.tagName.toLowerCase());
      path.unshift(parent ? t + ':nth-child(' + (Array.prototype.indexOf.call(parent.children, cur) + 1) + ')' : t);
    }
    selectors.push(path.join(' > '));
    return { doc: performance.timeOrigin, selectors };
  });
}

/**
 * True when the page's frames are no longer the ones the masks were built for: a frame appeared,
 * left, or loaded another URL. Such a frame was captured without its masks.
 */
export function framesChanged(before: { frame: { url(): string }; url: string }[], now: { url(): string }[]): boolean {
  return before.length !== now.length || before.some((b) => !now.includes(b.frame) || b.frame.url() !== b.url);
}

/** The part of a DevTools `DOM.Node` that unreachableRoots() reads. */
export interface DomNode {
  nodeId: number;
  /** Set on a shadow root: 'user-agent', 'open' or 'closed'. */
  shadowRootType?: string;
  shadowRoots?: DomNode[];
  children?: DomNode[];
  /** The document inside an iframe. */
  contentDocument?: DomNode;
}

/**
 * Node ids of the shadow roots that no page selector reaches: every closed root, and every root
 * nested inside one. The document inside an iframe is reachable again, through its own frame.
 * The browser's own roots (inside `<input>`, `<video>`, …) hold no page content and are skipped.
 */
export function unreachableRoots(root: DomNode): number[] {
  const out: number[] = [];
  const todo: [DomNode, boolean][] = [[root, false]];
  for (let next = todo.pop(); next; next = todo.pop()) {
    const [node, hidden] = next;
    for (const shadow of node.shadowRoots ?? []) {
      if (shadow.shadowRootType === 'user-agent') continue;
      const unreachable = hidden || shadow.shadowRootType !== 'open';
      if (unreachable) out.push(shadow.nodeId);
      todo.push([shadow, unreachable]);
    }
    for (const child of node.children ?? []) todo.push([child, hidden]);
    if (node.contentDocument) todo.push([node.contentDocument, false]);
  }
  return out;
}

/**
 * The first of `selectors` that matches inside a shadow root no selector reaches, or null.
 * A page's own scripts cannot see into a closed root, so this asks the browser through a DevTools
 * session: the page's (it covers every frame in its process) and one per out-of-process frame.
 * Read-only.
 */
async function hiddenMaskTarget(page: Page, selectors: readonly string[], guard: Guard): Promise<string | null> {
  for (const target of [page, ...page.frames().filter((f) => f !== page.mainFrame())]) {
    let session: CDPSession;
    try {
      session = await guard('mask check', () => page.context().newCDPSession(target));
    } catch (e) {
      // A frame in the page's own process has no session of its own: the page's covered it.
      if (target !== page && /does not have a separate CDP session/.test((e as Error).message)) continue;
      throw e;
    }
    try {
      // A DevTools send to a page whose renderer died never answers: every send is guarded.
      const { root } = await guard('mask check', () => session.send('DOM.getDocument', { depth: -1, pierce: true }));
      for (const nodeId of unreachableRoots(root)) {
        for (const selector of selectors) {
          const { nodeIds } = await guard('mask check', () => session.send('DOM.querySelectorAll', { nodeId, selector }));
          if (nodeIds.length > 0) return selector;
        }
      }
    } finally {
      void session.detach().catch(() => {});
    }
  }
  return null;
}

/**
 * What the masks cover right now, as one comparable string: for every mask locator, its frame's
 * document identity and scroll position and the rectangle of each element it matches. Throws when
 * a locator cannot be resolved, or when an element that must be masked is out of every selector's
 * reach. Taken before and after the shot: any difference means the image may show something
 * unmasked.
 */
async function maskState(page: Page, mask: Locator[], selectors: readonly string[], guard: Guard): Promise<string> {
  const hidden = await hiddenMaskTarget(page, selectors, guard);
  if (hidden) throw new Error(`an element matching ${JSON.stringify(hidden)} is inside a closed shadow root, where it cannot be masked`);
  // Runs in the page: keep it one arrow function with no named inner function (see typedField).
  const reads = await guard('mask check', () => Promise.all(mask.map((locator) => locator.evaluateAll((els) => ({
    doc: performance.timeOrigin,
    scroll: [window.scrollX, window.scrollY],
    rects: els.map((el) => {
      const r = el.getBoundingClientRect();
      return [r.x, r.y, r.width, r.height];
    }),
  })))));
  return JSON.stringify(reads);
}

/**
 * Triage t-056: the capture was dropped because the page's own document was replaced while it ran (a
 * reload or a navigation: the main frame's timeOrigin changed). The message is the one every mask
 * change gives; the class tells the crawler that the page reloaded under it.
 */
export class DocumentReloadedError extends Error {}

/**
 * The main frame's document identity in a maskState() string. The first mask locator is the main
 * frame's: page.frames() starts with the main frame and ALWAYS_MASK is never empty.
 */
function mainDocumentOf(state: string): unknown {
  return (JSON.parse(state) as { doc?: unknown }[])[0]?.doc;
}

/**
 * Of `selectors`, those the browser's CSS parser rejects. Read-only; works on any page, about:blank included.
 * unbounded-ok: its one caller bounds it (Crawler.launchLayers, bounded('selector check')).
 */
export async function cssRejectedByBrowser(page: Page, selectors: string[]): Promise<string[]> {
  if (selectors.length === 0) return [];
  const facts = (await page.evaluate(pageFactsSrc(selectors))) as { invalid?: unknown };
  if (!Array.isArray(facts.invalid)) throw new Error('the page did not report on the selectors');
  return facts.invalid as string[];
}

/**
 * Scroll position, document identity, the viewport and, of the given selectors, those the browser's CSS
 * parser rejects. Read-only: the parse runs against an empty fragment, so nothing in the page is touched.
 */
function pageFactsSrc(selectors: string[]): string {
  return `((sels) => {
    const probe = document.createDocumentFragment();
    return {
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      doc: performance.timeOrigin,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      invalid: sels.filter((s) => { try { probe.querySelector(s); return false; } catch (e) { return true; } }),
    };
  })(${JSON.stringify(selectors)})`;
}

/**
 * Captures the page as it is now to `<dir>/<stateId>.webp` (lossless), or `.png` when `pageHeight`
 * is above the WebP limit, and returns the Screenshot record. The image covers the document from
 * its top-left corner, at most `maxHeightPx` high and WEBP_MAX_PX wide.
 *
 * A full-page shot that times out on a page scrolled to its top is told to onFullPageTimeout, and its
 * error thrown: the second, viewport-height try is the crawler's, in a fresh page (review round 2, N3:
 * the renderer that timed out is usually still busy). `viewportOnly` takes that second shot.
 *
 * Throws, leaving no image for the state, when a mask selector is not plain CSS, a mask locator
 * throws, an element that must be masked is inside a closed shadow root, a frame, a document or a
 * masked rectangle changes during the capture, the capture fails or the result is not a readable
 * image. There is no unmasked retry. Every step is bounded (dead-page triage): it throws
 * CaptureStepError when the page's renderer dies, the page closes, a step passes its bound
 * (CAPTURE_STEP_TIMEOUT_MS; the shot itself has `timeoutMs`) or `signal` is aborted.
 */
export async function captureState(page: Page, opts: CaptureOptions): Promise<Screenshot> {
  // Both possible files, resolved before anything is created: a state id that leaves `dir` throws here.
  const files = {
    webp: confine(opts.dir, join(opts.dir, `${opts.stateId}.webp`)),
    png: confine(opts.dir, join(opts.dir, `${opts.stateId}.png`)),
  };
  const { guard, dispose } = guardFor(page, opts.stepTimeoutMs ?? CAPTURE_STEP_TIMEOUT_MS, opts.signal);
  try {
    // 1. Every selector that is not one of ours must be plain CSS: first by its text, then by the
    //    browser's CSS parser. One bad entry stops the capture; it is never skipped.
    const allTyped = (opts.typed ?? []).flatMap((t) => t.selectors);
    for (const s of [...opts.masks, ...allTyped]) {
      const why = notPlainCss(s);
      if (why) throw new Error(`mask selector ${JSON.stringify(s)} is not plain CSS: ${why}`);
    }
    const facts = (await guard('page facts read', () => page.evaluate(pageFactsSrc([...opts.masks, ...allTyped])))) as {
      scrollX: number; scrollY: number; doc: number; viewportWidth: number; viewportHeight: number; invalid: string[];
    };
    if (!Array.isArray(facts.invalid)) throw new Error('the page did not report on the mask selectors');
    if (facts.invalid.length > 0) throw new Error(`mask selector ${JSON.stringify(facts.invalid[0])} is not plain CSS: the browser does not parse it`);
    const typed = (opts.typed ?? []).filter((t) => t.doc === facts.doc).flatMap((t) => t.selectors);
    const added = [...new Set([...opts.masks, ...typed])].filter((s) => !ALWAYS_MASK.includes(s));

    // 2. One locator per selector per frame, never a joined list: no selector can change what
    //    another one matches. The always-on masks are built from ALWAYS_MASK alone.
    const frames = page.frames().map((frame) => ({ frame, url: frame.url() }));
    const locators = (frame: Frame, selectors: readonly string[]): Locator[] => selectors.map((s) => frame.locator(`css=${s}`));
    const mask = [
      ...frames.flatMap(({ frame }) => locators(frame, ALWAYS_MASK)),
      ...frames.flatMap(({ frame }) => locators(frame, added)),
    ];
    // 3. What the masks cover before the shot. Every locator is resolved here, in every frame: one
    //    that throws stops the capture, and so does a masked element inside a closed shadow root.
    const before = await maskState(page, mask, [...ALWAYS_MASK, ...added], guard);

    const format = opts.pageHeight > WEBP_MAX_PX ? 'png' : 'webp';
    const height = Math.max(1, Math.min(Math.round(opts.pageHeight), opts.maxHeightPx));
    const shotMs = opts.timeoutMs ?? (opts.viewportOnly ? FALLBACK_SHOT_TIMEOUT_MS : CAPTURE_TIMEOUT_MS);
    const atTop = facts.scrollX === 0 && facts.scrollY === 0;
    if (opts.viewportOnly && !atTop) throw new Error('not shot at viewport height: the page is scrolled away from its top');
    const shoot = (what: string, fullPage: boolean, clip: { width: number; height: number }, timeout: number): Promise<Buffer> => guard(what, () => page.screenshot({
      type: format,
      ...(format === 'webp' ? { quality: 100 } : {}),
      scale: 'css',
      animations: 'disabled',
      fullPage,
      // In document coordinates (the viewport's, for a viewport-height shot of an unscrolled page).
      // Playwright trims the clip to the page (or the viewport), so this only ever cuts.
      clip: { x: 0, y: 0, ...clip },
      mask,
      maskColor: MASK_COLOR,
      timeout,
    }), timeout + 5000);
    let buf: Buffer;
    if (opts.viewportOnly) {
      buf = await shoot('viewport-height screenshot', false, { width: facts.viewportWidth, height: Math.min(height, facts.viewportHeight) }, shotMs);
    } else {
      try {
        buf = await shoot('screenshot', true, { width: WEBP_MAX_PX, height }, shotMs);
      } catch (e) {
        // A shot that ran out of time (review, finding 3): Playwright's own timeout, or the step bound
        // around it. The caller may try a viewport-height shot in a fresh page (only of a page at its
        // top: every image starts at the document's top-left corner). Any other failure is just thrown.
        const timedOut = (e as Error)?.name === 'TimeoutError' || (e instanceof CaptureStepError && e.why === 'stuck');
        if (timedOut && atTop) opts.onFullPageTimeout?.(e);
        throw e;
      }
    }
    await opts.afterShot?.();
    // 4. The masks were placed a moment before the pixels were read. If anything they depend on
    //    moved in between, the image may show a field beside its mask: drop it. That is a frame
    //    that appeared, left or loaded another URL; a document that was reloaded (same URL, new
    //    timeOrigin); a masked element that appeared, went or moved; a scroll.
    if (framesChanged(frames, page.frames())) throw new Error('the frame set changed during the capture');
    const after = await maskState(page, mask, [...ALWAYS_MASK, ...added], guard);
    if (after !== before) {
      const what = 'a masked element or its document changed during the capture';
      throw mainDocumentOf(after) !== mainDocumentOf(before) ? new DocumentReloadedError(what) : new Error(what);
    }
    const size = imageSize(buf);
    if (size.format !== format) throw new Error(`asked for ${format}, got ${size.format}`);
    // A capture its caller abandoned writes nothing (the state was recorded without an image).
    if (opts.signal?.aborted) throw new CaptureStepError('aborted', 'the capture was abandoned');

    ensurePrivateDir(opts.dir);
    writePrivateAtomic(files[format], buf);
    rmSync(files[format === 'webp' ? 'png' : 'webp'], { force: true });
    return {
      path: `${SCREENS_DIR}/${opts.stateId}.${format}`,
      // Review F7: what it is. A viewport-height shot is not the whole document.
      kind: opts.viewportOnly ? 'viewport' : 'full-page',
      format,
      width: size.width,
      height: size.height,
      scrollX: facts.scrollX,
      scrollY: facts.scrollY,
    };
  } catch (e) {
    // A null screenshot must mean "no image": drop one left by an earlier, interrupted attempt.
    rmSync(files.webp, { force: true });
    rmSync(files.png, { force: true });
    throw e;
  } finally {
    dispose();
  }
}

/** The screenshotNote of a state whose image is the viewport-height shot taken after a full-page timeout (crawler.ts viewportShot). */
export const VIEWPORT_SHOT_NOTE_PREFIX = 'shot at viewport height';

/**
 * What a state's image is (review F7): 'full-page', 'viewport' (the viewport-height shot after a
 * full-page timeout) or null (no image). Snapshots written before the 'viewport' kind label that shot
 * 'full-page'; its screenshotNote tells it apart, and it is read as 'viewport' here. Nothing is rewritten.
 */
export function screenshotKind(st: { screenshot: { kind: string } | null | undefined; screenshotNote?: string }): 'full-page' | 'viewport' | null {
  const shot = st.screenshot;
  if (!shot) return null;
  if (shot.kind === 'viewport') return 'viewport';
  return (st.screenshotNote ?? '').startsWith(VIEWPORT_SHOT_NOTE_PREFIX) ? 'viewport' : 'full-page';
}
