// The user's own house defaults for the motion offer (D24): <ARIADNE_HOME>/scenarios/motion/house-defaults.yaml.
// The options a person always wants first in a kind, in their order. `ariadne motion offer` ranks them first and
// preselects them; nothing else is ever preselected. The offer only reads the file; the offer page
// (story motion-offer-page) writes it.
//
//   schema: 1
//   defaults:
//     rows-lists: [new-rows-hover-edge, new-rows-undo-strip]
//     solid-buttons: [some-option-id]
//
// Strict: exactly the keys `schema` (1) and `defaults` (a mapping of catalogue kind id to a list of option ids).
// Another schema, an unknown top-level key, an unknown kind id, or a `defaults` that is not a mapping is refused
// (HouseDefaultsError, naming it). An option id is checked later, against the pinned catalogue, by the offer: one the
// catalogue does not hold, or one that does not fit its kind, is warned and skipped, since the pin can move under the
// file. An absent file is no defaults (null), never an error.
import { existsSync } from 'node:fs';
import { homePath } from '../paths.ts';
import { ManifestError, readYaml } from '../../scripts/ui-quality/manifest.ts';

export const HOUSE_DEFAULTS_SCHEMA = 1;
/** How the file is named in messages: never its absolute path (it names the user's home). */
export const HOUSE_DEFAULTS_NAME = 'house-defaults.yaml';

export interface HouseDefaults {
  /** Kind id to option ids, in the file's order. */
  defaults: Record<string, string[]>;
}

export class HouseDefaultsError extends Error {}

/** The file the offer reads: <ARIADNE_HOME>/scenarios/motion/house-defaults.yaml. */
export function houseDefaultsPath(): string {
  return homePath('scenarios', 'motion', HOUSE_DEFAULTS_NAME);
}

const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Reads the house-defaults file at `path`, or null when there is none. `kinds` is the pinned catalogue's kind ids.
 * Throws HouseDefaultsError (message starting `house-defaults.yaml:`) for a file it refuses.
 */
export function readHouseDefaults(kinds: readonly string[], path: string = houseDefaultsPath()): HouseDefaults | null {
  if (!existsSync(path)) return null;
  const fail = (what: string): never => {
    throw new HouseDefaultsError(`${HOUSE_DEFAULTS_NAME}: ${what}`);
  };
  let raw: unknown;
  try {
    raw = readYaml(path, { maxBytes: 256 * 1024, maxNodes: 20_000 });
  } catch (e) {
    // readYaml names the file by its path; keep only its reason.
    fail(e instanceof ManifestError ? e.reason : 'cannot be read');
  }
  if (!isMap(raw)) return fail('must be a mapping with schema and defaults');
  for (const k of Object.keys(raw)) if (k !== 'schema' && k !== 'defaults') fail(`unknown key ${JSON.stringify(k)} (the keys are schema and defaults)`);
  if (raw.schema !== HOUSE_DEFAULTS_SCHEMA) fail(`unsupported schema ${JSON.stringify(raw.schema)} (expected ${HOUSE_DEFAULTS_SCHEMA})`);
  if (!Object.hasOwn(raw, 'defaults')) fail('defaults is missing');
  if (!isMap(raw.defaults)) fail('defaults must be a mapping of kind id to a list of option ids');
  const defaults: Record<string, string[]> = {};
  for (const [kind, ids] of Object.entries(raw.defaults as Record<string, unknown>)) {
    if (!kinds.includes(kind)) fail(`defaults: unknown kind id ${JSON.stringify(kind)} (the kinds are ${kinds.join(', ')})`);
    if (!Array.isArray(ids) || !ids.every((x) => typeof x === 'string' && x.trim() !== '')) fail(`defaults.${kind} must be a list of option ids`);
    defaults[kind] = [...new Set(ids as string[])];
  }
  return { defaults };
}
