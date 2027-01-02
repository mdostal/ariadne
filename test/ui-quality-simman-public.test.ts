// SimMan is public and publishes to npm on a pushed `v*` tag. Two guards stand before every push:
// the public-content check (scripts/ui-quality/simman-public-check.ts, plan audit MOD-8) and the
// pre-push hook (scripts/ui-quality/simman-pre-push.sh, MOD-7). Each forbidden string is planted
// here, and a tag and a commit for `main` are pushed through the hook to a local bare repository.
// The review fixes are covered too: a force-push, a lease push, a +refspec and a deletion of an
// integration branch are refused; the hook runs the public check itself; every binary, image or
// compressed file is refused; vault entry names and the extra string rules are found.
// Specs: .pHive/epics/ui-quality-passes/specs/simman-branch-proto-judge.feature (AC11, AC13, review fixes).
//
// Key-shaped strings are put together at run time, so this file holds none.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import {
  BINARY_RULE, buildRules, CheckError, checkRange, entryNamesOf, main, matchRules, PLAN_VAULT_NAMES, pngTextChunks,
  PUBLIC_VAULT_NAMES, readStoryIds, readVaultNames, resolveRange, scanBinary, type RuleInputs,
} from '../scripts/ui-quality/simman-public-check.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HOOK = join(REPO, 'scripts', 'ui-quality', 'simman-pre-push.sh');
const HOST = hostname();
const USER = userInfo().username;
const STORY_ID = 'simman-branch-proto-judge';
const VAULT_NAME = PLAN_VAULT_NAMES[1] ?? '';
const inputs = (over: Partial<RuleInputs> = {}): RuleInputs =>
  ({ hostName: HOST, userName: USER, storyIds: [STORY_ID], vaultNames: [...PLAN_VAULT_NAMES], ...over });

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `uiq-${prefix}-`));
  made.push(d);
  return d;
}
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

// ---------- git helpers: no global or system config, a fixed identity, no prompt ----------

const GIT_HOME = tmp('git-home');
const LANE_ENV = Object.fromEntries(
  ['ARIADNE_HOST_ROOT', 'TMPDIR', 'ARIADNE_HOME', 'ARIADNE_SANDBOX_HOME', 'ARIADNE_REAL_HOME', 'npm_config_cache', 'PLAYWRIGHT_BROWSERS_PATH', 'UV_CACHE_DIR']
    .flatMap((k) => (process.env[k] ? [[k, process.env[k] as string]] : [])),
);
function gitEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH ?? '',
    // The hook runs the public check through scripts/env.sh: these keep it on this lane's paths.
    ...LANE_ENV,
    HOME: GIT_HOME,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'Test Author',
    GIT_AUTHOR_EMAIL: 'author@example.test',
    GIT_COMMITTER_NAME: 'Test Committer',
    GIT_COMMITTER_EMAIL: 'committer@example.test',
    ...extra,
  };
}

function git(cwd: string, args: string[], env: Record<string, string> = {}): SpawnSyncReturns<string> {
  return spawnSync('git', args, { cwd, env: gitEnv(env), encoding: 'utf8' });
}

function gitOk(cwd: string, args: string[], env: Record<string, string> = {}): string {
  const r = git(cwd, args, env);
  assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout.trim();
}

interface Seed {
  dir: string;
  base: string;
}

/** A repository whose first commit already holds a forbidden word, as the public SimMan does. */
function seedRepo(): Seed {
  const dir = tmp('repo');
  gitOk(dir, ['init', '-q', '-b', 'main']);
  writeFileSync(join(dir, 'README.md'), 'line one\nexample target: flayr-campaign\nline three\n');
  gitOk(dir, ['add', '-A']);
  gitOk(dir, ['commit', '-q', '-m', 'Base']);
  return { dir, base: gitOk(dir, ['rev-parse', 'HEAD']) };
}

interface Change {
  files: Record<string, string | Buffer>;
  message?: string;
  env?: Record<string, string>;
}

/** Commits `change` on top of `parent` (detached) and returns the new commit. */
function commitOn(seed: Seed, parent: string, change: Change): string {
  gitOk(seed.dir, ['checkout', '-q', '--detach', parent]);
  gitOk(seed.dir, ['clean', '-qfd']);
  for (const [path, content] of Object.entries(change.files)) {
    const full = join(seed.dir, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  gitOk(seed.dir, ['add', '-A']);
  gitOk(seed.dir, ['commit', '-q', '-m', change.message ?? 'Add a note'], change.env ?? {});
  return gitOk(seed.dir, ['rev-parse', 'HEAD']);
}

interface Run {
  code: number;
  out: string;
}

function check(args: string[]): Run {
  const lines: string[] = [];
  const code = main(args, (l) => lines.push(l));
  return { code, out: lines.join('\n') };
}

function checkRangeOf(seed: Seed, head: string, base: string = seed.base): Run {
  return check(['--repo', seed.dir, '--range', `${base}..${head}`]);
}

// ---------- PNG helpers ----------

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}

/** A 1x1 PNG with the given extra chunks between IHDR and IDAT. */
function png(...extra: Buffer[]): Buffer {
  const ihdr = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0]);
  const idat = deflateSync(Buffer.from([0, 0]));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), ...extra, chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0)),
  ]);
}

const tEXt = (keyword: string, text: string): Buffer => chunk('tEXt', Buffer.from(`${keyword}\0${text}`, 'latin1'));
const zTXt = (keyword: string, text: string): Buffer =>
  chunk('zTXt', Buffer.concat([Buffer.from(`${keyword}\0\0`, 'latin1'), deflateSync(Buffer.from(text, 'latin1'))]));
const iTXt = (keyword: string, text: string, compressed: boolean): Buffer =>
  chunk('iTXt', Buffer.concat([
    Buffer.from(`${keyword}\0`, 'latin1'), Buffer.from([compressed ? 1 : 0, 0]), Buffer.from('en\0\0', 'latin1'),
    compressed ? deflateSync(Buffer.from(text, 'utf8')) : Buffer.from(text, 'utf8'),
  ]));

// ---------- planted strings ----------

const keyChars = (n: number): string => 'A1b2C3d4E5f6G7h8I9j0'.repeat(4).slice(0, n);
const GOOGLE_SHAPED = `${'AI'}${'za'}${keyChars(35)}`;
const SK_SHAPED = `${'s'}${'k-'}${keyChars(24)}`;
const SK_ANT_SHAPED = `${'s'}${'k-'}${'ant-'}${keyChars(24)}`;
const GHP_SHAPED = `${'gh'}${'p_'}${keyChars(36).replaceAll('-', 'x')}`;
const GITHUB_PAT_SHAPED = `${'github'}${'_pat_'}${keyChars(22)}_${keyChars(59)}`;
const NPM_SHAPED = `${'np'}${'m_'}${keyChars(36)}`;

