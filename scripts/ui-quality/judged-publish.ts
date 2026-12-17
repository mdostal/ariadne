// The publication of judged.json into several run folders as one act (story triage-and-judge; review 2 finding 1).
//
// No rename spans run folders, so the publication keeps a durable record and is recovered from it:
//   1. every member folder is locked; its new file and a link to its prior one are staged in <run>/.judged-staging-*,
//      fsynced, and the folder is then renamed to <run>/.judged-*;
//   2. every member gets a pointer, <run>/judged.pending.json, naming the record (readers refuse from here on:
//      src/quality/judged-publication.ts);
//   3. <session>/publication.json is written: THE DECISION. The session's recal.json and exit-0 session.json are already
//      staged and every judged file has passed its checks, so from here the publication is completed, not repeated;
//   4. each judged.json is renamed into place, then recal.json and session.json are linked into the session folder;
//      session.json comes last, so success never appears over a missing judged file;
//   5. the staging folders, the pointers and the record are removed.
// A process that dies leaves the pointers. Recovery (recoverJudgedPublication) takes the same locks and: with no record
// (died before 3) drops the staging and pointers of every member, nothing having been replaced (staging folders of a death
// before 2, which no pointer names, are dropped the same way, and a .judged-staging-* folder, never published from,
// whatever it holds); with a record in state `publishing`
// completes 4 and 5; in state `aborting` (a failure inside the publisher) restores every prior file. A publisher runs it
// on its runs before it publishes, a tile session before it reserves, and flayr-judge.ts recover runs it on request.
import { spawnSync } from 'node:child_process';
import {
  closeSync, constants as fsc, existsSync, fsyncSync, linkSync, lstatSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, renameSync,
  rmSync, unlinkSync, writeSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { JUDGED_FILE, JUDGED_PENDING_FILE } from '../../src/quality/judged-publication.ts';
import { Refusal, sha256 } from './instance.ts';
import { FLOCK } from './ledger.ts';

export const PUBLICATION_FILE = 'publication.json';
const RECORD_KIND = 'ariadne-judged-publication';
const POINTER_KIND = 'ariadne-judged-pending';
const STAGING_RE = /^\.judged-[A-Za-z0-9]+$/;
/** [review 4, F2] A staging folder whose files are not all in place yet, or are being removed: never published from. */
const UNREADY = '.judged-staging-';
const UNREADY_RE = /^\.judged-staging-[A-Za-z0-9]+$/;
const STAGE_RE = /^\.completion-[A-Za-z0-9]+$/;

/** Takes an exclusive kernel lock (flock) on `file` with a descriptor this process keeps; null when another holds it. */
export function takeLock(file: string, flags = fsc.O_RDWR | fsc.O_CREAT | fsc.O_NOFOLLOW): number | null {
  const fd = openSync(file, flags, 0o600);
  const r = spawnSync(FLOCK, ['-x', '-n', '3'], { stdio: ['ignore', 'ignore', 'ignore', fd], env: { PATH: '/usr/bin:/bin' }, timeout: 10_000 });
  if (r.status === 0) return fd;
  closeSync(fd);
  return null;
}

/** A run folder's own inode, locked: one publication or recovery of it at a time. */
function lockRun(dir: string): number {
  const fd = takeLock(dir, fsc.O_RDONLY | fsc.O_DIRECTORY | fsc.O_NOFOLLOW);
  if (fd === null) throw new Refusal('run-locked', `another process is publishing or recovering judgments in ${dir}`);
  return fd;
}

interface Member { dir: string; staging: string; new_sha256: string; prior_sha256: string | null }
interface Record_ {
  schema: 1; kind: typeof RECORD_KIND; session_id: string; state: 'publishing' | 'aborting';
  stage: string; session_sha256: string; recal_sha256: string; members: Member[];
}
interface Pointer {
  schema: 1; kind: typeof POINTER_KIND; session_id: string; record: string; staging: string; new_sha256: string; prior_sha256: string | null;
  /** Every member: what recovery checks, and then drops, when there is no record (the publisher died before it wrote it). */
  peers: Member[];
}

export interface Publication {
  /** The session folder, and its staging folder (inside it) holding the session.json and recal.json to publish. */
  sessionDir: string; stageDir: string; sessionId: string;
}
/** Test hook: called after each durable step, by name (staging:0, written:0, pointer:0, decided, renamed:0, …, cleared:0). */
export interface PublishHooks { at?: (step: string) => void }

function fsyncPath(path: string): void {
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function writeNewDurable(file: string, text: string): void {
  const fd = openSync(file, 'wx', 0o600);
  try {
    writeSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** Temporary file, fsync, rename, fsync of the folder. */
export function writeDurable(file: string, value: unknown): void {
  const tmp = `${file}.${process.pid}.tmp`;
  rmSync(tmp, { force: true });
  writeNewDurable(tmp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(tmp, file);
  fsyncPath(dirname(file));
}

/** The SHA-256 of a regular file; null when there is nothing; 'other' for anything else at that path. */
function shaAt(file: string): string | null {
  const st = lstatSync(file, { throwIfNoEntry: false });
  if (st === undefined) return null;
  return st.isFile() ? sha256(readFileSync(file)) : 'other';
}

function readJson(file: string, kind: string): Record<string, unknown> | null {
  if (lstatSync(file, { throwIfNoEntry: false }) === undefined) return null;
  let v: unknown;
  try {
    v = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    v = null;
  }
  const o = v as Record<string, unknown> | null;
  if (o === null || typeof o !== 'object' || o.schema !== 1 || o.kind !== kind || typeof o.session_id !== 'string') {
    throw new Refusal('publication-unreadable', `${file} is not a readable ${kind}: look at it before anything is published over it`);
  }
  return o;
}

function readPointer(dir: string): Pointer | null {
  const o = readJson(join(dir, JUDGED_PENDING_FILE), POINTER_KIND) as Pointer | null;
  if (o !== null && (typeof o.record !== 'string' || !isAbsolute(o.record) || basename(o.record) !== PUBLICATION_FILE || !STAGING_RE.test(String(o.staging)) ||
      !Array.isArray(o.peers) || o.peers.some((m) => typeof m?.dir !== 'string' || !isAbsolute(m.dir) || !STAGING_RE.test(String(m.staging)) ||
        typeof m.new_sha256 !== 'string' || (m.prior_sha256 !== null && typeof m.prior_sha256 !== 'string')))) {
    throw new Refusal('publication-unreadable', `${join(dir, JUDGED_PENDING_FILE)} names no publication record and staging folder`);
  }
  return o;
}

function readRecord(file: string): Record_ | null {
  const o = readJson(file, RECORD_KIND) as Record_ | null;
  if (o !== null && (!['publishing', 'aborting'].includes(o.state) || !STAGE_RE.test(String(o.stage)) || !Array.isArray(o.members) ||
      o.members.some((m) => typeof m?.dir !== 'string' || !isAbsolute(m.dir) || !STAGING_RE.test(String(m.staging))))) {
    throw new Refusal('publication-unreadable', `${file} is not a publication record`);
  }
  return o;
}

const ours = (dir: string, sessionId: string): boolean => readPointer(dir)?.session_id === sessionId;

/** Renamed out of the names recovery reads before it is removed: a removal cut short blocks nothing. */
function removeStaging(dir: string, name: string): void {
  const from = join(dir, name);
  if (lstatSync(from, { throwIfNoEntry: false }) === undefined) return;
  const to = join(dir, `${UNREADY}${name.slice('.judged-'.length)}`);
  renameSync(from, to);
  fsyncPath(dir);
  rmSync(to, { recursive: true, force: true });
}

function dropMember(m: { dir: string; staging: string }, sessionId: string): void {
  removeStaging(m.dir, m.staging);
  if (ours(m.dir, sessionId)) unlinkSync(join(m.dir, JUDGED_PENDING_FILE));
  fsyncPath(m.dir);
}

const inconsistent = (what: string): Refusal =>
  new Refusal('publication-inconsistent', `${what}: the publication cannot be finished or undone from its record; look at the run folder`);

/** [review 3, N2] There is no record, and something was already replaced: new and old results may stand side by side. */
const recordMissing = (dir: string, record: string): Refusal => inconsistent(
  `${dir} no longer holds the ${JUDGED_FILE} it held before its publication, and there is no record of it (${record}): ` +
  'results may be partly replaced. Nothing was removed: restore the record, or put each run\'s .judged-*/prior back by hand');

/** Step 4. Idempotent: what is already in place is left. A member whose pointer is gone was finished before. */
function install(record: Record_, recordFile: string, at: (step: string) => void): void {
  const sessionDir = dirname(recordFile);
  const stage = join(sessionDir, record.stage);
  for (const [i, m] of record.members.entries()) {
    if (!ours(m.dir, record.session_id)) continue;
    const target = join(m.dir, JUDGED_FILE);
    const have = shaAt(target);
    if (have !== m.new_sha256) {
      const staged = join(m.dir, m.staging, 'new');
      if (have !== m.prior_sha256 || shaAt(staged) !== m.new_sha256) throw inconsistent(`${target} is neither the prior file nor the new one`);
      renameSync(staged, target);
      fsyncPath(m.dir);
    }
    at(`renamed:${i}`);
  }
  // session.json last: success appears only when every judged file is in place.
  for (const [name, want] of [['recal.json', record.recal_sha256], ['session.json', record.session_sha256]] as const) {
    const file = join(sessionDir, name);
    const have = shaAt(file);
    if (have === null) linkSync(join(stage, name), file);
    else if (have !== want) throw inconsistent(`${file} exists and is not the one this publication staged`);
  }
  fsyncPath(sessionDir);
  at('published');
}

/** Step 5. Everything is published; what is removed here is only the way to finish or undo it. */
function clean(record: Record_, recordFile: string, at: (step: string) => void): void {
  const sessionDir = dirname(recordFile);
  for (const [i, m] of record.members.entries()) {
    dropMember(m, record.session_id);
    at(`cleared:${i}`);
  }
  unlinkSync(recordFile);
  rmSync(join(sessionDir, record.stage), { recursive: true, force: true });
  fsyncPath(sessionDir);
}

/** Puts every prior judged.json back, then drops the staging folders, pointers and record. Idempotent. */
function rollBack(members: readonly Member[], sessionId: string, record: { value: Record_; file: string } | null): void {
  for (const m of members) {
    if (!ours(m.dir, sessionId)) continue;
    const target = join(m.dir, JUDGED_FILE);
    if (shaAt(target) !== m.new_sha256 || m.new_sha256 === m.prior_sha256) continue;
    if (m.prior_sha256 === null) unlinkSync(target);
    else {
      const prior = join(m.dir, m.staging, 'prior');
      if (shaAt(prior) !== m.prior_sha256) throw inconsistent(`the prior ${JUDGED_FILE} of ${m.dir} is not in its staging folder`);
      renameSync(prior, target);
    }
    fsyncPath(m.dir);
  }
  if (record !== null) {
    const sessionDir = dirname(record.file);
    for (const [name, want] of [['recal.json', record.value.recal_sha256], ['session.json', record.value.session_sha256]] as const) {
      if (shaAt(join(sessionDir, name)) === want) unlinkSync(join(sessionDir, name));
    }
  }
  for (const m of members) dropMember(m, sessionId);
  if (record !== null) {
    unlinkSync(record.file);
    fsyncPath(dirname(record.file));
  }
}

/**
 * Whether a session folder's publication still has a run to finish or undo. Pointers are written before the record and
 * removed before it, so a record that no run points at is all that is left of a publication that ended: it is removed.
 */
export function publicationPending(sessionDir: string): boolean {
  const file = join(sessionDir, PUBLICATION_FILE);
  const record = readRecord(file);
  if (record === null) return false;
  const dirs = record.members.map((m) => m.dir).filter((d) => existsSync(d));
  const locks: number[] = [];
  try {
    for (const dir of dirs) {
      // A publisher or a recovery at work on a member: not over yet.
      const fd = takeLock(dir, fsc.O_RDONLY | fsc.O_DIRECTORY | fsc.O_NOFOLLOW);
      if (fd === null) return true;
      locks.push(fd);
    }
    if (dirs.some((dir) => ours(dir, record.session_id))) return true;
    rmSync(file, { force: true });
    rmSync(join(sessionDir, record.stage), { recursive: true, force: true });
    fsyncPath(sessionDir);
    return false;
  } finally {
    for (const fd of locks) closeSync(fd);
  }
}

export type Recovery = 'none' | 'discarded' | 'completed' | 'rolled-back';

const folders = (dir: string, re: RegExp): string[] => readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && re.test(e.name)).map((e) => e.name);

/** A publisher that died while it was still staging left folders that no pointer names. Nothing was replaced. */
function sweepStagings(dir: string): Recovery {
  if (folders(dir, STAGING_RE).length === 0 && folders(dir, UNREADY_RE).length === 0) return 'none';
  const fd = lockRun(dir);
  try {
    if (readPointer(dir) !== null) throw new Refusal('run-locked', `a publication began in ${dir} while it was read: recover again`);
    // [review 3, N2] A staging folder got its name with both files in place: one whose new file is gone was renamed out
    // of. Then the judged.json is no longer its prior one, and without pointer and record nothing here may be dropped.
    const have = shaAt(join(dir, JUDGED_FILE));
    for (const name of folders(dir, STAGING_RE)) {
      if (shaAt(join(dir, name, 'new')) === null && shaAt(join(dir, name, 'prior')) !== have) throw recordMissing(dir, `no pointer either, only ${name}`);
    }
    for (const name of folders(dir, STAGING_RE)) removeStaging(dir, name);
    for (const name of folders(dir, UNREADY_RE)) rmSync(join(dir, name), { recursive: true, force: true });
    fsyncPath(dir);
    return 'discarded';
  } finally {
    closeSync(fd);
  }
}

/** Finishes or undoes a publication that died, from any one of its run folders (see the header). */
export function recoverJudgedPublication(runDir: string): Recovery {
  const st = lstatSync(runDir, { throwIfNoEntry: false });
  if (st === undefined) return 'none';
  const dir = realpathSync(runDir);
  const first = readPointer(dir);
  if (first === null) return sweepStagings(dir);
  const known = readRecord(first.record);
  const dirs = known?.session_id === first.session_id ? known.members.map((m) => m.dir) : first.peers.map((m) => m.dir).filter((d) => existsSync(d));
  if (!dirs.includes(dir)) throw inconsistent(`${first.record} does not name ${dir}`);
  const locks: number[] = [];
  try {
    for (const d of dirs) locks.push(lockRun(d));
    const pointer = readPointer(dir);
    if (pointer === null || pointer.session_id !== first.session_id) return 'none';
    const record = readRecord(pointer.record);
    if (record === null || record.session_id !== pointer.session_id) {
      // Never decided, so nothing was replaced; or the record is gone. [review 3, N2] Which of the two is read off every
      // member, not only the one asked about, before anything of any of them is dropped.
      for (const peer of pointer.peers) {
        if (!dirs.includes(peer.dir)) throw inconsistent(`${peer.dir} is gone and there is no record: whether it was replaced cannot be told`);
        if (shaAt(join(peer.dir, JUDGED_FILE)) !== peer.prior_sha256) throw recordMissing(peer.dir, pointer.record);
      }
      for (const peer of pointer.peers) dropMember(peer, pointer.session_id);
      return 'discarded';
    }
    if (record.members.some((m) => !dirs.includes(m.dir))) throw new Refusal('run-locked', 'the publication changed while it was read: recover again');
    // A session folder that recorded another ending is not given this one.
    const sessionHas = shaAt(join(dirname(pointer.record), 'session.json'));
    if (record.state === 'publishing' && (sessionHas === null || sessionHas === record.session_sha256)) {
      install(record, pointer.record, () => {});
      clean(record, pointer.record, () => {});
      return 'completed';
    }
    if (record.state !== 'aborting') writeDurable(pointer.record, { ...record, state: 'aborting' });
    rollBack(record.members, record.session_id, { value: record, file: pointer.record });
    return 'rolled-back';
  } finally {
    for (const fd of locks) closeSync(fd);
  }
}

/**
 * Publishes every judgment, or none: a failure inside this process restores the prior files and throws; a process that
 * dies is recovered as the header says. `to.stageDir` holds session.json and recal.json.
 */
export function publishJudgments(judgments: readonly { dir: string; text: string }[], to: Publication, hooks: PublishHooks = {}): string[] {
  const at = hooks.at ?? ((): void => {});
  // What an earlier publisher left on these runs is finished or undone first.
  for (const j of judgments) recoverJudgedPublication(j.dir);
  const recordFile = join(realpathSync(to.sessionDir), PUBLICATION_FILE);
  const members: Member[] = [];
  const locks: number[] = [];
  let record: Record_ | null = null;
  let published = false;
  try {
    for (const [i, j] of judgments.entries()) {
      const dir = realpathSync(j.dir);
      locks.push(lockRun(dir));
      if (readPointer(dir) !== null) throw new Refusal('publication-pending', `${dir} holds an unfinished publication: recover it first`);
      const target = join(dir, JUDGED_FILE);
      const prior = lstatSync(target, { throwIfNoEntry: false });
      if (prior && !prior.isFile()) throw new Refusal('invalid-judged-file', `${target} must be a regular file`);
      const unready = mkdtempSync(join(dir, UNREADY));
      const m: Member = { dir, staging: `.judged-${unready.slice(-6)}`, new_sha256: sha256(j.text), prior_sha256: prior ? sha256(readFileSync(target)) : null };
      try {
        at(`staging:${i}`);
        writeNewDurable(join(unready, 'new'), j.text);
        if (prior) linkSync(target, join(unready, 'prior'));
        fsyncPath(unready);
        at(`written:${i}`);
        renameSync(unready, join(dir, m.staging));
      } catch (e) {
        rmSync(unready, { recursive: true, force: true });
        throw e;
      }
      members.push(m);
      fsyncPath(dir);
    }
    for (const name of ['session.json', 'recal.json']) fsyncPath(join(to.stageDir, name));
    fsyncPath(to.stageDir);
    const next: Record_ = {
      schema: 1, kind: RECORD_KIND, session_id: to.sessionId, state: 'publishing', stage: basename(to.stageDir),
      session_sha256: sha256(readFileSync(join(to.stageDir, 'session.json'))), recal_sha256: sha256(readFileSync(join(to.stageDir, 'recal.json'))), members,
    };
    for (const [i, m] of members.entries()) {
      const pointer: Pointer = {
        schema: 1, kind: POINTER_KIND, session_id: to.sessionId, record: recordFile, staging: m.staging, new_sha256: m.new_sha256, prior_sha256: m.prior_sha256,
        peers: members,
      };
      writeDurable(join(m.dir, JUDGED_PENDING_FILE), pointer);
      at(`pointer:${i}`);
    }
    writeDurable(recordFile, next);
    record = next;
    at('decided');
    install(record, recordFile, at);
    published = true;
    clean(record, recordFile, at);
    return members.map((m) => join(m.dir, JUDGED_FILE));
  } catch (err) {
    // Once everything is installed nothing is undone: a failed clean-up leaves pointers, which recovery removes.
    if (published) throw err;
    if (record === null) rollBack(members, to.sessionId, null);
    else {
      writeDurable(recordFile, { ...record, state: 'aborting' });
      rollBack(members, to.sessionId, { value: record, file: recordFile });
    }
    throw err;
  } finally {
    for (const fd of locks) closeSync(fd);
  }
}
