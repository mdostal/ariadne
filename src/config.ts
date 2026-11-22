import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Viewport } from './model.ts';
// Keep this module free of browser and node:sqlite imports: src/read (bundled by the UI server) depends on it.
import { notPlainCss } from './css-selector.ts';
import { isSlug, SLUG_RE } from './paths.ts';

export interface RoleConfig {
  /** Label stored on the snapshot, e.g. "signed-out" or "trial-user". */
  name: string;
  /** Optional Playwright storageState file produced by a sign-in script for a TEST account. */
  storageState?: string | null;
}

export interface BudgetConfig {
  maxStates: number;
  maxDepth: number;
  /** Wall-clock limit for one crawl, in seconds. */
  timeLimitSec: number;
  /** Max distinct states that share one normalized route. */
  perRouteCap: number;
  /** Max actions tried from a single state. */
  maxActionsPerState: number;
  /** Max option values tried per <select>. */
  maxSelectOptions: number;
}

export interface PolitenessConfig {
  /** Pause before every action and navigation, in ms. */
  actionDelayMs: number;
  /** Max time to wait for the page to settle after an action, in ms. */
  settleTimeoutMs: number;
  navigationTimeoutMs: number;
  /** Do not start (or pause) while the 1-minute load average is above this. 0 disables. */
  maxLoadAvg: number;
  /** How long to wait between load checks, in seconds. */
  loadWaitSec: number;
}

export interface SafetyConfig {
  /** Origins that count as "inside the app". The start URL's origin is always included. */
  allowedOrigins: string[];
  /** Accessible-name patterns (case-insensitive regex source): destructive on ANY control, links included. */
  destructivePatterns: string[];
  /** Name patterns that are destructive on non-link controls (buttons, menu items). A same-origin
   * link with this name only navigates (GET), so it is followed. */
  actionPatterns: string[];
  /** Name patterns for actions that leave the app or start third-party auth. */
  outboundPatterns: string[];
  /** Name patterns for actions that end the session (sign out). */
  sessionPatterns: string[];
  /** Never press a submit control inside a <form>. */
  blockFormSubmit: boolean;
  /** Requests whose URL matches any of these (regex source) are aborted: third-party analytics and
   * ad pixels, so the crawler never pollutes the target's analytics. */
  blockRequestPatterns: string[];
  /** Abort every non-GET/HEAD/OPTIONS HTTP request unless its URL matches mutatingAllowPatterns. */
  blockMutatingRequests: boolean;
  mutatingAllowPatterns: string[];
  /** Extra name patterns that are always allowed even if another rule matches (use sparingly). */
  allowPatterns: string[];
  /** Honour robots.txt on every allowed origin (D11). Turning it off needs robotsOptOutReason. */
  respectRobots: boolean;
  /** Why this target is crawled without robots.txt (our own targets only). Required when respectRobots is false. */
  robotsOptOutReason: string | null;
}

export interface TypingRule {
  /** Regex source matched against the control's accessible name or input type. */
  match: string;
  value: string;
}

export interface SignatureConfig {
  /** Query parameters dropped from routes (regex source, matched against the key). */
  ignoreQueryParams: string[];
  /** CSS selectors whose contents never affect the signature (feeds, tickers, ads). Plain CSS only, like `screenshots.maskSelectors`. */
  ignoreSelectors: string[];
  /** Jaccard overlap above which two same-route states with churned controls merge. 1 disables. */
  similarityThreshold: number;
}

export interface ScreenshotsConfig {
  /** Record one full-page screenshot per new state, in `<runDir>/screens/`. */
  enabled: boolean;
  /**
   * Extra CSS selectors painted over in every screenshot, in every frame. They add to the always-on
   * mask set (password, one-time-code and card fields, and every field the crawler typed into) and
   * to `signature.ignoreSelectors`; they can never take a mask away. Plain CSS only: Playwright
   * syntax (`>>`, `text=`, `xpath=`, `//…`) is a config error, and a selector the browser does not
   * parse leaves every state without a screenshot. Masking fails closed.
   */
  maskSelectors: string[];
  /** Capture height cap in CSS px: a taller page is clipped from the top. A positive integer; it cannot be switched off. */
  maxHeightPx: number;
}

