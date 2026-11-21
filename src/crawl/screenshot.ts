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
import type { Screenshot } from '../model.ts';
import { confine, ensurePrivateDir, writePrivateAtomic } from '../paths.ts';

/** The directory, inside a run directory, that holds the images. `Screenshot.path` starts with it. */
export const SCREENS_DIR = 'screens';

/** Playwright's default mask colour, fixed here so tests and readers can rely on it. */
export const MASK_COLOR = '#FF00FF';

/** WebP's largest width or height. A taller page is stored as PNG. */
export const WEBP_MAX_PX = 16383;

/** Upper bound for a single capture; a page that never settles must not stall the crawl. */
const CAPTURE_TIMEOUT_MS = 30_000;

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
 * Why `selector` may not be used as a mask, or null when it has no Playwright selector syntax.
 *
 * Playwright reads more than CSS in a selector string: `a >> b` chains two selectors, `text=…`,
 * `xpath=…`, `css=…` and `internal:…=` pick an engine, a leading `//` or `..` is XPath and a
 * leading quote is a text match. A mask selector with any of these would be read as something
 * other than the CSS it was written as, so it is refused. The browser's own CSS parser then has
 * the last word (see captureState).
 */
export function notPlainCss(selector: string): string | null {
  if (typeof selector !== 'string' || !selector.trim()) return 'it is empty';
  if (selector.includes('>>')) return 'it contains ">>" (a Playwright selector chain)';
  if (/^\s*[a-zA-Z_0-9+:*-]+\s*=/.test(selector)) return 'it starts with a selector engine prefix';
  if (/^\s*(\(*\/\/|\.\.)/.test(selector)) return 'it is XPath';
  if (/^\s*["']/.test(selector)) return 'it starts with a quote (a text selector)';
  return null;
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
async function hiddenMaskTarget(page: Page, selectors: readonly string[]): Promise<string | null> {
  for (const target of [page, ...page.frames().filter((f) => f !== page.mainFrame())]) {
    let session: CDPSession;
    try {
      session = await page.context().newCDPSession(target);
    } catch (e) {
      // A frame in the page's own process has no session of its own: the page's covered it.
      if (target !== page && /does not have a separate CDP session/.test((e as Error).message)) continue;
      throw e;
    }
    try {
      const { root } = await session.send('DOM.getDocument', { depth: -1, pierce: true });
      for (const nodeId of unreachableRoots(root)) {
        for (const selector of selectors) {
          const { nodeIds } = await session.send('DOM.querySelectorAll', { nodeId, selector });
          if (nodeIds.length > 0) return selector;
        }
      }
    } finally {
      await session.detach().catch(() => {});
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
async function maskState(page: Page, mask: Locator[], selectors: readonly string[]): Promise<string> {
  const hidden = await hiddenMaskTarget(page, selectors);
  if (hidden) throw new Error(`an element matching ${JSON.stringify(hidden)} is inside a closed shadow root, where it cannot be masked`);
  // Runs in the page: keep it one arrow function with no named inner function (see typedField).
  const reads = await Promise.all(mask.map((locator) => locator.evaluateAll((els) => ({
    doc: performance.timeOrigin,
    scroll: [window.scrollX, window.scrollY],
    rects: els.map((el) => {
      const r = el.getBoundingClientRect();
      return [r.x, r.y, r.width, r.height];
    }),
  }))));
  return JSON.stringify(reads);
}

/** Of `selectors`, those the browser's CSS parser rejects. Read-only; works on any page, about:blank included. */
export async function cssRejectedByBrowser(page: Page, selectors: string[]): Promise<string[]> {
  if (selectors.length === 0) return [];
  const facts = (await page.evaluate(pageFactsSrc(selectors))) as { invalid?: unknown };
  if (!Array.isArray(facts.invalid)) throw new Error('the page did not report on the selectors');
  return facts.invalid as string[];
}

/**
 * Scroll position, document identity and, of the given selectors, those the browser's CSS parser
 * rejects. Read-only; the parse runs against an empty fragment, so nothing in the page is touched.
 */
function pageFactsSrc(selectors: string[]): string {
  return `((sels) => {
    const probe = document.createDocumentFragment();
    return {
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      doc: performance.timeOrigin,
      invalid: sels.filter((s) => { try { probe.querySelector(s); return false; } catch (e) { return true; } }),
    };
  })(${JSON.stringify(selectors)})`;
}

/**
 * Captures the page as it is now to `<dir>/<stateId>.webp` (lossless), or `.png` when `pageHeight`
 * is above the WebP limit, and returns the Screenshot record. The image covers the document from
 * its top-left corner, at most `maxHeightPx` high and WEBP_MAX_PX wide.
 *
 * Throws, leaving no image for the state, when a mask selector is not plain CSS, a mask locator
 * throws, an element that must be masked is inside a closed shadow root, a frame, a document or a
 * masked rectangle changes during the capture, the capture fails or the result is not a readable
 * image. There is no unmasked retry.
 */
export async function captureState(page: Page, opts: CaptureOptions): Promise<Screenshot> {
  // Both possible files, resolved before anything is created: a state id that leaves `dir` throws here.
  const files = {
    webp: confine(opts.dir, join(opts.dir, `${opts.stateId}.webp`)),
    png: confine(opts.dir, join(opts.dir, `${opts.stateId}.png`)),
  };
  try {
    // 1. Every selector that is not one of ours must be plain CSS: first by its text, then by the
    //    browser's CSS parser. One bad entry stops the capture; it is never skipped.
    const allTyped = (opts.typed ?? []).flatMap((t) => t.selectors);
    for (const s of [...opts.masks, ...allTyped]) {
      const why = notPlainCss(s);
      if (why) throw new Error(`mask selector ${JSON.stringify(s)} is not plain CSS: ${why}`);
    }
    const facts = (await page.evaluate(pageFactsSrc([...opts.masks, ...allTyped]))) as { scrollX: number; scrollY: number; doc: number; invalid: string[] };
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
    const before = await maskState(page, mask, [...ALWAYS_MASK, ...added]);

    const format = opts.pageHeight > WEBP_MAX_PX ? 'png' : 'webp';
    const height = Math.max(1, Math.min(Math.round(opts.pageHeight), opts.maxHeightPx));
    const buf = await page.screenshot({
      type: format,
      ...(format === 'webp' ? { quality: 100 } : {}),
      scale: 'css',
      animations: 'disabled',
      fullPage: true,
      // In document coordinates. Playwright trims the clip to the page, so this only ever cuts.
      clip: { x: 0, y: 0, width: WEBP_MAX_PX, height },
      mask,
      maskColor: MASK_COLOR,
      timeout: CAPTURE_TIMEOUT_MS,
    });
    // 4. The masks were placed a moment before the pixels were read. If anything they depend on
    //    moved in between, the image may show a field beside its mask: drop it. That is a frame
    //    that appeared, left or loaded another URL; a document that was reloaded (same URL, new
    //    timeOrigin); a masked element that appeared, went or moved; a scroll.
    if (framesChanged(frames, page.frames())) throw new Error('the frame set changed during the capture');
    if ((await maskState(page, mask, [...ALWAYS_MASK, ...added])) !== before) {
      throw new Error('a masked element or its document changed during the capture');
    }
    const size = imageSize(buf);
    if (size.format !== format) throw new Error(`asked for ${format}, got ${size.format}`);

    ensurePrivateDir(opts.dir);
    writePrivateAtomic(files[format], buf);
    rmSync(files[format === 'webp' ? 'png' : 'webp'], { force: true });
    return {
      path: `${SCREENS_DIR}/${opts.stateId}.${format}`,
      kind: 'full-page',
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
  }
}
