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
// Strict: exactly the keys `schema` (1) and `defaults` (a mapping of kind id to a list of option ids). Another schema,
// an unknown top-level key, a `defaults` that is not a mapping, or a kind whose value is not a list of strings is
// refused (HouseDefaultsError, naming it). Kind ids and option ids are checked later, against the pinned catalogue,
// by the offer (houseDefaultsFor): an unknown kind id, an option the catalogue does not hold, one that does not fit
// its kind, or a value that is not an id at all is warned and skipped, since the pin can move under the file. An
// absent file is no defaults (null), never an error. No message names the file by its path (it is under the user's
// home); text from the file is printed only through shownText, so control and bidi characters never reach the
// terminal raw.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, relative } from 'node:path';
import { ariadneHome, homePath } from '../paths.ts';
import { failReason } from '../judge/tools-judge.ts';
import { ManifestError, readYaml, REPO_ROOT } from '../../scripts/ui-quality/manifest.ts';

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

/**
 * Text from the file for a message: a string JSON-quoted, anything else as JSON; at most 80 characters, and every character outside
 * printable ASCII (controls, bidi overrides, other non-ASCII) as a \\u escape.
 */
export function shownText(v: unknown): string {
  const s = typeof v === 'string' ? v : (JSON.stringify(v) ?? String(v));
  const cut = s.length > 80 ? `${s.slice(0, 80)}…` : s;
  return (typeof v === 'string' ? JSON.stringify(cut) : cut).replace(/[^\x20-\x7e]/gu, (ch) => [...ch].map((c) => `\\u{${c.codePointAt(0)!.toString(16)}}`).join(''));
}

/** The reason readYaml gave, without the file's path (it names the user's home): the path becomes the file's name. */
function withoutPath(reason: string, path: string): string {
  const named = [path, relative(REPO_ROOT, path)].filter((p) => p.length > 1).sort((a, b) => b.length - a.length).reduce((s, p) => s.split(p).join(HOUSE_DEFAULTS_NAME), reason);
  return failReason(named, null, [dirname(path), ariadneHome(), homedir()]);
}

const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Reads the house-defaults file at `path`, or null when there is none. Kind ids are not checked here (the offer
 * warns about and skips an unknown one). Throws HouseDefaultsError (message starting `house-defaults.yaml:`, never
 * the path) for a file it refuses.
 */
export function readHouseDefaults(path: string = houseDefaultsPath()): HouseDefaults | null {
  if (!existsSync(path)) return null;
  const fail = (what: string): never => {
    throw new HouseDefaultsError(`${HOUSE_DEFAULTS_NAME}: ${what}`);
  };
  let raw: unknown;
  try {
    raw = readYaml(path, { maxBytes: 256 * 1024, maxNodes: 20_000 });
  } catch (e) {
    // readYaml names the file by its path, and js-yaml repeats it inside the reason: keep only the reason, pathless.
    fail(e instanceof ManifestError ? withoutPath(e.reason, path) : 'cannot be read');
  }
  if (!isMap(raw)) return fail('must be a mapping with schema and defaults');
  for (const k of Object.keys(raw)) if (k !== 'schema' && k !== 'defaults') fail(`unknown key ${shownText(k)} (the keys are schema and defaults)`);
  if (raw.schema !== HOUSE_DEFAULTS_SCHEMA) fail(`unsupported schema ${shownText(raw.schema)} (expected ${HOUSE_DEFAULTS_SCHEMA})`);
  if (!Object.hasOwn(raw, 'defaults')) fail('defaults is missing');
  if (!isMap(raw.defaults)) fail('defaults must be a mapping of kind id to a list of option ids');
  const defaults: Record<string, string[]> = {};
  for (const [kind, ids] of Object.entries(raw.defaults as Record<string, unknown>)) {
    if (!Array.isArray(ids) || !ids.every((x) => typeof x === 'string' && x.trim() !== '')) fail(`defaults.${shownText(kind)} must be a list of option ids`);
    defaults[kind] = [...new Set(ids as string[])];
  }
  return { defaults };
}