export interface CrawlConfig {
  target: string;
  startUrl: string;
  role: RoleConfig;
  viewports: Record<string, Viewport>;
  budget: BudgetConfig;
  politeness: PolitenessConfig;
  safety: SafetyConfig;
  signature: SignatureConfig;
  /** Typing actions to try. Empty means the crawler never types. */
  typing: TypingRule[];
  /** Route patterns (regex source against pathname) never visited. A state on one, or with a frame on one, gets no screenshot. */
  excludeRoutes: string[];
  /** Directory for run outputs (graph.json, graph.sqlite, checkpoint). */
  outDir: string;
  /** Full-page screenshot per state. In a config file, a bare `true` or `false` sets only `enabled`. */
  screenshots: ScreenshotsConfig;
  headless: boolean;
  userAgentSuffix: string;
}

export const DEFAULT_VIEWPORTS: Record<string, Viewport> = {
  desktop: { name: 'desktop', width: 1280, height: 800 },
  phone: { name: 'phone', width: 390, height: 844, isMobile: true, hasTouch: true },
};

export const DEFAULTS: Omit<CrawlConfig, 'target' | 'startUrl'> = {
  role: { name: 'signed-out', storageState: null },
  viewports: DEFAULT_VIEWPORTS,
  budget: {
    maxStates: 200,
    maxDepth: 6,
    timeLimitSec: 1800,
    perRouteCap: 8,
    maxActionsPerState: 60,
    maxSelectOptions: 3,
  },
  politeness: {
    actionDelayMs: 750,
    settleTimeoutMs: 4000,
    navigationTimeoutMs: 30000,
    maxLoadAvg: 30,
    loadWaitSec: 60,
  },
  safety: {
    allowedOrigins: [],
    destructivePatterns: [
      'publish', '\\bpay\\b', 'payment', 'checkout', 'purchase', '\\bbuy\\b', 'place order', 'donate',
      'delete', 'remove', 'destroy', 'deactivate', 'cancel (subscription|plan|account)', 'unsubscribe',
      'refund', 'transfer', 'approve', 'reject',
    ],
    actionPatterns: [
      '\\bpost\\b', 'subscribe', 'upgrade', 'start (free )?trial', 'discard', 'archive', 'invite',
      '\\bsend\\b', 'submit', 'confirm', 'schedule', 'share', 'boost', 'report', 'save', 'create',
      'add to cart', '\\bbook\\b', 'reserve', 'apply', '\\bjoin\\b', '\\bfollow\\b', '\\blike\\b', '\\bvote\\b', 'claim', 'redeem',
    ],
    outboundPatterns: [
      'continue with', 'sign (in|up) with', 'log ?in with', 'connect (to|with)?\\s*(google|facebook|meta|instagram|tiktok|x|twitter|linkedin|apple|github|microsoft|stripe|shopify)',
    ],
    sessionPatterns: ['sign ?out', 'log ?out'],
    blockFormSubmit: true,
    blockRequestPatterns: [
      'posthog\\.com', 'google-analytics\\.com', 'analytics\\.google\\.com', 'googletagmanager\\.com',
      'doubleclick\\.net', 'googleadservices\\.com', 'facebook\\.(com|net)/(tr|signals)', 'connect\\.facebook\\.net',
      'analytics\\.tiktok\\.com', 'redditstatic\\.com', 'alb\\.reddit\\.com', 'pixel-config\\.reddit\\.com',
      'snap\\.licdn\\.com', 'px\\.ads\\.linkedin\\.com', 'ads-twitter\\.com', 'analytics\\.twitter\\.com',
      'ct\\.pinterest\\.com', 's\\.pinimg\\.com', 'sc-static\\.net', 'tr\\.snapchat\\.com', 'r\\.wdfl\\.co',
      'partnerstack\\.com', 'getrewardful\\.com', 'sentry\\.io', '/api/csp-report', 'vercel-insights', '/_vercel/insights',
      '/_vercel/speed-insights',
    ],
    blockMutatingRequests: true,
    mutatingAllowPatterns: [],
    allowPatterns: [],
    respectRobots: true,
    robotsOptOutReason: null,
  },
  signature: {
    ignoreQueryParams: ['^utm_', '^ref$', '^fbclid$', '^gclid$', '^_rsc$', '^redirect_url$', '^__clerk'],
    ignoreSelectors: [],
    similarityThreshold: 0.85,
  },
  typing: [],
  excludeRoutes: [],
  outDir: 'runs',
  screenshots: { enabled: true, maskSelectors: [], maxHeightPx: 32000 },
  headless: true,
  userAgentSuffix: 'Ariadne-crawler (+https://github.com/mdostal/ariadne)',
};

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Deep merge where arrays and scalars from `over` replace those in `base`. */
export function merge<T>(base: T, over: unknown): T {
  if (!isPlainObject(over)) return (over === undefined ? base : over) as T;
  if (!isPlainObject(base)) return over as T;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(over)) {
    out[k] = merge((base as Record<string, unknown>)[k], v);
  }
  return out as T;
}

