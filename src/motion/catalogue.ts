// The pinned public motion catalogue (D24, motion grading, beta): dostal-tools'
// motion-kit/catalogue/dist/catalogue.json (kind `dostal-motion-catalogue`, schema 1) and the budget it is
// labelled against, motion-kit/budget.json (kind `dostal-motion-budget`, schema 1). Types and strict readers
// only. The pin is configs/motion-catalogue.json, scripts/motion-catalogue.sh fetches it, and the tests read the
// vendored copy in test/fixtures/motion-catalogue/ (docs/reference.md "Motion catalogue pin").
//
// Version rule (as Q5 and Q6, src/motion/contract.ts): a reader refuses an unknown `schema` or `kind` with an
// Unsupported...Error, and every message starts with the file's name; fields it does not know are dropped from
// what it returns. An absent file means "not fetched" (readMotionCatalogue returns null), never an error.
//
// The catalogue is public data from a pinned commit, not user input: `use.css` and `use.js` are code, often
// multi-line and thousands of characters long (and `use.css` may be empty), so they are checked as strings
// under a length cap only, not as the bounded single-line text of the Q5 contract.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homePath } from '../paths.ts';

export const MOTION_CATALOGUE_SCHEMA = 1;
export const MOTION_CATALOGUE_KIND = 'dostal-motion-catalogue';
export const MOTION_BUDGET_SCHEMA = 1;
export const MOTION_BUDGET_KIND = 'dostal-motion-budget';

/** What starts an option's motion, and the other closed lists of the option format (motion-kit/catalogue/README.md). */
export const MOTION_TRIGGERS = ['hover', 'focus', 'press', 'enter', 'load', 'scroll', 'change', 'navigate'] as const;
export const MOTION_LIVELINESS = ['calm', 'lively', 'playful'] as const;
export const MOTION_LAYOUTS = ['stable', 'changes'] as const;
/** Who picked an option, as a role, never a person's name. */
export const MOTION_PICK_ROLES = ['owner', 'client', 'user', 'team'] as const;
export type MotionTrigger = (typeof MOTION_TRIGGERS)[number];
export type MotionLiveliness = (typeof MOTION_LIVELINESS)[number];
export type MotionLayout = (typeof MOTION_LAYOUTS)[number];
export type MotionPickRole = (typeof MOTION_PICK_ROLES)[number];

/** Longest prose field (a name, what a person sees, a reason) and longest code field (`use.css`, `use.js`). */
const TEXT_MAX = 2000;
const CODE_MAX = 100_000;
const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SHA_RE = /^[0-9a-f]{40}$/;
const SEMVER_RE = /^\d+\.\d+\.\d+$/;

// ---------- Types ----------

/** One rule of the budget: a stable id (the ids an option's `budget.trips` names) and its limits as data. */
export interface MotionBudgetRule {
  id: string;
  says: string;
  /** The rule's numbers and strings, as budget.json has them (`{ maxMs: 320 }`, `{}`...). */
  limit: Record<string, unknown>;
}

export interface MotionBudget {
  schema: typeof MOTION_BUDGET_SCHEMA;
  kind: typeof MOTION_BUDGET_KIND;
  name: string;
  /** Where the rules come from: Ariadne's guard (`motionBudget` in test/ui-motion-guard.test.ts) at a commit. */
  source: { repo: string; file: string; function: string; commit: string; note: string };
  rules: MotionBudgetRule[];
}

export interface MotionCatalogueKind {
  id: string;
  name: string;
  /** A core kind holds at least ten options at release; an extra kind has no minimum. */
  core: boolean;
}

/** How the option really behaves, script included. */
export interface MotionOptionSpec {
  durationMs: number;
  easing: string;
  travelPx: number;
  scale: [number, number] | null;
  properties: string[];
}

/** The option's budget label: the budget.json rule ids it breaks; `fits` is true exactly when there are none. */
export interface MotionOptionBudget {
  fits: boolean;
  trips: string[];
}

