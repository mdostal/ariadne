#!/usr/bin/env node
// A standalone fixture: only Node and the caller's installed Ariadne CLI are used.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { parseArgs } from 'node:util';
import { once } from 'node:events';

const { values } = parseArgs({ options: { cli: { type: 'string' }, out: { type: 'string' } } });
if (!values.cli || !values.out) throw new Error('Usage: node sample.mjs --cli /path/to/ariadne --out /path/to/new-output');
const cli = resolve(values.cli);
const out = resolve(values.out);
// Never overwrite or accidentally pair a previous sample's snapshots.
await mkdir(out, { recursive: false, mode: 0o700 });
let phase = 'before';
const server = createServer((req, res) => {
  if (req.url === '/robots.txt') { res.end('User-agent: *\nAllow: /\n'); return; }
  if (!['/', '/archive'].includes(req.url) || (phase === 'after' && req.url === '/archive')) {
    res.writeHead(404); res.end('Not found'); return;
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width">
    <title>Sample desk</title><style>
    body { font: 16px system-ui; color: #161616; background: #fff; margin: 24px; }
    a { color: #003366; } .warning { color: ${phase === 'after' ? '#ccc' : '#222'}; }
    @media(prefers-color-scheme:dark) { body {color:#eee;background:#111} a{color:#aaddff}
      .warning {color:${phase === 'after' ? '#333' : '#eee'}} }
    </style></head><body><nav aria-label="Main"><a href="/">Home</a>
    ${phase === 'before' ? '<a href="/archive">Archive</a>' : ''}</nav><main>
    <h1>${req.url === '/' ? 'Sample desk' : 'Archive'}</h1>
    <p class="warning">Read this status before continuing.</p>
    ${phase === 'after' ? Array.from({ length: 14 }, (_, i) => `<section><h2>Detail ${i + 1}</h2><p>${'More information to read and understand. '.repeat(12)}</p></section>`).join('') : ''}
    </main></body></html>`);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const url = `http://127.0.0.1:${server.address().port}/`;

async function run(args, notable = false) {
  const child = spawn(process.execPath, [cli, ...args], {
    stdio: 'inherit', env: { ...process.env, ARIADNE_RUNS: join(out, phase) },
  });
  const [code] = await once(child, 'close');
  if (code !== 0 && !(notable && code === 3)) throw new Error(`${args[0]} exited ${code}`);
}
async function json(path) { return JSON.parse(await readFile(path, 'utf8')); }
const configPath = join(out, 'config.json');
const pairs = {};
try {
  for (phase of ['before', 'after']) {
    const runs = join(out, phase);
    await writeFile(configPath, JSON.stringify({
      target: 'skill-sample', startUrl: url, role: { name: 'visitor' }, outDir: runs,
      budget: { maxStates: 8, maxDepth: 3, timeLimitSec: 90 },
      politeness: { actionDelayMs: 250, maxLoadAvg: 0 },
      contrast: { maxStates: 8, uiLaws: false },
      diff: { expectRoutes: ['^/archive$'], pixels: { enabled: false } },
    }, null, 2));
    // Preserve the exact config used for each version.
    await writeFile(join(out, `${phase}-config.json`), await readFile(configPath));
    await run(['crawl', '--config', configPath, '--viewports', 'desktop,mobile', '--app-version', phase]);
    pairs[phase] = {};
    for (const entry of await readdir(runs, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith('skill-sample-')) continue;
      const dir = join(runs, entry.name);
      const graph = await json(join(dir, 'graph.json'));
      const viewport = graph.snapshot.viewport.name;
      if (pairs[phase][viewport]) throw new Error(`Duplicate ${phase}/${viewport}`);
      pairs[phase][viewport] = dir;
      await run(['contrast', '--config', configPath, dir]);
      await run(['features', dir]);
      await run(['digest', '--config', configPath, dir, '--md', join(dir, 'digest.md')]);
    }
  }
  const reports = ['# Sample UI change\n\nSynthetic loopback app: more text, lower contrast and Archive removed.\n'];
  for (const viewport of ['desktop', 'mobile']) {
    const before = pairs.before[viewport], after = pairs.after[viewport];
    if (!before || !after) throw new Error(`Missing viewport ${viewport}`);
    const report = join(out, `${viewport}.md`);
    await run(['diff', '--config', configPath, before, after, '--md', report, '--fail-on-notable'], true);
    const diff = await json(join(after, 'diff.json'));
    reports.push(`\n## ${viewport}: complexity interpretation\n\nMean complexity: ${diff.old.meanScore} → ${diff.new.meanScore}. The screen set changed, so this is not a matched-screen average.\n`);
    for (const added of diff.screensAdded) {
      const removed = diff.screensRemoved.filter(screen => screen.route === added.route);
      if (removed.length === 1 && diff.screensAdded.filter(screen => screen.route === added.route).length === 1) {
        reports.push(`- ${added.route}: replaced signature; old score ${removed[0].score}, new score ${added.score}. The matched-state complexity headline excludes this replacement.\n`);
      }
    }
    reports.push(await readFile(report, 'utf8'));
    const oldFeatures = await json(join(before, 'features.json'));
    const newFeatures = await json(join(after, 'features.json'));
    const ids = new Set(newFeatures.features.map(f => f.id));
    const missing = oldFeatures.features.filter(f => !ids.has(f.id));
    reports.push(`\n## ${viewport}: features no longer observed\n\n${missing.map(f => `- ${f.name} (${f.routePrefix}); id: ${f.id}`).join('\n') || 'None.'}\n\nInventory differences are observations, not proof of deletion in an arbitrary app.\n`);
    const contrast = await json(join(after, 'contrast.json'));
    const graph = await json(join(after, 'graph.json'));
    reports.push(`\n## ${viewport}: current contrast checks\n\nCoverage: ${JSON.stringify(contrast.coverage)}\n`);
    for (const [id, themes] of Object.entries(contrast.states)) {
      for (const [theme, result] of Object.entries(themes)) {
        reports.push(`- ${graph.states.find(state => state.id === id)?.route ?? id}, ${theme}: ${result.status}; ${result.failures} failures; ${result.needsReview} need manual review.\n`);
        for (const node of result.nodes) reports.push(`  - ${node.target}: ratio ${node.ratio ?? 'unknown'}, required ${node.required ?? 'unknown'}\n`);
      }
    }
  }
  await writeFile(join(out, 'pairs.json'), JSON.stringify(pairs, null, 2));
  await writeFile(join(out, 'report.md'), reports.join('\n'));
  console.log(`Sample report: ${join(out, 'report.md')}`);
} finally {
  server.closeAllConnections();
  await new Promise((done, reject) => server.close(error => error ? reject(error) : done()));
}