/** [the rule a hit must name, the text planted]. One entry for each string the criterion lists. */
const PLANTED: ReadonlyArray<readonly [rule: string, text: string]> = [
  ['host path /pantheon', 'output goes to /pantheon/scratch/run-1'],
  ['home path /home/', 'the cache is at /home/someone/.cache'],
  ['host name', `built on ${HOST}`],
  ['host name', `built on ${HOST.toUpperCase()}`],
  ['OS user name', `owner: ${USER}`],
  ['vault name', 'resolved through portunus'],
  ['vault name', 'resolved through Portunus'],
  ['vault reference {{secret:', 'key: "{{secret:vision/key}}"'],
  ['.pHive path', 'see .pHive/epics for the story'],
  ['private repository name', 'smoke run against ariadne'],
  ['private repository name', 'smoke run against Ariadne'],
  ['private repository name', 'ARIADNE_HOME is set'],
  ['real target name', 'https://app.flayr.example/login'],
  [`story id of this epic (${STORY_ID})`, `done in ${STORY_ID}`],
  ['sandbox port 127.0.0.1:33', 'open http://127.0.0.1:3310/ first'],
  ['key-shaped string (AIza + 35)', `x-goog-api-key: ${GOOGLE_SHAPED}`],
  ['key-shaped string (sk- prefix)', `Authorization: Bearer ${SK_SHAPED}`],
  ['key-shaped string (sk-ant- prefix)', `x-api-key: ${SK_ANT_SHAPED}`],
  // Review fixes: the bare word, escaped slashes, backslash paths, localhost ports, token prefixes, vault names.
  ['Pantheon (bare word)', 'the Pantheon gods run this'],
  ['Pantheon (bare word)', 'const root = ["", "PANTHEON", "code"].join(sep);'],
  ['escaped host path (pantheon)', 'fetch("/files?dir=%2Fpantheon%2Fscratch")'],
  ['escaped host path (pantheon)', 'const p = "\\x2Fpantheon\\x2Fcode";'],
  ['escaped host path (pantheon)', 'const p = "\\u002Fpantheon";'],
  ['escaped host path (pantheon)', '{"dir":"\\/pantheon\\/scratch"}'],
  ['escaped host path (pantheon)', 'D:\\pantheon\\scratch'],
  ['backslash path', 'saved to C:\\Users\\someone\\shots'],
  ['backslash path', '"C:\\\\Users\\\\someone"'],
  ['backslash path', 'copied from \\\\fileserver\\share'],
  ['backslash path', 'under \\home\\someone'],
  ['localhost with a port', 'open http://localhost:3000/ first'],
  ['localhost with a port', 'url=http%3A%2F%2Flocalhost%3A5173'],
  ['key-shaped string (ghp_ prefix)', `token: ${GHP_SHAPED}`],
  ['key-shaped string (github_pat_ prefix)', `token: ${GITHUB_PAT_SHAPED}`],
  ['key-shaped string (npm_ prefix)', `//registry.npmjs.org/:_authToken=${NPM_SHAPED}`],
  ['vault entry name', `resolve ${VAULT_NAME} at run time`],
  ['vault entry name', `resolve ${VAULT_NAME.toUpperCase()} at run time`],
];

/** Text that looks close to a forbidden string and is not one. */
const HARMLESS = [
  'a task-list, a risk-free change and ask-5',
  'the homepage and /homework',
  `AIza${keyChars(10)} is too short to be a key`,
  'the local model listens on 127.0.0.1:8089',
  'npm_config_cache and npm_package_name are set by npm; so is npm_lifecycle_event',
  'a data:\\w regex, a "\\n" escape, "\\d+\\.\\d+" and "\\\\n\\\\t" are not paths',
  'the localhost name on its own, and a/b/c paths',
  'GOOGLE_GENERATIVE_AI_API_KEY is the SDK\'s own variable',
].join('\n');

// ---------- the check: every forbidden string, in every place ----------

test('public check: a clean range passes and names the range it read', () => {
  const seed = seedRepo();
  const head = commitOn(seed, seed.base, { files: { 'notes.txt': `${HARMLESS}\n` } });
  const r = checkRangeOf(seed, head);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /clean: 1 commit\(s\)/);
  assert.ok(r.out.includes(`${seed.base}..${head}`), 'the full SHAs of the range are printed');
});

test('public check: each forbidden string planted in diff content is found', () => {
  const seed = seedRepo();
  for (const [rule, text] of PLANTED) {
    const head = commitOn(seed, seed.base, { files: { 'notes.txt': `first line\n${text}\n` } });
    const r = checkRangeOf(seed, head);
    assert.equal(r.code, 1, `"${rule}" was not found: ${r.out}`);
    assert.ok(r.out.includes(`notes.txt:2: ${rule}`), `expected "${rule}" at notes.txt:2 in: ${r.out}`);
  }
});

test('public check: every story id of the epic is a rule, read from the stories folder', () => {
  const ids = readStoryIds();
  assert.ok(ids.includes(STORY_ID) && ids.includes('proof-grade-home') && ids.length > 50, `${ids.length} ids`);
  const rules = buildRules({ hostName: 'host-x', userName: 'user-x', storyIds: ids, vaultNames: ['vault-x-name'] });
  // Each id is caught by its own story-id rule; an id that also names the real target (flayr-judge-once) is
  // caught by that rule too, and both refusals are right.
  for (const id of ids) {
    const hits = matchRules(`see ${id.toUpperCase()}`, rules);
    const expected = [`story id of this epic (${id})`, ...(/flayr/.test(id) ? ['real target name'] : [])];
    assert.deepEqual([...hits].sort(), expected.sort(), id);
  }
  assert.throws(() => readStoryIds(tmp('no-stories')), CheckError);
  assert.throws(() => buildRules({ hostName: '', userName: 'u', storyIds: ids, vaultNames: ['v-1'] }), CheckError);
  assert.throws(() => buildRules({ hostName: 'h', userName: 'u', storyIds: [], vaultNames: ['v-1'] }), CheckError);
  assert.throws(() => buildRules({ hostName: 'h', userName: 'u', storyIds: ids, vaultNames: [] }), CheckError);
});

test('public check: the new string rules leave look-alikes alone', () => {
  const rules = buildRules(inputs());
  for (const line of HARMLESS.split('\n')) assert.deepEqual(matchRules(line, rules), [], line);
  // Each planted string is found by its own rule (other rules may match too).
  for (const [rule, text] of PLANTED) assert.ok(matchRules(text, rules).includes(rule), `${rule}: ${text}`);
});

test('public check: a forbidden string in an added file name is found', () => {
  const seed = seedRepo();
  const head = commitOn(seed, seed.base, { files: { 'docs/ariadne-notes.md': 'nothing wrong in here\n' } });
  const r = checkRangeOf(seed, head);
  assert.equal(r.code, 1, r.out);
  assert.ok(r.out.includes('file name docs/ariadne-notes.md: private repository name'), r.out);
});

