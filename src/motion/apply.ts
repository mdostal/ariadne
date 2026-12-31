// `ariadne motion apply <motion-picks.json> --out <dir> [--map <kind>=<css>]...` (beta, story motion-picks-apply, D24;
// docs/motion-offer.md "Applying picks"). Reads a run's motion-picks.json (Q7), the motion-offer.json beside it (Q8)
// and the pinned public catalogue, and writes a patch for a person to apply, exactly six files (D-A):
//
//   motion.css             the MIT header, one :root block, then each public pick's use.css (its :root block out,
//                          every other line as the catalogue has it) under a "/* <kind>: <option id> */" comment
//   motion.js              one self-contained ES module (D-B): the same header, each pick's use.js in its own block;
//                          a script that imports from './motion-kit.js' gets the pinned dist/motion-kit.js inlined once
//                          (its exports made plain declarations); any other import form is refused, never written broken
//   class-map.json         one entry per pick (D-C): kind, option, source, hooks, selectors (the offer's samples, or
//                          --map), a placement note when there are none, and the spec `apply --check` compares against
//   reduced-motion.css     Ariadne's own reduce rules: every hook, its ::before and ::after, transition: none, under
//                          prefers-reduced-motion and <html data-motion="reduce"> (each option's own rules stay too)
//   motion-guard.test.mjs  the house budget guard (src/motion/guard-copy.ts) with each outsideBudget pick a named
//                          preference: role, date, the panel's view and only the findings it really excuses (D-F)
//   CHANGES.md             whose pick each effect was: role and date only (never a name, a note or a rating)
//
// A private motion-transitions pick (D-G, D-G2) is written as the package's CSS import line (class-map.json and
// CHANGES.md only) and its class names (also in reduced-motion.css and its preference selector), never its code, CSS or
// export names: the class names come from the entry's implementation.css selector string (loadMotion), nothing else.
//
// Every file is built and checked first: the picks file (bounded read, strict reader, the pinned commit), the offer
// beside it (same commit, same run), each pick's budget label (an accessibility trip, or a whole-file rule no
// preference can excuse, is refused), each pick's own reduced-motion rule and hover focus twin, the --map values, the
// guard copy on the patch's CSS, and motion.js parsing. Only then is --out (new or empty, never the run folder or the
// repo, D-H) made 0700 and each file written 0600: to a ".check-" name, read back, then renamed. apply never pushes,
// never edits another repository, only reads the run folder, writes no preferences file and changes no Ariadne check
// (picks are not preferences until S6, D24). Exit 0 written; 1 refused (nothing written) or a write that failed (the
// message names what was written); 2 a usage error. Messages never name a home path (failReason).
import { randomBytes } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { Script } from 'node:vm';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { ariadneHome, ensurePrivateDir, pathsOverlap, writePrivateAtomic, writeTarget } from '../paths.ts';
import { failReason } from '../judge/tools-judge.ts';
import { findCheckout, loadMotion, readPin, type Checkout } from '../judge/dostal-tools.ts';
import {
  MOTION_CATALOGUE_FETCH, pinnedCataloguePath, readMotionCatalogue, readMotionCataloguePin,
  type MotionCatalogue, type MotionCataloguePin, type MotionOption, type MotionOptionSpec, type MotionTrigger,
} from './catalogue.ts';
import {
  ALLOWABLE_RULES, ALLOWS_NOTHING, allowsFor, classSelector, findingText, GUARD_COPY_FILE, guardCopyText, runGuard, type MotionPreference,
} from './guard-copy.ts';
import { shownText } from './house-defaults.ts';
import { MOTION_OFFER_FILE, MotionOfferError, readMotionOffer, rankOptions, type MotionOfferFile } from './offer.ts';
import { MOTION_ID_RE, MOTION_PICKS_MAX_BYTES, MotionPicksError, parseMotionPicks, type MotionPick, type MotionPicksFile } from './picks.ts';
import { ContractReadError, readContractFile } from './read-file.ts';
import { MOTION_USAGE } from './usage.ts';

export const PATCH_FILES = ['motion.css', 'motion.js', 'class-map.json', 'reduced-motion.css', GUARD_COPY_FILE, 'CHANGES.md'] as const;
export type PatchFile = (typeof PATCH_FILES)[number];
export const CLASS_MAP_FILE = 'class-map.json';
export const CLASS_MAP_SCHEMA = 1;
export const CLASS_MAP_KIND = 'ariadne-motion-class-map';
/** The one line of a private pick that names its package (D-G): its CSS, by import. */
export const PRIVATE_IMPORT_LINE = 'import "@dostal/motion-transitions/css";';
/** The longest --map selector, and the longest private class selector string read from the checkout. */
export const MAP_CSS_MAX = 300;
export const PRIVATE_CSS_MAX = 200;

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** apply refuses: nothing is written. The message names no home path once failReason has run over it. */
export class ApplyRefused extends Error {}
/** A usage error (exit 2): a bad --map. */
export class ApplyUsageError extends Error {}

export interface ApplyHook {
  type: 'class' | 'attribute';
  /** A class name, or `data-x=value` for an attribute the person sets. */
  value: string;
}

export interface ApplySelector {
  css: string;
  key: string | null;
  state: string | null;
}

/** One class-map.json entry (D-C). A private entry has no classes, trigger or spec beyond null, and carries `import`. */
export interface ClassMapEntry {
  kind: string;
  option: string;
  source: 'public' | 'private';
  name: string;
  /** What the person puts on their elements: a class, or an attribute a script reads. */
  hooks: ApplyHook[];
  /** The classes the option's own CSS gives its transitions (a script may add one, as the viewer's dialog); public only. */
  classes?: string[];
  selectors: ApplySelector[];
  /** What to do by hand when there are no selectors (null when there are). */
  placement: string | null;
  spec: MotionOptionSpec | null;
  trigger?: MotionTrigger[];
  import?: string;
}

