// The full-page image at a touch size, stitched from viewport images (finding VQM-08 of visual-qa-mobile).
//
// Why. Playwright's full-page screenshot in Chromium uses captureBeyondViewport, which drops touch emulation
// for the shot: a 768x1024 touch page is drawn with the mouse layout (pointer: fine, hover: hover), so its
// full.png lost every `(pointer: coarse)` rule. A viewport screenshot keeps the emulation. So at a touch size
// the capture scenario ends with a SimMan `look` (one viewport image per scroll stop, FULL_LOOK_STOPS in
// gen-scenarios.ts) in place of `capture full`, and capture.ts joins those images here into full.png.
//
// How. Each image k was taken with the page scrolled to `top_k` CSS px (SimMan's look reports top,
// scrollHeight and clientHeight per stop). In device pixels it covers rows y_k = round(top_k * scale) to
// y_k + its height. The output is the page's scrollHeight (of the last stop) times the scale, and each row
// comes from the EARLIEST image that covers it, so each later image adds only the rows it newly shows at its
// bottom: a sticky or fixed header at the top of the viewport is not repeated down the page. A fixed bar at
// the bottom of the viewport would repeat; no touch size has one (the bottom nav is 421-760 px wide only).
// A row no image covers (a page taller than the stops reach) is refused: the caller fails that run.
//
// The PNG reader takes what Chromium writes: 8-bit RGB or RGBA, not interlaced. The writer writes 8-bit RGBA.
import { deflateSync, inflateSync, crc32 } from 'node:zlib';

export class StitchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StitchError';
  }
}

export interface Rgba { width: number; height: number; data: Buffer }

const SIG = Buffer.from('89504e470d0a1a0a', 'hex');
/** No decoded image larger than this (bytes of RGBA) is made. */
export const MAX_PIXELS_BYTES = 512 * 1024 * 1024;

/** An 8-bit RGB or RGBA, non-interlaced PNG as RGBA pixels. Throws StitchError on anything else. */
export function decodePng(buf: Buffer): Rgba {
  if (buf.length < 33 || !buf.subarray(0, 8).equals(SIG)) throw new StitchError('not a PNG');
  let off = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat: Buffer[] = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('latin1', off + 4, off + 8);
    const body = buf.subarray(off + 8, off + 8 + len);
    if (body.length !== len) throw new StitchError('a PNG chunk is cut short');
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const depth = body[8];
      const colour = body[9];
      if (depth !== 8 || (colour !== 2 && colour !== 6) || body[12] !== 0) throw new StitchError('the PNG is not 8-bit RGB or RGBA without interlace');
      channels = colour === 6 ? 4 : 3;
    } else if (type === 'IDAT') {
      idat.push(body);
    } else if (type === 'IEND') {
      break;
    }
    off += 12 + len;
  }
  if (channels === 0 || width === 0 || height === 0) throw new StitchError('the PNG has no usable header');
  if (width * height * 4 > MAX_PIXELS_BYTES) throw new StitchError('the PNG is too large to read');
  const stride = width * channels;
  const raw = inflateSync(Buffer.concat(idat), { maxOutputLength: (stride + 1) * height });
  if (raw.length !== (stride + 1) * height) throw new StitchError('the PNG pixel data has the wrong length');
  // Unfilter in place into one buffer of rows (each row reads the row above, already unfiltered).
  const px = Buffer.alloc(stride * height);
  const ch = channels;
  for (let y = 0; y < height; y++) {
    const src = y * (stride + 1) + 1;
    const filter = raw[src - 1];
    const row = y * stride;
    const up = row - stride;
    if (filter === 0) {
      raw.copy(px, row, src, src + stride);
    } else if (filter === 1) {
      for (let x = 0; x < stride; x++) px[row + x] = ((raw[src + x] as number) + (x >= ch ? (px[row + x - ch] as number) : 0)) & 0xff;
    } else if (filter === 2) {
      if (y === 0) raw.copy(px, row, src, src + stride);
      else for (let x = 0; x < stride; x++) px[row + x] = ((raw[src + x] as number) + (px[up + x] as number)) & 0xff;
    } else if (filter === 3) {
      for (let x = 0; x < stride; x++) {
        const a = x >= ch ? (px[row + x - ch] as number) : 0;
        const b = y > 0 ? (px[up + x] as number) : 0;
        px[row + x] = ((raw[src + x] as number) + ((a + b) >> 1)) & 0xff;
      }
    } else if (filter === 4) {
      for (let x = 0; x < stride; x++) {
        const a = x >= ch ? (px[row + x - ch] as number) : 0;
        const b = y > 0 ? (px[up + x] as number) : 0;
        const c = x >= ch && y > 0 ? (px[up + x - ch] as number) : 0;
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        px[row + x] = ((raw[src + x] as number) + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff;
      }
    } else {
      throw new StitchError('the PNG uses an unknown row filter');
    }
  }
  if (ch === 4) return { width, height, data: px };
  const out = Buffer.alloc(width * height * 4, 255);
  for (let i = 0, o = 0; i < px.length; i += 3, o += 4) {
    out[o] = px[i] as number;
    out[o + 1] = px[i + 1] as number;
    out[o + 2] = px[i + 2] as number;
  }
  return { width, height, data: out };
}

