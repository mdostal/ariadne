// Public-content check for SimMan (security plan audit, finding MOD-8).
//
// SimMan is a public repository, and its package ships `scenarios/` and `docs/` to npm. A commit, a
// branch name or a PR text is public the moment it is sent, so this check runs BEFORE every push and
// before every `gh pr create` or `gh pr edit`, on exactly what is about to be sent:
//
//   npx tsx scripts/ui-quality/simman-public-check.ts --repo <SimMan worktree> --range <base>..<head>
//   npx tsx scripts/ui-quality/simman-public-check.ts --text <PR body file> [--text <another file>]
//
// Exit codes: 0 nothing found; 1 a forbidden string was found; 2 the check could not run (a bad
// range, an empty range, no story ids). Anything but 0 means: send nothing.
//
// For a range it reads every commit on its own (so a string that one commit adds and a later one
// removes is still found) and searches:
//   - the lines each commit adds (a merge is compared with its first parent);
//   - the names of the files it adds, copies, renames or changes;
//   - the commit message, and the author and committer name and address;
//   - every binary file it adds or changes: the text chunks of a PNG (tEXt, zTXt, iTXt, inflated
//     where compressed) and the raw bytes, which covers the text segments of other image formats.
// Lines a commit removes and unchanged context are not searched: they are already public.
//
// The fixed strings live here because this repository is private. The host name and the OS user
// name are read at run time, and the story ids from the file names under
// .pHive/epics/ui-quality-passes/stories/.
// Git is started with an argument list and no shell, so a range or a path is never interpreted.
// Test: test/ui-quality-simman-public.test.ts.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { hostname, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

export interface Rule {
  /** Stable id, printed with a hit. Never the matched text. */
  id: string;
  re: RegExp;
  /** The stricter form used on raw bytes, where a short pattern would match noise. */
  rawRe?: RegExp;
}

export interface Hit {
  rule: string;
  where: string;
}

/** Private names that must never appear. The epic's story ids, the host and the user are added at run time. */
const FIXED_STRINGS: ReadonlyArray<readonly [id: string, text: string]> = [
  ['host path /pantheon', '/pantheon'],
  ['home path /home/', '/home/'],
  ['vault name', 'portunus'],
  ['vault reference {{secret:', '{{secret:'],
  ['.pHive path', '.pHive'],
  // The owner may lift this one (plan audit, MOD-8). Until then the private repository is never named.
  ['private repository name', 'ariadne'],
  ['real target name', 'flayr'],
  ['sandbox port 127.0.0.1:33', '127.0.0.1:33'],
];

const KEY_CHARS = '[0-9A-Za-z_-]';
/** Key-shaped strings. `sk-` counts at the start of a word, so "task-list" and "risk-free" do not match. */
const KEY_RULES: ReadonlyArray<Rule> = [
  { id: 'key-shaped string (AIza + 35)', re: new RegExp(`AIza${KEY_CHARS}{35}`) },
  { id: 'key-shaped string (sk-ant- prefix)', re: /(?<![0-9A-Za-z])sk-ant-/, rawRe: new RegExp(`(?<![0-9A-Za-z])sk-ant-${KEY_CHARS}{8,}`) },
  { id: 'key-shaped string (sk- prefix)', re: new RegExp(`(?<![0-9A-Za-z])sk-${KEY_CHARS}`), rawRe: new RegExp(`(?<![0-9A-Za-z])sk-${KEY_CHARS}{16,}`) },
];

const STORIES_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '.pHive', 'epics', 'ui-quality-passes', 'stories');
/** One compressed text chunk may not inflate past this; a larger one is reported as unreadable. */
const MAX_INFLATED = 16 * 1024 * 1024;
const GIT_MAX_BUFFER = 512 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export class CheckError extends Error {}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The story ids of this epic: the names of the files under its stories folder. */
export function readStoryIds(dir: string = STORIES_DIR): string[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    throw new CheckError(`cannot read the story ids from ${dir}`);
  }
  const ids = names.filter((n) => n.endsWith('.yaml')).map((n) => n.slice(0, -'.yaml'.length)).filter((n) => n.length > 0);
  if (ids.length === 0) throw new CheckError(`no story files under ${dir}`);
  return ids.sort();
}

export interface RuleInputs {
  hostName: string;
  userName: string;
  storyIds: readonly string[];
}

