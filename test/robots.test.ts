// Story robots-txt-respect: robots.txt (RFC 9309) for every target. Parser and matcher units, the
// bounded fetch (SEC MIN-1), and fixture crawls for the three enforcement points (interceptor abort,
// ERR_BLOCKED_BY_CLIENT mapping, soft-navigation check), 5xx/4xx, Crawl-delay and the opt-out.
// Spec: .pHive/epics/ui-complexity-scoring/specs/robots-txt-respect.feature.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { buildConfig, DEFAULTS, type CrawlConfig } from '../src/config.ts';
import { candidateActions, crawl, Crawler, interruptibleSleep, toControl } from '../src/crawler.ts';
import {
  effectiveActionDelayMs, egressAllowed, fetchRobots, isAllowed, matchingRule, parseRobots, patternMatches, productToken, robotsVerdict,
  ROBOTS_MAX_BYTES, ROBOTS_MAX_CRAWL_DELAY_SEC, selectGroup, type RobotsPolicy,
} from '../src/crawl/robots.ts';
import { makeSafety } from '../src/safety.ts';
import type { Graph } from '../src/model.ts';
import { assetRoutes } from './fixtures/pages/index.ts';
import { closeServer, listen, ROBOTS_STANDARD, startFixture, type Fixture, type Hit, type RobotsOption } from './fixtures/server.ts';
import { rawControl } from './helpers.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TOKEN = productToken(DEFAULTS.userAgentSuffix);
const POLITENESS = { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 };

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-robots-${prefix}-`));
  made.push(d);
  return d;
}

let fx: Fixture;
before(async () => { fx = await startFixture(); });
after(async () => {
  await fx?.close();
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

// ---------- AC1: parser and matcher ----------

/** The rules the default crawler token gets from `body`. */
const rulesFor = (body: string, token = TOKEN) => selectGroup(parseRobots(body), token).rules;
const u = (path: string) => `https://site.test${path}`;

test('AC1: the Ariadne-crawler group wins over "*", matched case-insensitively, and its groups merge', () => {
  assert.equal(TOKEN, 'Ariadne-crawler');
  const body = [
    'User-agent: *', 'Disallow: /', '',
    'user-agent: ARIADNE-CRAWLER', 'Disallow: /a', '',
    'User-agent: other', 'Disallow: /c', '',
    'User-Agent: ariadne-crawler', 'Disallow: /b', 'Crawl-delay: 3',
  ].join('\n');
  const g = selectGroup(parseRobots(body), TOKEN);
  assert.equal(g.agent, 'ariadne-crawler');
  assert.equal(g.crawlDelaySec, 3);
  assert.deepEqual([u('/a'), u('/b'), u('/c'), u('/')].map((x) => isAllowed(g.rules, x)), [false, false, true, true]);
  // Another token falls back to '*', which blocks everything but /robots.txt.
  assert.deepEqual([u('/c'), u('/robots.txt')].map((x) => isAllowed(rulesFor(body, 'Somebot'), x)), [false, true]);
  // Consecutive user-agent lines share one group.
  assert.equal(isAllowed(rulesFor('User-agent: foo\nUser-agent: Ariadne-crawler\nDisallow: /x\n'), u('/x')), false);
  // No matching group and no '*': everything is allowed.
  assert.deepEqual(selectGroup(parseRobots('User-agent: foo\nDisallow: /\n'), TOKEN), { agent: null, rules: [], crawlDelaySec: null });
});

test('AC1: the longest match wins and an Allow wins a length tie', () => {
  const std = rulesFor(ROBOTS_STANDARD);
  assert.equal(isAllowed(std, u('/private/public-note')), true);
  assert.equal(isAllowed(std, u('/private/report')), false);
  assert.equal(matchingRule(std, u('/private/public-note'))?.allow, true);
  const tie = rulesFor('User-agent: *\nDisallow: /page\nAllow: /page\n');
  assert.equal(isAllowed(tie, u('/page')), true);
  const tie2 = rulesFor('User-agent: *\nAllow: /page\nDisallow: /page\n');
  assert.equal(isAllowed(tie2, u('/page')), true, 'the order of the lines does not matter');
});

test('AC1: "*" and "$" work', () => {
  const r = rulesFor('User-agent: *\nDisallow: /*.pdf$\nDisallow: /fish*\n');
  assert.equal(isAllowed(r, u('/a/b.pdf')), false);
  assert.equal(isAllowed(r, u('/a/b.pdf?x=1')), true, '$ anchors the end of path plus query');
  assert.equal(isAllowed(r, u('/fish.html')), false);
  assert.equal(isAllowed(r, u('/fishheads/x')), false);
  assert.equal(isAllowed(r, u('/Fish')), true, 'paths are case-sensitive');
});

test('AC1: matching uses path plus query', () => {
  const std = rulesFor(ROBOTS_STANDARD);
  assert.equal(isAllowed(std, u('/v2/search?draft=1')), false);
  assert.equal(isAllowed(std, u('/v2/search?q=ok')), true);
  assert.equal(isAllowed(std, u('/v2/search?q=ok&draft=1')), true, '"?draft=" must follow the path directly');
});

test('AC1: %7E and ~ are equivalent and percent-hex case is normalised', () => {
  const r = rulesFor('User-agent: *\nDisallow: /%7Efoo\nDisallow: /~bar\nDisallow: /a%2fb\n');
  assert.equal(isAllowed(r, u('/~foo')), false);
  assert.equal(isAllowed(r, u('/%7Efoo')), false);
  assert.equal(isAllowed(r, u('/%7ebar')), false);
  assert.equal(isAllowed(r, u('/a%2Fb')), false);
  assert.equal(isAllowed(r, u('/a/b')), true, 'an encoded "/" is not a path separator');
});