test('public check: a forbidden string in a commit message is found', () => {
  const seed = seedRepo();
  const head = commitOn(seed, seed.base, {
    files: { 'notes.txt': 'clean\n' },
    message: `Add a note\n\nSmoke output is kept under /pantheon/scratch.\nRefs ${STORY_ID}.`,
  });
  const r = checkRangeOf(seed, head);
  assert.equal(r.code, 1, r.out);
  assert.ok(r.out.includes('message line 3: host path /pantheon'), r.out);
  assert.ok(r.out.includes(`message line 4: story id of this epic (${STORY_ID})`), r.out);
});

test('public check: the host and user names in the author and committer fields are found', () => {
  const seed = seedRepo();
  const cases: ReadonlyArray<readonly [Record<string, string>, string]> = [
    [{ GIT_AUTHOR_NAME: USER }, 'author: OS user name'],
    [{ GIT_AUTHOR_EMAIL: `dev@${HOST}.example.test` }, 'author: host name'],
    [{ GIT_COMMITTER_NAME: `agent on ${HOST}` }, 'committer: host name'],
    [{ GIT_COMMITTER_EMAIL: `${USER}@example.test` }, 'committer: OS user name'],
  ];
  for (const [env, expected] of cases) {
    const head = commitOn(seed, seed.base, { files: { 'notes.txt': 'clean\n' }, env });
    const r = checkRangeOf(seed, head);
    assert.equal(r.code, 1, `${expected}: ${r.out}`);
    assert.ok(r.out.includes(expected), `expected "${expected}" in: ${r.out}`);
  }
});

test('public check: a forbidden string in a text chunk of an added image is found, plain or compressed', () => {
  const seed = seedRepo();
  const cases: ReadonlyArray<readonly [Buffer, string]> = [
    [png(tEXt('Comment', 'captured from /pantheon/scratch/shots')), 'tEXt chunk: host path /pantheon'],
    [png(zTXt('Comment', `captured on ${HOST}`)), 'zTXt chunk: host name'],
    [png(iTXt('Description', 'a screen of Ariadne', false)), 'iTXt chunk: private repository name'],
    [png(iTXt('Description', 'http://127.0.0.1:3312/jobs', true)), 'iTXt chunk: sandbox port 127.0.0.1:33'],
    [png(tEXt('Software', `tool ${SK_SHAPED}`)), 'tEXt chunk: key-shaped string (sk- prefix)'],
  ];
  for (const [image, expected] of cases) {
    const head = commitOn(seed, seed.base, { files: { 'assets/shot.png': image } });
    const r = checkRangeOf(seed, head);
    assert.equal(r.code, 1, `${expected}: ${r.out}`);
    assert.ok(r.out.includes(`assets/shot.png, ${expected}`), `expected "${expected}" in: ${r.out}`);
  }
  // The compressed chunks are found by inflating them: the raw bytes do not hold the string.
  const rules = buildRules(inputs());
  const compressed = png(zTXt('Comment', 'kept in /pantheon/x'));
  assert.equal(compressed.toString('latin1').includes('/pantheon'), false);
  assert.deepEqual(scanBinary(compressed, rules, 'x').map((h) => `${h.where}: ${h.rule}`), ['x, zTXt chunk: host path /pantheon', 'x, zTXt chunk: Pantheon (bare word)']);
  assert.deepEqual(pngTextChunks(png(tEXt('A', 'b'), zTXt('C', 'd'))).map((c) => c.text), ['A\nb', 'C\nd']);

  // A clean image is still refused (every image is), and passes only on the allowlist, by path and blob.
  const clean = commitOn(seed, seed.base, { files: { 'assets/shot.png': png(tEXt('Comment', 'a generic fixture page')) } });
  const rc = checkRangeOf(seed, clean);
  assert.equal(rc.code, 1, rc.out);
  assert.ok(rc.out.includes(`assets/shot.png: ${BINARY_RULE}`), rc.out);
  const blob = gitOk(seed.dir, ['rev-parse', `${clean}:assets/shot.png`]);
  const range = resolveRange(seed.dir, `${seed.base}..${clean}`);
  assert.deepEqual(checkRange(seed.dir, range, rules, { binaryAllowlist: [{ path: 'assets/shot.png', blob }] }), []);
  // A text chunk that cannot be read is a hit of its own.
  const broken = chunk('zTXt', Buffer.concat([Buffer.from('Comment\0\0', 'latin1'), Buffer.from('not deflate data')]));
  const unreadable = commitOn(seed, seed.base, { files: { 'assets/shot.png': png(broken) } });
  const r = checkRangeOf(seed, unreadable);
  assert.equal(r.code, 1, r.out);
  assert.ok(r.out.includes('zTXt chunk: unreadable text chunk'), r.out);

  // Another binary format: the comment bytes are read as they are.
  const jpegLike = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xfe, 0x00, 0x20]), Buffer.from('made on /home/someone/shots\0\0'), Buffer.from([0xff, 0xd9])]);
  const other = commitOn(seed, seed.base, { files: { 'assets/shot.jpg': jpegLike } });
  const rj = checkRangeOf(seed, other);
  assert.equal(rj.code, 1, rj.out);
  assert.ok(rj.out.includes('assets/shot.jpg, bytes: home path /home/'), rj.out);
});

test('public check: a PR text file is read the same way', () => {
  const dir = tmp('pr-text');
  const bad = join(dir, 'body-bad.md');
  const good = join(dir, 'body-good.md');
  writeFileSync(bad, `## Summary\n\nAdds the judge.\n\nSmoke: scored the home view of Ariadne at 127.0.0.1:3310.\n`);
  writeFileSync(good, `## Summary\n\nAdds the judge.\n\n${HARMLESS}\n`);
  const r = check(['--text', bad]);
  assert.equal(r.code, 1, r.out);
  assert.ok(r.out.includes(`${bad}:5: private repository name`), r.out);
  assert.ok(r.out.includes(`${bad}:5: sandbox port 127.0.0.1:33`), r.out);
  assert.equal(check(['--text', good]).code, 0);
  assert.equal(check(['--text', good, '--text', bad]).code, 1);

  // A range and a text file together: both are read, and one hit fails the run.
  const seed = seedRepo();
  const head = commitOn(seed, seed.base, { files: { 'notes.txt': 'clean\n' } });
  assert.equal(check(['--repo', seed.dir, '--range', `${seed.base}..${head}`, '--text', good]).code, 0);
  assert.equal(check(['--repo', seed.dir, '--range', `${seed.base}..${head}`, '--text', bad]).code, 1);
});