/** One time the option was offered somewhere, the panel's mean and whether it was picked (by a role). */
export interface MotionOptionHistory {
  site: string;
  date: string;
  offeredAs: string;
  panelMean: number | null;
  flags: string[];
  picked: boolean;
  pickedBy: MotionPickRole | null;
}

export interface MotionOptionSource {
  title: string;
  url: string;
  licence: string;
  took: string;
}

export interface MotionOption {
  id: string;
  kind: string;
  alsoFits: string[];
  name: string;
  sees: string;
  trigger: MotionTrigger[];
  spec: MotionOptionSpec;
  liveliness: MotionLiveliness;
  budget: MotionOptionBudget;
  reducedMotion: string;
  /** What a keyboard user sees instead of the hover; set whenever `trigger` has `hover`. */
  hoverTwin: string | null;
  touch: string;
  layout: MotionLayout;
  /** The code a person copies: `css` (may be empty) and `js` (null when the option has none). */
  use: { css: string; js: string | null };
  demo: string;
  history: MotionOptionHistory[];
  sources: MotionOptionSource[];
}

export interface MotionCatalogue {
  schema: typeof MOTION_CATALOGUE_SCHEMA;
  kind: typeof MOTION_CATALOGUE_KIND;
  version: string;
  budget: MotionBudget;
  kinds: MotionCatalogueKind[];
  options: MotionOption[];
}

// ---------- Errors ----------

/** A catalogue or budget file that breaks its format (malformed JSON, a missing or wrong field). */
export class MotionCatalogueError extends Error {}
/** catalogue.json has a `schema` or `kind` this code does not read. */
export class UnsupportedMotionCatalogueError extends MotionCatalogueError {}
/** budget.json has a `schema` or `kind` this code does not read. */
export class UnsupportedMotionBudgetError extends MotionCatalogueError {}

// ---------- Validation ----------

type Obj = Record<string, unknown>;

const isPlainObject = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The field checks of one file: every message starts with the file's name. */
class Check {
  constructor(private readonly file: string) {}

  fail(field: string, rule: string): never {
    throw new MotionCatalogueError(`${this.file}: ${field} ${rule}`);
  }

  obj(v: unknown, field: string): Obj {
    if (!isPlainObject(v)) this.fail(field, 'must be an object');
    return v;
  }

  arr(v: unknown, field: string): unknown[] {
    if (!Array.isArray(v)) this.fail(field, 'must be an array');
    return v;
  }

  /** Prose: a non-empty string up to TEXT_MAX characters (it may hold any character a sentence can). */
  text(v: unknown, field: string): string {
    if (typeof v !== 'string' || v.trim() === '') this.fail(field, 'must be a non-empty string');
    if (v.length > TEXT_MAX) this.fail(field, `is longer than ${TEXT_MAX} characters`);
    return v;
  }

  textOrNull(v: unknown, field: string): string | null {
    return v === undefined || v === null ? null : this.text(v, field);
  }

  /** Code: any string up to CODE_MAX characters, empty and multi-line included. */
  code(v: unknown, field: string): string {
    if (typeof v !== 'string') this.fail(field, 'must be a string');
    if (v.length > CODE_MAX) this.fail(field, `is longer than ${CODE_MAX} characters`);
    return v;
  }

  match(v: unknown, field: string, re: RegExp, what: string): string {
    if (typeof v !== 'string' || !re.test(v)) this.fail(field, `must be ${what}`);
    return v;
  }

  id(v: unknown, field: string): string {
    return this.match(v, field, ID_RE, 'an id (a-z, 0-9 and -)');
  }