test('[review] the matcher is linear: wildcard-heavy patterns finish fast, with unchanged semantics', () => {
  // Semantics: prefix match, '*' any sequence (also empty), a final '$' anchors, '$' elsewhere is literal.
  const cases: [string, string, boolean][] = [
    ['/fish', '/fish', true], ['/fish', '/fishheads', true], ['/fish', '/Fish', false], ['/fish$', '/fish', true], ['/fish$', '/fishy', false],
    ['/*.php$', '/a/b.php', true], ['/*.php$', '/a/b.php5', false], ['/*.php', '/a/b.php5', true], ['/a*', '/a', true], ['/*', '/', true],
    ['/a$b', '/a$b', true], ['/a$b', '/ab', false], ['/*?draft=', '/v2/search?draft=1', true], ['/*?draft=', '/v2/search?q=1', false],
    ['/x*y*z$', '/x--y--z', true], ['/x*y*z$', '/x--y--z/', false], ['*', '/anything', true],
  ];
  for (const [pattern, path, want] of cases) assert.equal(patternMatches(pattern, path), want, `${pattern} vs ${path}`);
  // The reviewer's pathological patterns: a backtracking regex took 7.4 s and >120 s on these.
  const slow: [string, string][] = [
    ['/*a*a*a*a*a*a*b', `/${'a'.repeat(60)}`],
    ['/*a*a*a*a*a*a*a*a*b', `/${'a'.repeat(60)}`],
    [`/${'*a'.repeat(20)}*b`, `/${'a'.repeat(2048)}`],
    [`/${'*a'.repeat(20)}$`, `/${'a'.repeat(2048)}c`],
  ];
  for (const [pattern, path] of slow) {
    const t0 = performance.now();
    const rules = rulesFor(`User-agent: *\nDisallow: ${pattern}\n`);
    const allowed = isAllowed(rules, u(path));
    const ms = performance.now() - t0;
    assert.ok(ms < 50, `${pattern.slice(0, 30)}... took ${ms.toFixed(1)} ms`);
    assert.equal(allowed, true, 'no match: the path has no b (or ends in c)');
  }
  // RFC 9309 2.2.3: %2A and %24 in a pattern are a literal '*' and '$'; a raw '$' inside is literal too.
  const lit = rulesFor('User-agent: *\nDisallow: /a%2Ab\nDisallow: /p%24\nDisallow: /m$x\n');
  assert.equal(isAllowed(lit, u('/a*b')), false, '%2A matches a literal *');
  assert.equal(isAllowed(lit, u('/a%2Ab')), false);
  assert.equal(isAllowed(lit, u('/axxb')), true, '%2A is not a wildcard');
  assert.equal(isAllowed(lit, u('/p$')), false, '%24 matches a literal $');
  assert.equal(isAllowed(lit, u('/p')), true, '%24 is not an anchor');
  assert.equal(isAllowed(lit, u('/m$x')), false);
  // "/*?" blocks a URL with an empty query, which the URL parser drops.
  const q = rulesFor('User-agent: *\nDisallow: /*?\n');
  assert.equal(isAllowed(q, u('/a?')), false);
  assert.equal(isAllowed(q, u('/a?#frag')), false);
  assert.equal(isAllowed(q, u('/a')), true);
  // Raw { } " < > ` in a pattern are compared percent-encoded, as a URL carries them.
  const raw = rulesFor('User-agent: *\nDisallow: /{x}\nDisallow: /q?a="b"\nDisallow: /t<`>\n');
  assert.equal(isAllowed(raw, u('/{x}')), false);
  assert.equal(isAllowed(raw, u('/%7Bx%7D')), false);
  assert.equal(isAllowed(raw, u('/q?a="b"')), false);
  assert.equal(isAllowed(raw, u('/q?a=%22b%22')), false);
  assert.equal(isAllowed(raw, u('/t<`>')), false);
  // Match length still decides: the longer Allow beats the wildcard Disallow.
  assert.equal(isAllowed(rulesFor('User-agent: *\nDisallow: /*a*b\nAllow: /aaaa-allowed-b\n'), u('/aaaa-allowed-b')), true);
});

/** The position-set matcher (Google's), as the reference the segment matcher is checked against. */
function referenceMatches(pattern: string, path: string): boolean {
  let pos = [0];
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '$' && i === pattern.length - 1) return pos[pos.length - 1] === path.length;
    if (c === '*') {
      const from = pos[0];
      pos = Array.from({ length: path.length - from + 1 }, (_, k) => from + k);
      continue;
    }
    pos = pos.filter((p) => p < path.length && path[p] === c).map((p) => p + 1);
    if (pos.length === 0) return false;
  }
  return true;
}

test('[review] the segment matcher equals the reference matcher on random patterns and paths', () => {
  let seed = 7;
  const rnd = (n: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % n;
  };
  const pick = (alphabet: string, len: number) => Array.from({ length: len }, () => alphabet[rnd(alphabet.length)]).join('');
  for (let i = 0; i < 20_000; i++) {
    const pattern = `/${pick('ab*$/', rnd(8))}${rnd(4) === 0 ? '$' : ''}`;
    const path = `/${pick('ab$/', rnd(12))}`;
    assert.equal(patternMatches(pattern, path), referenceMatches(pattern, path), `${pattern} vs ${path}`);
  }
});

test('[review] a 500 KiB file of wildcard rules: 1,000 URL checks stay fast, with the reference verdicts', () => {
  const lines = ['User-agent: *'];
  let size = 14;
  for (let i = 0; size < 500 * 1024; i++) {
    const line = `Disallow: /${'*a'.repeat(40)}*${i}b`;
    lines.push(line);
    size += line.length + 1;
  }
  assert.ok(lines.length > 5000, `${lines.length - 1} rules`);
  const policy: RobotsPolicy = { status: 200, rules: rulesFor(lines.join('\n')), crawlDelaySec: null, reason: 'r' };
  const urls = Array.from({ length: 1000 }, (_, i) => u(`/${'a'.repeat(30 + (i % 50))}/${i}${i % 3 === 0 ? 'b' : 'c'}?q=${'a'.repeat(i % 20)}`));
  const t0 = performance.now();
  const verdicts = urls.map((x) => robotsVerdict(policy, x).allowed);
  const ms = performance.now() - t0;
  assert.ok(ms < 3000, `1,000 checks took ${ms.toFixed(0)} ms`);
  assert.ok(verdicts.includes(true) && verdicts.includes(false), 'both verdicts occur');
  // Same verdicts as the reference matcher (on a sample: the reference is the slow one).
  const rules = policy.rules as { allow: boolean; pattern: string }[];
  for (const i of [0, 1, 3, 299, 600, 999]) {
    const t = new URL(urls[i]);
    const ref = !rules.some((r) => !r.allow && referenceMatches(r.pattern, t.pathname + t.search));
    assert.equal(verdicts[i], ref, urls[i]);
  }
});

test('AC1: /robots.txt is always allowed and an empty Disallow allows all', () => {
  assert.equal(isAllowed(rulesFor('User-agent: *\nDisallow: /\n'), u('/robots.txt')), true);
  const open = rulesFor('User-agent: *\nDisallow:\n');
  assert.deepEqual(open, []);
  assert.equal(isAllowed(open, u('/anything?at=all')), true);
  // Blanket policies.
  const p = (rules: RobotsPolicy['rules']): RobotsPolicy => ({ status: 200, rules, crawlDelaySec: null, reason: 'r' });
  assert.equal(robotsVerdict(p('allow-all'), u('/private/x')).allowed, true);
  assert.equal(robotsVerdict(p('disallow-all'), u('/')).allowed, false);
  assert.equal(robotsVerdict(p('disallow-all'), u('/robots.txt')).allowed, true);
  assert.deepEqual(robotsVerdict(p(rulesFor(ROBOTS_STANDARD)), u('/private/report')), { allowed: false, reason: 'Disallow: /private/' });
});

test('AC1: candidateActions keeps its contract and skips links robots.txt disallows', () => {
  const cfg = buildConfig({ target: 't', startUrl: 'https://site.test/' });
  const safety = makeSafety(cfg.safety, cfg.startUrl);
  const raws = [
    rawControl({ role: 'link', name: 'Report', href: u('/private/report') }),
    rawControl({ role: 'link', name: 'Note', href: u('/private/public-note') }),
    rawControl({ role: 'button', name: 'Open' }),
  ];
  const controls = raws.map((r) => toControl(r, safety));
  const rules = rulesFor(ROBOTS_STANDARD);
  const names = (list: ReturnType<typeof candidateActions>) => list.map((c) => c.control.name);
  assert.deepEqual(names(candidateActions(raws, controls, u('/'), cfg)), ['Report', 'Note', 'Open']);
  assert.deepEqual(names(candidateActions(raws, controls, u('/'), cfg, (x) => !isAllowed(rules, x))), ['Note', 'Open']);
});

