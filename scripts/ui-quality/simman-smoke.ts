// The SimMan smoke run of plan ui-quality-passes (contract C17; story proof-grade-home). Every SimMan story
// ends with "smoke run; the pin moves", and this script is exactly that procedure:
//
//   node --import tsx scripts/ui-quality/simman-smoke.ts --story <story id> --mode look|act \
//     --scenario <scenarios/ui-quality/...yaml> --simman <SimMan worktree> --candidate <40-hex SHA> \
//     (--device <WxH[@scale][,touch]> | --persona <persona file>) --out <folder under /pantheon/scratch/ariadne/ui-quality/> \
//     [--key-ref <vault entry>] [--state <state.json of a running instance>] [--index <capture index.json>] \
//     [--storage-state <file inside the instance>] [--keep-instance]
//     [--read-only] [--running-job <job id>] [--expect-blocked '<METHOD> <path>']... [--foreign-listener]
//     [--expect-usage]
//
// Run it through scripts/env.sh. The six steps, in order; any failure stops the run, ends its children, stops
// the instance it started and moves no pin:
//   0. Checks: the scenario passes the scenario lint (lintScenario, SEC MOD-4); a given --state or --index is
//      checked by the one instance check and the strict C5 index reader of instance.ts (mode, stub, data, markers,
//      the seed id at HEAD, the build, the committed seed index, content hash, root, liveness;
//      SEC MAJ-2); the worktree is at the candidate, clean but for node_modules/, with no SimMan config file
//      (SEC MOD-3); the pin may move to the candidate (checkPinMove: a descendant of the previous pin, or of
//      c7d8643 for the first; reachable from the remote integration branch after a fetch; package.json and
//      package-lock.json unchanged in version, dependencies, files, bin and scripts unless the story file
//      names the field under `simman_package_changes`). When the run will hold a key, the owner's answer on
//      the provider-side budget must be recorded (SEC MAJ-4).
//   1. `npm ci --ignore-scripts` with PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 in the worktree, the SHA-256 of
//      package-lock.json written to node_modules/.uiq-package-lock.sha256, then `npm test`, which must exit 0
//      and must have run and passed `judge canary: the key reaches no output` (SEC MAJ-3). Both run with an
//      allowlisted environment that holds no key.
//   2. A sandbox instance: `scripts/ui-sandbox.sh start --mode <mode>` (data `fixture`; `start` populates it),
//      unless --state names one; then the instance checks and its liveness.
//   3. The scenario runs: `simman run <scenario> --base-url <base_url> --device <d> --captures <dir> --json`
//      from an empty folder, with `--allow-origin <origin>` once per instance origin when the pinned SimMan's
//      usage text lists that flag (SEC MAJ-1), and `--read-only` when the usage lists it and the mode is
//      `look` (decision 8: look runs are read-only) or --read-only was given (which then requires the flag). Before simman-pr3-report-evidence `simman run` needs a key and
//      makes one hosted verify call per step other than `capture`, so the run holds the Gemini key, through
//      judge-session.ts's runChild (the only code that holds a key); this script never reads one.
//      From simman-pr3-report-evidence on (the usage lists --report and --skip-verify) the run also gets
//      `--report <session>/run-report.json --build-id <candidate>` and `--skip-verify` (native steps make no
//      model call; a `vision` step is still verified), and a scenario with no `vision` step runs with no key at
//      all. The run report (C5) is then the source of every step's page_origin; it must hold exactly C5's keys
//      (top level, `usage` when present, each step), every step image must be `<report name>.steps/NN.png`, and
//      it must name the candidate as simman_sha (checkRunReport).
//   4. It counts as succeeded when the exit code is 0, every step passed, every capture PNG exists, every
//      step's `page_origin` (required once the usage lists --report; read from the run report) is an instance
//      origin, a capture with `viewport: true` is exactly the device's viewport size and a full-page capture is
//      the device's width and at least its height (checkCaptureSize), the instance's
//      content hash still matches, and the text of each captured page holds none of /home/, the OS user name,
//      the host name, /pantheon/shared/ or a line of scenarios/ui-quality/page-text-deny.txt (SEC MOD-9; on a
//      hit its PNG is deleted). The PNGs and a capture index (C5, `data: fixture`) go to <out>/capture/.
//      With --index, judging smoke runs come later (simman-pr5-judge-stored-image); this version checks it.
//   5. The ledger: a `reserved` line (the scenario's worst-case calls x 4 attempts x max_cost_per_call_usd;
//      a vision step counts 10: 3 tap attempts of up to 3 grounding calls, and a verify; a native step counts 1,
//      or 0 under --skip-verify) before step 3, and its `settled` line of kind `smoke` after. From SimMan PR 4
//      on the run report carries `usage`: the settled line then holds those measured calls and tokens, priced
//      by ledger.ts (`estimated: false`), but only once every check has passed and only when they are
//      plausible (usageProblem: at least the calls the steps imply, at most the reservation's calls, tokens
//      when there are calls, at least 200 input tokens per call, a cost within the reservation), and the settle
//      comes after step 6's worktree check and the run record; implausible usage fails the run and settles the
//      whole reservation. Before PR 4 (no `usage`), when the model has no price, or on any refusal, the line is
//      estimated: the worst-case calls of the steps the report accounts for. The whole reservation stands when
//      the report is missing or does not account for every step. A run that holds no key appends only a
//      settled line with calls 0.
//   6. Only then scenarios/ui-quality/simman.pin is written: one line, the candidate SHA. The commit that adds
//      it moves the pin. Without --keep-instance the instance it started is stopped.
// Story options (simman-pr2-read-only):
//   --running-job <id>   (act only) After the step-2 checks passed (REAL-DATA marker, content hash), write
//                        <instance>/home/jobs/<id>.json: a running job with a heartbeat of now. Then hash the
//                        instance again leaving out exactly that file; it must equal content_sha256, or the
//                        run is refused before SimMan starts (SEC MAJ-2). After the run the file must still
//                        read state `running`.
//   --expect-blocked '<METHOD> <path>'  The report's `blocked` must hold that method on that path of base_url.
//   --foreign-listener   Open a listener on a free loopback port, write its port over __LISTENER_PORT__ in a
//                        scratch copy of the scenario and run the copy. The step whose goto names the
//                        listener must be in `blocked` and must not have acted, and the listener must count
//                        zero requests (SEC MAJ-1).
//   With --read-only on an act instance, the e2e stub's log (<instance>/stub.log) must hold no line: a write
//   that reached the server would have spawned the stub.
// Story option (simman-pr4-provider-shape-judge-role):
//   --expect-usage       The run report's `usage` must show at least one call and non-zero input and output
//                        tokens.
// Story options (simman-pr5-judge-stored-image):
//   --judge-persona <file>  After step 4 stores the images, judge the first viewport image with `simman judge`
//                        (C4's command line) as this persona, against scenarios/ui-quality/rubric.yaml, with the
//                        capture's view, page state `loaded`, its size, scroll stop 0 and condition light. The judge
//                        holds the Gemini key (through runChild); the run itself holds none (the scenario may have no
//                        `vision` step). The report (--report, and stdout) must hold exactly C4's keys, the values
//                        sent, and non-zero usage that is plausible (usageProblem, requests = calls + retries); its
//                        measured tokens settle the line. The reservation is --judge-asks x 4 calls.
//   --judge-asks <n>     Asks of that judgement (default 3, 1 to 5).
// Story option (simman-pr6-look-step):
//   --color-scheme light|dark  (repeatable) Run the scenario once per scheme, in this order, each with
//                        `--color-scheme <scheme>` (the pinned usage must list the flag), into
//                        captures/<scheme>/ and run-report-<scheme>.json. Every check of steps 3 and 4 holds for
//                        each run; the images go to <out>/capture/<scheme>/ with condition <scheme>. Only for a
//                        run that holds no key (no `vision` step, no --judge-persona).
//   A `look` step (do: { look: <name>, stops: [...] }) stores <captures>/<name>/<index>.png, one per stop: each
//   must exist, be exactly the device's viewport, and differ from the look's other images (a page that did not
//   scroll gives identical images), and the folder must hold nothing else. The scenario lint refuses a look that
//   names a rubric or a persona: a look run holds no key, and judging is done later on the stored images.
// Story option (simman-pr7-personas):
//   --persona <file>     In place of --device: `simman run` gets `--persona <a copy of the file>` and no --device, so
//                        the browser's device comes from the persona (C3). The pinned usage must list `--persona` for
//                        `run`. The persona must be a mapping with a device string that agrees with its `size` in the
//                        sizes table (C15); the size checks of step 4 use that device; and the run report's `device`
//                        must be the persona's device. [SEC MOD-4] A `storage_state` that is not null is resolved
//                        from the persona file's folder and must be a file inside the instance folder (else refused
//                        before SimMan starts); it is then passed as --storage-state, so SimMan reads exactly the
//                        checked path. A persona committed under scenarios/ui-quality/ is linted (storage_state null).
// Exit codes: as judge-session.ts (0 ok, 1 refused, 2 usage, 3 no unattended key, 4 failed, 6 key in output,
// 7 a sandbox process held a key, 128+n on a signal). Files: umask 077.
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import { hostname, userInfo } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { hostRoot } from '../../src/host-root.mjs';
import {
  asksWithScore, checkIndex, checkJudgeReport, checkOwnerDecision, checkState, checkStorageStatePath, checkWorktree, closeSession, envWithoutKeys, EXIT,
  installSignalHandlers, instanceHash, LOCK_HASH_REL, openSession, PIN_REL, productionDeps, readChildJson, Refusal, resolveKey, runChild, sha256, track,
  writeSessionJson, disableOwnCoreDumps,
  type Deps, type InstanceState, type Session,
} from './judge-session.ts';
import { ATTEMPTS, isNoCallStory, noCallWords, LedgerError, measuredUsd, newSessionId, ONE_RUN_STORIES, oneRunWords, priceOf, readLimits, reserve, settle, usageProblem } from './ledger.ts';
import { loadSizes, ManifestError, readYaml, readYamlOnce, type SizesTable } from './manifest.ts';

/** The base of the integration branch, the "previous pin" of the first pin. */
export const BASE_SHA = 'c7d86435ec949136a93054720089c6fa9eb37c0f';
export const CANARY_TEST = 'judge canary: the key reaches no output';
export const DENY_REL = 'scenarios/ui-quality/page-text-deny.txt';
export const SCENARIO_DIR_REL = 'scenarios/ui-quality';
/** Files allowed a `vision` step (fixed here so later stories need not edit the lint). */
export const VISION_ALLOWED = [
  'scenarios/ui-quality/smoke/simman-pr4-provider-shape-judge-role.yaml',
  'scenarios/ui-quality/act/measure.yaml',
  'scenarios/ui-quality/act/queue.yaml',
  'scenarios/ui-quality/act/priorities.yaml',
  'scenarios/ui-quality/act/accept.yaml',
  'scenarios/ui-quality/act/reject.yaml',
];
/** The one file allowed a `goto` with an absolute URL (its foreign-origin step tests the allowlist). */
export const GOTO_URL_ALLOWED = ['scenarios/ui-quality/smoke/simman-pr2-read-only.yaml'];
/**
 * The first pin whose `simman run` has --read-only and --allow-origin (SimMan PR 2). A candidate that
 * descends from it must list both in its usage text before a look run or a keyed run starts.
 */
