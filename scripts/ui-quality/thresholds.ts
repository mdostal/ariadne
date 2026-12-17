// The check thresholds of plan ui-quality-passes (contract C9; owner of the first values:
// mobile-projects-harness). The strict reader of scenarios/ui-quality/thresholds.yaml.
//
// scripts/ui-quality/manifest.ts reads two keys of the same file (exception_rules, check_sizes) to
// cross-check the view entries; this reader reads all of it and applies the version rule (outline
// section 2.1): `schema` must be 1, and an unknown key is rejected at every level. Every key below is
// required; a key added later is optional with a default, and any other change bumps `schema`.
//
//   schema                     1
//   source                     where the values come from: design-discussion-3.5, later mobile-addendum
//   target_min_px              number or null
//   target_gap_px              number or null
//   text_min_rem               number or null
//   control_text_min_px_touch  number or null
//   sticky_max_fraction        { <C15 size id>: number or null }
//   scroll_owners_max_phone    number or null
//   chrome_max_fraction_phone  number or null
//   map_max_fraction_phone     number or null
//   lazy_distance_px           number or null (null until clean-checks-gesture-lazy sets it)
//   exception_rules            inline-link: { min_px: number or null, scope: global }
//                              equivalent:  { measure: mirror, scope: per-view }
//   check_sizes                { check-<1..11>: [C15 size ids] }: where a check runs; where this map is
//                              silent, at every size the view's entry lists (manifest.ts sizesForCheck)
//
// A null threshold is not set yet. A test that needs it is skipped and listed with the threshold's
// name (ui/e2e/mobile/known-failures.ts, nullThresholds and skipForNullThresholds); a skipped test never
// counts as holding.
//
// YAML is parsed only through manifest.ts readYaml (SEC MIN-3); this file does not import the parser.
import { relative, sep } from 'node:path';
import { describe, loadSizes, ManifestError, readYaml, REPO_ROOT, SIZES_PATH, THRESHOLDS_PATH, type SizesTable } from './manifest.ts';

/** The scalar thresholds: a number, or null while not set. */
export const SCALAR_KEYS = [
  'target_min_px', 'target_gap_px', 'text_min_rem', 'control_text_min_px_touch', 'scroll_owners_max_phone',
  'chrome_max_fraction_phone', 'map_max_fraction_phone', 'lazy_distance_px',
] as const;
export type ScalarKey = (typeof SCALAR_KEYS)[number];

const TOP_KEYS = ['schema', 'source', ...SCALAR_KEYS, 'sticky_max_fraction', 'exception_rules', 'check_sizes'] as const;
/** Each exception rule's keys and the fixed values of its non-numeric keys. */
const RULES: Record<string, { keys: readonly string[]; fixed: Record<string, string> }> = {
  'inline-link': { keys: ['min_px', 'scope'], fixed: { scope: 'global' } },
  equivalent: { keys: ['measure', 'scope'], fixed: { measure: 'mirror', scope: 'per-view' } },
};
const CHECK_KEY_RE = /^check-(?:[1-9]|1[01])$/;
const STICKY_RE = /^sticky_max_fraction\.([a-z][a-z0-9-]*)$/;

export interface CheckThresholds {
  schema: 1;
  source: string;
  target_min_px: number | null;
  target_gap_px: number | null;
  text_min_rem: number | null;
  control_text_min_px_touch: number | null;
  sticky_max_fraction: Record<string, number | null>;
  scroll_owners_max_phone: number | null;
  chrome_max_fraction_phone: number | null;
  map_max_fraction_phone: number | null;
  lazy_distance_px: number | null;
  exception_rules: {
    'inline-link': { min_px: number | null; scope: 'global' };
    equivalent: { measure: 'mirror'; scope: 'per-view' };
  };
  check_sizes: Record<string, string[]>;
}

function shown(path: string): string {
  const rel = relative(REPO_ROOT, path);
  return rel.startsWith('..') || rel === '' ? path : rel.split(sep).join('/');
}

const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Date);
const isThreshold = (v: unknown): v is number | null => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0);

function exactKeys(file: string, where: string, obj: Record<string, unknown>, allowed: readonly string[]): void {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) throw new ManifestError(file, `unknown key "${k}"${where ? ` in ${where}` : ''}`);
  for (const k of allowed) if (!(k in obj)) throw new ManifestError(file, `missing key "${k}"${where ? ` in ${where}` : ''}`);
}