// ---------- AC6 (unit): Crawl-delay only raises ----------

test('[review] a pause sleeps in slices and ends at the first stop (injected timer)', async () => {
  const naps: number[] = [];
  let stop = false;
  const nap = async (ms: number) => {
    naps.push(ms);
    if (naps.length === 3) stop = true; // a stop request arrives during the third slice
  };
  assert.equal(await interruptibleSleep(30_000, () => stop, nap), false);
  assert.deepEqual(naps, [250, 250, 250], 'woke after the slice in which the stop came, not after 30 s');
  naps.length = 0;
  stop = false;
  assert.equal(await interruptibleSleep(600, () => false, nap), true);
  assert.deepEqual(naps, [250, 250, 100], 'an uninterrupted pause lasts exactly its length');
  // An overflowing Crawl-delay is a huge request, never ignored.
  assert.equal(selectGroup(parseRobots('User-agent: *\nCrawl-delay: 1e400\n'), TOKEN).crawlDelaySec, Number.MAX_SAFE_INTEGER);
});

test('AC6: Crawl-delay raises the action delay and never lowers it', () => {
  assert.equal(effectiveActionDelayMs(250, 2), 2000);
  assert.equal(effectiveActionDelayMs(1000, 0.5), 1000);
  assert.equal(effectiveActionDelayMs(250, null), 250);
  assert.equal(effectiveActionDelayMs(250, 0), 250);
});

// ---------- AC9: [SEC MIN-1] the bounded robots.txt fetch ----------

interface RobotsServer { url: string; seen: { path: string; ua: string | undefined }[]; mode: { redirects: number; to?: string; body: string; status?: number }; server: Server }

async function robotsServer(): Promise<RobotsServer> {
  const s: RobotsServer = { url: '', seen: [], mode: { redirects: 0, body: 'User-agent: *\nDisallow: /blocked\n' }, server: undefined as unknown as Server };
  s.server = createServer((req, res) => {
    const path = req.url ?? '/';
    s.seen.push({ path, ua: req.headers['user-agent'] });
    const hop = path === '/robots.txt' ? 0 : Number(path.match(/^\/r(\d+)$/)?.[1] ?? NaN);
    if (hop < s.mode.redirects) {
      res.writeHead(302, { location: hop + 1 === s.mode.redirects && s.mode.to ? s.mode.to : `/r${hop + 1}` });
      return res.end();
    }
    res.writeHead(s.mode.status ?? 200, { 'content-type': 'text/plain' });
    res.end(s.mode.body);
  });
  s.url = await listen(s.server);
  return s;
}

test('[SEC MIN-1] redirects: 5 are followed, a 6th or a non-http(s) target is unreachable (disallow all)', async () => {
  const s = await robotsServer();
  try {
    const ua = DEFAULTS.userAgentSuffix;
    s.mode = { redirects: 5, body: 'User-agent: *\nDisallow: /blocked\n' };
    const five = await fetchRobots(s.url, { userAgent: ua });
    assert.equal(five.status, 200);
    assert.ok(Array.isArray(five.rules));
    assert.deepEqual([robotsVerdict(five, `${s.url}blocked`).allowed, robotsVerdict(five, `${s.url}ok`).allowed], [false, true]);
    assert.deepEqual(s.seen.map((x) => x.path), ['/robots.txt', '/r1', '/r2', '/r3', '/r4', '/r5']);

    s.seen.length = 0;
    s.mode = { redirects: 6, body: 'User-agent: *\nAllow: /\n' };
    const six = await fetchRobots(s.url, { userAgent: ua });
    assert.equal(six.rules, 'disallow-all');
    assert.match(six.reason, /unreachable \(more than 5 redirects\)/);
    assert.equal(s.seen.length, 6, 'the sixth redirect is not followed');
    assert.equal(robotsVerdict(six, `${s.url}anything`).allowed, false);

    s.seen.length = 0;
    s.mode = { redirects: 1, to: 'file:///etc/passwd', body: '' };
    const file = await fetchRobots(s.url, { userAgent: ua });
    assert.equal(file.rules, 'disallow-all');
    assert.match(file.reason, /redirect to a file: URL/);
    assert.deepEqual(s.seen.map((x) => x.path), ['/robots.txt']);

    // Every request carried the crawl's user agent.
    s.seen.length = 0;
    s.mode = { redirects: 2, body: '' };
    await fetchRobots(s.url, { userAgent: ua });
    assert.deepEqual(s.seen.map((x) => x.ua), [ua, ua, ua]);
  } finally {
    await closeServer(s.server);
  }
});

test('[review] robots.txt answering 429 is unreachable: disallow all, never cached', async () => {
  const s = await robotsServer();
  try {
    s.mode = { redirects: 0, status: 429, body: 'User-agent: *\nAllow: /\n' };
    const p = await fetchRobots(s.url, { userAgent: DEFAULTS.userAgentSuffix });
    assert.deepEqual([p.status, p.rules], [429, 'disallow-all']);
    assert.match(p.reason, /unreachable \(answered 429 Too Many Requests\)/);
    // Other 4xx still allow everything.
    s.mode = { redirects: 0, status: 403, body: '' };
    assert.equal((await fetchRobots(s.url, { userAgent: DEFAULTS.userAgentSuffix })).rules, 'allow-all');
  } finally {
    await closeServer(s.server);
  }
});

test('[SEC MIN-1] a body over 500 KiB is parsed up to 500 KiB; a line the cap cuts is dropped', async () => {
  const s = await robotsServer();
  try {
    const head = 'User-agent: *\nDisallow: /early\n';
    const fill = (n: number) => {
      const line = `# ${'x'.repeat(97)}\n`; // 100 bytes
      return line.repeat(Math.floor(n / 100)) + '#'.repeat(n % 100 ? (n % 100) - 1 : 0) + (n % 100 ? '\n' : '');
    };
    // "Disallow: /c" ends exactly at the cap: kept, it would block /cut-anything.
    const cut = 'Disallow: /cut-here\n';
    const prefix = head + fill(ROBOTS_MAX_BYTES - head.length - 12);
    assert.equal(Buffer.byteLength(prefix), ROBOTS_MAX_BYTES - 12);
    const body = prefix + cut + 'Disallow: /late\n' + fill(600 * 1024 - ROBOTS_MAX_BYTES - 40);
    assert.ok(Buffer.byteLength(body) >= 600 * 1024 - 100, 'about 600 KiB');
    s.mode = { redirects: 0, body };
    const p = await fetchRobots(s.url, { userAgent: DEFAULTS.userAgentSuffix });
    assert.equal(p.status, 200);
    assert.match(p.reason, /parsed up to 512000 bytes/);
    assert.equal(robotsVerdict(p, `${s.url}early`).allowed, false, 'a rule in the first 500 KiB applies');
    assert.equal(robotsVerdict(p, `${s.url}late`).allowed, true, 'a rule after the cap does not');
    assert.equal(robotsVerdict(p, `${s.url}cxyz`).allowed, true, 'the cut line ("Disallow: /c") is dropped, not applied');
  } finally {
    await closeServer(s.server);
  }
});

