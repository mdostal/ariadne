// Crawl sets on disk: <runs root>/sets/<setId>/set.json (C10, D9). The set runner
// (src/crawl/crawl-set.ts) and the read library share this reader. Pure: paths, the descriptor-checked
// reader in ./validate.ts and node builtins only, never Playwright or node:sqlite.
import { ConfigError, MAX_VIEWPORT_PX } from '../config.ts';
import {
  CRAWL_SET_MEMBER_STATUSES, CRAWL_SET_STATUSES, isSetId, type CrawlSetManifest,
} from '../crawl/crawl-set-types.ts';
import { isSlug } from '../paths.ts';
import { isSnapshotId, readTextIn, resolveIn } from './validate.ts';

/** <runs root>/sets/<setId>, confined to the runs root. Throws ConfigError for anything that is not a set id. */
export function setDirFor(root: string, setId: string): string {
  if (!isSetId(setId)) throw new ConfigError(`Invalid crawl set id ${JSON.stringify(String(setId).slice(0, 80))}`);
  return resolveIn(root, 'sets', setId);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isSize = (v: unknown): boolean => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_VIEWPORT_PX;

/** Why `m` is not a CrawlSetManifest for `setId`, or null when it is one. */
export function crawlSetManifestError(m: unknown, setId: string): string | null {
  if (!isObj(m)) return 'not an object';
  if (m.setVersion !== 1) return `setVersion ${JSON.stringify(m.setVersion)}`;
  if (m.id !== setId) return `its id is ${JSON.stringify(m.id)}`;
  if (!isSlug(m.target) || !isSlug(m.role)) return 'target and role must be slugs';
  if (!['bounded', 'full', 'flows'].includes(m.mode as string)) return `mode ${JSON.stringify(m.mode)}`;
  if (typeof m.configPath !== 'string' || typeof m.configHash !== 'string' || typeof m.createdAt !== 'string') return 'configPath, configHash and createdAt must be strings';
  if (!CRAWL_SET_STATUSES.includes(m.status as CrawlSetManifest['status'])) return `status ${JSON.stringify(m.status)}`;
  if (m.breakpoints !== null && !isObj(m.breakpoints)) return 'breakpoints must be null or an object';
  if (!Array.isArray(m.viewports) || !Array.isArray(m.members) || m.viewports.length === 0 || m.members.length !== m.viewports.length) {
    return 'viewports and members do not match';
  }
  const names = new Set<string>();
  for (const [i, v] of (m.viewports as unknown[]).entries()) {
    if (!isObj(v) || !isSlug(v.name)) return `viewport ${i} has no slug name`;
    if (names.has(v.name)) return `viewport ${JSON.stringify(v.name)} is listed twice`;
    names.add(v.name);
    if (!isSize(v.width) || !isSize(v.height)) return `viewport ${JSON.stringify(v.name)} must be 1-${MAX_VIEWPORT_PX} px wide and high`;
    for (const k of ['isMobile', 'hasTouch'] as const) if (v[k] !== undefined && typeof v[k] !== 'boolean') return `viewport ${JSON.stringify(v.name)}: ${k} must be true or false`;
    if (!['desktop', 'tablet', 'mobile', 'custom'].includes(v.class as string)) return `viewport ${JSON.stringify(v.name)} has class ${JSON.stringify(v.class)}`;
    if (!['preset', 'custom', 'auto'].includes(v.source as string)) return `viewport ${JSON.stringify(v.name)} has source ${JSON.stringify(v.source)}`;
  }
  for (const [i, mem] of (m.members as unknown[]).entries()) {
    const vp = (m.viewports as { name: string }[])[i];
    if (!isObj(mem) || mem.viewportName !== vp.name) return `member ${i} is not viewport ${JSON.stringify(vp.name)}`;
    if (mem.snapshotId !== null && !isSnapshotId(mem.snapshotId)) return `member ${i} has snapshot id ${JSON.stringify(mem.snapshotId)}`;
    if (mem.runDir !== null && typeof mem.runDir !== 'string') return `member ${i} has runDir ${JSON.stringify(mem.runDir)}`;
    if (!CRAWL_SET_MEMBER_STATUSES.includes(mem.status as CrawlSetManifest['members'][number]['status'])) return `member ${i} has status ${JSON.stringify(mem.status)}`;
    if (mem.note !== undefined && typeof mem.note !== 'string') return `member ${i} has a note that is not a string`;
  }
  return null;
}

/**
 * Reads and checks set.json for `setId` under the runs root `root`, through the descriptor-checked
 * reader (no symlink below the root). A missing, unreadable or malformed file is a ConfigError that
 * names the path.
 */
export function readCrawlSetManifest(root: string, setId: string): CrawlSetManifest {
  setDirFor(root, setId); // refuses anything that is not a set id
  const file = resolveIn(root, 'sets', setId, 'set.json');
  const text = readTextIn(root, 'sets', setId, 'set.json');
  if (text === null) throw new ConfigError(`No crawl set ${setId} (no ${file})`);
  let m: unknown;
  try {
    m = JSON.parse(text);
  } catch (e) {
    throw new ConfigError(`${file} is not a crawl set manifest: ${(e as Error).message}`);
  }
  const why = crawlSetManifestError(m, setId);
  if (why !== null) throw new ConfigError(`${file} is not a crawl set manifest: ${why}`);
  return m as CrawlSetManifest;
}