test('public check: only what a commit adds is searched, and each commit is read on its own', () => {
  const seed = seedRepo();
  // The first commit already holds a forbidden word. Changing a line beside it, removing it, and
  // renaming the file all pass: that text is already public.
  const beside = commitOn(seed, seed.base, { files: { 'README.md': 'line one\nexample target: flayr-campaign\nline three, changed\n' } });
  assert.equal(checkRangeOf(seed, beside).code, 0, checkRangeOf(seed, beside).out);
  const removed = commitOn(seed, seed.base, { files: { 'README.md': 'line one\nline three\n' } });
  assert.equal(checkRangeOf(seed, removed).code, 0, checkRangeOf(seed, removed).out);
  gitOk(seed.dir, ['checkout', '-q', '--detach', seed.base]);
  gitOk(seed.dir, ['mv', 'README.md', 'GUIDE.md']);
  gitOk(seed.dir, ['commit', '-q', '-m', 'Rename']);
  const renamed = gitOk(seed.dir, ['rev-parse', 'HEAD']);
  assert.equal(checkRangeOf(seed, renamed).code, 0, checkRangeOf(seed, renamed).out);

  // A string one commit adds and the next removes is in the history that is pushed.
  const added = commitOn(seed, seed.base, { files: { 'notes.txt': 'kept in /pantheon/scratch\n' } });
  const cleaned = commitOn(seed, added, { files: { 'notes.txt': 'kept elsewhere\n' } });
  assert.equal(gitOk(seed.dir, ['diff', seed.base, cleaned, '--', 'notes.txt']).includes('/pantheon'), false);
  const r = checkRangeOf(seed, cleaned);
  assert.equal(r.code, 1, r.out);
  assert.ok(r.out.includes(`commit ${added.slice(0, 12)}, notes.txt:1: host path /pantheon`), r.out);
  // The outgoing range decides: from the second commit on, nothing forbidden is added.
  assert.equal(checkRangeOf(seed, cleaned, added).code, 0);

  // An added line that starts with "++ " looks like a file header in a patch. It is still searched.
  const disguised = commitOn(seed, seed.base, { files: { 'notes.txt': 'first\n++ b/kept in /pantheon/scratch\n' } });
  const rd = checkRangeOf(seed, disguised);
  assert.equal(rd.code, 1, rd.out);
  assert.ok(rd.out.includes('notes.txt:2: host path /pantheon'), rd.out);

  // What a merge commit itself adds is found (it is compared with its first parent).
  const side = commitOn(seed, seed.base, { files: { 'side.txt': 'clean\n' } });
  const trunk = commitOn(seed, seed.base, { files: { 'trunk.txt': 'clean\n' } });
  gitOk(seed.dir, ['merge', '-q', '--no-ff', '--no-commit', side]);
  writeFileSync(join(seed.dir, 'trunk.txt'), 'clean\nresolved on portunus\n');
  gitOk(seed.dir, ['add', '-A']);
  gitOk(seed.dir, ['commit', '-q', '-m', 'Merge side']);
  const merge = gitOk(seed.dir, ['rev-parse', 'HEAD']);
  const rm = checkRangeOf(seed, merge, trunk);
  assert.equal(rm.code, 1, rm.out);
  assert.ok(rm.out.includes(`commit ${merge.slice(0, 12)}, trunk.txt:2: vault name`), rm.out);
});

test('public check: it fails closed when it cannot run', () => {
  const seed = seedRepo();
  const head = commitOn(seed, seed.base, { files: { 'notes.txt': 'clean\n' } });
  const cannot = (args: string[], why: RegExp): void => {
    const r = check(args);
    assert.equal(r.code, 2, `${args.join(' ')}: ${r.out}`);
    assert.match(r.out, why);
  };
  cannot([], /give --range/);
  cannot(['--repo', seed.dir, '--range', `no-such-ref..${head}`], /could not run: git rev-parse failed/);
  cannot(['--repo', seed.dir, '--range', `${head}..${head}`], /holds no commit, so nothing was checked/);
  cannot(['--repo', seed.dir, '--range', `${seed.base}...${head}`], /--range must be <base>\.\.<head>/);
  cannot(['--repo', seed.dir, '--range', head], /--range must be <base>\.\.<head>/);
  cannot(['--repo', seed.dir, '--range', `--all..${head}`], /--range must be <base>\.\.<head>/);
  cannot(['--repo', tmp('not-a-repo'), '--range', `${seed.base}..${head}`], /could not run: git rev-parse failed/);
  cannot(['--text', join(seed.dir, 'no-such-file.md')], /cannot read/);
  cannot(['--range'], /--range needs a value/);
  cannot(['--force'], /unknown argument/);
  assert.throws(() => resolveRange(seed.dir, `${head}..${head}`), CheckError);
});

test('public check: a hit names the rule and the place and never prints the string', () => {
  const seed = seedRepo();
  const head = commitOn(seed, seed.base, {
    files: { 'notes.txt': `key ${GOOGLE_SHAPED}\nkey ${SK_ANT_SHAPED}\nhost ${HOST}-build-7\nuser ${USER}-local\n` },
  });
  const r = checkRangeOf(seed, head);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /FAILED: \d+ hit\(s\).*Send nothing\./);
  for (const planted of [GOOGLE_SHAPED, SK_ANT_SHAPED, `${HOST}-build-7`, `${USER}-local`]) {
    assert.equal(r.out.includes(planted), false, 'the matched text is not printed');
  }
});

test('public check: the command exits non-zero on a hit and zero on a clean range', () => {
  const seed = seedRepo();
  const bad = commitOn(seed, seed.base, { files: { 'notes.txt': 'kept in /pantheon/scratch\n' } });
  const good = commitOn(seed, seed.base, { files: { 'notes.txt': 'clean\n' } });
  const script = join(REPO, 'scripts', 'ui-quality', 'simman-public-check.ts');
  const run = (head: string): SpawnSyncReturns<string> =>
    spawnSync(process.execPath, ['--import', 'tsx', script, '--repo', seed.dir, '--range', `${seed.base}..${head}`],
      { cwd: REPO, encoding: 'utf8' });
  const failed = run(bad);
  assert.equal(failed.status, 1, failed.stderr);
  assert.match(failed.stderr, /notes\.txt:1: host path \/pantheon/);
  const passed = run(good);
  assert.equal(passed.status, 0, passed.stderr);
  // "check && push": the push runs only when the check exits 0.
  const chained = spawnSync('sh', ['-c', '"$@" && echo PUSHED', 'sh', process.execPath, '--import', 'tsx', script,
    '--repo', seed.dir, '--range', `${seed.base}..${bad}`], { cwd: REPO, encoding: 'utf8' });
  assert.equal(chained.stdout.includes('PUSHED'), false);
  assert.notEqual(chained.status, 0);
});

// ---------- the pre-push hook, against a local bare repository standing in for the remote ----------

interface Remote {
  bare: string;
  work: string;
  mainSha: string;
}