  num(v: unknown, field: string, min = 0): number {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min) this.fail(field, `must be a number >= ${min}`);
    return v;
  }

  bool(v: unknown, field: string): boolean {
    if (typeof v !== 'boolean') this.fail(field, 'must be true or false');
    return v;
  }

  oneOf<T extends string>(v: unknown, field: string, allowed: readonly T[]): T {
    if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) this.fail(field, `must be one of ${allowed.join(', ')}`);
    return v as T;
  }

  /** A list of unique values, each checked by `each`. */
  unique<T>(v: unknown, field: string, each: (x: unknown, f: string) => T): T[] {
    const out = this.arr(v, field).map((x, i) => each(x, `${field}[${i}]`));
    const seen = new Set<T>();
    for (const [i, x] of out.entries()) {
      if (seen.has(x)) this.fail(`${field}[${i}]`, `repeats ${JSON.stringify(x)}`);
      seen.add(x);
    }
    return out;
  }
}

function parseJson(text: string, file: string): Obj {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new MotionCatalogueError(`${file}: is not valid JSON: ${(e as Error).message}`);
  }
  if (!isPlainObject(raw)) throw new MotionCatalogueError(`${file}: must be a JSON object`);
  return raw;
}

/** The budget's fields (after its schema and kind are checked), at `prefix` in the file. */
function budgetBody(c: Check, raw: Obj, prefix: string): MotionBudget {
  const at = (f: string) => (prefix ? `${prefix}.${f}` : f);
  const s = c.obj(raw.source, at('source'));
  const ids = new Set<string>();
  const rules = c.arr(raw.rules, at('rules')).map((v, i): MotionBudgetRule => {
    const f = at(`rules[${i}]`);
    const o = c.obj(v, f);
    const id = c.id(o.id, `${f}.id`);
    if (ids.has(id)) c.fail(`${f}.id`, `repeats ${id}`);
    ids.add(id);
    return { id, says: c.text(o.says, `${f}.says`), limit: structuredClone(c.obj(o.limit, `${f}.limit`)) };
  });
  if (rules.length === 0) c.fail(at('rules'), 'must name at least one rule');
  return {
    schema: MOTION_BUDGET_SCHEMA,
    kind: MOTION_BUDGET_KIND,
    name: c.text(raw.name, at('name')),
    source: {
      repo: c.text(s.repo, at('source.repo')),
      file: c.text(s.file, at('source.file')),
      function: c.text(s.function, at('source.function')),
      commit: c.match(s.commit, at('source.commit'), SHA_RE, 'a full commit SHA (40 lowercase hex)'),
      note: c.text(s.note, at('source.note')),
    },
    rules,
  };
}

