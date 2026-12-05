// The crawl-set runner (C9, C10, D9): one `ariadne crawl` is one crawl set, a run of one snapshot per
// viewport, in order, under ONE crawl-lock acquisition, described by <runs root>/sets/<setId>/set.json.
//
// Single lock owner (R22): acquireLock is not re-entrant. runCrawlSet calls acquireLockHandle()
// exactly once when it is not handed a LockHandle (`lockHeld`), never when it is, and releases only a
// handle it acquired. The run-queue worker (crawl-run-queue) acquires once per cycle and passes its
// handle; `ariadne crawl` passes none. Nothing else in this file touches the lock.
//
// Each member is a full, separate crawl (src/crawler.ts crawl()): its own browser, safety layers,
// tunnel and WebSocket sink, all closed before the next member starts. Members never share state.
//
// `auto` (breakpoints-auto, D9): a new set whose specs include `auto` runs detectBreakpoints once,
// after the lock is taken and before set.json is first written, and records its BreakpointReport in
// set.json.breakpoints. The other specs are checked before the lock.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import {
  ConfigError, configHash, MAX_VIEWPORT_PX, resolveViewport, resolveViewports, signedInProbeRefusal, validate, viewportClassFor, VIEWPORT_ALIASES, DEFAULT_VIEWPORTS,
  type AutoViewportResolver, type CrawlConfig, type ResolvedViewport,
} from '../config.ts';
import { assertCheckpointMode, assertResumableCheckpoint, CrawlModeError } from './frontier.ts';
import { checkModeOptions, Crawler, resumeDirFor, stamp, type Checkpoint, type CrawlOptions, type CrawlResult } from '../crawler.ts';
import { acquireLockHandle, type LockHandle } from '../lock.ts';
import type { SnapshotMeta, ViewportClass } from '../model.ts';
import { confine, crawlRunsRoot, ensurePrivateDir, isSlug, runsRoot } from '../paths.ts';
import { readCrawlSetManifest, setDirFor } from '../read/sets.ts';
import { isSnapshotId } from '../read/validate.ts';
import { readGraphJson, writeFileAtomic } from '../store.ts';
import { AUTO_SIGNED_IN_HINT, autoViewports, detectBreakpoints } from './breakpoints.ts';
import { isSetId, type BreakpointReport, type CrawlSetManifest, type CrawlSetMember, type CrawlSetOptions } from './crawl-set-types.ts';

// The contract types, the set id rule and the set.json reader live in modules src/read can import.
export * from './crawl-set-types.ts';
export { crawlSetManifestError, readCrawlSetManifest, setDirFor } from '../read/sets.ts';

/** What a caller may add to CrawlSetOptions. None of it changes the manifest's shape. */
export interface CrawlSetExtras {
  /** Recorded as CrawlSetManifest.configPath (the CLI passes the absolute --config path). */
  configPath?: string;
  appVersion?: string;
  /**
   * Triage t-044: the app version the run queue's probe read just before this session (the member it
   * runs). Each member session compares what it sees with it from its first page on (CrawlOptions.expectedAppVersion).
   */
  expectedAppVersion?: string | null;
  /** Full mode: end each member session after this many new states (chunk.maxNewStates, `--chunk-states`). */
  chunkMaxNewStates?: number | null;
  /**
   * `--resume <runDir>`: a run directory inside the runs root. A member of a set resumes that set
   * (as `--resume-set <its set> --member <its viewport>`); a snapshot from before crawl sets resumes
   * as a new set of one that it joins.
   */
  resumeDir?: string;
  /**
   * A fixed resolver for `auto`, used instead of detection (set.json.breakpoints stays null). Without
   * one, a new set whose specs include `auto` runs breakpoint detection once, under the set's lock.
   */
  auto?: AutoViewportResolver;
  log?: (msg: string) => void;
  /** Called after each member's crawl returns (the CLI prints it). */
  onMemberDone?: (member: CrawlSetMember, result: CrawlResult) => void;
  /**
   * Called with each member's Crawler once it exists, before it runs (crawl-run-queue): the run-queue
   * worker keeps it to call requestStop() for a cancel, a disk floor or its own SIGTERM.
   */
  onCrawler?: (c: CrawlerHandle) => void;
  /**
   * Called with a member's run directory as soon as it is known: before a resumed member's crawl, and
   * when a new member's snapshot directory is created (the run-queue worker reads its checkpoint for
   * progress).
   */
  onMemberRunDir?: (member: string, runDir: string) => void;
}