function cloneWithHook(): Remote {
  const seed = seedRepo();
  const root = tmp('remote');
  const bare = join(root, 'remote.git');
  const work = join(root, 'work');
  gitOk(root, ['clone', '-q', '--bare', seed.dir, bare]);
  gitOk(root, ['clone', '-q', bare, work]);
  const install = spawnSync('sh', [HOOK, '--install', work], { encoding: 'utf8', env: gitEnv() });
  assert.equal(install.status, 0, install.stderr);
  return { bare, work, mainSha: seed.base };
}

const remoteRefs = (r: Remote): string => gitOk(r.bare, ['for-each-ref', '--format=%(refname) %(objectname)']);

function commitIn(dir: string, name: string): string {
  writeFileSync(join(dir, name), 'work\n');
  gitOk(dir, ['add', '-A']);
  gitOk(dir, ['commit', '-q', '-m', `Add ${name}`]);
  return gitOk(dir, ['rev-parse', 'HEAD']);
}

function refused(r: SpawnSyncReturns<string>, why: RegExp): void {
  assert.notEqual(r.status, 0, `the push went through: ${r.stdout}${r.stderr}`);
  assert.match(r.stderr, why);
  assert.match(r.stderr, /simman-pre-push: nothing was sent/);
}

/** What --install writes: the source with PUBLIC_CHECK_ROOT set to this checkout. */
const renderedHook = (root: string = REPO): string =>
  readFileSync(HOOK, 'utf8').replace(/^PUBLIC_CHECK_ROOT=''$/m, `PUBLIC_CHECK_ROOT='${root}'`);

test('pre-push hook: the source is executable and installs into the common git directory', () => {
  assert.ok((statSync(HOOK).mode & 0o111) !== 0, 'scripts/ui-quality/simman-pre-push.sh is executable');
  assert.match(readFileSync(HOOK, 'utf8'), /^PUBLIC_CHECK_ROOT=''$/m, 'the source leaves the checkout empty');
  const r = cloneWithHook();
  const installed = join(r.work, '.git', 'hooks', 'pre-push');
  assert.equal(readFileSync(installed, 'utf8'), renderedHook());
  assert.notEqual(renderedHook(), readFileSync(HOOK, 'utf8'));
  assert.ok((statSync(installed).mode & 0o111) !== 0);
  const checkHook = (dir: string): SpawnSyncReturns<string> => spawnSync('sh', [HOOK, '--check', dir], { encoding: 'utf8', env: gitEnv() });
  assert.equal(checkHook(r.work).status, 0);

  // A worktree shares the hook: --check from the worktree names the same file.
  const wt = join(dirname(r.work), 'wt');
  gitOk(r.work, ['worktree', 'add', '-q', '-b', 'side', wt]);
  const fromWorktree = checkHook(wt);
  assert.equal(fromWorktree.status, 0, fromWorktree.stderr);
  assert.ok(fromWorktree.stdout.includes(installed), fromWorktree.stdout);

  // --check fails when hooks are redirected, when the hook was changed, and when it is gone.
  gitOk(r.work, ['config', 'core.hooksPath', join(dirname(r.work), 'elsewhere')]);
  assert.match(checkHook(r.work).stderr, /core\.hooksPath is set/);
  assert.equal(checkHook(r.work).status, 1);
  gitOk(r.work, ['config', '--unset', 'core.hooksPath']);
  writeFileSync(installed, '#!/bin/sh\nexit 0\n');
  assert.equal(checkHook(r.work).status, 1);
  // A plain copy of the source (no checkout filled in) is not the installed hook either.
  copyFileSync(HOOK, installed);
  assert.equal(checkHook(r.work).status, 1);
  writeFileSync(installed, '#!/bin/sh\nexit 0\n');
  // --install does not overwrite a hook it does not recognise.
  const again = spawnSync('sh', [HOOK, '--install', r.work], { encoding: 'utf8', env: gitEnv() });
  assert.equal(again.status, 1);
  assert.match(again.stderr, /exists and differs/);
  rmSync(installed);
  assert.equal(checkHook(r.work).status, 1);
  assert.equal(spawnSync('sh', [HOOK, '--check', tmp('not-a-repo')], { encoding: 'utf8', env: gitEnv() }).status, 1);
  assert.equal(spawnSync('sh', [HOOK, '--install'], { encoding: 'utf8', env: gitEnv() }).status, 2);
});

test('pre-push hook: --check from another checkout holds while the install root has the same scripts', () => {
  const r = cloneWithHook();
  const installed = join(r.work, '.git', 'hooks', 'pre-push');
  // A stand-in for a stable install root: the two scripts plus scripts/env.sh, copied byte for byte.
  const other = tmp('guard-root');
  mkdirSync(join(other, 'scripts', 'ui-quality'), { recursive: true });
  for (const f of ['scripts/ui-quality/simman-pre-push.sh', 'scripts/ui-quality/simman-public-check.ts', 'scripts/env.sh']) {
    copyFileSync(join(REPO, f), join(other, f));
  }
  // The hook as if installed from that root; --check from this checkout accepts it.
  writeFileSync(installed, renderedHook(other));
  const ok = spawnSync('sh', [HOOK, '--check', r.work], { encoding: 'utf8', env: gitEnv() });
  assert.equal(ok.status, 0, ok.stderr);
  // When the install root's public check differs from this checkout's, the guard is not this one.
  writeFileSync(join(other, 'scripts/ui-quality/simman-public-check.ts'), '// changed\n');
  const drift = spawnSync('sh', [HOOK, '--check', r.work], { encoding: 'utf8', env: gitEnv() });
  assert.equal(drift.status, 1);
  assert.match(drift.stderr, /differs from/);
  // A hook naming a root with characters the hook does not take is refused.
  writeFileSync(installed, renderedHook('/pantheon/x y'));
  assert.equal(spawnSync('sh', [HOOK, '--check', r.work], { encoding: 'utf8', env: gitEnv() }).status, 1);
});

test('pre-push hook: a tag v9.9.9 pushed to the bare clone is refused', () => {
  const r = cloneWithHook();
  gitOk(r.work, ['checkout', '-q', '-b', 'integration/judge']);
  commitIn(r.work, 'judge.txt');
  gitOk(r.work, ['tag', 'v9.9.9']);
  gitOk(r.work, ['tag', '-a', 'v9.9.10', '-m', 'annotated']);
  const before = remoteRefs(r);

  refused(git(r.work, ['push', 'origin', 'v9.9.9']), /refused: refs\/tags\/v9\.9\.9 is a tag/);
  refused(git(r.work, ['push', 'origin', 'refs/tags/v9.9.9']), /refused: refs\/tags\/v9\.9\.9/);
  refused(git(r.work, ['push', 'origin', 'refs/tags/v9.9.9:refs/tags/v9.9.9']), /refused/);
  refused(git(r.work, ['push', 'origin', 'HEAD:refs/tags/v9.9.9']), /refused: refs\/tags\/v9\.9\.9 is a tag ref/);
  refused(git(r.work, ['push', '--tags', 'origin']), /refused/);
  // A tag as the source of a branch push is refused too.
  refused(git(r.work, ['push', 'origin', 'refs/tags/v9.9.9:refs/heads/from-tag']), /is a tag; no tag is pushed/);
  // A branch push that would carry a tag with it sends nothing at all.
  refused(git(r.work, ['push', '--follow-tags', 'origin', 'HEAD:refs/heads/integration/judge']), /refused: refs\/tags\/v9\.9\.10/);
  // Any destination that is not a branch.
  refused(git(r.work, ['push', 'origin', 'HEAD:refs/notes/judge']), /is not a branch/);

  assert.equal(remoteRefs(r), before, 'the remote did not change');
  assert.equal(gitOk(r.work, ['ls-remote', '--tags', 'origin']), '');
});

