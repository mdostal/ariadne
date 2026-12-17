#!/usr/bin/env node
// Serves site/dist/ for local review, under the same base path as GitHub Pages (default /ariadne/),
// on 127.0.0.1 only. Usage: node serve.mjs [port]   (SITE_BASE overrides the base path)
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('./dist/', import.meta.url));
const BASE = (process.env.SITE_BASE ?? '/ariadne/').replace(/\/?$/, '/');
const port = Number(process.argv[2] ?? 4390);
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8',
};
function send(res, status, file) {
  res.writeHead(status, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
  createReadStream(file).pipe(res);
}
createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/' || url.pathname === BASE.slice(0, -1)) {
    res.writeHead(302, { location: BASE });
    return res.end();
  }
  if (!url.pathname.startsWith(BASE)) return send(res, 404, join(ROOT, '404.html'));
  let p = normalize(decodeURIComponent(url.pathname.slice(BASE.length)));
  if (p.startsWith('..')) return send(res, 404, join(ROOT, '404.html'));
  let file = join(ROOT, p);
  if (existsSync(file) && statSync(file).isDirectory()) {
    if (!url.pathname.endsWith('/')) {
      res.writeHead(301, { location: `${url.pathname}/` });
      return res.end();
    }
    file = join(file, 'index.html');
  }
  if (!existsSync(file)) return send(res, 404, join(ROOT, '404.html'));
  send(res, 200, file);
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}${BASE}`));