export const CONFINED_SINCE = '209273ca4f943c54b8bd9f7f492bf6dec1072a75';
const PACKAGE_FIELDS = ['version', 'dependencies', 'files', 'bin', 'scripts'] as const;

export interface SmokeDeps extends Deps { remote: string; integrationBranch: string; baseSha: string; confinedSince: string }

export function productionSmokeDeps(): SmokeDeps {
  const d = productionDeps();
  return { ...d, say: (l) => process.stderr.write(`simman-smoke: ${l}\n`), remote: 'origin', integrationBranch: 'integration/judge', baseSha: BASE_SHA, confinedSince: CONFINED_SINCE };
}

// ------------------------------------------------------------------------------------------ the scenario lint

export interface LintFault { file: string; rule: string; where: string }

/** [SEC MOD-4] Lint one parsed scenario-folder YAML document; `rel` is its path from the repository root. */
export function lintScenario(rel: string, doc: unknown): LintFault[] {
  const faults: LintFault[] = [];
  const add = (rule: string, where: string): void => {
    faults.push({ file: rel, rule, where });
  };
  const walk = (v: unknown, where: string): void => {
    if (typeof v === 'string') {
      if (v.includes('{{waitFile:')) add('wait-file', where);
      return;
    }
    if (Array.isArray(v)) {
      v.forEach((x, i) => walk(x, `${where}[${i}]`));
      return;
    }
    if (v === null || typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      const at = `${where}.${k}`;
      if (k === 'baseUrl') add('base-url', at);
      if ((k === 'storage_state' || k === 'storageState') && x !== null) add('storage-state', at);
      if (k === 'vision' && !VISION_ALLOWED.includes(rel)) add('vision-step', at);
      // A look in a scenario-folder file only stores: it holds no key and reads no host file (simman-pr6-look-step).
      if (k === 'look' && ['rubric', 'persona'].some((j) => Object.hasOwn(v as object, j))) add('look-judge', at);
      if (k === 'goto' && !GOTO_URL_ALLOWED.includes(rel)) {
        const isUrl = (typeof x === 'string' && /^[a-z][a-z0-9+.-]*:/i.test(x.trim()))
          || (x !== null && typeof x === 'object' && Object.hasOwn(x as object, 'url'));
        if (isUrl) add('goto-url', at);
      }
      walk(x, at);
    }
  };
  walk(doc, '$');
  return faults;
}

/** The pattern of a script that starts SimMan's plan synthesizer (assembled so this file does not match it). */
const SYNTH = ['synth', 'esize'].join('');
export function lintScript(rel: string, text: string): LintFault[] {
  const quoted = new RegExp(`['"\`]${SYNTH}['"\`]`);
  const shell = new RegExp(`simman\\S*\\s+${SYNTH}\\b`);
  return quoted.test(text) || shell.test(text) ? [{ file: rel, rule: SYNTH, where: 'text' }] : [];
}

/** Every YAML file under `dir`, with paths relative to `root`. */
export function yamlFiles(root: string, dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.ya?ml$/.test(n)) out.push(relative(root, p));
    }
  };
  if (existsSync(dir)) walk(dir);
  return out.sort();
}

/** Lint the whole scenario folder and every script under scripts/ui-quality/ of `root`. */
export function lintAll(root: string): LintFault[] {
  const faults: LintFault[] = [];
  for (const rel of yamlFiles(root, join(root, SCENARIO_DIR_REL))) faults.push(...lintScenario(rel, readYaml(join(root, rel))));
  const sdir = join(root, 'scripts', 'ui-quality');
  if (existsSync(sdir)) {
    for (const n of readdirSync(sdir).sort()) {
      const p = join(sdir, n);
      if (statSync(p).isFile()) faults.push(...lintScript(relative(root, p), readFileSync(p, 'utf8')));
    }
  }
  return faults;
}

// ------------------------------------------------------------------------------------------ page text

