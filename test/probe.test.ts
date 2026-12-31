import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ProbeRow } from '../src/cli/probe.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = process.env.ARIADNE_CHROMIUM
  ?? join(REPO, '.scratch/host/scratch/ms-playwright/chromium-1248/chrome-linux64/chrome');

const PAGE = `<!doctype html><html><head><title>Probe fixture</title>
<style>body{margin:0} .wide{width:2000px;height:20px;background:#ccc} button{transition:opacity 200ms}</style>
</head><body><main><h1>Home</h1><div class="wide"></div><button id="go">Go</button></main></body></html>`;
const OTHER = `<!doctype html><html><head><title>Other</title></head><body><main><h1>Other</h1><p>fits</p></main></body></html>`;

function serve(): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      res.end();
      return;
    }
    const body = req.url === '/other' ? OTHER : PAGE;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(body);
  });
  return new Promise((resolvePromise, reject) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('no port'));
        return;
      }
      resolvePromise({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test('probe --help prints only the probe usage', () => {
  const r = spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'probe', '--help'], { cwd: REPO, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /ariadne probe --base/);
  assert.doesNotMatch(r.stdout, /ariadne crawl /);
});

test('probe reads overflow and a second route from a static page without editing code', async () => {
  const { server, url } = await serve();
  const out = mkdtempSync(join(tmpdir(), 'ariadne-probe-'));
  try {
    const r = await new Promise<{ status: number | null; stdout: string; stderr: string }>((done, reject) => {
      const child = spawn(process.execPath, [
        '--import', 'tsx', 'src/cli.ts', 'probe',
        '--base', url,
        '--routes', '/,/other',
        '--widths', '390',
        '--schemes', 'light',
        '--motion', 'reduce',
        '--out', out,
        '--click', '#go',
        '--no-screenshots',
        '--json',
      ], {
        cwd: REPO,
        env: { ...process.env, ...(existsSync(CHROME) ? { ARIADNE_CHROMIUM: CHROME } : {}) },
      });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk) => { stdout += chunk; });
      child.stderr.on('data', (chunk) => { stderr += chunk; });
      const timer = setTimeout(() => { child.kill(); reject(new Error(`probe timed out\n${stderr}`)); }, 90_000);
      child.on('close', (status) => { clearTimeout(timer); done({ status, stdout, stderr }); });
    });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const rows = JSON.parse(r.stdout) as ProbeRow[];
    const home = rows.filter((row) => row.route === '/');
    const other = rows.filter((row) => row.route === '/other');
    assert.equal(home.length, 1);
    assert.equal(other.length, 1);
    assert.ok(home.every((row) => (row.overflow ?? 0) > 100), JSON.stringify(home.map((row) => row.overflow)));
    assert.ok(other.every((row) => (row.overflow ?? 1) === 0), JSON.stringify(other.map((row) => row.overflow)));
    assert.equal(other[0].heading, 'Other');
    assert.equal(home[0].click?.ok, true);
    const saved = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8')) as ProbeRow[];
    assert.equal(saved.length, 2);
    assert.ok(home.every((row) => row.url.startsWith(url)));
  } finally {
    await new Promise((done) => server.close(() => done(null)));
  }
});
