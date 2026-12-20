// Size of the crawl's screenshots re-encoded lossy, in headless Chromium (canvas.toBlob): WebP q=0.8
// for images up to 16,383 px, JPEG q=0.8 for taller ones (the PNG fallback). Reads images only.
// Usage: node reencode.mjs [--out <dir>] <image>...
//   --out <dir>  also write the re-encoded images there, under their own names (perf-lossy-webp-check):
//                each WebP as lossy WebP at q=0.8; a PNG (a page above 16,383 px) is copied as it is,
//                since the crawler keeps PNG for tall pages. The folder must not hold any input: no
//                image is ever rewritten in place. The printed sizes are then those of the written files.
import { chromium } from 'playwright';
import { copyFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

const args = process.argv.slice(2);
let out = null;
if (args[0] === '--out') {
  if (!args[1]) throw new Error('--out needs a folder');
  out = resolve(args[1]);
  args.splice(0, 2);
  mkdirSync(out, { recursive: true });
  const outReal = realpathSync(out);
  for (const f of args) if (realpathSync(dirname(resolve(f))) === outReal) throw new Error(`--out ${out} holds the input ${f}; write elsewhere`);
}
const browser = await chromium.launch();
const page = await browser.newPage();
let inB = 0, outB = 0; const rows = [];
for (const f of args) {
  const bytes = readFileSync(f);
  const type = f.endsWith('.png') ? 'image/png' : 'image/webp';
  if (out && type === 'image/png') {
    copyFileSync(f, join(out, basename(f)));
    inB += bytes.length; outB += bytes.length;
    rows.push({ f: basename(f), in: bytes.length, fmt: 'image/png (kept)', out: bytes.length });
    continue;
  }
  const r = await page.evaluate(async ({ b64, type, write }) => {
    const img = new Image(); img.src = `data:${type};base64,${b64}`; await img.decode();
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0);
    const fmt = c.height > 16383 ? 'image/jpeg' : 'image/webp';
    const blob = await new Promise((res) => c.toBlob(res, fmt, 0.8));
    let data = null;
    if (write) {
      const u8 = new Uint8Array(await blob.arrayBuffer());
      let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
      data = btoa(s);
    }
    return { w: c.width, h: c.height, fmt, out: blob.size, data };
  }, { b64: bytes.toString('base64'), type, write: out !== null });
  if (out) writeFileSync(join(out, basename(f)), Buffer.from(r.data, 'base64'), { mode: 0o600 });
  delete r.data;
  inB += bytes.length; outB += r.out; rows.push({ f: basename(f), in: bytes.length, ...r });
}
const n = rows.length || 1;
console.log(JSON.stringify({
  images: rows.length, inMB: +(inB / 1e6).toFixed(1), outMB: +(outB / 1e6).toFixed(1), ratio: +(outB / inB).toFixed(3),
  inBytesPerImage: Math.round(inB / n), outBytesPerImage: Math.round(outB / n), ...(out ? { out } : {}),
}));
for (const r of rows.slice(0, 6)) console.log(JSON.stringify(r));
await browser.close();
