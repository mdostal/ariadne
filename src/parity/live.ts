// Live evidence for a parity check: which features a crawl actually saw on screen. A crawl only ever
// sees part of an app (data, plan, time limit), so this adds to the source check and never replaces it.
import type { Graph } from '../model.ts';
import { routeServes, type Item } from './model.ts';
import type { Check, Result } from './register.ts';

export interface LiveReport {
  /** Page routes of the new scan that some crawled state shows, and those none does. */
  pagesSeen: string[];
  pagesNotSeen: string[];
  /** Named controls on crawled pages: on screen in the crawl, or not. */
  seen: number;
  notSeen: number;
  /** On screen in the baseline crawl, not in this one although its page was crawled. */
  gone: Result[];
}

interface Screen {
  path: string;
  names: Set<string>;
}

const norm = (s: string): string => s.toLowerCase().replace(/\*/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function screens(graphs: Graph[]): Screen[] {
  return graphs.flatMap((g) =>
    g.states.map((s) => ({ path: new URL(s.url, 'http://x').pathname, names: new Set(s.controls.filter((c) => c.visibility !== 'hidden').map((c) => norm(c.name))) })),
  );
}

/** The screens an item can be on. Shell controls (layouts) can be on any page. */
const on = (routes: string[], all: Screen[]): Screen[] => {
  const pages = routes.filter((r) => !r.startsWith('layout '));
  return pages.length < routes.length ? all : all.filter((s) => pages.some((r) => routeServes(r, s.path)));
};

const shows = (labels: string[], at: Screen[]): boolean => {
  const wanted = labels.map(norm).filter(Boolean);
  return at.some((s) => wanted.some((l) => s.names.has(l)));
};

export function liveReport(check: Check, pages: Item[], routesOf: (i: Item) => string[], after: Graph[], before: Graph[]): LiveReport {
  const now = screens(after);
  const was = screens(before);
  const pagesSeen = pages.filter((p) => now.some((s) => routeServes(p.name, s.path))).map((p) => p.name);
  const out: LiveReport = { pagesSeen, pagesNotSeen: pages.map((p) => p.name).filter((p) => !pagesSeen.includes(p)), seen: 0, notSeen: 0, gone: [] };
  for (const r of check.results) {
    if (r.feature.kind !== 'control' || !r.now || r.now.labels.length === 0) continue;
    const at = on(routesOf(r.now), now);
    if (at.length === 0) continue;
    if (shows(r.now.labels, at)) out.seen++;
    else {
      out.notSeen++;
      if (shows(r.feature.labels, on(r.feature.routes, was))) out.gone.push(r);
    }
  }
  return out;
}
