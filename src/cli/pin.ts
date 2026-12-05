// `ariadne pin record|show` (D17, docs/pinned-crawls.md): records one pinned deployment in
// ARIADNE_HOME/pins/<name>.json, resolved read-only through the GitHub CLI (`gh`): the pull request's
// branch and head commit, that commit's deployment, and the deployment's immutable URL. Nothing in the
// target's repository is changed.
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { PinError, PREVIEW_ENV_RE, readPinRecord, writePinRecord, type PinRecord } from '../pin.ts';

export const PIN_USAGE = `  ariadne pin record --name <pin> --repo <owner/repo> --pr <n> [--deployment <id>] [--branch-url <origin>]
                (reads the PR's head commit and that commit's successful deployment with \`gh\`, read-only, and
                 writes $ARIADNE_HOME/pins/<pin>.json; a config with "pin": { "name": "<pin>" } crawls its URL)
  ariadne pin show --name <pin>`;

/** Runs `gh` with arguments (no shell) and parses its JSON output. */
export type GhRunner = (args: string[]) => unknown;

export const ghJson: GhRunner = (args) => {
  let out: string;
  try {
    out = execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    const err = String((e as { stderr?: unknown }).stderr ?? (e as Error).message).trim().split('\n')[0];
    throw new PinError(`gh ${args.slice(0, 2).join(' ')} failed: ${err}`);
  }
  return JSON.parse(out);
};

interface GhPr { headRefName: string; headRefOid: string; state: string; isDraft: boolean; title: string }
interface GhDeployment { id: number; sha: string; environment: string | null; created_at: string }
interface GhStatus { state: string; environment_url?: string | null; target_url?: string | null; created_at: string }

/** Resolves a pin record from the pull request (read-only `gh` calls). Throws PinError. */
export function resolvePinRecord(
  o: { name: string; repo: string; pr: number; deployment?: string; branchUrl?: string | null }, gh: GhRunner = ghJson, now = new Date(),
): { record: PinRecord; notes: string[] } {
  const notes: string[] = [];
  // Review finding 9 (nit): the arguments are checked before any `gh` call.
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/.test(o.repo)) throw new PinError(`--repo must be owner/name (got ${JSON.stringify(o.repo)})`);
  if (!(Number.isSafeInteger(o.pr) && o.pr > 0)) throw new PinError('--pr must be a pull request number');
  if (o.deployment !== undefined && !/^\d{1,20}$/.test(o.deployment)) throw new PinError(`--deployment must be a GitHub deployment id (digits; got ${JSON.stringify(o.deployment)})`);
  const pr = gh(['pr', 'view', String(o.pr), '-R', o.repo, '--json', 'headRefName,headRefOid,state,isDraft,title']) as GhPr;
  if (pr.state !== 'OPEN') throw new PinError(`PR #${o.pr} is ${pr.state}: a pin's preview lives only while its pull request is open`);
  if (!pr.isDraft) notes.push(`warning: PR #${o.pr} is not a draft (docs/pinned-crawls.md asks for a draft do-not-merge PR)`);
  const deployments = gh(['api', `repos/${o.repo}/deployments?sha=${pr.headRefOid}&per_page=100`]) as GhDeployment[];
  if (!Array.isArray(deployments) || deployments.length === 0) throw new PinError(`no deployment of ${pr.headRefOid.slice(0, 12)} yet: wait for the preview build (gh pr checks ${o.pr} -R ${o.repo})`);
  const candidates = o.deployment ? deployments.filter((d) => String(d.id) === o.deployment) : [...deployments].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  if (candidates.length === 0) throw new PinError(`deployment ${o.deployment} is not a deployment of ${pr.headRefOid.slice(0, 12)}`);
  for (const d of candidates) {
    // A pin is a Preview deployment, never a production one (review finding 9).
    if (typeof d.environment !== 'string' || !PREVIEW_ENV_RE.test(d.environment)) {
      if (o.deployment) throw new PinError(`deployment ${d.id} is a ${JSON.stringify(d.environment)} deployment, not a Preview one: a pin never names production`);
      notes.push(`deployment ${d.id}: environment ${JSON.stringify(d.environment)} is not Preview; skipped`);
      continue;
    }
    const statuses = gh(['api', `repos/${o.repo}/deployments/${d.id}/statuses`]) as GhStatus[];
    const ok = statuses.find((st) => st.state === 'success' && (st.environment_url || st.target_url));
    if (!ok) {
      notes.push(`deployment ${d.id}: no successful status yet`);
      continue;
    }
    const url = new URL((ok.environment_url || ok.target_url)!).origin;
    const record: PinRecord = {
      pinVersion: 1, name: o.name, repo: o.repo, pr: o.pr, branch: pr.headRefName, commit: pr.headRefOid,
      deploymentId: String(d.id), environment: d.environment, url, branchUrl: o.branchUrl ?? null, recordedAt: now.toISOString(),
    };
    return { record, notes };
  }
  throw new PinError(`no successful deployment of ${pr.headRefOid.slice(0, 12)} yet (${notes.join('; ')})`);
}

export function pinCommand(rest: string[], gh: GhRunner = ghJson): number {
  const [sub, ...args] = rest;
  let values: { name?: string; repo?: string; pr?: string; deployment?: string; 'branch-url'?: string };
  try {
    ({ values } = parseArgs({
      args,
      options: { name: { type: 'string' }, repo: { type: 'string' }, pr: { type: 'string' }, deployment: { type: 'string' }, 'branch-url': { type: 'string' } },
    }));
  } catch (e) {
    console.error(`${(e as Error).message}\n${PIN_USAGE}`);
    return 2;
  }
  try {
    if (sub === 'show' && values.name) {
      const r = readPinRecord(values.name);
      if (!r) {
        console.error(`no pin record named ${values.name}`);
        return 1;
      }
      console.log(JSON.stringify(r, null, 2));
      return 0;
    }
    if (sub === 'record' && values.name && values.repo && values.pr && /^[1-9]\d*$/.test(values.pr)) {
      const { record, notes } = resolvePinRecord({
        name: values.name, repo: values.repo, pr: Number(values.pr), deployment: values.deployment, branchUrl: values['branch-url'] ?? null,
      }, gh);
      for (const n of notes) console.error(n);
      const path = writePinRecord(record);
      console.log(`pin ${record.name}: ${record.repo}#${record.pr} ${record.branch} @ ${record.commit.slice(0, 12)}, deployment ${record.deploymentId}, ${record.url} -> ${path}`);
      return 0;
    }
  } catch (e) {
    if (!(e instanceof PinError)) throw e;
    console.error(e.message);
    return 1;
  }
  console.error(PIN_USAGE);
  return 2;
}
