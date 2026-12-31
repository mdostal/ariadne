// The user's own house defaults for the motion offer (D24): <ARIADNE_HOME>/scenarios/motion/house-defaults.yaml.
// The options a person always wants first in a kind, in their order. `ariadne motion offer` ranks them first and
// preselects them; nothing else is ever preselected. The offer only reads the file; the offer page writes it through
// `ariadne motion picks` (story motion-offer-page), with writeHouseDefaults below: atomic, mode 0600, every key and id
// quoted (so an id like `true`, `null` or `1e3` stays a string), within the reader's limits, and checked by reading
// it back with readHouseDefaults before it replaces the file.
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
import { randomBytes } from 'node:crypto';
import { existsSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, relative } from 'node:path';
import { ariadneHome, ensurePrivateDir, homePath, writePrivateAtomic } from '../paths.ts';
import { failReason } from '../judge/tools-judge.ts';
import { ManifestError, readYaml, REPO_ROOT } from '../../scripts/ui-quality/manifest.ts';

export const HOUSE_DEFAULTS_SCHEMA = 1;
/** How the file is named in messages: never its absolute path (it names the user's home). */
export const HOUSE_DEFAULTS_NAME = 'house-defaults.yaml';
/** The reader's limits (readYaml in readHouseDefaults): the writer never writes a file past them. */
export const HOUSE_DEFAULTS_MAX_BYTES = 256 * 1024;
export const HOUSE_DEFAULTS_MAX_NODES = 20_000;

export interface HouseDefaults {
  /** Kind id to option ids, in the file's order. */
  defaults: Record<string, string[]>;
}

export class HouseDefaultsError extends Error {
  /** 'too-large' when the text would be past HOUSE_DEFAULTS_MAX_BYTES or HOUSE_DEFAULTS_MAX_NODES (houseDefaultsText). */
  constructor(message: string, readonly reason: 'too-large' | null = null) {
    super(message);
  }
}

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
    raw = readYaml(path, { maxBytes: HOUSE_DEFAULTS_MAX_BYTES, maxNodes: HOUSE_DEFAULTS_MAX_NODES });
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

// ---------- writing (story motion-offer-page) ----------

/** `current` with `option` first in `kind`'s list (moved there, not repeated); every other entry and kind kept. */
export function withHouseDefault(current: HouseDefaults | null, kind: string, option: string): HouseDefaults {
  const defaults = { ...(current?.defaults ?? {}) };
  defaults[kind] = [option, ...(defaults[kind] ?? []).filter((id) => id !== option)];
  return { defaults };
}

/**
 * The file's text for `d`: schema 1 and one flow list per kind, every key and id a JSON-quoted (so YAML double-quoted)
 * string. Throws HouseDefaultsError for a value the reader would refuse (a blank id, a list that is not strings) and for
 * a file past the reader's limits (HOUSE_DEFAULTS_MAX_BYTES, HOUSE_DEFAULTS_MAX_NODES as readYaml counts them).
 */
export function houseDefaultsText(d: HouseDefaults): string {
  const fail = (what: string, reason: 'too-large' | null = null): never => {
    throw new HouseDefaultsError(`${HOUSE_DEFAULTS_NAME}: ${what}`, reason);
  };
  const entries = Object.entries(d.defaults);
  let nodes = 3; // the document, schema's value, the defaults mapping
  for (const [kind, ids] of entries) {
    if (typeof kind !== 'string' || kind.trim() === '') fail('a kind id must be a non-empty string');
    if (!Array.isArray(ids) || !ids.every((x) => typeof x === 'string' && x.trim() !== '')) fail(`defaults.${shownText(kind)} must be a list of option ids`);
    nodes += 1 + ids.length;
  }
  if (nodes > HOUSE_DEFAULTS_MAX_NODES) fail(`would hold over ${HOUSE_DEFAULTS_MAX_NODES} nodes; not written`, 'too-large');
  const lines = entries.map(([kind, ids]) => `  ${JSON.stringify(kind)}: [${[...new Set(ids)].map((id) => JSON.stringify(id)).join(', ')}]`);
  const text = `schema: ${HOUSE_DEFAULTS_SCHEMA}\ndefaults:${lines.length ? `\n${lines.join('\n')}` : ' {}'}\n`;
  if (Buffer.byteLength(text, 'utf8') > HOUSE_DEFAULTS_MAX_BYTES) fail(`would be over ${HOUSE_DEFAULTS_MAX_BYTES} bytes; not written`, 'too-large');
  return text;
}

const sameDefaults = (a: HouseDefaults, b: HouseDefaults): boolean => {
  const norm = (d: HouseDefaults) => JSON.stringify(Object.entries(d.defaults).map(([k, ids]) => [k, [...new Set(ids)]]).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)));
  return norm(a) === norm(b);
};

/**
 * Writes `d` to `path` (default <ARIADNE_HOME>/scenarios/motion/house-defaults.yaml), creating the folder (0700). Refuses
 * (HouseDefaultsError, nothing written) to replace a file readHouseDefaults refuses, and a `d` houseDefaultsText refuses.
 * The text is written mode 0600 to a file beside the target (writePrivateAtomic), read back with readHouseDefaults and
 * compared with `d`, and only then renamed over the target, so the file is always whole and always one the reader takes.
 */
export function writeHouseDefaults(d: HouseDefaults, path: string = houseDefaultsPath()): void {
  const text = houseDefaultsText(d);
  readHouseDefaults(path);
  ensurePrivateDir(dirname(path));
  const check = `${path}.check-${process.pid}-${randomBytes(4).toString('hex')}`;
  try {
    writePrivateAtomic(check, text);
    const back = readHouseDefaults(check);
    if (back === null || !sameDefaults(back, d)) throw new HouseDefaultsError(`${HOUSE_DEFAULTS_NAME}: did not read back as written; not written`);
    renameSync(check, path);
  } catch (e) {
    // Only a failed write leaves the check file behind (a rename moved it); remove it and pass the error on.
    rmSync(check, { force: true });
    throw e;
  }
}