test('pre-push hook: a push to refs/heads/main is refused', () => {
  const r = cloneWithHook();
  const sha = commitIn(r.work, 'on-main.txt');
  assert.notEqual(sha, r.mainSha);
  const before = remoteRefs(r);

  refused(git(r.work, ['push', 'origin', 'HEAD:refs/heads/main']), /refused: a push to refs\/heads\/main/);
  refused(git(r.work, ['push', 'origin', 'main']), /refused: a push to refs\/heads\/main/);
  refused(git(r.work, ['push']), /refused: a push to refs\/heads\/main/);
  refused(git(r.work, ['push', '--force', 'origin', 'HEAD:refs/heads/main']), /refused: a push to refs\/heads\/main/);
  refused(git(r.work, ['push', 'origin', ':refs/heads/main']), /refused: a push to refs\/heads\/main/);
  // One refused ref stops the whole push, the allowed branch included.
  refused(git(r.work, ['push', 'origin', 'HEAD:refs/heads/integration/judge', 'HEAD:refs/heads/main']), /refused: a push to refs\/heads\/main/);

  assert.equal(remoteRefs(r), before, 'the remote did not change');
  assert.equal(gitOk(r.bare, ['rev-parse', 'refs/heads/main']), r.mainSha);
});

test('pre-push hook: it applies in every worktree of the repository', () => {
  const r = cloneWithHook();
  const wt = join(dirname(r.work), 'wt');
  gitOk(r.work, ['worktree', 'add', '-q', '--detach', wt]);
  commitIn(wt, 'from-worktree.txt');
  gitOk(wt, ['tag', 'v9.9.9']);
  const before = remoteRefs(r);
  refused(git(wt, ['push', 'origin', 'v9.9.9']), /refused: refs\/tags\/v9\.9\.9/);
  refused(git(wt, ['push', 'origin', 'HEAD:refs/heads/main']), /refused: a push to refs\/heads\/main/);
  assert.equal(remoteRefs(r), before);
});

test('pre-push hook: a branch pushed with its refspec in full goes through, and no tag goes with it', () => {
  const r = cloneWithHook();
  const wt = join(dirname(r.work), 'wt');
  gitOk(r.work, ['worktree', 'add', '-q', '--detach', wt]);
  const first = commitIn(wt, 'judge.txt');
  gitOk(wt, ['tag', 'v9.9.9']);
  const push = git(wt, ['push', 'origin', 'HEAD:refs/heads/integration/judge']);
  assert.equal(push.status, 0, push.stderr);
  assert.equal(gitOk(r.bare, ['rev-parse', 'refs/heads/integration/judge']), first);
  // A second push is a fast-forward.
  const second = commitIn(wt, 'judge-2.txt');
  assert.equal(git(wt, ['push', 'origin', 'HEAD:refs/heads/integration/judge']).status, 0);
  assert.equal(gitOk(r.bare, ['rev-parse', 'refs/heads/integration/judge']), second);
  assert.equal(gitOk(r.bare, ['merge-base', '--is-ancestor', first, second]), '');
  assert.equal(gitOk(r.bare, ['rev-parse', 'refs/heads/main']), r.mainSha);
  assert.equal(gitOk(wt, ['ls-remote', '--tags', 'origin']), '');
});

test('pre-push hook: without it the same pushes go through (the refusals above are the hook)', () => {
  const seed = seedRepo();
  const root = tmp('remote-plain');
  const bare = join(root, 'remote.git');
  const work = join(root, 'work');
  gitOk(root, ['clone', '-q', '--bare', seed.dir, bare]);
  gitOk(root, ['clone', '-q', bare, work]);
  commitIn(work, 'x.txt');
  gitOk(work, ['tag', 'v9.9.9']);
  assert.equal(git(work, ['push', 'origin', 'v9.9.9']).status, 0);
  assert.equal(git(work, ['push', 'origin', 'HEAD:refs/heads/main']).status, 0);
  // A plain copy of the source refuses main the same way, and refuses every other push because it
  // does not know where the public check is (fail closed).
  copyFileSync(HOOK, join(work, '.git', 'hooks', 'pre-push'));
  commitIn(work, 'y.txt');
  refused(git(work, ['push', 'origin', 'HEAD:refs/heads/main']), /refused: a push to refs\/heads\/main/);
  refused(git(work, ['push', 'origin', 'HEAD:refs/heads/side']), /has no PUBLIC_CHECK_ROOT; install it with --install/);
});

// ---------- review fixes ----------

test('public check: every added binary, image or compressed file is refused unless it is allowlisted', () => {
  const seed = seedRepo();
  const rules = buildRules(inputs());
  const gzip = deflateSync(Buffer.from('plain words')); // raw deflate: no NUL needed, no extension
  const cases: ReadonlyArray<readonly [string, Buffer | string]> = [
    ['assets/clean.png', png()],
    ['assets/logo.svg', '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>\n'],
    ['data/blob.dat', Buffer.from([0x00, 0x01, 0x02, 0x03])],
    ['data/archive', Buffer.concat([Buffer.from([0x1f, 0x8b, 0x08, 0x00]), gzip])],
    ['data/bundle.zip', Buffer.from('PK\x03\x04 not really a zip, but the name and the magic say so', 'latin1')],
    ['fonts/face.woff2', 'wOF2 text-looking font'],
  ];
  for (const [path, content] of cases) {
    const head = commitOn(seed, seed.base, { files: { [path]: content } });
    const r = checkRangeOf(seed, head);
    assert.equal(r.code, 1, `${path}: ${r.out}`);
    assert.ok(r.out.includes(`${path}: ${BINARY_RULE}`), `${path}: ${r.out}`);
    // On the allowlist with its exact blob it passes; the same path with another blob does not.
    const blob = gitOk(seed.dir, ['rev-parse', `${head}:${path}`]);
    const range = resolveRange(seed.dir, `${seed.base}..${head}`);
    assert.deepEqual(checkRange(seed.dir, range, rules, { binaryAllowlist: [{ path, blob }] }), [], path);
    assert.equal(checkRange(seed.dir, range, rules, { binaryAllowlist: [{ path, blob: '0'.repeat(40) }] }).length, 1, path);
  }
  // A binary that a later commit changes is refused again in that commit.
  const first = commitOn(seed, seed.base, { files: { 'assets/clean.png': png() } });
  const changed = commitOn(seed, first, { files: { 'assets/clean.png': png(tEXt('Comment', 'v2')) } });
  const rc = checkRangeOf(seed, changed, first);
  assert.equal(rc.code, 1, rc.out);
  assert.ok(rc.out.includes(`commit ${changed.slice(0, 12)}, assets/clean.png: ${BINARY_RULE}`), rc.out);
  // Text files are not touched by this rule.
  const text = commitOn(seed, seed.base, { files: { 'docs/notes.md': 'clean\n', 'src/a.mjs': 'export const a = 1;\n' } });
  assert.equal(checkRangeOf(seed, text).code, 0);
});

