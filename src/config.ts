import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Viewport } from './model.ts';
import type { SignInConfig } from './auth.ts';

export interface RoleConfig {
  /** Label stored on the snapshot, e.g. "signed-out" or "trial-user". */
  name: string;
  /** Optional Playwright storageState file produced by a sign-in script for a TEST account. */
  storageState?: string | null;
  /** How `ariadne auth` signs this role's test user in and writes storageState (docs/auth.md).
   * Fields not given take SIGN_IN_DEFAULTS from src/auth.ts. */
  signIn?: Partial<SignInConfig> & { email: string };
  /** Checked after every page settles (PANT-1574). Reads the page's Clerk state; the crawl stops
   * at once (status interrupted) if the active organization is forbidden, differs from
   * `expectOrgId` (null = personal, no org), or the session is gone. Pages without Clerk pass. */
  orgGuard?: OrgGuardConfig | null;
}

export interface OrgGuardConfig {
  /** The organization the crawl must stay in. null = no active org. Omit to only check forbidden ones. */
  expectOrgId?: string | null;
  /** Organizations the crawl must never be in (a real customer the test user also belongs to). */
  forbiddenOrgIds: string[];
  /** Stop when Clerk is loaded but no user is signed in (session expired: the rest would be
   * signed-out pages). Default true. */
  requireSignedIn?: boolean;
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
  /** Pause after every action and navigation, in ms. */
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
  /** WebSocket messages dropped before they reach the server. Apps like Convex send mutations
   * over a WebSocket, which the HTTP guard above never sees. Each rule: `url` (regex source) picks
   * the sockets to guard, `message` (regex source) matches a client-to-server frame to drop. */
  webSocketBlock: { url: string; message: string }[];
  /** Extra name patterns that are always allowed even if another rule matches (use sparingly). */
  allowPatterns: string[];
}

export interface TypingRule {
  /** Regex source matched against the control's accessible name or input type. */
  match: string;
  value: string;
}

export interface SignatureConfig {
  /** Query parameters dropped from routes (regex source, matched against the key). */
  ignoreQueryParams: string[];
  /** CSS selectors whose contents never affect the signature (feeds, tickers, ads). */
  ignoreSelectors: string[];
  /** Jaccard overlap above which two same-route states with churned controls merge. 1 disables. */
  similarityThreshold: number;
}

/** The per-screen measures that feed the complexity score (see docs/measures.md). */
export const SCREEN_MEASURE_KEYS = [
  'controls', 'controlsAboveFold', 'words', 'sections', 'fields', 'requiredFields', 'depth', 'modals', 'linksOut',
  'contrastFailures',
] as const;
export type ScreenMeasureKey = (typeof SCREEN_MEASURE_KEYS)[number];

export const FLOW_MEASURE_KEYS = ['steps', 'clicks', 'typingFields', 'screens', 'branches', 'deadEnds'] as const;
export type FlowMeasureKey = (typeof FLOW_MEASURE_KEYS)[number];

/** Matches a state. Every given field must match (regex sources, case-insensitive; `id` is exact). */
export interface StateMatch {
  id?: string;
  route?: string;
  title?: string;
  heading?: string;
  dialog?: string;
}

/** A key flow. Either `goal` (shortest path from `start`, through each `via` in order) or `steps`
 * (edge-label regexes followed in order from `start`). `finalAction` is a mapped-but-never-pressed
 * edge on the last state that completes the flow (e.g. "Get started", "Publish"). */
export interface FlowSpec {
  name: string;
  description?: string;
  start?: StateMatch;
  via?: StateMatch[];
  goal?: StateMatch;
  steps?: string[];
  finalAction?: string;
  /** Waypoints a typical user passes through (the nav page they would open first). The typical
   * path goes start -> each typicalVia -> goal, cheapest by measure.typical costs. */
  typicalVia?: StateMatch[];
  /** Epic or area this flow belongs to (report grouping), e.g. "FFE-1631". */
  epic?: string;
  /** Observed median steps from real traffic, when known (PostHog, later). Shown next to the crawl minimum. */
  observedMedianSteps?: number | null;
}

