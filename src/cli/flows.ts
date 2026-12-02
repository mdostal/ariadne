// `ariadne flows list|accept|reject|rename|export`: the accept loop over the flow suggester's
// suggestions (C6, flows-accept-cli). Decisions land in the uncommitted target overlay
// (ARIADNE_HOME/targets/<target>/overlay.json: acceptedFlows and suggestionStatus), written only
// through the locked writers in src/crawl/overlay.ts. A running crawl picks an accept up at its next
// checkpoint (the overlay re-read, target-overlay-cli); measure merges overlay.acceptedFlows into the
// measure config it resolves (src/measure/index.ts measureConfigFor).
//
// - suggestions.json is never written here: the crawler is its single writer. list, accept and reject
//   read it through the read library (readSetSuggestionsIn: set id validated, every file confined).
// - `export` is the only path from the overlay into tracked config (design discussion §3b #8). It
//   writes a measure config file a person names (default configs/<target>.measure.json) and is never
//   run for the UI.
//
// SEC MOD-2: the parser is strict node:util parseArgs (an unknown option exits 2). Every option also
// works as one `--name=value` token, which a value starting with '-' needs (`--priority=-3`); tokens
// after `--` are positionals. With ARIADNE_CALLER=ui (set by ui/lib/ariadne.ts on every spawn),
// `export` and `rename` exit 2 with 'invalid-config' before anything is read or written: the CLI is the
// trust boundary, whatever the UI's allowlist checked. Every other subcommand takes ids and values
// only, never a path.
import { chmodSync, lstatSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { canonicalJson, ConfigError } from '../config.ts';
import {
  acceptSuggestion, assertTarget, MAX_ACCEPT_PRIORITY, OverlayError, overlayFlows, readOverlay, rejectSuggestion, renameAcceptedFlow,
  RenameRefusedError, SUGGESTION_ID_RE,
} from '../crawl/overlay.ts';
import { LockError } from '../lock.ts';
import { isJoinedFlow, loadMeasureConfig, measureConfigCandidates, validateMeasureConfig, type FlowDecl, type JoinedFlowDecl, type MeasureConfig } from '../measure/config.ts';
import { ariadneHome, PathEscapeError, runsRoot, writePrivateAtomic } from '../paths.ts';
import { readSetSuggestionsIn, type SetSuggestion } from '../read/artifacts.ts';
import { readCrawlSetManifest } from '../read/sets.ts';
import { isSetId, NotFoundError, readTextIn, resolveIn } from '../read/validate.ts';
import { CliError, printEnvelope } from './json.ts';

export const FLOWS_USAGE = `  ariadne flows list --set=<setId> [--status=new|accepted|rejected|all] [--json]
  ariadne flows accept --set=<setId> [--priority=<n>] [--json] [--] <suggestionId>
  ariadne flows reject --set=<setId> [--json] [--] <suggestionId>
  ariadne flows rename --target=<target> [--json] [--] <flowId> <newId>     (person only; refused with ARIADNE_CALLER=ui)
  ariadne flows export --target=<target> [--out=<file>] [--json]            (person only; refused with ARIADNE_CALLER=ui)
                (accept and reject write the uncommitted overlay ARIADNE_HOME/targets/<target>/overlay.json; an
                accepted suggestion becomes flow sugg-<first 8 hex of its id>; --priority is an integer from
                -${MAX_ACCEPT_PRIORITY} to ${MAX_ACCEPT_PRIORITY}, given as --priority=<n> when negative. rename works only while
                ARIADNE_HOME/ratings/<target>.jsonl has no rating of the flow, never to an id of a measure config file
                measure could use. export appends the accepted flows to --out, default configs/<target>.measure.json,
                which must exist)`;

const OPTIONS = {
  set: { type: 'string' },
  target: { type: 'string' },
  priority: { type: 'string' },
  status: { type: 'string' },
  out: { type: 'string' },
  json: { type: 'boolean' },
} as const;

type Values = { set?: string; target?: string; priority?: string; status?: string; out?: string; json?: boolean };

const STATUS_FILTERS = ['new', 'accepted', 'rejected', 'all'] as const;
const PRIORITY_RE = /^[+-]?\d{1,4}$/;
/** The subcommands a UI caller may never run: they write tracked config or rename a rating key. */
const PERSON_ONLY = new Set(['export', 'rename']);

export interface FlowsCommandOptions {
  /** The checkout's configs/ directory: export's default --out and rename's file-flow ids. */
  configsDir: string;
}

const shown = (v: string): string => JSON.stringify(v.slice(0, 80));

/** Throws OverlayError unless only the options in `allowed` (and --json) were given. */
function onlyOptions(sub: string, values: Values, allowed: readonly (keyof Values)[]): void {
  for (const k of Object.keys(values) as (keyof Values)[]) {
    if (k !== 'json' && values[k] !== undefined && !allowed.includes(k)) {
      throw new OverlayError(`${sub} does not take --${k} (it takes ${allowed.length > 0 ? allowed.map((a) => `--${a}`).join(', ') : 'no option'} and --json)`);
    }
  }
}

/** The one positional suggestion id of accept/reject: 16 lower-case hex. */
function suggestionArg(sub: string, args: string[]): string {
  if (args.length !== 1) throw new OverlayError(`${sub} takes exactly one suggestion id`);
  const id = args[0];
  if (!SUGGESTION_ID_RE.test(id)) throw new OverlayError(`a suggestion id is 16 lower-case hex characters (got ${shown(id)})`);
  return id;
}

/** --set: a crawl set id (never a path). */
function setArg(values: Values): string {
  if (values.set === undefined) throw new OverlayError('--set=<setId> is required');
  if (!isSetId(values.set)) throw new OverlayError(`--set must be a crawl set id (<target>-<role>-set-<UTC stamp>), not a path (got ${shown(values.set)})`);
  return values.set;
}

/** --target: a target slug. */
function targetArg(values: Values): string {
  if (values.target === undefined) throw new OverlayError('--target=<target> is required');
  assertTarget(values.target);
  return values.target;
}

/** --priority: an integer from -MAX_ACCEPT_PRIORITY to MAX_ACCEPT_PRIORITY, or null when absent. */
function priorityArg(text: string | undefined): number | null {
  if (text === undefined) return null;
  const n = Number(text);
  if (!PRIORITY_RE.test(text) || !Number.isInteger(n) || Math.abs(n) > MAX_ACCEPT_PRIORITY) {
    throw new OverlayError(`--priority must be an integer from -${MAX_ACCEPT_PRIORITY} to ${MAX_ACCEPT_PRIORITY} (got ${shown(text)})`);
  }
  return n === 0 ? 0 : n;   // never -0
}

/** Suggestion `id` of crawl set `setId`, with the set's target. NotFoundError for an unknown set or suggestion. */
function findSuggestion(setId: string, id: string): { target: string; suggestion: SetSuggestion } {
  const { manifest, suggestions } = readSetSuggestionsIn(runsRoot(), ariadneHome(), setId);
  const suggestion = suggestions.find((s) => s.id === id);
  if (suggestion === undefined) throw new NotFoundError(`no suggestion ${id} in crawl set ${setId}`);
  return { target: manifest.target, suggestion };
}

/** `flows <list|accept|reject|rename|export> ...`. Returns the exit code: 0 ok, 1 not-found or another failure, 2 invalid input. */
export function flowsCommand(rest: string[], opts: FlowsCommandOptions): number {
  // --json counts only before `--`: after it every token is a positional.
  const dashes = rest.indexOf('--');
  const json = (dashes < 0 ? rest : rest.slice(0, dashes)).includes('--json');
  const fail = (code: CliError['code'], message: string, exit = 1): number => {
    if (json) printEnvelope({ ok: false, error: { code, message } });
    else console.error(message);
    return exit;
  };
  let values: Values;
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({ args: rest, allowPositionals: true, strict: true, options: OPTIONS }));
  } catch (e) {
    return fail('invalid-config', `${(e as Error).message}\nUsage:\n${FLOWS_USAGE}`, 2);
  }
  const [sub, ...args] = positionals;
  // SEC MOD-2: refused before anything is read or written.
  if (process.env.ARIADNE_CALLER === 'ui' && sub !== undefined && PERSON_ONLY.has(sub)) {
    return fail('invalid-config', `flows ${sub} is run by a person at the CLI, never for the UI (ARIADNE_CALLER=ui)`, 2);
  }
  try {
    if (sub === 'list') return listCommand(values, args, json);
    if (sub === 'accept') return acceptCommand(values, args, json);
    if (sub === 'reject') return rejectCommand(values, args, json);
    if (sub === 'rename') return renameCommand(values, args, json, opts);
    if (sub === 'export') return exportCommand(values, args, json, opts);
    throw new OverlayError(sub === undefined ? 'a subcommand is required: list, accept, reject, rename or export' : `unknown subcommand ${shown(sub)}`);
  } catch (e) {
    if (e instanceof CliError) return fail(e.code, e.message, e.code === 'invalid-config' ? 2 : 1);
    if (e instanceof RenameRefusedError && e.reason === 'not-found') return fail('not-found', e.message);
    if (e instanceof NotFoundError) return fail('not-found', e.message);
    if (e instanceof ConfigError) return fail('invalid-config', `${e.message}\nUsage:\n${FLOWS_USAGE}`, 2);
    if (e instanceof LockError) return fail('lock-held', e.message);
    if (e instanceof PathEscapeError) return fail('invalid-config', e.message, 2);
    return fail('internal', e instanceof Error ? e.message : String(e));
  }
}