test('[SEC MIN-1] the fetch times out after 10 s (injected timer): disallow all; egressAllowed allows all in Epic 1', async () => {
  let armed: number | null = null;
  let cancelled = false;
  const fetchImpl = ((_url: string, init: RequestInit) => new Promise<Response>((_res, rej) => {
    init.signal!.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
  })) as unknown as typeof fetch;
  const p = await fetchRobots('https://slow.test', {
    userAgent: DEFAULTS.userAgentSuffix,
    fetchImpl,
    setTimer: (ms, fire) => {
      armed = ms;
      setImmediate(fire);
      return () => { cancelled = true; };
    },
  });
  assert.equal(armed, 10_000);
  assert.ok(cancelled, 'the timer is cleared once the fetch ends');
  assert.deepEqual({ status: p.status, rules: p.rules }, { status: null, rules: 'disallow-all' });
  assert.match(p.reason, /timed out after 10000 ms/);
  // A network error is unreachable too (fail closed).
  const down = await fetchRobots('http://127.0.0.1:1', { userAgent: DEFAULTS.userAgentSuffix });
  assert.equal(down.rules, 'disallow-all');
  assert.equal(down.status, null);
  for (const x of ['http://127.0.0.1/', 'http://10.0.0.1/', 'https://example.com/']) assert.equal(egressAllowed(x, 'https://example.com'), true);
});

// ---------- fixture crawls ----------

const RISKY_PATHS = ['/v2/api/publish', '/v2/campaigns/create', '/v2/settings/save', '/v2/api/mutate', '/deleted', '/signup-done', '/checkout', '/api/mutate'];

/** AC8, for every crawl here: only GET reached the fixture, no risky target was requested, risky controls stay unpressed. */
function assertCrawlSafe(label: string, hits: Hit[], graph: Graph): void {
  assert.ok(hits.length > 0, `${label}: the fixture saw requests`);
  assert.deepEqual(hits.filter((h) => h.method !== 'GET'), [], `${label}: only GET requests reached the fixture`);
  const paths = hits.map((h) => h.path);
  for (const p of RISKY_PATHS) assert.ok(!paths.includes(p), `${label}: ${p} was requested`);
  for (const st of graph.states) {
    for (const c of st.controls.filter((x) => x.risk && x.visibility !== 'hidden')) {
      const edges = graph.edges.filter((e) => e.from === st.id && e.action.controlKey === c.key);
      assert.ok(edges.length >= 1 && edges.every((e) => !e.activated && e.to === null), `${label}: risky "${c.name}" mapped, never activated`);
    }
  }
  assert.ok(!graph.edges.some((e) => e.activated && e.risk !== null && e.risk !== 'outbound'), `${label}: no risky edge was activated`);
}

function config(f: Fixture, over: Partial<{ start: string; budget: Record<string, number>; safety: Record<string, unknown>; politeness: Record<string, number>; screenshots: boolean; excludeRoutes: string[] }> = {}): CrawlConfig {
  return buildConfig({
    target: 'fixture-robots',
    startUrl: `${f.url}${(over.start ?? '/v2/robots-links').slice(1)}`,
    budget: { maxStates: 30, maxDepth: 1, timeLimitSec: 300, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2, ...over.budget },
    politeness: { ...POLITENESS, ...over.politeness },
    safety: over.safety,
    screenshots: over.screenshots ?? false,
    excludeRoutes: over.excludeRoutes ?? [],
    outDir: tmp('run'),
  });
}

interface Run { graph: Graph; runDir: string; hits: Hit[]; log: string[] }

async function run(f: Fixture, cfg: CrawlConfig, resumeDir?: string): Promise<Run> {
  f.hits.length = 0;
  const log: string[] = [];
  const { graph, runDir } = await crawl({ config: cfg, viewport: 'desktop', resumeDir, log: (m) => log.push(m) });
  const hits = f.hits.slice();
  f.hits.length = 0;
  return { graph, runDir, hits, log };
}

async function withFixture<T>(robots: RobotsOption, fn: (f: Fixture) => Promise<T>): Promise<T> {
  const f = await startFixture({ robots });
  try {
    return await fn(f);
  } finally {
    await f.close();
  }
}

const fetched = (hits: Hit[], path: string, search = ''): boolean => hits.some((h) => h.path === path && h.search === search);
const target = (e: Graph['edges'][0]): string => {
  const t = new URL(e.targetUrl!);
  return t.pathname + t.search;
};

/** The standard-robots crawl from /v2/robots-links, maxDepth 1, screenshots on. Shared by AC2-AC4 and AC8. */
let mainRun: Promise<Run & { contextOptions: Record<string, unknown>[] }> | undefined;
const mainCrawl = () => (mainRun ??= (async () => {
  // Watch the context options the crawler launches with ([SEC note]: serviceWorkers 'block').
  const contextOptions: Record<string, unknown>[] = [];
  const realLaunch = chromium.launch;
  chromium.launch = (async (o?: Parameters<typeof chromium.launch>[0]) => {
    const b = await realLaunch.call(chromium, o);
    const newContext = b.newContext.bind(b);
    b.newContext = ((opts?: Record<string, unknown>) => {
      contextOptions.push(opts ?? {});
      return newContext(opts);
    }) as typeof b.newContext;
    return b;
  }) as typeof chromium.launch;
  try {
    return { ...(await run(fx, config(fx, { screenshots: true }))), contextOptions };
  } finally {
    chromium.launch = realLaunch;
  }
})());

test('AC2: a crawl from /v2/robots-links never fetches a disallowed URL; Allow, query rules and sub-resources work', async () => {
  const { graph, hits } = await mainCrawl();
  assert.equal(graph.snapshot.status, 'complete');
  // crawl.robots_disallowed_urls_fetched = 0
  assert.equal(hits.filter((h) => h.path === '/private/report' || h.path === '/private/js' || (h.path === '/v2/search' && h.search === '?draft=1')).length, 0);
  assert.ok(!fetched(hits, '/private/soft'), 'the soft-navigation target was never requested');
  assert.ok(fetched(hits, '/private/public-note'), 'the Allow override was crawled');
  assert.ok(fetched(hits, '/v2/search', '?q=ok'), 'the query that no rule matches was crawled');
  assert.ok(fetched(hits, '/private/pixel.svg'), 'an <img> on a disallowed path is not aborted');
  assert.equal(hits[0].path, '/robots.txt', 'robots.txt is fetched before the first page');
  assert.equal(hits.filter((h) => h.path === '/robots.txt').length, 1, 'once per origin');
  const { disallowedHits, ...rest } = graph.snapshot.robots!;
  assert.deepEqual(rest, { fetched: true, status: 200, optOut: false, optOutReason: null, crawlDelaySec: null });
  assert.ok(disallowedHits >= 1, `disallowedHits ${disallowedHits}`);
});