function option(c: Check, v: unknown, f: string, kinds: ReadonlySet<string>, ruleIds: ReadonlySet<string>): MotionOption {
  const o = c.obj(v, f);
  const id = c.id(o.id, `${f}.id`);
  const kind = c.oneOf(o.kind, `${f}.kind`, [...kinds]);
  const alsoFits = o.alsoFits === undefined ? [] : c.unique(o.alsoFits, `${f}.alsoFits`, (x, g) => c.oneOf(x, g, [...kinds]));
  if (alsoFits.includes(kind)) c.fail(`${f}.alsoFits`, `repeats its own kind ${kind}`);
  const trigger = c.unique(o.trigger, `${f}.trigger`, (x, g) => c.oneOf(x, g, MOTION_TRIGGERS));
  if (trigger.length === 0) c.fail(`${f}.trigger`, 'must name at least one trigger');

  const sp = c.obj(o.spec, `${f}.spec`);
  let scale: [number, number] | null = null;
  if (sp.scale !== null) {
    const pair = c.arr(sp.scale, `${f}.spec.scale`);
    if (pair.length !== 2) c.fail(`${f}.spec.scale`, 'must be null or [min, max]');
    scale = [c.num(pair[0], `${f}.spec.scale[0]`), c.num(pair[1], `${f}.spec.scale[1]`)];
    if (scale[0] > scale[1]) c.fail(`${f}.spec.scale`, `must be [min, max] with min <= max, not ${JSON.stringify(scale)}`);
  }
  const spec: MotionOptionSpec = {
    durationMs: c.num(sp.durationMs, `${f}.spec.durationMs`),
    easing: c.text(sp.easing, `${f}.spec.easing`),
    travelPx: c.num(sp.travelPx, `${f}.spec.travelPx`),
    scale,
    properties: c.unique(sp.properties, `${f}.spec.properties`, (x, g) => c.text(x, g)),
  };

  const b = c.obj(o.budget, `${f}.budget`);
  // A wrong trip names the option and quotes the value: `<file>: <option id>: budget.trips "x" is not a budget.json rule id`.
  const trips = c.unique(b.trips, `${f}.budget.trips`, (x) => {
    if (typeof x !== 'string' || !ruleIds.has(x)) {
      c.fail(`${id}:`, `budget.trips ${JSON.stringify(x)} is not a budget.json rule id (${[...ruleIds].join(', ')})`);
    }
    return x;
  });
  const fits = c.bool(b.fits, `${f}.budget.fits`);
  if (fits !== (trips.length === 0)) c.fail(`${f}.budget.fits`, `must be ${trips.length === 0} when trips has ${trips.length} rule(s)`);

  const hoverTwin = c.textOrNull(o.hoverTwin, `${f}.hoverTwin`);
  if (trigger.includes('hover') && hoverTwin === null) c.fail(`${f}.hoverTwin`, 'is required when trigger has hover');

  const u = c.obj(o.use, `${f}.use`);
  const history = o.history === undefined ? [] : c.arr(o.history, `${f}.history`).map((x, i): MotionOptionHistory => {
    const g = `${f}.history[${i}]`;
    const h = c.obj(x, g);
    // As dostal-tools' own validate.mjs (historyProblems): panelMean is 0 to 10, and pickedBy is a role exactly when
    // picked is true (absent or null otherwise).
    let panelMean: number | null = null;
    if (h.panelMean !== undefined && h.panelMean !== null) {
      panelMean = c.num(h.panelMean, `${g}.panelMean`);
      if (panelMean > 10) c.fail(`${g}.panelMean`, `must be a number from 0 to 10, not ${panelMean}`);
    }
    const picked = c.bool(h.picked, `${g}.picked`);
    const pickedBy = h.pickedBy === undefined || h.pickedBy === null ? null : c.oneOf(h.pickedBy, `${g}.pickedBy`, MOTION_PICK_ROLES);
    if (picked !== (pickedBy !== null)) {
      c.fail(`${g}.pickedBy`, picked ? `must be a role (${MOTION_PICK_ROLES.join(', ')}) when picked is true` : 'is only set when picked is true');
    }
    return {
      site: c.text(h.site, `${g}.site`),
      date: c.match(h.date, `${g}.date`, DATE_RE, 'a date (YYYY-MM-DD)'),
      offeredAs: c.text(h.offeredAs, `${g}.offeredAs`),
      panelMean,
      flags: h.flags === undefined ? [] : c.arr(h.flags, `${g}.flags`).map((y, k) => c.text(y, `${g}.flags[${k}]`)),
      picked,
      pickedBy,
    };
  });
  const sources = c.arr(o.sources, `${f}.sources`).map((x, i): MotionOptionSource => {
    const g = `${f}.sources[${i}]`;
    const s = c.obj(x, g);
    return {
      title: c.text(s.title, `${g}.title`),
      url: c.match(s.url, `${g}.url`, /^https:\/\/\S+$/, 'an https URL'),
      licence: c.text(s.licence, `${g}.licence`),
      took: c.text(s.took, `${g}.took`),
    };
  });
  if (sources.length === 0) c.fail(`${f}.sources`, 'must name at least one source');

  return {
    id,
    kind,
    alsoFits,
    name: c.text(o.name, `${f}.name`),
    sees: c.text(o.sees, `${f}.sees`),
    trigger,
    spec,
    liveliness: c.oneOf(o.liveliness, `${f}.liveliness`, MOTION_LIVELINESS),
    budget: { fits, trips },
    reducedMotion: c.text(o.reducedMotion, `${f}.reducedMotion`),
    hoverTwin,
    touch: c.text(o.touch, `${f}.touch`),
    layout: c.oneOf(o.layout, `${f}.layout`, MOTION_LAYOUTS),
    use: { css: c.code(u.css, `${f}.use.css`), js: u.js === undefined || u.js === null ? null : c.code(u.js, `${f}.use.js`) },
    demo: c.id(o.demo, `${f}.demo`),
    history,
    sources,
  };
}

