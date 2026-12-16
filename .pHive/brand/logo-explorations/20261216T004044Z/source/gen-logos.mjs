// Logo candidates through Gemini image models (stand-in for the openai-image MCP tool).
// usage: GEMINI_API_KEY=... node gen-logos.mjs <brief.txt> <direction> <outdir> [variants=4] [model]
// Writes <outdir>/0.png..N-1.png and <outdir>/prompt.txt. Never prints the key.
import fs from 'node:fs';
import path from 'node:path';

const [briefPath, direction, outDir, variantsArg, modelArg] = process.argv.slice(2);
const variants = Number(variantsArg || 4);
const model = modelArg || 'gemini-3-pro-image';
const key = process.env.GEMINI_API_KEY;
if (!key) { console.error('GEMINI_API_KEY missing'); process.exit(2); }
const brief = fs.readFileSync(briefPath, 'utf8').trim();
fs.mkdirSync(outDir, { recursive: true });

const prompt = `Design a logo mark for a software product. Brand brief:
${brief}

Concept direction: ${direction}

Requirements: a single simple, original, scalable mark (symbol, optionally with the wordmark "Ariadne" beside or below it), flat vector style, solid colours from the brief, no gradients or photographic texture, no mockups, no extra text, no taglines, centred on a plain off-white background, generous margin, must stay legible at 16px favicon size. Do not imitate any existing company's logo.`;
fs.writeFileSync(path.join(outDir, 'prompt.txt'), prompt + `\n\nmodel: ${model}\nvariants: ${variants}\n`);

async function one(i) {
  const body = {
    contents: [{ parts: [{ text: prompt + `\n\nVariation ${i + 1} of ${variants}: explore a distinctly different take within this direction.` }] }],
    generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '1:1' } },
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) { console.error(`variant ${i}: HTTP ${res.status} ${json?.error?.message ?? ''}`); await new Promise(r => setTimeout(r, 4000)); continue; }
    const part = json?.candidates?.[0]?.content?.parts?.find(p => p.inlineData?.data);
    if (!part) { console.error(`variant ${i}: no image (${json?.candidates?.[0]?.finishReason})`); continue; }
    const file = path.join(outDir, `${i}.png`);
    fs.writeFileSync(file, Buffer.from(part.inlineData.data, 'base64'));
    console.log(`wrote ${file}`);
    return true;
  }
  return false;
}
const ok = await Promise.all(Array.from({ length: variants }, (_, i) => one(i)));
if (ok.some(x => !x)) { console.error('some variants failed'); process.exit(1); }
