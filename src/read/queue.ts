// The jobs registry, read side (C9/C11): loadJob and listJobs over ARIADNE_HOME/jobs/*.json.
// JSON only, no node:sqlite. Every id is checked with isJobId (SEC MOD-4) and every file is read
// through readTextIn(), which confines it to ARIADNE_HOME and refuses symlinks below it: a status
// file or a jobs directory that is a symlink is skipped by listJobs and null for loadJob.
import { readdirSync } from 'node:fs';
import type { JobStatus } from '../jobs.ts';
import { PathEscapeError } from '../paths.ts';
import { isJobId, readTextIn, resolveIn } from './validate.ts';

const STATES = new Set(['queued', 'running', 'done', 'failed', 'cancelled']);

/** Thrown for a status file that exists but is not a JobStatus (corruption). */
export class CorruptJobError extends Error {}

function parseJob(id: string, text: string): JobStatus {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new CorruptJobError(`jobs/${id}.json is not JSON`);
  }
  const j = v as Partial<JobStatus> | null;
  if (!j || typeof j !== 'object' || j.id !== id || !STATES.has(String(j.state)) || typeof j.kind !== 'string') {
    throw new CorruptJobError(`jobs/${id}.json is not a JobStatus for ${id}`);
  }
  return j as JobStatus;
}

/**
 * The status of job `id` under `home` (ARIADNE_HOME), or null when the id is malformed, there is no
 * status file, or the file (or the jobs directory) is a symlink or resolves outside `home`.
 * Throws CorruptJobError for a file that is not a JobStatus of that id.
 */
export function loadJobIn(home: string, id: string): JobStatus | null {
  if (!isJobId(id)) return null;
  let text: string | null;
  try {
    text = readTextIn(home, 'jobs', `${id}.json`);
  } catch (e) {
    if (e instanceof PathEscapeError) return null;
    throw e;
  }
  return text === null ? null : parseJob(id, text);
}

/**
 * Every job under `home`, in queue order (queuedAt, then id). `active` keeps queued and running
 * jobs only. Names that are not `<job id>.json`, symlinks, files outside `home` and corrupt files are
 * skipped, so one bad entry never breaks the list.
 */
export function listJobsIn(home: string, o: { active?: boolean } = {}): JobStatus[] {
  let names: string[];
  try {
    names = readdirSync(resolveIn(home, 'jobs'));
  } catch {
    return []; // no jobs directory, or it resolves outside home
  }
  const out: JobStatus[] = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const id = name.slice(0, -'.json'.length);
    if (!isJobId(id)) continue;
    try {
      const job = loadJobIn(home, id);
      if (job && (!o.active || job.state === 'queued' || job.state === 'running')) out.push(job);
    } catch {
      // corrupt: skipped
    }
  }
  out.sort((a, b) => (a.queuedAt < b.queuedAt ? -1 : a.queuedAt > b.queuedAt ? 1 : a.id < b.id ? -1 : 1));
  return out;
}