function listCommand(values: Values, args: string[], json: boolean): number {
  onlyOptions('list', values, ['set', 'status']);
  if (args.length > 0) throw new OverlayError(`list takes no positional arguments (got ${shown(args[0])})`);
  const setId = setArg(values);
  const filter = values.status ?? 'all';
  if (!(STATUS_FILTERS as readonly string[]).includes(filter)) throw new OverlayError(`--status must be one of ${STATUS_FILTERS.join(', ')} (got ${shown(filter)})`);
  const { suggestions } = readSetSuggestionsIn(runsRoot(), ariadneHome(), setId);
  const list = filter === 'all' ? suggestions : suggestions.filter((s) => s.status === filter);
  if (json) printEnvelope<SetSuggestion[]>({ ok: true, data: list });
  else if (list.length === 0) console.log(`no ${filter === 'all' ? '' : `${filter} `}suggestions in crawl set ${setId}`);
  else for (const s of list) console.log(`${s.id}  ${s.status.padEnd(8)}  ${String(s.score).padStart(3)}  ${s.viewports.join(',')}  ${s.name}`);
  return 0;
}

function acceptCommand(values: Values, args: string[], json: boolean): number {
  onlyOptions('accept', values, ['set', 'priority']);
  const id = suggestionArg('accept', args);
  const setId = setArg(values);
  const priority = priorityArg(values.priority);
  const { target, suggestion: s } = findSuggestion(setId, id);
  const { flowId, changed } = acceptSuggestion(target, { id: s.id, name: s.name, from: s.from, to: s.to }, priority);
  if (json) printEnvelope({ ok: true, data: { suggestionId: id, flowId, target, priority, changed } });
  else console.log(`${id}: accepted as flow ${flowId}${priority === null ? '' : ` (priority ${priority})`} (overlay of ${target}${changed ? '' : ', unchanged'})`);
  return 0;
}