/** Host and user of this machine and the story ids, read now. Fails when any cannot be read. */
export function readRuleInputs(): RuleInputs {
  const hostName = hostname().trim();
  const userName = userInfo().username.trim();
  if (!hostName) throw new CheckError('cannot read the host name');
  if (!userName) throw new CheckError('cannot read the OS user name');
  return { hostName, userName, storyIds: readStoryIds() };
}

export function buildRules(inputs: RuleInputs): Rule[] {
  const literal = (id: string, text: string): Rule => ({ id, re: new RegExp(escapeRe(text), 'i') });
  const rules: Rule[] = FIXED_STRINGS.map(([id, text]) => literal(id, text));
  if (!inputs.hostName || !inputs.userName) throw new CheckError('the host name and the OS user name are required');
  if (inputs.storyIds.length === 0) throw new CheckError('the story ids are required');
  rules.push(literal('host name', inputs.hostName));
  const shortHost = inputs.hostName.split('.')[0] ?? '';
  if (shortHost && shortHost !== inputs.hostName) rules.push(literal('host name', shortHost));
  rules.push(literal('OS user name', inputs.userName));
  for (const id of inputs.storyIds) rules.push(literal(`story id of this epic (${id})`, id));
  rules.push(...KEY_RULES);
  return rules;
}

/** The ids of the rules that match `text`. `raw` selects the stricter form for undecoded bytes. */
export function matchRules(text: string, rules: readonly Rule[], raw = false): string[] {
  const found: string[] = [];
  for (const rule of rules) {
    const re = raw && rule.rawRe ? rule.rawRe : rule.re;
    if (re.test(text) && !found.includes(rule.id)) found.push(rule.id);
  }
  return found;
}

/** Hits in a block of text, one per rule and line. */
export function scanText(text: string, rules: readonly Rule[], where: (line: number) => string): Hit[] {
  const hits: Hit[] = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    for (const rule of matchRules(lines[i] ?? '', rules)) hits.push({ rule, where: where(i + 1) });
  }
  return hits;
}

export interface PngText {
  chunk: string;
  /** null when the chunk could not be read (bad data or too large): the caller reports it. */
  text: string | null;
}