function chunk(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])) >>> 0, 0);
  return Buffer.concat([head, body, crc]);
}

/** RGBA pixels as an 8-bit RGBA PNG (row filter Up, which suits screenshots). */
export function encodePng(img: Rgba): Buffer {
  const stride = img.width * 4;
  const raw = Buffer.alloc((stride + 1) * img.height);
  for (let y = 0; y < img.height; y++) {
    const at = y * (stride + 1);
    raw[at] = 2;
    for (let x = 0; x < stride; x++) {
      const v = img.data[y * stride + x] as number;
      const up = y > 0 ? (img.data[(y - 1) * stride + x] as number) : 0;
      raw[at + 1 + x] = (v - up) & 0xff;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.width, 0);
  ihdr.writeUInt32BE(img.height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** One stop of a SimMan look: the scroll position it reported, in CSS px. */
export interface LookStop { top: number; scrollHeight: number; clientHeight: number }

/** The scroll entries of a look step from SimMan's --json report (`look.scroll`), checked; StitchError otherwise. */
export function lookStops(step: unknown, count: number): LookStop[] {
  const look = typeof step === 'object' && step !== null ? (step as Record<string, unknown>).look : undefined;
  const scroll = typeof look === 'object' && look !== null ? (look as Record<string, unknown>).scroll : undefined;
  if (!Array.isArray(scroll) || scroll.length !== count) throw new StitchError(`the look step does not report ${count} scroll positions`);
  return scroll.map((s, k) => {
    const r = (typeof s === 'object' && s !== null ? s : {}) as Record<string, unknown>;
    const ok = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
    if (!ok(r.top) || !ok(r.scrollHeight) || !ok(r.clientHeight) || r.clientHeight === 0) throw new StitchError(`the scroll position of stop ${k} is not three numbers`);
    return { top: r.top, scrollHeight: r.scrollHeight, clientHeight: r.clientHeight };
  });
}

/**
 * Joins viewport images (PNG bytes, one per stop, each the device's viewport) into one full-page PNG, as the
 * header says. `scale` is the device scale factor. Throws StitchError on a size mismatch or an uncovered row.
 */
export function stitchFullPage(shots: readonly Buffer[], stops: readonly LookStop[], scale: number): Buffer {
  if (shots.length === 0 || shots.length !== stops.length) throw new StitchError('one image per scroll stop is needed');
  const imgs = shots.map(decodePng);
  const { width, height } = imgs[0] as Rgba;
  if (imgs.some((im) => im.width !== width || im.height !== height)) throw new StitchError('the look images differ in size');
  const last = stops[stops.length - 1] as LookStop;
  const outH = Math.max(height, Math.round(last.scrollHeight * scale));
  if (width * outH * 4 > MAX_PIXELS_BYTES) throw new StitchError('the stitched page is too large');
  const out = Buffer.alloc(width * outH * 4);
  const order = imgs.map((im, k) => ({ im, y: Math.round((stops[k] as LookStop).top * scale) })).sort((a, b) => a.y - b.y);
  const rowBytes = width * 4;
  let covered = 0;
  for (const { im, y } of order) {
    if (y > covered) throw new StitchError(`rows ${covered} to ${y} of the page are in no image: the page is taller than the stops reach`);
    const end = Math.min(y + height, outH);
    if (end <= covered) continue;
    im.data.copy(out, covered * rowBytes, (covered - y) * rowBytes, (end - y) * rowBytes);
    covered = end;
  }
  if (covered < outH) throw new StitchError(`rows ${covered} to ${outH} of the page are in no image: the page is taller than the stops reach`);
  return encodePng({ width, height: outH, data: out });
}
