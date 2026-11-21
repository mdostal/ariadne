// Tiny fixture app for crawler integration tests. Records every request so tests can prove that
// risky controls were never activated.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const nav = `<nav><a href="/">Home</a> <a href="/pricing">Pricing</a> <a href="/about">About</a></nav>`;

const pages: Record<string, string> = {
  '/': `<h1>Fixture home</h1>${nav}
    <button id="menu-btn" aria-expanded="false" onclick="var m=document.getElementById('menu');m.hidden=!m.hidden;this.setAttribute('aria-expanded',String(!m.hidden))">Open menu</button>
    <div id="menu" role="menu" hidden><a role="menuitem" href="/about?from=menu">Team</a><button role="menuitem" onclick="alert('hi')">Say hi</button></div>
    <button onclick="document.getElementById('dlg').showModal()">Show details</button>
    <dialog id="dlg" aria-label="Details"><p>More</p><button onclick="this.closest('dialog').close()">Close</button></dialog>
    <button onclick="location.href='/deleted'">Delete everything</button>
    <button onclick="fetch('/api/mutate',{method:'POST'})">Refresh data</button>
    <a href="https://example.com/">Partner site</a>
    <form action="/signup-done" method="get"><label>Email <input name="email"></label><button>Get started</button></form>
    <a href="/tall">Tall page</a>
    <div style="height:2000px"></div><a href="/about#bottom">Footer about</a>`,
  '/pricing': `<h1>Pricing</h1>${nav}
    <div role="tablist"><button role="tab" id="t1" aria-selected="true" onclick="sel(this)">Monthly</button><button role="tab" id="t2" aria-selected="false" onclick="sel(this)">Yearly</button></div>
    <div id="panel">$10 / month</div><a href="/checkout">Checkout</a>
    <script>function sel(b){document.querySelectorAll('[role=tab]').forEach(function(t){t.setAttribute('aria-selected',String(t===b))});document.getElementById('panel').textContent=b.textContent==='Yearly'?'$100 / year':'$10 / month';}</script>`,
  '/about': `<h1>About</h1>${nav}<label>Region <select onchange="document.getElementById('r').innerHTML=this.value?'<a href=/about?region='+this.value+'>'+this.value+' terms</a>':''"><option value="">Pick</option><option value="eu">EU</option><option value="us">US</option></select></label><p id="r"></p>
    <label>Password <input type="password" name="pw"></label>
    <label>Show password <input type="text" name="pw-shown" autocomplete="current-password" value="hunter2"></label>
    <button disabled style="background:#000;color:#ff0;padding:48px;border:0">Contrast check</button>
    <iframe src="/about-frame" title="Sign-in frame" width="320" height="80"></iframe>`,
  // Loaded only inside the iframe on /about: a password field in another frame.
  '/about-frame': `<label>Frame password <input type="password" name="frame-pw"></label>`,
  // Taller than 16,383 px (the WebP limit). The bottom link reloads the page scrolled to its end.
  '/tall': `<h1>Tall page</h1>${nav}<div style="height:20000px"></div><a id="end" href="/tall?from=bottom#end">Bottom link</a>`,
};

export interface Fixture {
  url: string;
  /** Every request, in arrival order. `at` is its arrival time (Date.now()). */
  hits: { method: string; path: string; at: number }[];
  close(): Promise<void>;
}

export async function startFixture(): Promise<Fixture> {
  const hits: Fixture['hits'] = [];
  const server: Server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    hits.push({ method: req.method ?? 'GET', path: u.pathname, at: Date.now() });
    const body = pages[u.pathname];
    if (!body) {
      res.writeHead(404, { 'content-type': 'text/html' });
      res.end('<h1>Not found</h1>');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<!doctype html><html><head><title>Fixture ${u.pathname}</title><meta name="app-version" content="fixture-1"></head><body>${body}</body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/`,
    hits,
    close: () => new Promise((r) => server.close(() => r())),
  };
}
