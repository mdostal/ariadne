// Spike (PANT-1387 / D0 open item): does page.ariaSnapshot({ mode: 'ai', boxes: true }) give the
// per-control record Ariadne needs, compared with the in-page collector (src/browser/collect.js)?
// Polite: one browser, a few pages, a delay between pages, mutating requests blocked, nothing clicked.
//   npx tsx spikes/aria-snapshot.ts [--out spikes/out.json] url...
import { readFileSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { chromium, devices } from 'playwright';

const COLLECT_SRC = readFileSync(new URL('../src/browser/collect.js', import.meta.url), 'utf8').trim();
const INTERACTIVE = new Set(['button', 'link', 'textbox', 'searchbox', 'combobox', 'listbox', 'checkbox', 'radio',
  'switch', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'slider', 'spinbutton', 'treeitem']);

type Node = { role?: string; name?: string; ref?: string; box?: { x: number; y: number; width: number; height: number }; url?: string; cursor?: string; children?: Node[] };
function flatten(nodes: unknown, out: Node[] = []): Node[] {
  if (!Array.isArray(nodes)) return out;
  for (const n of nodes as Node[]) {
    if (n && typeof n === 'object') { out.push(n); flatten(n.children, out); }
  }
  return out;
}
const norm = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 160);

const args = process.argv.slice(2);
let outPath = 'spikes/aria-snapshot-result.json';
const oi = args.indexOf('--out');
if (oi >= 0) { outPath = args[oi + 1]; args.splice(oi, 2); }
const urls = args.length ? args : ['https://flayr.social/'];

const browser = await chromium.launch();
const results: unknown[] = [];
for (const vp of ['desktop', 'phone'] as const) {
  const ctx = await browser.newContext(vp === 'desktop'
    ? { viewport: { width: 1280, height: 800 } }
    : { ...devices['iPhone 13'], viewport: { width: 390, height: 844 } });
  await ctx.route('**/*', (r) => ['GET', 'HEAD', 'OPTIONS'].includes(r.request().method()) ? r.continue() : r.abort());
  const page = await ctx.newPage();
  for (const url of urls) {
    while (loadavg()[0] > 30) { console.error(`load ${loadavg()[0].toFixed(1)} > 30, waiting`); await new Promise((r) => setTimeout(r, 30000)); }
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(1000);

    let t = Date.now();
    const raw = (await page.evaluate(`(${COLLECT_SRC})({})`)) as { controls: { role: string; name: string; visibility: string; box: { y: number }; isSubmit: boolean; inForm: boolean; href: string | null; target: string | null; download: boolean; testId: string | null }[] };
    const collectMs = Date.now() - t;

    t = Date.now();
    const yaml = await page.ariaSnapshot({ mode: 'ai', boxes: true });
    const yamlMs = Date.now() - t;
    t = Date.now();
    const json = await page.ariaSnapshotJSON({ mode: 'ai', boxes: true });
    const jsonMs = Date.now() - t;

    const nodes = flatten(json);
    const aria = nodes.filter((n) => n.role && INTERACTIVE.has(n.role));
    const pointerGeneric = nodes.filter((n) => n.cursor === 'pointer' && n.role && !INTERACTIVE.has(n.role));
    const ariaKeys = new Set(aria.map((n) => `${n.role}|${norm(n.name)}`));
    const visibleRaw = raw.controls.filter((c) => c.visibility !== 'hidden');
    const rawKeys = new Set(visibleRaw.map((c) => `${c.role}|${norm(c.name)}`));
    const onlyRaw = [...rawKeys].filter((k) => !ariaKeys.has(k));
    const onlyAria = [...ariaKeys].filter((k) => !rawKeys.has(k));

    // Can a ref be resolved back to an element and its box (clickability without a selector)?
    let refResolves = 0;
    for (const n of aria.slice(0, 10)) {
      if (!n.ref) continue;
      const bb = await page.locator(`aria-ref=${n.ref}`).boundingBox().catch(() => null);
      if (bb) refResolves++;
    }
    const vh = vp === 'desktop' ? 800 : 844;
    const r = {
      url, viewport: vp,
      collector: { ms: collectMs, controls: raw.controls.length, visibleOrFolded: visibleRaw.length,
        folded: raw.controls.filter((c) => c.visibility === 'folded').length,
        submits: raw.controls.filter((c) => c.isSubmit).length, inForm: raw.controls.filter((c) => c.inForm).length,
        withHref: raw.controls.filter((c) => c.href).length, withTestId: raw.controls.filter((c) => c.testId).length },
      aria: { yamlMs, jsonMs, yamlBytes: yaml.length, nodes: nodes.length, interactive: aria.length,
        withRef: aria.filter((n) => n.ref).length, withBox: aria.filter((n) => n.box).length,
        belowFold: aria.filter((n) => n.box && n.box.y >= vh).length,
        zeroBox: aria.filter((n) => n.box && (n.box.width < 1 || n.box.height < 1)).length,
        links: aria.filter((n) => n.role === 'link').length, linksWithUrl: aria.filter((n) => n.role === 'link' && n.url).length,
        pointerNonInteractive: pointerGeneric.length, refResolvesOf10: refResolves },
      overlap: { rawKeys: rawKeys.size, ariaKeys: ariaKeys.size, both: [...rawKeys].filter((k) => ariaKeys.has(k)).length,
        onlyCollector: onlyRaw.slice(0, 15), onlyCollectorCount: onlyRaw.length,
        onlyAria: onlyAria.slice(0, 15), onlyAriaCount: onlyAria.length },
      yamlSample: yaml.split('\n').slice(0, 12).join('\n'),
    };
    console.log(JSON.stringify({ url, vp, collector: r.collector, aria: r.aria, overlap: { ...r.overlap, onlyCollector: undefined, onlyAria: undefined } }));
    results.push(r);
    await page.waitForTimeout(1500);
  }
  await ctx.close();
}
await browser.close();
writeFileSync(outPath, JSON.stringify({ playwright: '1.64.1', date: new Date().toISOString(), results }, null, 2));
