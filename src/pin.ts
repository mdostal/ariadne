// Pinned previews (docs/pinned-crawls.md, decisions D17): a crawl of one immutable deployment of a
// target, recorded once in ARIADNE_HOME/pins/<name>.json and read by every config that names the pin,
// so no config carries a deployment URL literal. Browser-free: config.ts (bundled by src/read) imports it.
import { existsSync, readFileSync } from 'node:fs';
import { ensurePrivateDir, homePath, isSlug, writePrivateAtomic } from './paths.ts';
import type { PinCitation } from './model.ts';

/** ARIADNE_HOME/pins/<name>.json: one pinned deployment. Written by `ariadne pin record`. */
export interface PinRecord {
  pinVersion: 1;
  /** The pin's name (a slug): configs name it in `pin.name`. */
  name: string;
  /** owner/repo of the target's code. */
  repo: string;
  /** The draft do-not-merge pull request that holds the preview open, or null. */
  pr: number | null;
  /** Its branch, e.g. release/ariadne-pin-20261203. */
  branch: string;
  /** The commit the deployment was built from (40 hex). */
  commit: string;
  /** The deployment's id at the code host (GitHub deployments API). */
  deploymentId: string;
  /** The deployment's environment: a Preview one (PREVIEW_ENV_RE), never Production (review finding 9). */
  environment: string;
  /** The immutable deployment URL: what a pinned crawl loads. An origin, https. */
  url: string;
  /** The branch's moving URL, kept for reference only (it follows new pushes; never crawled). */
  branchUrl: string | null;
  /** When the record was written (ISO). */
  recordedAt: string;
}

/** The `pin` section of a crawl config file. */
export interface PinConfigInput {
  /** Pin record name; ARIADNE_PIN overrides it. */
  name: string;
  /** The start page's path on the pinned deployment (default "/"). */
  path?: string;
  /**
   * The pinned URL's host must match this (regex source, anchored by the author). A wrong record or
   * ARIADNE_PIN_URL can then never point the config (and its sign-in) at another deployment.
   */
  hostPattern: string;
}

/** The pin a loaded config resolved to: cited in every snapshot it crawls (SnapshotMeta.pin). */
export interface ResolvedPin {
  name: string;
  path: string;
  hostPattern: string;
  /** The deployment origin the config crawls. */
  url: string;
  /** Where `url` came from: the record, or the ARIADNE_PIN_URL override. */
  source: 'record' | 'env';
  /** The record (null when ARIADNE_PIN_URL names a URL no record holds). */
  record: PinRecord | null;
}

/** What a snapshot cites of its pin (declared with the snapshot, src/model.ts). */
export type { PinCitation } from './model.ts';

export class PinError extends Error {}

/**
 * A pin is a Preview deployment (review finding 9): Vercel production deployments have immutable
 * `<project>-<id>-<team>.vercel.app` URLs too, which pin.hostPattern cannot tell apart. Vercel names the
 * GitHub deployment environment "Preview" (or "Preview – <project>" with several projects).
 */
export const PREVIEW_ENV_RE = /^Preview( [–-] [A-Za-z0-9._-]+)?$/;

const PIN_KEYS = ['pinVersion', 'name', 'repo', 'pr', 'branch', 'commit', 'deploymentId', 'environment', 'url', 'branchUrl', 'recordedAt'];

/** ARIADNE_HOME/pins/<name>.json (never creates anything). */
export function pinPath(name: string): string {
  if (!isSlug(name)) throw new PinError(`pin name must be a slug (got ${JSON.stringify(name)})`);
  return homePath('pins', `${name}.json`);
}

/** An https origin, nothing else (no path, query, credentials). */
function httpsOrigin(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  try {
    const u = new URL(v);
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    return u.origin === v.replace(/\/$/, '') ? u.origin : null;
  } catch {
    return null;
  }
}

/** Checks a parsed pin record (exact keys and types) and returns it; throws PinError. */
export function validatePinRecord(v: unknown, where = 'pin record'): PinRecord {
  const fail = (why: string): never => {
    throw new PinError(`${where} is not a pin record: ${why}`);
  };
  if (typeof v !== 'object' || v === null || Array.isArray(v)) fail('not an object');
  const r = v as Record<string, unknown>;
  for (const k of Object.keys(r)) if (!PIN_KEYS.includes(k)) fail(`unknown key ${k}`);
  if (r.pinVersion !== 1) fail('pinVersion must be 1');
  if (!isSlug(r.name)) fail('name must be a slug');
  if (typeof r.repo !== 'string' || !/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(r.repo)) fail('repo must be owner/name');
  if (r.pr !== null && !(Number.isSafeInteger(r.pr) && (r.pr as number) > 0)) fail('pr must be a positive integer or null');
  if (typeof r.branch !== 'string' || !r.branch) fail('branch is required');
  if (typeof r.commit !== 'string' || !/^[0-9a-f]{40}$/.test(r.commit)) fail('commit must be 40 lower-case hex digits');
  if (typeof r.deploymentId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(r.deploymentId)) fail('deploymentId must be a short id string');
  if (typeof r.environment !== 'string' || !PREVIEW_ENV_RE.test(r.environment)) fail(`environment must be a Preview deployment's (got ${JSON.stringify(r.environment ?? null)}): a pin never names a production deployment`);
  if (httpsOrigin(r.url) === null) fail('url must be an https origin');
  if (r.branchUrl !== null && httpsOrigin(r.branchUrl) === null) fail('branchUrl must be an https origin or null');
  if (typeof r.recordedAt !== 'string' || Number.isNaN(Date.parse(r.recordedAt))) fail('recordedAt must be an ISO time');
  return { ...(r as unknown as PinRecord), url: httpsOrigin(r.url)!, branchUrl: r.branchUrl === null ? null : httpsOrigin(r.branchUrl) };
}

