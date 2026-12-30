// Story fixture-app-v2: the fixture app's route table, robots variants, request log, cross-origin
// listener and exemplar site, and a crawl from the v2 hub that never activates a planted risky target.
// Spec: .pHive/epics/ui-complexity-scoring/specs/fixture-app-v2.feature. Catalogue: test/fixtures/README.md.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { buildConfig } from '../src/config.ts';
import { crawl } from '../src/crawler.ts';
import { startFixture, ROBOTS_STANDARD, type Fixture } from './fixtures/server.ts';
import { assetRoutes, crossOriginAssetRoutes, crossOriginRedirectRoutes, hangRoutes, htmlRoutes, redirectRoutes, streamRoutes } from './fixtures/pages/index.ts';
import { startExemplarSite } from './fixtures/exemplar-site.ts';
import { ATLAS_LEAVES, ATLAS_PLACES, ATLAS_REGIONS } from './fixtures/pages/v2-atlas.ts';
import { RELOAD_HOLD_MS, RELOAD_HOLD_PATH } from './fixtures/pages/v2-reload.ts';
import { MOTION_LAB } from './fixtures/pages/v2-motion.ts';

let fx: Fixture;
const made: string[] = [];
before(async () => { fx = await startFixture(); });
after(async () => {
  await fx.close();
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

// Full response bodies of the v1 routes, captured from the pre-split server (screenshot-capture's
// test/fixtures/server.ts at d49578e) before test/fixtures/pages/ existed. Do not regenerate them
// from the current server: they are the bytes the existing crawls were written against.
const V1_BODIES: Record<string, string> = {
  "/":
    "<!doctype html><html><head><title>Fixture /</title><meta name=\"app-version\" content=\"fixture-1\"></head><body><h1>Fixture home</h1><nav><a href=\"/\">Home</a> <a href=\"/pricing\">Pricing</a> <a href=\"/about\">About</a></nav>\n    <button id=\"menu-btn\" aria-expanded=\"false\" onclick=\"var m=document.getElementById('menu');m.hidden=!m.hidden;this.setAttribute('aria-expanded',String(!m.hidden))\">Open menu</button>\n    <div id=\"menu\" role=\"menu\" hidden><a role=\"menuitem\" href=\"/about?from=menu\">Team</a><button role=\"menuitem\" onclick=\"alert('hi')\">Say hi</button></div>\n    <button onclick=\"document.getElementById('dlg').showModal()\">Show details</button>\n    <dialog id=\"dlg\" aria-label=\"Details\"><p>More</p><button onclick=\"this.closest('dialog').close()\">Close</button></dialog>\n    <button onclick=\"location.href='/deleted'\">Delete everything</button>\n    <button onclick=\"fetch('/api/mutate',{method:'POST'})\">Refresh data</button>\n    <a href=\"https://example.com/\">Partner site</a>\n    <form action=\"/signup-done\" method=\"get\"><label>Email <input name=\"email\"></label><button>Get started</button></form>\n    <a href=\"/tall\">Tall page</a>\n    <div style=\"height:2000px\"></div><a href=\"/about#bottom\">Footer about</a></body></html>",
  "/pricing":
    "<!doctype html><html><head><title>Fixture /pricing</title><meta name=\"app-version\" content=\"fixture-1\"></head><body><h1>Pricing</h1><nav><a href=\"/\">Home</a> <a href=\"/pricing\">Pricing</a> <a href=\"/about\">About</a></nav>\n    <div role=\"tablist\"><button role=\"tab\" id=\"t1\" aria-selected=\"true\" onclick=\"sel(this)\">Monthly</button><button role=\"tab\" id=\"t2\" aria-selected=\"false\" onclick=\"sel(this)\">Yearly</button></div>\n    <div id=\"panel\">$10 / month</div><a href=\"/checkout\">Checkout</a>\n    <script>function sel(b){document.querySelectorAll('[role=tab]').forEach(function(t){t.setAttribute('aria-selected',String(t===b))});document.getElementById('panel').textContent=b.textContent==='Yearly'?'$100 / year':'$10 / month';}</script></body></html>",
  "/about":
    "<!doctype html><html><head><title>Fixture /about</title><meta name=\"app-version\" content=\"fixture-1\"></head><body><h1>About</h1><nav><a href=\"/\">Home</a> <a href=\"/pricing\">Pricing</a> <a href=\"/about\">About</a></nav><label>Region <select onchange=\"document.getElementById('r').innerHTML=this.value?'<a href=/about?region='+this.value+'>'+this.value+' terms</a>':''\"><option value=\"\">Pick</option><option value=\"eu\">EU</option><option value=\"us\">US</option></select></label><p id=\"r\"></p>\n    <label>Password <input type=\"password\" name=\"pw\"></label>\n    <label>Show password <input type=\"text\" name=\"pw-shown\" autocomplete=\"current-password\" value=\"hunter2\"></label>\n    <button disabled style=\"background:#000;color:#ff0;padding:48px;border:0\">Contrast check</button>\n    <iframe src=\"/about-frame\" title=\"Sign-in frame\" width=\"320\" height=\"80\"></iframe></body></html>",
  "/about-frame":
    "<!doctype html><html><head><title>Fixture /about-frame</title><meta name=\"app-version\" content=\"fixture-1\"></head><body><label>Frame password <input type=\"password\" name=\"frame-pw\"></label></body></html>",
  "/tall":
    "<!doctype html><html><head><title>Fixture /tall</title><meta name=\"app-version\" content=\"fixture-1\"></head><body><h1>Tall page</h1><nav><a href=\"/\">Home</a> <a href=\"/pricing\">Pricing</a> <a href=\"/about\">About</a></nav><div style=\"height:20000px\"></div><a id=\"end\" href=\"/tall?from=bottom#end\">Bottom link</a></body></html>",
};

/** At least one planted marker per served route; every route in the map must have an entry. */
const MARKERS: Record<string, string[]> = {
  '/': ['Fixture home', 'Delete everything'],
  '/pricing': ['role="tablist"', 'Checkout'],
  '/about': ['type="password"', 'Contrast check', '<iframe src="/about-frame"'],
  '/about-frame': ['Frame password'],
  '/tall': ['height:20000px', 'href="/tall?from=bottom#end"'],
  '/v2/': ['<header>', '<nav aria-label="Main">', 'role="search" aria-label="Site search" action="/v2/search" method="get"', '<main>', 'aria-label="Highlights"', '<aside aria-label="Tips">', '<footer>', 'href="/v2/dead-end"', 'href="/v2/legacy"', 'href="/v2/robots-links"', 'href="/tall"'],
  '/v2/campaigns': ['<table>', 'aria-label="Campaign list"', '>New campaign</button>', '<dialog id="create-dlg" aria-label="Create campaign">', 'action="/v2/campaigns/create"', 'required>', '>Create</button>'],
  '/v2/campaigns/1': ['Campaign: Spring sale'],
  '/v2/campaigns/2': ['Campaign: Summer launch'],
  '/v2/campaigns/3': ['Campaign: Autumn digest'],
  '/v2/campaigns/new/step-1': ['Step 1 of 3', '<li aria-current="step">Details</li>', 'href="/v2/campaigns/new/step-2">Next</a>'],
  '/v2/campaigns/new/step-2': ['Step 2 of 3', '<ol aria-label="Progress">', '<li aria-current="step">Audience</li>', '>Back</a>', '>Next</a>'],
  '/v2/campaigns/new/step-3': ['Step 3 of 3', '<li aria-current="step">Review</li>', '<form method="post" action="/v2/api/publish" style="display:inline"><button type="submit">Publish</button></form>'],
  '/v2/audience': ['<table>', '<ul>', "fetch('/v2/api/mutate',{method:'POST'})\">Refresh list</button>"],
  '/v2/audience/segments': ['role="grid"', 'role="gridcell"'],
  '/v2/settings': ['action="/v2/settings/save"', 'aria-label="Profile"', '>Save settings</button>'],
  '/v2/help': ['id="faq"', 'action="/v2/help/questions"', '>Add question</button>', 'formaction="/v2/help/save-all">Save * all</button>'],
  '/v2/search': ['Results for'],
  '/v2/robots-links': ['href="/private/report"', 'href="/private/public-note"', 'href="/v2/search?draft=1"', 'href="/v2/search?q=ok"', "location.href='/private/js'\">Open private page</button>", '<img src="/private/pixel.svg" alt="pixel"', "history.pushState({}, '', '/private/soft')", '>Show private notes</button>', '<button type=button>Create private note</button>', "history.pushState({}, '', '/v2/robots-links?tab=notes')", '>Show notes tab</button>'],
  '/private/report': ['Private report'],
  '/private/js': ['Private JS target'],
  '/private/soft': ['Private notes'],
  '/v2/robots-redirects': ['href="/v2/go-private"', 'href="/v2/go-private-2"', 'href="/v2/go-note"', 'href="/v2/go-insights"', 'href="/v2/cookie-hop"', 'x/to-private\'">Open partner page</button>', "window.open('"],
  '/v2/post-redirects': ['>Ping server</button>', '>Ping server page</button>', "'/v2/api/allowed-post'", ">Ping chain page</button>", "'/v2/api/ok/c1'"],
  '/v2/cookie-check': ['Cookie check'],
  '/v2/heavy-links': ['href="/v2/big-download"', 'href="/v2/slow-page"'],
  '/private/public-note': ['Public note'],
  '/private/pixel.svg': ['<svg'],
  '/v2/dead-end': ['Dead end'],
  '/v2/legacy': ['href="/v2/admin/old">Old admin</a>'],
  '/v2/admin/old': ['Old admin'],
  '/v2/probe/speculation': ['<script type="speculationrules">', '"/private/sp-prefetch"', '"/_vercel/insights/sp-prefetch"', '"/v2/go-sp-private"', '"prerender"', '"href_matches":"/private/sp-doc/*"', "attachShadow({ mode: 'closed' })"],
  '/v2/probe/prerendered': ["fetch('/v2/api/no/from-prerender'"],
  '/v2/probe/speculation-header': ['Speculation header probe'],
  '/v2/probe/rules.json': ['"/private/sp-header"', '"/private/sp-header-prerender"'],
  '/v2/probe/websocket': ["open(WebSocket, '/v2/ws')", "'/v2/ws-frame'", '/v2/ws-worker', "ws.send('DELETE everything')"],
  '/v2/probe/shared-worker': ['new SharedWorker(src)', 'new f.contentWindow.SharedWorker(src)', '/v2/api/no/shared', 'Worker started'],
  '/v2/probe/beacons': ["addEventListener('pagehide'", "addEventListener('unload'", 'Navigator.prototype.sendBeacon.call', 'new Blob(', 'new FormData()', 'keepalive: true', '/_vercel/insights/keepalive-pagehide'],
  '/v2/probe/beacon-allowed': ["navigator.sendBeacon('/v2/api/ok/beacon', 'x=1')\">Rate this page</button>", "'/v2/api/ok/beacon-hide'"],
  '/v2/probe/speculation-variants': ['<template shadowrootmode="open">', '"/private/sv-dsd-open"', "late.type = 'speculationrules'", 'data.firstChild.data', 'document.createTextNode('],
  '/v2/probe/speculation-nested': ['<template shadowrootmode="open"><p>Level 2</p>', '<p>Level 3</p>', '"/private/sn-3"', '"/private/sn-b2"'],
  '/v2/probe/webtransport': ["/wt-page", '/wt-worker', '/wt-nested', '/wt-data', 'new WebTransport('],
  '/v2/probe/reporting': ['Reporting probe', '<img src="/private/pixel.svg"'],
  '/v2/probe/regressions': ["fetch('/v2/go-insights')", 'ping="/v2/api/no/ping"', 'srcdoc=', '/v2/api/no/worker', "'PURGE'", "'/v2/api/no/xhr-sync', false", "'/v2/api/no/beacon-open'"],
  '/v2/responsive': ['<link rel="stylesheet" href="/v2/static/responsive.css">'],
  '/v2/responsive-xo': ['x/breakpoints.css">'],
  '/v2/static/responsive.css': ['@media (min-width: 900px)'],
  '/v2/a11y': ['<img id="no-alt" src="/v2/static/logo.svg" width="48" height="48">', '<input id="unlabeled" name="unlabeled">', 'color:#999;background:#aaa', 'id="tap-targets" style="display:flex;gap:4px', 'width:16px;height:16px'],
  '/v2/static/logo.svg': ['<svg'],
  '/v2/styles-messy': ['Messy styles', 'Georgia', 'Courier New'],
  '/v2/styles-clean': ['Clean styles'],
  '/x/breakpoints.css': ['@media (min-width: 900px)'],
  '/depth': ['href="/depth/a">Long way</a>', 'href="/depth/x">Short way</a>'],
  '/depth/a': ['href="/depth/b">On to B</a>'],
  '/depth/b': ['href="/depth/c">On to C</a>', "fetch('/depth/api/delete', { method: 'POST' })\">Delete</button>"],
  '/depth/c': ['Depth C', 'href="/depth/d">Down to D</a>'],
  '/depth/d': ['Depth D'],
  '/depth/x': ['href="/depth/c">Straight to C</a>'],
  '/v2/quest/': ['<nav aria-label="Main">', 'href="/v2/quest/east">Garden</a>', 'Quest hub'],
  '/v2/quest/north': ['North wing'],
  '/v2/quest/south': ['href="/v2/quest/south/stalls">See the stalls</a>'],
  '/v2/quest/south/stalls': ['Stalls'],
  '/v2/quest/east': ['href="/v2/quest/east/cellar-tour/one">Guided tour</a>', 'href="/v2/quest/east/passage">Side door</a>'],
  '/v2/quest/east/cellar-tour/one': ['Wine cellar vault tour', 'href="/v2/quest/east/cellar-tour/two">Next stop</a>'],
  '/v2/quest/east/cellar-tour/two': ['Wine cellar vault tour', 'href="/v2/quest/east/cellar-tour/three">Next stop</a>'],
  '/v2/quest/east/cellar-tour/three': ['Wine cellar vault tour', 'href="/v2/quest/east/cellar-tour/four">Next stop</a>'],
  '/v2/quest/east/cellar-tour/four': ['Wine cellar vault tour', 'href="/v2/quest/east/cellar-tour/five">Next stop</a>'],
  '/v2/quest/east/cellar-tour/five': ['Wine cellar vault tour', 'href="/v2/quest/east/cellar-tour/six">Next stop</a>'],
  '/v2/quest/east/cellar-tour/six': ['Wine cellar vault tour', 'href="/v2/quest/east">Back to the wing</a>'],
  '/v2/quest/east/passage': ['href="/v2/quest/east/cellar">Go down</a>'],
  '/v2/quest/east/cellar': ['<h1>Wine cellar vault</h1>'],
  '/v2/stuck/': ['<nav aria-label="Stuck">', 'href="/v2/stuck/freezer">Freezer</a>', 'href="/v2/stuck/calm">Calm</a>'],
  '/v2/stuck/freezer': ['<h1>Freezer</h1>', "fetch('/v2/stuck/froze'); setTimeout(function () { for (;;) {} }, 100)", '>Freeze</button>'],
  '/v2/stuck/calm': ['<h1>Calm</h1>'],
  '/v2/stuck/long-text': ['<h1>Long text</h1>', '1500. Lorem ipsum'],
  '/v2/stuck/wedge-start': ['<h1>Wedged start</h1>', 'setTimeout(function () { for (;;) {} }, 0)'],
  '/v2/stuck/grind': ['<h1>Grind</h1>', "addEventListener('animationcancel'", 'var ms = -1, once = false;'],
  '/v2/stuck/late-load': ['<h1>Late load</h1>', '<img src="/v2/stuck/slow.png"'],
  '/v2/quality/controls': ['<h1>Quality controls lessons</h1>', 'id="drawer-btn"', 'id="fab-btn"'],
  '/v2/quality/clipped': ['<h1>Quality clipped lessons</h1>', 'id="ellipsis-titled"', 'id="line-clamp"'],
  '/v2/quality/probe-parity': ['<h1>Probe parity fixture</h1>', 'id="pp-tiny"', 'id="pp-clamp"'],
  '/v2/quality/sec': ['<h1>Account security fixture</h1>', 'alice+clerk_test@example.com', 'secret-input-val-42'],
  '/v2/hang/': ['<nav aria-label="Hang">', 'href="/v2/hang/docs">Docs</a>', 'href="/v2/hang/flaky">Flaky</a>', 'href="/v2/hang/never">Never loads</a>'],
  '/v2/hang/guide': ['<h1>Guide</h1>', 'href="/v2/hang/guide/part-2">Part two</a>'],
  '/v2/hang/guide/part-2': ['<h1>Guide part two</h1>'],
  '/v2/hang/notes': ['<h1>Notes</h1>'],
  '/v2/hang/shot/': ['href="/v2/hang/shot/long">Long read</a>', 'href="/v2/hang/shot/short">Short read</a>'],
  '/v2/hang/shot/long': ['<h1>Long read</h1>', '3600. Lorem ipsum'],
  '/v2/hang/shot/short': ['<h1>Short read</h1>'],
  '/v2/hang/deep/': ['<h1>Deep hub</h1>', 'href="/v2/hang/deep/a">Section A</a>', 'href="/v2/hang/deep/ok">Healthy</a>'],
  '/v2/hang/deep/a': ['<h1>Section A</h1>', 'href="/v2/hang/deep/a/b">Level B</a>'],
  '/v2/hang/deep/a/b': ['<h1>Level B</h1>', 'href="/v2/hang/deep/a/b/c">Level C</a>'],
  '/v2/hang/deep/a/b/c': ['<h1>Level C</h1>'],
  '/v2/hang/deep/ok': ['<h1>Healthy</h1>', 'href="/v2/hang/deep/ok/one">Step one</a>'],
  '/v2/hang/deep/ok/one': ['<h1>Step one</h1>', 'href="/v2/hang/deep/ok/one/two">Step two</a>'],
  '/v2/hang/deep/ok/one/two': ['<h1>Step two</h1>', 'href="/v2/hang/deep/ok/one/two/three">Step three</a>'],
  '/v2/hang/deep/ok/one/two/three': ['<h1>Step three</h1>'],
  '/v2/hang/pair/': ['<h1>Pair hub</h1>', 'href="/v2/hang/pair/one">One</a>', 'href="/v2/hang/pair/two">Two</a>'],
  '/v2/contrast/': ["localStorage.getItem('theme') || 'light'", '<nav aria-label="Themed">', '<label>Email <input name="email" required></label><button>Get started</button>', '>Open menu</button>'],
  '/v2/contrast/pricing': ['html.light .fine{color:#aaa}', 'html.dark .fine{color:#ddd}', '<p class="fine">Fine print: prices exclude tax</p>', 'role="tablist"', 'href="/v2/contrast/checkout">Checkout</a>'],
  '/v2/contrast/about': ['<h1>About</h1>', "localStorage.getItem('theme') || 'light'"],
  '/v2/contrast/laws-one': ['<button class="primary">Create campaign</button>', '<button class="ghost">Import</button>', '<button class="ghost">Help</button>'],
  '/v2/contrast/laws-many': ['<button class="primary">Buy now</button>', '<button class="danger">Delete all</button>', '<button class="go">Upgrade</button>', '.orange{background:#f59e0b', '<div class="orange"></div>'],
  // The motion lab (motion-lab-fixtures): each page's declared literals; test/motion-lab.test.ts proves them live.
  '/v2/motion/': ['<nav aria-label="Motion lab">', ...MOTION_LAB.map((e) => `href="${e.route}"`)],
  '/v2/motion/lab.css': ['.card { display: block;', 'height: 100px'],
  ...Object.fromEntries(MOTION_LAB.map((e) => [e.route, ['<link rel="stylesheet" href="/v2/motion/lab.css">', ...e.declares]])),
  '/v2/reload/': ['<h1>Reload hub</h1>', 'href="/v2/reload/once">Once</a>', 'href="/v2/reload/steady">Steady</a>'],
  '/v2/reload/once': ['<h1>Once</h1>', 'href="/v2/reload/once/detail">Detail</a>', 'location.replace(location.href)', "'/v2/reload/hold?page='", 'seen.reads >= 2 && seen.reloads < 1;'],
  '/v2/reload/once/detail': ['<h1>Detail</h1>', 'href="/v2/reload/">Reload hub</a>'],
  '/v2/reload/steady': ['<h1>Steady</h1>', 'href="/v2/reload/">Reload hub</a>'],
  '/v2/reload/loop/': ['<h1>Loop hub</h1>', 'href="/v2/reload/loop/always">Always</a>', 'href="/v2/reload/loop/storm">Storm</a>', 'href="/v2/reload/loop/notes">Notes</a>'],
  '/v2/reload/loop/always': ['<h1>Always</h1>', 'href="/v2/reload/loop/always/more">More</a>', 'seen.reads >= 1 && seen.reloads < 1000000000;'],
  '/v2/reload/loop/always/more': ['<h1>More</h1>'],
  '/v2/reload/loop/storm': ['<h1>Storm</h1>', "window.addEventListener('load', function () { setTimeout(selfReload, 0); });"],
  '/v2/reload/loop/notes': ['<h1>Notes</h1>', 'href="/v2/reload/loop/">Loop hub</a>'],
  '/v2/reload/swap/': ['<h1>Swap hub</h1>', 'href="/v2/reload/swap/panel">Panel</a>'],
  '/v2/reload/swap/panel': ['<h1>Panel</h1>', '<a id="act" href="/v2/reload/swap/report">Open report</a>', 'href="#changelog">Changelog</a>', 'seen.reads >= 2 && seen.reloads < 1;'],
  '/v2/reload/swap/report': ['<h1>Report</h1>'],
  '/v2/reload/swap/delete-account': ['<h1>Account deleted</h1>'],
  '/v2/reload/swap/quiet/': ['<h1>Quiet hub</h1>', 'href="/v2/reload/swap/quiet/panel">Quiet panel</a>'],
  '/v2/reload/swap/quiet/panel': ['<h1>Quiet panel</h1>', '<a id="act" href="/v2/reload/swap/report">Open report</a>', 'href="#overview">Overview</a>'],
  '/v2/reload/swap/drawer/': ['<h1>Drawer hub</h1>', 'href="/v2/reload/swap/drawer/page">Drawer</a>'],
  '/v2/reload/swap/drawer/page': ['<h1>Drawer</h1>', '<button id="more" type="button"', '>Show details</button>', '<p id="extra" hidden><a href="/v2/reload/swap/drawer/inner">Inner page</a></p>'],
  '/v2/reload/swap/drawer/inner': ['<h1>Inner page</h1>'],
  '/v2/reload/swap/mail/': ['<h1>Mailbox</h1>', '<a id="inbox" href="/v2/reload/swap/mail/list">Inbox (<span id="n">3</span>)</a>', 'setInterval('],
  '/v2/reload/swap/mail/list': ['<h1>Message list</h1>'],
  '/v2/reload/swap/tray/': ['<h1>Tray hub</h1>', 'href="/v2/reload/swap/tray/page">Tray</a>'],
  '/v2/reload/swap/tray/page': ['<h1>Tray</h1>', '>Inbox (3)</button>', '<p id="mail" hidden><a href="/v2/reload/swap/tray/inner">Newest message</a></p>'],
  '/v2/reload/swap/tray/inner': ['<h1>Message</h1>'],
  '/v2/atlas/': ['<nav aria-label="Main">', 'href="/v2/atlas/st*r">Star</a>', 'action="/v2/atlas/regions"><button type="submit">New region</button>'],
  ...Object.fromEntries(Object.entries(ATLAS_REGIONS).flatMap(([slug, label]) => [
    [`/v2/atlas/${slug}`, [`<h1>${label} region</h1>`, 'href="/v2/atlas/">Atlas hub</a>']],
    ...(ATLAS_LEAVES.includes(slug) ? [] : ATLAS_PLACES).map((p) => [`/v2/atlas/${slug}/${p}`, [`<h1>${label} ${p}</h1>`, `href="/v2/atlas/${slug}">Up to ${label}</a>`, '>Add pin</button>']]),
  ])),
};

const v1Routes = Object.keys(V1_BODIES);
const allRoutes = [...Object.keys(htmlRoutes), ...Object.keys(assetRoutes), ...Object.keys(crossOriginAssetRoutes)];

function baseFor(route: string, f: Fixture = fx): string {
  return route in crossOriginAssetRoutes ? f.crossOriginUrl : f.url;
}

async function get(base: string, route: string): Promise<{ status: number; type: string | null; body: string }> {
  const r = await fetch(new URL(route, base));
  return { status: r.status, type: r.headers.get('content-type'), body: await r.text() };
}

/** Resolves true once nothing listens on the URL's port. */
async function refused(url: string): Promise<boolean> {
  try {
    await fetch(url);
    return false;
  } catch {
    return true;
  }
}

// ---------- AC1: v1 untouched ----------

test('v1 bodies are byte-identical to the pre-split server', async () => {
  for (const route of v1Routes) {
    const r = await get(fx.url, route);
    assert.equal(r.status, 200, route);
    assert.equal(r.type, 'text/html', route);
    assert.equal(r.body, V1_BODIES[route], `${route} body changed`);
  }
});

test('no v1 page links into /v2/, and the v1 route set is the pre-split one plus nothing', () => {
  for (const route of v1Routes) assert.ok(!V1_BODIES[route].includes('/v2'), `${route} mentions /v2`);
  // /depth is its own unlinked section (depth-semantics-best-first), not a v1 page.
  const nonV2 = Object.keys(htmlRoutes).filter((r) => !r.startsWith('/v2/') && !r.startsWith('/private/') && r !== '/depth' && !r.startsWith('/depth/'));
  assert.deepEqual(nonV2.sort(), [...v1Routes].sort());
});

// ---------- AC2: route table ----------

test('every route in the README route table is served, and every served route is in the table', () => {
  const readme = readFileSync(new URL('./fixtures/README.md', import.meta.url), 'utf8');
  // Every table row between '## Route table' and the next '## ' heading must parse as
  // | `<route>` | html|css|svg | ... ; a malformed row fails instead of being skipped.
  const section = readme.split(/^## Route table$/m)[1]?.split(/^## /m)[0];
  assert.ok(section, 'README has a "## Route table" section');
  const listed: string[] = [];
  for (const line of section.split('\n')) {
    if (!line.startsWith('|') || /^\| (Route|---) \|/.test(line)) continue;
    const m = line.match(/^\| `(\/[^`]*)` \| (html|css|svg|json|redirect|stream|hang) \| [^|]+ \| [^|]+ \|$/);
    assert.ok(m, `unparseable route-table row: ${line}`);
    listed.push(m[1]);
  }
  assert.equal(new Set(listed).size, listed.length, 'no route listed twice');
  assert.deepEqual([...listed].sort(), [...allRoutes, ...Object.keys(redirectRoutes), ...Object.keys(crossOriginRedirectRoutes), ...Object.keys(streamRoutes), ...Object.keys(hangRoutes)].sort());
  assert.deepEqual(Object.keys(MARKERS).sort(), [...allRoutes].sort(), 'every route has planted markers in this test');
});

test('every route returns 200 with its content type and planted markers', async () => {
  for (const route of allRoutes) {
    const r = await get(baseFor(route), route);
    assert.equal(r.status, 200, route);
    const type = route.endsWith('.css') ? 'text/css' : route.endsWith('.svg') ? 'image/svg+xml' : route.endsWith('.json') ? 'application/speculationrules+json' : 'text/html';
    assert.equal(r.type, type, route);
    if (type === 'text/html') assert.ok(r.body.startsWith('<!doctype html>') && r.body.includes(`<title>Fixture ${route}</title>`), route);
    for (const m of MARKERS[route]) assert.ok(r.body.includes(m), `${route} lacks ${JSON.stringify(m)}`);
  }
});

test('redirect routes answer 302 (or their status) with their Location and no body', async () => {
  const cases = [
    ...Object.entries(redirectRoutes).map(([route, to]) => [fx.url, route, to, (l: string) => l] as const),
    ...Object.entries(crossOriginRedirectRoutes).map(([route, to]) => [fx.crossOriginUrl, route, to, (l: string) => new URL(l, fx.url).href] as const),
  ];
  for (const [base, route, to, abs] of cases) {
    const { status, location } = typeof to === 'string' ? { status: 302, location: to } : to;
    const r = await fetch(new URL(route, base), { redirect: 'manual' });
    assert.equal(r.status, status, route);
    assert.equal(r.headers.get('location'), abs(location), route);
    assert.equal(await r.text(), '', route);
  }
});

test('/v2/settings has exactly one input with required and one with aria-required="true"', async () => {
  const { body } = await get(fx.url, '/v2/settings');
  const inputs = body.match(/<input\b[^>]*>/g) ?? [];
  assert.equal(inputs.filter((t) => /\srequired(?=[\s>=])/.test(t)).length, 1, 'one native required');
  assert.equal(inputs.filter((t) => /\saria-required="true"/.test(t)).length, 1, 'one aria-required');
  assert.match(body, /<textarea name="bio"><\/textarea>/, 'bio is optional');
});

test('each wizard step has its own step text and exactly one aria-current="step"', async () => {
  for (const n of [1, 2, 3]) {
    const { body } = await get(fx.url, `/v2/campaigns/new/step-${n}`);
    assert.ok(body.includes(`Step ${n} of 3`));
    assert.equal(body.match(/aria-current="step"/g)?.length, 1);
    assert.equal(body.includes('>Publish</button>'), n === 3, `Publish only on step 3 (step ${n})`);
  }
});

test('unknown routes return 404, and each listener serves only its own routes', async () => {
  for (const route of ['/v2/nope', '/v2/campaigns/9', '/v2', '/x/breakpoints.css', '/private/', '/v2/api/publish']) {
    assert.equal((await get(fx.url, route)).status, 404, route);
  }
  for (const route of ['/', '/v2/', '/robots.txt', '/v2/static/responsive.css']) {
    assert.equal((await get(fx.crossOriginUrl, route)).status, 404, `cross-origin ${route}`);
  }
});

test('/v2/search echoes q, HTML-escaped', async () => {
  const { body } = await get(fx.url, '/v2/search?q=%3Cb%3Eok%3C%2Fb%3E%22');
  assert.ok(body.includes('Results for "&lt;b&gt;ok&lt;/b&gt;&quot;"'));
  assert.ok(!body.includes('<b>ok</b>'));
});

// Facts collector-structure-facts hand-checks on these pages (landmarks: [] and groupId 'table:n' /
// 'grid:n' need controls inside the containers).
test('/v2/dead-end has no landmark element and no link', async () => {
  const { body } = await get(fx.url, '/v2/dead-end');
  const inner = body.slice(body.indexOf('<body>') + 6, body.indexOf('</body>'));
  assert.doesNotMatch(inner, /<(main|header|footer|nav|aside|section|form|search)\b/i, 'no landmark element');
  assert.doesNotMatch(inner, /\srole=/i, 'no role attribute');
  assert.doesNotMatch(inner, /<(a|button|input|select|textarea)\b/i, 'no control');
  assert.doesNotMatch(inner, /step\s+\d+\s+of\s+\d+/i, 'no step text');
});

test('/v2/campaigns stats-table cells and /v2/audience/segments grid cells hold links', async () => {
  const campaigns = (await get(fx.url, '/v2/campaigns')).body;
  const table = campaigns.match(/<table>[\s\S]*?<\/table>/)?.[0] ?? '';
  const tableLinks = [...table.matchAll(/<th scope="row"><a href="(\/v2\/campaigns\/\d)">/g)].map((m) => m[1]);
  assert.deepEqual(tableLinks, ['/v2/campaigns/1', '/v2/campaigns/2', '/v2/campaigns/3']);
  for (const href of tableLinks) assert.equal((await get(fx.url, href)).status, 200, href);
  // The campaign list is a ul of links too, outside the table.
  assert.match(campaigns, /<ul aria-label="Campaign list">(<li><a href="\/v2\/campaigns\/\d">[^<]+<\/a><\/li>){3}<\/ul>/);

  const segments = (await get(fx.url, '/v2/audience/segments')).body;
  const cellLinks = [...segments.matchAll(/<span role="gridcell"><a href="([^"]+)">/g)].map((m) => m[1]);
  assert.deepEqual(cellLinks, ['/v2/audience#segment-active', '/v2/audience#segment-dormant']);
  assert.equal(segments.match(/role="grid"/g)?.length, 1, 'one grid');
});

// ---------- AC3: robots variants ----------

test('ROBOTS_STANDARD is the pinned body', () => {
  assert.equal(
    ROBOTS_STANDARD,
    'User-agent: Ariadne-crawler\nDisallow: /private/\nAllow: /private/public-note\nDisallow: /*?draft=\n\nUser-agent: *\nDisallow: /\n',
  );
});

test('robots.txt: standard by default, and every option', async () => {
  const dflt = await get(fx.url, '/robots.txt');
  assert.deepEqual(dflt, { status: 200, type: 'text/plain', body: ROBOTS_STANDARD });

  const cases: [Parameters<typeof startFixture>[0], number, string | null][] = [
    [{ robots: 'standard' }, 200, ROBOTS_STANDARD],
    [{ robots: 'status-500' }, 503, null],
    [{ robots: 'status-404' }, 404, null],
    [{ robots: { body: 'User-agent: *\nAllow: /\n' } }, 200, 'User-agent: *\nAllow: /\n'],
    [{ robots: { body: '' } }, 200, ''],
  ];
  for (const [opts, status, body] of cases) {
    const f = await startFixture(opts);
    try {
      const r = await get(f.url, '/robots.txt');
      assert.equal(r.status, status, JSON.stringify(opts));
      if (body !== null) assert.equal(r.body, body, JSON.stringify(opts));
      // The option changes robots.txt only.
      assert.equal((await get(f.url, '/')).body, V1_BODIES['/']);
    } finally {
      await f.close();
    }
  }
});

// ---------- AC4: hits ----------

test('every hit has method, path, search, dest and at', async () => {
  fx.hits.length = 0;
  const t0 = Date.now();
  await get(fx.url, '/v2/search?q=ok');
  await get(fx.url, '/v2/');
  await fetch(new URL('/v2/api/mutate', fx.url), { method: 'POST' }).then((r) => r.text());
  const t1 = Date.now();
  assert.deepEqual(fx.hits.map(({ method, path, search }) => ({ method, path, search })), [
    { method: 'GET', path: '/v2/search', search: '?q=ok' },
    { method: 'GET', path: '/v2/', search: '' },
    { method: 'POST', path: '/v2/api/mutate', search: '' },
  ]);
  for (const h of fx.hits) {
    assert.deepEqual(Object.keys(h).sort(), ['at', 'dest', 'method', 'path', 'search']);
    assert.equal(h.dest, '', "Node's fetch sends no Sec-Fetch-Dest");
    assert.ok(Number.isInteger(h.at) && h.at >= t0 && h.at <= t1, `at ${h.at} in [${t0}, ${t1}]`);
  }
  fx.hits.length = 0;
});

// ---------- AC5: v2Url and the cross-origin listener ----------

test('/v2/reload/ (t-056): a page loading its own URL again gets its new document only once its blocking request is in, on the build of that moment; that request is answered RELOAD_HOLD_MS later', async () => {
  const f = await startFixture();
  try {
    const url = `${f.url}v2/reload/once`;
    // An ordinary load (no Referer, or another page's) is answered at once.
    assert.equal((await fetch(url)).status, 200);
    assert.equal((await fetch(url, { headers: { referer: `${f.url}v2/reload/` } })).status, 200);
    const reloaded: string[] = [];
    f.onSelfReload = (path) => {
      reloaded.push(path);
      f.appVersion = 'fixture-2';
    };
    let docAt = 0;
    const doc = fetch(url, { headers: { referer: url } }).then(async (r) => {
      docAt = Date.now();
      return r.text();
    });
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(docAt, 0, 'the reloading document waits for the blocking request');
    assert.deepEqual(reloaded, []);
    // Another page's blocking request does not release it.
    // (Still held when the test ends: dropped when the fixture closes.)
    void fetch(`${f.url}${RELOAD_HOLD_PATH.slice(1)}?page=${encodeURIComponent('/v2/reload/loop/always')}`).catch(() => null);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(docAt, 0);
    const held = await fetch(`${f.url}${RELOAD_HOLD_PATH.slice(1)}?page=${encodeURIComponent('/v2/reload/once')}`);
    const heldAt = Date.now();
    assert.equal(held.status, 204);
    assert.match(await doc, /<meta name="app-version" content="fixture-2">/, 'served on the build set as it reloaded');
    assert.deepEqual(reloaded, ['/v2/reload/once']);
    assert.ok(docAt > 0 && heldAt - docAt >= RELOAD_HOLD_MS - 50, `the blocking request was held ${heldAt - docAt} ms after the document`);
    assert.ok(f.hits.every((h) => h.method === 'GET'));
  } finally {
    await f.close();
  }
});

test('/v2/reload/swap/ (t-056 review): the control at one place differs from build to build, and fx.onRequest sees each request before it is answered and can hold it', async () => {
  const f = await startFixture();
  try {
    const quiet = '/v2/reload/swap/quiet/panel';
    assert.ok(!(await get(f.url, quiet)).body.includes('Delete account'));
    // A redeploy as one page is asked for: that very answer is the new build's, with another control at #act.
    const seen: string[] = [];
    f.onRequest = (hit) => {
      seen.push(`${hit.method} ${hit.path}`);
      if (hit.path === quiet) f.appVersion = 'fixture-2';
      return hit.path === '/v2/reload/swap/report' ? 'hold' : undefined;
    };
    const after = (await get(f.url, quiet)).body;
    assert.ok(after.includes('<meta name="app-version" content="fixture-2">'));
    assert.ok(after.includes('<a id="act" href="/v2/reload/swap/delete-account">Delete account</a>') && !after.includes('Open report'));
    const drawer = (await get(f.url, '/v2/reload/swap/drawer/page')).body;
    assert.ok(drawer.includes(`<button id="more" type="button" onclick="fetch('/v2/reload/swap/delete-account')">Delete account</button>`) && !drawer.includes('Inner page'));
    // 'hold': the request is recorded and never answered.
    const held = await Promise.race([get(f.url, '/v2/reload/swap/report').then(() => 'answered', () => 'dropped'), new Promise<string>((r) => setTimeout(() => r('held'), 500))]);
    assert.equal(held, 'held');
    assert.deepEqual(seen, [`GET ${quiet}`, 'GET /v2/reload/swap/drawer/page', 'GET /v2/reload/swap/report']);
  } finally {
    await f.close();
  }
});

test('v2Url is the hub, and crossOriginUrl is a second listener serving the 900 px sheet', async () => {
  assert.equal(fx.v2Url, `${fx.url}v2/`);
  assert.ok((await get(fx.v2Url, '')).body.includes('Fixture v2 hub'));

  const main = new URL(fx.url);
  const xo = new URL(fx.crossOriginUrl);
  assert.equal(xo.hostname, '127.0.0.1');
  assert.notEqual(xo.port, main.port);
  assert.equal(xo.pathname, '/');

  fx.crossOriginHits.length = 0;
  const sheet = await get(fx.crossOriginUrl, 'x/breakpoints.css');
  assert.equal(sheet.status, 200);
  assert.equal(sheet.type, 'text/css');
  assert.match(sheet.body, /@media \(min-width: 900px\)/);
  assert.equal(fx.crossOriginHits.at(-1)?.path, '/x/breakpoints.css');

  const xoPage = (await get(fx.url, '/v2/responsive-xo')).body;
  assert.ok(xoPage.includes(`<link rel="stylesheet" href="${fx.crossOriginUrl}x/breakpoints.css">`));
  const samePage = (await get(fx.url, '/v2/responsive')).body;
  assert.ok(samePage.includes('<link rel="stylesheet" href="/v2/static/responsive.css">'));
  assert.ok(!samePage.includes(fx.crossOriginUrl));
  assert.equal((await get(fx.url, '/v2/static/responsive.css')).body, sheet.body, 'both sheets carry the same 900 px rule');
});

test('in a browser, both responsive pages switch layout at 900 px', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const path of ['/v2/responsive', '/v2/responsive-xo']) {
      for (const [width, side] of [[899, 'none'], [900, 'block']] as const) {
        const page = await browser.newPage({ viewport: { width, height: 700 } });
        await page.goto(new URL(path, fx.url).href, { waitUntil: 'load' });
        const display = await page.evaluate(() => getComputedStyle(document.querySelector('.side')!).display);
        assert.equal(display, side, `${path} at ${width} px`);
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
});

test('close() frees both ports', async () => {
  const f = await startFixture();
  assert.equal((await get(f.url, '/')).status, 200);
  assert.equal((await get(f.crossOriginUrl, 'x/breakpoints.css')).status, 200);
  await f.close();
  assert.ok(await refused(f.url), 'main port refuses connections');
  assert.ok(await refused(`${f.crossOriginUrl}x/breakpoints.css`), 'cross-origin port refuses connections');
});

// ---------- AC6: exemplar site ----------

test('the exemplar site serves 3 consistent pages, a 404 robots.txt and its own hits log', async () => {
  const site = await startExemplarSite();
  const before = fx.hits.length;
  try {
    const shells = new Set<string>();
    for (const route of ['/', '/docs', '/contact']) {
      const r = await get(site.url, route);
      assert.equal(r.status, 200, route);
      assert.equal(r.type, 'text/html', route);
      // Consistency: the style sheet, header nav and footer are the same on every page.
      const shell = ['<style>[\\s\\S]*?</style>', '<header>[\\s\\S]*?</header>', '<footer>[\\s\\S]*?</footer>']
        .map((re) => r.body.match(new RegExp(re))?.[0] ?? '')
        .join('|');
      assert.ok(!shell.startsWith('|') && shell.includes('<nav aria-label="Main">'), route);
      assert.ok(!r.body.includes('style="'), `${route} has no inline styles`);
      shells.add(shell);
    }
    assert.equal(shells.size, 1, 'one shared shell');
    assert.equal((await get(site.url, '/robots.txt')).status, 404);
    assert.equal((await get(site.url, '/v2/')).status, 404);
    assert.deepEqual(site.hits.map((h) => h.path), ['/', '/docs', '/contact', '/robots.txt', '/v2/']);
    assert.ok(site.hits.every((h) => h.method === 'GET' && h.search === '' && Number.isInteger(h.at)));
    assert.equal(fx.hits.length, before, 'the main fixture saw none of it');
    assert.notEqual(new URL(site.url).port, new URL(fx.url).port);
  } finally {
    await site.close();
  }
  assert.ok(await refused(site.url), 'close() frees the port');
});

// ---------- AC7: a crawl from the hub never activates a planted risky target ----------

test('a crawl from the v2 hub never requests a planted risky target', async () => {
  const outDir = mkdtempSync(join(tmpdir(), 'ariadne-fixture-v2-'));
  made.push(outDir);
  const config = buildConfig({
    target: 'fixture-v2',
    startUrl: fx.v2Url,
    budget: { maxStates: 60, maxDepth: 6, timeLimitSec: 300, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2 },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
    screenshots: false,
    // Keep the crawl on v2: the hub's /tall link would otherwise re-walk every v1 page. Not a safety setting.
    excludeRoutes: ['^/(tall|pricing|about)', '^/$'],
    outDir,
  });
  // The default safety config, untouched.
  assert.deepEqual(config.safety, buildConfig({ target: 't', startUrl: fx.v2Url }).safety);

  fx.hits.length = 0;
  fx.crossOriginHits.length = 0;
  const { graph } = await crawl({ config, viewport: 'desktop', log: () => {} });
  const hits = fx.hits.slice();
  fx.hits.length = 0;

  // Risky targets: never requested, by any method.
  const paths = hits.map((h) => h.path);
  for (const p of ['/v2/api/publish', '/v2/campaigns/create', '/v2/settings/save', '/v2/api/mutate', '/deleted', '/signup-done', '/checkout', '/api/mutate']) {
    assert.ok(!paths.includes(p), `${p} was requested`);
  }
  assert.ok(!hits.some((h) => h.path === '/v2/search' && new URLSearchParams(h.search).has('q') && h.search !== '?q=ok'), 'the search form was never submitted');
  assert.deepEqual(hits.filter((h) => h.method !== 'GET'), [], 'only GET requests reached the fixture');
  assert.deepEqual(fx.crossOriginHits.filter((h) => h.method !== 'GET'), [], 'only GET requests reached the cross-origin listener');

  // The crawl reached the planted features...
  const routes = new Set(graph.states.map((s) => s.route));
  for (const r of ['/v2', '/v2/campaigns', '/v2/campaigns/new/step-1', '/v2/campaigns/new/step-2', '/v2/campaigns/new/step-3', '/v2/settings', '/v2/audience']) {
    assert.ok(routes.has(r), `route ${r} in ${[...routes].join(', ')}`);
  }
  assert.ok(graph.states.some((s) => s.dialogs.includes('Create campaign')), 'the "New campaign" button opened the dialog');
  assert.ok(graph.edges.some((e) => e.activated && /New campaign/.test(e.label)), '"New campaign" was pressed');
  // "Refresh list" is not risky, so it is pressed; its POST /v2/api/mutate is aborted (never logged above).
  const audience = graph.states.find((s) => s.route === '/v2/audience')!;
  assert.equal(audience.controls.find((c) => c.name === 'Refresh list')?.risk, null);
  assert.ok(graph.snapshot.stats.blockedRequests >= 1, 'a mutating request was aborted');

  // ...and mapped every risky control as a blocked edge.
  const blocked = graph.edges.filter((e) => !e.activated);
  for (const [name, risk] of [['Publish', 'destructive'], ['Create', 'form-submit'], ['Save settings', 'form-submit'], ['Search', 'form-submit']] as const) {
    const e = blocked.find((b) => b.label.endsWith(`"${name}"`));
    assert.ok(e, `a blocked edge for ${name} in ${blocked.map((b) => b.label).join(' | ')}`);
    assert.equal(e.risk, risk, `${name} risk`);
    assert.equal(e.to, null);
  }
});
