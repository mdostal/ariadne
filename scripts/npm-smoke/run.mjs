import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';

const { name } = JSON.parse(readFileSync(process.env.ARIADNE_PACKAGE_MANIFEST ?? '/expected-package.json', 'utf8'));
const server = createServer((req, res) => {
  if (req.url === '/robots.txt') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('User-agent: *\nAllow: /\n');
  } else {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<!doctype html><html lang="en"><title>Package smoke</title><main><h1>Hello Ariadne</h1><p>A local fixture.</p></main></html>');
  }
});
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(Number(process.env.ARIADNE_SMOKE_PORT ?? 3000), 'localhost', resolve);
});
const url = `http://localhost:${server.address().port}`;
try {
  let output = '';
  await new Promise((resolve, reject) => {
    // Installed from a tarball, then invoked by its package name exactly as after release.
    // Offline prevents accidentally resolving an already-published package with that name.
    const child = spawn('npx', ['--offline', name, 'crawl', url], {
      stdio: ['ignore', 'pipe', 'inherit'], timeout: 300_000,
    });
    child.stdout.on('data', (data) => { output += data; process.stdout.write(data); });
    child.once('error', reject);
    child.once('exit', (code) => code === 0 ? resolve() : reject(new Error(`crawl exited ${code}`)));
  });
  const chart = output.match(/^chart: (.+\/index\.html) \(/m)?.[1];
  assert.ok(chart, 'the CLI printed a chart path');
  assert.ok(existsSync(chart), 'the chart exists');
  assert.match(readFileSync(chart, 'utf8'), /<html/i);
  console.log('PASS: unpublished tarball produced a chart with no config or browser cache.');
} finally {
  await new Promise((resolve) => server.close(resolve));
}
