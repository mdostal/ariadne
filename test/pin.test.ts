// Pinned previews (D17, docs/pinned-crawls.md): a pin record under ARIADNE_HOME/pins/, `ariadne pin
// record` (read-only `gh`, faked here), and a config that names the pin instead of a URL: the start URL,
// the sign-in's allowed origin and queue.appVersionChange "refuse" all come from the pin. The two pin
// configs in configs/ load with a record and with ARIADNE_PIN_URL, and never carry a URL literal.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configHash, ConfigError, loadConfig } from '../src/config.ts';
import { pinCitation, PinError, pinPath, readPinRecord, resolvePin, validatePinRecord, writePinRecord, type PinRecord } from '../src/pin.ts';
import { pinCommand, resolvePinRecord, type GhRunner } from '../src/cli/pin.ts';
import { makeSafety } from '../src/safety.ts';
import { rawControl } from './helpers.ts';

const made: string[] = [];
const saved = { ARIADNE_HOME: process.env.ARIADNE_HOME, ARIADNE_PIN: process.env.ARIADNE_PIN, ARIADNE_PIN_URL: process.env.ARIADNE_PIN_URL };
after(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function tempHome(): string {
  const h = mkdtempSync(join(tmpdir(), 'ariadne-pin-'));
  made.push(h);
  process.env.ARIADNE_HOME = h;
  delete process.env.ARIADNE_PIN;
  delete process.env.ARIADNE_PIN_URL;
  return h;
}

const COMMIT = 'a0bafa47a7be53fe48d91a16713fb830065b365d';
const URL1 = 'https://social-engine-k8a7s1j03-firefly-events.vercel.app';
const HOST_RE = '^social-engine-[a-z0-9-]+-firefly-events\\.vercel\\.app$';
const record = (over: Partial<PinRecord> = {}): PinRecord => ({
  pinVersion: 1, name: 'flayr', repo: 'firefly-events/flayr', pr: 4983, branch: 'release/ariadne-pin-20261203', commit: COMMIT,
  deploymentId: '8269934091', environment: 'Preview', url: URL1, branchUrl: 'https://social-engine-git-release-ariadne-pin-20261203-firefly-events.vercel.app',
  recordedAt: '2026-12-03T22:00:00.000Z', ...over,
});

/** A fake `gh`: the PR, its deployments and their statuses. */
function fakeGh(o: { state?: string; isDraft?: boolean; deployments?: { id: number; created_at: string; environment?: string }[]; ok?: Record<number, string | null> } = {}): GhRunner & { calls: string[][] } {
  const calls: string[][] = [];
  const gh = ((args: string[]) => {
    calls.push(args);
    if (args[0] === 'pr') return { headRefName: 'release/ariadne-pin-20261203', headRefOid: COMMIT, state: o.state ?? 'OPEN', isDraft: o.isDraft ?? true, title: 'do not merge' };
    const m = args[1].match(/deployments\/(\d+)\/statuses$/);
    if (m) {
      const url = (o.ok ?? { 8269934091: URL1 })[Number(m[1])];
      return url ? [{ state: 'in_progress', created_at: 't0' }, { state: 'success', environment_url: `${url}/`, created_at: 't1' }] : [{ state: 'pending', created_at: 't0' }];
    }
    assert.match(args[1], new RegExp(`deployments\\?sha=${COMMIT}`));
    return (o.deployments ?? [{ id: 8269934091, created_at: '2026-12-03T21:47:00Z' }]).map((d) => ({ sha: COMMIT, environment: 'Preview', ...d }));
  }) as GhRunner & { calls: string[][] };
  gh.calls = calls;
  return gh;
}

test('pin records: validated exactly, written 0600 under ARIADNE_HOME/pins (0700), read back', () => {
  const home = tempHome();
  assert.deepEqual(validatePinRecord(record()), record());
  assert.equal(validatePinRecord(record({ environment: 'Preview – social-engine' })).environment, 'Preview – social-engine');
  assert.throws(() => validatePinRecord(record({ environment: 'Production' })), /environment must be a Preview deployment's \(got "Production"\): a pin never names a production deployment/);
  assert.equal(validatePinRecord(record({ url: `${URL1}/` })).url, URL1, 'a trailing slash is dropped');
  for (const bad of [{ url: 'http://x.test' }, { url: `${URL1}/path` }, { commit: 'abc' }, { pr: 0 }, { name: 'Not a slug!' }, { repo: 'flayr' }, { extra: 1 },
    // Review finding 9: a pin is a Preview deployment, never Production (nor an unknown environment).
    { environment: 'Production' }, { environment: null }, { environment: 'Preview – x/../y' }, { environment: 'preview' }] as Partial<PinRecord>[]) {
    assert.throws(() => validatePinRecord({ ...record(), ...bad }), PinError, JSON.stringify(bad));
  }
  assert.equal(readPinRecord('flayr'), null);
  const p = writePinRecord(record());
  assert.equal(p, join(home, 'pins', 'flayr.json'));
  assert.equal(statSync(p).mode & 0o777, 0o600);
  assert.equal(statSync(join(home, 'pins')).mode & 0o777, 0o700);
  assert.deepEqual(readPinRecord('flayr'), record());
  assert.throws(() => pinPath('../x'), PinError);
});

test('resolvePin: the record, or ARIADNE_PIN / ARIADNE_PIN_URL; the host must match hostPattern', () => {
  tempHome();
  const input = { name: 'flayr', hostPattern: HOST_RE };
  assert.throws(() => resolvePin(input), /no pin record .* and no ARIADNE_PIN_URL/);
  writePinRecord(record());
  const r = resolvePin(input);
  assert.deepEqual({ url: r.url, source: r.source, path: r.path, commit: r.record?.commit }, { url: URL1, source: 'record', path: '/', commit: COMMIT });
  // Review finding 9: ARIADNE_PIN_URL names only the URL a (Preview) record holds; an unrecorded
  // deployment of the same project could be a production one, which the host pattern cannot tell.
  const other = 'https://social-engine-zzz999-firefly-events.vercel.app';
  assert.throws(() => resolvePin(input, { ARIADNE_PIN_URL: `${other}/` }), /ARIADNE_PIN_URL https:\/\/social-engine-zzz999-firefly-events\.vercel\.app is not the URL of pin record .*record that deployment first/);
  const e = resolvePin(input, { ARIADNE_PIN_URL: `${URL1}/` });
  assert.deepEqual({ url: e.url, source: e.source, id: e.record?.deploymentId }, { url: URL1, source: 'env', id: '8269934091' });
  assert.throws(() => resolvePin(input, { ARIADNE_PIN_URL: 'https://flayr.social' }), /is not the URL of pin record/);
  assert.throws(() => resolvePin(input, { ARIADNE_PIN_URL: 'http://social-engine-a-firefly-events.vercel.app' }), /https origin/);
  assert.throws(() => resolvePin(input, { ARIADNE_PIN: 'other' }), /no pin record/);
  writePinRecord(record({ name: 'other', url: 'https://evil.test' }));
  assert.throws(() => resolvePin(input, { ARIADNE_PIN: 'other' }), /evil\.test does not match/);
  assert.deepEqual(pinCitation(r), {
    name: 'flayr', url: URL1, source: 'record', repo: 'firefly-events/flayr', pr: 4983, branch: 'release/ariadne-pin-20261203', commit: COMMIT, deploymentId: '8269934091', recordedAt: '2026-12-03T22:00:00.000Z',
  });
});

test('resolvePinRecord: the open PR\'s head commit, its newest successful deployment and that deployment\'s URL; read-only gh calls', () => {
  const now = new Date('2026-12-03T22:00:00Z');
  const gh = fakeGh();
  const { record: r, notes } = resolvePinRecord({ name: 'flayr', repo: 'firefly-events/flayr', pr: 4983, branchUrl: record().branchUrl }, gh, now);
  assert.deepEqual(r, record());
  assert.deepEqual(notes, []);
  assert.ok(gh.calls.every((a) => (a[0] === 'pr' && a[1] === 'view') || (a[0] === 'api' && !a.includes('-X') && !a.includes('--method'))), 'GETs and pr view only');
  // Newest first; one without a successful status is skipped.
  const two = fakeGh({ deployments: [{ id: 1, created_at: '2026-12-03T21:00:00Z' }, { id: 2, created_at: '2026-12-03T22:00:00Z' }], ok: { 1: URL1, 2: null } });
  const t = resolvePinRecord({ name: 'flayr', repo: 'firefly-events/flayr', pr: 4983 }, two, now);
  assert.equal(t.record.deploymentId, '1');
  assert.deepEqual(t.notes, ['deployment 2: no successful status yet']);
  assert.match(resolvePinRecord({ name: 'flayr', repo: 'firefly-events/flayr', pr: 4983 }, fakeGh({ isDraft: false }), now).notes[0], /not a draft/);
  assert.throws(() => resolvePinRecord({ name: 'flayr', repo: 'firefly-events/flayr', pr: 4983 }, fakeGh({ state: 'CLOSED' }), now), /is CLOSED/);
  assert.throws(() => resolvePinRecord({ name: 'flayr', repo: 'firefly-events/flayr', pr: 4983 }, fakeGh({ deployments: [] }), now), /no deployment of a0bafa47a7be yet/);
  assert.throws(() => resolvePinRecord({ name: 'flayr', repo: 'firefly-events/flayr', pr: 4983, deployment: '7' }, fakeGh(), now), /not a deployment of/);
  // Review finding 9: a Production deployment of the commit is skipped, and refused when named.
  const prod = fakeGh({ deployments: [{ id: 1, created_at: '2026-12-03T21:00:00Z' }, { id: 2, created_at: '2026-12-03T22:00:00Z', environment: 'Production' }], ok: { 1: URL1, 2: URL1 } });
  const p = resolvePinRecord({ name: 'flayr', repo: 'firefly-events/flayr', pr: 4983 }, prod, now);
  assert.equal(p.record.deploymentId, '1');
  assert.deepEqual(p.notes, ['deployment 2: environment "Production" is not Preview; skipped']);
  assert.ok(!prod.calls.some((a) => a[1]?.includes('deployments/2/statuses')), 'its statuses were never read');
  assert.throws(() => resolvePinRecord({ name: 'flayr', repo: 'firefly-events/flayr', pr: 4983, deployment: '2' }, prod, now), /deployment 2 is a "Production" deployment, not a Preview one/);
  assert.throws(() => resolvePinRecord({ name: 'flayr', repo: 'firefly-events/flayr', pr: 4983 }, fakeGh({ deployments: [{ id: 3, created_at: 't', environment: 'Production' }] }), now), PinError);
  // Review finding 9 (nit): arguments are checked before any gh call.
  for (const bad of [{ repo: 'firefly-events/flayr --jq .' }, { repo: '../x' }, { pr: -1 }, { pr: 1.5 }, { deployment: '1;x' }]) {
    const g = fakeGh();
    assert.throws(() => resolvePinRecord({ name: 'flayr', repo: 'firefly-events/flayr', pr: 4983, ...bad }, g, now), PinError, JSON.stringify(bad));
    assert.deepEqual(g.calls, [], JSON.stringify(bad));
  }
});

test('ariadne pin record / show', () => {
  const home = tempHome();
  const out: string[] = [];
  const log = console.log;
  const err = console.error;
  console.log = (m: string) => out.push(m);
  console.error = (m: string) => out.push(m);
  try {
    assert.equal(pinCommand(['record', '--name', 'flayr', '--repo', 'firefly-events/flayr', '--pr', '4983'], fakeGh()), 0);
    assert.equal(pinCommand(['show', '--name', 'flayr']), 0);
    assert.equal(pinCommand(['show', '--name', 'nope']), 1);
    assert.equal(pinCommand(['record', '--name', 'flayr', '--repo', 'firefly-events/flayr', '--pr', 'x'], fakeGh()), 2);
    assert.equal(pinCommand(['record', '--name', 'flayr', '--repo', 'firefly-events/flayr', '--pr', '4983'], fakeGh({ state: 'MERGED' })), 1);
  } finally {
    console.log = log;
    console.error = err;
  }
  assert.match(out[0], /^pin flayr: firefly-events\/flayr#4983 release\/ariadne-pin-20261203 @ a0bafa47a7be, deployment 8269934091, https:\/\/social-engine-k8a7s1j03-firefly-events\.vercel\.app -> /);
  assert.equal(JSON.parse(readFileSync(join(home, 'pins', 'flayr.json'), 'utf8')).commit, COMMIT);
});

test('configs/flayr-pin-*.json: start URL, sign-in origin and "refuse" come from the pin; no URL literal in either file', () => {
  const home = tempHome();
  for (const f of ['configs/flayr-pin-signed-out.json', 'configs/flayr-pin-trial.json']) {
    const text = readFileSync(f, 'utf8');
    assert.ok(!/vercel\.app"|https:\/\/social-engine/.test(text), `${f} names no deployment`);
    assert.throws(() => loadConfig(f), (e) => e instanceof ConfigError && /no pin record/.test(e.message));
  }
  writePinRecord(record());
  const out = loadConfig('configs/flayr-pin-signed-out.json');
  assert.equal(out.startUrl, `${URL1}/`);
  assert.equal(out.queue.appVersionChange, 'refuse');
  assert.equal(out.pin?.record?.deploymentId, '8269934091');
  assert.deepEqual(out.safety.clerkDevHandshake, { keyPaths: ['/sign-in'] });
  assert.equal(out.safety.blockMutatingRequests, true);

  const trial = loadConfig('configs/flayr-pin-trial.json');
  // Live finding B: the signed-in config starts at the signed-in home; the signed-out one covers the marketing site.
  assert.equal(trial.startUrl, `${URL1}/home`);
  assert.equal(trial.role.storageState, join(home, 'auth', 'flayr-pin-trial.json'));
  assert.deepEqual(trial.role.signIn?.allowedOrigins, [URL1]);
  assert.equal(trial.role.signIn?.email, 'ariadne-trial+clerk_test@flayr.social');
  assert.equal(trial.safety.blockMutatingRequests, true);
  // Review finding 12: the token refresh only (no method override); relayed Convex frames by type.
  assert.deepEqual(trial.safety.mutatingAllowPatterns, ['^https://regular-ant-26\\.clerk\\.accounts\\.dev/v1/client/sessions/sess_[A-Za-z0-9]+/tokens(/[A-Za-z0-9_-]+)?(\\?(?![^#]*(_method|%))[^#]*)?$']);
  const tokenRe = new RegExp(trial.safety.mutatingAllowPatterns[0], 'i'); // as the crawler compiles it
  assert.ok(tokenRe.test('https://regular-ant-26.clerk.accounts.dev/v1/client/sessions/sess_2abc/tokens?__clerk_api_version=2025-11-10'));
  assert.ok(tokenRe.test('https://regular-ant-26.clerk.accounts.dev/v1/client/sessions/sess_2abc/tokens/convex'));
  for (const bad of ['https://regular-ant-26.clerk.accounts.dev/v1/client/sessions/sess_2abc/tokens?_method=DELETE', 'https://regular-ant-26.clerk.accounts.dev/v1/client/sessions/sess_2abc/tokens?a=1&_method=PATCH',
    // Round-2 review N11: the method override, escaped.
    'https://regular-ant-26.clerk.accounts.dev/v1/client/sessions/sess_2abc/tokens?%5Fmethod=DELETE', 'https://regular-ant-26.clerk.accounts.dev/v1/client/sessions/sess_2abc/tokens?%5fmethod=DELETE',
    'https://regular-ant-26.clerk.accounts.dev/v1/client/sessions/sess_2abc/tokens?_%6Dethod=DELETE', 'https://regular-ant-26.clerk.accounts.dev/v1/client/sessions/sess_2abc/tokens?_METHOD=DELETE',
    'https://regular-ant-26.clerk.accounts.dev/v1/client/sessions/../tokens', 'https://regular-ant-26.clerk.accounts.dev/v1/client/sessions/sess_2abc/touch', 'https://regular-ant-26.clerk.accounts.dev/v1/client/sessions/sess_2abc/tokens/a/b']) {
    assert.ok(!tokenRe.test(bad), bad);
  }
  assert.deepEqual(trial.safety.webSocketBlock.map((r) => r.allowTypes), [['Connect', 'ModifyQuerySet', 'Authenticate', 'Event']]);
  // Two named read-only backend actions (checked in the app's source; docs/pinned-crawls.md), never a mutation.
  assert.deepEqual(trial.safety.webSocketAllowActions.map((a) => a.name), ['autumn:listProducts', 'autumn:createCustomer']);
  assert.match(trial.safety.webSocketAllowActions[1].reason, /must be created when the pin's backend is prepared/);
  // Live finding A: clerk-js's environment touch, in the signed-in config only.
  assert.deepEqual(trial.safety.clerkDevHandshake, { keyPaths: ['/sign-in'], allowEnvironmentTouch: true });
  assert.ok(trial.role.orgGuard?.forbiddenOrgIds.length === 1);

  // Clerk's development overlay ("Organizations feature required") offers "Enable Organizations",
  // which would change the shared dev instance: risky (mapped, never pressed) in both configs.
  for (const c of [out, trial]) {
    const safety = makeSafety(c.safety, c.startUrl);
    assert.match(safety.classify(rawControl({ role: 'button', name: 'Enable Organizations' }))?.reason ?? '', /action pattern \/enable organi\[sz\]ations\?\//);
    assert.equal(safety.classify(rawControl({ role: 'button', name: "I'll remove it myself" }))?.kind, 'destructive', 'the default /remove/ already keeps the dismiss button unpressed');
  }

  // Review finding 9: ARIADNE_PIN_URL cannot point either config at a deployment no Preview record holds.
  for (const f of ['configs/flayr-pin-signed-out.json', 'configs/flayr-pin-trial.json']) {
    for (const u of ['https://social-engine-zzz999-firefly-events.vercel.app', 'https://flayr.social']) {
      process.env.ARIADNE_PIN_URL = u;
      assert.throws(() => loadConfig(f), (e) => e instanceof ConfigError && /is not the URL of pin record/.test(e.message), `${f} ${u}`);
    }
    // A record of a production deployment is refused when read, for either config.
    delete process.env.ARIADNE_PIN_URL;
    writeFileSync(join(home, 'pins', 'flayr.json'), JSON.stringify({ ...record(), environment: 'Production' }), { mode: 0o600 });
    assert.throws(() => loadConfig(f), (e) => e instanceof ConfigError && /environment must be a Preview deployment's/.test(e.message), f);
    writePinRecord(record());
  }
  process.env.ARIADNE_PIN_URL = URL1;
  assert.equal(configHash(loadConfig('configs/flayr-pin-trial.json')), configHash(trial), 'the record\'s own URL, named again: the same crawl');
  delete process.env.ARIADNE_PIN_URL;
  // The record's provenance (recordedAt) is not part of what is crawled: the hash ignores the pin block.
  writePinRecord(record({ recordedAt: '2026-12-04T00:00:00.000Z' }));
  assert.equal(configHash(loadConfig('configs/flayr-pin-trial.json')), configHash(trial));
});

test('a pinned config refuses a literal start URL or appVersionChange "warn"; a signed-in role keeps its session under ARIADNE_HOME/auth', () => {
  const home = tempHome();
  writePinRecord(record());
  const dir = mkdtempSync(join(tmpdir(), 'ariadne-pin-cfg-'));
  made.push(dir);
  const write = (name: string, v: unknown): string => {
    const p = join(dir, name);
    writeFileSync(p, JSON.stringify(v));
    return p;
  };
  const pin = { name: 'flayr', hostPattern: HOST_RE };
  assert.throws(() => loadConfig(write('a.json', { target: 't', pin, startUrl: URL1 })), /startUrl must not be set next to pin/);
  assert.throws(() => loadConfig(write('b.json', { target: 't', pin, queue: { appVersionChange: 'warn' } })), /appVersionChange must be "refuse"/);
  assert.equal(loadConfig(write('c.json', { target: 't', pin: { ...pin, path: '/sign-in' } })).startUrl, `${URL1}/sign-in`);
  const role = { name: 'trial', signIn: { email: 'a+clerk_test@x.test' } };
  assert.throws(() => loadConfig(write('d.json', { target: 't', pin, role: { ...role, storageState: join(dir, 'state.json') } })), /must be under \$ARIADNE_HOME\/auth\//);
  assert.equal(loadConfig(write('e.json', { target: 't', pin, role: { ...role, storageState: '$ARIADNE_HOME/auth/t.json' } })).role.storageState, join(home, 'auth', 't.json'));
});
