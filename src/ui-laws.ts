// UI-law measures (PANT-3229), for the "seven UI/UX laws" checklist of the ariadne-ui-overhaul skill.
// Three measures the other laws had no counterpart for:
//
// - Primary-action count (Von Restorff): solid-filled actions whose fill stands out from what is
//   around them, per screen and theme, with a target of one.
// - Colour share (60-30-10): the share of the dominant, secondary and accent colours of a screenshot.
// - Progress indicator on long flows (Zeigarnik): each step of a long flow shows its progress.
//
// The contrast pass (src/contrast.ts) collects the raw look of a state per theme: one viewport
// screenshot and the boxes of the actions in it. This module turns the screenshot into colour
// clusters and action fills (pure, no browser), and the digest (src/digest.ts) judges them with
// `measure.laws`. Definitions: docs/measures.md "UI laws". Keep the two in sync.
import { inflateSync } from 'node:zlib';
import type { State, StepMarkers } from './model.ts';

/** An RGBA image, row-major, 4 bytes a pixel. */
export interface Rgba {
  width: number;
  height: number;
  data: Uint8Array;
}

/** One colour of a screenshot: similar pixels merged (OKLab distance), largest first. */
export interface ColourCluster {
  /** The cluster's most common colour, `#rrggbb`. */
  hex: string;
  /** Share of the screenshot's pixels, 0..1. */
  share: number;
  /** OKLCH chroma of `hex`: about 0 for greys, 0.1 and up for clearly coloured. */
  chroma: number;
}

/** An action in the first viewport, and how its fill compares with what surrounds it. */
export interface ActionFill {
  name: string;
  tag: string;
  /** Viewport coordinates, CSS px. */
  box: { x: number; y: number; width: number; height: number };
  /** The most common colour inside the box, and its share of the box's pixels. */
  fill: string;
  fillShare: number;
  /** The most common colour in a ring just outside the box. */
  surround: string;
  /** WCAG 2 contrast ratio of the fill against the surround (1 for a ghost or text button). */
  ratio: number;
  /** APCA Lc of the fill against the surround (informational, as in the contrast pass). */
  apca: number | null;
}

/** What the contrast pass keeps of a state's look in one theme (`ContrastResult.uiLaws`). */
export interface UiLawsSample {
  viewport: { width: number; height: number };
  /** The largest colour clusters (at most COLOUR_CLUSTERS_KEPT, each at least MIN_CLUSTER_SHARE). */
  colours: ColourCluster[];
  /** Actions with a solid fill (at least SOLID_FILL_SHARE of the box), at most ACTIONS_KEPT. */
  actions: ActionFill[];
  /** Actions found in the first viewport, solid or not. */
  actionsSeen: number;
}

