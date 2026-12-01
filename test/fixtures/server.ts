// Tiny fixture app for crawler integration tests. Records every request so tests can prove that
// risky controls were never activated.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const nav = `<nav><a href="/">Home</a> <a href="/pricing">Pricing</a> <a href="/about">About</a></nav>`;

function clerk(org: string | null, user: string | null = 'user_t'): string {
  const j = (v: string | null) => (v ? `{id:'${v}'}` : 'null');
  return `<script>window.Clerk={loaded:true,user:${j(user)},organization:${j(org)}};</script>`;
}

export const FIXTURE_PK = 'pk_test_Y2xlcmsuZXhhbXBsZS50ZXN0JA==';
// Redeems ticket "good-ticket" for user_t; setActive stores session and org, and also tries a
// same-origin POST (like a Convex mutation would) that the sign-in guards must block.
const fakeClerk = `<script>(function(){
  var s = JSON.parse(localStorage.getItem('fake-clerk') || 'null');
  window.Clerk = { loaded: true, publishableKey: '${FIXTURE_PK}',
    user: s ? { id: s.user, primaryEmailAddress: { emailAddress: 'beta@ff.events' } } : null,
    organization: s && s.org ? { id: s.org } : null,
    client: { signIn: { create: async function(p) {
      return p.ticket === 'good-ticket' ? { status: 'complete', createdSessionId: 'sess_1' } : { status: 'needs_identifier', createdSessionId: null };
    } } },
    setActive: async function(p) {
      localStorage.setItem('fake-clerk', JSON.stringify({ user: 'user_t', org: p.organization }));
      await fetch('/api/mutate', { method: 'POST' }).catch(function(){});
    } };
})();</script><!-- ${FIXTURE_PK} -->`;

const pages: Record<string, string> = {
  '/': `<h1>Fixture home</h1>${nav}
    <button id="menu-btn" aria-expanded="false" onclick="var m=document.getElementById('menu');m.hidden=!m.hidden;this.setAttribute('aria-expanded',String(!m.hidden))">Open menu</button>
    <div id="menu" role="menu" hidden><a role="menuitem" href="/about?from=menu">Team</a><button role="menuitem" onclick="alert('hi')">Say hi</button></div>
    <button onclick="document.getElementById('dlg').showModal()">Show details</button>
    <dialog id="dlg" aria-label="Details"><p>More</p><button onclick="this.closest('dialog').close()">Close</button></dialog>
    <button onclick="location.href='/deleted'">Delete everything</button>
    <button onclick="fetch('/api/mutate',{method:'POST'})">Refresh data</button>
    <a href="https://example.com/">Partner site</a>
    <form action="/signup-done" method="get"><label>Email <input name="email" required></label><button>Get started</button></form>
    <div style="height:2000px"></div><a href="/about#bottom">Footer about</a>`,
  '/pricing': `<h1>Pricing</h1>${nav}
    <div role="tablist"><button role="tab" id="t1" aria-selected="true" onclick="sel(this)">Monthly</button><button role="tab" id="t2" aria-selected="false" onclick="sel(this)">Yearly</button></div>
    <div id="panel">$10 / month</div><p class="fine">Fine print: prices exclude tax</p><a href="/checkout">Checkout</a>
    <script>function sel(b){document.querySelectorAll('[role=tab]').forEach(function(t){t.setAttribute('aria-selected',String(t===b))});document.getElementById('panel').textContent=b.textContent==='Yearly'?'$100 / year':'$10 / month';}</script>`,
  '/about': `<h1>About</h1>${nav}<label>Region <select onchange="document.getElementById('r').innerHTML=this.value?'<a href=/about?region='+this.value+'>'+this.value+' terms</a>':''"><option value="">Pick</option><option value="eu">EU</option><option value="us">US</option></select></label><p id="r"></p>`,
  // Org-guard pages: a fake clerk-js whose active organization depends on the path (PANT-1574).
  '/org': `${clerk('org_a')}<h1>Org home</h1><a href="/org/same">Same org</a> <a href="/org/b">Other org</a>`,
  '/org/clean': `${clerk('org_a')}<h1>Org clean</h1><a href="/org/same">Same org</a>`,
  '/org/same': `${clerk('org_a')}<h1>Org page</h1>`,
  '/org/b': `${clerk('org_b')}<h1>Other org page</h1>`,
  '/org/att': `${clerk('org_att')}<h1>Forbidden org page</h1>`,
  '/org/anon': `${clerk(null, null)}<h1>Signed out</h1>`,
  // Ticket sign-in pages: a fake clerk-js that keeps its session in localStorage (PANT-1574).
  '/t/sign-in': `${fakeClerk}<h1>Sign in</h1>`,
  '/t/home': `${fakeClerk}<h1>Signed-in home</h1>`,
};

// Theme like next-themes: a class on <html> from localStorage.theme, set before first paint.
// "light" draws the fine print at #aaa on white (fails WCAG AA); "dark" draws it legibly.
const THEME = `<script>document.documentElement.className = localStorage.getItem('theme') || 'light';</script>
<style>html.light body{background:#fff;color:#111} html.light .fine{color:#aaa}
html.dark body{background:#111;color:#eee} html.dark .fine{color:#ddd} html.dark a{color:#9cf}</style>`;

export interface Fixture {
  url: string;
  hits: { method: string; path: string }[];
  close(): Promise<void>;
}

export async function startFixture(): Promise<Fixture> {
  const hits: { method: string; path: string }[] = [];
  const server: Server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    hits.push({ method: req.method ?? 'GET', path: u.pathname });
    const body = pages[u.pathname];
    if (!body) {
      res.writeHead(404, { 'content-type': 'text/html' });
      res.end('<h1>Not found</h1>');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<!doctype html><html><head><title>Fixture ${u.pathname}</title><meta name="app-version" content="fixture-1">${THEME}</head><body>${body}</body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/`,
    hits,
    close: () => new Promise((r) => server.close(() => r())),
  };
}
