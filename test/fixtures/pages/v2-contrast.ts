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

const LAWS_CSS = `html,body{margin:0;background:#fff;color:#111;font:16px sans-serif}
.white{padding:24px} .grey{background:#e5e7eb;height:44vh;padding:24px;box-sizing:border-box}
.orange{background:#f59e0b;height:24vh}
button{font:16px sans-serif;width:180px;height:44px;border-radius:6px;margin:8px}
.primary{background:#1d4ed8;color:#fff;border:0} .danger{background:#b91c1c;color:#fff;border:0}
.go{background:#047857;color:#fff;border:0} .ghost{background:transparent;color:#1d4ed8;border:1px solid #1d4ed8}`;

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
  // UI laws (PANT-3229). Flat colours, no theme script: the look is the same in every theme.
  // One filled primary action (#1d4ed8 on white, 6.7:1), two outlined (ghost) buttons and a text link.
  '/v2/contrast/laws-one': `<style>${LAWS_CSS}</style><main class="white">
    <h1>One clear action</h1>
    <button class="primary">Create campaign</button> <button class="ghost">Import</button> <button class="ghost">Help</button>
    <a href="/v2/contrast/about">Learn more</a></main>`,
  // Three filled actions that compete (blue, red, green), on a page whose third colour is a large
  // orange block (about 24% of the 1280x800 viewport): the accent is far over 10-15%.
  '/v2/contrast/laws-many': `<style>${LAWS_CSS}</style>
    <div class="grey"><h1>Everything is important</h1>
    <button class="primary">Buy now</button> <button class="danger">Delete all</button> <button class="go">Upgrade</button></div>
    <div class="orange"></div><main class="white"><p>Pick one.</p></main>`,
};