/** Edge costs for the typical path: what a person who reads the page and uses what they see does. */
export interface TypicalConfig {
  /** Cost of every step. */
  stepCost: number;
  /** Extra cost by where the control sits: below the fold (folded) or inside a closed menu (hidden). */
  visibilityCost: { visible: number; folded: number; hidden: number };
  /** Extra cost (negative = cheaper) when the step's label matches (regex source), first match wins. */
  labelCosts: { match: string; cost: number }[];
}

export interface EpicConfig {
  id: string;
  name: string;
  routes: string[];
}

export interface MeasureConfig {
  /** Weight of each measure in the complexity score. 0 drops a measure. */
  weights: Record<ScreenMeasureKey, number>;
  /** Value at which a measure contributes half its weight: n = x / (x + scale). */
  scales: Record<ScreenMeasureKey, number>;
  thresholds: {
    /** A screen is "heavy" when its score, or any listed measure, reaches the threshold. */
    screen: { score: number } & Partial<Record<ScreenMeasureKey, number>>;
    /** A flow is "long" when any listed measure reaches the threshold. */
    flow: Partial<Record<FlowMeasureKey, number>>;
  };
  flows: FlowSpec[];
  typical: TypicalConfig;
  /** Clean-up epics for `ariadne report`: screens whose route matches any of `routes` (regex
   * source) are grouped under the epic; flows join through FlowSpec.epic. */
  epics: EpicConfig[];
}

export interface ThemeConfig {
  name: string;
  /** prefers-color-scheme emulation. */
  colorScheme?: 'light' | 'dark' | 'no-preference';
  /** localStorage entries set before any page script runs (next-themes reads `theme`). */
  localStorage?: Record<string, string>;
  /** Class expected on <html> once the theme applied; if missing the state is "theme-not-applied". */
  expectHtmlClass?: string;
}

export interface ContrastConfig {
  themes: ThemeConfig[];
  /** axe-core rule ids to run. */
  rules: string[];
  /** Max states audited per run (shallowest first). */
  maxStates: number;
  /** Max failing elements kept per state and theme (all are counted). */
  maxNodesPerState: number;
  /** prefers-reduced-motion for the audit. 'reduce' (default) stops CSS entrance animations that
   * honour it, so axe sees settled colours. Scroll-driven opacity (flayr's home card stack) is not
   * affected: axe measures what is on screen at the audit's scroll position. */
  reducedMotion: 'reduce' | 'no-preference';
}

/** A named thing a person may ask how to do ("connect an ad account"). Read by the guide (PANT-1391). */
export interface GuideGoal {
  name: string;
  description?: string;
  /** Other ways people phrase it ("sign up", "create an account"). Matched like the name. */
  aliases?: string[];
  /** The screen state that means "done". Give `goal`, `finalAction`, or both. */
  goal?: StateMatch;
  /** Regex over edge labels: the control that finishes the task (often mapped-but-never-pressed,
   * e.g. "Get started"). The guide highlights it as the last step; it never presses it. */
  finalAction?: string;
}

