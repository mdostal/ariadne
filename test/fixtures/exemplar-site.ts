// A small, consistent 3-page site for Epic 2's exemplar batch: one header nav, one footer, one style
// sheet, one type scale, on every page. It has no robots.txt (404: everything allowed) and keeps its
// own request log, separate from the main fixture's.
import { createServer, type Server } from 'node:http';
import { closeServer, listen, type Hit } from './server.ts';

export interface ExemplarSite {
  url: string;
  hits: Hit[];
  close(): Promise<void>;
}

const style = `<style>
  body { margin: 0; font: 400 16px/24px Arial, sans-serif; color: #222; background: #fff; }
  header, footer { padding: 16px 24px; background: #f4f6fb; }
  header nav a { margin-right: 16px; color: #1f4fd8; text-decoration: none; }
  main { padding: 24px; max-width: 720px; }
  h1 { font: 700 32px/40px Arial, sans-serif; margin: 0 0 16px; }
  h2 { font: 700 24px/32px Arial, sans-serif; margin: 24px 0 8px; }
  a { color: #1f4fd8; }
</style>`;

const header = `<header><nav aria-label="Main"><a href="/">Home</a><a href="/docs">Docs</a><a href="/contact">Contact</a></nav></header>`;
const footer = `<footer><p>Exemplar site. Test pages only.</p></footer>`;

const pages: Record<string, { title: string; main: string }> = {
  '/': { title: 'Home', main: `<h1>Welcome</h1><p>A small site that keeps one style everywhere.</p><h2>Start here</h2><p><a href="/docs">Read the docs</a></p>` },
  '/docs': { title: 'Docs', main: `<h1>Docs</h1><h2>Install</h2><p>Copy the files and open the home page.</p><h2>Use</h2><p>Every page shares the header and footer.</p>` },
  '/contact': { title: 'Contact', main: `<h1>Contact</h1><p>Write to the team at hello@example.test.</p><p><a href="/">Back home</a></p>` },
};

export async function startExemplarSite(): Promise<ExemplarSite> {
  const hits: Hit[] = [];
  const server: Server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    hits.push({ method: req.method ?? 'GET', path: u.pathname, search: u.search, at: Date.now() });
    const page = pages[u.pathname];
    if (!page) {
      res.writeHead(404, { 'content-type': 'text/html' });
      res.end('<h1>Not found</h1>');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<!doctype html><html lang="en"><head><title>Exemplar ${page.title}</title><meta name="app-version" content="exemplar-1">${style}</head><body>${header}<main>${page.main}</main>${footer}</body></html>`);
  });
  const url = await listen(server);
  return { url, hits, close: () => closeServer(server) };
}