export interface ClassMapFile {
  schema: typeof CLASS_MAP_SCHEMA;
  kind: typeof CLASS_MAP_KIND;
  beta: true;
  run: string;
  catalogue: { tag: string; commit: string };
  entries: ClassMapEntry[];
}

export interface ApplyInput {
  picks: MotionPicksFile;
  offer: MotionOfferFile;
  catalogue: MotionCatalogue;
  pin: MotionCataloguePin;
  /** The pinned dist/motion-kit.js text, or null when the folder has none (read only when a pick imports it). */
  kit: () => string | null;
  /** --map: kind id to the person's selector list. */
  maps: ReadonlyMap<string, string>;
  /** A private pick's class names (from its implementation.css), by option id. */
  privateClasses: ReadonlyMap<string, string[]>;
}

export interface Patch {
  files: Record<PatchFile, string>;
  entries: ClassMapEntry[];
  preferences: MotionPreference[];
}

const refuse = (msg: string): never => {
  throw new ApplyRefused(msg);
};

// ---------- a small CSS reader (comments out, braces counted), for the options' own CSS ----------

interface CssRule {
  prelude: string;
  body: string;
  /** The at-rule preludes around the rule, outermost first. */
  context: string[];
}

/** `css` with every comment's characters blanked (newlines kept), so offsets stay those of the original. */
const blankComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));

function cssRules(css: string): CssRule[] {
  const text = blankComments(css);
  const out: CssRule[] = [];
  const stack: { prelude: string; start: number }[] = [];
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{') {
      stack.push({ prelude: text.slice(from, i).trim(), start: i + 1 });
      from = i + 1;
    } else if (text[i] === '}') {
      const open = stack.pop();
      if (!open) continue;
      if (!open.prelude.startsWith('@')) out.push({ prelude: open.prelude, body: text.slice(open.start, i), context: stack.map((s) => s.prelude) });
      from = i + 1;
    }
  }
  return out;
}

const decls = (body: string) => body.split(';').map((d) => d.trim()).filter((d) => d.includes(':')).map((d) => {
  const k = d.indexOf(':');
  return { prop: d.slice(0, k).trim().toLowerCase(), value: d.slice(k + 1).trim() };
});

/** The selectors of a prelude, split at commas outside parentheses and brackets. */
function selectorsOf(prelude: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const c of prelude) {
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth = Math.max(0, depth - 1);
    if (c === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** The class names a selector names, in order (attribute values and strings left out). */
export function classTokens(selector: string): string[] {
  const bare = selector.replace(/\[[^\]]*\]/g, ' ').replace(/"[^"]*"|'[^']*'/g, ' ');
  return [...bare.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1]);
}