/** A box the page reported for an action (`ACTION_BOXES_SCRIPT`). */
export interface ActionBox {
  name: string;
  tag: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export const COLOUR_CLUSTERS_KEPT = 12;
export const MIN_CLUSTER_SHARE = 0.005;
/** OKLab distance under which two colours are one cluster (about a just-noticeable step for flat UI colours). */
export const CLUSTER_DISTANCE = 0.06;
export const ACTIONS_KEPT = 60;
/** A box counts as filled when its most common colour covers at least this share of it (the label is the rest). */
export const SOLID_FILL_SHARE = 0.5;
/** Actions taller than this, or larger than this share of the viewport, are cards or banners, not buttons. */
export const MAX_ACTION_HEIGHT = 120;
export const MAX_ACTION_AREA_SHARE = 0.15;
/** Width of the surround ring, CSS px. */
export const SURROUND_PX = 6;

// ---------- PNG ----------

/**
 * Decodes the PNGs Playwright writes: 8-bit RGB or RGBA, not interlaced. Anything else throws, so a
 * change in the screenshot format is an error, never a silently wrong colour share.
 */
export function decodePng(buf: Uint8Array): Rgba {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  if (b.length < 8 || b.readUInt32BE(0) !== 0x89504e47 || b.readUInt32BE(4) !== 0x0d0a1a0a) throw new Error('not a PNG');
  let off = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idat: Buffer[] = [];
  while (off + 8 <= b.length) {
    const len = b.readUInt32BE(off);
    const type = b.toString('latin1', off + 4, off + 8);
    const data = b.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    off += 12 + len;
  }
  if (!width || !height) throw new Error('PNG has no IHDR');
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6) || interlace !== 0) {
    throw new Error(`unsupported PNG (bit depth ${bitDepth}, colour type ${colorType}, interlace ${interlace})`);
  }
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idat));
  if (raw.length < height * (stride + 1)) throw new Error('PNG data is short');
  const out = new Uint8Array(width * height * 4);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = new Uint8Array(stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0;
      const up = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let v = line[i];
      if (filter === 1) v += a;
      else if (filter === 2) v += up;
      else if (filter === 3) v += (a + up) >> 1;
      else if (filter === 4) {
        const p = a + up - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c;
      } else if (filter !== 0) throw new Error(`bad PNG filter ${filter}`);
      cur[i] = v & 0xff;
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      out[o] = cur[x * bpp];
      out[o + 1] = cur[x * bpp + 1];
      out[o + 2] = cur[x * bpp + 2];
      out[o + 3] = bpp === 4 ? cur[x * bpp + 3] : 255;
    }
    prev = cur;
  }
  return { width, height, data: out };
}

// ---------- colour ----------

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function hexOf(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
}

