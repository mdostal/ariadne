// Size of the crawl's screenshots re-encoded lossy, in headless Chromium (canvas.toBlob): WebP q=0.8
// for images up to 16,383 px, JPEG q=0.8 for taller ones (the PNG fallback). Reads images only.
// Usage: node reencode.mjs <image>...
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
const browser = await chromium.launch();
const page = await browser.newPage();
let inB = 0, outB = 0; const rows = [];
for (const f of process.argv.slice(2)) {
  const b64 = readFileSync(f).toString('base64'); const type = f.endsWith('.png') ? 'image/png' : 'image/webp';
  const r = await page.evaluate(async ({ b64, type }) => {
    const img = new Image(); img.src = `data:${type};base64,${b64}`; await img.decode();
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0);
    const fmt = c.height > 16383 ? 'image/jpeg' : 'image/webp';
    const blob = await new Promise((res) => c.toBlob(res, fmt, 0.8));
    return { w: c.width, h: c.height, fmt, out: blob.size };
  }, { b64, type });
  const sz = readFileSync(f).length; inB += sz; outB += r.out; rows.push({ f: f.split('/').pop(), in: sz, ...r });
}
console.log(JSON.stringify({ images: rows.length, inMB: +(inB / 1e6).toFixed(1), outMB: +(outB / 1e6).toFixed(1), ratio: +(outB / inB).toFixed(3) }));
for (const r of rows.slice(0, 6)) console.log(JSON.stringify(r));
await browser.close();
