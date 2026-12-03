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
  const hits: Hit[] = [];
  const fapiHits: Hit[] = [];
  const elsewhereHits: Hit[] = [];
  const wsUpgrades: Hit[] = [];
  const wsFrames: WsFrame[] = [];
  const upgraded = new Set<Socket>();
  const users = new Set<string>();
  const live = { org: 'org_a' as string | null };
  let appUrl = '';
  let fapiUrl = '';
  let elsewhereUrl = '';
  let pk = '';

  const elsewhere: Server = createServer((req, res) => {
    rec(elsewhereHits, req);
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
    if (p === '/g/same') return page(res, 'Same org', `${clerkJs(user, live.org)}<h1>Same org</h1><a href="/g/">Home</a>`);
    if (p === '/g/leave') {
      // A page that asks before it is left (a beforeunload handler): the crawler must not hang on it.
      return page(res, 'Leave', `${clerkJs(user, live.org)}<h1>Leave page</h1><script>addEventListener('beforeunload', function(e){ e.preventDefault(); e.returnValue = ''; });</script><input aria-label="Draft" value=""><a href="/g/same">Back to same</a>`);
    }
    if (p === '/g-expire/') return page(res, 'Expire home', `${clerkJs(user, live.org)}<h1>Expire home</h1><a href="/g-expire/out">Session ends</a>`);
    if (p === '/g-expire/out') return page(res, 'Expired', `${clerkJs(null, null)}<h1>Session ended</h1>`, { 'set-cookie': 'fx_session=; Path=/; Max-Age=0' });
    if (p === '/g-switch/') return page(res, 'Switch home', `${clerkJs(user, live.org)}<h1>Switch home</h1><a href="/g-switch/att">Other org</a>`);
    if (p === '/g-switch/att') return page(res, 'Forbidden org', `${clerkJs(user, 'org_att')}<h1>Forbidden org</h1>`);
    if (p === '/g-key/') return page(res, 'Key home', `${clerkJs(user, live.org)}<h1>Key home</h1><a href="/g-key/other">Other key</a>`);
    if (p === '/g-key/other') return page(res, 'Other key', `${clerkJs(user, live.org, `pk_test_${Buffer.from('other.clerk.test$').toString('base64')}`)}<h1>Other key</h1>`);

    // The WebSocket page (/ws/): a Convex-like client that sends a query, a mutation (escaped too), an
    // action and a binary frame on one socket, and opens a second socket no rule matches.
    if (p === '/ws/') {
      const wsBase = appUrl.replace(/^http/, 'ws');
      return page(res, 'Sockets', `<h1>Sockets</h1><p id="got">none</p>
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
    res.writeHead(404, { 'content-type': 'text/html' });
    res.end('<h1>Not found</h1>');
  });
  server.on('upgrade', (req: IncomingMessage, socket: Socket) => {
    const u = rec(wsUpgrades, req);
    upgraded.add(socket);
    socket.on('close', () => upgraded.delete(socket));
    acceptWebSocket(req, socket, u.pathname, wsFrames);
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
    close: async () => {
      for (const s of upgraded) s.destroy();
      await Promise.all([closeServer(server), closeServer(fapi), closeServer(elsewhere)]);
    },
  };
}
