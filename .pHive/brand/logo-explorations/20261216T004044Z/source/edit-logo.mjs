// usage: GEMINI_API_KEY=... node edit-logo.mjs <source.png> <instruction.txt> <outdir> <prefix> [variants=3] [model]
import fs from 'node:fs'; import path from 'node:path';
const [src, instrPath, outDir, prefix, v, m] = process.argv.slice(2);
const variants = Number(v || 3), model = m || 'gemini-3-pro-image', key = process.env.GEMINI_API_KEY;
const instr = fs.readFileSync(instrPath, 'utf8').trim(); fs.mkdirSync(outDir, { recursive: true });
const img = fs.readFileSync(src).toString('base64');
async function one(i) {
  for (let a = 0; a < 3; a++) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents: [{ parts: [{ inlineData: { mimeType: 'image/png', data: img } }, { text: instr + `\n\nVariation ${i + 1} of ${variants}.` }] }],
        generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '1:1' } } }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { console.error(`v${i}: HTTP ${r.status} ${j?.error?.message ?? ''}`); continue; }
    const p = j?.candidates?.[0]?.content?.parts?.find(p => p.inlineData?.data);
    if (!p) { console.error(`v${i}: no image`); continue; }
    const f = path.join(outDir, `${prefix}-${i + 1}.png`); fs.writeFileSync(f, Buffer.from(p.inlineData.data, 'base64')); console.log('wrote', f); return;
  }
}
await Promise.all(Array.from({ length: variants }, (_, i) => one(i)));