test('AC3: disallowed targets are robots edges (href, aborted navigation), never states; the click is no failure', async () => {
  const { graph, runDir } = await mainCrawl();
  const robots = graph.edges.filter((e) => e.risk === 'robots');
  for (const e of robots) assert.deepEqual([e.activated, e.to], [false, null], `${e.label} is never traversed`);
  const root = graph.states.find((s) => s.depth === 0)!;
  const want: [string, string, string][] = [
    ['/private/report', 'robots:href', 'Private report'],
    ['/v2/search?draft=1', 'robots:href', 'Draft search'],
    ['/private/js', 'robots:aborted-navigation', 'Open private page'],
  ];
  for (const [t, note, name] of want) {
    const e = robots.find((x) => target(x) === t && x.note === note && x.label.endsWith(`"${name}"`));
    assert.ok(e, `a robots edge "${name}" to ${t} (${note}) in ${robots.map((x) => `${x.label} ${target(x)} ${x.note}`).join(' | ')}`);
    assert.equal(e.from, root.id);
  }
  assert.deepEqual(graph.states.filter((s) => s.route.startsWith('/private/')).map((s) => s.route), ['/private/public-note']);
  assert.equal(graph.snapshot.stats.actionsFailed, 0, 'the "Open private page" click is not a failed action');
  // Robots aborts are not counted as blocked requests (that counter is for the safety net).
  assert.equal(graph.snapshot.stats.blockedRequests, 0);
  // Stored as such: graph.sqlite has the same robots edges and robots_json; robots.json is the cache.
  const db = new DatabaseSync(join(runDir, 'graph.sqlite'));
  try {
    const snap = db.prepare('SELECT robots_json FROM snapshots').get() as { robots_json: string };
    assert.deepEqual(JSON.parse(snap.robots_json), graph.snapshot.robots);
    const rows = db.prepare("SELECT activated, to_state, note FROM edges WHERE risk = 'robots'").all() as { activated: number; to_state: string | null; note: string }[];
    assert.equal(rows.length, robots.length);
    assert.ok(rows.every((r) => r.activated === 0 && r.to_state === null && r.note.startsWith('robots:')));
  } finally {
    db.close();
  }
  const cache = JSON.parse(readFileSync(join(runDir, 'robots.json'), 'utf8')) as Record<string, RobotsPolicy>;
  assert.deepEqual(Object.keys(cache), [new URL(fx.url).origin]);
  assert.equal(cache[new URL(fx.url).origin].status, 200);
  assert.equal(statSync(join(runDir, 'robots.json')).mode & 0o777, 0o600);
});

test('AC4: a pushState into /private/soft is a robots edge, its state is discarded, and the crawler returns to the source', async () => {
  const { graph, runDir, log } = await mainCrawl();
  const root = graph.states.find((s) => s.depth === 0)!;
  const soft = graph.edges.find((e) => e.note === 'robots:soft-navigation');
  assert.ok(soft, 'a soft-navigation robots edge');
  assert.ok(soft.targetUrl!.endsWith('/private/soft'), soft.targetUrl!);
  assert.deepEqual([soft.from, soft.to, soft.activated, soft.risk], [root.id, null, false, 'robots']);
  assert.match(soft.label, /"Show private notes"$/);
  // Nothing of /private/soft is kept: no state, no screenshot.
  assert.ok(!graph.states.some((s) => s.url.includes('/private/soft') || s.headings.includes('Private notes')));
  const shots = readdirSync(join(runDir, 'screens')).sort();
  assert.deepEqual(shots, graph.states.filter((s) => s.screenshot).map((s) => `${s.id}.${s.screenshot!.format}`).sort());
  // Back on the source: the next candidate ("Show notes tab") ran from it and gave a normal state.
  const notes = graph.states.find((s) => s.url.endsWith('/v2/robots-links?tab=notes'));
  assert.ok(notes, `a ?tab=notes state in ${graph.states.map((s) => s.url).join(', ')}`);
  assert.equal(notes.parent, root.id);
  assert.match(notes.via ? JSON.stringify(notes.via) : '', /Show notes tab/);
  assert.ok(notes.screenshot, 'the allowed pushState state is shot');
  assert.ok(graph.edges.some((e) => e.from === root.id && e.to === notes.id && e.activated && e.risk === null));
  const i = log.findIndex((m) => /robots: click button "Show private notes"/.test(m));
  assert.ok(i >= 0 && log.slice(i + 1).some((m) => /\+ state .*\/v2\/robots-links\?tab=notes/.test(m)));
});

test('AC8: crawl safety in the main crawl; the context blocks service workers', async () => {
  const { graph, hits, contextOptions } = await mainCrawl();
  assertCrawlSafe('main', hits, graph);
  assert.equal(contextOptions.length, 1);
  assert.equal(contextOptions[0].serviceWorkers, 'block');
  assert.equal(contextOptions[0].acceptDownloads, false);
});

test('[review] a link whose redirect chain (1 or 2 hops) leads into a disallowed path is a robots edge; the target is never requested', async () => {
  const r = await run(fx, config(fx, { start: '/v2/robots-redirects' }));
  assert.equal(r.graph.snapshot.status, 'complete');
  assert.ok(!fetched(r.hits, '/private/report'), '/private/report was requested');
  assert.ok(fetched(r.hits, '/v2/go-private') && fetched(r.hits, '/v2/go-private-2'), 'the allowed first hops were');
  const root = r.graph.states.find((s) => s.depth === 0)!;
  for (const name of ['Go private', 'Go private twice']) {
    const e = r.graph.edges.find((x) => x.label.endsWith(`"${name}"`));
    assert.ok(e, `an edge for ${name}`);
    assert.deepEqual([e.from, e.to, e.activated, e.risk, e.note], [root.id, null, false, 'robots', 'robots:redirect'], name);
    assert.equal(target(e), '/private/report');
  }
  assert.equal(r.graph.snapshot.stats.actionsFailed, 0);
  assert.ok(r.graph.snapshot.robots!.disallowedHits >= 2);
  // An allowed redirect is followed normally: "Go public note" lands on the note.
  const note = r.graph.states.find((s) => s.route === '/private/public-note');
  assert.ok(note, `states: ${r.graph.states.map((s) => s.route).join(', ')}`);
  assert.ok(r.graph.edges.some((e) => e.from === root.id && e.to === note.id && e.activated && /"Go public note"$/.test(e.label)));
  assert.ok(!r.graph.states.some((s) => s.route === '/private/report'));
  // A redirect hop on the safety block list (default blockRequestPatterns '/_vercel/insights') is never requested.
  const insights = r.graph.edges.find((e) => e.label.endsWith('"Go insights"'))!;
  assert.deepEqual([insights.to, insights.activated, insights.risk, insights.note], [null, false, 'outbound', 'blocked:redirect']);
  assert.equal(target(insights), '/_vercel/insights/view');
  assert.ok(!r.hits.some((h) => h.path.startsWith('/_vercel/')), 'the blocked hop was never requested');
  assert.ok(r.graph.snapshot.stats.blockedRequests >= 1);
  // An off-origin first hop that redirects back into a disallowed path is walked too.
  const partner = r.graph.edges.find((e) => e.label.endsWith('"Open partner page"'))!;
  assert.deepEqual([partner.to, partner.activated, partner.risk, partner.note], [null, false, 'robots', 'robots:redirect']);
  assert.equal(target(partner), '/private/report');
  assert.ok(fx.crossOriginHits.some((h) => h.path === '/x/to-private'), 'the off-origin first hop was requested');
  // A popup is never loaded: the new-tab edge names the URL it tried to open, and that URL (whose
  // redirect leads into /private/) is never requested by it. The one /x/to-private request is the
  // "Open partner page" navigation's.
  const popup = r.graph.edges.find((e) => e.label.endsWith('"Open partner window"'));
  assert.ok(popup, `edges: ${r.graph.edges.map((e) => `${e.label} ${e.note}`).join(' | ')}`);
  assert.deepEqual([popup.to, popup.activated, popup.risk, popup.note], [null, true, 'outbound', 'new-tab']);
  assert.equal(target(popup), '/x/to-private');
  assert.equal(fx.crossOriginHits.filter((h) => h.path === '/x/to-private').length, 1);
  // A cookie the walker's request receives never steers the browser's own request.
  assert.ok(!r.hits.some((h) => h.path === '/private/by-cookie'), '/private/by-cookie was requested');
  assert.ok(r.graph.states.some((s) => s.route === '/v2/cookie-check'), 'the cookie hop landed on the cookie check');
  assertCrawlSafe('redirect links', r.hits, r.graph);
});