/** Reads ARIADNE_HOME/pins/<name>.json, or null when there is none. */
export function readPinRecord(name: string): PinRecord | null {
  const p = pinPath(name);
  if (!existsSync(/*turbopackIgnore: true*/ p)) return null;
  return validatePinRecord(JSON.parse(readFileSync(/*turbopackIgnore: true*/ p, 'utf8')), p);
}

/** Writes the record (0600, atomically) under ARIADNE_HOME/pins/ (0700). Returns its path. */
export function writePinRecord(r: PinRecord): string {
  const rec = validatePinRecord(r);
  ensurePrivateDir(homePath());
  ensurePrivateDir(homePath('pins'));
  const p = pinPath(rec.name);
  writePrivateAtomic(p, `${JSON.stringify(rec, null, 2)}\n`);
  return p;
}

/** Errors in a config's `pin` section (before it is resolved). */
export function pinInputErrors(v: unknown): string[] {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return ['pin must be { name, hostPattern, path? }'];
  const p = v as Record<string, unknown>;
  const errs: string[] = [];
  for (const k of Object.keys(p)) if (!['name', 'path', 'hostPattern'].includes(k)) errs.push(`pin.${k} is not a setting (known: name, path, hostPattern)`);
  if (!isSlug(p.name)) errs.push('pin.name must be a slug');
  if (p.path !== undefined && (typeof p.path !== 'string' || !p.path.startsWith('/'))) errs.push('pin.path must start with /');
  if (typeof p.hostPattern !== 'string' || !p.hostPattern) errs.push('pin.hostPattern is required (a regex the pinned host must match)');
  else {
    try {
      new RegExp(p.hostPattern);
    } catch {
      errs.push('pin.hostPattern is not a valid regex');
    }
  }
  return errs;
}

/**
 * Resolves a config's `pin` section: the record named by ARIADNE_PIN (else `pin.name`), and the URL
 * from ARIADNE_PIN_URL (else the record). The URL must be an https origin whose host matches
 * `hostPattern`. Throws PinError when nothing names a URL.
 */
export function resolvePin(input: PinConfigInput, env: NodeJS.ProcessEnv = process.env): ResolvedPin {
  const errs = pinInputErrors(input);
  if (errs.length) throw new PinError(errs.join('; '));
  const name = env.ARIADNE_PIN || input.name;
  if (!isSlug(name)) throw new PinError(`ARIADNE_PIN must be a slug (got ${JSON.stringify(name)})`);
  const record = readPinRecord(name);
  let url: string;
  let source: 'record' | 'env';
  if (env.ARIADNE_PIN_URL) {
    const o = httpsOrigin(env.ARIADNE_PIN_URL.replace(/\/$/, ''));
    if (o === null) throw new PinError(`ARIADNE_PIN_URL must be an https origin (got ${JSON.stringify(env.ARIADNE_PIN_URL)})`);
    // Review finding 9: only a URL a Preview record holds. An unrecorded URL could be a production
    // deployment (hostPattern cannot tell), so it is recorded first (`ariadne pin record --deployment`).
    if (!record || record.url !== o) throw new PinError(`ARIADNE_PIN_URL ${o} is not the URL of pin record ${pinPath(name)}: record that deployment first (\`ariadne pin record --name ${name} --deployment <id> ...\`), so that it is checked to be a Preview deployment`);
    url = o;
    source = 'env';
  } else if (record) {
    url = record.url;
    source = 'record';
  } else {
    throw new PinError(`no pin record ${pinPath(name)} and no ARIADNE_PIN_URL: record the pin first (\`ariadne pin record --name ${name} ...\`, docs/pinned-crawls.md)`);
  }
  const host = new URL(url).host;
  if (!new RegExp(input.hostPattern).test(host)) throw new PinError(`pinned host ${host} does not match pin.hostPattern /${input.hostPattern}/`);
  return { name, path: input.path ?? '/', hostPattern: input.hostPattern, url, source, record: record && record.url === url ? record : null };
}

/** What a snapshot cites of `p`. */
export function pinCitation(p: ResolvedPin): PinCitation {
  const r = p.record;
  return {
    name: p.name, url: p.url, source: p.source,
    repo: r?.repo ?? null, pr: r?.pr ?? null, branch: r?.branch ?? null, commit: r?.commit ?? null,
    deploymentId: r?.deploymentId ?? null, recordedAt: r?.recordedAt ?? null,
  };
}