export interface GuideConfig {
  /** Named goals. measure.flows are goals too (with `useFlows`), so key flows need no repeat. */
  goals: GuideGoal[];
  useFlows: boolean;
  /** Free-text goals match screens and controls by words; below this score (0..1) there is no match. */
  minScore: number;
  /** Alternatives returned with each answer, so an agent can ask "did you mean…". */
  maxAlternatives: number;
  /** Words ignored when matching free text ("how do I …"). */
  stopWords: string[];
  server: {
    host: string;
    port: number;
    /** Origins allowed to call the API from a browser (CORS). Empty = same-origin only; "*" = any. */
    corsOrigins: string[];
    /** Drift reports are appended here as JSON lines (relative to the working directory). */
    driftLog: string;
    maxBodyBytes: number;
  };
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
  /** Route patterns (regex source against pathname) never visited. */
  excludeRoutes: string[];
  /** Directory for run outputs (graph.json, graph.sqlite, checkpoint). */
  outDir: string;
  /** Save a JPEG screenshot per state to <runDir>/screenshots/<stateId>.jpg (the chart viewer shows it). */
  screenshots: boolean;
  /** Screenshot options: viewport-only by default (what a user sees first); fullPage for the whole document. */
  screenshot: { fullPage: boolean; quality: number };
  headless: boolean;
  userAgentSuffix: string;
  measure: MeasureConfig;
  contrast: ContrastConfig;
  guide: GuideConfig;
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
    // Convex: queries keep flowing; mutations and actions never leave the browser.
    webSocketBlock: [{ url: '\\.convex\\.cloud', message: '"type"\\s*:\\s*"(Mutation|Action)"' }],
    allowPatterns: [],
  },
  signature: {
    ignoreQueryParams: ['^utm_', '^ref$', '^fbclid$', '^gclid$', '^_rsc$', '^redirect_url$', '^__clerk'],
    ignoreSelectors: [],
    similarityThreshold: 0.85,
  },
  typing: [],
  excludeRoutes: [],
  outDir: 'runs',
  screenshots: false,
  screenshot: { fullPage: false, quality: 70 },
  headless: true,
  userAgentSuffix: 'Ariadne-crawler (+https://github.com/mdostal/ariadne)',
  measure: {
    // Why these numbers: docs/measures.md. Controls and words dominate how heavy a screen feels;
    // contrast failures are weighted like fields because each one is a barrier for some readers.
    weights: {
      controls: 3, controlsAboveFold: 1, words: 2, sections: 1, fields: 2, requiredFields: 1, depth: 1, modals: 1,
      linksOut: 0.5, contrastFailures: 2,
    },
    scales: {
      controls: 60, controlsAboveFold: 25, words: 600, sections: 8, fields: 6, requiredFields: 4, depth: 3, modals: 2,
      linksOut: 10, contrastFailures: 5,
    },
    thresholds: {
      screen: { score: 55, controls: 100, controlsAboveFold: 40, words: 1500, fields: 12, contrastFailures: 10 },
      flow: { steps: 10, clicks: 10, typingFields: 8, screens: 6 },
    },
    flows: [],
    typical: {
      stepCost: 1,
      visibilityCost: { visible: 0, folded: 0.5, hidden: 1.5 },
      labelCosts: [],
    },
    epics: [],
  },
  contrast: {
    themes: [
      { name: 'light', colorScheme: 'light' },
      { name: 'dark', colorScheme: 'dark' },
    ],
    rules: ['color-contrast'],
    maxStates: 200,
    maxNodesPerState: 25,
    reducedMotion: 'reduce',
  },
  guide: {
    goals: [],
    useFlows: true,
    minScore: 0.5,
    maxAlternatives: 3,
    stopWords: [
      'how', 'do', 'does', 'i', 'can', 'to', 'the', 'a', 'an', 'my', 'me', 'where', 'is', 'are', 'what', 'find',
      'go', 'get', 'page', 'screen', 'please', 'want', 'show', 'see', 'view', 'look', 'visit', 'open', 'reach', 'of', 'in', 'on', 'for', 'and', 'with', 'it', 'you',
    ],
    server: { host: '127.0.0.1', port: 8790, corsOrigins: [], driftLog: 'runs/guide-drift.jsonl', maxBodyBytes: 16384 },
  },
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

