// SimMan is public and publishes to npm on a pushed `v*` tag. Two guards stand before every push:
// the public-content check (scripts/ui-quality/simman-public-check.ts, plan audit MOD-8) and the
// pre-push hook (scripts/ui-quality/simman-pre-push.sh, MOD-7). Each forbidden string is planted
// here, and a tag and a commit for `main` are pushed through the hook to a local bare repository.
// Specs: .pHive/epics/ui-quality-passes/specs/simman-branch-proto-judge.feature (AC11, AC13).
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
  buildRules, CheckError, main, matchRules, pngTextChunks, readStoryIds, resolveRange, scanBinary,
} from '../scripts/ui-quality/simman-public-check.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HOOK = join(REPO, 'scripts', 'ui-quality', 'simman-pre-push.sh');
const HOST = hostname();
const USER = userInfo().username;
const STORY_ID = 'simman-branch-proto-judge';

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
function gitEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH ?? '',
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
];

/** Text that looks close to a forbidden string and is not one. */
const HARMLESS = [
  'a task-list, a risk-free change and ask-5',
  'the homepage and /homework',
  `AIza${keyChars(10)} is too short to be a key`,
  'the local model listens on 127.0.0.1:8089',
  'pantheon of gods, no path',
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
  const rules = buildRules({ hostName: 'host-x', userName: 'user-x', storyIds: ids });
  for (const id of ids) assert.deepEqual(matchRules(`see ${id.toUpperCase()}`, rules), [`story id of this epic (${id})`]);
  assert.throws(() => readStoryIds(tmp('no-stories')), CheckError);
  assert.throws(() => buildRules({ hostName: '', userName: 'u', storyIds: ids }), CheckError);
  assert.throws(() => buildRules({ hostName: 'h', userName: 'u', storyIds: [] }), CheckError);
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
  const rules = buildRules({ hostName: HOST, userName: USER, storyIds: [STORY_ID] });
  const compressed = png(zTXt('Comment', 'kept in /pantheon/x'));
  assert.equal(compressed.toString('latin1').includes('/pantheon'), false);
  assert.deepEqual(scanBinary(compressed, rules, 'x').map((h) => h.where), ['x, zTXt chunk']);
  assert.deepEqual(pngTextChunks(png(tEXt('A', 'b'), zTXt('C', 'd'))).map((c) => c.text), ['A\nb', 'C\nd']);

  // A clean image passes; a text chunk that cannot be read does not.
  const clean = commitOn(seed, seed.base, { files: { 'assets/shot.png': png(tEXt('Comment', 'a generic fixture page')) } });
  assert.equal(checkRangeOf(seed, clean).code, 0);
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

test('pre-push hook: the source is executable and installs into the common git directory', () => {
  assert.ok((statSync(HOOK).mode & 0o111) !== 0, 'scripts/ui-quality/simman-pre-push.sh is executable');
  const r = cloneWithHook();
  const installed = join(r.work, '.git', 'hooks', 'pre-push');
  assert.deepEqual(readFileSync(installed), readFileSync(HOOK));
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
  // --install does not overwrite a hook it does not recognise.
  const again = spawnSync('sh', [HOOK, '--install', r.work], { encoding: 'utf8', env: gitEnv() });
  assert.equal(again.status, 1);
  assert.match(again.stderr, /exists and differs/);
  rmSync(installed);
  assert.equal(checkHook(r.work).status, 1);
  assert.equal(spawnSync('sh', [HOOK, '--check', tmp('not-a-repo')], { encoding: 'utf8', env: gitEnv() }).status, 1);
  assert.equal(spawnSync('sh', [HOOK, '--install'], { encoding: 'utf8', env: gitEnv() }).status, 2);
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
  // Installing a copy by hand is the same as --install.
  copyFileSync(HOOK, join(work, '.git', 'hooks', 'pre-push'));
  commitIn(work, 'y.txt');
  refused(git(work, ['push', 'origin', 'HEAD:refs/heads/main']), /refused: a push to refs\/heads\/main/);
});