/** What a caller of runCrawlSet may do with a running member's Crawler: stop it at its next safe point, resumably. */
export type CrawlerHandle = Pick<Crawler, 'requestStop'>;

/** The default `crawl` dep: crawl() from src/crawler.ts, with the Crawler handed to `onCrawler` before it runs. */
function crawlWithHandle(opts: CrawlOptions, onCrawler?: (c: CrawlerHandle) => void): Promise<CrawlResult> {
  const c = new Crawler(opts);
  onCrawler?.(c);
  return c.run();
}

/** The injected seam (tests count lock acquisitions through it). */
export interface CrawlSetDeps {
  acquireLockHandle: typeof acquireLockHandle;
  /** One member's crawl. `onCrawler`, when given, must receive the Crawler before it runs (the default does). */
  crawl: (opts: CrawlOptions, onCrawler?: (c: CrawlerHandle) => void) => Promise<CrawlResult>;
  /** breakpoints-auto: detection for `auto` (default: detectBreakpoints in src/crawl/breakpoints.ts). */
  detectBreakpoints?: (url: string, cfg: CrawlConfig, opts: { log?: (m: string) => void; signal?: AbortSignal }) => Promise<BreakpointReport>;
}

/**
 * SIGINT or SIGTERM arrived while `auto` detection ran: the set was never created (no set.json, no
 * member ran), so there is nothing to resume. Run the command again.
 */
export class CrawlSetStoppedError extends Error {}

/** ` (<stopReason>)` of a finished member's graph.json, or '' when it has none or cannot be read. */
function finishedReason(root: string, m: CrawlSetMember): string {
  if (m.snapshotId === null) return '';
  try {
    const why = readGraphJson(join(confine(root, m.snapshotId), 'graph.json')).snapshot.stopReason;
    return why ? ` (${why})` : '';
  } catch {
    return '';
  }
}

/** A finished member: nothing left to run (D9). */
function done(status: CrawlSetMember['status']): boolean {
  return status === 'complete' || status === 'budget-exhausted';
}

/** What a run will do, decided before the lock is taken (and before anything is written). */
interface Plan {
  /** An existing set to continue, or null for a new one. */
  setId: string | null;
  viewports: ResolvedViewport[];
  member: string | null;
  /** A new set of one whose member resumes this run directory (a snapshot from before crawl sets). */
  legacyResume: { dir: string; snapshotId: string } | null;
  /**
   * A new set whose specs include `auto` and no fixed resolver: `viewports` holds the other specs
   * only (checked now), and the set is resolved again after detection, under the lock.
   */
  detect: boolean;
}