export function validate(cfg: CrawlConfig): CrawlConfig {
  const errs: string[] = [];
  if (!cfg.target) errs.push('target is required');
  try {
    const u = new URL(cfg.startUrl);
    if (!/^https?:$/.test(u.protocol)) errs.push('startUrl must be http(s)');
  } catch {
    errs.push(`startUrl is not a valid URL: ${cfg.startUrl}`);
  }
  for (const [k, v] of Object.entries(cfg.budget)) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) errs.push(`budget.${k} must be a non-negative number`);
  }
  if (cfg.role.orgGuard) {
    const g = cfg.role.orgGuard;
    if (!Array.isArray(g.forbiddenOrgIds)) errs.push('role.orgGuard.forbiddenOrgIds must be an array');
    else if (g.expectOrgId && g.forbiddenOrgIds.includes(g.expectOrgId)) errs.push('role.orgGuard.expectOrgId is in forbiddenOrgIds');
  }
  if (!(cfg.screenshot.quality >= 1 && cfg.screenshot.quality <= 100)) errs.push('screenshot.quality must be 1..100');
  if (cfg.budget.maxStates < 1) errs.push('budget.maxStates must be >= 1');
  if (cfg.politeness.actionDelayMs < 250) errs.push('politeness.actionDelayMs must be >= 250 (crawls are polite)');
  for (const [name, vp] of Object.entries(cfg.viewports)) {
    if (!(vp.width > 0 && vp.height > 0)) errs.push(`viewports.${name} needs positive width/height`);
  }
  for (const k of SCREEN_MEASURE_KEYS) {
    const w = cfg.measure.weights[k], sc = cfg.measure.scales[k];
    if (typeof w !== 'number' || !(w >= 0)) errs.push(`measure.weights.${k} must be a non-negative number`);
    if (typeof sc !== 'number' || !(sc > 0)) errs.push(`measure.scales.${k} must be a positive number`);
  }
  if (!SCREEN_MEASURE_KEYS.some((k) => cfg.measure.weights[k] > 0)) errs.push('measure.weights: at least one weight must be > 0');
  for (const k of Object.keys(cfg.measure.weights)) if (!(SCREEN_MEASURE_KEYS as readonly string[]).includes(k)) errs.push(`measure.weights.${k}: unknown measure`);
  for (const k of Object.keys(cfg.measure.thresholds.screen)) if (k !== 'score' && !(SCREEN_MEASURE_KEYS as readonly string[]).includes(k)) errs.push(`measure.thresholds.screen.${k}: unknown measure`);
  for (const k of Object.keys(cfg.measure.thresholds.flow)) if (!(FLOW_MEASURE_KEYS as readonly string[]).includes(k)) errs.push(`measure.thresholds.flow.${k}: unknown measure`);
  const flowNames = new Set<string>();
  for (const f of cfg.measure.flows) {
    if (!f.name) errs.push('measure.flows: every flow needs a name');
    else if (flowNames.has(f.name)) errs.push(`measure.flows: duplicate name "${f.name}"`);
    flowNames.add(f.name);
    if (!f.goal === !f.steps) errs.push(`measure.flows "${f.name}": give exactly one of goal or steps`);
  }
  const t = cfg.measure.typical;
  if (!(t.stepCost > 0)) errs.push('measure.typical.stepCost must be > 0');
  for (const [k, v] of Object.entries(t.visibilityCost)) if (!(v >= 0)) errs.push(`measure.typical.visibilityCost.${k} must be >= 0`);
  for (const l of t.labelCosts) if (t.stepCost + l.cost <= 0) errs.push(`measure.typical.labelCosts /${l.match}/: stepCost + cost must stay > 0`);
  const epicIds = new Set<string>();
  for (const e of cfg.measure.epics) {
    if (!e.id || epicIds.has(e.id)) errs.push(`measure.epics: ids must be present and unique (${e.id})`);
    epicIds.add(e.id);
  }
  for (const f of cfg.measure.flows) {
    if (f.epic && cfg.measure.epics.length && !epicIds.has(f.epic)) errs.push(`measure.flows "${f.name}": epic ${f.epic} is not in measure.epics`);
  }
  const themeNames = new Set<string>();
  for (const t of cfg.contrast.themes) {
    if (!t.name || themeNames.has(t.name)) errs.push(`contrast.themes: names must be present and unique (${t.name})`);
    themeNames.add(t.name);
  }
  const goalNames = new Set<string>();
  for (const g of cfg.guide.goals) {
    if (!g.name) errs.push('guide.goals: every goal needs a name');
    else if (goalNames.has(g.name.toLowerCase())) errs.push(`guide.goals: duplicate name "${g.name}"`);
    goalNames.add((g.name ?? '').toLowerCase());
    if (!g.goal && !g.finalAction) errs.push(`guide.goals "${g.name}": give goal, finalAction, or both`);
  }
  if (!(cfg.guide.minScore >= 0 && cfg.guide.minScore <= 1)) errs.push('guide.minScore must be 0..1');
  if (!(Number.isInteger(cfg.guide.server.port) && cfg.guide.server.port >= 0 && cfg.guide.server.port < 65536)) errs.push('guide.server.port must be 0..65535');
  if (!['reduce', 'no-preference'].includes(cfg.contrast.reducedMotion)) errs.push("contrast.reducedMotion must be 'reduce' or 'no-preference'");
  const matchPatterns = cfg.measure.flows.flatMap((f) => [
    ...[f.start, f.goal, ...(f.via ?? []), ...(f.typicalVia ?? [])].flatMap((m) => (m ? [m.route, m.title, m.heading, m.dialog].filter((x): x is string => !!x) : [])),
    ...(f.steps ?? []), ...(f.finalAction ? [f.finalAction] : []),
  ]).concat(cfg.guide.goals.flatMap((g) => [
    ...(g.goal ? [g.goal.route, g.goal.title, g.goal.heading, g.goal.dialog].filter((x): x is string => !!x) : []),
    ...(g.finalAction ? [g.finalAction] : []),
  ]));
  const patterns = [
    ...matchPatterns,
    ...cfg.safety.destructivePatterns, ...cfg.safety.actionPatterns, ...cfg.safety.outboundPatterns, ...cfg.safety.sessionPatterns,
    ...cfg.safety.allowPatterns, ...cfg.safety.blockRequestPatterns, ...cfg.safety.mutatingAllowPatterns, ...cfg.signature.ignoreQueryParams, ...cfg.excludeRoutes,
    ...cfg.typing.map((t) => t.match),
    ...cfg.measure.typical.labelCosts.map((l) => l.match),
    ...cfg.measure.epics.flatMap((e) => e.routes),
    ...cfg.safety.webSocketBlock.flatMap((w) => [w.url, w.message]),
  ];
  for (const p of patterns) {
    try {
      new RegExp(p, 'i');
    } catch {
      errs.push(`invalid regex: ${p}`);
    }
  }
  if (errs.length) throw new ConfigError(`Invalid config:\n  - ${errs.join('\n  - ')}`);
  return cfg;
}

export function buildConfig(partial: DeepPartial<CrawlConfig> & { target: string; startUrl: string }): CrawlConfig {
  return validate(merge(DEFAULTS as CrawlConfig, partial));
}

/** Ariadne's home: $ARIADNE_HOME, else the working directory. Holds auth/ (storageState, git-ignored). */
export function ariadneHome(env: NodeJS.ProcessEnv = process.env): string {
  return resolve(env.ARIADNE_HOME || '.');
}

/** `$ARIADNE_HOME` / `${ARIADNE_HOME}` at the start of a path -> ariadneHome(). */
export function expandHome(p: string, env: NodeJS.ProcessEnv = process.env): string {
  return p.replace(/^\$\{?ARIADNE_HOME\}?(?=\/|$)/, ariadneHome(env));
}

export function loadConfig(path: string): CrawlConfig {
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  const cfg = buildConfig(raw);
  if (cfg.role.storageState) cfg.role.storageState = resolve(dirname(path), expandHome(cfg.role.storageState));
  return cfg;
}