/**
 * Validates an already-parsed thresholds document. `sizes` is the C15 table every size id is checked
 * against. Throws ManifestError naming the file and the reason.
 */
export function parseThresholds(doc: unknown, file: string, sizes: SizesTable): CheckThresholds {
  if (!isMap(doc)) throw new ManifestError(file, 'is not a mapping');
  if (doc.schema !== 1) throw new ManifestError(file, `unknown schema ${describe(doc.schema)}; this reader knows schema 1`);
  exactKeys(file, '', doc, TOP_KEYS);
  if (typeof doc.source !== 'string' || !/^[a-z][a-z0-9.-]*$/.test(doc.source)) throw new ManifestError(file, `source ${describe(doc.source)} is not a lower-case name`);
  for (const k of SCALAR_KEYS) {
    if (!isThreshold(doc[k])) throw new ManifestError(file, `${k} is ${describe(doc[k])}, not a number of 0 or more or null`);
  }
  const sticky = doc.sticky_max_fraction;
  if (!isMap(sticky) || Object.keys(sticky).length === 0) throw new ManifestError(file, 'sticky_max_fraction is not a non-empty mapping of size ids');
  for (const [s, v] of Object.entries(sticky)) {
    if (!(s in sizes)) throw new ManifestError(file, `sticky_max_fraction names the unknown size "${s}"; size ids come only from the C15 sizes table`);
    if (!isThreshold(v)) throw new ManifestError(file, `sticky_max_fraction.${s} is ${describe(v)}, not a number of 0 or more or null`);
  }
  const rules = doc.exception_rules;
  if (!isMap(rules)) throw new ManifestError(file, 'exception_rules is not a mapping');
  exactKeys(file, 'exception_rules', rules, Object.keys(RULES));
  for (const [name, spec] of Object.entries(RULES)) {
    const r = rules[name];
    if (!isMap(r)) throw new ManifestError(file, `exception_rules.${name} is not a mapping`);
    exactKeys(file, `exception_rules.${name}`, r, spec.keys);
    for (const [k, want] of Object.entries(spec.fixed)) {
      if (r[k] !== want) throw new ManifestError(file, `exception_rules.${name}.${k} is ${describe(r[k])}, not "${want}"`);
    }
    if ('min_px' in r && !isThreshold(r.min_px)) throw new ManifestError(file, `exception_rules.${name}.min_px is ${describe(r.min_px)}, not a number of 0 or more or null`);
  }
  const cs = doc.check_sizes;
  if (!isMap(cs)) throw new ManifestError(file, 'check_sizes is not a mapping');
  for (const [k, v] of Object.entries(cs)) {
    if (!CHECK_KEY_RE.test(k)) throw new ManifestError(file, `unknown key "${k}" in check_sizes (check-1 to check-11)`);
    if (!Array.isArray(v) || v.length === 0) throw new ManifestError(file, `check_sizes.${k} is not a non-empty list of size ids`);
    if (new Set(v).size !== v.length) throw new ManifestError(file, `check_sizes.${k} lists a size twice`);
    for (const s of v) {
      if (typeof s !== 'string' || !(s in sizes)) throw new ManifestError(file, `check_sizes.${k} names the unknown size ${describe(s)}; size ids come only from the C15 sizes table`);
    }
  }
  return doc as unknown as CheckThresholds;
}

/** Reads and validates the thresholds file (C9). */
export function readThresholds(path: string = THRESHOLDS_PATH, sizesPath: string = SIZES_PATH): CheckThresholds {
  return parseThresholds(readYaml(path), shown(path), loadSizes(sizesPath));
}

/**
 * The value of one threshold by name: a scalar key, `sticky_max_fraction.<size>` or
 * `exception_rules.inline-link.min_px`. Throws on a name the file does not hold, so a typo is never
 * read as "not set".
 */
export function thresholdValue(t: CheckThresholds, name: string): number | null {
  if ((SCALAR_KEYS as readonly string[]).includes(name)) return t[name as ScalarKey];
  const sticky = name.match(STICKY_RE);
  if (sticky && sticky[1] in t.sticky_max_fraction) return t.sticky_max_fraction[sticky[1]];
  if (name === 'exception_rules.inline-link.min_px') return t.exception_rules['inline-link'].min_px;
  throw new Error(`thresholds: no threshold named "${name}"`);
}
