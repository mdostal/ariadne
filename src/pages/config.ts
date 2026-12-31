// The config of `ariadne pages`: a repo's sites and how to serve them. It lives in the repo it
// describes (docs/ariadne/pages.json by convention), so the next report covers the same pages.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { ConfigError } from '../config.ts';
import { checkProbeUrl } from '../crawl/breakpoints.ts';

export interface PageSpec {
  /** Path on the site, joined to its url. */
  path: string;
  /** Shown in the report. Default: the path. */
  name: string;
  /** Controls to click, in order, once the page has loaded: how a dialog, tab or later step is reached.
   * A step that starts with `?` is skipped where the control isn't shown, such as a phone's menu button. */
  click: string[];
  /** A selector that must be visible before anything is measured. */
  waitFor: string | null;
}

export interface SiteSpec {
  name: string;
  /** A folder to serve, or null when `url` names a running or started server. */
  static: string | null;
  mount: string;
  url: string | null;
  servers: { command: string[]; cwd: string; env: Record<string, string>; readyUrl: string }[];
  storage: Record<string, string>;
  pages: PageSpec[];
}

export interface PagesConfig {
  repo: string;
  root: string;
  sites: SiteSpec[];
  leftOut: { page: string; why: string }[];
  /** Findings a person looked at and accepted. A measured contrast failure can't be accepted here. */
  reviewed: { page: string; kind: string; on: string; why: string }[];
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

function str(v: unknown, label: string): string {
  if (typeof v !== 'string' || !v.trim()) throw new ConfigError(`${label} must be a non-empty string`);
  return v;
}

function strMap(v: unknown, label: string): Record<string, string> {
  if (v === undefined) return {};
  if (!isObj(v)) throw new ConfigError(`${label} must be an object of strings`);
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, str(x, `${label}.${k}`)]));
}

function list(v: unknown, label: string): unknown[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new ConfigError(`${label} must be a list`);
  return v;
}

function under(root: string, rel: string, label: string): string {
  const abs = resolve(root, rel);
  if (isAbsolute(rel) || (abs !== root && !abs.startsWith(root + sep))) throw new ConfigError(`${label} must be a path inside the repo`);
  return abs;
}

/** Every .html file under a folder, as site paths; index.html is its folder. */
export function htmlPages(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.html?$/i.test(e.name)) out.push(relative(dir, p).split(sep).join('/').replace(/(^|\/)index\.html$/i, '$1'));
    }
  };
  walk(dir);
  return out.sort();
}

function page(v: unknown, label: string): PageSpec {
  if (typeof v === 'string') return { path: v, name: v || '/', click: [], waitFor: null };
  if (!isObj(v)) throw new ConfigError(`${label} must be a path or an object`);
  const path = typeof v.path === 'string' ? v.path : str(v.path, `${label}.path`);
  return {
    path,
    name: v.name === undefined ? path || '/' : str(v.name, `${label}.name`),
    click: list(v.click, `${label}.click`).map((c, i) => str(c, `${label}.click[${i}]`)),
    waitFor: v.waitFor === undefined ? null : str(v.waitFor, `${label}.waitFor`),
  };
}

/** `root` is the repo folder every relative path starts from. */
export function parsePagesConfig(text: string, root: string): PagesConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new ConfigError(`not valid JSON: ${(e as Error).message}`);
  }
  if (!isObj(raw)) throw new ConfigError('the config must be an object');
  const leftOut = list(raw.leftOut, 'leftOut').map((v, i) => {
    if (!isObj(v)) throw new ConfigError(`leftOut[${i}] must be an object with page and why`);
    return { page: str(v.page, `leftOut[${i}].page`), why: str(v.why, `leftOut[${i}].why`) };
  });
  const reviewed = list(raw.reviewed, 'reviewed').map((v, i) => {
    if (!isObj(v)) throw new ConfigError(`reviewed[${i}] must be an object`);
    const kind = str(v.kind, `reviewed[${i}].kind`);
    if (kind === 'contrast') throw new ConfigError(`reviewed[${i}]: a measured contrast failure is fixed, not accepted`);
    return { page: str(v.page ?? '*', `reviewed[${i}].page`), kind, on: str(v.on ?? '*', `reviewed[${i}].on`), why: str(v.why, `reviewed[${i}].why`) };
  });
  const sites = list(raw.sites, 'sites').map((v, i): SiteSpec => {
    const at = `sites[${i}]`;
    if (!isObj(v)) throw new ConfigError(`${at} must be an object`);
    const name = str(v.name, `${at}.name`);
    const folder = v.static === undefined ? null : under(root, str(v.static, `${at}.static`), `${at}.static`);
    if (folder && !statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new ConfigError(`${at}.static is not a folder: ${String(v.static)}`);
    const url = v.url === undefined ? null : str(v.url, `${at}.url`);
    if ((folder === null) === (url === null)) throw new ConfigError(`${at} needs either static or url`);
    if (url) checkProbeUrl(url);
    let pages = list(v.pages, `${at}.pages`).map((p, j) => page(p, `${at}.pages[${j}]`));
    // A served folder is measured whole; `pages` only adds states to it (a dialog, a tab).
    if (folder) {
      const out = new Set(leftOut.map((l) => l.page));
      pages = [...htmlPages(folder).filter((p) => !out.has(`${name}/${p}`)).map((p) => page(p, at)), ...pages];
    }
    if (pages.length === 0) throw new ConfigError(`${at} has no pages`);
    const themeKey = v.themeKey === undefined ? {} : { [str(v.themeKey, `${at}.themeKey`)]: '{scheme}' };
    const mount = v.mount === undefined ? '/' : str(v.mount, `${at}.mount`);
    return {
      name,
      static: folder,
      mount: `/${mount.replace(/^\/|\/$/g, '')}/`.replace('//', '/'),
      url,
      servers: list(v.servers, `${at}.servers`).map((s, j) => {
        if (!isObj(s)) throw new ConfigError(`${at}.servers[${j}] must be an object`);
        const command = list(s.command, `${at}.servers[${j}].command`).map((c, k) => str(c, `${at}.servers[${j}].command[${k}]`));
        if (command.length === 0) throw new ConfigError(`${at}.servers[${j}].command must not be empty`);
        return { command, cwd: under(root, typeof s.cwd === 'string' ? s.cwd : '.', `${at}.servers[${j}].cwd`), env: strMap(s.env, `${at}.servers[${j}].env`), readyUrl: s.readyUrl === undefined ? url ?? '' : str(s.readyUrl, `${at}.servers[${j}].readyUrl`) };
      }),
      storage: { ...themeKey, ...strMap(v.storage, `${at}.storage`) },
      pages,
    };
  });
  if (sites.length === 0) throw new ConfigError('sites must list at least one site');
  return { repo: str(raw.repo, 'repo'), root, sites, leftOut, reviewed };
}

export function loadPagesConfig(file: string, root?: string): PagesConfig {
  try {
    return parsePagesConfig(readFileSync(file, 'utf8'), resolve(root ?? dirname(file)));
  } catch (e) {
    throw new ConfigError(`${file}: ${(e as Error).message}`);
  }
}
