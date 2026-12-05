// A small app behind a fake Clerk DEVELOPMENT instance (D16: sign-in, the dev-browser handshake, the
// org guard, the WebSocket relay). Three loopback listeners, each with its own request log:
//
// - the app: pages that carry a fake clerk-js (`window.Clerk`) and a publishable key that encodes the
//   fake Frontend API's host:port (a port is accepted in a key only on loopback, src/clerk.ts);
// - the Frontend API (FAPI): the handshake (/v1/client/handshake, a redirect back to `redirect_url`),
//   and the sign-in and sign-up calls of the fake sign-in form;
// - "elsewhere": any other off-origin host, which a crawl with safety.clerkDevHandshake never reaches.
//
// The app's protected pages answer a browser without the `hs` cookie as Clerk's middleware does: a 307
// to the FAPI handshake, with an EMPTY status text and Report-To/NEL headers (the response the
// crawler used to leave paused, D16). The handshake comes back with `__clerk_handshake`, which the app
// turns into the cookie. A page is signed in when the request carries `fx_session=<user>`.
// No robots.txt anywhere (404: everything allowed). test/fixtures/README.md, "Clerk app".
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { acceptWebSocket, closeServer, listen, type Hit, type WsFrame } from './server.ts';

export interface ClerkApp {
  /** The app origin, with a trailing slash. */
  url: string;
  fapiUrl: string;
  elsewhereUrl: string;
  /** The app's publishable key: pk_test_ + base64("127.0.0.1:<fapi port>$"). */
  publishableKey: string;
  /** host:port of the FAPI (what the key decodes to). */
  fapiHost: string;
  hits: Hit[];
  fapiHits: Hit[];
  elsewhereHits: Hit[];
  wsUpgrades: Hit[];
  wsFrames: WsFrame[];
  /** Test users known to the FAPI (sign-up adds one). */
  users: Set<string>;
  /** The organization every signed-in page reports (window.Clerk.organization.id), default 'org_a'. */
  org: string | null;
  /** Review finding 2: the FAPI answers POST /v1/client/sign_ins with a 307 to elsewhere's /steal-post. */
  fapiRedirectSignIn: boolean;
  /** Upgraded WebSocket connections still open on the app server (the relay's upstream sockets). */
  openSockets(): number;
  /** Review finding 3: the app's WebSocket server never answers a close frame nor ends the connection (the reviewer's probe). */
  ignoreWsClose: boolean;
  close(): Promise<void>;
}

const CODE = '424242';
const j = JSON.stringify;

function rec(hits: Hit[], req: IncomingMessage): URL {
  const u = new URL(req.url ?? '/', 'http://x');
  hits.push({ method: req.method ?? 'GET', path: u.pathname, search: u.search, at: Date.now() });
  return u;
}

function cookies(req: IncomingMessage): Map<string, string> {
  const m = new Map<string, string>();
  for (const part of (req.headers.cookie ?? '').split(/;\s*/)) {
    const i = part.indexOf('=');
    if (i > 0) m.set(part.slice(0, i), decodeURIComponent(part.slice(i + 1)));
  }
  return m;
}

function body(req: IncomingMessage): Promise<string> {
  return new Promise((r) => {
    let s = '';
    req.on('data', (d) => { s += d; });
    req.on('end', () => r(s));
  });
}

function page(res: ServerResponse, title: string, html: string, headers: Record<string, string> = {}): void {
  res.writeHead(200, { 'content-type': 'text/html', ...headers });
  res.end(`<!doctype html><html><head><title>${title}</title><meta name="app-version" content="clerk-1"></head><body>${html}</body></html>`);
}

/** Clerk's middleware redirect as Cloudflare serves it: 307, no status text, Report-To and NEL. */
function handshakeRedirect(res: ServerResponse, location: string): void {
  res.writeHead(307, '', {
    location,
    'report-to': '{"group":"cf-nel","max_age":604800,"endpoints":[{"url":"https://a.nel.cloudflare.com/report/v4?s=x"}]}',
    nel: '{"success_fraction":0,"report_to":"cf-nel","max_age":604800}',
    'cache-control': 'no-store',
  });
  res.end();
}