test('public check: vault entry names are rules, read from Portunus by name only, else from the plan; never printed', () => {
  // A registry listing: only `name` and `sm_name` are taken from it.
  const registry = JSON.stringify({
    'ref-one': { name: 'ref-one-token', sm_name: 'sm-one-secret', description: 'words-in-a-description', project: 'proj-x' },
    'ref-two': { name: 'ref-two-key', sm_name: '', purpose: 'another-field' },
    'ref-three': { name: PUBLIC_VAULT_NAMES[0], sm_name: 'sm-three-key' },
  });
  assert.deepEqual(entryNamesOf(registry)?.sort(), ['ref-one-token', 'ref-two-key', 'sm-one-secret', 'sm-three-key', PUBLIC_VAULT_NAMES[0]].sort());
  assert.equal(entryNamesOf('not json'), null);

  const fromVault = readVaultNames(() => registry, PLAN_VAULT_NAMES);
  assert.ok(fromVault.names.includes('sm-one-secret') && fromVault.names.includes(VAULT_NAME), fromVault.names.join(' '));
  assert.equal(fromVault.names.includes('words-in-a-description'), false, 'only names are read');
  assert.equal(fromVault.names.includes(PUBLIC_VAULT_NAMES[0] ?? ''), false, 'a public SDK variable name is not a rule');
  assert.match(fromVault.source, /from Portunus and the plan's list/);

  // Portunus cannot be read (no output, not JSON, or an empty registry): the plan's list is used.
  for (const read of [() => null, () => 'Traceback', () => '{}', () => '[]']) {
    const v = readVaultNames(read, PLAN_VAULT_NAMES);
    assert.deepEqual(v.names, [...PLAN_VAULT_NAMES].sort());
    assert.match(v.source, /Portunus could not be read/);
  }
  // ... and with no list either, the check does not run.
  assert.throws(() => readVaultNames(() => null, []), CheckError);
  assert.throws(() => readVaultNames(() => '{}', []), CheckError);

  // The rule matches any case, and a hit names the rule, never the entry.
  const rules = buildRules(inputs({ vaultNames: fromVault.names }));
  assert.deepEqual(matchRules('token: SM-ONE-SECRET', rules), ['vault entry name']);
  const seed = seedRepo();
  const head = commitOn(seed, seed.base, { files: { 'notes.txt': `first\nexport KEY_NAME=${VAULT_NAME}\n` }, message: `Use ${VAULT_NAME}` });
  const r = checkRangeOf(seed, head);
  assert.equal(r.code, 1, r.out);
  assert.ok(r.out.includes('notes.txt:2: vault entry name'), r.out);
  assert.ok(r.out.includes('message line 1: vault entry name'), r.out);
  assert.equal(r.out.includes(VAULT_NAME), false, 'the name is not printed');
  // The run says where its names came from.
  const clean = check(['--repo', seed.dir, '--range', `${seed.base}..${commitOn(seed, seed.base, { files: { 'notes.txt': 'clean\n' } })}`]);
  assert.equal(clean.code, 0, clean.out);
  assert.match(clean.out, /\(\d+ vault entry names from /);
});

test('public check: a very short vault entry name is left out, so plain prose still passes', () => {
  const registry = JSON.stringify([{ name: 'Qz', sm_name: 'QZ' }, { name: 'qz-service-key' }]);
  const names = readVaultNames(() => registry, []).names;
  assert.deepEqual(names, ['qz-service-key']);
  const rules = buildRules(inputs({ vaultNames: names }));
  assert.deepEqual(matchRules('a topqzword in a sentence', rules), []);
  assert.deepEqual(matchRules('uses qz-service-key', rules), ['vault entry name']);
  assert.throws(() => readVaultNames(() => JSON.stringify([{ name: 'Qz' }]), []), CheckError);
});

test('public check: --ref applies the rules to a destination ref name', () => {
  assert.equal(check(['--ref', 'refs/heads/integration/judge']).code, 0);
  for (const [ref, rule] of [
    ['refs/heads/ariadne-sync', 'private repository name'],
    [`refs/heads/${STORY_ID}`, `story id of this epic (${STORY_ID})`],
    ['refs/heads/pantheon/fix', 'Pantheon (bare word)'],
    [`refs/heads/${USER}/wip`, 'OS user name'],
  ] as const) {
    const r = check(['--ref', ref]);
    assert.equal(r.code, 1, `${ref}: ${r.out}`);
    assert.ok(r.out.includes(`ref name ${ref}: ${rule}`), r.out);
  }
  assert.equal(check(['--ref', ' ']).code, 2);
  assert.equal(check(['--ref']).code, 2);
});

/** A clone with the hook, and integration/judge already on the remote at one commit. */
function cloneWithIntegrationBranch(): Remote & { first: string } {
  const r = cloneWithHook();
  gitOk(r.work, ['checkout', '-q', '-b', 'integration/judge']);
  const first = commitIn(r.work, 'judge.txt');
  const push = git(r.work, ['push', '-u', 'origin', 'HEAD:refs/heads/integration/judge']);
  assert.equal(push.status, 0, push.stderr);
  assert.equal(gitOk(r.bare, ['rev-parse', 'refs/heads/integration/judge']), first);
  return { ...r, first };
}

test('pre-push hook: an integration branch is append-only (force, lease, +refspec and delete are refused)', () => {
  const r = cloneWithIntegrationBranch();
  // A rewrite: the same branch, but without the pushed commit.
  gitOk(r.work, ['reset', '-q', '--hard', r.mainSha]);
  const rewritten = commitIn(r.work, 'other.txt');
  assert.equal(git(r.work, ['merge-base', '--is-ancestor', r.first, rewritten]).status, 1);
  const before = remoteRefs(r);

  const appendOnly = /refused: refs\/heads\/integration\/judge is append-only/;
  refused(git(r.work, ['push', '--force', 'origin', 'HEAD:refs/heads/integration/judge']), appendOnly);
  refused(git(r.work, ['push', '--force-with-lease', 'origin', 'HEAD:refs/heads/integration/judge']), appendOnly);
  refused(git(r.work, ['push', 'origin', '+HEAD:refs/heads/integration/judge']), appendOnly);
  refused(git(r.work, ['push', 'origin', ':refs/heads/integration/judge']), /refused: deleting refs\/heads\/integration\/judge/);
  refused(git(r.work, ['push', '--delete', 'origin', 'integration/judge']), /refused: deleting refs\/heads\/integration\/judge/);
  // A deletion of any branch is refused, not only an integration branch.
  gitOk(r.bare, ['branch', 'side', r.mainSha]);
  refused(git(r.work, ['push', 'origin', ':refs/heads/side']), /refused: deleting refs\/heads\/side/);
  gitOk(r.bare, ['branch', '-D', 'side']);
  assert.equal(remoteRefs(r), before, 'the remote did not change');

  // A remote SHA this repository does not have is refused too: someone else pushed, nothing was fetched.
  const other = join(dirname(r.work), 'other');
  gitOk(dirname(r.work), ['clone', '-q', '-b', 'integration/judge', r.bare, other]);
  const theirs = commitIn(other, 'theirs.txt');
  gitOk(other, ['push', '-q', 'origin', 'HEAD:refs/heads/integration/judge']); // no hook in that clone
  assert.equal(git(r.work, ['cat-file', '-e', `${theirs}^{commit}`]).status, 128);
  refused(git(r.work, ['push', '--force', 'origin', 'HEAD:refs/heads/integration/judge']), /is not in this repository; fetch it first/);
  assert.equal(gitOk(r.bare, ['rev-parse', 'refs/heads/integration/judge']), theirs);

  // A fast-forward still goes through.
  gitOk(r.work, ['fetch', '-q', 'origin']);
  gitOk(r.work, ['reset', '-q', '--hard', 'origin/integration/judge']);
  const next = commitIn(r.work, 'judge-3.txt');
  const ff = git(r.work, ['push', 'origin', 'HEAD:refs/heads/integration/judge']);
  assert.equal(ff.status, 0, ff.stderr);
  assert.equal(gitOk(r.bare, ['rev-parse', 'refs/heads/integration/judge']), next);
  assert.match(ff.stderr, /simman-public-check: clean: ref name refs\/heads\/integration\/judge, 1 commit\(s\)/);
});

test('pre-push hook: it runs the public check on each pushed range and destination name, and fails closed', () => {
  const r = cloneWithIntegrationBranch();
  const before = remoteRefs(r);
  const failed = /refused: the public check found a forbidden string or file for refs\/heads\/integration\/judge/;

  // A forbidden string in a commit on top of the remote SHA.
  writeFileSync(join(r.work, 'notes.txt'), 'kept in /pantheon/scratch\n');
  gitOk(r.work, ['add', '-A']);
  gitOk(r.work, ['commit', '-q', '-m', 'Add notes']);
  const leak = git(r.work, ['push', 'origin', 'HEAD:refs/heads/integration/judge']);
  refused(leak, failed);
  assert.match(leak.stderr, /notes\.txt:1: host path \/pantheon/);
  // ... in an earlier commit of the range, with a clean commit on top.
  writeFileSync(join(r.work, 'notes.txt'), 'kept elsewhere\n');
  gitOk(r.work, ['commit', '-q', '-am', 'Clean the notes']);
  refused(git(r.work, ['push', 'origin', 'HEAD:refs/heads/integration/judge']), failed);
  gitOk(r.work, ['reset', '-q', '--hard', r.first]);

  // A binary file, a vault entry name, and a new branch (its range starts at the merge-base with main).
  writeFileSync(join(r.work, 'shot.png'), png());
  gitOk(r.work, ['add', '-A']);
  gitOk(r.work, ['commit', '-q', '-m', 'Add a screenshot']);
  const bin = git(r.work, ['push', 'origin', 'HEAD:refs/heads/integration/judge']);
  refused(bin, failed);
  assert.ok(bin.stderr.includes(`shot.png: ${BINARY_RULE}`), bin.stderr);
  gitOk(r.work, ['reset', '-q', '--hard', r.first]);
  writeFileSync(join(r.work, 'env.txt'), `KEY=${VAULT_NAME}\n`);
  gitOk(r.work, ['add', '-A']);
  gitOk(r.work, ['commit', '-q', '-m', 'Add env']);
  const vault = git(r.work, ['push', 'origin', 'HEAD:refs/heads/integration/new-one']);
  refused(vault, /refused: the public check found a forbidden string or file for refs\/heads\/integration\/new-one/);
  assert.match(vault.stderr, /env\.txt:1: vault entry name/);
  assert.match(vault.stderr, /2 commit\(s\)|commit [0-9a-f]{12}, env\.txt/);
  gitOk(r.work, ['reset', '-q', '--hard', r.first]);

  // A forbidden destination name, on content that is clean.
  const name = git(r.work, ['push', 'origin', 'HEAD:refs/heads/ariadne-copy']);
  refused(name, /refused: the public check found a forbidden string or file for refs\/heads\/ariadne-copy/);
  assert.match(name.stderr, /ref name refs\/heads\/ariadne-copy: private repository name/);
  assert.equal(remoteRefs(r), before, 'the remote did not change');

  // The check cannot run: a checkout that is not there. Nothing is sent.
  const hookPath = join(r.work, '.git', 'hooks', 'pre-push');
  writeFileSync(hookPath, renderedHook(join(tmp('no-checkout'), 'gone')));
  const next = commitIn(r.work, 'judge-2.txt');
  refused(git(r.work, ['push', 'origin', 'HEAD:refs/heads/integration/judge']), /refused: the public check could not run for refs\/heads\/integration\/judge \(exit \d+\)/);
  // No merge-base with main: the outgoing range is unknown.
  writeFileSync(hookPath, renderedHook());
  gitOk(r.work, ['checkout', '-q', '--orphan', 'unrelated']);
  gitOk(r.work, ['commit', '-q', '-m', 'Unrelated root']);
  refused(git(r.work, ['push', 'origin', 'HEAD:refs/heads/unrelated']), /no merge-base of refs\/remotes\/origin\/main/);
  assert.equal(remoteRefs(r), before, 'the remote did not change');

  // The clean fast-forward goes through, with the check's own line in the output.
  gitOk(r.work, ['checkout', '-q', 'integration/judge']);
  gitOk(r.work, ['reset', '-q', '--hard', next]);
  const ok = git(r.work, ['push', 'origin', 'HEAD:refs/heads/integration/judge']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stderr, /simman-public-check: clean: ref name refs\/heads\/integration\/judge, 1 commit\(s\) in [0-9a-f]{40}\.\.[0-9a-f]{40}/);
});