function rejectCommand(values: Values, args: string[], json: boolean): number {
  onlyOptions('reject', values, ['set']);
  const id = suggestionArg('reject', args);
  const setId = setArg(values);
  const { target } = findSuggestion(setId, id);
  const { removedFlowId, changed } = rejectSuggestion(target, id);
  if (json) printEnvelope({ ok: true, data: { suggestionId: id, target, removedFlowId, changed } });
  else console.log(`${id}: rejected${removedFlowId === null ? '' : `, flow ${removedFlowId} removed`} (overlay of ${target}${changed ? '' : ', unchanged'})`);
  return 0;
}

/**
 * The flow ids of every measure config file measure could use for `target`: each existing
 * measureConfigCandidates() path (the rule measureConfigFor follows, src/measure/config.ts) for the
 * crawl config of every crawl set of `target` under the runs root, and for none (`configsDir` alone).
 * A file that is not a valid measure config is a ConfigError: whether the id is taken cannot be told.
 */
function fileFlowIds(configsDir: string, target: string): Set<string> {
  const paths = new Set<string>();
  for (const crawlConfig of [null, ...crawlConfigPathsOf(runsRoot(), target)]) {
    for (const p of measureConfigCandidates(target, configsDir, crawlConfig)) if (isPresent(p)) paths.add(p);
  }
  const ids = new Set<string>();
  for (const p of paths) for (const f of loadMeasureConfig(p).flows) ids.add(f.id);
  return ids;
}

/** The crawl config paths (set.json `configPath`) of the crawl sets of `target` under `root`. A set that cannot be read is skipped. */
function crawlConfigPathsOf(root: string, target: string): string[] {
  let names: string[];
  try {
    names = readdirSync(resolveIn(root, 'sets'));
  } catch {
    return [];
  }
  const out = new Set<string>();
  for (const name of names) {
    if (!isSetId(name)) continue;
    try {
      const m = readCrawlSetManifest(root, name);
      if (m.target === target && m.configPath !== '') out.add(m.configPath);
    } catch {
      // unreadable, malformed or outside the runs root: not a set measure would use
    }
  }
  return [...out];
}

function isPresent(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw e;
  }
}