function plan(opts: CrawlSetOptions & CrawlSetExtras, cfg: CrawlConfig, root: string): Plan {
  if (opts.resumeSetId !== null && opts.resumeDir !== undefined) throw new ConfigError('Give either a set to resume or a run directory to resume, not both');
  let setId = opts.resumeSetId;
  let member = opts.member;
  let legacyResume: Plan['legacyResume'] = null;
  let viewports: ResolvedViewport[] | null = null;
  if (opts.resumeDir !== undefined) {
    const dir = resumeDirFor(cfg, opts.resumeDir); // confined to the runs root, before the lock
    const file = join(dir, 'checkpoint.json');
    if (!existsSync(file)) throw new Error(`No checkpoint at ${file}`);
    // Decoded from bytes: readFileSync(file, 'utf8') refuses a file over V8's string limit in UTF-8 bytes (docs/graph-schema.md, "Size limit").
    const cp: unknown = JSON.parse(readFileSync(file).toString('utf8'));
    // A v1 checkpoint is refused here, before the lock, a set or any write (priority-frontier, D10),
    // and so is a checkpoint written in another mode (crawl-mode-full).
    assertResumableCheckpoint(cp, file);
    assertCheckpointMode(cp, opts.mode, file, opts.flowsFirst);
    const snap = (cp as Checkpoint).graph?.snapshot;
    if (!snap || !isSnapshotId(snap.id)) throw new Error(`${file} is not a crawl checkpoint`);
    // The checkpoint decides the viewport. A list, or one viewport (or member) that is not the
    // checkpoint's, is refused rather than ignored.
    const was = snap.viewport?.name;
    if (opts.viewports.length > 1) throw new ConfigError(`--resume continues one snapshot (viewport ${was}); it takes no viewport list (got ${opts.viewports.join(',')})`);
    if (opts.viewports.length === 1) {
      const spec = opts.viewports[0];
      let named: string | null = null;
      try {
        named = resolveViewport(spec, cfg).name;
      } catch {
        /* not a viewport today (e.g. an old config name): only the spec itself can match */
      }
      if (spec !== was && named !== was) throw new ConfigError(`--viewport ${spec} does not match the checkpoint's viewport ${was} (${file})`);
    }
    if (opts.member !== null && opts.member !== was) throw new ConfigError(`--member ${opts.member} does not match the checkpoint's viewport ${was} (${file})`);
    const inSet = typeof snap.crawlSet === 'string' && isSetId(snap.crawlSet) && existsSync(join(setDirFor(root, snap.crawlSet), 'set.json'));
    if (inSet) {
      setId = snap.crawlSet;
      member ??= snap.viewport.name;
    } else {
      // A snapshot from before crawl sets continues at the viewport it was crawled at (an old `phone`
      // or 1280x800 desktop stays what it was): its own snapshot.viewport, not today's presets.
      viewports = [viewportOfCheckpoint(snap.viewport, file, opts.log ?? ((m: string) => console.log(m)))];
      // Run directories sit directly under the runs root and are named after their snapshot.
      if (!isSnapshotId(basename(dir)) || confine(root, basename(dir)) !== dir) throw new ConfigError(`${dir} is not a run directory directly under ${root}`);
      legacyResume = { dir, snapshotId: basename(dir) };
    }
  }
  if (setId !== null) {
    const m = readCrawlSetManifest(root, setId);
    if (m.target !== cfg.target || m.role !== cfg.role.name) throw new ConfigError(`Crawl set ${setId} is for ${m.target}/${m.role}, not ${cfg.target}/${cfg.role.name}`);
    viewports = m.viewports;
    // The first member the run would resume: a v1 checkpoint there is refused now, before the lock,
    // so set.json is never rewritten for a member that cannot continue (priority-frontier, D10).
    const next = m.members.find((x) => (member === null || x.viewportName === member) && !done(x.status));
    if (next?.snapshotId != null) {
      const cpFile = join(confine(root, next.snapshotId), 'checkpoint.json');
      if (existsSync(cpFile)) {
        const cp: unknown = JSON.parse(readFileSync(cpFile).toString('utf8'));
        assertResumableCheckpoint(cp, cpFile);
        assertCheckpointMode(cp, opts.mode, cpFile, opts.flowsFirst);
      }
    }
    // A set is crawled in one mode: its members' budgets and chunk counts mean nothing in another.
    if (m.mode !== opts.mode) throw new CrawlModeError(`crawl set ${m.id} mode ${m.mode} does not match --mode ${opts.mode}`);
  }
  // `auto` without a fixed resolver is detected after the lock is taken; every other spec (and a
  // name listed twice among them) is checked here, before the lock.
  const detect = viewports === null && opts.auto === undefined && opts.viewports.includes('auto');
  if (viewports === null && opts.viewports.filter((v) => v === 'auto').length > 1) throw new ConfigError('Invalid viewports: "auto" is listed twice');
  // Round-2 review N6: `auto` would load the signed-in session in the probe browser. Refused before the lock.
  const signedIn = detect ? signedInProbeRefusal(cfg, '"auto" viewports (breakpoint detection)', AUTO_SIGNED_IN_HINT) : null;
  if (signedIn !== null) throw new ConfigError(signedIn);
  viewports ??= resolveViewports(opts.viewports, cfg, detect ? () => [] : opts.auto);
  // Detected members are named auto-<width>: another viewport with such a name could collide with one.
  const autoNamed = detect ? viewports.find((v) => /^auto-\d+$/.test(v.name)) : undefined;
  if (autoNamed) throw new ConfigError(`Invalid viewports: "${autoNamed.name}" may collide with a member \`auto\` detects (auto-<width>); rename it`);
  if (!detect) checkMember(member, viewports);
  return { setId, viewports, member, legacyResume, detect };
}