export class ConfigError extends Error {}

const SCREENSHOT_KEYS = ['enabled', 'maskSelectors', 'maxHeightPx'];

/**
 * Errors for a list of CSS selectors that the collector or the screenshot masks will run in the
 * page. Each entry must be plain CSS: Playwright selector syntax is refused (see notPlainCss).
 * Whether the browser parses an entry is only known once a browser runs; the crawler checks that
 * at its start for `signature.ignoreSelectors`, and at each capture for the mask selectors.
 */
function selectorErrors(field: string, list: unknown): string[] {
  const rule = `${field} must be an array of plain CSS selectors`;
  if (!Array.isArray(list)) return [rule];
  return list.flatMap((v) => {
    const why = typeof v === 'string' ? notPlainCss(v) : 'it is not a string';
    return why ? [`${rule}: ${JSON.stringify(v)} is not one (${why})`] : [];
  });
}

export function validate(cfg: CrawlConfig): CrawlConfig {
  const errs: string[] = [];
  if (!cfg.target) errs.push('target is required');
  // These three names are joined into the run directory, the set id and ARIADNE_HOME/targets/<target>/,
  // so each must be a slug (SEC MOD-4). A viewport without a name takes its key (see Crawler).
  const slugs: [string, unknown][] = [
    ['target', cfg.target],
    ['role.name', cfg.role?.name],
    ...Object.entries(cfg.viewports).map(([k, vp]): [string, unknown] => (vp?.name === undefined ? [`viewports.${k}`, k] : [`viewports.${k}.name`, vp.name])),
  ];
  for (const [field, v] of slugs) {
    if (!isSlug(v)) errs.push(`${field} must match ${SLUG_RE.source} (got ${JSON.stringify(v)})`);
  }
  try {
    const u = new URL(cfg.startUrl);
    if (!/^https?:$/.test(u.protocol)) errs.push('startUrl must be http(s)');
  } catch {
    errs.push(`startUrl is not a valid URL: ${cfg.startUrl}`);
  }
  for (const [k, v] of Object.entries(cfg.budget)) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) errs.push(`budget.${k} must be a non-negative number`);
  }
  if (cfg.budget.maxStates < 1) errs.push('budget.maxStates must be >= 1');
  if (cfg.politeness.actionDelayMs < 250) errs.push('politeness.actionDelayMs must be >= 250 (crawls are polite)');
  for (const [name, vp] of Object.entries(cfg.viewports)) {
    if (!(vp.width > 0 && vp.height > 0)) errs.push(`viewports.${name} needs positive width/height`);
  }
  const patterns = [
    ...cfg.safety.destructivePatterns, ...cfg.safety.actionPatterns, ...cfg.safety.outboundPatterns, ...cfg.safety.sessionPatterns,
    ...cfg.safety.allowPatterns, ...cfg.safety.blockRequestPatterns, ...cfg.safety.mutatingAllowPatterns, ...cfg.signature.ignoreQueryParams, ...cfg.excludeRoutes,
    ...cfg.typing.map((t) => t.match),
  ];
  for (const p of patterns) {
    try {
      new RegExp(p, 'i');
    } catch {
      errs.push(`invalid regex: ${p}`);
    }
  }
  if (typeof cfg.safety.respectRobots !== 'boolean') errs.push('safety.respectRobots must be true or false');
  const reason = cfg.safety.robotsOptOutReason;
  if (reason !== null && typeof reason !== 'string') errs.push('safety.robotsOptOutReason must be a string or null');
  if (cfg.safety.respectRobots === false && !(typeof reason === 'string' && reason.trim() !== '')) {
    errs.push('safety.robotsOptOutReason is required when safety.respectRobots is false (say why this target may ignore robots.txt)');
  }
  errs.push(...selectorErrors('signature.ignoreSelectors', cfg.signature.ignoreSelectors));
  const sc: unknown = cfg.screenshots;
  if (!isPlainObject(sc)) {
    errs.push('screenshots must be true, false or { enabled, maskSelectors, maxHeightPx }');
  } else {
    for (const k of Object.keys(sc)) {
      if (!SCREENSHOT_KEYS.includes(k)) errs.push(`screenshots.${k} is not a setting (known: ${SCREENSHOT_KEYS.join(', ')})`);
    }
    if (typeof sc.enabled !== 'boolean') errs.push('screenshots.enabled must be true or false');
    errs.push(...selectorErrors('screenshots.maskSelectors', sc.maskSelectors));
    if (!Number.isInteger(sc.maxHeightPx) || (sc.maxHeightPx as number) < 1) {
      errs.push('screenshots.maxHeightPx must be a positive integer (the height cap cannot be switched off)');
    }
  }
  if (errs.length) throw new ConfigError(`Invalid config:\n  - ${errs.join('\n  - ')}`);
  return cfg;
}