/** The text of an HTML page: scripts, styles and tags removed, common entities decoded. */
export function pageText(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

/** The deny strings: the fixed four, plus each non-blank, non-# line of the deny file. */
export function denyStrings(repoRoot: string): string[] {
  const fixed = ['/home/', userInfo().username, hostname(), '/pantheon/shared/'];
  // The real host root's shared folder too, when the root is not /pantheon (the literal above stays: it is the dragon path).
  const sharedDir = `${hostRoot()}/shared/`;
  if (!fixed.includes(sharedDir)) fixed.push(sharedDir);
  const f = join(repoRoot, DENY_REL);
  const lines = existsSync(f) ? readFileSync(f, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l.length > 0 && !l.startsWith('#')) : [];
  return [...new Set([...fixed, ...lines])].filter((s) => s.length > 0);
}

/** [SEC MOD-9] Which deny strings the page's text holds (compared without regard to case). */
export function deniedIn(text: string, deny: readonly string[]): string[] {
  const t = text.toLowerCase();
  return deny.filter((d) => t.includes(d.toLowerCase()));
}

function getText(url: string): Promise<{ status: number; body: string }> {
  return new Promise((res, rej) => {
    const req = request(url, { method: 'GET', timeout: 30_000 }, (r) => {
      const chunks: Buffer[] = [];
      r.on('data', (d: Buffer) => chunks.push(d));
      r.on('end', () => res({ status: r.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', rej);
    req.end();
  });
}

/** Fetch a page and return the deny strings its text holds. */
/** Named entities decoded before the deny rule matches (the numeric forms are decoded generically). */
const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', shy: '\u00ad', zwsp: '\u200b', zwj: '\u200d', zwnj: '\u200c',
  sol: '/', bsol: '\\', period: '.', colon: ':', lowbar: '_', hyphen: '-', dash: '-', equals: '=', commat: '@', num: '#',
};
/** Text decoded of HTML entities: numeric (&#47; &#x2F;) and the named ones above; an unknown name is left as is. */
export function decodeEntities(t: string): string {
  return t.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    return NAMED_ENTITIES[e.toLowerCase()] ?? m;
  });
}
/** Format and invisible characters (soft hyphen, zero-width, bidi and tag characters, fillers), removed before matching. */
const INVISIBLE_RE = /[\p{Cf}\u034f\u115f\u1160\u3164\uffa0\u2800\ufe00-\ufe0f\u{e0100}-\u{e01ef}]/gu;
/** Key shapes refused in page text whatever the deny file says (named by prefix, never by value). */
export const KEY_SHAPES: readonly { name: string; re: RegExp }[] = [
  { name: 'key shape sk-ant-', re: /sk-ant-[A-Za-z0-9_-]{8,}/ },
  { name: 'key shape sk-proj-', re: /sk-proj-[A-Za-z0-9_-]{8,}/ },
  { name: 'key shape sk-', re: /\bsk-[A-Za-z0-9]{20,}/ },
  { name: 'key shape AIza', re: /AIza[0-9A-Za-z_-]{20,}/ },
  { name: 'key shape ghp_', re: /ghp_[A-Za-z0-9]{20,}/ },
  { name: 'key shape github_pat_', re: /github_pat_[A-Za-z0-9_]{20,}/ },
  { name: 'key shape npm_', re: /npm_[A-Za-z0-9]{20,}/ },
  { name: 'key shape PEM', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
];
/** Attributes whose values a page shows (or a reader announces): read by the deny rule as text. */
const SHOWN_ATTRS_RE = /\s(?:value|placeholder|alt|title|aria-label|content|label)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
/** Inline style attributes (CSS ::before/::after content and url() can show text). */
const STYLE_ATTR_RE = /\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;

/**
 * [SEC MOD-9, capture-route-views review finding 4] The deny hits of a plain text: the deny strings (without regard
 * to case) and the key shapes, on the text as given and with its format and invisible characters removed.
 */
export function textDenyHits(text: string, deny: readonly string[]): string[] {
  const forms = [...new Set([text, text.replace(INVISIBLE_RE, '')])];
  const hits = new Set<string>();
  for (const f of forms) {
    for (const d of deniedIn(f, deny)) hits.add(d);
    for (const k of KEY_SHAPES) if (k.re.test(f)) hits.add(k.name);
  }
  return [...hits];
}

/**
 * [SEC MOD-9, capture-route-views review finding 4] The deny hits of a page's HTML. Scripts are dropped (their text
 * is not shown); HTML comments are dropped (React's <!-- --> between text parts); the text is read twice, with tags
 * removed as '' (so a value split across elements or comments reads whole) and as ' '; the values of the attributes
 * a page shows (value, placeholder, alt, title, aria-label, content, label), inline style attributes and <style>
 * content are read too; entities are decoded and format and invisible characters removed before matching. Style text
 * is read a second time with its CSS escapes decoded, and every data:image/svg+xml URL (percent-encoded or base64, in
 * an attribute or a CSS url()) is decoded and read as HTML by this same rule, two levels deep (a third level is a
 * hit) [capture-route-views review finding 9]. Only the server's HTML is read: text a page fetches after it loads is
 * not checked.
 */
export function pageDenyHits(html: string, deny: readonly string[], depth = 0): string[] {
  const noScript = html.replace(/<script\b[\s\S]*?<\/script\s*>/gi, ' ').replace(/<!--[\s\S]*?(?:-->|$)/g, '');
  const attrs: string[] = [];
  for (const m of noScript.matchAll(SHOWN_ATTRS_RE)) attrs.push(m[1] ?? m[2] ?? m[3] ?? '');
  const styleTexts: string[] = [];
  for (const m of noScript.matchAll(STYLE_ATTR_RE)) styleTexts.push(m[1] ?? m[2] ?? '');
  for (const m of noScript.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) styleTexts.push(m[1] ?? '');
  const body = noScript.replace(/<style\b[\s\S]*?<\/style\s*>/gi, ' ');
  // [capture-route-views review finding 9] style text is read with its CSS escapes decoded too ('\2F home', '\6D').
  const styles = styleTexts.map(decodeEntities).flatMap((t) => [t, decodeCssEscapes(t)]);
  const texts = [
    body.replace(/<[^>]*>/g, ''),
    body.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' '),
    ...attrs,
  ].map(decodeEntities);
  const hits = new Set<string>();
  for (const t of [...texts, ...styles]) for (const h of textDenyHits(t, deny)) hits.add(h);
  // [finding 9] text an SVG data: URL draws (src, href, srcset, CSS url()): decoded and read as HTML, two levels deep.
  for (const svg of svgDataUrls([decodeEntities(noScript), ...styles])) {
    if (depth >= 2) {
      hits.add('svg data: URL nested too deep');
      break;
    }
    for (const h of pageDenyHits(svg, deny, depth + 1)) hits.add(h);
  }
  return [...hits];
}

/** CSS escapes decoded: `\` + 1 to 6 hex digits (+ one optional white space) is that code point; `\` + another character is that character; `\` + a newline is nothing. */
export function decodeCssEscapes(t: string): string {
  return t.replace(/\\(?:([0-9a-fA-F]{1,6})(?:\r\n|[ \t\r\n\f])?|(\r\n|[\n\r\f])|([\s\S]))/g, (_m, hex: string | undefined, nl: string | undefined, ch: string | undefined) => {
    if (hex !== undefined) {
      const n = parseInt(hex, 16);
      return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '�';
    }
    return nl !== undefined ? '' : (ch ?? '');
  });
}

/** Percent-decoding that never throws: each %XX run decoded as UTF-8 where it can be, left as is where not. */
function percentDecode(s: string): string {
  return s.replace(/(?:%[0-9a-fA-F]{2})+/g, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return Buffer.from(run.split('%').slice(1).map((h) => parseInt(h, 16))).toString('latin1');
    }
  });
}

/**
 * The documents of every data:image/svg+xml URL in the texts (percent-encoded or base64), decoded. The URL's data
 * runs to the quote that opened it, to the `)` of an unquoted CSS url(, or else to white space, a quote or `<>)`:
 * an unencoded SVG inside a quoted attribute holds `<` and the other quote.
 */
export function svgDataUrls(texts: readonly string[]): string[] {
  const out: string[] = [];
  const re = /(["']|url\(\s*)?data:\s*image\/svg\+xml((?:\s*;\s*[a-z0-9=._+-]+)*)\s*,/gi;
  for (const t of texts) {
    for (const m of t.matchAll(re)) {
      const opener = (m[1] ?? '').trim();
      const from = (m.index ?? 0) + m[0].length;
      let end: number;
      if (opener === '"' || opener === "'") end = t.indexOf(opener, from);
      else if (opener.startsWith('url(')) end = t.indexOf(')', from);
      else end = from + (t.slice(from).match(/^[^"'\s)<>]*/)?.[0].length ?? 0);
      const data = t.slice(from, end < 0 ? t.length : end);
      const params = (m[2] ?? '').toLowerCase();
      out.push(/;\s*base64/.test(params) ? Buffer.from(percentDecode(data).replace(/\s+/g, ''), 'base64').toString('utf8') : percentDecode(data));
    }
  }
  return out;
}

export async function pageTextCheck(url: string, deny: readonly string[]): Promise<string[]> {
  const r = await getText(url);
  if (r.status !== 200) return [`HTTP ${r.status}`];
  return pageDenyHits(r.body, deny);
}

// ------------------------------------------------------------------------------------------ the pin

function git(dir: string, args: string[]): string {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: '/usr/bin:/bin' } });
}
function gitOk(dir: string, args: string[]): boolean {
  return spawnSync('git', ['-C', dir, ...args], { stdio: 'ignore', env: { PATH: '/usr/bin:/bin' } }).status === 0;
}
function jsonAt(dir: string, sha: string, file: string): Record<string, unknown> | null {
  try {
    return JSON.parse(git(dir, ['show', `${sha}:${file}`])) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** The fields a story file names under `simman_package_changes: [a, b]` (one line), or none. */
export function allowedPackageChanges(repoRoot: string, story: string): string[] {
  const f = join(repoRoot, '.pHive', 'epics', 'ui-quality-passes', 'stories', `${story}.yaml`);
  if (!existsSync(f)) return [];
  const m = readFileSync(f, 'utf8').match(/^simman_package_changes:\s*\[([^\]]*)\]\s*$/m);
  return m?.[1] ? m[1].split(',').map((x) => x.trim()).filter(Boolean) : [];
}

export interface PinMove { worktree: string; candidate: string; previous: string; remote: string; branch: string; base: string; allowed: readonly string[] }

/** [SEC MOD-3] May the pin move to `candidate`? Throws a Refusal when not. */
export function checkPinMove(o: PinMove): void {
  if (!/^[0-9a-f]{40}$/.test(o.candidate)) throw new Refusal('bad-candidate', 'the candidate is not a 40-character SHA');
  if (!gitOk(o.worktree, ['fetch', '--quiet', o.remote, `+refs/heads/${o.branch}:refs/remotes/${o.remote}/${o.branch}`])) {
    throw new Refusal('fetch-failed', `git fetch of ${o.branch} from ${o.remote} failed`);
  }
  if (!gitOk(o.worktree, ['merge-base', '--is-ancestor', o.previous, o.candidate])) {
    throw new Refusal('pin-not-descendant', `${o.candidate.slice(0, 12)} is not a descendant of the previous pin ${o.previous.slice(0, 12)}`);
  }
  if (!gitOk(o.worktree, ['merge-base', '--is-ancestor', o.candidate, `refs/remotes/${o.remote}/${o.branch}`])) {
    throw new Refusal('pin-not-on-remote', `${o.candidate.slice(0, 12)} is not reachable from ${o.remote}/${o.branch}`);
  }
  const changed: string[] = [];
  const pa = jsonAt(o.worktree, o.base, 'package.json');
  const pb = jsonAt(o.worktree, o.candidate, 'package.json');
  if (pa === null || pb === null) throw new Refusal('package-changed', 'package.json is unreadable at the base or the candidate');
  for (const k of PACKAGE_FIELDS) if (JSON.stringify(pa[k]) !== JSON.stringify(pb[k])) changed.push(`package.json ${k}`);
  const la = jsonAt(o.worktree, o.base, 'package-lock.json');
  const lb = jsonAt(o.worktree, o.candidate, 'package-lock.json');
  const root = (l: Record<string, unknown> | null): Record<string, unknown> => ((l?.packages as Record<string, unknown> | undefined)?.[''] ?? {}) as Record<string, unknown>;
  if (JSON.stringify(la?.version) !== JSON.stringify(lb?.version)) changed.push('package-lock.json version');
  for (const k of ['version', 'dependencies', 'bin'] as const) if (JSON.stringify(root(la)[k]) !== JSON.stringify(root(lb)[k])) changed.push(`package-lock.json ${k}`);
  const field = (c: string): string => c.split(' ')[1] ?? c;
  const refused = changed.filter((c) => !o.allowed.includes(field(c)));
  if (refused.length > 0) throw new Refusal('package-changed', `since ${o.base.slice(0, 12)}: ${refused.join(', ')} changed and the story does not name it`);
}

// ------------------------------------------------------------------------------------------ the run report

/** Origins of an instance: base_url and the non-null viewer, guide and guide host URLs. */
export function instanceOrigins(st: Pick<InstanceState, 'base_url' | 'viewer_url' | 'guide_url' | 'guide_host_url'>): string[] {
  return [...new Set([st.base_url, st.viewer_url, st.guide_url, st.guide_host_url].filter((u): u is string => typeof u === 'string').map((u) => new URL(u).origin))];
}

/** [SEC MAJ-1] Every step's page_origin is an instance origin; a missing field only while `required` is false. */
export function checkPageOrigins(report: Record<string, unknown>, origins: readonly string[], required: boolean): void {
  const steps = Array.isArray(report.steps) ? (report.steps as Record<string, unknown>[]) : [];
  for (const [i, st] of steps.entries()) {
    if (!Object.hasOwn(st ?? {}, 'page_origin')) {
      if (required) throw new Refusal('page-origin-missing', `step ${i} of the run report has no page_origin`, EXIT.failed);
      continue;
    }
    // The value is never repeated: it came from the child and could hold anything.
    if (!origins.includes(String(st.page_origin))) throw new Refusal('foreign-origin', `the field steps[${i}].page_origin of the run report is not an instance origin`, EXIT.failed);
  }
}

/**
 * The `simman run` argv for an instance (allowlist flags only when the pinned usage lists the flag;
 * `--read-only` when `readOnly` is true, which the caller decides from the usage and the mode).
 */
export function runArgs(o: {
  scenario: string; st: InstanceState; device: string; captures: string; usage: string; storageState: string | null; readOnly?: boolean;
  report?: { file: string; buildId: string } | null; skipVerify?: boolean; colorScheme?: string | null; persona?: string | null;
}): string[] {
  // [simman-pr7-personas] With a persona the device comes from it: no --device.
  const args = o.persona != null
    ? ['run', o.scenario, '--base-url', o.st.base_url, '--persona', o.persona, '--captures', o.captures, '--json']
    : ['run', o.scenario, '--base-url', o.st.base_url, '--device', o.device, '--captures', o.captures, '--json'];
  if (o.storageState !== null) args.push('--storage-state', o.storageState);
  if (o.readOnly === true) args.push('--read-only');
  if (/--allow-origin\b/.test(o.usage)) for (const origin of instanceOrigins(o.st)) args.push('--allow-origin', origin);
  if (o.report != null && /--report\b/.test(o.usage)) args.push('--report', o.report.file, '--build-id', o.report.buildId);
  if (o.skipVerify === true) args.push('--skip-verify');
  if (o.colorScheme != null) args.push('--color-scheme', o.colorScheme);
  return args;
}

/** [C5] The run report's top-level keys (`usage` is optional), its `usage` keys and each step's keys. */
export const RUN_REPORT_KEYS = ['schema', 'scenario', 'result', 'simman_sha', 'models', 'device', 'read_only', 'skip_verify', 'steps'] as const;
export const RUN_REPORT_USAGE_KEYS = ['calls', 'input_tokens', 'output_tokens'] as const;
export const RUN_REPORT_STEP_KEYS = ['action', 'result', 'basis', 'screenshot', 'page_origin', 'console', 'page_errors', 'failed_requests', 'blocked', 'timing_ms'] as const;

const isPlain = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const sameKeys = (o: Record<string, unknown>, keys: readonly string[]): boolean => {
  const got = Object.keys(o).sort();
  const want = [...keys].sort();
  return got.length === want.length && got.every((k, i) => k === want[i]);
};
const escapeRe = (t: string): string => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * [C5] The run report: schema 1 with exactly C5's keys (a reader rejects a key it does not know: the top level,
 * `usage` when present, which holds whole-number calls and tokens, and each step), every step's screenshot null
 * or `<reportName>.steps/NN.png`, the candidate as simman_sha, and a passing result. Messages name a field,
 * never a value or an unknown key's name: both came from the child.
 */
export function checkRunReport(report: Record<string, unknown> | null, candidate: string, reportName = 'run-report.json'): Record<string, unknown> {
  const bad = (what: string): Refusal => new Refusal('bad-run-report', what, EXIT.failed);
  if (report === null || report.schema !== 1) throw bad('the run report is missing, unreadable or not schema 1');
  if (!sameKeys(Object.fromEntries(Object.entries(report).filter(([k]) => k !== 'usage')), RUN_REPORT_KEYS)) {
    throw bad('the top level of the run report does not hold exactly the keys C5 names');
  }
  if (Object.hasOwn(report, 'usage')) {
    const u = report.usage;
    if (!isPlain(u) || !sameKeys(u, RUN_REPORT_USAGE_KEYS) || RUN_REPORT_USAGE_KEYS.some((k) => !Number.isInteger(u[k]) || (u[k] as number) < 0)) {
      throw bad('the field usage of the run report is not { calls, input_tokens, output_tokens } of whole numbers');
    }
  }
  if (!isPlain(report.models) || Object.values(report.models).some((v) => typeof v !== 'string')) throw bad('the field models of the run report is not a map of model names');
  if (!Array.isArray(report.steps)) throw bad('the field steps of the run report is not a list');
  const shot = new RegExp(`^${escapeRe(reportName)}\\.steps/\\d{2,}\\.png$`);
  for (const [i, st] of (report.steps as unknown[]).entries()) {
    if (!isPlain(st) || !sameKeys(st, RUN_REPORT_STEP_KEYS)) throw bad(`steps[${i}] of the run report does not hold exactly the keys C5 names`);
    if (st.screenshot !== null && !(typeof st.screenshot === 'string' && shot.test(st.screenshot))) throw bad(`the field steps[${i}].screenshot of the run report is not <report>.steps/NN.png`);
  }
  if (report.simman_sha !== candidate) throw bad('the field simman_sha of the run report is not the candidate');
  if (report.result !== 'pass') throw new Refusal('run-failed', 'the field result of the run report is not pass', EXIT.failed);
  return report;
}

/** The run report's usage, once checkRunReport passed, or null when it has none. */
export function reportUsage(report: Record<string, unknown>): { calls: number; input_tokens: number; output_tokens: number } | null {
  const u = report.usage;
  return isPlain(u) ? { calls: u.calls as number, input_tokens: u.input_tokens as number, output_tokens: u.output_tokens as number } : null;
}

/** [--expect-usage] The run report shows at least one call and non-zero input and output tokens. */
export function checkUsage(report: Record<string, unknown>): void {
  const u = reportUsage(report);
  if (u === null || u.calls < 1 || u.input_tokens < 1 || u.output_tokens < 1) {
    throw new Refusal('no-usage', 'the field usage of the run report does not show a call with input and output tokens', EXIT.failed);
  }
}

/**
 * The fewest model calls a run of these steps makes: a vision step at least one grounding call and its verify;
 * a native step but capture one verify, or none under --skip-verify.
 */
export function impliedCalls(steps: readonly Step[], skipVerify = false): number {
  return steps.reduce((n, s) => n + (s.act === 'vision' ? 2 : s.act === 'capture' || s.act === 'look' || skipVerify ? 0 : 1), 0);
}

// usageProblem and MIN_INPUT_TOKENS_PER_CALL live in ledger.ts, shared with judge-session.ts (simman-pr5 review 1).
export { MIN_INPUT_TOKENS_PER_CALL, usageProblem } from './ledger.ts';

/**
 * The model whose price settles a measured smoke line: the run report's grounding and verify model when they
 * are the same and ledger.ts has its price, else null (the line is then estimated).
 */
export function measuredModel(report: Record<string, unknown>): string | null {
  const m = isPlain(report.models) ? report.models : {};
  const g = m.grounding;
  return typeof g === 'string' && g === m.verify && priceOf(g, 0, 0) !== null ? g : null;
}

/** The width, height and scale of a `WxH[@scale][,touch]` device. */
export function deviceSize(device: string): { width: number; height: number; scale: number } | null {
  const m = /^(\d+)x(\d+)(?:@(\d+(?:\.\d+)?))?(,touch)?$/.exec(device);
  return m ? { width: Number(m[1]), height: Number(m[2]), scale: Number(m[3] ?? 1) } : null;
}

/** `WxH[@scale][,touch]` as SimMan's run report writes it (the scale only when it is not 1), or null. */
export function deviceText(device: string): string | null {
  const m = /^(\d+)x(\d+)(?:@(\d+(?:\.\d+)?))?(,touch)?$/.exec(device);
  if (!m) return null;
  const scale = Number(m[3] ?? 1);
  return `${Number(m[1])}x${Number(m[2])}${scale !== 1 ? `@${scale}` : ''}${m[4] ?? ''}`;
}

/** The usage text of a SimMan whose `run` takes --persona (simman-pr7-personas) lists it as a run option. */
export const RUN_PERSONA_USAGE_RE = /--persona <file>\s+\(run\)/;

export interface RunPersona { bytes: Buffer; id: string; device: string; size: string; storageState: string | null }

/** The id of the size in `sizes` that `device` is exactly (width, height, scale and touch), or null. */
export function sizeIdIn(sizes: SizesTable, device: string): string | null {
  const m = /^(\d+)x(\d+)(?:@(\d+(?:\.\d+)?))?(,touch)?$/.exec(device);
  if (!m) return null;
  for (const [id, sz] of Object.entries(sizes)) {
    if (sz.width === Number(m[1]) && sz.height === Number(m[2]) && sz.scale === Number(m[3] ?? 1) && sz.touch === Boolean(m[4])) return id;
  }
  return null;
}

/**
 * [simman-pr7-personas] The run's persona, read ONCE (simman-pr7 review 1): readYamlOnce opens the file without
 * following a link, refuses anything but a regular file (a FIFO or /dev/zero is never read) and reads at most the
 * module's size cap. Everything below is checked on that one document, and `bytes` (exactly the bytes parsed) is what
 * the run is handed as its private copy, so a file rewritten meanwhile changes nothing.
 *   - `lintRel`: the persona's path from the repository root when it is inside the repository (then it is linted as a
 *     scenario-folder file: SEC MOD-4, storage_state null), else null.
 *   - a mapping with an id; `size` an id of the sizes table (C15; null, absent or unknown is refused) and `device` a
 *     device string that is exactly that size (simman-pr7 review 2);
 *   - `storage_state` null or a path, resolved from the persona file's folder (checked against the instance later).
 * Messages name a field, never a value.
 */
export function readRunPersona(file: string, o: { sizes: SizesTable; lintRel: string | null }): RunPersona {
  const bad = (what: string): Refusal => new Refusal('bad-persona', `the persona ${basename(file)}: ${what}`, EXIT.usage);
  let once: { bytes: Buffer; doc: unknown };
  try {
    once = readYamlOnce(file, { noFollow: true });
  } catch (e) {
    throw bad(e instanceof ManifestError ? e.message : 'cannot be read');
  }
  const { bytes, doc } = once;
  if (o.lintRel !== null) {
    const pf = lintScenario(o.lintRel, doc);
    if (pf.length > 0) throw new Refusal('scenario-lint', `${o.lintRel}: ${pf.map((f) => `${f.rule} at ${f.where}`).join('; ')}`);
  }
  if (!isPlain(doc)) throw bad('not a mapping');
  if (typeof doc.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(doc.id)) throw bad('the field id is not a persona id');
  if (typeof doc.device !== 'string' || deviceText(doc.device) === null) throw bad('the field device is not a device string (a run with --persona takes its device from it)');
  if (typeof doc.size !== 'string' || !Object.hasOwn(o.sizes, doc.size)) throw bad('the field size is not a size id of the sizes table');
  if (sizeIdIn(o.sizes, doc.device) !== doc.size) throw bad('the field device is not the size the field size names in the sizes table');
  const st = doc.storage_state;
  if (st !== undefined && st !== null && (typeof st !== 'string' || st.trim() === '')) throw bad('the field storage_state is not null or a path');
  const storageState = typeof st === 'string' ? resolve(dirname(file), st) : null;
  return { bytes: Buffer.from(bytes), id: doc.id, device: doc.device, size: doc.size, storageState };
}

/** The pixel size in a PNG's header. */
export function pngSize(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24 || buf.toString('hex', 0, 8) !== '89504e470d0a1a0a') return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

/**
 * [C5] A viewport capture is exactly the device's viewport in pixels; a full-page capture is the device's
 * width and at least its height. Refuses otherwise.
 */
export function checkCaptureSize(png: Buffer, kind: 'viewport' | 'full', device: string, name: string): void {
  const d = deviceSize(device);
  const got = pngSize(png);
  if (d === null || got === null) throw new Refusal('capture-size', `the capture ${name}.png or the device size cannot be read`, EXIT.failed);
  const w = Math.round(d.width * d.scale);
  const h = Math.round(d.height * d.scale);
  const ok = kind === 'viewport' ? got.width === w && got.height === h : got.width === w && got.height >= h;
  if (!ok) throw new Refusal('capture-size', `the ${kind} capture ${name}.png is ${got.width}x${got.height}, not ${kind === 'viewport' ? `${w}x${h}` : `${w} wide and at least ${h} tall`}`, EXIT.failed);
}

interface Step { act: string; path: string | null; name: string | null; viewport?: boolean; stops?: number }
/** The acts of a scenario's steps (from `do`), with goto paths, capture and look names, and a look's stop count. */
export function scenarioSteps(doc: unknown): Step[] {
  const steps = (doc as { steps?: unknown })?.steps;
  if (!Array.isArray(steps)) throw new Refusal('bad-scenario', 'the scenario has no steps');
  return steps.map((s) => {
    const d = ((s as { do?: unknown })?.do ?? {}) as Record<string, unknown>;
    const act = Object.keys(d).find((k) => ['fill', 'tapRole', 'tapText', 'goto', 'wait', 'vision', 'capture', 'look'].includes(k)) ?? 'vision';
    const v = d[act];
    return {
      act,
      path: act === 'goto' && typeof v === 'string' ? v : null,
      name: act === 'capture' || act === 'look' ? (typeof v === 'string' ? v : String((v as { name?: unknown })?.name ?? '')) : null,
      ...(act === 'capture' ? { viewport: d.viewport === true } : {}),
      ...(act === 'look' ? { stops: Array.isArray(d.stops) ? d.stops.length : 0 } : {}),
    };
  });
}

/**
 * [simman-pr6-look-step] The images of one look: <captures>/<name>/0.png to <stops - 1>.png, and nothing else in
 * that folder; with more than one stop, no two alike (identical images mean the page did not scroll). Returns the
 * files in stop order. Messages name a file, never its content.
 */
export function checkLookImages(captures: string, name: string, stops: number): string[] {
  const dir = join(captures, name);
  const want = Array.from({ length: stops }, (_, k) => `${k}.png`);
  let got: string[] = [];
  try {
    got = readdirSync(dir).sort();
  } catch {
    throw new Refusal('no-capture', `the look ${name} stored no folder of images`, EXIT.failed);
  }
  if (stops < 1 || got.length !== want.length || ![...want].sort().every((n, i) => n === got[i])) {
    throw new Refusal('look-images', `the look ${name} stored ${got.length} file(s), not exactly ${want.join(', ')}`, EXIT.failed);
  }
  const files = want.map((n) => join(dir, n));
  const hashes = files.map((f) => sha256(readFileSync(f)));
  if (new Set(hashes).size !== hashes.length) throw new Refusal('look-not-scrolled', `two images of the look ${name} are identical: the page did not move between stops`, EXIT.failed);
  return files;
}

/**
 * Model calls a step can make at this SimMan, at the worst case: `capture` none; every other native step one
 * hosted verify; a `vision` step up to 3 tap attempts (flow-runner.mjs visionTap, retryLimit 3), each with up
 * to 3 grounding calls (viewport, full page, re-ground), plus its verify: 10.
 */
export const VISION_STEP_CALLS = 3 * 3 + 1;
/** A native step's worst case is one verify, or none under --skip-verify. */
// A look is judged by its files, never verified, and the lint refuses one that judges: no call.
const callsOfAct = (act: string, skipVerify = false): number => (act === 'capture' || act === 'look' ? 0 : act === 'vision' ? VISION_STEP_CALLS : skipVerify ? 0 : 1);
export const callsOf = (steps: readonly Step[], skipVerify = false): number => steps.reduce((n, s) => n + callsOfAct(s.act, skipVerify), 0);

/**
 * [review fix 3] The calls a run report accounts for, at the worst case per step, or null when the report
 * does not account for every step (missing, a fatal entry, fewer steps than the scenario): the caller then
 * settles at the reservation's worst case.
 */
export function reportCalls(report: Record<string, unknown> | null, steps: readonly Step[], skipVerify = false): number | null {
  const rs = report && Array.isArray(report.steps) ? (report.steps as Record<string, unknown>[]) : null;
  if (!rs || rs.length !== steps.length || rs.some((r) => r === null || typeof r !== 'object' || Object.hasOwn(r, 'fatal'))) return null;
  return rs.reduce((n, r, i) => n + (r.how === 'vision' ? VISION_STEP_CALLS : callsOfAct(steps[i]?.act ?? 'vision', skipVerify)), 0);
}

// ------------------------------------------------------------------------------------------ story checks

export const LISTENER_PLACEHOLDER = '__LISTENER_PORT__';
export const JOB_ID_RE = /^\d{8}T\d{6}Z-[a-z0-9]{4}$/;

/** `home/jobs/<id>.json`, the one path a running-job smoke run may add to an instance (SEC MAJ-2). */
export const jobFileRel = (id: string): string => `home/jobs/${id}.json`;

/** A running job with a heartbeat of `now` (C16 `clock: restamped`), in the JobStatus shape of src/jobs.ts. */
export function runningJob(id: string, now: Date = new Date()): Record<string, unknown> {
  const t = now.toISOString().replace(/\.\d{3}Z$/, 'Z');
  return {
    id, kind: 'measure', state: 'running', cycle: 1, queuedAt: t, startedAt: t, finishedAt: null, pid: null, heartbeatAt: t,
    cancelRequested: false, member: null, lastRunDir: null, exitCode: null, error: null,
    progress: { phase: 'measure', done: 1, total: 4 }, checkpointSec: null,
  };
}

/**
 * [SEC MAJ-2] Write the running-job file into an instance that has just passed checkState, then require that
 * a fresh hash leaving out exactly that file equals the state's content_sha256. Throws a Refusal otherwise.
 */
export function writeRunningJob(st: Pick<InstanceState, 'instance' | 'content_sha256'>, id: string): string {
  if (!JOB_ID_RE.test(id)) throw new Refusal('usage', '--running-job is a job id (<yyyymmdd>T<hhmmss>Z-<4 chars>)', EXIT.usage);
  const rel = jobFileRel(id);
  const file = join(st.instance, rel);
  if (existsSync(file)) throw new Refusal('job-file-exists', `${rel} already exists in the instance`);
  mkdirSync(join(st.instance, 'home', 'jobs'), { recursive: true, mode: 0o700 });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(runningJob(id))}\n`, { mode: 0o600, flag: 'wx' });
  renameSync(`${file}.tmp`, file);
  if (instanceHash(st.instance, [rel]) !== st.content_sha256) {
    throw new Refusal('content-hash-mismatch', `the instance's home/ and runs/, leaving out only ${rel}, do not match content_sha256`);
  }
  return file;
}

/** `METHOD /path` of --expect-blocked. */
export function parseExpectBlocked(v: string): { method: string; path: string } {
  const m = /^([A-Z]+) (\/\S*)$/.exec(v.trim());
  if (!m) throw new Refusal('usage', `--expect-blocked takes '<METHOD> <path>', e.g. 'POST /api/jobs/<id>'`, EXIT.usage);
  return { method: m[1] ?? '', path: m[2] ?? '' };
}

interface Blocked { method: string; url: string; i: number | null }
function blockedOf(report: Record<string, unknown>): Blocked[] {
  return Array.isArray(report.blocked) ? (report.blocked as Blocked[]).filter((b) => b !== null && typeof b === 'object') : [];
}
const pathOf = (u: string): string | null => {
  try {
    return new URL(u).pathname;
  } catch {
    return null;
  }
};
const originOf = (u: string): string | null => {
  try {
    return new URL(u).origin;
  } catch {
    return null;
  }
};

/** Each expected (method, path) of base_url is in the report's `blocked` array. Refuses with the first missing. */
export function checkExpectedBlocked(report: Record<string, unknown>, baseUrl: string, expected: readonly { method: string; path: string }[]): void {
  const blocked = blockedOf(report);
  const origin = new URL(baseUrl).origin;
  for (const e of expected) {
    if (!blocked.some((b) => b.method === e.method && originOf(String(b.url)) === origin && pathOf(String(b.url)) === e.path)) {
      throw new Refusal('not-blocked', `the report's blocked array has no ${e.method} ${e.path}`, EXIT.failed);
    }
  }
}

/** The index of the scenario step whose goto names the listener placeholder, or null. */
export function foreignStepIndex(doc: unknown): number | null {
  const steps = (doc as { steps?: unknown })?.steps;
  if (!Array.isArray(steps)) return null;
  const i = steps.findIndex((s) => {
    const g = ((s as { do?: Record<string, unknown> })?.do ?? {}).goto;
    return typeof g === 'string' && g.includes(LISTENER_PLACEHOLDER);
  });
  return i < 0 ? null : i;
}

/** [SEC MAJ-1] The foreign step is blocked, did not act, and the listener saw nothing. */
export function checkForeignBlocked(report: Record<string, unknown>, listenerOrigin: string, step: number, listenerHits: number): void {
  if (listenerHits !== 0) throw new Refusal('foreign-origin-reached', `the loopback listener counted ${listenerHits} request(s)`, EXIT.failed);
  if (!blockedOf(report).some((b) => originOf(String(b.url)) === listenerOrigin && b.i === step)) {
    throw new Refusal('not-blocked', `the report's blocked array has no request of step ${step} to the listener's origin`, EXIT.failed);
  }
  const st = Array.isArray(report.steps) ? (report.steps as Record<string, unknown>[])[step] : undefined;
  if (!st || st.acted !== false) throw new Refusal('foreign-step-acted', `step ${step} of the run report acted`, EXIT.failed);
}

/** Lines in the e2e stub's log (0 when it does not exist). */
export function stubLogLines(instance: string): number {
  const f = join(instance, 'stub.log');
  return existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter((l) => l.trim().length > 0).length : 0;
}

/** A loopback listener that counts what reaches it. */
export async function openListener(): Promise<{ server: Server; origin: string; hits: () => number }> {
  let hits = 0;
  const server = createServer((_q, r) => {
    hits++;
    r.writeHead(204);
    r.end();
  });
  await new Promise<void>((res, rej) => {
    server.once('error', rej);
    server.listen(0, '127.0.0.1', () => res());
  });
  const port = (server.address() as { port: number }).port;
  return { server, origin: `http://127.0.0.1:${port}`, hits: () => hits };
}

// ------------------------------------------------------------------------------------------ the procedure

export interface SmokeParams {
  story: string; mode: string; scenario: string; simman: string; candidate: string; device: string; out: string;
  keyRef: string | null; state: string | null; index: string | null; storageState: string | null; keepInstance: boolean;
  readOnly?: boolean; runningJob?: string | null; expectBlocked?: string[]; foreignListener?: boolean; expectUsage?: boolean;
  judgePersona?: string | null; judgeAsks?: number; colorSchemes?: string[];
  /** [simman-pr7-personas] The run's persona: `simman run --persona`, and no --device (`device` is then ''). */
  persona?: string | null;
}

/** The rubric a judging smoke run judges against (simman-pr5-judge-stored-image). */
export const RUBRIC_REL = 'scenarios/ui-quality/rubric.yaml';
/** `simman judge` with C4's command line: the usage text of a SimMan that has it lists these. */
export const JUDGE_USAGE_RE = /simman judge <image>\.\.\. --rubric <file> --persona <file> --view <id>/;

function npm(s: Session, wt: string, label: string, args: string[]): { code: number | null; out: string } {
  const cache = process.env.npm_config_cache && resolve(process.env.npm_config_cache).startsWith(`${hostRoot()}/`) ? resolve(process.env.npm_config_cache) : join(s.dir, 'npm-cache');
  const env: Record<string, string> = {
    PATH: s.deps.childPath, HOME: s.home, TMPDIR: s.tmp, npm_config_cache: cache, PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1',
    npm_config_update_notifier: 'false', npm_config_fund: 'false', npm_config_audit: 'false',
  };
  if (s.deps.playwrightBrowsers) env.PLAYWRIGHT_BROWSERS_PATH = s.deps.playwrightBrowsers;
  const r = spawnSync('npm', args, { cwd: wt, env, encoding: 'utf8', timeout: 1_800_000, maxBuffer: 64 * 1024 * 1024 });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  writeFileSync(join(s.dir, `${label}.log`), out, { mode: 0o600, flag: 'wx' });
  return { code: r.status, out };
}

/** [SEC MAJ-3] The canary test ran and passed in this `npm test` output (TAP or spec reporter). */
export function canaryPassed(out: string): boolean {
  const lines = out.split('\n');
  const name = CANARY_TEST.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const ok = lines.some((l) => new RegExp(`^\\s*(ok \\d+ - |✔ )${name}( \\(|$|\\s)`).test(l));
  const bad = lines.some((l) => new RegExp(`^\\s*(not ok \\d+ - |✖ )${name}`).test(l));
  return ok && !bad;
}

function startInstance(deps: Deps, mode: string): string {
  const r = spawnSync(deps.sandboxScript, ['start', '--mode', mode], { env: envWithoutKeys(), encoding: 'utf8', timeout: 1_800_000, maxBuffer: 16 * 1024 * 1024 });
  const last = (r.stdout ?? '').trim().split('\n').pop() ?? '';
  if (r.status !== 0 || !last.endsWith('/state.json')) {
    throw new Refusal('sandbox-start-failed', `scripts/ui-sandbox.sh start exited ${r.status}: ${(r.stderr ?? '').trim().split('\n').slice(-3).join(' | ')}`, EXIT.failed);
  }
  return last;
}

function sizeIdOf(device: string): string | null {
  try {
    return sizeIdIn(loadSizes(), device);
  } catch {
    return null; // no sizes table
  }
}

/** The sizes table a persona's size is checked against; a run with --persona is refused without one. */
function sizesOrRefuse(): SizesTable {
  try {
    return loadSizes();
  } catch {
    throw new Refusal('bad-persona', 'the sizes table cannot be read, so a persona\'s size cannot be checked', EXIT.refused);
  }
}

export interface SmokeResult { code: number; state: string | null; index: string | null; images: string[]; record: Record<string, unknown> }

/** The smoke procedure. Never throws: returns an exit code. */
export async function runSmoke(p: SmokeParams, deps: SmokeDeps): Promise<SmokeResult> {
  const record: Record<string, unknown> = { schema: 1, story: p.story, candidate: p.candidate, mode: p.mode, scenario: relative(deps.repoRoot, p.scenario) };
  const images: string[] = [];
  let s: Session | null = null;
  let stateFile: string | null = null;
  let started = false;
  let indexOut: string | null = null;
  let listener: Awaited<ReturnType<typeof openListener>> | null = null;
  let ok = false;
  let wroteRecord = false;
  const writeRecord = (): void => {
    if (!s || wroteRecord || !existsSync(s.dir)) return;
    wroteRecord = true;
    writeSessionJson(s, join(s.dir, 'smoke.json'), record);
  };
  try {
    // 0. checks
    if (isNoCallStory(p.story)) throw new Refusal('no-call-story', noCallWords(p.story));
    if (!['look', 'act'].includes(p.mode)) throw new Refusal('usage', '--mode is look or act', EXIT.usage);
    const scenarioRel = relative(deps.repoRoot, p.scenario);
    const doc = readYaml(p.scenario);
    const faults = lintScenario(scenarioRel, doc);
    if (scenarioRel.startsWith('..') || faults.length > 0) throw new Refusal('scenario-lint', `${scenarioRel}: ${faults.map((f) => `${f.rule} at ${f.where}`).join('; ') || 'outside the repository'}`);
    const steps = scenarioSteps(doc);
    // [simman-pr7-personas] The run's persona: its device in place of --device, read once (its bytes are what the
    // run gets). A persona inside this repository is linted like a scenario file (SEC MOD-4: storage_state null).
    // One read (simman-pr7 review 1): the lint, the checks and the copy the run gets all use the same bytes.
    const personaRel = p.persona != null ? relative(deps.repoRoot, p.persona) : null;
    const runPersona = p.persona != null
      ? readRunPersona(p.persona, { sizes: sizesOrRefuse(), lintRel: personaRel !== null && !personaRel.startsWith('..') ? personaRel : null })
      : null;
    if ((runPersona === null) === (p.device === '')) throw new Refusal('usage', 'give exactly one of --device and --persona (a persona names its device)', EXIT.usage);
    if (runPersona !== null) {
      record.persona = { id: runPersona.id, device: runPersona.device, size: runPersona.size, storage_state: runPersona.storageState === null ? null : 'named' };
    }
    const device = runPersona?.device ?? p.device;
    const expectBlocked = (p.expectBlocked ?? []).map(parseExpectBlocked);
    if (p.runningJob != null && (p.mode !== 'act' || !JOB_ID_RE.test(p.runningJob))) throw new Refusal('usage', '--running-job needs --mode act and a job id', EXIT.usage);
    const foreignStep = p.foreignListener === true ? foreignStepIndex(doc) : null;
    if (p.foreignListener === true && foreignStep === null) throw new Refusal('usage', `--foreign-listener needs a goto naming ${LISTENER_PLACEHOLDER} in the scenario`, EXIT.usage);
    if (p.foreignListener !== true && foreignStepIndex(doc) !== null) throw new Refusal('usage', `the scenario names ${LISTENER_PLACEHOLDER}: pass --foreign-listener`, EXIT.usage);
    const judging = p.judgePersona != null;
    const judgeAsks = p.judgeAsks ?? 3;
    const colorSchemes = p.colorSchemes ?? [];
    if (colorSchemes.some((x) => x !== 'light' && x !== 'dark') || new Set(colorSchemes).size !== colorSchemes.length) {
      throw new Refusal('usage', '--color-scheme is light or dark, each at most once', EXIT.usage);
    }
    if (colorSchemes.length > 0 && (judging || steps.some((x) => x.act === 'vision'))) {
      throw new Refusal('usage', '--color-scheme needs a run that holds no key (no vision step, no --judge-persona)', EXIT.usage);
    }
    if (judging) {
      if (!Number.isInteger(judgeAsks) || judgeAsks < 1 || judgeAsks > 5) throw new Refusal('usage', '--judge-asks is 1 to 5', EXIT.usage);
      if (steps.some((x) => x.act === 'vision')) throw new Refusal('usage', '--judge-persona needs a scenario with no vision step (one key-holding child at a time)', EXIT.usage);
      if (!steps.some((x) => x.act === 'capture' && x.viewport === true)) throw new Refusal('usage', '--judge-persona needs a viewport capture to judge', EXIT.usage);
      if (!existsSync(p.judgePersona as string) || !existsSync(join(deps.repoRoot, RUBRIC_REL))) throw new Refusal('usage', 'the judge persona or the rubric is missing', EXIT.usage);
    }
    // The one instance check (instance.ts), in the mode this run starts: look or act.
    if (p.state !== null) await checkState(p.state, deps, true, [p.mode]);
    if (p.index !== null) checkIndex(p.index, p.story, deps);
    const wt = checkWorktree(p.simman, p.candidate, deps, { lockHash: false });
    const pinFile = join(deps.repoRoot, PIN_REL);
    const previous = existsSync(pinFile) ? readFileSync(pinFile, 'utf8').trim() : deps.baseSha;
    const move: PinMove = { worktree: wt, candidate: p.candidate, previous, remote: deps.remote, branch: deps.integrationBranch, base: deps.baseSha, allowed: allowedPackageChanges(deps.repoRoot, p.story) };
    checkPinMove(move);

    const id = newSessionId(p.story);
    s = openSession(deps, p.out, 'smoke', p.story, id);
    track(s);
    record.session_id = id;
    // 1. npm ci --ignore-scripts, the lock-file hash, npm test with the canary
    const ci = npm(s, wt, 'npm-ci', ['ci', '--ignore-scripts', '--no-audit', '--no-fund']);
    if (ci.code !== 0) throw new Refusal('npm-ci-failed', `npm ci --ignore-scripts exited ${ci.code}`, EXIT.failed);
    mkdirSync(join(wt, 'node_modules'), { recursive: true });
    writeFileSync(join(wt, LOCK_HASH_REL), `${sha256(readFileSync(join(wt, 'package-lock.json')))}\n`);
    checkWorktree(wt, p.candidate, deps, { lockHash: true });
    const t = npm(s, wt, 'npm-test', ['test']);
    const canary = canaryPassed(t.out);
    record.npm_test = { exit: t.code, canary_passed: canary, summary: t.out.split('\n').filter((l) => /^(# |ℹ )(tests|pass|fail)\b/.test(l)).map((l) => l.trim()) };
    if (t.code !== 0) throw new Refusal('npm-test-failed', `npm test exited ${t.code} at ${p.candidate.slice(0, 12)}`, EXIT.failed);
    if (!canary) throw new Refusal('canary-not-run', `npm test did not run and pass "${CANARY_TEST}"`, EXIT.failed);
    deps.say(`step 1: npm test held at ${p.candidate.slice(0, 12)}, the judge canary test passed`);

    // 2. the instance
    if (p.state === null) {
      stateFile = startInstance(deps, p.mode);
      started = true;
      s.stopInstance = stateFile;
    } else {
      stateFile = p.state;
    }
    const st = await checkState(stateFile, deps, true, [p.mode]);
    record.instance = { state: stateFile, base_url: st.base_url, mode: st.mode, data: st.data, content_sha256: st.content_sha256 };
    const storage = p.storageState === null ? null : checkStorageStatePath(p.storageState, st.instance);
    // [SEC MOD-4] A persona's storage state must be a file inside the instance folder, checked before SimMan starts;
    // it is then passed as --storage-state, so SimMan reads exactly the checked path (an explicit --storage-state of
    // this script still wins, as the flag does in SimMan).
    const personaState = runPersona?.storageState != null ? checkStorageStatePath(runPersona.storageState, st.instance) : null;
    const storageArg = storage ?? personaState;
    deps.say(`step 2: instance ${st.base_url} (data fixture, content ${st.content_sha256.slice(0, 12)})`);
    // [SEC MAJ-2] The running-job file: written only now that the marker and hash checks passed, and the
    // only path allowed to differ from content_sha256. Refused here, before SimMan starts.
    if (p.runningJob != null) {
      writeRunningJob(st, p.runningJob);
      record.running_job = { file: jobFileRel(p.runningJob), hash_without_it: 'equals content_sha256' };
      deps.say(`step 2: wrote ${jobFileRel(p.runningJob)} (running, heartbeat now); the rest of the instance matches content_sha256`);
    }

    // usage text: which flags the pinned SimMan has
    const help = await runChild(s, { label: 'usage', worktree: wt, args: ['--help'], provider: null, keyRef: null, instance: st, timeoutMs: 60_000 });
    const usage = readFileSync(help.stdout, 'utf8');
    const hasReport = /--report\b/.test(usage);
    const hasSkipVerify = /--skip-verify\b/.test(usage);
    // From SimMan PR 3 on a scenario with no `vision` step runs with --skip-verify and holds no key.
    const needsKey = steps.some((x) => x.act === 'vision') || !hasReport || !hasSkipVerify;
    const usageReadOnly = /--read-only\b/.test(usage);
    // [review fix 5] From the PR 2 pin on, a look run or a keyed run never starts unconfined: a usage text
    // without either flag means a regressed or wrong worktree, and the run is refused, not run without it.
    // The ancestry check only means something when the reference commit is present: a worktree without it
    // would read "not confined" and let an unconfined run start (review of simman-pr2-read-only, nit 4).
    if (deps.confinedSince !== '' && !gitOk(wt, ['cat-file', '-e', `${deps.confinedSince}^{commit}`])) {
      throw new Refusal('confinement-unknown', `commit ${deps.confinedSince.slice(0, 12)} is not in the SimMan worktree, so whether the pin is confined cannot be told`);
    }
    const confined = deps.confinedSince !== '' && gitOk(wt, ['merge-base', '--is-ancestor', deps.confinedSince, p.candidate]);
    if (confined && (st.mode === 'look' || needsKey) && (!usageReadOnly || !/--allow-origin\b/.test(usage))) {
      throw new Refusal('confinement-flags-missing', `the pinned SimMan descends from ${deps.confinedSince.slice(0, 12)} but its usage lacks --read-only or --allow-origin`);
    }
    if (p.readOnly === true && !usageReadOnly) throw new Refusal('read-only-unsupported', 'the pinned SimMan has no --read-only', EXIT.refused);
    const readOnly = usageReadOnly && (p.readOnly === true || st.mode === 'look');
    if (needsKey || judging) {
      record.owner_decision = checkOwnerDecision(deps.repoRoot);
      if (p.keyRef === null) throw new Refusal('usage', judging ? 'a judging smoke run holds a key: pass --key-ref' : 'this SimMan needs a key for `simman run`: pass --key-ref', EXIT.usage);
    }
    if (judging && !JUDGE_USAGE_RE.test(usage)) throw new Refusal('judge-unsupported', 'the pinned SimMan\'s usage does not list `simman judge` with C4\'s command line', EXIT.refused);
    if (judging && needsKey) throw new Refusal('usage', '--judge-persona needs a run that holds no key', EXIT.usage);
    if (colorSchemes.length > 0 && !/--color-scheme\b/.test(usage)) throw new Refusal('color-scheme-unsupported', 'the pinned SimMan\'s usage does not list --color-scheme', EXIT.refused);
    if (colorSchemes.length > 0 && needsKey) throw new Refusal('usage', '--color-scheme needs a run that holds no key', EXIT.usage);
    if (runPersona !== null && !RUN_PERSONA_USAGE_RE.test(usage)) throw new Refusal('persona-unsupported', 'the pinned SimMan\'s usage does not list --persona for `simman run`', EXIT.refused);

    // From SimMan PR 3 on every run gets --skip-verify: native steps make no model call, a vision step is
    // still verified.
    const skipVerify = hasReport && hasSkipVerify;
    if (p.expectUsage === true && !hasReport) throw new Refusal('usage', '--expect-usage needs a SimMan that writes a run report', EXIT.usage);
    // 5a. reserve
    const calls = needsKey ? callsOf(steps, skipVerify) : 0;
    // A judging run reserves the judgement's worst case: one call and three retries per ask.
    const reserved = judging ? judgeAsks * ATTEMPTS : Math.max(calls, 1) * ATTEMPTS;
    let reservedUsd = 0;
    // The run report's usage, and whether it may settle the line (set once the report is read).
    let measured: { usage: { calls: number; input_tokens: number; output_tokens: number }; model: string; usd: number } | null = null;
    if (needsKey || judging) {
      const res = reserve(deps.ledger, { story: p.story, kind: 'smoke', provider: 'google', model: 'gemini-2.5-flash', calls: reserved, sessionId: id });
      s.reservation = { session_id: id, kind: 'smoke', provider: 'google', model: 'gemini-2.5-flash', settled: false, calls: 0, input: 0, output: 0, usd: 0, estimated: true };
      record.reserved_usd = res.line.usd;
      reservedUsd = res.line.usd;
      deps.say(`step 5: reserved USD ${res.line.usd.toFixed(4)} (${reserved} worst-case calls)`);
    }

    // 3. the scenario: once, or once per --color-scheme (simman-pr6-look-step), each run into its own captures folder
    // and run report. Every check of step 4 holds for each run.
    const schemes: (string | null)[] = colorSchemes.length > 0 ? colorSchemes : [null];
    // [SEC MAJ-1] The listener and the scratch copy of the scenario that names its port.
    let scenarioFile = p.scenario;
    if (foreignStep !== null) {
      listener = await openListener();
      scenarioFile = join(s.dir, 'scenario.yaml');
      const port = new URL(listener.origin).port;
      writeFileSync(scenarioFile, readFileSync(p.scenario, 'utf8').split(LISTENER_PLACEHOLDER).join(port), { mode: 0o600, flag: 'wx' });
      record.foreign_listener = { step: foreignStep };
    }
    // The key first: a run whose key cannot be resolved made no call and settles calls 0. Once it is held,
    // the reservation's worst case is charged before the run, so a run that ends without a report that
    // accounts for every step settles at that worst case.
    if ((needsKey || judging) && p.keyRef !== null) await resolveKey(s, 'google', p.keyRef);
    if (s.reservation) s.reservation.calls = reserved;
    const deny = denyStrings(deps.repoRoot);
    const capDir = join(p.out, 'capture');
    const shots: { name: string; path: string; file: string; kind: 'viewport' | 'full'; condition: string | null; stop: number | null; rel: string }[] = [];
    let counted: number | null = null;
    const runs: Record<string, unknown>[] = [];
    mkdirSync(join(s.dir, 'captures'), { mode: 0o700 });
    // [simman-pr7-personas] The persona the run reads: a copy of the bytes read and checked above.
    let personaCopy: string | null = null;
    if (runPersona !== null) {
      personaCopy = join(s.dir, 'run-persona.yaml');
      writeFileSync(personaCopy, runPersona.bytes, { mode: 0o600, flag: 'wx' });
    }
    for (const scheme of schemes) {
      const captures = scheme === null ? join(s.dir, 'captures') : join(s.dir, 'captures', scheme);
      if (scheme !== null) mkdirSync(captures, { mode: 0o700 });
      const reportFile = join(s.dir, scheme === null ? 'run-report.json' : `run-report-${scheme}.json`);
      const args = runArgs({
        scenario: scenarioFile, st, device, captures, usage, storageState: storageArg, readOnly,
        report: hasReport ? { file: reportFile, buildId: p.candidate } : null, skipVerify, colorScheme: scheme, persona: personaCopy,
      });
      if (record.run_flags === undefined) record.run_flags = args.filter((a) => a.startsWith('--'));
      const label = scheme === null ? 'run' : `run-${scheme}`;
      const run = await runChild(s, { label, worktree: wt, args, provider: needsKey ? 'google' : null, keyRef: p.keyRef, instance: st, timeoutMs: 900_000 });
      record.run = { exit: run.code, seconds: Number(run.seconds.toFixed(2)), env_checks: s.envChecks, ...(scheme === null ? {} : { color_scheme: scheme }) };
      runs.push(record.run as Record<string, unknown>);
      deps.say(`step 3: simman run${scheme === null ? '' : ` --color-scheme ${scheme}`} exited ${run.code} in ${run.seconds.toFixed(1)} s`);

      // 4. succeeded?
      // Read through the checked reader: a key the child wrote in escaped form fails the run here.
      const parsed = readChildJson(s, run.stdout);
      // The calls the report accounts for (worst case per step). They settle an estimated line only on success:
      // until then the reservation keeps its whole worst case, which any refusal settles (review round 2).
      counted = reportCalls(parsed, steps, skipVerify);
      if (parsed === null) throw new Refusal('bad-report', 'simman run printed no JSON report', EXIT.failed);
      const report: Record<string, unknown> = parsed;
      record.report = { flowPassed: report.flowPassed, stepsPassed: report.stepsPassed, model: report.model };
      // Runner messages name a report field, never its value.
      if (run.code !== 0 || report.flowPassed !== true) throw new Refusal('run-failed', `simman run exited ${run.code}, or the report's field flowPassed is not true`, EXIT.failed);
      // [SEC MAJ-1] Every step's page_origin: from the run report file once SimMan writes one (stdout does not
      // carry it), else from stdout while it is optional.
      if (hasReport) {
        const runReport = checkRunReport(readChildJson(s, reportFile), p.candidate, basename(reportFile));
        // [review fix 1] The report's usage is a claim from the child. It settles the line (estimated false) only
        // when it is plausible and, below, only once every check has passed. Usage that is not plausible settles
        // the whole reservation (the worst case it allowed) and fails the run; until the end, any refusal settles
        // at the worst case too.
        const used = reportUsage(runReport);
        const priced = measuredModel(runReport);
        record.usage = used;
        if (used !== null && s.reservation) {
          const problem = usageProblem(used, { minCalls: impliedCalls(steps, skipVerify), maxCalls: reserved, maxUsd: reservedUsd, model: priced });
          if (problem !== null) {
            s.reservation.calls = reserved;
            record.usage_problem = problem;
            if (p.expectUsage === true) checkUsage(runReport);
            throw new Refusal('implausible-usage', `the field usage of the run report is not plausible (${problem}); settled at the reservation`, EXIT.failed);
          }
          if (counted !== null && priced !== null) measured = { usage: used, model: priced, usd: priceOf(priced, used.input_tokens, used.output_tokens) ?? reservedUsd };
        }
        if (p.expectUsage === true) checkUsage(runReport);
        checkPageOrigins(runReport, instanceOrigins(st), true);
        const rsteps = Array.isArray(runReport.steps) ? (runReport.steps as Record<string, unknown>[]) : [];
        record.run_report = { simman_sha: 'the candidate', result: runReport.result, read_only: runReport.read_only, skip_verify: runReport.skip_verify, steps: rsteps.length, step_images: rsteps.filter((x) => typeof x?.screenshot === 'string').length };
        if (rsteps.length !== steps.length) throw new Refusal('bad-run-report', `the run report has ${rsteps.length} step(s), the scenario ${steps.length}`, EXIT.failed);
        // [simman-pr7-personas] With --persona and no --device the run used the persona's device.
        if (runPersona !== null) {
          if (runReport.device !== deviceText(runPersona.device)) throw new Refusal('device-not-persona', 'the field device of the run report is not the persona\'s device', EXIT.failed);
          (record.run_report as Record<string, unknown>).device = deviceText(runPersona.device);
        }
      } else {
        checkPageOrigins(report, instanceOrigins(st), false);
      }
      // The story's own checks: the expected writes were blocked; the foreign navigation was blocked and never
      // reached its listener; under --read-only on an act instance no write spawned the stub; the job is still running.
      record.blocked = blockedOf(report).map((b) => ({ method: b.method, i: b.i, path: pathOf(String(b.url)), same_origin: originOf(String(b.url)) === new URL(st.base_url).origin }));
      checkExpectedBlocked(report, st.base_url, expectBlocked);
      if (listener !== null && foreignStep !== null) {
        record.foreign_listener = { step: foreignStep, hits: listener.hits() };
        checkForeignBlocked(report, listener.origin, foreignStep, listener.hits());
      }
      if (readOnly && st.mode === 'act') {
        const lines = stubLogLines(st.instance);
        record.stub_log_lines = lines;
        if (lines !== 0) throw new Refusal('write-reached-server', `the e2e stub's log holds ${lines} line(s) after a --read-only run`, EXIT.failed);
      }
      if (p.runningJob != null) {
        let state: unknown = null;
        try {
          state = (JSON.parse(readFileSync(join(st.instance, jobFileRel(p.runningJob)), 'utf8')) as { state?: unknown }).state;
        } catch {
          // unreadable
        }
        record.job_state_after = state;
        if (state !== 'running') throw new Refusal('job-changed', 'the running-job file no longer reads state running', EXIT.failed);
      }
      if (st.mode === 'look') await checkState(stateFile, deps, false, ['look']);
      let lastPath = '/';
      const sub = scheme === null ? '' : `${scheme}/`;
      for (const step of steps) {
        if (step.act === 'goto' && step.path?.startsWith('/')) lastPath = step.path;
        if ((step.act !== 'capture' && step.act !== 'look') || !step.name) continue;
        const found = step.act === 'capture'
          ? [{ file: join(captures, `${step.name}.png`), rel: `${sub}${step.name}.png`, stop: null as number | null, kind: (step.viewport === true ? 'viewport' : 'full') as 'viewport' | 'full' }]
          : checkLookImages(captures, step.name, step.stops ?? 0).map((file, k) => ({ file, rel: `${sub}${step.name}/${k}.png`, stop: k as number | null, kind: 'viewport' as const }));
        for (const x of found) {
          if (!existsSync(x.file)) throw new Refusal('no-capture', `the capture ${x.rel} was not written`, EXIT.failed);
          // The image kinds of C5 exist from the SimMan that writes a run report on.
          if (hasReport) checkCaptureSize(readFileSync(x.file), x.kind, device, x.rel.replace(/\.png$/, ''));
        }
        const hits = await pageTextCheck(new URL(lastPath, st.base_url).href, deny);
        if (hits.length > 0) {
          for (const x of found) rmSync(x.file, { force: true });
          throw new Refusal('page-text-denied', `the page ${lastPath} shows ${hits.length} denied string(s); its image was deleted`, EXIT.failed);
        }
        for (const x of found) shots.push({ name: step.name, path: lastPath, file: x.file, kind: x.kind, condition: scheme, stop: x.stop, rel: x.rel });
      }
    }
    if (runs.length > 1) record.runs = runs;
    if (shots.length === 0) throw new Refusal('no-capture', 'the scenario captured no image', EXIT.failed);

    // the images and their capture index
    mkdirSync(capDir, { recursive: true, mode: 0o700 });
    const size = sizeIdOf(device);
    const entries = shots.map((x) => {
      const dest = join(capDir, x.rel);
      mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
      writeFileSync(dest, readFileSync(x.file), { mode: 0o600 });
      images.push(dest);
      return { path: x.rel, sha256: sha256(readFileSync(dest)), kind: x.kind, view: x.name, route: x.path, page_state: 'loaded', size, condition: x.condition ?? 'light', scroll_stop: x.stop };
    });
    const index = {
      schema: 1, build_sha: null, seed_id: st.seed_id, simman_sha: p.candidate, captured_at: new Date().toISOString(),
      manifest_sha256: null, mode: st.mode, data: 'fixture', content_sha256: st.content_sha256, device, images: entries,
    };
    indexOut = join(capDir, 'index.json');
    writeFileSync(`${indexOut}.tmp`, `${JSON.stringify(index, null, 2)}\n`, { mode: 0o600 });
    renameSync(`${indexOut}.tmp`, indexOut);
    record.images = entries;
    // The story metric (simman.images_per_view_page_state): images per look step and colour scheme.
    if (steps.some((x) => x.act === 'look')) {
      record.look_images = Object.fromEntries(schemes.map((sc) => [sc ?? 'none', entries.filter((e) => e.condition === (sc ?? 'light') && e.scroll_stop !== null).length]));
    }

    // 4b. [simman-pr5-judge-stored-image] Judge the first viewport image with `simman judge`, holding the key.
    let judgeCalls: number | null = null;
    if (judging) {
      const shot = entries.find((x) => x.kind === 'viewport');
      if (!shot) throw new Refusal('no-capture', 'no viewport image to judge', EXIT.failed);
      const rubric = join(s.dir, 'judge-rubric.yaml');
      const persona = join(s.dir, 'judge-persona.yaml');
      writeFileSync(rubric, readFileSync(join(deps.repoRoot, RUBRIC_REL)), { mode: 0o600, flag: 'wx' });
      writeFileSync(persona, readFileSync(p.judgePersona as string), { mode: 0o600, flag: 'wx' });
      const judgeReport = join(s.dir, 'judge-report.json');
      const context = { size: shot.size, scroll_stop: 0, condition: 'light', build_sha: null };
      const jargs = ['judge', shot.path, '--image-root', capDir, '--rubric', rubric, '--persona', persona, '--view', shot.view, '--page-state', shot.page_state,
        '--context', JSON.stringify(context), '--build-id', p.candidate, '--session', id, '--asks', String(judgeAsks), '--provider', 'google', '--report', judgeReport];
      record.judge_flags = jargs.filter((a) => a.startsWith('--'));
      const jr = await runChild(s, { label: 'judge', worktree: wt, args: jargs, provider: 'google', keyRef: p.keyRef, instance: st, timeoutMs: 600_000 });
      record.judge = { exit: jr.code, seconds: Number(jr.seconds.toFixed(2)) };
      deps.say(`step 4b: simman judge exited ${jr.code} in ${jr.seconds.toFixed(1)} s`);
      const fromFile = readChildJson(s, judgeReport);
      const fromStdout = readChildJson(s, jr.stdout);
      if (jr.code !== 0) throw new Refusal('judge-failed', `simman judge exited ${jr.code}`, EXIT.failed);
      const rep = checkJudgeReport(fromFile, {
        simmanSha: p.candidate, view: shot.view, pageState: shot.page_state, context, session: id,
        images: [{ role: 'subject', path: shot.path, sha256: shot.sha256 }],
        rubricHash: sha256(readFileSync(rubric)), personaHash: sha256(readFileSync(persona)), maxRequests: reserved,
      });
      if (JSON.stringify(fromStdout) !== JSON.stringify(fromFile)) throw new Refusal('bad-judge-report', 'the judge report on stdout is not the --report file', EXIT.failed);
      const u = rep.usage as Record<string, number>;
      const used = { calls: u.calls + u.retries, input_tokens: u.input_tokens, output_tokens: u.output_tokens };
      const model = rep.model as Record<string, unknown>;
      const priced = [model.reported, model.requested].find((m): m is string => typeof m === 'string' && priceOf(m, 0, 0) !== null) ?? null;
      const cells = rep.cells as Record<string, unknown>[];
      record.judge = {
        ...(record.judge as object), keys: 'exactly C4', cells: cells.length, scored: cells.filter((c) => c.status === 'scored').length,
        counted_findings: (rep.counted_findings as unknown[]).length, request: rep.request, model_requested: model.requested, model_reported: model.reported, usage: rep.usage,
      };
      if (used.calls < 1 || used.input_tokens < 1 || used.output_tokens < 1) {
        if (s.reservation) s.reservation.calls = reserved;
        throw new Refusal('no-usage', 'the field usage of the judge report does not show a call with input and output tokens', EXIT.failed);
      }
      // [simman-pr6 review nit 2] First attempts: at least the asks with a valid score, at most --judge-asks.
      const problem = usageProblem({ ...used, firstCalls: u.calls }, { minCalls: 1, maxCalls: reserved, maxUsd: reservedUsd, model: priced, minFirstCalls: asksWithScore(rep.cells), maxFirstCalls: judgeAsks });
      if (problem !== null) {
        if (s.reservation) s.reservation.calls = reserved;
        record.usage_problem = problem;
        throw new Refusal('implausible-usage', `the field usage of the judge report is not plausible (${problem}); settled at the reservation`, EXIT.failed);
      }
      record.usage = used;
      judgeCalls = used.calls;
      if (priced !== null) measured = { usage: used, model: priced, usd: priceOf(priced, used.input_tokens, used.output_tokens) ?? reservedUsd };
    }

    // 6. The last checks, then the settle, then the pin. The worktree check and the run record (written through
    // the checked writer while the key is still held) come before the ledger is settled, so any refusal up to
    // here leaves the reservation to closeSession, which settles it at the worst case (review round 2).
    checkWorktree(wt, p.candidate, deps, { lockHash: true });
    const r5 = s.reservation;
    const planned = r5 === null ? null : measured !== null
      ? { model: measured.model, calls: measured.usage.calls, input: measured.usage.input_tokens, output: measured.usage.output_tokens, usd: measured.usd, estimated: false }
      : { model: r5.model, calls: judgeCalls ?? counted ?? r5.calls, input: r5.input, output: r5.output, usd: r5.usd, estimated: r5.estimated };
    if (planned !== null) {
      record.settled = { calls: planned.calls, input_tokens: planned.input, output_tokens: planned.output, estimated: planned.estimated };
      record.settled_usd = measuredUsd({ story: p.story, kind: 'smoke', provider: 'google', model: planned.model, calls: planned.calls, input_tokens: planned.input, output_tokens: planned.output, estimated: planned.estimated, ...(planned.estimated ? {} : { usd: planned.usd }) }, readLimits(deps.ledger.repoRoot));
    }
    record.pin = { file: PIN_REL, sha: p.candidate };
    writeRecord();
    // 5b. settle: measured figures only now, after every check.
    s.reservation = null;
    if (r5 && planned) {
      Object.assign(r5, planned);
      r5.settled = true;
      settle(deps.ledger, id, {
        story: p.story, kind: 'smoke', provider: r5.provider, model: r5.model, calls: r5.calls, input_tokens: r5.input, output_tokens: r5.output,
        estimated: r5.estimated, ...(r5.estimated ? {} : { usd: r5.usd }),
      });
    } else {
      settle(deps.ledger, id, { story: p.story, kind: 'smoke', provider: 'none', model: 'none', calls: 0, input_tokens: 0, output_tokens: 0, estimated: true });
    }
    writeFileSync(pinFile, `${p.candidate}\n`);
    deps.say(`step 6: ${PIN_REL} = ${p.candidate}`);
    ok = true;
    if (p.keepInstance && started) s.stopInstance = null;
    return { code: EXIT.ok, state: stateFile, index: indexOut, images, record };
  } catch (e) {
    let code: number = e instanceof Refusal ? e.code : e instanceof LedgerError ? EXIT.refused : EXIT.failed;
    deps.say(e instanceof Refusal || e instanceof LedgerError ? e.message : `failed: ${(e as Error).message}`);
    record.failure = e instanceof Refusal || e instanceof LedgerError ? e.message : 'failed';
    // The run record, through the checked writer, before the key is dropped.
    try {
      writeRecord();
    } catch (w) {
      if (w instanceof Refusal && w.code === EXIT.keyLeak) {
        code = EXIT.keyLeak;
        deps.say(w.message);
      }
    }
    return { code, state: ok ? stateFile : null, index: null, images: [], record };
  } finally {
    if (listener !== null) listener.server.close();
    if (s) {
      if (!ok && started && stateFile) s.stopInstance = stateFile;
      closeSession(s);
    }
  }
}

// ------------------------------------------------------------------------------------------ CLI

export const USAGE = `usage: simman-smoke.ts --story <id> --mode look|act --scenario <file> --simman <worktree> --candidate <sha>
  (--device <WxH[@scale][,touch]> | --persona <file>) --out <folder> [--key-ref <vault entry>] [--state <state.json>]
  [--index <index.json>] [--storage-state <file>] [--keep-instance]
  [--read-only] [--running-job <job id>] [--expect-blocked '<METHOD> <path>']... [--foreign-listener] [--expect-usage]
  [--judge-persona <file>] [--judge-asks <n>] [--color-scheme light|dark]...`;

export function parseSmokeArgs(argv: readonly string[]): SmokeParams {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv], allowPositionals: false, strict: true,
      options: {
        story: { type: 'string' }, mode: { type: 'string' }, scenario: { type: 'string' }, simman: { type: 'string' },
        candidate: { type: 'string' }, device: { type: 'string' }, out: { type: 'string' }, 'key-ref': { type: 'string' },
        state: { type: 'string' }, index: { type: 'string' }, 'storage-state': { type: 'string' }, 'keep-instance': { type: 'boolean' },
        'read-only': { type: 'boolean' }, 'running-job': { type: 'string' }, 'expect-blocked': { type: 'string', multiple: true },
        'foreign-listener': { type: 'boolean' }, 'expect-usage': { type: 'boolean' },
        'judge-persona': { type: 'string' }, 'judge-asks': { type: 'string' }, 'color-scheme': { type: 'string', multiple: true },
        persona: { type: 'string' },
      },
    });
  } catch (e) {
    throw new Refusal('usage', `${(e as Error).message}\n${USAGE}`, EXIT.usage);
  }
  const v = parsed.values;
  for (const k of ['story', 'mode', 'scenario', 'simman', 'candidate', 'out'] as const) if (!v[k]) throw new Refusal('usage', USAGE, EXIT.usage);
  // A device comes from --device or from the --persona file, never both.
  if ((v.device === undefined || v.device === '') === (v.persona === undefined || v.persona === '')) throw new Refusal('usage', `give exactly one of --device and --persona\n${USAGE}`, EXIT.usage);
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(v.story ?? '')) throw new Refusal('usage', '--story is a story id', EXIT.usage);
  // [flayr-judge-once review round 3, R3-M1] A one-run story's lines are its guarded session's only (ledger.ts refuses too).
  if (isNoCallStory(v.story ?? '')) throw new Refusal('no-call-story', noCallWords(v.story ?? ''), EXIT.usage);
  if (ONE_RUN_STORIES.includes(v.story ?? '')) throw new Refusal('one-run-story', oneRunWords(v.story ?? ''), EXIT.usage);
  const abs = (x: string | undefined): string | null => (x === undefined ? null : resolve(x));
  return {
    story: v.story ?? '', mode: v.mode ?? '', scenario: resolve(v.scenario ?? ''), simman: resolve(v.simman ?? ''),
    candidate: v.candidate ?? '', device: v.device ?? '', out: resolve(v.out ?? ''), keyRef: v['key-ref'] ?? null,
    state: abs(v.state), index: abs(v.index), storageState: abs(v['storage-state']), keepInstance: v['keep-instance'] === true,
    readOnly: v['read-only'] === true, runningJob: v['running-job'] ?? null, expectBlocked: v['expect-blocked'] ?? [],
    foreignListener: v['foreign-listener'] === true, expectUsage: v['expect-usage'] === true,
    judgePersona: abs(v['judge-persona']), judgeAsks: v['judge-asks'] === undefined ? 3 : Number(v['judge-asks']),
    colorSchemes: v['color-scheme'] ?? [],
    persona: abs(v.persona),
  };
}

export async function main(argv: readonly string[], deps: SmokeDeps = productionSmokeDeps()): Promise<number> {
  process.umask(0o077);
  // This process can come to hold the key (through runChild): its own core dumps go off first.
  if (!disableOwnCoreDumps(deps)) deps.say('could not set this process\'s core-file limit to 0; no key will be resolved');
  installSignalHandlers();
  let p: SmokeParams;
  try {
    p = parseSmokeArgs(argv);
  } catch (e) {
    deps.say((e as Error).message);
    return EXIT.usage;
  }
  const r = await runSmoke(p, deps);
  if (r.code === 0) {
    if (r.state && p.keepInstance) process.stdout.write(`${r.state}\n`);
    if (r.index) process.stdout.write(`${r.index}\n`);
  }
  return r.code;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => process.exit(code), () => process.exit(EXIT.failed));
}
