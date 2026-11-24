// `ariadne priorities list|set|rm --target=<t>`: live crawl priorities in the uncommitted target
// overlay (ARIADNE_HOME/targets/<target>/overlay.json, C6; src/crawl/overlay.ts). A running crawl
// re-reads the overlay at its next checkpoint and re-scores its frontier (D10 part 5).
//
// Never takes the crawl lock (only crawls do); every write holds overlay.lock instead (SEC MIN-2).
// The CLI is the trust boundary (R15): the UI's writes come through here too (--source=ui), and
// every value is validated again whatever the caller checked.
//
// SEC MOD-2: the parser is strict node:util parseArgs. An unknown option exits 2. Every option also
// works as one `--name=value` token, which a value that starts with '-' requires (`--weight -5` is
// refused: strict parseArgs will not take '-5' as a value). Tokens after `--` are positionals, never
// options. A --route value is always a plain string pattern: there is no way to pass `{ re }`.
import { parseArgs } from 'node:util';
import { ConfigError } from '../config.ts';
import {
  assertTarget, OverlayError, parseWeight, PRIORITY_ID_RE, readOverlay, removePriority, upsertPriority, validatePriorityMatch,
  type OverlayPriority, type PriorityMatch,
} from '../crawl/overlay.ts';
import { LockError } from '../lock.ts';
import { PathEscapeError } from '../paths.ts';
import { CliError, printEnvelope } from './json.ts';

export const PRIORITIES_USAGE = `  ariadne priorities list --target=<target> [--json]
  ariadne priorities set --target=<target> (--route=<pattern> | --feature=<id>) --weight=<n> [--source=cli|ui] [--json]
  ariadne priorities rm --target=<target> [--json] [--] <id>
                (the uncommitted overlay ARIADNE_HOME/targets/<target>/overlay.json; a running crawl re-reads it
                at each checkpoint. Use --name=value for a value that starts with '-', e.g. --weight=-5)`;

const OPTIONS = {
  target: { type: 'string' },
  route: { type: 'string' },
  feature: { type: 'string' },
  weight: { type: 'string' },
  source: { type: 'string' },
  json: { type: 'boolean' },
} as const;

/** `priorities <list|set|rm> ...`. Returns the exit code: 0 ok, 1 not-found or another failure, 2 invalid input. */
export function prioritiesCommand(rest: string[]): number {
  // --json counts only before `--`: after it every token is a positional (`rm -- --json` is an id).
  const dashes = rest.indexOf('--');
  const json = (dashes < 0 ? rest : rest.slice(0, dashes)).includes('--json');
  const fail = (code: CliError['code'], message: string, exit = 1): number => {
    if (json) printEnvelope({ ok: false, error: { code, message } });
    else console.error(message);
    return exit;
  };
  let values: { target?: string; route?: string; feature?: string; weight?: string; source?: string; json?: boolean };
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({ args: rest, allowPositionals: true, strict: true, options: OPTIONS }));
  } catch (e) {
    return fail('invalid-config', `${(e as Error).message}\nUsage:\n${PRIORITIES_USAGE}`, 2);
  }
  const [sub, ...args] = positionals;
  try {
    if (values.target === undefined) throw new OverlayError('--target is required');
    assertTarget(values.target);
    const target = values.target;
    if (sub === 'list') {
      if (args.length > 0 || values.route !== undefined || values.feature !== undefined || values.weight !== undefined || values.source !== undefined) {
        throw new OverlayError('list takes only --target and --json');
      }
      const list = readOverlay(target)?.priorities ?? [];
      if (json) printEnvelope<OverlayPriority[]>({ ok: true, data: list });
      else if (list.length === 0) console.log(`no priorities in the overlay of ${target}`);
      else for (const p of list) console.log(`${p.id}  ${String(p.weight).padStart(6)}  ${'route' in p.match ? `route ${JSON.stringify(p.match.route)}` : `feature ${JSON.stringify(p.match.feature)}`}  (${p.source}, ${p.at})`);
      return 0;
    }
    if (sub === 'set') {
      if (args.length > 0) throw new OverlayError(`set takes no positional arguments (got ${JSON.stringify(args[0].slice(0, 40))})`);
      if ((values.route === undefined) === (values.feature === undefined)) throw new OverlayError('set takes exactly one of --route and --feature');
      if (values.weight === undefined) throw new OverlayError('set needs --weight');
      const source = values.source ?? 'cli';
      if (source !== 'cli' && source !== 'ui') throw new OverlayError(`--source must be cli or ui (got ${JSON.stringify(source.slice(0, 40))})`);
      const match: PriorityMatch = values.route !== undefined ? { route: values.route } : { feature: values.feature as string };
      validatePriorityMatch(match);
      const weight = parseWeight(values.weight);
      const { id } = upsertPriority(target, { match, weight, source });
      if (json) printEnvelope({ ok: true, data: { id } });
      else console.log(`${id}: weight ${weight} (overlay of ${target})`);
      return 0;
    }
    if (sub === 'rm') {
      if (values.route !== undefined || values.feature !== undefined || values.weight !== undefined || values.source !== undefined) {
        throw new OverlayError('rm takes only --target, --json and one id');
      }
      if (args.length !== 1) throw new OverlayError('rm takes exactly one priority id');
      const id = args[0];
      if (!PRIORITY_ID_RE.test(id)) throw new OverlayError(`a priority id must match ${PRIORITY_ID_RE.source} (got ${JSON.stringify(id.slice(0, 40))})`);
      if (!removePriority(target, id)) throw new CliError('not-found', `no priority ${id} in the overlay of ${target}`);
      if (json) printEnvelope({ ok: true, data: { id } });
      else console.log(`${id}: removed (overlay of ${target})`);
      return 0;
    }
    throw new OverlayError(sub === undefined ? 'a subcommand is required: list, set or rm' : `unknown subcommand ${JSON.stringify(sub.slice(0, 40))}`);
  } catch (e) {
    if (e instanceof CliError) return fail(e.code, e.message);
    if (e instanceof ConfigError) return fail('invalid-config', `${e.message}\nUsage:\n${PRIORITIES_USAGE}`, 2);
    if (e instanceof LockError) return fail('lock-held', e.message);
    if (e instanceof PathEscapeError) return fail('invalid-config', e.message, 2);
    return fail('internal', e instanceof Error ? e.message : String(e));
  }
}
