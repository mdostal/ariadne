// Builds the static chart site: index.html + viewer + vendored Cytoscape/ELK + data.js + screenshots
// + one static SVG per snapshot. No server needed: it opens from file:// and publishes as a page.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DigestConfig } from './config.ts';
import { chartData, chartSnapshot, nodeSize, type ChartData, type ChartSnapshot, type MeasuresLike } from './chart.ts';
import type { ChartConfig } from './chart-config.ts';
import { layoutSnapshot } from './chart-layout.ts';
import { readScreenshotIn } from './read/screenshot.ts';
import { isScreenshotPath } from './read/validate.ts';
import { readGraphJson } from './store.ts';
import './viewer/shared.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const VIEWER_DIR = join(HERE, 'viewer');
const require = createRequire(import.meta.url);

interface Shared {
  renderSvg(opts: unknown): string;
}
const shared = (globalThis as unknown as { AriadneShared: Shared }).AriadneShared;

/** Vendored browser files: [package, file in package, name in site vendor/]. */
const VENDOR: [string, string, string][] = [
  ['cytoscape', 'dist/cytoscape.min.js', 'cytoscape.min.js'],
  ['cytoscape', 'LICENSE', 'cytoscape.LICENSE.txt'],
  ['elkjs', 'lib/elk-api.js', 'elk-api.js'],
  ['elkjs', 'lib/elk-worker.min.js', 'elk-worker.min.js'],
  ['elkjs', 'lib/elk.bundled.js', 'elk.bundled.js'],
  ['elkjs', 'LICENSE.md', 'elkjs.LICENSE.md'],
];

/** A file inside an installed package. Walks up from its entry point: `exports` may hide package.json. */
function pkgFile(pkg: string, file: string): string {
  let dir = dirname(require.resolve(pkg));
  while (!existsSync(join(dir, 'package.json')) || basename(dir) !== pkg) {
    const up = dirname(dir);
    if (up === dir) throw new Error(`cannot find package ${pkg}`);
    dir = up;
  }
  return join(dir, file);
}

/** A run directory or a graph.json path -> run directory. */
export function runDirOf(p: string): string {
  return p.endsWith('.json') ? dirname(p) : p;
}

export interface BuildSiteOptions {
  runs: string[];
  outDir: string;
  config: ChartConfig;
  /** For runs without measures.json: the target config's `measure` block and allowed origins. */
  measureConfig?: DigestConfig;
  allowedOrigins?: string[];
  title?: string;
  ariadneVersion: string;
  /** Skip the build-time layout (the viewer lays out in the browser instead). */
  noLayout?: boolean;
  log?: (m: string) => void;
}

export interface BuildSiteResult {
  data: ChartData;
  files: string[];
}

/** Static SVG of a whole snapshot at its build-time layout. */
export function snapshotSvg(snap: ChartSnapshot, cfg: Pick<ChartConfig, 'scoreBins' | 'nodeSize'>, title: string, theme: 'light' | 'dark' = 'light'): string {
  return shared.renderSvg({
    title,
    subtitle: `${snap.role} · ${snap.viewport.name} ${snap.viewport.width}x${snap.viewport.height} · ${snap.nodes.length} screens, ${snap.edges.length} links · score: ${snap.scoreSource} · ${snap.startedAt.slice(0, 10)}`,
    theme,
    bins: cfg.scoreBins,
    nodes: snap.nodes.filter((n) => n.x !== undefined).map((n) => ({
      id: n.id, x: n.x, y: n.y, d: nodeSize(n.m.controls ?? 0, cfg.nodeSize), score: n.score, label: n.label, heavy: n.heavy, deadEnd: n.deadEnd,
    })),
    edges: snap.edges.map((e) => ({ from: e.from, to: e.to })),
    sections: snap.sections.filter((s) => s.w).map((s) => ({ x: s.x, y: s.y, w: s.w, h: s.h, label: `${s.label} (${s.count})` })),
  });
}

export async function buildSite(opts: BuildSiteOptions): Promise<BuildSiteResult> {
  const log = opts.log ?? (() => {});
  const out = resolve(opts.outDir);
  mkdirSync(join(out, 'vendor'), { recursive: true });
  const files: string[] = [];
  const snaps: ChartSnapshot[] = [];
  for (const run of opts.runs) {
    const dir = runDirOf(run);
    const graph = readGraphJson(join(dir, 'graph.json'));
    const mFile = join(dir, 'measures.json');
    const measures = existsSync(mFile) ? (JSON.parse(readFileSync(mFile, 'utf8')) as MeasuresLike) : null;
    const screenshots: Record<string, string> = {};
    // State.screenshot is the crawler's masked full-page image (screens/<id>.webp|png, D8). The path
    // comes from graph.json, so it is checked and read through the read library's confined reader:
    // only a real image file directly in this run's screens/ is copied into the site.
    for (const s of graph.states) {
      const path = s.screenshot?.path;
      if (!isScreenshotPath(path)) continue;
      const shot = readScreenshotIn(resolve(dir), join(resolve(dir), path));
      if (!shot) continue;
      const rel = `shots/${graph.snapshot.id}/${basename(path)}`;
      mkdirSync(dirname(join(out, rel)), { recursive: true });
      writeFileSync(join(out, rel), shot.bytes);
      screenshots[s.id] = rel;
    }
    const snap = chartSnapshot({ graph, measures, screenshots, measureConfig: opts.measureConfig, allowedOrigins: opts.allowedOrigins }, opts.config);
    if (snap.measuresStale) log(`${graph.snapshot.id}: measures.json misses states (crawl resumed after measuring?); computed fresh measures. Rerun ariadne digest.`);
    if (!opts.noLayout) await layoutSnapshot(snap, opts.config);
    snaps.push(snap);
    log(`${graph.snapshot.id}: ${snap.nodes.length} screens, ${snap.edges.length} links, ${snap.flows.length} flows, score ${snap.scoreSource}, ${Object.keys(screenshots).length} screenshots`);
  }
  if (!snaps.length) throw new Error('No runs given');
  const title = opts.title ?? `Ariadne: ${[...new Set(snaps.map((s) => s.target))].join(', ')}`;
  const data = chartData(snaps, opts.config, { title, ariadneVersion: opts.ariadneVersion });

  const write = (rel: string, text: string) => {
    mkdirSync(dirname(join(out, rel)), { recursive: true });
    writeFileSync(join(out, rel), text);
    files.push(rel);
  };
  // data.js, not data.json: a <script> loads from file:// where fetch() would be blocked.
  write('data.js', `window.ARIADNE_DATA = ${JSON.stringify(data).replace(/</g, '\\u003c')};\n`);
  for (const f of ['viewer.js', 'viewer.css', 'shared.js']) {
    copyFileSync(join(VIEWER_DIR, f), join(out, f));
    files.push(f);
  }
  const html = readFileSync(join(VIEWER_DIR, 'index.html'), 'utf8').replace(/\{\{TITLE\}\}/g, escapeHtml(title));
  write('index.html', html);
  for (const [pkg, file, name] of VENDOR) {
    copyFileSync(pkgFile(pkg, file), join(out, 'vendor', name));
    files.push(`vendor/${name}`);
  }
  if (!opts.noLayout) {
    for (const s of snaps) write(`svg/${s.id}.svg`, snapshotSvg(s, opts.config, title));
  }
  return { data, files };
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
