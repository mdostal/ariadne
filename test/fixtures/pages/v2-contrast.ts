// A small themed app for the contrast pass (PANT-1388, merged from main). Main planted these on the
// v1 pages (a required Email field on '/', fine print on '/pricing', a theme script in every page's
// head); the v1 bodies are frozen (test/fixture-app.test.ts), so they live here instead. Nothing
// links into /v2/contrast/: tests start at `<fixture>/v2/contrast/`.
import type { HtmlRoutes } from './index.ts';

// Theme like next-themes: a class on <html> from localStorage.theme, set before first paint.
// "light" draws the fine print at #aaa on white (fails WCAG AA); "dark" draws it legibly.
const THEME = `<script>document.documentElement.className = localStorage.getItem('theme') || 'light';</script>
<style>html.light body{background:#fff;color:#111} html.light .fine{color:#aaa}
html.dark body{background:#111;color:#eee} html.dark .fine{color:#ddd} html.dark a{color:#9cf}</style>`;

const nav = `<nav aria-label="Themed"><a href="/v2/contrast/">Home</a> <a href="/v2/contrast/pricing">Pricing</a> <a href="/v2/contrast/about">About</a></nav>`;

export const contrastPages: HtmlRoutes = {
  // Three ways on at depth 1 (Pricing, About, the open menu), so a crawl with maxDepth 1 has four
  // states. "Get started" submits the form (never pressed); its Email field is required.
  '/v2/contrast/': `${THEME}<h1>Themed home</h1>${nav}
    <main><p>This small app follows the theme stored in localStorage: light or dark.</p>
    <button id="menu-btn" aria-expanded="false" onclick="var m=document.getElementById('menu');m.hidden=!m.hidden;this.setAttribute('aria-expanded',String(!m.hidden))">Open menu</button>
    <div id="menu" role="menu" hidden><a role="menuitem" href="/v2/contrast/about">Team</a></div>
    <form action="/v2/contrast/signup-done" method="get"><label>Email <input name="email" required></label><button>Get started</button></form></main>`,
  // The fine print is the planted contrast failure: #aaa on #fff in light (2.3:1), #ddd on #111 in dark.
  '/v2/contrast/pricing': `${THEME}<h1>Pricing</h1>${nav}
    <main><div role="tablist"><button role="tab" id="t1" aria-selected="true" onclick="sel(this)">Monthly</button><button role="tab" id="t2" aria-selected="false" onclick="sel(this)">Yearly</button></div>
    <div id="panel">$10 / month</div><p class="fine">Fine print: prices exclude tax</p><a href="/v2/contrast/checkout">Checkout</a></main>
    <script>function sel(b){document.querySelectorAll('[role=tab]').forEach(function(t){t.setAttribute('aria-selected',String(t===b))});document.getElementById('panel').textContent=b.textContent==='Yearly'?'$100 / year':'$10 / month';}</script>`,
  '/v2/contrast/about': `${THEME}<h1>About</h1>${nav}
    <main><p>Every colour on this page passes in both themes.</p></main>`,
};
