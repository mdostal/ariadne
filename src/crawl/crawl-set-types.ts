// The crawl-set contract types (C9 options, C10 manifest) and the set id rule. Type-only imports and
// no runtime dependencies: src/read and the UI import these, and nothing reachable from
// src/read/index.ts may pull in Playwright or node:sqlite. The runner is src/crawl/crawl-set.ts.
import type { CrawlConfig, ResolvedViewport, ViewportSpec } from '../config.ts';
import type { CrawlMode, SnapshotMeta } from '../model.ts';

// ---------- C10 (verbatim) ----------

/** CSS breakpoints found for `auto` viewports. Filled by breakpoints-auto; null until then. */
export interface BreakpointReport {
  url: string; source: 'stylesheets' | 'matchMedia' | 'mixed'; unreadableSheets: number;
  widths: number[]; bands: { min: number; max: number | null; pick: number }[];
}

export interface CrawlSetManifest {        // runs/sets/<setId>/set.json
  setVersion: 1; id: string;               // `${target}-${role}-set-${UTC stamp}`
  target: string; role: string; mode: CrawlMode; configPath: string; configHash: string;
  createdAt: string; viewports: ResolvedViewport[];
  members: { viewportName: string; snapshotId: string | null; runDir: string | null;
             status: SnapshotMeta['status'] | 'pending';
             /** Additive to C10, present only when set: why the member is not what it was (D9). */
             note?: string }[];
  status: 'pending' | 'running' | 'complete' | 'unfinished';
  breakpoints: BreakpointReport | null;
}

export type CrawlSetMember = CrawlSetManifest['members'][number];

// ---------- C9 (verbatim) ----------

export interface CrawlSetOptions {
  config: CrawlConfig; viewports: ViewportSpec[]; mode: CrawlMode; flowsFirst: boolean;
  resumeSetId: string | null; member: string | null;     // member: run only this viewport (queue cycles)
  sessionLimitSec: number | null; totals: { states: number | null; timeSec: number | null };
}

// ---------- ids and value sets ----------

/** A set id: `${target}-${role}-set-${UTC stamp}`. */
export const SET_ID_RE = /^[a-z0-9][a-z0-9-]{0,140}-set-\d{8}T\d{6}Z$/;

export function isSetId(v: unknown): v is string {
  return typeof v === 'string' && SET_ID_RE.test(v);
}

export const CRAWL_SET_STATUSES: readonly CrawlSetManifest['status'][] = ['pending', 'running', 'complete', 'unfinished'];
export const CRAWL_SET_MEMBER_STATUSES: readonly CrawlSetMember['status'][] = ['pending', 'running', 'complete', 'budget-exhausted', 'interrupted'];
