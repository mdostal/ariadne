// The feature register: every feature of a baseline under a permanent id, and the match of a new scan
// against it. docs/parity.md.
import { createHash } from 'node:crypto';
import { routeServes, REGISTER_VERSION, type Decision, type DecisionsFile, type Feature, type FeatureMap, type Inventory, type Item, type Register } from './model.ts';

export type Status =
  /** Found where it was, or found elsewhere. */
  | 'same' | 'renamed' | 'moved'
  /** Found, but pressing it no longer leads to the server calls it led to. */
  | 'rewired'
  /** Not found. */
  | 'missing';

export interface Result {
  feature: Feature;
  status: Status;
  /** The match in the new scan. */
  now: Item | null;
  /** What exactly is gone: lost calls, lost choices. */
  lost: string[];
  decision: Decision | null;
  /** Pages that are still there, where this was and is not any more. */
  lostPages: string[];
  /** Fails the check. */
  fails: boolean;
}

export interface Check {
  register: { name: string; commit: string | null; features: number };
  commit: string | null;
  dirty: boolean;
  assumed: Record<string, boolean>;
  passed: boolean;
  counts: Record<Status, number> & { signedOff: number; failing: number; notJudged: number; fewerPages: number; added: number };
  results: Result[];
  added: Item[];
  /** Files with controls that no page reaches now and did at the baseline. */
  orphaned: string[];
  /** Decisions that cover nothing, or whose replacement is not there. */
  decisionProblems: string[];
  /** Imports that lead nowhere in this checkout: what is behind them was not read. */
  unresolved: string[];
}

const norm = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** `POST /api/x` and `/api/x` can be the same call: the source does not always say the method. */
const sameCall = (a: string, b: string): boolean => {
  if (a === b) return true;
  const [pa, pb] = [a, b].map((x) => /^(?:[A-Z]+ )?(\/.*)$/.exec(x)?.[1]);
  return pa !== undefined && pa === pb && (a === pa || b === pb);
};
const folder = (file: string): string => file.split('/').slice(0, -1).join('/');
const slug = (s: string): string => norm(s).replace(/ /g, '-').slice(0, 40).replace(/-+$/, '');
/** Labels so common that a match on the label alone proves nothing. */
const COMMON = new Set(['save', 'saving', 'delete', 'remove', 'edit', 'add', 'next', 'continue', 'open', 'apply', 'retry', 'try again', 'submit', 'create', 'copy', 'copied', 'update', 'view', 'search', 'name', 'title', 'description', 'yes', 'no', 'on', 'off', 'all', 'more', 'show more', 'show less', 'load more', 'refresh', 'reset', 'clear', 'download', 'upload', 'share', 'send', 'select', 'change', 'manage', 'settings', 'preview', 'learn more', 'connect', 'disconnect', 'enabled', 'confirm']);