function checkMember(member: string | null, viewports: ResolvedViewport[]): void {
  if (member !== null && !viewports.some((v) => v.name === member)) {
    throw new ConfigError(`--member ${JSON.stringify(member)} is not a viewport of this set (${viewports.map((v) => v.name).join(', ')})`);
  }
}

/** The member viewport for a pre-set checkpoint, from its own snapshot.viewport (checked like a spec). */
function viewportOfCheckpoint(v: Partial<SnapshotMeta['viewport']> | undefined, file: string, log: (m: string) => void): ResolvedViewport {
  const size = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= MAX_VIEWPORT_PX;
  if (!v || !isSlug(v.name) || !size(v.width) || !size(v.height)) throw new ConfigError(`${file}: its snapshot.viewport is not a viewport`);
  const preset = Object.hasOwn(DEFAULT_VIEWPORTS, v.name) || Object.hasOwn(VIEWPORT_ALIASES, v.name);
  // A class the manifest reader would refuse is replaced by the name rule.
  let cls = v.class as unknown;
  if (!VIEWPORT_CLASSES.includes(cls as ViewportClass)) {
    cls = viewportClassFor(v.name);
    log(`warning: ${file}: viewport class ${JSON.stringify(v.class ?? null)} is not ${VIEWPORT_CLASSES.join(', ')}; using ${cls as string} (by name)`);
  }
  const out: ResolvedViewport = { name: v.name, width: v.width, height: v.height, class: cls as ViewportClass, source: preset ? 'preset' : 'custom' };
  if (typeof v.isMobile === 'boolean') out.isMobile = v.isMobile;
  if (typeof v.hasTouch === 'boolean') out.hasTouch = v.hasTouch;
  return out;
}

const VIEWPORT_CLASSES: readonly ViewportClass[] = ['desktop', 'tablet', 'mobile', 'custom'];

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** A fresh set id whose directory does not exist yet (set ids have one-second resolution). */
async function newSetId(cfg: CrawlConfig, root: string): Promise<string> {
  let id = `${cfg.target}-${cfg.role.name}-set-${stamp()}`;
  // Never reuse an existing set's directory.
  for (let i = 0; existsSync(setDirFor(root, id)); i++) {
    if (i >= 3) throw new Error(`Crawl set ${id} already exists`);
    await sleep(1000);
    id = `${cfg.target}-${cfg.role.name}-set-${stamp()}`;
  }
  return id;
}

/** A new set's manifest: status 'pending', every member 'pending'. */
function newManifest(
  id: string, cfg: CrawlConfig, opts: CrawlSetOptions & CrawlSetExtras, viewports: ResolvedViewport[], hash: string, breakpoints: BreakpointReport | null,
): CrawlSetManifest {
  return {
    setVersion: 1, id, target: cfg.target, role: cfg.role.name, mode: opts.mode, configPath: opts.configPath ?? '', configHash: hash,
    createdAt: new Date().toISOString(), viewports,
    members: viewports.map((v) => ({ viewportName: v.name, snapshotId: null, runDir: null, status: 'pending' as const })),
    status: 'pending', breakpoints,
  };
}

/**
 * Creates a new crawl set without crawling it (crawl-run-queue: `ariadne queue add` needs the set id
 * before the immutable QueueJob is written). Validates like runCrawlSet, then writes
 * <runs root>/sets/<setId>/set.json with status 'pending' and every member 'pending', and returns the
 * set id. Takes no lock and sends no request. A set to resume (`resumeSetId`, `resumeDir`), a single
 * `member` and `auto` viewports (detected only under the crawl lock) are refused with ConfigError.
 * The set directory is created exclusively, so a concurrent crawl never shares it.
 */