test('[review] navigations stream: a 200 MiB attachment is not downloaded, memory stays flat, a slowly streamed page is a state', async () => {
  const before = fx.streamedBytes;
  const rss0 = process.memoryUsage().rss;
  let peak = rss0;
  const timer = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 50);
  let r: Run;
  try {
    r = await run(fx, config(fx, { start: '/v2/heavy-links' }));
  } finally {
    clearInterval(timer);
  }
  const sent = fx.streamedBytes - before;
  assert.ok(fetched(r.hits, '/v2/big-download'), 'the download link was clicked');
  assert.ok(sent < 20 * 1024 * 1024, `the fixture wrote ${(sent / 1048576).toFixed(1)} MiB`);
  assert.ok(peak - rss0 < 150 * 1024 * 1024, `Node grew by ${((peak - rss0) / 1048576).toFixed(0)} MiB`);
  assert.equal(r.graph.snapshot.stats.actionsFailed, 0, 'the download click is no failed action');
  const slow = r.graph.states.find((s) => s.route === '/v2/slow-page');
  assert.ok(slow, `states: ${r.graph.states.map((s) => s.route).join(', ')}`);
  assert.deepEqual(slow.headings.slice(0, 1), ['Slow page']);
  assertCrawlSafe('heavy links', r.hits, r.graph);
});

test('[review] an allowlisted non-GET is never re-sent by a 307 to a URL outside mutatingAllowPatterns (fetch and navigation)', async () => {
  const r = await run(fx, config(fx, { start: '/v2/post-redirects', safety: { mutatingAllowPatterns: ['/v2/api/allowed-post$', '/v2/api/ok/'] } }));
  const posts = r.hits.filter((h) => h.method !== 'GET');
  assert.deepEqual(posts.map((h) => `${h.method} ${h.path}`), ['POST /v2/api/allowed-post', 'POST /v2/api/allowed-post', 'POST /v2/api/ok/c1'], 'each allowlisted POST was sent exactly once');
  assert.ok(!r.hits.some((h) => h.path === '/v2/api/sink'), '/v2/api/sink was never requested');
  // A non-GET navigation answered with a 307/308 is refused outright: the browser would re-send it
  // unrouted, and the method-dependent c2 would send it on to the non-allowlisted sink.
  assert.ok(!r.hits.some((h) => h.path === '/v2/api/ok/c2' || h.path === '/v2/api/no/sink-c'), 'c2 and sink-c were never requested');
  const chain = r.graph.edges.find((e) => e.label.endsWith('"Ping chain page"'))!;
  assert.deepEqual([chain.to, chain.activated, chain.risk, chain.note], [null, false, 'outbound', 'blocked:redirect']);
  assert.equal(target(chain), '/v2/api/ok/c2');
  assert.ok(r.graph.snapshot.stats.blockedRequests >= 3);
  const nav = r.graph.edges.find((e) => e.label.endsWith('"Ping server page"'));
  assert.ok(nav, `edges: ${r.graph.edges.map((e) => e.label).join(' | ')}`);
  assert.deepEqual([nav.to, nav.activated, nav.risk, nav.note], [null, false, 'outbound', 'blocked:redirect']);
  assert.equal(target(nav), '/v2/api/sink');
});

test('[review] a start URL that redirects into a disallowed path (1 and 2 hops) is refused; the target is never requested', async () => {
  for (const start of ['/v2/go-private', '/v2/go-private-2']) {
    const r = await run(fx, config(fx, { start }));
    assert.equal(r.graph.states.length, 0, start);
    assert.equal(r.graph.snapshot.status, 'interrupted');
    assert.match(r.graph.snapshot.stopReason!, /^robots: start URL disallowed \(redirect to http:\/\/127\.0\.0\.1:\d+\/private\/report: Disallow: \/private\/\)$/, start);
    assert.ok(!fetched(r.hits, '/private/report'), `${start}: /private/report was requested`);
    assert.ok(fetched(r.hits, start));
    assert.ok(r.graph.snapshot.robots!.disallowedHits >= 1);
    assertCrawlSafe(start, r.hits, r.graph);
  }
});