const areaOf = (i: Item, routes: string[]): string => {
  const route = i.kind === 'page' || i.kind === 'door' ? i.name : routes.length === 1 ? routes[0].replace(/^layout /, '') : '';
  const first = route.split('?')[0].split('/').filter((s) => s && s !== '*')[0];
  if (first) return slug(first);
  const dirs = i.file.split('/').slice(0, -1).filter((d) => !/^(src|app|components|lib|hooks|_.*|\(.*\)|\[.*)$/.test(d));
  return slug(dirs[0] ?? 'app') || 'app';
};

export function emptyRegister(name: string, app: string): Register {
  return { version: REGISTER_VERSION, name, app, commit: null, updatedAt: '', redirects: [], endpoints: [], features: [] };
}

const group = (map: FeatureMap | null): ((i: { file: string; line: number }) => { id: string; area: string | null } | null) => {
  const byFile = new Map<string, { line: number; id: string; area: string | null }[]>();
  for (const g of map?.groups ?? []) {
    for (const s of g.source) {
      const [, file, line] = /^(.*?)(?::(\d+))?$/.exec(s)!;
      const list = byFile.get(file) ?? [];
      list.push({ line: Number(line ?? 0), id: g.id, area: g.area ?? null });
      byFile.set(file, list);
    }
  }
  for (const l of byFile.values()) l.sort((a, b) => a.line - b.line);
  return (i) => {
    const list = byFile.get(i.file);
    // The last group that starts at or above the item; the first one when all start below.
    return list ? (list.filter((g) => g.line <= i.line).at(-1) ?? list[0]) : null;
  };
};

/** One-to-one pairs of features and items: an item answers for one feature only, so ten "Save" buttons need ten. */
function pair(features: Feature[], items: Item[], sets: string[][]): Map<Feature, Item> {
  const out = new Map<Feature, Item>();
  const freeF = new Set(features);
  const freeI = new Set(items);
  const round = (key: (x: Feature | Item) => (string | null)[]): void => {
    const byKey = new Map<string, Item[]>();
    for (const i of freeI) for (const k of key(i)) if (k !== null) byKey.set(`${i.kind}|${k}`, [...(byKey.get(`${i.kind}|${k}`) ?? []), i]);
    for (const f of freeF) {
      const hit = key(f).flatMap((k) => (k === null ? [] : (byKey.get(`${f.kind}|${k}`) ?? []))).find((i) => freeI.has(i));
      if (!hit) continue;
      out.set(f, hit);
      freeF.delete(f);
      freeI.delete(hit);
    }
  };
  const label = (x: Feature | Item): string => (x.kind === 'choices' ? x.choices.map(norm).sort().join(',') : norm(x.labels[0] ?? ''));
  const anyLabel = (x: Feature | Item): string[] => (x.labels.length ? x.labels.map(norm).filter(Boolean) : []);
  const calls = (x: Feature | Item): string => [...x.calls].sort().join(',');
  const telling = (l: string): boolean => l.length > 2 && !COMMON.has(l);
  if (features[0] && ['page', 'door', 'call'].includes(features[0].kind)) {
    round((x) => [x.name]);
    // One call can stand for several here: `/api/x` for both `GET /api/x` and `POST /api/x`.
    if (features[0].kind === 'call') for (const f of freeF) {
      const hit = items.find((i) => sameCall(f.name, i.name));
      if (hit) out.set(f, hit);
    }
    return out;
  }
  round((x) => [[x.file, x.symbol, x.element, label(x), x.handler].join('|')]);
  round((x) => (label(x) ? [[x.file, x.symbol, label(x)].join('|')] : [null]));
  round((x) => (x.handler.length > 8 ? [[x.file, x.symbol, x.element, x.handler].join('|')] : [null]));
  round((x) => (label(x) ? [[x.file, label(x)].join('|')] : [null]));
  round((x) => (label(x) ? [[x.symbol, label(x), x.handler].join('|')] : [null]));
  round((x) => (label(x) && x.calls.length ? [[label(x), calls(x)].join('|')] : [null]));
  round((x) => (label(x) && x.target ? [[label(x), x.target].join('|')] : [null]));
  // A menu entry for the same page, under a new name or in a new menu file.
  round((x) => (x.element === 'entry' && x.target ? [`entry|${x.target}`] : [null]));
  round((x) => (label(x) && x.handler.length > 8 ? [[label(x), x.handler].join('|')] : [null]));
  round((x) => (x.calls.length ? [[x.symbol, calls(x)].join('|')] : [null]));
  round((x) => (x.handler.length > 24 ? [[x.symbol, x.handler].join('|')] : [null]));
  round((x) => (x.kind === 'choices' ? [null] : x.calls.length || x.target ? anyLabel(x).filter(telling).map((l) => `${l}|${x.calls[0] ?? x.target}`) : [null]));
  // The same label on the same page: a screen rebuilt with new components.
  const pages = (x: Feature | Item): string[] => (typeof x.routes === 'number' ? sets[x.routes] : x.routes);
  round((x) => (label(x) ? pages(x).map((p) => `${p}|${label(x)}`) : [null]));
  // The label alone: a long one anywhere (but not for a control that had a server call: a lost call
  // has to show, not land on a namesake), or any label in the same folder.
  const words = (l: string): number => l.split(' ').length;
  round((x) => (telling(label(x)) && x.calls.length === 0 && words(label(x)) >= 4 ? [label(x)] : [null]));
  round((x) => (x.kind === 'choices' ? [null] : anyLabel(x).filter(telling).map((l) => `${folder(x.file)}|${l}`)));
  round((x) => (x.calls.length ? [calls(x)] : [null]));
  return out;
}

const toFeature = (i: Item, inv: Inventory, id: string, g: { id: string; area: string | null } | null): Feature => {
  const { routes, ...rest } = i;
  return { id, ...rest, routes: inv.routeSets[routes], group: g?.id ?? null, area: g?.area ?? null };
};

/** Builds the register, or brings an earlier one up to a new scan: what still matches keeps its id. */
export function updateRegister(prev: Register, inv: Inventory, map: FeatureMap | null): Register {
  const locate = group(map);
  const used = new Set(prev.features.map((f) => f.id));
  const kept = new Map<Item, string>();
  for (const kind of KINDS) {
    for (const [f, i] of pair(prev.features.filter((x) => x.kind === kind), inv.items.filter((x) => x.kind === kind), inv.routeSets)) kept.set(i, f.id);
  }
  const features = inv.items.map((i) => {
    let id = kept.get(i);
    if (!id) {
      const base = `${areaOf(i, inv.routeSets[i.routes])}.${i.kind === 'control' ? '' : `${i.kind}-`}${slug(i.name.replace(/\*/g, 'id')) || 'root'}`;
      const seed = [i.kind, i.file, i.symbol, i.element, i.name, i.handler].join('|');
      for (let n = 0; !id || used.has(id); n++) id = `${base}-${createHash('sha256').update(n ? `${seed}|${n}` : seed).digest('hex').slice(0, 5)}`;
    }
    used.add(id);
    return toFeature(i, inv, id, locate(i));
  });
  return { ...prev, version: REGISTER_VERSION, app: inv.app, commit: inv.commit, updatedAt: inv.scannedAt, redirects: inv.redirects, endpoints: inv.endpoints, features };
}

const KINDS = ['page', 'door', 'call', 'control', 'choices'] as const;

function globRe(glob: string): RegExp {
  return new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*')}$`);
}

/** The shape of a decisions file. Throws with every problem at once. */
export function readDecisions(data: unknown): Decision[] {
  const list = (data as DecisionsFile)?.decisions;
  if (!Array.isArray(list)) throw new Error('decisions file: expected { "decisions": [ … ] }');
  const bad: string[] = [];
  list.forEach((d, n) => {
    const at = `decisions[${n}]`;
    if (!d.id && !d.file) bad.push(`${at}: needs "id" or "file"`);
    if (!['removed', 'moved', 'merged', 'accepted'].includes(d.status)) bad.push(`${at}: "status" must be removed, moved, merged or accepted`);
    if (!d.reason?.trim()) bad.push(`${at}: needs a "reason"`);
    if (!d.by?.trim()) bad.push(`${at}: needs "by" (who signed it off)`);
    if ((d.status === 'moved' || d.status === 'merged') && !(d.into && Object.values(d.into).some(Boolean))) bad.push(`${at}: "${d.status}" needs "into" (route, call, label or file)`);
  });
  if (bad.length) throw new Error(bad.join('\n'));
  return list;
}

/** Is the place a moved or merged feature went to in the new scan? */
function intoExists(into: NonNullable<Decision['into']>, inv: Inventory): boolean {
  return inv.items.some((i) => {
    if (into.route) {
      const onRoute = i.kind === 'page' || i.kind === 'door' ? i.name === into.route : inv.routeSets[i.routes].includes(into.route);
      if (!onRoute) return false;
    }
    if (into.call && !(i.name === into.call || i.calls.includes(into.call))) return false;
    if (into.label && ![...i.labels, ...i.choices].some((l) => norm(l) === norm(into.label!))) return false;
    if (into.file && i.file !== into.file) return false;
    return true;
  });
}

export interface CheckOptions {
  decisions?: Decision[];
  /** Also fail on controls the source gives no name to. */
  strict?: boolean;
  /** Only these people's sign-offs count. */
  approvers?: string[];
}

export function checkParity(reg: Register, inv: Inventory, opts: CheckOptions = {}): Check {
  const results: Result[] = [];
  const taken = new Set<Item>();
  const liveFiles = new Set(inv.items.map((i) => i.file));
  for (const kind of KINDS) {
    const features = reg.features.filter((f) => f.kind === kind);
    const items = inv.items.filter((i) => i.kind === kind);
    const pairs = pair(features, items, inv.routeSets);
    for (const i of pairs.values()) taken.add(i);
    // Where the choices of a list that is gone can be: in a list that matched nothing, or beside it.
    const spare = kind === 'choices' ? items.filter((i) => !taken.has(i)) : [];
    const offered = (f: Feature): Set<string> => {
      const near = inv.items.filter((i) => i.kind === 'control' && folder(i.file) === folder(f.file));
      const own = new Set(f.choices.map(norm));
      const lists = spare.filter((i) => {
        const shared = i.choices.filter((c) => own.has(norm(c))).length;
        return folder(i.file) === folder(f.file) || (shared >= 2 && shared * 2 >= i.choices.length);
      });
      return new Set([...lists.flatMap((i) => i.choices), ...near.flatMap((i) => i.labels)].map(norm));
    };
    for (const f of features) results.push(judge(f, pairs.get(f) ?? null, inv, offered));
  }

  // An endpoint that live code calls must still be served, when it was at the baseline.
  const serves = (endpoints: string[], call: string): boolean => {
    const [, method, path] = /^(?:([A-Z]+) )?(\/.*)$/.exec(call) ?? [];
    if (!path) return true;
    return endpoints.some((e) => {
      const [m, p] = e.split(' ');
      return (!method || m === method) && routeServes(p, path);
    });
  };
  for (const r of results) {
    if (r.feature.kind === 'call' && r.now && serves(reg.endpoints, r.feature.name) && !serves(inv.endpoints, r.feature.name)) {
      r.status = 'missing';
      r.lost = ['the endpoint is no longer served'];
    }
  }

  const decisionProblems: string[] = [];
  for (const r of results) r.fails = r.status === 'missing' || r.status === 'rewired';
  for (const r of results) if (r.fails && (r.feature.dismiss || (r.feature.unnamed && !opts.strict))) r.fails = false;
  // Still somewhere, but no longer on a page that had it: shown on both before, on one now.
  const pagesNow = new Set(inv.items.filter((i) => i.kind === 'page').map((i) => i.name));
  for (const r of results) {
    if (!r.now || r.status === 'missing' || (r.feature.kind !== 'control' && r.feature.kind !== 'choices')) continue;
    const on = new Set(inv.routeSets[r.now.routes]);
    const pages = r.feature.routes.filter((p) => !p.startsWith('layout '));
    if ([...on].some((p) => p.startsWith('layout ')) || !pages.some((p) => on.has(p))) continue;
    r.lostPages = pages.filter((p) => pagesNow.has(p) && !on.has(p));
    if (r.lostPages.length && opts.strict && !r.feature.dismiss) r.fails = true;
  }
  for (const [n, d] of (opts.decisions ?? []).entries()) {
    const at = `decisions[${n}] (${d.id ?? d.file})`;
    const idRe = d.id ? globRe(d.id) : null;
    const fileRe = d.file ? globRe(d.file) : null;
    const covered = results.filter((r) => r.fails && !r.decision && (!idRe || idRe.test(r.feature.id)) && (!fileRe || fileRe.test(r.feature.file)) && (!d.kind || d.kind === r.feature.kind));
    if (covered.length === 0) {
      decisionProblems.push(`${at}: covers nothing that is missing; delete it`);
      continue;
    }
    if (opts.approvers && !opts.approvers.includes(d.by)) {
      decisionProblems.push(`${at}: ${d.by} is not an approver`);
      continue;
    }
    if ((covered.length > 1 || d.file || d.id?.includes('*')) && d.count !== covered.length) {
      decisionProblems.push(`${at}: covers ${covered.length} features; say "count": ${covered.length} to sign off exactly these`);
      continue;
    }
    if (d.into && !intoExists(d.into, inv)) {
      decisionProblems.push(`${at}: the place it went to is not in the scan (${JSON.stringify(d.into)})`);
      continue;
    }
    for (const r of covered) {
      r.decision = d;
      r.fails = false;
    }
  }

  const count = (s: Status): number => results.filter((r) => r.status === s).length;
  const failing = results.filter((r) => r.fails).length;
  const added = inv.items.filter((i) => !taken.has(i));
  const dead = new Set(inv.stats.deadFiles);
  return {
    register: { name: reg.name, commit: reg.commit, features: reg.features.length },
    commit: inv.commit,
    dirty: inv.dirty,
    assumed: inv.assumed,
    passed: failing === 0,
    counts: {
      same: count('same'), renamed: count('renamed'), moved: count('moved'), rewired: count('rewired'), missing: count('missing'),
      signedOff: results.filter((r) => r.decision).length, failing,
      notJudged: results.filter((r) => !r.fails && !r.decision && (r.status === 'missing' || r.status === 'rewired')).length,
      fewerPages: results.filter((r) => r.lostPages.length && !r.decision).length,
      added: added.length,
    },
    results,
    added,
    orphaned: [...new Set(reg.features.map((f) => f.file))].filter((f) => dead.has(f) && !liveFiles.has(f)).sort(),
    decisionProblems,
    unresolved: inv.stats.unresolved,
  };
}

function judge(f: Feature, now: Item | null, inv: Inventory, offered: (f: Feature) => Set<string>): Result {
  const base = { feature: f, now, lost: [] as string[], lostPages: [] as string[], decision: null, fails: false };
  if (!now) {
    // A page that became a redirect to a page that exists has moved; so has the way to it.
    if (f.kind === 'page' || f.kind === 'door') {
      const r = inv.redirects.find((x) => routeServes(x.source, f.name));
      const to = r ? inv.items.find((i) => i.kind === 'page' && routeServes(i.name, r.destination)) : undefined;
      if (to && !f.name.includes('?')) return { ...base, status: 'moved', now: to };
    }
    // A list of choices split or reordered: every choice still has to be on offer somewhere.
    if (f.kind === 'choices') {
      const there = offered(f);
      const lost = f.choices.filter((c) => !there.has(norm(c)));
      return { ...base, status: lost.length ? 'missing' : 'moved', lost };
    }
    return { ...base, status: 'missing' };
  }
  if (f.calls.length && !f.calls.some((c) => now.calls.some((x) => sameCall(c, x)))) return { ...base, status: 'rewired', lost: f.calls };
  if (f.kind === 'control' && f.handler && !f.noop && !f.target && (now.noop || !now.handler) && !now.target) return { ...base, status: 'rewired', lost: [f.handler] };
  if (f.kind === 'control') {
    const lost = f.calls.filter((c) => !now.calls.some((x) => sameCall(c, x)));
    const pages = inv.routeSets[now.routes];
    const samePages = f.routes.some((r) => pages.includes(r));
    if (!samePages || f.file !== now.file) return { ...base, status: 'moved', lost };
    return { ...base, status: norm(f.labels[0] ?? '') === norm(now.labels[0] ?? '') ? 'same' : 'renamed', lost };
  }
  return { ...base, status: f.file !== now.file && f.kind === 'choices' ? 'moved' : 'same' };
}