/** What buildConfig accepts: any part of a CrawlConfig, where `screenshots` may also be a bare boolean. */
export type CrawlConfigInput = Omit<DeepPartial<CrawlConfig>, 'screenshots'> & {
  target: string;
  startUrl: string;
  screenshots?: boolean | DeepPartial<ScreenshotsConfig>;
};

export function buildConfig(partial: CrawlConfigInput): CrawlConfig {
  // `screenshots: true | false` is shorthand for `{ enabled }`. Normalised before the merge, so the
  // other screenshot defaults survive.
  const input = typeof partial.screenshots === 'boolean' ? { ...partial, screenshots: { enabled: partial.screenshots } } : partial;
  // A fresh copy of the defaults: merge() keeps every nested object `input` does not override, and a
  // caller that edits its config (`cfg.screenshots.maskSelectors = …`) must not edit DEFAULTS.
  return validate(merge(structuredClone(DEFAULTS) as CrawlConfig, input));
}

export function loadConfig(path: string): CrawlConfig {
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  const cfg = buildConfig(raw);
  if (cfg.role.storageState) cfg.role.storageState = resolve(dirname(path), cfg.role.storageState);
  return cfg;
}

/**
 * JSON with object keys sorted recursively and arrays kept in order, so equal values always give
 * the same text. Undefined properties are dropped, as JSON.stringify drops them.
 */
export function canonicalJson(v: unknown): string {
  return JSON.stringify(v, (_key, val: unknown) => {
    if (!isPlainObject(val)) return val;
    const sorted: Record<string, unknown> = {};
    for (const k of Object.keys(val).sort()) sorted[k] = val[k];
    return sorted;
  });
}

/**
 * SnapshotMeta.configHash: sha256 (hex) of the canonical resolved crawl config, minus `outDir` and
 * `role.storageState`. Those two say where a run reads and writes on this machine, not what it crawls.
 */
export function configHash(cfg: CrawlConfig): string {
  const { outDir: _outDir, role: { storageState: _storageState, ...role }, ...rest } = cfg;
  return createHash('sha256').update(canonicalJson({ ...rest, role })).digest('hex');
}