function rgbOfHex(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** OKLab of an sRGB colour (Björn Ottosson's matrices). */
export function oklab(r: number, g: number, b: number): [number, number, number] {
  const lr = srgbToLinear(r), lg = srgbToLinear(g), lb = srgbToLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function chromaOfHex(hex: string): number {
  const [, a, b] = oklab(...rgbOfHex(hex));
  return Math.round(Math.hypot(a, b) * 1000) / 1000;
}

/** WCAG 2 contrast ratio of two `#rrggbb` colours, rounded to 2 decimals. */
export function wcagRatio(hexA: string, hexB: string): number {
  const lum = (hex: string) => {
    const [r, g, b] = rgbOfHex(hex);
    return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
  };
  const [x, y] = [lum(hexA), lum(hexB)].sort((p, q) => q - p);
  return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100;
}

/** Pixel counts per 4-bit-per-channel bucket, with each bucket's summed colour (for its mean). */
interface Buckets {
  count: Map<number, number>;
  sum: Map<number, [number, number, number]>;
  total: number;
}

function bucketsOf(img: Rgba, x0 = 0, y0 = 0, x1 = img.width, y1 = img.height, skip?: (x: number, y: number) => boolean): Buckets {
  const count = new Map<number, number>();
  const sum = new Map<number, [number, number, number]>();
  let total = 0;
  const xa = Math.max(0, Math.floor(x0)), ya = Math.max(0, Math.floor(y0));
  const xb = Math.min(img.width, Math.ceil(x1)), yb = Math.min(img.height, Math.ceil(y1));
  for (let y = ya; y < yb; y++) {
    for (let x = xa; x < xb; x++) {
      if (skip?.(x, y)) continue;
      const o = (y * img.width + x) * 4;
      const r = img.data[o], g = img.data[o + 1], b = img.data[o + 2];
      const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      count.set(k, (count.get(k) ?? 0) + 1);
      const s = sum.get(k);
      if (s) { s[0] += r; s[1] += g; s[2] += b; } else sum.set(k, [r, g, b]);
      total++;
    }
  }
  return { count, sum, total };
}

function meanHex(bk: Buckets, k: number): string {
  const s = bk.sum.get(k)!, n = bk.count.get(k)!;
  return hexOf(s[0] / n, s[1] / n, s[2] / n);
}

/**
 * The colours of an image, largest first. Pixels go into 4-bit-per-channel buckets; buckets are then
 * merged, largest first, into the first cluster whose colour is within CLUSTER_DISTANCE in OKLab, so
 * the anti-aliased edge of a button joins the button or the page rather than making colours of its own.
 */
export function colourClusters(img: Rgba, keep = COLOUR_CLUSTERS_KEPT, minShare = MIN_CLUSTER_SHARE): ColourCluster[] {
  const bk = bucketsOf(img);
  if (!bk.total) return [];
  const keys = [...bk.count.keys()].sort((a, b) => bk.count.get(b)! - bk.count.get(a)!);
  const clusters: { hex: string; lab: [number, number, number]; n: number }[] = [];
  for (const k of keys) {
    const hex = meanHex(bk, k);
    const lab = oklab(...rgbOfHex(hex));
    const n = bk.count.get(k)!;
    const near = clusters.find((c) => Math.hypot(c.lab[0] - lab[0], c.lab[1] - lab[1], c.lab[2] - lab[2]) < CLUSTER_DISTANCE);
    if (near) near.n += n;
    else clusters.push({ hex, lab, n });
  }
  return clusters
    .sort((a, b) => b.n - a.n)
    .map((c) => ({ hex: c.hex, share: Math.round((c.n / bk.total) * 10000) / 10000, chroma: chromaOfHex(c.hex) }))
    .filter((c) => c.share >= minShare)
    .slice(0, keep);
}

function dominant(bk: Buckets): { hex: string; share: number } | null {
  let best = -1, bestN = 0;
  for (const [k, n] of bk.count) if (n > bestN) { best = k; bestN = n; }
  return best < 0 ? null : { hex: meanHex(bk, best), share: bestN / bk.total };
}

/**
 * The fill of each action box against its surround, read off the screenshot (so a gradient, an
 * image or an oklch() colour is judged by how it looks). Boxes too tall or too large to be a button
 * (cards, banners) are left out, as are boxes without a solid fill. `apca` is filled in by the caller
 * (the contrast pass has colorjs.io); here it is null.
 */
export function actionFills(img: Rgba, boxes: ActionBox[], keep = ACTIONS_KEPT): ActionFill[] {
  const out: ActionFill[] = [];
  const area = img.width * img.height;
  for (const b of boxes) {
    if (b.height > MAX_ACTION_HEIGHT || b.width * b.height > MAX_ACTION_AREA_SHARE * area) continue;
    const inset = Math.min(3, Math.floor(Math.min(b.width, b.height) / 4));
    const inner = bucketsOf(img, b.x + inset, b.y + inset, b.x + b.width - inset, b.y + b.height - inset);
    const fill = dominant(inner);
    if (!fill || fill.share < SOLID_FILL_SHARE) continue;
    const inBox = (x: number, y: number) => x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height;
    const ring = bucketsOf(img, b.x - SURROUND_PX, b.y - SURROUND_PX, b.x + b.width + SURROUND_PX, b.y + b.height + SURROUND_PX, inBox);
    const surround = dominant(ring);
    if (!surround) continue;
    out.push({
      name: b.name, tag: b.tag,
      box: { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) },
      fill: fill.hex, fillShare: Math.round(fill.share * 100) / 100, surround: surround.hex,
      ratio: wcagRatio(fill.hex, surround.hex), apca: null,
    });
    if (out.length >= keep) break;
  }
  return out;
}

/**
 * Runs in the probe's page (read-only): the boxes of the enabled, visible actions that intersect the
 * first viewport, in viewport coordinates. An action inside another action is left out (its outer
 * one is the control).
 */
export const ACTION_BOXES_SCRIPT = `(() => {
  const sel = 'button,a[href],[role="button"],[role="link"],input[type="submit"],input[type="button"],input[type="reset"],summary';
  const out = [];
  for (const el of document.querySelectorAll(sel)) {
    if (el.parentElement && el.parentElement.closest(sel)) continue;
    if (el.closest('[aria-hidden="true"],[inert]')) continue;
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
    const cs = getComputedStyle(el);
    if (cs.visibility !== 'visible' || parseFloat(cs.opacity) === 0) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) continue;
    if (r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth) continue;
    const name = (el.getAttribute('aria-label') || el.innerText || el.value || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
    out.push({ name, tag: el.tagName.toLowerCase(), x: r.left, y: r.top, width: r.width, height: r.height });
  }
  return out;
})()`;

// ---------- judging (the digest) ----------

/** `measure.laws` (src/config.ts): the thresholds the digest judges the three measures by. */
export interface UiLawsConfig {
  /** Von Restorff: primary-styled actions a screen should have (more is flagged). */
  primaryActionsTarget: number;
  /** An action is primary-styled when its fill reaches this WCAG ratio against its surround. */
  primaryMinRatio: number;
  /** 60-30-10: a cluster beyond the top two counts as accent when its chroma reaches this. */
  accentMinChroma: number;
  /** 60-30-10: the accent share above which a screen is flagged (about 10% is the rule). */
  accentMaxShare: number;
  /** Zeigarnik: a flow with more steps than this must show its progress on every step. */
  progressMinSteps: number;
}

export interface PrimaryActions {
  /** Primary-styled actions in the first viewport. */
  count: number;
  /** Each one: name, fill, surround, WCAG ratio and APCA Lc (fill against surround), most prominent first. */
  actions: { name: string; fill: string; surround: string; ratio: number; apca: number | null }[];
  /** How far the most prominent one stands out: its ratio, and the highest ratio of any other filled action (1 when none). */
  standout: { ratio: number; nextRatio: number } | null;
}

export interface ColourShare {
  /** The three largest colours. */
  top: ColourCluster[];
  dominant: number;
  secondary: number;
  /** Summed share of the coloured clusters (chroma >= accentMinChroma) beyond the top two. */
  accent: number;
  accentColours: string[];
}

export function primaryActionsOf(s: UiLawsSample, cfg: UiLawsConfig): PrimaryActions {
  const ranked = [...s.actions].sort((a, b) => b.ratio - a.ratio);
  const primary = ranked.filter((a) => a.ratio >= cfg.primaryMinRatio);
  const rest = ranked.filter((a) => a.ratio < cfg.primaryMinRatio);
  return {
    count: primary.length,
    actions: primary.map((a) => ({ name: a.name, fill: a.fill, surround: a.surround, ratio: a.ratio, apca: a.apca })),
    standout: primary.length ? { ratio: primary[0].ratio, nextRatio: primary[1]?.ratio ?? rest[0]?.ratio ?? 1 } : null,
  };
}

export function colourShareOf(s: UiLawsSample, cfg: UiLawsConfig): ColourShare {
  const c = s.colours;
  const accentClusters = c.slice(2).filter((x) => x.chroma >= cfg.accentMinChroma);
  const round = (n: number) => Math.round(n * 10000) / 10000;
  return {
    top: c.slice(0, 3),
    dominant: c[0]?.share ?? 0,
    secondary: c[1]?.share ?? 0,
    accent: round(accentClusters.reduce((n, x) => n + x.share, 0)),
    accentColours: accentClusters.map((x) => x.hex),
  };
}

/** How a state shows where the user is in a sequence, or null if it does not; undefined when the snapshot did not record it. */
export type ProgressKind = 'progressbar' | 'step-list' | 'step-text';

export function progressIndicatorOf(s: Pick<State, 'stepMarkers'>): ProgressKind | null | undefined {
  const m: StepMarkers | null = s.stepMarkers;
  if (!m) return undefined;
  if (m.progressbar) return 'progressbar';
  if (m.stepList || m.ariaCurrentStep) return 'step-list';
  if (m.text) return 'step-text';
  // Snapshots taken before PANT-3229 did not look for progress bars or step lists.
  if (m.progressbar === undefined || m.stepList === undefined) return undefined;
  return null;
}