/**
 * Whether ARIADNE_HOME/ratings/<target>.jsonl has a line whose subjectId is `flowId` (C6 rename
 * rule). No file: false (Epic 1 has no ratings). The file is read through readTextIn (confined to
 * ARIADNE_HOME, no symlink); a symlinked file or a line that is not JSON is refused (OverlayError),
 * since whether the flow is rated cannot then be told.
 */
function isRatedIn(home: string, target: string, flowId: string): boolean {
  let text: string | null;
  try {
    text = readTextIn(home, 'ratings', `${target}.jsonl`);
  } catch (e) {
    if (e instanceof PathEscapeError) throw new OverlayError(`ARIADNE_HOME/ratings/${target}.jsonl is a symlink or leaves ARIADNE_HOME; cannot tell whether ${flowId} is rated`);
    throw e;
  }
  if (text === null) return false;
  for (const [i, line] of text.split('\n').entries()) {
    if (line.trim() === '') continue;
    let r: unknown;
    try {
      r = JSON.parse(line);
    } catch {
      throw new OverlayError(`ARIADNE_HOME/ratings/${target}.jsonl line ${i + 1} is not JSON; cannot tell whether ${flowId} is rated`);
    }
    if (typeof r === 'object' && r !== null && (r as { subjectId?: unknown }).subjectId === flowId) return true;
  }
  return false;
}

function renameCommand(values: Values, args: string[], json: boolean, opts: FlowsCommandOptions): number {
  onlyOptions('rename', values, ['target']);
  if (args.length !== 2) throw new OverlayError('rename takes exactly two ids: <flowId> <newId>');
  const target = targetArg(values);
  const [oldId, newId] = args;
  const home = ariadneHome();
  const id = renameAcceptedFlow(target, oldId, newId, { fileFlowIds: fileFlowIds(opts.configsDir, target), isRated: (f) => isRatedIn(home, target, f) });
  if (json) printEnvelope({ ok: true, data: { from: oldId, to: id, target } });
  else console.log(`${oldId}: renamed to ${id} (overlay of ${target})`);
  return 0;
}

/**
 * The measure config at `out` with the overlay's accepted flows appended (FlowDecl fields only,
 * sorted by id), validated. A flow already in the file with the same id and the same content is left
 * as it is (an earlier export); the same id with other content is a clash (OverlayError).
 */
export function exportedConfig(file: MeasureConfig, accepted: readonly FlowDecl[]): { config: MeasureConfig; added: string[]; present: string[] } {
  const byId = new Map<string, FlowDecl | JoinedFlowDecl>(file.flows.map((f) => [f.id, f]));
  const added: FlowDecl[] = [];
  const present: string[] = [];
  for (const f of [...accepted].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const there = byId.get(f.id);
    if (there === undefined) added.push(f);
    else if (!isJoinedFlow(there) && canonicalJson(there) === canonicalJson(f)) present.push(f.id);
    else throw new OverlayError(`flow id ${f.id} is already in the measure config with different content; rename the accepted flow (\`ariadne flows rename\`) or edit the file`);
  }
  const config = validateMeasureConfig(JSON.parse(JSON.stringify({ ...file, flows: [...file.flows, ...added] })));
  return { config, added: added.map((f) => f.id), present };
}

function exportCommand(values: Values, args: string[], json: boolean, opts: FlowsCommandOptions): number {
  onlyOptions('export', values, ['target', 'out']);
  if (args.length > 0) throw new OverlayError(`export takes no positional arguments (got ${shown(args[0])})`);
  const target = targetArg(values);
  const out = resolve(values.out ?? join(opts.configsDir, `${target}.measure.json`));
  let st: ReturnType<typeof lstatSync>;
  try {
    st = lstatSync(out);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new CliError('not-found', `no measure config ${out}: export appends to an existing file`);
    throw e;
  }
  if (!st.isFile()) throw new OverlayError(`${out} is not a regular file (a symlink or directory is refused)`);
  const file = loadMeasureConfig(out);
  if (file.target !== target) throw new OverlayError(`${out} is the measure config of ${JSON.stringify(file.target)}, not ${JSON.stringify(target)}`);
  const { config, added, present } = exportedConfig(file, overlayFlows(readOverlay(target)));
  if (added.length > 0) {
    writePrivateAtomic(out, `${JSON.stringify(config, null, 2)}\n`);
    chmodSync(out, st.mode & 0o777);   // a tracked file keeps its mode
  }
  if (json) printEnvelope({ ok: true, data: { out, target, added, present } });
  else console.log(added.length === 0 ? `${out}: nothing to add (${present.length} accepted flow${present.length === 1 ? '' : 's'} already there)` : `${out}: added ${added.join(', ')}`);
  return 0;
}
