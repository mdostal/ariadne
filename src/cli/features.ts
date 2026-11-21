// `ariadne features <run-dir|set-id> [--json]`: (re)derives features.json (C7) for one snapshot, or for
// every finished member of a crawl set (runs/sets/<setId>/set.json, C10). Takes no lock: like measure,
// it only reads graph.json and writes a derived sibling file, so it runs while a crawl holds the lock.
import { statSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { writeFeatures } from '../measure/features.ts';
import { PathEscapeError, runsRoot } from '../paths.ts';
import { isSnapshotId, NotFoundError, readTextIn, resolveIn } from '../read/validate.ts';
import { CliError, printEnvelope, type CliEnvelope } from './json.ts';

export const FEATURES_USAGE = '  ariadne features <run-dir|set-id> [--json]';

interface MemberResult {
  snapshotId: string;
  runDir: string;
  /** The number of features written, or null when the member was skipped (`skipped` says why). */
  features: number | null;
  unassigned: number | null;
  skipped: string | null;
}

/** The features --json data: `features` is the number written (for a set, the total over its members, listed in `members`). */
export interface FeaturesData {
  features: number;
  members?: MemberResult[];
}

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** Writes `runDir`/features.json. `snapshotId` is the set manifest's name for the member (default: the graph's). */
function derive(runDir: string, snapshotId?: string): MemberResult {
  const f = writeFeatures(runDir);
  return { snapshotId: snapshotId ?? f.snapshotId, runDir, features: f.features.length, unassigned: f.unassigned.length, skipped: null };
}

/**
 * The members of crawl set `setId` (runs/sets/<setId>/set.json under the runs root), or null when
 * there is no such set. Each member's run directory is <runs root>/<snapshotId>, confined to the runs
 * root; the manifest's own runDir string is not trusted.
 */
function setMembers(setId: string): { snapshotId: string; runDir: string | null; refused: string | null }[] | null {
  if (!isSnapshotId(setId)) return null;
  const root = runsRoot();
  let text: string | null;
  try {
    text = readTextIn(root, 'sets', setId, 'set.json');
  } catch (e) {
    if (e instanceof PathEscapeError) return null;
    throw e;
  }
  if (text === null) return null;
  const manifest = JSON.parse(text) as { members?: { snapshotId?: unknown }[] } | null;
  if (!Array.isArray(manifest?.members)) throw new Error(`runs/sets/${setId}/set.json has no members list`);
  return manifest.members.map((m) => {
    const id = m?.snapshotId;
    if (id === null || id === undefined) return { snapshotId: '', runDir: null, refused: 'no snapshot yet' };
    if (!isSnapshotId(id)) return { snapshotId: String(id), runDir: null, refused: 'not a snapshot id' };
    try {
      return { snapshotId: id, runDir: resolveIn(root, id), refused: null };
    } catch {
      return { snapshotId: id, runDir: null, refused: 'resolves outside the runs root' };
    }
  });
}

/** `features <run-dir|set-id> [--json]`. A directory argument is a run directory; otherwise it is a crawl set id. */
export function featuresCommand(rest: string[]): number {
  const json = rest.includes('--json');
  const fail = (code: CliError['code'], message: string, exit = 1): number => {
    if (json) printEnvelope<FeaturesData>({ ok: false, error: { code, message } });
    else console.error(message);
    return exit;
  };
  let positionals: string[];
  try {
    ({ positionals } = parseArgs({ args: rest, allowPositionals: true, options: { json: { type: 'boolean' } } }));
  } catch (e) {
    return fail('invalid-config', `${(e as Error).message}\nUsage:\n${FEATURES_USAGE}`, 2);
  }
  if (positionals.length !== 1) return fail('invalid-config', `Usage:\n${FEATURES_USAGE}`, 2);
  const arg = positionals[0];
  try {
    let members: MemberResult[];
    const single = isDir(arg);
    if (single) {
      members = [derive(arg)];
    } else {
      const set = setMembers(arg);
      if (set === null) throw new CliError('not-found', `${arg} is neither a run directory nor a crawl set id`);
      members = set.map((m) => {
        if (m.runDir === null) return { snapshotId: m.snapshotId, runDir: '', features: null, unassigned: null, skipped: m.refused };
        try {
          return derive(m.runDir, m.snapshotId);
        } catch (e) {
          if (e instanceof NotFoundError) return { snapshotId: m.snapshotId, runDir: m.runDir, features: null, unassigned: null, skipped: e.message };
          throw e;
        }
      });
    }
    const total = members.reduce((n, m) => n + (m.features ?? 0), 0);
    const data: FeaturesData = single ? { features: total } : { features: total, members };
    if (json) printEnvelope<FeaturesData>({ ok: true, data } satisfies CliEnvelope<FeaturesData>);
    else {
      for (const m of members) {
        console.log(m.skipped === null
          ? `${m.runDir}/features.json: ${m.features} features, ${m.unassigned} unassigned states`
          : `${m.snapshotId}: skipped (${m.skipped})`);
      }
    }
    return 0;
  } catch (e) {
    if (e instanceof CliError) return fail(e.code, e.message);
    if (e instanceof NotFoundError) return fail('not-found', e.message);
    return fail('internal', e instanceof Error ? e.message : String(e));
  }
}