// ---------- Readers ----------

/**
 * Parses dostal-tools' motion-kit/budget.json. `file` names it in every message (default `budget.json`).
 * Throws UnsupportedMotionBudgetError for another schema or kind, and MotionCatalogueError for anything else.
 */
export function parseMotionBudget(text: string, file = 'budget.json'): MotionBudget {
  const raw = parseJson(text, file);
  if (raw.schema !== MOTION_BUDGET_SCHEMA) throw new UnsupportedMotionBudgetError(`${file}: unsupported schema ${JSON.stringify(raw.schema)} (expected ${MOTION_BUDGET_SCHEMA})`);
  if (raw.kind !== MOTION_BUDGET_KIND) throw new UnsupportedMotionBudgetError(`${file}: unsupported kind ${JSON.stringify(raw.kind)} (expected ${MOTION_BUDGET_KIND})`);
  return budgetBody(new Check(file), raw, '');
}

/**
 * Parses dostal-tools' motion-kit/catalogue/dist/catalogue.json. `file` names it in every message (default
 * `catalogue.json`). Throws UnsupportedMotionCatalogueError for another schema or kind (of the file or of its
 * embedded budget), and MotionCatalogueError for anything else wrong: a missing field, an option whose kind is
 * not in `kinds`, a trip that is not one of the embedded budget's rule ids, a repeated id. Unknown fields are
 * dropped.
 */
export function parseMotionCatalogue(text: string, file = 'catalogue.json'): MotionCatalogue {
  const raw = parseJson(text, file);
  if (raw.schema !== MOTION_CATALOGUE_SCHEMA) throw new UnsupportedMotionCatalogueError(`${file}: unsupported schema ${JSON.stringify(raw.schema)} (expected ${MOTION_CATALOGUE_SCHEMA})`);
  if (raw.kind !== MOTION_CATALOGUE_KIND) throw new UnsupportedMotionCatalogueError(`${file}: unsupported kind ${JSON.stringify(raw.kind)} (expected ${MOTION_CATALOGUE_KIND})`);
  const c = new Check(file);
  const version = c.match(raw.version, 'version', SEMVER_RE, 'a semver string');
  const b = c.obj(raw.budget, 'budget');
  if (b.schema !== MOTION_BUDGET_SCHEMA || b.kind !== MOTION_BUDGET_KIND) {
    throw new UnsupportedMotionCatalogueError(`${file}: unsupported budget ${JSON.stringify({ schema: b.schema, kind: b.kind })} (expected schema ${MOTION_BUDGET_SCHEMA}, kind ${MOTION_BUDGET_KIND})`);
  }
  const budget = budgetBody(c, b, 'budget');
  const kindIds = new Set<string>();
  const kinds = c.arr(raw.kinds, 'kinds').map((v, i): MotionCatalogueKind => {
    const o = c.obj(v, `kinds[${i}]`);
    const id = c.id(o.id, `kinds[${i}].id`);
    if (kindIds.has(id)) c.fail(`kinds[${i}].id`, `repeats ${id}`);
    kindIds.add(id);
    return { id, name: c.text(o.name, `kinds[${i}].name`), core: c.bool(o.core, `kinds[${i}].core`) };
  });
  if (kinds.length === 0) c.fail('kinds', 'must name at least one kind');
  const ruleIds = new Set(budget.rules.map((r) => r.id));
  const optionIds = new Set<string>();
  const options = c.arr(raw.options, 'options').map((v, i) => {
    const o = option(c, v, `options[${i}]`, kindIds, ruleIds);
    if (optionIds.has(o.id)) c.fail(`options[${i}].id`, `repeats ${o.id}`);
    optionIds.add(o.id);
    return o;
  });
  return { schema: MOTION_CATALOGUE_SCHEMA, kind: MOTION_CATALOGUE_KIND, version, budget, kinds, options };
}