/** The text chunks of a PNG, inflated where compressed. Empty for anything that is not a PNG. */
export function pngTextChunks(buf: Buffer): PngText[] {
  if (buf.length < PNG_SIGNATURE.length || !buf.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return [];
  const out: PngText[] = [];
  const inflate = (data: Buffer): string | null => {
    try {
      return inflateSync(data, { maxOutputLength: MAX_INFLATED }).toString('utf8');
    } catch {
      return null;
    }
  };
  let at = PNG_SIGNATURE.length;
  while (at + 8 <= buf.length) {
    const length = buf.readUInt32BE(at);
    const type = buf.toString('latin1', at + 4, at + 8);
    const start = at + 8;
    const end = start + length;
    if (end > buf.length) {
      out.push({ chunk: type, text: null });
      break;
    }
    const data = buf.subarray(start, end);
    if (type === 'tEXt') {
      out.push({ chunk: type, text: data.toString('latin1').replaceAll('\0', '\n') });
    } else if (type === 'zTXt') {
      const nul = data.indexOf(0);
      if (nul < 0 || nul + 2 > data.length) out.push({ chunk: type, text: null });
      else {
        const body = inflate(data.subarray(nul + 2));
        out.push({ chunk: type, text: body === null ? null : `${data.toString('latin1', 0, nul)}\n${body}` });
      }
    } else if (type === 'iTXt') {
      // keyword \0 compression-flag compression-method language \0 translated-keyword \0 text
      const k = data.indexOf(0);
      const lang = k < 0 ? -1 : data.indexOf(0, k + 3);
      const trans = lang < 0 ? -1 : data.indexOf(0, lang + 1);
      if (k < 0 || lang < 0 || trans < 0) out.push({ chunk: type, text: null });
      else {
        const head = data.toString('utf8', 0, trans).replaceAll('\0', '\n');
        const body = data[k + 1] === 1 ? inflate(data.subarray(trans + 1)) : data.toString('utf8', trans + 1);
        out.push({ chunk: type, text: body === null ? null : `${head}\n${body}` });
      }
    } else if (type === 'eXIf') {
      out.push({ chunk: type, text: data.toString('latin1') });
    }
    at = end + 4; // skip the CRC
    if (type === 'IEND') break;
  }
  return out;
}

/** Hits in a binary file: its PNG text chunks, then its raw bytes read as Latin-1 and as UTF-16. */
export function scanBinary(buf: Buffer, rules: readonly Rule[], where: string): Hit[] {
  const hits: Hit[] = [];
  const add = (rule: string, place: string): void => {
    if (!hits.some((h) => h.rule === rule && h.where === place)) hits.push({ rule, where: place });
  };
  for (const chunk of pngTextChunks(buf)) {
    const place = `${where}, ${chunk.chunk} chunk`;
    if (chunk.text === null) add('unreadable text chunk', place);
    else for (const rule of matchRules(chunk.text, rules)) add(rule, place);
  }
  // A file git treats as binary but that holds no NUL byte is text: the full rules apply.
  const isText = !buf.includes(0);
  for (const rule of matchRules(buf.toString('latin1'), rules, !isText)) add(rule, `${where}, bytes`);
  if (!isText) {
    for (const rule of matchRules(buf.toString('utf16le'), rules, true)) add(rule, `${where}, bytes`);
    for (const rule of matchRules(buf.subarray(1).toString('utf16le'), rules, true)) add(rule, `${where}, bytes`);
  }
  return hits;
}

function git(repo: string, args: readonly string[]): Buffer {
  try {
    return execFileSync('git', ['-C', repo, ...args], { maxBuffer: GIT_MAX_BUFFER, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    const stderr = e instanceof Error && 'stderr' in e && Buffer.isBuffer(e.stderr) ? e.stderr.toString('utf8').trim() : '';
    throw new CheckError(`git ${args[0] ?? ''} failed${stderr ? `: ${stderr.split('\n')[0]}` : ''}`);
  }
}

export interface ResolvedRange {
  base: string;
  head: string;
  commits: string[];
}

/** Resolves `<base>..<head>` to full SHAs and the commits in it, oldest first. An empty range is an error. */
export function resolveRange(repo: string, range: string): ResolvedRange {
  const m = /^([^.\s-][^\s]*?)\.\.([^.\s-][^\s]*)$/.exec(range);
  if (!m || range.includes('...')) throw new CheckError(`--range must be <base>..<head>; got "${range}"`);
  const rev = (name: string): string => git(repo, ['rev-parse', '--verify', '--quiet', `${name}^{commit}`]).toString('utf8').trim();
  const base = rev(m[1] ?? '');
  const head = rev(m[2] ?? '');
  const commits = git(repo, ['rev-list', '--reverse', `${base}..${head}`]).toString('utf8').split('\n').filter(Boolean);
  if (commits.length === 0) throw new CheckError(`the range ${base}..${head} holds no commit, so nothing was checked`);
  return { base, head, commits };
}

const DIFF_ARGS = ['--format=', '--no-color', '--no-ext-diff', '--no-textconv', '--diff-merges=first-parent', '-M'] as const;

/** Paths a commit adds, copies, renames to or changes, with whether git treats each as binary. */
function changedPaths(repo: string, sha: string): Array<{ path: string; binary: boolean }> {
  const status = git(repo, ['show', ...DIFF_ARGS, '--name-status', '-z', sha]).toString('utf8').split('\0');
  const live = new Set<string>();
  for (let i = 0; i < status.length; ) {
    const code = status[i] ?? '';
    if (!code) { i++; continue; }
    if (code.startsWith('R') || code.startsWith('C')) {
      const to = status[i + 2];
      if (to) live.add(to);
      i += 3;
    } else {
      const path = status[i + 1];
      if (path && !code.startsWith('D')) live.add(path);
      i += 2;
    }
  }
  const binary = new Set<string>();
  const numstat = git(repo, ['show', ...DIFF_ARGS, '--numstat', '-z', sha]).toString('utf8').split('\0');
  for (let i = 0; i < numstat.length; i++) {
    const [added, deleted, path] = (numstat[i] ?? '').split('\t');
    if (added === undefined || deleted === undefined || path === undefined) continue;
    // A rename or copy has an empty path here, followed by the old and the new name.
    const name = path === '' ? numstat[i + 2] : path;
    if (path === '') i += 2;
    if (added === '-' && deleted === '-' && name) binary.add(name);
  }
  return [...live].sort().map((path) => ({ path, binary: binary.has(path) }));
}

/** Hits in the lines a commit adds. */
function scanPatch(repo: string, sha: string, rules: readonly Rule[], short: string): Hit[] {
  const hits: Hit[] = [];
  const patch = git(repo, ['show', ...DIFF_ARGS, '-p', '-U0', sha]).toString('utf8');
  let file = '';
  let line = 0;
  // With -U0 every line inside a hunk starts with "+", "-" or "\", so "diff --git" and "@@" at the
  // start of a line are always headers. "+++ " names the file only between the two: inside a hunk it
  // is an added line whose text starts with "++ ", and it is searched like any other.
  let inHeader = false;
  for (const text of patch.split('\n')) {
    if (text.startsWith('diff --git ')) {
      inHeader = true;
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk) {
      inHeader = false;
      line = Number(hunk[1]);
      continue;
    }
    if (inHeader) {
      if (text.startsWith('+++ ')) file = text.slice(4).replace(/^b\//, '');
      continue;
    }
    if (!text.startsWith('+')) continue;
    for (const rule of matchRules(text.slice(1), rules)) hits.push({ rule, where: `commit ${short}, ${file}:${line}` });
    line++;
  }
  return hits;
}

/** Every hit in the commits of a range. */
export function checkRange(repo: string, range: ResolvedRange, rules: readonly Rule[]): Hit[] {
  const hits: Hit[] = [];
  for (const sha of range.commits) {
    const short = sha.slice(0, 12);
    const meta = git(repo, ['show', '-s', '--format=%an%x00%ae%x00%cn%x00%ce%x00%B', sha]).toString('utf8').split('\0');
    const [an = '', ae = '', cn = '', ce = '', message = ''] = meta;
    for (const rule of matchRules(`${an} <${ae}>`, rules)) hits.push({ rule, where: `commit ${short}, author` });
    for (const rule of matchRules(`${cn} <${ce}>`, rules)) hits.push({ rule, where: `commit ${short}, committer` });
    hits.push(...scanText(message, rules, (n) => `commit ${short}, message line ${n}`));
    for (const { path, binary } of changedPaths(repo, sha)) {
      for (const rule of matchRules(path, rules)) hits.push({ rule, where: `commit ${short}, file name ${path}` });
      if (binary) hits.push(...scanBinary(git(repo, ['cat-file', 'blob', `${sha}:${path}`]), rules, `commit ${short}, ${path}`));
    }
    hits.push(...scanPatch(repo, sha, rules, short));
  }
  return hits;
}

/** Every hit in a text file, such as a PR body. */
export function checkTextFile(path: string, rules: readonly Rule[]): Hit[] {
  let buf: Buffer;
  try {
    buf = readFileSync(path);
  } catch {
    throw new CheckError(`cannot read ${path}`);
  }
  if (buf.includes(0)) return scanBinary(buf, rules, path);
  return scanText(buf.toString('utf8'), rules, (n) => `${path}:${n}`);
}

interface Args {
  repo: string;
  range: string | null;
  texts: string[];
}

function parseArgs(argv: readonly string[]): Args {
  const args: Args = { repo: process.cwd(), range: null, texts: [] };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag !== '--repo' && flag !== '--range' && flag !== '--text') throw new CheckError(`unknown argument "${flag}"`);
    if (value === undefined) throw new CheckError(`${flag} needs a value`);
    if (flag === '--repo') args.repo = resolve(value);
    else if (flag === '--range') args.range = value;
    else args.texts.push(value);
    i++;
  }
  if (args.range === null && args.texts.length === 0) throw new CheckError('give --range <base>..<head>, --text <file>, or both');
  return args;
}

export function main(argv: readonly string[], out: (line: string) => void = (l) => console.error(l)): number {
  const say = (line: string): void => out(`simman-public-check: ${line}`);
  try {
    const args = parseArgs(argv);
    const rules = buildRules(readRuleInputs());
    const hits: Hit[] = [];
    const checked: string[] = [];
    if (args.range !== null) {
      const range = resolveRange(args.repo, args.range);
      hits.push(...checkRange(args.repo, range, rules));
      checked.push(`${range.commits.length} commit(s) in ${range.base}..${range.head}`);
    }
    for (const text of args.texts) {
      hits.push(...checkTextFile(text, rules));
      checked.push(`text file ${text}`);
    }
    if (hits.length > 0) {
      for (const hit of hits) say(`${hit.where}: ${hit.rule}`);
      say(`FAILED: ${hits.length} hit(s) in ${checked.join(', ')}. Send nothing.`);
      return 1;
    }
    say(`clean: ${checked.join(', ')}`);
    return 0;
  } catch (e) {
    if (!(e instanceof CheckError)) throw e;
    say(`could not run: ${e.message}`);
    say('Usage: simman-public-check.ts [--repo <SimMan worktree>] --range <base>..<head> | --text <file>');
    return 2;
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