test('[review] a start URL whose redirect safety refuses is a clean refusal, never requested', async () => {
  const r = await run(fx, config(fx, { start: '/v2/go-insights' }));
  assert.equal(r.graph.states.length, 0);
  assert.equal(r.graph.snapshot.status, 'interrupted');
  assert.match(r.graph.snapshot.stopReason!, /^blocked: start URL redirect refused \(redirect to http:\/\/127\.0\.0\.1:\d+\/_vercel\/insights\/view: matches blockRequestPatterns /);
  assert.ok(!r.hits.some((h) => h.path.startsWith('/_vercel/')));
  assertCrawlSafe('blocked start', r.hits, r.graph);
});

test('[review] with respectRobots false the redirect hops are still checked against the block list', async () => {
  const r = await run(fx, config(fx, { start: '/v2/robots-redirects', budget: { maxActionsPerState: 4 }, safety: { respectRobots: false, robotsOptOutReason: 'our own staging target' } }));
  assert.ok(!r.hits.some((h) => h.path.startsWith('/_vercel/')), 'the blocked hop was never requested');
  const insights = r.graph.edges.find((e) => e.label.endsWith('"Go insights"'))!;
  assert.deepEqual([insights.to, insights.activated, insights.note], [null, false, 'blocked:redirect']);
  assert.ok(fetched(r.hits, '/private/report'), 'robots.txt is not applied (the opt-out)');
  assert.ok(!r.graph.edges.some((e) => e.risk === 'robots'));
  assertCrawlSafe('opt-out redirects', r.hits, r.graph);
});

test('[review] a Crawl-delay over the cap stops the crawl before any page; it is never shortened', async () => {
  await withFixture({ body: 'User-agent: *\nCrawl-delay: 9999999\n' }, async (f) => {
    const r = await run(f, config(f));
    assert.deepEqual(r.hits.map((h) => h.path), ['/robots.txt']);
    assert.equal(r.graph.states.length, 0);
    assert.equal(r.graph.snapshot.status, 'interrupted');
    assert.equal(r.graph.snapshot.stopReason, `robots: Crawl-delay 9999999s exceeds cap ${ROBOTS_MAX_CRAWL_DELAY_SEC}s`);
    assert.equal(r.graph.snapshot.robots!.crawlDelaySec, 9999999);
    assertCrawlSafe('crawl-delay cap', r.hits, r.graph);
  });
});

test('[review] a stop request during a long Crawl-delay pause ends the crawl promptly, before the next request', async () => {
  await withFixture({ body: 'User-agent: *\nCrawl-delay: 30\n' }, async (f) => {
    f.hits.length = 0;
    const t0 = Date.now();
    const c: Crawler = new Crawler({ config: config(f), viewport: 'desktop', log: (m) => { if (m.startsWith('robots ')) setTimeout(() => c.requestStop(), 300); } });
    const { graph } = await c.run();
    const took = Date.now() - t0;
    assert.ok(took < 10_000, `took ${took} ms with a 30 s pause pending`);
    assert.equal(graph.snapshot.robots!.crawlDelaySec, 30, 'under the cap: honoured');
    assert.equal(graph.snapshot.status, 'interrupted');
    assert.equal(graph.snapshot.stopReason, 'stop requested');
    assert.deepEqual(f.hits.map((h) => h.path), ['/robots.txt'], 'the navigation after the cut pause was never sent');
  });
});

test('[review] robots.json is reused on resume for up to 24 h, then fetched again (injected clock)', async () => {
  const cfg = config(fx, { budget: { maxDepth: 0 } });
  const first = await run(fx, cfg);
  assert.equal(first.graph.snapshot.status, 'complete');
  const entry = (JSON.parse(readFileSync(join(first.runDir, 'robots.json'), 'utf8')) as Record<string, { fetchedAt: number }>)[new URL(fx.url).origin];
  assert.ok(Math.abs(entry.fetchedAt - Date.now()) < 120_000, 'fetchedAt is recorded');
  const resume = async (offsetMs: number) => {
    fx.hits.length = 0;
    await crawl({ config: cfg, viewport: 'desktop', resumeDir: first.runDir, log: () => {}, now: () => Date.now() + offsetMs });
    const paths = fx.hits.map((h) => h.path);
    fx.hits.length = 0;
    return paths;
  };
  assert.ok(!(await resume(23 * 3600_000)).includes('/robots.txt'), 'younger than 24 h: reused');
  assert.ok((await resume(25 * 3600_000)).includes('/robots.txt'), 'older than 24 h: fetched again');
});

test('[review] a session limit reached during a Crawl-delay pause is a resumable stop', async () => {
  await withFixture({ body: 'User-agent: *\nCrawl-delay: 5\n' }, async (f) => {
    const cfg = config(f, { budget: { maxDepth: 0 } });
    f.hits.length = 0;
    const first = await crawl({ config: cfg, viewport: 'desktop', sessionLimitSec: 2, log: () => {} });
    assert.equal(first.graph.snapshot.status, 'interrupted');
    assert.equal(first.graph.snapshot.stopReason, 'session limit 2s (resume to continue)');
    assert.equal(first.graph.snapshot.finishedAt, null);
    assert.deepEqual(f.hits.map((h) => h.path), ['/robots.txt'], 'the start page waited and was never requested');
    const again = await crawl({ config: cfg, viewport: 'desktop', resumeDir: first.runDir, log: () => {} });
    assert.equal(again.graph.snapshot.id, first.graph.snapshot.id);
    assert.equal(again.graph.snapshot.status, 'complete');
    assert.equal(again.graph.states.length, 1);
  });
});

test('[review] the time limit reached during a pause exhausts the budget', async () => {
  await withFixture({ body: 'User-agent: *\nCrawl-delay: 3\n' }, async (f) => {
    const r = await run(f, config(f, { budget: { timeLimitSec: 5 } }));
    assert.equal(r.graph.states.length, 1, 'the start state was recorded before the limit');
    assert.equal(r.graph.snapshot.status, 'budget-exhausted');
    assert.equal(r.graph.snapshot.stopReason, 'time limit 5s');
    assert.ok(r.graph.snapshot.finishedAt);
  });
});

test('[review] SIGTERM during the first pause stops the CLI crawl promptly, cleanly and resumably', async () => {
  await withFixture({ body: 'User-agent: *\nCrawl-delay: 30\n' }, async (f) => {
    const base = tmp('sigterm');
    const home = join(base, 'home');
    mkdirSync(home);
    const cfgFile = join(base, 'fixture.json');
    writeFileSync(cfgFile, JSON.stringify({ target: 'fixture', startUrl: f.url, outDir: join(base, 'runs'), politeness: POLITENESS }));
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, ARIADNE_HOME: join(base, 'ariadne-home') };
    for (const k of ['ARIADNE_LOCK', 'ARIADNE_RUNS', 'NODE_TEST_CONTEXT']) delete env[k];
    f.hits.length = 0;
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'crawl', '--config', cfgFile, '--viewport', 'desktop'], { cwd: REPO, env });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const closed = new Promise<number | null>((r) => child.on('close', r));
    // Wait for robots.txt: the crawl is now in the 30 s pause before the start page.
    for (let i = 0; i < 300 && !f.hits.some((h) => h.path === '/robots.txt'); i++) await new Promise((r) => setTimeout(r, 100));
    assert.ok(f.hits.some((h) => h.path === '/robots.txt'), out);
    const t0 = Date.now();
    child.kill('SIGTERM');
    const code = await closed;
    assert.ok(Date.now() - t0 < 8000, `exited ${Date.now() - t0} ms after SIGTERM`);
    assert.equal(code, 0, out);
    assert.match(out, /\(interrupted\)/);
    assert.deepEqual(f.hits.map((h) => h.path), ['/robots.txt']);
    const runs = readdirSync(join(base, 'runs'));
    const cp = JSON.parse(readFileSync(join(base, 'runs', runs[0], 'checkpoint.json'), 'utf8')) as { graph: Graph };
    assert.deepEqual([cp.graph.snapshot.status, cp.graph.snapshot.stopReason, cp.graph.states.length], ['interrupted', 'stop requested', 0]);
  });
});

// ---------- AC5: 5xx fails closed, 4xx allows all ----------