/** The file's text, or null when it does not exist. Any other read error is a MotionCatalogueError naming the path (cause: the error). */
function readIfPresent(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new MotionCatalogueError(`${path}: ${(e as Error).message}`, { cause: e });
  }
}

/** The catalogue at `path`, or null when there is no file there (not fetched). Errors name the path. */
export function readMotionCatalogue(path: string): MotionCatalogue | null {
  const text = readIfPresent(path);
  return text === null ? null : parseMotionCatalogue(text, path);
}

// ---------- The pin (configs/motion-catalogue.json) ----------

/** configs/motion-catalogue.json: where the public catalogue comes from (scripts/motion-catalogue.sh fetches it). */
export interface MotionCataloguePin {
  repo: string;
  tag: string;
  commit: string;
  /** The catalogue file's path in the repo (motion-kit/catalogue/dist/catalogue.json). */
  catalogue: string;
  /** The budget file's path in the repo (motion-kit/budget.json). */
  budget: string;
}

export const MOTION_CATALOGUE_PIN_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'configs', 'motion-catalogue.json');
/** The fetch command a refusal names when the pinned catalogue is not there. */
export const MOTION_CATALOGUE_FETCH = 'scripts/env.sh scripts/motion-catalogue.sh';

/** A relative path in the repo, as scripts/motion-catalogue.sh allows it: letters, digits, . _ - and /, no `..`, no .git part. */
const REPO_PATH_RE = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;

/**
 * Reads configs/motion-catalogue.json (or `file`) with the checks scripts/motion-catalogue.sh makes before it fetches:
 * every key a string, `commit` a full 40-hex SHA, `catalogue` and `budget` relative paths in the repo without `..` or a
 * `.git` part, and the catalogue in a folder. Throws MotionCatalogueError naming the pin file and the key.
 */
export function readMotionCataloguePin(file = MOTION_CATALOGUE_PIN_FILE): MotionCataloguePin {
  const name = 'configs/motion-catalogue.json';
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(/*turbopackIgnore: true*/ file, 'utf8'));
  } catch (e) {
    throw new MotionCatalogueError(`${name}: cannot be read: ${(e as Error).message}`);
  }
  if (!isPlainObject(raw)) throw new MotionCatalogueError(`${name}: must be a JSON object`);
  const str = (k: keyof MotionCataloguePin): string => {
    const v = raw[k];
    if (typeof v !== 'string') throw new MotionCatalogueError(`${name}: ${k} must be a string`);
    return v;
  };
  const pin: MotionCataloguePin = { repo: str('repo'), tag: str('tag'), commit: str('commit'), catalogue: str('catalogue'), budget: str('budget') };
  if (!SHA_RE.test(pin.commit)) throw new MotionCatalogueError(`${name}: commit must be a full 40-hex commit SHA, not ${JSON.stringify(pin.commit)}`);
  for (const k of ['catalogue', 'budget'] as const) {
    const p = pin[k];
    if (!REPO_PATH_RE.test(p) || p.includes('..') || `/${p.toLowerCase()}/`.includes('/.git/')) {
      throw new MotionCatalogueError(`${name}: ${k} must be a relative path in the repo, without ".." (letters, digits, . _ - /), not ${JSON.stringify(p)}`);
    }
  }
  if (!pin.catalogue.includes('/')) throw new MotionCatalogueError(`${name}: catalogue must sit in a folder, not ${JSON.stringify(pin.catalogue)}`);
  return pin;
}

/** Where scripts/motion-catalogue.sh puts the pinned catalogue: <ARIADNE_HOME>/deps/motion-catalogue/<commit>/<catalogue>. */
export function pinnedCataloguePath(pin: MotionCataloguePin): string {
  return homePath('deps', 'motion-catalogue', pin.commit, ...pin.catalogue.split('/'));
}