const isReduceTwin = (sel: string) => /^html\[data-motion=["']?reduce["']?\]/i.test(sel);
const inReduce = (r: CssRule) => r.context.some((c) => /prefers-reduced-motion\s*:\s*reduce/i.test(c));
const TRANSITION_PROPS = new Set(['transition', 'transition-property', 'transition-duration']);
const sets = (r: CssRule, test: (prop: string, value: string) => boolean) => decls(r.body).some(({ prop, value }) => test(prop, value));
const transitions = (r: CssRule) => sets(r, (p, v) => TRANSITION_PROPS.has(p) && !/^none$/i.test(v) && !/^0m?s(\s*,\s*0m?s)*$/i.test(v));
const turnsOff = (r: CssRule) => sets(r, (p, v) => (p === 'transition' && /^none$/i.test(v)) || (p === 'transition-duration' && /^0m?s(\s*,\s*0m?s)*$/i.test(v)));

/** `css` with its top-level `:root { ... }` blocks out (and the blank lines they leave at the start), and their declarations. */
function splitRoot(css: string): { rest: string; root: { name: string; value: string }[] } {
  const text = blankComments(css);
  const cuts: [number, number][] = [];
  const root: { name: string; value: string }[] = [];
  let depth = 0;
  let from = 0;
  let open = -1;
  let preludeAt = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{') {
      if (depth === 0) {
        const prelude = text.slice(from, i).trim();
        open = prelude === ':root' ? i : -1;
        preludeAt = from + (text.slice(from, i).length - text.slice(from, i).trimStart().length);
      }
      depth++;
    } else if (text[i] === '}') {
      depth = Math.max(0, depth - 1);
      if (depth === 0) {
        if (open >= 0) {
          for (const d of decls(text.slice(open + 1, i))) root.push({ name: d.prop, value: d.value.replace(/\s+/g, ' ') });
          const end = text[i + 1] === '\n' ? i + 2 : i + 1;
          cuts.push([preludeAt, end]);
          open = -1;
        }
        from = i + 1;
      }
    }
  }
  let rest = css;
  for (const [a, b] of cuts.reverse()) rest = rest.slice(0, a) + rest.slice(b);
  return { rest: rest.replace(/^\s*\n/, ''), root };
}

// ---------- the scripts (D-B) ----------

interface ScriptParts {
  /** No code at all: comments only (or no use.js). */
  commentOnly: boolean;
  /** The script with its import lines out. */
  body: string;
  /** Names imported from './motion-kit.js': [imported, local]. */
  imports: [string, string][];
}

const IDENT = /^[A-Za-z_$][\w$]*$/;
const KIT_IMPORT = /^\s*import\s*\{([^}]*)\}\s*from\s*(['"])\.\/motion-kit\.js\2\s*;?\s*$/;

/** The lines of `js` that are code: not blank, not a whole-line `//` comment, not inside a block comment. */
function codeLines(js: string): { line: string; index: number }[] {
  const out: { line: string; index: number }[] = [];
  let inBlock = false;
  js.split('\n').forEach((line, index) => {
    let l = line;
    if (inBlock) {
      const end = l.indexOf('*/');
      if (end < 0) return;
      inBlock = false;
      l = l.slice(end + 2);
    }
    const t = l.trim();
    if (t === '' || t.startsWith('//')) return;
    if (t.startsWith('/*') && !t.includes('*/')) {
      inBlock = true;
      return;
    }
    if (t.startsWith('/*') && t.endsWith('*/')) return;
    out.push({ line: l, index });
  });
  return out;
}

function scriptOf(o: MotionOption): ScriptParts {
  const js = o.use.js ?? '';
  const code = codeLines(js);
  if (code.length === 0) return { commentOnly: true, body: js, imports: [] };
  const cannot = (why: string): never => refuse(`${o.id}: its script's import form cannot be bundled into one motion.js (${why}); pick another option`);
  const imports: [string, string][] = [];
  const drop = new Set<number>();
  const exported = code.filter(({ line }) => /^\s*export\b/.test(line));
  if (exported.length) {
    const names = exported.map(({ line }) => line.match(/^\s*export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/)?.[1]).filter(Boolean);
    refuse(`${o.id}: its script exports ${names.length ? names.join(', ') : 'names'} for your own code to import, which one bundled motion.js cannot give; pick another option`);
  }
  for (const { line, index } of code) {
    if (/\bimport\s*\(/.test(line)) cannot('a dynamic import()');
    if (!/^\s*import\b/.test(line)) continue;
    const m = line.match(KIT_IMPORT);
    if (!m) cannot(/['"]\.\/motion-kit\.js['"]/.test(line) ? 'only named imports from ./motion-kit.js can be bundled' : 'it imports from a file other than ./motion-kit.js');
    for (const part of m![1].split(',').map((s) => s.trim()).filter(Boolean)) {
      const [imported, as, local, ...more] = part.split(/\s+/);
      if (more.length || !IDENT.test(imported) || (as !== undefined && (as !== 'as' || !IDENT.test(local ?? '')))) cannot('an import it cannot read');
      imports.push([imported, local ?? imported]);
    }
    drop.add(index);
  }
  return { commentOnly: false, body: js.split('\n').filter((_, i) => !drop.has(i)).join('\n'), imports };
}

/** The pinned motion-kit.js with its exports made plain declarations, and the names it exported. */
function inlineKit(kit: string): { text: string; names: Set<string> } {
  const names = new Set<string>();
  const cannot = (why: string): never => refuse(`the pinned dist/motion-kit.js cannot be inlined (${why}); fetch the catalogue again with \`${MOTION_CATALOGUE_FETCH}\``);
  const lines = kit.split('\n').map((line) => {
    if (/^\s*import\b/.test(line)) cannot('it imports');
    if (!/^\s*export\b/.test(line)) return line;
    const m = line.match(/^(\s*)export\s+((?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)|(?:const|let|class)\s+([A-Za-z_$][\w$]*))/);
    if (!m) cannot('an export form other than a declaration');
    names.add(m![3] ?? m![4]);
    return line.replace(/^(\s*)export\s+/, '$1');
  });
  return { text: lines.join('\n'), names };
}

// ---------- the option's parts ----------

interface PublicParts {
  option: MotionOption;
  root: { name: string; value: string }[];
  css: string;
  classes: string[];
  hooks: ApplyHook[];
  script: ScriptParts;
}

/** The attributes the option's script looks for (`[data-x="v"]` in its code), as `data-x=v`. */
function attributeHooks(o: MotionOption): ApplyHook[] {
  const code = codeLines(o.use.js ?? '').map((c) => c.line).join('\n');
  const seen = new Set<string>();
  for (const m of code.matchAll(/\[(data-[a-z0-9-]+)=["']([^"'\]\s]+)["']\]/gi)) seen.add(`${m[1].toLowerCase()}=${m[2]}`);
  return [...seen].map((value) => ({ type: 'attribute', value }));
}

function publicParts(o: MotionOption, kind: string): PublicParts {
  const trips = o.budget.trips;
  if (trips.includes('reduced-motion')) refuse(`${o.id} (${kind}): its budget label trips reduced-motion; accessibility is never a preference`);
  if (trips.includes('hover-media')) refuse(`${o.id} (${kind}): its budget label trips hover-media (a hover outside @media (hover: hover)); accessibility is never a preference`);
  const whole = trips.filter((t) => t === 'no-keyframes' || t === 'no-view-transitions');
  if (whole.length) refuse(`${o.id} (${kind}): it trips ${whole.join(' and ')}, ${whole.length > 1 ? 'whole-file rules' : 'a whole-file rule'} no preference can excuse`);

  const { rest, root } = splitRoot(o.use.css);
  const rules = cssRules(rest);
  const own = rules.filter((r) => !inReduce(r));
  const firstClasses = (rs: CssRule[], keep: (sel: string) => boolean = () => true) =>
    [...new Set(rs.flatMap((r) => selectorsOf(r.prelude).filter((s) => !isReduceTwin(s) && keep(s)).map((s) => classTokens(s)[0]).filter((c): c is string => !!c)))];
  const moving = firstClasses(own.filter(transitions));
  // A script that does the moving (no transition in the CSS): the classes its reduce rules name, else its first class.
  const classes = moving.length ? moving : firstClasses(rules.filter(inReduce)).length ? firstClasses(rules.filter(inReduce)) : firstClasses(rules).slice(0, 1);
  if (classes.length === 0) refuse(`${o.id} (${kind}): its CSS names no class to put on your elements, so the patch cannot hook it`);

  // Accessibility, per pick: motionBudget's reduced-motion check is whole-file, so one reduce rule anywhere would pass it.
  const reduceRules = rules.filter((r) => inReduce(r) && turnsOff(r));
  for (const c of moving) {
    if (!reduceRules.some((r) => selectorsOf(r.prelude).some((s) => classTokens(s).includes(c)))) {
      refuse(`${o.id} (${kind}): .${c} has a transition and no prefers-reduced-motion rule that turns it off (reduced-motion); accessibility is never a preference`);
    }
  }
  if (o.trigger.includes('hover')) {
    const focusRules = rules.filter((r) => !inReduce(r) && /:focus(?:-visible|-within)?(?![\w-])/.test(r.prelude));
    const hovered = firstClasses(own.filter((r) => /:hover/.test(r.prelude) && sets(r, (p) => p !== 'cursor')), (s) => /:hover/.test(s));
    for (const c of hovered) {
      const twin = focusRules.some((r) => selectorsOf(r.prelude).some((s) => /:focus(?:-visible|-within)?(?![\w-])/.test(s) && classTokens(s).includes(c)));
      if (!twin) refuse(`${o.id} (${kind}): .${c} moves on :hover and has no :focus-visible or :focus-within rule (focus); a hover needs its focus twin, and accessibility is never a preference`);
    }
  }
  const attrs = attributeHooks(o);
  return { option: o, root, css: rest, classes, hooks: attrs.length ? attrs : classes.map((value) => ({ type: 'class', value })), script: scriptOf(o) };
}

/** The class names of a private entry's implementation.css, or null when it is not a plain class selector list. */
export function privateClassNames(selector: unknown): string[] | null {
  if (typeof selector !== 'string' || selector.length === 0 || selector.length > PRIVATE_CSS_MAX) return null;
  if (/[{};@\\<>]|\/\*|[\u0000-\u001f\u007f]/.test(selector)) return null;
  const classes = [...new Set(selectorsOf(selector).flatMap(classTokens))];
  return classes.length ? classes : null;
}

// ---------- texts ----------

function licenceHeader(pin: MotionCataloguePin): string {
  return `/*
 * Motion patch written by \`ariadne motion apply\` (beta) for a person to apply.
 * The option code below is from the dostal-tools motion catalogue (${pin.repo}, motion-kit/catalogue),
 * tag ${pin.tag}, commit ${pin.commit}, under the MIT licence:
 *
 * MIT License
 *
 * Copyright (c) 2026 Mathew Dostal
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
 * documentation files (the "Software"), to deal in the Software without restriction, including without limitation
 * the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and
 * to permit persons to whom the Software is furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all copies or substantial portions
 * of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO
 * THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF
 * CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS
 * IN THE SOFTWARE.
 */
`;
}

function motionJs(header: string, parts: { kind: string; p: PublicParts }[], kitText: () => string | null): string {
  const needsKit = parts.some(({ p }) => p.script.imports.length > 0);
  let kitPart = '';
  if (needsKit) {
    const raw = kitText();
    if (raw === null) refuse(`the pinned catalogue has no dist/motion-kit.js, which ${parts.filter(({ p }) => p.script.imports.length).map(({ p }) => p.option.id).join(', ')} imports; fetch it again with \`${MOTION_CATALOGUE_FETCH}\``);
    const kit = inlineKit(raw as string);
    for (const { p } of parts) {
      const missing = p.script.imports.filter(([name]) => !kit.names.has(name)).map(([name]) => name);
      if (missing.length) refuse(`${p.option.id}: its script imports ${missing.join(', ')}, which the pinned motion-kit.js does not export; pick another option`);
    }
    kitPart = `// motion-kit.js from the same catalogue, inlined once: its exports are plain declarations here.\n${kit.text.trimEnd()}\n\n`;
  }
  const blocks = parts.map(({ kind, p }) => {
    const head = `// ${kind}: ${p.option.id}`;
    if (p.option.use.js === null) return `${head}: no script (CSS only)`;
    if (p.script.commentOnly) return `${head}\n${p.script.body.trimEnd()}`;
    const bind = p.script.imports.filter(([name, local]) => name !== local).map(([name, local]) => `const ${local} = ${name};\n`).join('');
    return `${head}\n{\n${bind}${p.script.body.trim()}\n}`;
  });
  const picks = blocks.length
    ? `// The picks' scripts run in a browser page only (a module import anywhere else runs none of them).\nif (typeof document !== 'undefined') {\n${blocks.join('\n\n')}\n}\n`
    : '// No public pick has a script.\n';
  return `${header}\n${kitPart}${picks}`;
}

/** Ariadne's reduce rules: every hook selector, its ::before and ::after, transition: none, under both switches. */
function reducedMotionCss(targets: string[]): string {
  const rule = (prefix: string, indent: string) => targets.map((t) => `${indent}${[t, `${t}::before`, `${t}::after`].map((s) => `${prefix}${s}`).join(`,\n${indent}`)} {\n${indent}  transition: none;\n${indent}}`).join('\n');
  return `/*
 * Reduced motion for every hook of this patch, written by \`ariadne motion apply\` (beta): when the person asks for
 * reduced motion (prefers-reduced-motion: reduce, or <html data-motion="reduce">), nothing a hook styles has a
 * transition. Each option's own reduce rules stay in motion.css as well.
 */
@media (prefers-reduced-motion: reduce) {
${rule('', '  ')}
}
${rule('html[data-motion="reduce"] ', '')}
`;
}

const quote = (s: string) => `\`${s.replace(/`/g, "'")}\``;

function changesMd(inp: ApplyInput, entries: ClassMapEntry[], picks: MotionPick[], prefs: MotionPreference[]): string {
  const lines = entries.map((e, i) => {
    const p = picks[i];
    const where = e.selectors.length ? `on ${e.selectors.map((s) => quote(s.css)).join(', ')}` : '(no selector: see its placement note in class-map.json)';
    const hooks = e.hooks.map((h) => `${h.type} ${quote(h.value)}`).join(', ');
    const budget = e.source === 'private'
      ? 'outside the budget (private package; its CSS is not in this patch)'
      : p.outsideBudget ? `outside the budget (${p.trips.join(', ')}): a named preference in ${GUARD_COPY_FILE}` : 'inside the budget';
    const add = e.source === 'private' ? `; add ${quote(PRIVATE_IMPORT_LINE)} to the site's styles and ${hooks} ${where}` : `; ${hooks} ${where}`;
    return `- ${e.kind}: ${e.option} (${e.name}), source ${e.source}, picked by ${p.pickedBy} on ${p.date}, ${budget}${add}.`;
  });
  return `# Motion patch: what changed, and whose pick it was

Written by \`ariadne motion apply\` (beta) from the picks of run \`${inp.picks.run}\`, with the dostal-tools motion
catalogue \`${inp.pin.tag}\` (commit \`${inp.pin.commit}\`; MIT, its header is in motion.css and motion.js). Nothing
is applied yet: a person copies these files into the site and puts the hooks on its elements (class-map.json).
A pick is not an Ariadne preference: a pick outside the budget is a named preference in ${GUARD_COPY_FILE} only
(${prefs.length} here).

${lines.join('\n')}

Files: ${PATCH_FILES.join(', ')}.
`;
}

/** The panel's view of an option: the offer's panel mean and the catalogue history's flags (deduped), or "no panel view yet". */
function panelView(inp: ApplyInput, o: MotionOption, kind: string): string {
  const offered = inp.offer.kinds.find((k) => k.kind === kind)?.options.find((x) => x.id === o.id);
  const mean = offered ? offered.rank.panelMean : rankOptions(inp.catalogue, kind).find((x) => x.id === o.id)?.rank.panelMean ?? null;
  const flags = [...new Set(o.history.flatMap((h) => h.flags))];
  if (mean === null && flags.length === 0) return 'no panel view yet';
  return `${mean === null ? 'no panel mean' : `mean ${mean} of 10`}${flags.length ? `; ${flags.join(', ')}` : ''}`;
}

const kindName = (cat: MotionCatalogue, kind: string) => cat.kinds.find((k) => k.id === kind)?.name ?? kind;

/** The first comment line of the option's script, as a hint on where its hooks go (catalogue text, public). */
function scriptHint(o: MotionOption): string | null {
  const first = (o.use.js ?? '').split('\n').map((l) => l.trim()).find((l) => l.startsWith('//'));
  const hint = first?.replace(/^\/\/\s*/, '').trim();
  return hint ? hint.slice(0, 200) : null;
}

// ---------- building the patch (pure: no I/O but the kit getter) ----------

/** The six files for these picks, every check done. Throws ApplyRefused (nothing is written then). */
export function buildPatch(inp: ApplyInput): Patch {
  const picks = inp.picks.picks;
  if (picks.length === 0) refuse('motion-picks.json has no picks: nothing to apply');
  const header = licenceHeader(inp.pin);
  const samples = (kind: string) => inp.offer.kinds.find((k) => k.kind === kind)?.samples ?? [];
  const selectorsFor = (kind: string): ApplySelector[] => {
    const mapped = inp.maps.get(kind);
    if (mapped !== undefined) return [{ css: mapped, key: null, state: null }];
    return samples(kind).filter((s) => s.css.trim()).map((s) => ({ css: s.css, key: s.key, state: s.state }));
  };
  const placementFor = (kind: string, hooks: ApplyHook[], hint: string | null): string => {
    const what = hooks.map((h) => (h.type === 'class' ? `add class "${h.value}"` : `mark them with ${h.value.replace(/^([^=]+)=(.*)$/, '$1="$2"')}`)).join(' and ');
    return `No selector for ${kind}: the offer found no ${kindName(inp.catalogue, kind).toLowerCase()} on the run and no --map was given. `
      + `Put the hook on your elements by hand (${what}), or run apply again with --map ${kind}=<css>.${hint ? ` The catalogue says: "${hint}"` : ''}`;
  };

  const publicParts_: { kind: string; p: PublicParts }[] = [];
  const entries: ClassMapEntry[] = picks.map((pick): ClassMapEntry => {
    const selectors = selectorsFor(pick.kind);
    if (pick.source === 'private') {
      const classes = inp.privateClasses.get(pick.option);
      if (!classes) refuse(`the private pick ${pick.option} has no class names`);
      const name = inp.offer.kinds.find((k) => k.kind === pick.kind)?.private.find((e) => e.id === pick.option)?.name ?? pick.option;
      const hooks = classes!.map((value): ApplyHook => ({ type: 'class', value }));
      return {
        kind: pick.kind, option: pick.option, source: 'private', name, hooks, selectors,
        placement: selectors.length ? null : placementFor(pick.kind, hooks, null), import: PRIVATE_IMPORT_LINE, spec: null,
      };
    }
    const o = inp.catalogue.options.find((x) => x.id === pick.option);
    if (!o) return refuse(`${pick.option} is not in the pinned catalogue`);
    const p = publicParts(o, pick.kind);
    publicParts_.push({ kind: pick.kind, p });
    return {
      kind: pick.kind, option: o.id, source: 'public', name: o.name, hooks: p.hooks, classes: p.classes, selectors,
      placement: selectors.length ? null : placementFor(pick.kind, p.hooks, scriptHint(o)), spec: structuredClone(o.spec), trigger: [...o.trigger],
    };
  });

  // One :root block: every variable once; two picks that disagree on a value are refused.
  const root = new Map<string, { value: string; option: string }>();
  for (const { p } of publicParts_) {
    for (const d of p.root) {
      const had = root.get(d.name);
      if (had && had.value !== d.value) refuse(`${had.option} and ${p.option.id} set ${d.name} to different values (${had.value} and ${d.value}); pick one of them, not both`);
      if (!had) root.set(d.name, { value: d.value, option: p.option.id });
    }
  }
  const rootBlock = root.size ? `:root {\n${[...root].map(([name, { value }]) => `  ${name}: ${value};`).join('\n')}\n}\n\n` : '';
  const optionCss = publicParts_.map(({ kind, p }) => `/* ${kind}: ${p.option.id} */\n${p.css.trimEnd()}\n`).join('\n');
  const css = `${header}\n${rootBlock}${optionCss}`;
  const js = motionJs(header, publicParts_, inp.kit);
  try {
    // Parsed, never run: the picks' scripts with the kit, as one module body (no import or export is left in it).
    new Script(`(async function () {\n'use strict';\n${js}\n})`, { filename: 'motion.js' });
  } catch (e) {
    refuse(`motion.js would not parse (${(e as Error).message}); nothing is written broken`);
  }

  const targets = [...new Set(entries.flatMap((e) => [
    ...(e.classes ?? e.hooks.filter((h) => h.type === 'class').map((h) => h.value)).map((c) => `.${c}`),
    ...e.hooks.filter((h) => h.type === 'attribute').map((h) => h.value.replace(/^([^=]+)=(.*)$/, '[$1="$2"]')),
  ]))];
  const reduced = reducedMotionCss(targets);

  // Named preferences: each outsideBudget pick, with only the findings the guard reports on its own CSS (D-F).
  const prefs: MotionPreference[] = [];
  entries.forEach((e, i) => {
    const pick = picks[i];
    if (!pick.outsideBudget) return;
    if (e.source === 'private') {
      prefs.push({
        id: e.option, selector: classSelector(e.hooks.map((h) => h.value)), allows: ALLOWS_NOTHING, pickedBy: pick.pickedBy, decided: pick.date,
        panel: 'no panel view yet', reason: 'private package; its CSS is not in this patch',
      });
      return;
    }
    const { p } = publicParts_.find((x) => x.p.option.id === e.option)!;
    const found = runGuard(p.css, []).filter((f) => ALLOWABLE_RULES.includes(f.rule) && pick.trips.includes(f.rule));
    const shown = new Set(found.map((f) => f.rule));
    const specOnly = pick.trips.filter((t) => !shown.has(t));
    prefs.push({
      id: e.option, selector: classSelector(p.classes), allows: allowsFor(found.map((f) => findingText(f.message))), pickedBy: pick.pickedBy, decided: pick.date,
      panel: panelView(inp, p.option, e.kind),
      reason: `Picked from the offer outside the budget: it trips ${pick.trips.join(', ')}${specOnly.length ? `; spec only: ${specOnly.join(', ')} (its script or spec, not its CSS)` : ''}. A pick, not an Ariadne check.`,
    });
  });

  // The guard copy must pass on the patch's CSS: each pick's own rules first (so a refusal names the option), then the whole patch.
  for (const { kind, p } of publicParts_) {
    const own = prefs.filter((x) => x.id === p.option.id);
    const left = runGuard(p.css, own).filter((f) => f.rule !== 'reduced-motion');
    if (left.length) refuse(`${p.option.id} (${kind}): the budget guard finds ${left.map((f) => `"${findingText(f.message)}"`).join(', ')} on its own rules, which no preference of this patch excuses`);
  }
  const left = runGuard(`${css}\n${reduced}`, prefs);
  if (left.length) refuse(`the budget guard fails on the patch's CSS: ${left.map((f) => `"${findingText(f.message)}"`).join(', ')}`);

  const classMap: ClassMapFile = {
    schema: CLASS_MAP_SCHEMA, kind: CLASS_MAP_KIND, beta: true, run: inp.picks.run, catalogue: { tag: inp.pin.tag, commit: inp.pin.commit }, entries,
  };
  return {
    files: {
      'motion.css': css,
      'motion.js': js,
      'class-map.json': `${JSON.stringify(classMap, null, 2)}\n`,
      'reduced-motion.css': reduced,
      [GUARD_COPY_FILE]: guardCopyText(prefs),
      'CHANGES.md': changesMd(inp, entries, picks, prefs),
    } as Record<PatchFile, string>,
    entries,
    preferences: prefs,
  };
}

// ---------- --out and the writes (D-H) ----------

/** The folder to write, checked: new or empty, not a link, never the run folder or inside it, never the repo. */
export function checkOut(out: string, runDir: string, repoRoot: string = REPO_ROOT): string {
  const target = writeTarget(out);
  if (target === null) refuse('--out cannot be resolved (a ".." part, or a link that goes nowhere); give a plain folder path');
  let st: ReturnType<typeof lstatSync> | null = null;
  try {
    st = lstatSync(out);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') refuse(`--out cannot be read (${(e as NodeJS.ErrnoException).code ?? 'error'})`);
  }
  if (st?.isSymbolicLink()) refuse('--out is a symbolic link; give the folder itself');
  if (pathsOverlap(target as string, runDir)) refuse('--out is the run folder or inside it (or holds it); apply only reads the run');
  if (pathsOverlap(target as string, repoRoot)) refuse('--out is inside the Ariadne repo (or holds it); write the patch somewhere else');
  if (st && !st.isDirectory()) refuse('--out exists and is not a folder');
  if (st && readdirSync(out).length > 0) refuse('--out is not empty; give a new or empty folder (nothing in it is replaced)');
  return target as string;
}

/** A write that failed part way: `written` were written (whole), `failed` was not. */
export class PatchWriteError extends Error {
  constructor(readonly written: string[], readonly failed: string, cause: unknown) {
    super(`could not write ${failed}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
  }
}

/**
 * Writes the six files into `out` (made 0700, or tightened to it): each to a ".check-" name beside it (mode 0600,
 * `writeFile`, default writePrivateAtomic), read back and compared with the built text, then renamed. A failure leaves
 * no ".check-" file and throws PatchWriteError naming the files already written.
 */
export function writePatch(out: string, files: Record<PatchFile, string>, writeFile: (path: string, text: string) => void = writePrivateAtomic): void {
  ensurePrivateDir(out);
  const written: string[] = [];
  for (const name of PATCH_FILES) {
    const path = join(out, name);
    const check = `${path}.check-${process.pid}-${randomBytes(4).toString('hex')}`;
    try {
      writeFile(check, files[name]);
      if (readFileSync(check, 'utf8') !== files[name]) throw new Error('it did not read back as written');
      renameSync(check, path);
    } catch (e) {
      rmSync(check, { force: true });
      throw new PatchWriteError([...written], name, e);
    }
    written.push(name);
  }
}

// ---------- the command ----------

export interface ApplyDeps {
  /** The catalogue pin file and loader, as for `motion offer` (null: not fetched). */
  cataloguePinFile?: string;
  loadCatalogue?: (pin: MotionCataloguePin) => MotionCatalogue | null;
  /** The pinned dist/motion-kit.js text (default: beside the pinned catalogue.json), or null. */
  loadKit?: (pin: MotionCataloguePin) => string | null;
  /** The private checkout finder and loader (as OfferDeps), used only when a pick is private. */
  findCheckout?: typeof findCheckout;
  loadMotion?: typeof loadMotion;
  /** Writes one file mode 0600 (default writePrivateAtomic); tests make one fail. */
  writeFile?: (path: string, text: string) => void;
}

/** Home folders a message must not name (failReason adds HOME and TMPDIR). */
const homeRoots = (c: Checkout | null = null) => [ariadneHome(), process.env.ARIADNE_DOSTAL_TOOLS_DIR, c?.dir, homedir()];
export const applyReason = (msg: string, extra: readonly (string | null | undefined)[] = []): string => failReason(msg, null, [...extra, ...homeRoots()]);

/** The --map values: kind to selector list. Syntax only here (the kinds are checked against the catalogue and picks later). */
export function parseMaps(values: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const v of values) {
    const bad = (why: string): never => {
      throw new ApplyUsageError(`--map ${shownText(v)}: ${why}`);
    };
    const at = v.indexOf('=');
    if (at < 0) bad('needs <kind>=<css>');
    const kind = v.slice(0, at).trim();
    const css = v.slice(at + 1).trim();
    if (!kind) bad('names no kind (<kind>=<css>)');
    if (!MOTION_ID_RE.test(kind)) bad('the kind is not a kind id (a-z, 0-9 and -)');
    if (!css) bad('names no selector');
    if (css.length > MAP_CSS_MAX) bad(`the selector is over ${MAP_CSS_MAX} characters`);
    if (/[{};]|[\u0000-\u001f\u007f]/.test(css)) bad('the selector must be a selector list only (no {, } or ;)');
    if (out.has(kind)) bad(`gives ${kind} twice; one --map per kind`);
    out.set(kind, css);
  }
  return out;
}

const defaultKit = (pin: MotionCataloguePin): string | null => {
  const path = join(dirname(pinnedCataloguePath(pin)), 'motion-kit.js');
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
};

/** The class names of each private pick, from the checkout; refused (naming only its id and display name) when it cannot be read safely. */
async function privateClasses(picks: MotionPick[], offer: MotionOfferFile, deps: ApplyDeps): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const priv = picks.filter((p) => p.source === 'private');
  if (priv.length === 0) return out;
  const listed = (p: MotionPick) => offer.kinds.find((k) => k.kind === p.kind)?.private.find((e) => e.id === p.option);
  const cannot = (p: MotionPick, why: string): never => {
    const name = listed(p)?.name;
    return refuse(`the private pick ${p.option}${name ? ` ("${name}")` : ''} cannot be written: ${why}`);
  };
  for (const p of priv) if (!listed(p)) cannot(p, `${MOTION_OFFER_FILE} does not list it as a private entry for ${p.kind}`);
  let checkout: Checkout;
  try {
    const c = (deps.findCheckout ?? findCheckout)(readPin());
    if ('missing' in c) return cannot(priv[0], 'no private checkout is there (set ARIADNE_DOSTAL_TOOLS_DIR, or fetch the pinned one)');
    checkout = c;
  } catch {
    return cannot(priv[0], 'the private checkout cannot be found');
  }
  let selectors: ReadonlyMap<string, string> | undefined;
  try {
    selectors = (await (deps.loadMotion ?? loadMotion)(checkout)).classSelectors;
  } catch {
    return cannot(priv[0], 'the private checkout cannot be loaded (not a built checkout)');
  }
  for (const p of priv) {
    const sel = selectors?.get(p.option);
    if (sel === undefined) cannot(p, 'the private package has no such transition of its own');
    const classes = privateClassNames(sel);
    if (!classes) cannot(p, `its class selector is not a plain list of classes (at most ${PRIVATE_CSS_MAX} characters)`);
    out.set(p.option, classes!);
  }
  return out;
}

const usage = (line: string | null): number => {
  console.error(`${line ? `${line}\n` : ''}Usage:\n${MOTION_USAGE}`);
  return 2;
};

/** `ariadne motion apply ...`: the patch, or (with --check) the check of a patched build (src/motion/apply-check.ts). */
export async function applyCommand(argv: string[], deps: ApplyDeps & { check?: (argv: string[]) => Promise<number> } = {}): Promise<number> {
  let values: Record<string, string | boolean | string[] | undefined>;
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: argv, allowPositionals: true, strict: true,
      options: { out: { type: 'string' }, map: { type: 'string', multiple: true }, check: { type: 'string' }, patch: { type: 'string' }, run: { type: 'string' }, json: { type: 'boolean' } },
    }));
  } catch (e) {
    return usage((e as Error).message);
  }
  if (values.check !== undefined) {
    if (positionals.length || values.out !== undefined || values.map !== undefined) return usage('motion apply --check takes a URL, --patch, and optionally --run and --json; no picks file, --out or --map');
    return deps.check ? deps.check(argv) : usage('motion apply --check is not available here');
  }
  if (positionals.length !== 1 || typeof values.out !== 'string') return usage('motion apply takes one motion-picks.json and --out <dir>');
  if (values.patch !== undefined || values.run !== undefined || values.json !== undefined) return usage('--patch, --run and --json go with --check only');
  let maps: Map<string, string>;
  try {
    maps = parseMaps((values.map as string[] | undefined) ?? []);
  } catch (e) {
    if (e instanceof ApplyUsageError) return usage(e.message);
    throw e;
  }

  const picksPath = resolve(positionals[0]);
  const runDir = dirname(picksPath);
  const name = basename(picksPath);
  let patch: Patch;
  let out: string;
  try {
    let text: string | null;
    try {
      text = readContractFile(picksPath, MOTION_PICKS_MAX_BYTES);
    } catch (e) {
      throw new ApplyRefused(`${name}: ${e instanceof ContractReadError ? e.message : 'cannot be opened'}`);
    }
    if (text === null) refuse(`${name}: cannot be opened (there is no such file)`);
    let pin: MotionCataloguePin;
    let catalogue: MotionCatalogue | null;
    try {
      pin = readMotionCataloguePin(deps.cataloguePinFile);
      catalogue = deps.loadCatalogue ? deps.loadCatalogue(pin) : readMotionCatalogue(pinnedCataloguePath(pin));
    } catch (e) {
      return refuseExit((e as Error).message);
    }
    if (!catalogue) refuse(`the pinned motion catalogue (${pin.tag}, ${pin.commit.slice(0, 7)}) is not fetched; run \`${MOTION_CATALOGUE_FETCH}\``);
    const cat = catalogue as MotionCatalogue;
    let picks: MotionPicksFile;
    try {
      picks = parseMotionPicks(text as string, name, cat);
    } catch (e) {
      if (e instanceof MotionPicksError) throw new ApplyRefused(e.message);
      throw e;
    }
    if (picks.catalogue.commit !== pin.commit) refuse(`${name}: was made from catalogue commit ${picks.catalogue.commit.slice(0, 7)}, not the pinned ${pin.commit.slice(0, 7)}; pick again on the offer page`);
    if (picks.picks.length === 0) refuse(`${name}: has no picks: nothing to apply`);
    let offer: MotionOfferFile | null;
    try {
      offer = readMotionOffer(runDir, cat);
    } catch (e) {
      if (e instanceof MotionOfferError) throw new ApplyRefused(`${MOTION_OFFER_FILE} beside ${name} cannot be read: ${e.message}`);
      throw e;
    }
    if (!offer) refuse(`there is no ${MOTION_OFFER_FILE} beside ${name}; run \`ariadne motion offer\` on the run first`);
    const off = offer as MotionOfferFile;
    if (off.catalogue.commit !== pin.commit) refuse(`${MOTION_OFFER_FILE} was built from catalogue commit ${off.catalogue.commit.slice(0, 7)}, not the pinned ${pin.commit.slice(0, 7)}; build it again`);
    if (off.run !== picks.run) refuse(`${MOTION_OFFER_FILE} is for run ${off.run}, not ${picks.run} (the run ${name} is for)`);
    // --map kinds: catalogue kinds with a pick.
    const kindIds = new Set(cat.kinds.map((k) => k.id));
    for (const kind of maps.keys()) {
      if (!kindIds.has(kind)) return usage(`--map ${kind}=...: ${kind} is not a catalogue kind`);
      if (!picks.picks.some((p) => p.kind === kind)) return usage(`--map ${kind}=...: there is no pick for ${kind}`);
    }
    const privateMap = await privateClasses(picks.picks, off, deps);
    patch = buildPatch({ picks, offer: off, catalogue: cat, pin, kit: () => (deps.loadKit ?? defaultKit)(pin), maps, privateClasses: privateMap });
    out = checkOut(values.out as string, runDir);
  } catch (e) {
    if (e instanceof ApplyRefused) return refuseExit(e.message);
    throw e;
  }

  try {
    writePatch(out, patch.files, deps.writeFile);
  } catch (e) {
    if (!(e instanceof PatchWriteError)) throw e;
    const why = applyReason(e.cause instanceof Error ? e.cause.message : String(e.cause), [out]);
    console.error(`motion apply failed: could not write ${e.failed} (${why}); ${e.written.length ? `already written: ${e.written.join(', ')}` : 'nothing written'}`);
    return 1;
  }
  console.log(`motion apply (beta): wrote a patch for a person to apply, in ${basename(out)}: ${PATCH_FILES.join(', ')}`);
  for (const e of patch.entries) {
    const where = e.selectors.length ? `on ${e.selectors.map((s) => s.css).join(', ')}` : 'no selector (placement note in class-map.json)';
    const budget = e.source === 'private'
      ? 'class names and its import line only'
      : patch.preferences.some((x) => x.id === e.option) ? 'outside the budget: a named preference' : 'inside the budget';
    console.log(`  ${e.kind} ${e.option} (${e.source}, ${budget}): ${e.hooks.map((h) => `${h.type} ${h.value}`).join(', ')} ${where}`);
  }
  console.log(`  ${patch.preferences.length} named preference${patch.preferences.length === 1 ? '' : 's'} in ${GUARD_COPY_FILE} (run it with \`node --test ${GUARD_COPY_FILE}\` in the patch folder)`);
  console.log('  nothing was pushed and no other repository or Ariadne check was changed; after applying it, check the build with `ariadne motion apply --check <url> --patch <dir>`');
  return 0;
}

function refuseExit(message: string): number {
  console.error(`motion apply refused: ${applyReason(message)}; nothing written`);
  return 1;
}