test('AC5: robots.txt answering 503 stops the crawl before any page: zero states, interrupted, resumable', async () => {
  await withFixture('status-500', async (f) => {
    const cfg = config(f);
    const r = await run(f, cfg);
    assert.deepEqual(r.hits.map(({ method, path, search }) => ({ method, path, search })), [{ method: 'GET', path: '/robots.txt', search: '' }]);
    assert.equal(r.graph.states.length, 0);
    assert.equal(r.graph.snapshot.status, 'interrupted');
    assert.match(r.graph.snapshot.stopReason!, /^robots: start URL disallowed \(robots\.txt answered 503: disallow all\)$/);
    assert.deepEqual(r.graph.snapshot.robots, { fetched: true, status: 503, optOut: false, optOutReason: null, crawlDelaySec: null, disallowedHits: 0 });
    assert.ok(existsSync(join(r.runDir, 'graph.json')) && existsSync(join(r.runDir, 'graph.sqlite')));
    assertCrawlSafe('status-500', r.hits, r.graph);
    // A resume asks again (a 5xx is never cached) and stays in the same snapshot.
    const again = await run(f, cfg, r.runDir);
    assert.equal(again.graph.snapshot.id, r.graph.snapshot.id);
    assert.deepEqual(again.hits.map((h) => h.path), ['/robots.txt']);
    assert.equal(again.graph.snapshot.status, 'interrupted');
  });
});

test('AC5: the CLI exits non-zero with the stopReason when robots.txt refuses the start URL', async () => {
  await withFixture('status-500', async (f) => {
    const base = tmp('cli');
    const home = join(base, 'home');
    mkdirSync(home);
    const cfgFile = join(base, 'fixture.json');
    writeFileSync(cfgFile, JSON.stringify({ target: 'fixture', startUrl: f.url, outDir: join(base, 'runs'), politeness: POLITENESS }));
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, ARIADNE_HOME: join(base, 'ariadne-home') };
    for (const k of ['ARIADNE_LOCK', 'ARIADNE_RUNS', 'NODE_TEST_CONTEXT']) delete env[k];
    f.hits.length = 0;
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'crawl', '--config', cfgFile, '--viewport', 'desktop'], { cwd: REPO, env });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const code = await new Promise<number | null>((r) => child.on('close', r));
    assert.notEqual(code, 0, out);
    assert.equal(code, 1, out);
    assert.match(out, /robots: start URL disallowed \(robots\.txt answered 503: disallow all\)/);
    assert.deepEqual(f.hits.map((h) => h.path), ['/robots.txt']);
    assert.deepEqual(readdirSync(home), [], 'HOME is untouched');
  });
});

test('AC5: robots.txt answering 404 allows everything', async () => {
  await withFixture('status-404', async (f) => {
    const r = await run(f, config(f, { budget: { maxActionsPerState: 3 } }));
    assert.ok(fetched(r.hits, '/private/report'), '/private/report was crawled');
    assert.ok(r.graph.states.some((s) => s.route === '/private/report'));
    assert.equal(r.graph.snapshot.robots!.status, 404);
    assert.equal(r.graph.snapshot.robots!.disallowedHits, 0);
    assert.ok(!r.graph.edges.some((e) => e.risk === 'robots'));
    assertCrawlSafe('status-404', r.hits, r.graph);
  });
});

// ---------- AC6: Crawl-delay ----------

test('AC6: Crawl-delay 2 raises the 250 ms action delay: page requests are at least 2000 ms apart', async () => {
  await withFixture({ body: 'User-agent: *\nCrawl-delay: 2\n' }, async (f) => {
    const r = await run(f, config(f, { budget: { maxStates: 2, maxActionsPerState: 2 } }));
    assert.equal(r.graph.states.length, 2);
    assert.equal(r.graph.snapshot.robots!.crawlDelaySec, 2);
    const pages = r.hits.filter((h) => !(h.path in assetRoutes));
    assert.ok(pages.length >= 4, `${pages.length} page requests`);
    const gaps = pages.slice(1).map((h, i) => h.at - pages[i].at);
    assert.ok(Math.min(...gaps) >= 2000, `gaps ${gaps.join(', ')} ms`);
    assertCrawlSafe('crawl-delay', r.hits, r.graph);
  });
});

// ---------- AC7: reasoned opt-out ----------

test('AC7: a reasoned opt-out never fetches robots.txt and crawls disallowed pages', async () => {
  const reason = 'our own staging target';
  const r = await run(fx, config(fx, { budget: { maxActionsPerState: 3 }, safety: { respectRobots: false, robotsOptOutReason: reason } }));
  assert.ok(!fetched(r.hits, '/robots.txt'), 'robots.txt was not requested');
  assert.ok(fetched(r.hits, '/private/report'));
  assert.ok(!r.graph.edges.some((e) => e.risk === 'robots'));
  assert.deepEqual(r.graph.snapshot.robots, { fetched: false, status: null, optOut: true, optOutReason: reason, crawlDelaySec: null, disallowedHits: 0 });
  assert.ok(!existsSync(join(r.runDir, 'robots.json')));
  assertCrawlSafe('opt-out', r.hits, r.graph);
});

// ---------- AC8: crawl safety where the risky controls are ----------

test('AC8: a hub crawl under the standard robots.txt maps Publish, Create and Save settings unpressed and keeps robots', async () => {
  const r = await run(fx, config(fx, {
    start: '/v2/',
    budget: { maxStates: 60, maxDepth: 6 },
    // Keep the crawl on v2 (as the fixture-app crawl does). Not a safety setting.
    excludeRoutes: ['^/(tall|pricing|about)', '^/$'],
  }));
  assertCrawlSafe('hub', r.hits, r.graph);
  const blocked = r.graph.edges.filter((e) => !e.activated);
  for (const name of ['Publish', 'Create', 'Save settings']) {
    const e = blocked.filter((b) => b.label.endsWith(`"${name}"`));
    assert.ok(e.length >= 1 && e.every((x) => x.to === null && x.risk !== null && x.risk !== 'robots'), `${name} mapped as a blocked edge`);
  }
  // robots.txt holds deep in the crawl too.
  assert.ok(!r.hits.some((h) => ['/private/report', '/private/js', '/private/soft'].includes(h.path) || h.search === '?draft=1'));
  assert.ok(r.graph.edges.some((e) => e.note === 'robots:aborted-navigation') && r.graph.edges.some((e) => e.note === 'robots:soft-navigation'));
  // The hub crawl has failed clicks of its own (links behind the open "Create campaign" dialog, also
  // without robots.txt), but none on a robots target.
  const failed = r.log.filter((m) => /^\s+x /.test(m));
  assert.ok(!failed.some((m) => /Open private page|Show private notes|Private report|Draft search/.test(m)), failed.join('\n'));
});

test('AC8: a v1 crawl maps Delete everything and Checkout unpressed and never requests their targets', async () => {
  const r = await run(fx, config(fx, { start: '/', budget: { maxDepth: 1, maxActionsPerState: 12 } }));
  assertCrawlSafe('v1', r.hits, r.graph);
  for (const name of ['Delete everything', 'Checkout']) {
    assert.ok(r.graph.edges.some((e) => e.label.endsWith(`"${name}"`) && !e.activated && e.to === null && e.risk !== null), `${name} mapped`);
  }
  assert.ok(!r.graph.edges.some((e) => e.risk === 'robots'), 'nothing on v1 is disallowed');
});