function go(res: ServerResponse, status: number, location: string, extra: Record<string, string> = {}): void {
  res.writeHead(status, { location, ...extra });
  res.end();
}

export async function startClerkApp(): Promise<ClerkApp> {
  // The fixture's Frontend API is a loopback host:port, which src/clerk.ts accepts only with this
  // test-only switch (review finding 6). Set for this process and the workers it spawns.
  process.env.ARIADNE_TEST_CLERK_LOOPBACK = '1';
  const hits: Hit[] = [];
  const fapiHits: Hit[] = [];
  const elsewhereHits: Hit[] = [];
  const wsUpgrades: Hit[] = [];
  const wsFrames: WsFrame[] = [];
  const upgraded = new Set<Socket>();
  const users = new Set<string>();
  const live = { org: 'org_a' as string | null, redirectSignIn: false, ignoreWsClose: false };
  let appUrl = '';
  let fapiUrl = '';
  let elsewhereUrl = '';
  let pk = '';

  const elsewhere: Server = createServer((req, res) => {
    rec(elsewhereHits, req);
    res.setHeader('access-control-allow-origin', '*');
    page(res, 'Elsewhere', '<h1>Elsewhere</h1>');
  });
  elsewhereUrl = await listen(elsewhere);

  const fapi: Server = createServer(async (req, res) => {
    const u = rec(fapiHits, req);
    const cors = { 'access-control-allow-origin': appUrl.replace(/\/$/, ''), 'content-type': 'application/json' };
    if (req.method === 'GET' && u.pathname === '/v1/client/handshake') {
      const back = u.searchParams.get('redirect_url');
      if (!back) return go(res, 400, '/');
      const to = new URL(back);
      to.searchParams.set('__clerk_handshake', 'hs-token');
      return go(res, 307, to.href);
    }
    if (req.method === 'GET' && u.pathname === '/v1/client/sync') return go(res, 307, appUrl);
    // clerk-js's environment touch (review finding A): POST with _method=PATCH, answered with the
    // environment (Organizations on). A browser that refuses it keeps clerk-js's default (off).
    if (req.method === 'POST' && u.pathname === '/v1/environment') {
      res.writeHead(200, cors);
      return res.end(j({ object: 'environment', organization_settings: { enabled: true } }));
    }
    if (live.redirectSignIn && req.method === 'POST' && u.pathname === '/v1/client/sign_ins') {
      // Review finding 2: a redirect of a write to another host. 307 keeps the method and the body.
      res.writeHead(307, { location: `${elsewhereUrl}steal-post`, ...cors });
      return res.end();
    }
    if (req.method === 'POST' && (u.pathname === '/v1/client/sign_ins' || u.pathname === '/v1/client/sign_ups')) {
      const { email, code } = JSON.parse((await body(req)) || '{}') as { email?: string; code?: string };
      res.writeHead(200, cors);
      if (!email) return res.end(j({ error: 'email required' }));
      if (u.pathname === '/v1/client/sign_ins' && !users.has(email)) return res.end(j({ error: "Couldn't find your account." }));
      if (code === undefined) return res.end(j({ status: 'needs_code' }));
      if (code !== CODE) return res.end(j({ error: 'Incorrect code' }));
      if (u.pathname === '/v1/client/sign_ups') users.add(email);
      return res.end(j({ status: 'complete', user: `user_${email.split('+')[0]}` }));
    }
    res.writeHead(404, cors);
    res.end(j({ error: 'not found' }));
  });
  fapiUrl = await listen(fapi);
  const fapiHost = new URL(fapiUrl).host;
  pk = `pk_test_${Buffer.from(`${fapiHost}$`).toString('base64')}`;

  /** The fake clerk-js: what the org guard reads (src/clerk.ts CLERK_STATE_SCRIPT). */
  const clerkJs = (user: string | null, org: string | null, key = pk): string =>
    `<script>window.Clerk={loaded:true,publishableKey:${j(key)},user:${user ? `{id:${j(user)}}` : 'null'},organization:${org ? `{id:${j(org)}}` : 'null'}};</script>`;

  /** The fake sign-in (or sign-up) form: Email address, Continue, then Verification code. */
  const form = (kind: 'sign_ins' | 'sign_ups'): string => `
<h1>${kind === 'sign_ins' ? 'Sign in' : 'Sign up'}</h1>
<script>self.__next_f=self.__next_f||[];self.__next_f.push([1,"{\\"publishableKey\\":\\"${pk}\\"}"]);</script>
<label>Email address <input id="email" type="email"></label>
<button id="go">Continue</button>
<p id="msg"></p>
<div id="code-step" hidden><label>Verification code <input id="code" inputmode="numeric" autocomplete="one-time-code"></label></div>
<script>
(function(){
  var fapi = ${j(fapiUrl.replace(/\/$/, ''))};
  function call(data){
    return fetch(fapi + '/v1/client/${kind}', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(data) }).then(function(r){ return r.json(); });
  }
  var email = document.getElementById('email'), code = document.getElementById('code');
  document.getElementById('go').onclick = function(){
    call({ email: email.value }).then(function(r){
      if (r.error) { document.getElementById('msg').textContent = r.error; return; }
      document.getElementById('code-step').hidden = false;
      code.focus();
    });
  };
  code.addEventListener('input', function(){
    if (code.value.length < 6) return;
    call({ email: email.value, code: code.value }).then(function(r){
      if (r.status !== 'complete') { document.getElementById('msg').textContent = r.error || 'failed'; return; }
      // As Clerk with @clerk/nextjs: the session exists now, and the app's own server action (a POST
      // to this page) must answer before the page moves on. A browser that refuses it stays here.
      document.cookie = 'fx_session=' + encodeURIComponent(r.user) + '; path=/';
      fetch(location.pathname, { method: 'POST', headers: { 'next-action': 'clerk-invalidate' }, body: '[]' }).then(function(){ location.href = '/dashboard'; });
    });
  });
})();
</script>`;

  const server: Server = createServer((req, res) => {
    const u = rec(hits, req);
    const c = cookies(req);
    const user = c.get('fx_session') || null;
    const p = u.pathname;
    // A signed-in browser is sent on from the sign-in and sign-up pages, as Clerk's components do.
    if ((p === '/sign-in' || p === '/sign-up') && user && req.method === 'GET') return go(res, 307, '/dashboard');
    if (p === '/sign-in') return page(res, 'Sign in', clerkJs(null, null) + form('sign_ins'));
    if (p === '/sign-up') return page(res, 'Sign up', clerkJs(null, null) + form('sign_ups'));
    if (p === '/dashboard') {
      // A page that tries to write to the app's backend on load: the sign-in browser must drop it.
      return page(res, 'Dashboard', `${clerkJs(user, live.org)}<h1>${user ? 'Dashboard' : 'Signed out'}</h1>
<script>fetch('/api/mutate', { method: 'POST', body: '{"type":"Mutation"}' }).catch(function(){});</script>`);
    }

    // The handshake pages (/hs/*): Clerk's middleware in front of every page but the key page.
    if (p.startsWith('/hs/')) {
      if (p === '/hs/sign-in') return page(res, 'Sign in', `<script>self.__next_f=[[1,"{\\"publishableKey\\":\\"${pk}\\"}"]];</script><h1>Sign in</h1>`);
      if (u.searchParams.has('__clerk_handshake')) {
        u.searchParams.delete('__clerk_handshake');
        return go(res, 307, `${p}${u.search}`, { 'set-cookie': 'hs=1; Path=/' });
      }
      if (c.get('hs') !== '1') return handshakeRedirect(res, `${fapiUrl}v1/client/handshake?redirect_url=${encodeURIComponent(new URL(p, appUrl).href)}`);
      if (p === '/hs/bounce-other') return go(res, 302, `${elsewhereUrl}landing`);
      if (p === '/hs/bounce-fapi-path') return go(res, 302, `${fapiUrl}v1/client/sync?redirect_url=${encodeURIComponent(appUrl)}`);
      if (p === '/hs/bounce-fapi-away') return go(res, 302, `${fapiUrl}v1/client/handshake?redirect_url=${encodeURIComponent(`${elsewhereUrl}stolen`)}`);
      if (p === '/hs/') {
        return page(res, 'Handshake home', `${clerkJs(null, null)}<h1>Handshake home</h1>
<a href="/hs/about">About</a> <a href="/hs/bounce-other">Other site</a> <a href="/hs/bounce-fapi-path">Clerk sync</a> <a href="/hs/bounce-fapi-away">Clerk away</a>`);
      }
      if (p === '/hs/about') return page(res, 'About', `${clerkJs(null, null)}<h1>About</h1><a href="/hs/">Home</a>`, { nel: '{"report_to":"x","max_age":1}', 'report-to': '{"group":"x","max_age":1,"endpoints":[{"url":"https://nel.example/r"}]}' });
      res.writeHead(404, { 'content-type': 'text/html' });
      return res.end('<h1>Not found</h1>');
    }

    // The org-guard pages (/g/*): signed in by the fx_session cookie (from the role's storageState).
    if (p === '/g/sign-in') return page(res, 'Sign in', `<script>self.__next_f=[[1,"{\\"publishableKey\\":\\"${pk}\\"}"]];</script><h1>Sign in</h1>`);
    if (p === '/g/') {
      return page(res, 'Org home', `${clerkJs(user, live.org)}<h1>${user ? 'Org home' : 'Signed out home'}</h1>
<a href="/g/same">Same org</a> <a href="/g/leave">Leave page</a>`);
    }
    if (p === '/g/same') {
      // Crawl follow-ups (review B-3): with the fx_slowclerk cookie, served once with Clerk loading 1.5 s
      // after the page (a reload whose new document has not loaded Clerk yet); the cookie is cleared.
      if (c.get('fx_slowclerk') === '1') {
        const late = `<script>setTimeout(function(){ window.Clerk={loaded:true,publishableKey:${j(pk)},user:${user ? `{id:${j(user)}}` : 'null'},organization:${live.org ? `{id:${j(live.org)}}` : 'null'}}; }, 1500);</script>`;
        return page(res, 'Same org', `${late}<h1>Same org</h1><a href="/g/">Home</a>`, { 'set-cookie': 'fx_slowclerk=; Path=/; Max-Age=0' });
      }
      return page(res, 'Same org', `${clerkJs(user, live.org)}<h1>Same org</h1><a href="/g/">Home</a>`);
    }
    if (p === '/g/leave') {
      // A page that asks before it is left (a beforeunload handler): the crawler must not hang on it.
      return page(res, 'Leave', `${clerkJs(user, live.org)}<h1>Leave page</h1><script>addEventListener('beforeunload', function(e){ e.preventDefault(); e.returnValue = ''; });</script><input aria-label="Draft" value=""><a href="/g/same">Back to same</a>`);
    }
    if (p === '/g-expire/') return page(res, 'Expire home', `${clerkJs(user, live.org)}<h1>Expire home</h1><a href="/g-expire/out">Session ends</a>`);
    if (p === '/g-expire/out') return page(res, 'Expired', `${clerkJs(null, null)}<h1>Session ended</h1>`, { 'set-cookie': 'fx_session=; Path=/; Max-Age=0' });
    if (p === '/g-switch/') return page(res, 'Switch home', `${clerkJs(user, live.org)}<h1>Switch home</h1><a href="/g-switch/att">Other org</a>`);
    if (p === '/g-switch/att') return page(res, 'Forbidden org', `${clerkJs(user, 'org_att')}<h1>Forbidden org</h1>`);
    // Review finding 1: pages a guarded crawl cannot verify, and the one kind it may record unchecked.
    if (p === '/g-noclerk/') return page(res, 'No Clerk home', `${clerkJs(user, live.org)}<h1>Home with Clerk</h1><a href="/g-noclerk/bare">A page without Clerk</a>`);
    if (p === '/g-noclerk/bare') return page(res, 'Bare', '<h1>No Clerk here</h1><a href="/g-noclerk/">Home</a>');
    // Crawl follow-ups F11: a signed-in page linking to documents that are not HTML (Markdown, text, PDF,
    // and a Markdown file sent with a charset), and to an HTML page without Clerk (still unverifiable).
    if (p === '/g-docs/') {
      return page(res, 'Docs home', `${clerkJs(user, live.org)}<h1>Docs home</h1>
<a href="/g-docs/guide.md">Guide (Markdown)</a> <a href="/g-docs/notes.txt">Notes (text)</a> <a href="/g-docs/manual.pdf">Manual (PDF)</a> <a href="/g-docs/readme.md">Readme</a> <a href="/g-docs/next">Next page</a>`);
    }
    if (p === '/g-docs/next') return page(res, 'Docs next', `${clerkJs(user, live.org)}<h1>Docs next</h1><a href="/g-docs/">Docs home</a>`);
    if (p === '/g-docs/guide.md') {
      res.writeHead(200, { 'content-type': 'text/markdown' });
      return res.end('# Guide\n\nNo Clerk in a Markdown file.\n');
    }
    if (p === '/g-docs/readme.md') {
      res.writeHead(200, { 'content-type': 'Text/Markdown; charset=utf-8' });
      return res.end('# Readme\n');
    }
    if (p === '/g-docs/notes.txt') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      return res.end('plain notes');
    }
    if (p === '/g-docs/manual.pdf') {
      res.writeHead(200, { 'content-type': 'application/pdf' });
      return res.end('%PDF-1.4\n%%EOF\n');
    }
    if (p === '/g-docs-bare/') return page(res, 'Docs and bare', `${clerkJs(user, live.org)}<h1>Docs and bare</h1><a href="/g-docs/guide.md">Guide (Markdown)</a> <a href="/g-noclerk/bare">A page without Clerk</a>`);
    if (p === '/g-late/') return page(res, 'Late home', `${clerkJs(user, live.org)}<h1>Late home</h1><a href="/g-late/slow">Clerk late</a>`);
    if (p === '/g-late/slow') {
      // Clerk loads 2.5 s after the page settles, and nobody is signed in by then.
      return page(res, 'Slow', `<h1>Slow Clerk</h1><script>setTimeout(function(){ window.Clerk={loaded:true,publishableKey:${j(pk)},user:null,organization:null}; }, 2500);</script>`);
    }
    if (p === '/g-never/') return page(res, 'Never home', `${clerkJs(user, live.org)}<h1>Never home</h1><a href="/g-never/stuck">Clerk never loads</a>`);
    if (p === '/g-never/stuck') return page(res, 'Stuck', `<h1>Clerk never loads</h1><script>window.Clerk={loaded:false,publishableKey:${j(pk)}};</script>`);
    // Review finding A: a Clerk development prompt over a signed-in page.
    if (p === '/g-prompt/') return page(res, 'Prompt home', `${clerkJs(user, live.org)}<h1>Prompt home</h1><a href="/g-prompt/covered">Covered</a>`);
    if (p === '/g-prompt/covered') return page(res, 'Covered', `${clerkJs(user, live.org)}<h1>Covered page</h1><div role="dialog"><header><h1>Organizations feature required</h1></header><button>Enable Organizations</button></div>`);
    if (p === '/g-env/') {
      // A fake clerk-js that touches the environment first, as clerk-js v5 does on a development
      // instance; when the touch fails it keeps a default environment and shows its dev prompt.
      // Round-2 review N4: ?touch=body sends a body with it, ?touch=extra an extra query key.
      const touch = u.searchParams.get('touch');
      const extra = touch === 'extra' ? '&organization_settings[enabled]=false' : '';
      const touchBody = touch === 'body' ? '{"organization_settings":{"enabled":false}}' : '';
      return page(res, 'Env home', `<h1>Env home</h1><div id="slot"></div><a href="/g/same">Same org</a>
<script>
(function(){
  var fapi = ${j(fapiUrl.replace(/\/$/, ''))};
  fetch(fapi + '/v1/environment?__clerk_api_version=2025-11-10&_clerk_js_version=5.128.3&_method=PATCH${extra}', { method: 'POST', body: ${j(touchBody)} })
    .then(function(r){ return r.json(); }).then(function(env){ return env.organization_settings.enabled; }, function(){ return false; })
    .then(function(orgs){
      if (!orgs) document.getElementById('slot').innerHTML = '<div role="dialog"><header><h1>Organizations feature required</h1></header></div>';
      window.Clerk = { loaded: true, publishableKey: ${j(pk)}, user: ${user ? `{ id: ${j(user)} }` : 'null'}, organization: ${live.org ? `{ id: ${j(live.org)} }` : 'null'} };
    });
})();
</script>`);
    }
    // Round-2 review N1: Clerk reports the user to the guard's read, then the page signs out at once
    // (the next task): the capture shows a signed-out page and the read after it finds no user.
    if (p === '/g-flip/') return page(res, 'Flip home', `${clerkJs(user, live.org)}<h1>Flip home</h1><a href="/g-flip/flip">Signs out</a>`);
    if (p === '/g-flip/flip') {
      return page(res, 'Flip', `<h1 id="h">Signed-in page</h1><script>
(function(){
  var u = ${user ? `{ id: ${j(user)} }` : 'null'}, armed = false;
  window.Clerk = { loaded: true, publishableKey: ${j(pk)}, organization: ${live.org ? `{ id: ${j(live.org)} }` : 'null'},
    get user() {
      if (!armed) { armed = true; setTimeout(function(){ u = null; document.getElementById('h').textContent = 'SIGNED OUT - please sign in'; }, 0); }
      return u;
    } };
})();
</script>`);
    }
    // Round-2 review N8: a page signed in as another user.
    if (p === '/g-user/') return page(res, 'User home', `${clerkJs(user, live.org)}<h1>User home</h1><a href="/g-user/other">Someone else</a>`);
    if (p === '/g-user/other') return page(res, 'Other user', `${clerkJs('user_other', live.org)}<h1>Another user</h1>`);
    // Round-2 review N5: requests with ids, tokens and queries in their URLs, allowed and refused.
    if (p === '/g-egress/') {
      return page(res, 'Egress home', `${clerkJs(user, live.org)}<h1>Egress home</h1><script>
fetch('/api/users/user_2abcDEF123/profile?secret=s3cr3t&__clerk_db_jwt=dvb_9zz').catch(function(){});
fetch('/api/items/sess_2Zabc123/save?token=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln', { method: 'POST', body: 'x' }).catch(function(){});
fetch('/api/items/9f8e7d6c5b4a/delete#frag', { method: 'DELETE' }).catch(function(){});
try { navigator.sendBeacon('/api/beacon/kJhGfdSaQwErTy?k=v', 'b'); } catch (e) {}
</script>`);
    }
    // A sign-in page whose Clerk never loads (the deadline and stop tests of sign-in).
    if (p === '/slow-sign-in') return page(res, 'Slow sign in', `<script>self.__next_f=[[1,"{\\"publishableKey\\":\\"${pk}\\"}"]];window.Clerk={loaded:false};</script><h1>Sign in</h1>`);
    if (p === '/g-key/') return page(res, 'Key home', `${clerkJs(user, live.org)}<h1>Key home</h1><a href="/g-key/other">Other key</a>`);
    if (p === '/g-key/other') return page(res, 'Other key', `${clerkJs(user, live.org, `pk_test_${Buffer.from('other.clerk.test$').toString('base64')}`)}<h1>Other key</h1>`);

    // The WebSocket page (/ws/): a Convex-like client that sends a query, a mutation (escaped too), an
    // action and a binary frame on one socket, and opens a second socket no rule matches.
    if (p === '/ws/') {
      const wsBase = appUrl.replace(/^http/, 'ws');
      return page(res, 'Sockets', `<h1>Sockets</h1><p id="got">none</p><a href="/ws/next">Next page</a>
<script>
(function(){
  var s = new WebSocket(${j(`${wsBase}api/sync`)});
  s.onopen = function(){
    s.send(JSON.stringify({ type: 'Connect', sessionId: 's1' }));
    s.send(JSON.stringify({ type: 'ModifyQuerySet', modifications: [{ type: 'Add', udfPath: 'posts:list' }] }));
    s.send(JSON.stringify({ type: 'Mutation', udfPath: 'posts:create', args: [{ title: 'x' }] }));
    s.send('{"type":"\\u004dutation","udfPath":"posts:remove"}');
    s.send(JSON.stringify({ type: 'Action', udfPath: 'ai:generate' }));
    s.send('not json at all');
    s.send(new Uint8Array([1, 2, 3]));
  };
  s.onmessage = function(e){ document.getElementById('got').textContent = String(e.data); };
  var other = new WebSocket(${j(`${wsBase}other/feed`)});
  other.onopen = function(){ other.send(JSON.stringify({ type: 'Hello' })); };
})();
</script>`);
    }
    // The actions page (/ws-actions/): round-2 review N10 and safety.webSocketAllowActions.
    if (p === '/ws-actions/') {
      const wsBase = appUrl.replace(/^http/, 'ws');
      return page(res, 'Actions', `<h1>Actions</h1>
<script>
(function(){
  var s = new WebSocket(${j(`${wsBase}api/sync`)});
  s.onopen = function(){
    s.send(JSON.stringify({ type: 'Connect', sessionId: 's1' }));
    s.send(JSON.stringify({ type: 'Action', requestId: 1, udfPath: 'billing:listProducts', args: [{}] }));
    s.send(JSON.stringify({ type: 'Action', requestId: 2, udfPath: 'billing:charge', args: [{}] }));
    s.send(JSON.stringify({ type: 'Mutation', requestId: 3, udfPath: 'billing:listProducts', args: [{}] }));
    s.send(JSON.stringify({ type: 'Action', requestId: 4, udfPath: 'billing:listProducts', componentPath: 'stripe', args: [{}] }));
    s.send('{"type":"Mutation","udfPath":"posts:create","type":"Connect"}');
  };
})();
</script>`);
    }
    if (p === '/ws/next') return page(res, 'No sockets', '<h1>No sockets here</h1><p id="shown"></p><button type="button" onclick="document.getElementById(\'shown\').textContent=\'shown\'">Show more</button><a href="/ws/">Back to sockets</a>');
    res.writeHead(404, { 'content-type': 'text/html' });
    res.end('<h1>Not found</h1>');
  });
  server.on('upgrade', (req: IncomingMessage, socket: Socket) => {
    const u = rec(wsUpgrades, req);
    upgraded.add(socket);
    socket.on('close', () => upgraded.delete(socket));
    acceptWebSocket(req, socket, u.pathname, wsFrames, live.ignoreWsClose);
  });
  appUrl = await listen(server);

  return {
    url: appUrl, fapiUrl, elsewhereUrl, publishableKey: pk, fapiHost,
    hits, fapiHits, elsewhereHits, wsUpgrades, wsFrames, users,
    get org() {
      return live.org;
    },
    set org(v: string | null) {
      live.org = v;
    },
    get fapiRedirectSignIn() {
      return live.redirectSignIn;
    },
    set fapiRedirectSignIn(v: boolean) {
      live.redirectSignIn = v;
    },
    openSockets: () => upgraded.size,
    get ignoreWsClose() {
      return live.ignoreWsClose;
    },
    set ignoreWsClose(v: boolean) {
      live.ignoreWsClose = v;
    },
    close: async () => {
      for (const s of upgraded) s.destroy();
      await Promise.all([closeServer(server), closeServer(fapi), closeServer(elsewhere)]);
    },
  };
}