export async function initCrawlSet(opts: CrawlSetOptions & CrawlSetExtras): Promise<string> {
  if (opts.resumeSetId !== null || opts.resumeDir !== undefined) throw new ConfigError('initCrawlSet creates a new set; it resumes none');
  if (opts.member !== null) throw new ConfigError('initCrawlSet creates every member of a new set; it takes no --member');
  if (opts.viewports.includes('auto') && opts.auto === undefined) {
    throw new ConfigError('"auto" viewports are detected under the crawl lock when a set starts; a queued set needs fixed viewports (desktop, tablet, mobile, WxH or a config name)');
  }
  // The mode rules runCrawlSet applies (flowsFirst needs mode full, crawl-mode-flows).
  checkModeOptions(opts.mode, opts);
  const cfg: CrawlConfig = structuredClone(opts.config);
  validate(cfg);
  const root = runsRoot(cfg.outDir);
  const p = plan(opts, cfg, root);
  crawlRunsRoot(cfg); // a signed-in set's runs root is 0700 (round-2 review N12), once the plan holds
  ensurePrivateDir(confine(root, 'sets'));
  for (let attempt = 0; ; attempt++) {
    const manifest = newManifest(await newSetId(cfg, root), cfg, opts, p.viewports, configHash(cfg), null);
    const dir = setDirFor(root, manifest.id);
    try {
      mkdirSync(dir, { mode: 0o700 }); // exclusive: EEXIST when a crawl took this id meanwhile
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST' && attempt < 3) continue;
      throw e;
    }
    ensurePrivateDir(dir);
    writeFileAtomic(join(dir, 'set.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    return manifest.id;
  }
}

/**
 * Runs a crawl set: one crawl per viewport, in order, under one lock acquisition (or under the
 * caller's `lockHeld`, which is never acquired again and never released here). Config, viewport,
 * member and resume errors throw before the lock is taken and before anything is written. set.json
 * is written atomically after every member transition. A member that stops interrupted (signal,
 * session limit, robots) stops the set: later members stay pending and the set is 'unfinished'.
 * `resumeSetId` continues such a set: an interrupted member resumes from its checkpoint, then the
 * pending ones run.
 */
export async function runCrawlSet(opts: CrawlSetOptions & CrawlSetExtras & { lockHeld?: LockHandle }, _deps: Partial<CrawlSetDeps> = {}): Promise<CrawlSetManifest> {
  const deps: CrawlSetDeps = { acquireLockHandle, crawl: crawlWithHandle, ..._deps };
  const detect = deps.detectBreakpoints ?? detectBreakpoints;
  const log = opts.log ?? ((m: string) => console.log(m));
  // D10: `full` needs a session limit (the chunk); totals, the chunk state cap and flowsFirst belong to `full`.
  checkModeOptions(opts.mode, opts);
  const cfg: CrawlConfig = structuredClone(opts.config);
  validate(cfg);
  const root = runsRoot(cfg.outDir);
  const p = plan(opts, cfg, root);
  crawlRunsRoot(cfg); // a signed-in set's runs root is 0700 (round-2 review N12), once the plan holds

  const handle = opts.lockHeld ?? deps.acquireLockHandle(undefined, `${cfg.target}/${cfg.role.name}/${p.detect ? opts.viewports.join(',') : p.viewports.map((v) => v.name).join(',')}`);
  // A signal between two members stops the set before the next one starts; during a member, the
  // crawler stops at its next safe point and the member ends interrupted.
  let signalled = false;
  const stopDetection = new AbortController();
  const onSignal = (): void => {
    signalled = true;
    stopDetection.abort();
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  process.on('SIGHUP', onSignal); // dead-page triage review: the crawler owns SIGHUP too
  try {
    const hash = configHash(cfg);
    let manifest: CrawlSetManifest;
    if (p.setId !== null) {
      manifest = readCrawlSetManifest(root, p.setId); // again, now that this process holds the lock
      if (manifest.configHash !== hash) log(`warning: the config changed since crawl set ${manifest.id} started (configHash ${manifest.configHash.slice(0, 12)} -> ${hash.slice(0, 12)})`);
    } else {
      // `auto` (D9): detection runs once, here, under this set's single lock and before any member.
      let breakpoints: BreakpointReport | null = null;
      if (p.detect) {
        // A signal during detection closes its browser at once, and a signal during or right after
        // it stops here: the set is never created (no set.json with every member pending). No member
        // ran, so there is nothing to resume; a stop between members still leaves a resumable set.
        const stopped = (): CrawlSetStoppedError => new CrawlSetStoppedError(`crawl set stopped by a signal during breakpoint detection, before it started; nothing was written`);
        try {
          breakpoints = await detect(cfg.startUrl, cfg, { log, signal: stopDetection.signal });
        } catch (e) {
          if (signalled) throw stopped();
          throw e;
        }
        if (signalled) throw stopped();
        p.viewports = resolveViewports(opts.viewports, cfg, () => autoViewports(breakpoints!));
        checkMember(p.member, p.viewports);
      }
      manifest = newManifest(await newSetId(cfg, root), cfg, opts, p.viewports, hash, breakpoints);
      if (p.legacyResume) Object.assign(manifest.members[0], { snapshotId: p.legacyResume.snapshotId, runDir: p.legacyResume.dir, status: 'interrupted' });
    }
    ensurePrivateDir(confine(root, 'sets'));
    const dir = ensurePrivateDir(setDirFor(root, manifest.id));
    const write = (): void => writeFileAtomic(join(dir, 'set.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    manifest.status = 'running';
    write();
    log(`crawl set ${manifest.id}: ${manifest.viewports.map((v) => `${v.name} ${v.width}x${v.height}`).join(', ')}`);

    try {
      for (const m of manifest.members) {
        if (p.member !== null && m.viewportName !== p.member) continue;
        if (done(m.status)) {
          // A member asked for by name (--member, --resume <its runDir>) that is already finished: say why.
          if (p.member !== null) log(`member ${m.viewportName} is already ${m.status}${finishedReason(root, m)}: nothing to resume`);
          continue;
        }
        if (signalled) break;
        const vp = manifest.viewports.find((v) => v.name === m.viewportName)!;
        // Run directories are <runs root>/<snapshotId>: the manifest's runDir string is not trusted.
        const runDir = m.snapshotId !== null ? confine(root, m.snapshotId) : null;
        const resumeDir = runDir !== null && existsSync(join(runDir, 'checkpoint.json')) ? runDir : undefined;
        if (resumeDir === undefined && m.snapshotId !== null) {
          // Nothing to resume from (the member stopped before its first checkpoint, or it was removed):
          // the member starts again as a new snapshot, and set.json says so.
          const note = `snapshot ${m.snapshotId} had no checkpoint.json to resume from; restarted as a new snapshot`;
          log(`warning: crawl set ${manifest.id}, member ${m.viewportName}: ${note}`);
          m.note = note;
        }
        if (resumeDir === undefined) Object.assign(m, { snapshotId: null, runDir: null });
        m.status = 'running';
        write();
        if (resumeDir !== undefined) opts.onMemberRunDir?.(m.viewportName, resumeDir);
        let result: CrawlResult;
        try {
          const crawlOpts: CrawlOptions = {
            config: cfg, viewport: vp.name, resolvedViewport: vp, crawlSet: manifest.id, resumeDir, appVersion: opts.appVersion,
            ...(opts.expectedAppVersion != null ? { expectedAppVersion: opts.expectedAppVersion } : {}),
            sessionLimitSec: opts.sessionLimitSec ?? undefined, log,
            mode: opts.mode, flowsFirst: opts.flowsFirst, chunkMaxNewStates: opts.chunkMaxNewStates ?? null, totals: opts.totals ?? { states: null, timeSec: null },
            onRunDir: (snapshotId, newDir) => {
              Object.assign(m, { snapshotId, runDir: newDir });
              write();
              opts.onMemberRunDir?.(m.viewportName, newDir);
            },
          };
          result = await deps.crawl(crawlOpts, opts.onCrawler);
        } catch (e) {
          // The crawler checkpointed the member as interrupted before rethrowing; without a snapshot nothing ran.
          m.status = m.snapshotId !== null ? 'interrupted' : 'pending';
          throw e;
        }
        const status = result.graph.snapshot.status;
        Object.assign(m, { snapshotId: result.graph.snapshot.id, runDir: result.runDir, status });
        write();
        opts.onMemberDone?.(m, result);
        if (!done(status)) break;
      }
    } finally {
      manifest.status = manifest.members.every((m) => done(m.status)) ? 'complete' : 'unfinished';
      write();
    }
    log(`crawl set ${manifest.id}: ${manifest.status} (${manifest.members.map((m) => `${m.viewportName} ${m.status}`).join(', ')}) -> ${join(dir, 'set.json')}`);
    return manifest;
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    process.off('SIGHUP', onSignal);
    if (!opts.lockHeld) handle.release();
  }
}
