// The verdict sentences (pass 2, option C "Verdict first"). Each data view opens on one sentence built
// from numbers the page already has. Every sentence here is a fixed template over measured numbers: no
// randomness, no clock (the Jobs template takes `now` from its caller) and no model, so the same data
// always gives the same words (the panel's trust concern). Ties are broken by input order, which is the
// order the read library returns.
//
// Pure and client-safe: no reads, no node imports. The pages pass in what they already read; the unit
// tests (test/ui-verdicts.test.ts) pin each template.
//
// A verdict is a list of parts so a page can set the names and numbers in bold or mono without parsing
// the sentence back; `sentence` is the plain text of the same parts (the copy and the tests use it).

export interface Part {
  text: string;
  strong?: boolean;
  mono?: boolean;
  /**
   * A route list (fix-round-2-judged): `text` is the words the sentence reads ("/a, /b, /c and 2 more"),
   * `routes` every distinct route it stands for and `name` what they are ("Dead-end routes"). The page
   * caps the words to one line and lists every route behind a disclosure.
   */
  list?: { name: string; routes: string[] };
}

export interface Verdict {
  parts: Part[];
  /** The parts' text joined: what a screen reader and "Copy" read. */
  sentence: string;
  /** The facts line under the sentence: short, plain strings. */
  facts: string[];
  /** "ok" reads calm; "attention" marks a verdict that asks the person to act. */
  tone: "ok" | "attention";
}

const n = (v: number): string => v.toLocaleString("en-US");
const s = (count: number, one: string, many = `${one}s`): string => `${n(count)} ${count === 1 ? one : many}`;
const t = (text: string): Part => ({ text });
const b = (text: string): Part => ({ text, strong: true });
const m = (text: string): Part => ({ text, mono: true });

function verdict(parts: Part[], facts: string[], tone: Verdict["tone"] = "ok"): Verdict {
  return { parts, sentence: parts.map((p) => p.text).join(""), facts, tone };
}

/** "a", "a and b", "a, b and c". */
export function listWords(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** The change since the previous crawl of the same target, role and viewport (from listCrawlSets), or null. */
export interface Previous {
  /** When the previous crawl set was created (formatted by the caller). */
  when: string;
  value: number;
}

/** "3 more than the previous crawl (2026-12-01 00:09 UTC)", "the same as …", "2 fewer than …". */
export function deltaWords(now: number, prev: Previous, unit: string, many = `${unit}s`): string {
  const d = now - prev.value;
  if (d === 0) return `${s(now, unit, many)}, the same as the previous crawl (${prev.when})`;
  return `${s(now, unit, many)}, ${n(Math.abs(d))} ${d > 0 ? "more" : "fewer"} than the previous crawl (${prev.when})`;
}

// ---------- States ----------

export interface StatesVerdictInput {
  total: number;
  routes: number;
  coverage: { complete: number; partial: number; unexplored: number };
  /** The state with the most controls above the fold (first in table order on a tie); null when nothing is measured. */
  busiest: { route: string; label: string; controls: number; ties: number } | null;
  measured: boolean;
  previous: Previous | null;
}

export function statesVerdict(v: StatesVerdictInput): Verdict {
  const facts = [s(v.routes, "route"), `${n(v.coverage.complete)} complete`];
  if (v.coverage.partial > 0) facts.push(`${n(v.coverage.partial)} partial, provisional`);
  if (v.coverage.unexplored > 0) facts.push(`${n(v.coverage.unexplored)} unexplored`);
  if (v.previous) facts.push(deltaWords(v.total, v.previous, "state"));
  if (v.total === 0) return verdict([t("This snapshot has no states.")], facts);
  if (!v.measured || !v.busiest) {
    return verdict(
      [b(s(v.total, "state")), t(` on ${s(v.routes, "route")}. Not measured yet, so nothing is ranked: measure this snapshot to find the busiest screen.`)],
      facts,
      "attention",
    );
  }
  const { route, label, controls, ties } = v.busiest;
  const parts = [t("The busiest screen is "), m(route || "(no route)"), t(label ? ` ${label}` : ""), t(": "), b(s(controls, "control")), t(" above the fold")];
  parts.push(t(ties > 1 ? `, shared by ${n(ties)} of ${s(v.total, "state")}.` : `, the most of ${s(v.total, "state")}.`));
  const open = v.coverage.partial + v.coverage.unexplored;
  if (open > 0) parts.push(t(` ${s(open, "state")} ${open === 1 ? "is" : "are"} not fully explored, so ${open === 1 ? "its" : "their"} values may change.`));
  return verdict(parts, facts);
}

// ---------- App graph ----------

export interface GraphVerdictNode {
  route: string;
  title: string;
  start: boolean;
  deadEnd: boolean;
  coverage: "complete" | "partial" | "unexplored";
  depth: number | null;
}

export interface GraphVerdictEdge {
  from: number;
  to: number;
  kind: "performed" | "inferred";
}

export interface Hotspots {
  /** The state with the most distinct states one click away (all traversable edges); null with no edges. */
  hub: { index: number; out: number } | null;
  /** The state reached from the most distinct states; null with no edges. */
  reached: { index: number; from: number } | null;
  /** Indexes of partial and unexplored states, in node order. */
  open: number[];
  deadEnds: number[];
}

/** The graph's hotspots: plain counts over the traversable edges the page draws. Self-loops do not count. */
export function hotspots(nodes: readonly GraphVerdictNode[], edges: readonly GraphVerdictEdge[]): Hotspots {
  const out = nodes.map(() => new Set<number>());
  const inn = nodes.map(() => new Set<number>());
  for (const e of edges) {
    if (e.from === e.to || !out[e.from] || !inn[e.to]) continue;
    out[e.from].add(e.to);
    inn[e.to].add(e.from);
  }
  const best = (sets: Set<number>[]): { index: number; size: number } | null => {
    let at = -1;
    sets.forEach((x, i) => {
      if (x.size > 0 && (at < 0 || x.size > sets[at].size)) at = i;
    });
    return at < 0 ? null : { index: at, size: sets[at].size };
  };
  const hub = best(out);
  const reached = best(inn);
  return {
    hub: hub ? { index: hub.index, out: hub.size } : null,
    reached: reached ? { index: reached.index, from: reached.size } : null,
    open: nodes.flatMap((x, i) => (x.coverage === "complete" ? [] : [i])),
    deadEnds: nodes.flatMap((x, i) => (x.deadEnd ? [i] : [])),
  };
}

/** A state as the verdicts name it: its route, with "(start)" for the start state. */
export function stateName(x: Pick<GraphVerdictNode, "route" | "start">): string {
  return `${x.route || "(no route)"}${x.start ? " (start)" : ""}`;
}

/** The distinct routes of `indexes`, in order, as words ("/about and /pricing"; past 3, "/a, /b, /c and 2 more"). */
function routeWords(nodes: readonly GraphVerdictNode[], indexes: readonly number[]): string {
  const routes = routesOf(nodes, indexes);
  return routes.length > 3 ? `${routes.slice(0, 3).join(", ")} and ${n(routes.length - 3)} more` : listWords(routes);
}
const routesOf = (nodes: readonly GraphVerdictNode[], indexes: readonly number[]): string[] => [...new Set(indexes.map((i) => nodes[i].route || "(no route)"))];
/** A route-list part: the words of routeWords, with every route and the list's name for the page's disclosure. */
const routeList = (nodes: readonly GraphVerdictNode[], indexes: readonly number[], name: string): Part => ({
  text: routeWords(nodes, indexes),
  list: { name, routes: routesOf(nodes, indexes) },
});

export function graphVerdict(nodes: readonly GraphVerdictNode[], edges: readonly GraphVerdictEdge[], previous: Previous | null = null): Verdict {
  const performed = edges.filter((e) => e.kind === "performed").length;
  const inferred = edges.length - performed;
  const depths = nodes.map((x) => x.depth).filter((d): d is number => typeof d === "number");
  const facts = [`${n(performed)} performed · ${n(inferred)} inferred ${edges.length === 1 ? "edge" : "edges"}`];
  if (depths.length > 0) facts.push(`deepest: ${s(Math.max(...depths), "click")}`);
  if (previous) facts.push(deltaWords(edges.length, previous, "edge"));
  if (nodes.length === 0) return verdict([t("This snapshot has no states.")], facts);
  const h = hotspots(nodes, edges);
  const parts: Part[] = [];
  if (h.deadEnds.length === 0) parts.push(t("No dead ends. "));
  else parts.push(b(s(h.deadEnds.length, "dead end")), t(": "), routeList(nodes, h.deadEnds, "Dead-end routes"), t(". "));
  if (h.hub) {
    parts.push(m(stateName(nodes[h.hub.index])), t(` is the hub: ${n(h.hub.out)} of ${s(nodes.length, "state")} ${h.hub.out === 1 ? "is" : "are"} one click from it. `));
  } else {
    parts.push(t(`${s(nodes.length, "state")} and no edges between them. `));
  }
  if (h.reached && h.reached.index !== h.hub?.index) {
    parts.push(m(stateName(nodes[h.reached.index])), t(` is reached from the most states, ${n(h.reached.from)}. `));
  } else if (h.reached) {
    parts.push(t(`It is also reached from the most states, ${n(h.reached.from)}. `));
  }
  if (h.open.length > 0) {
    parts.push(t(`The ${s(h.open.length, "state")} not fully explored, on `), routeList(nodes, h.open, "Routes not fully explored"), t(", may hide links."));
  }
  const last = parts[parts.length - 1];
  parts[parts.length - 1] = { ...last, text: last.text.trimEnd() };
  return verdict(parts, facts, h.deadEnds.length > 0 ? "attention" : "ok");
}

// ---------- State detail ----------

export interface StateVerdictInput {
  controls: number;
  aboveFold: number;
  /** The relative quintile (1-5) of items.controls above the fold within the set, when known. */
  quintile: number | null;
  risky: number;
  byKind: { link: number; action: number; input: number };
  reachedFrom: number;
  /** Page height in screens (screenshot height / viewport height), when both are known. */
  screens: number | null;
}

export function stateVerdict(v: StateVerdictInput): Verdict {
  const facts = [`link ${n(v.byKind.link)} · action ${n(v.byKind.action)} · input ${n(v.byKind.input)}`, `reached from ${s(v.reachedFrom, "state")}`];
  if (v.screens !== null) facts.push(`page ${v.screens.toFixed(1)} screens tall`);
  const parts: Part[] = [b(`${s(v.controls, "control")}, ${n(v.aboveFold)} above the fold`)];
  if (v.quintile !== null) parts.push(t(`: quintile Q${v.quintile} of this set's states`));
  parts.push(t(". "));
  if (v.risky === 0) parts.push(t("No risky control was left unpressed."));
  else parts.push(b(s(v.risky, "risky control")), t(` ${v.risky === 1 ? "was" : "were"} never pressed.`));
  return verdict(parts, facts, v.risky > 0 ? "attention" : "ok");
}

// ---------- Flows ----------

export interface FlowVerdictRow {
  name: string;
  /** Status per measured member, in member order. */
  statuses: { member: string; resolved: boolean }[];
  /** Engine A seconds at the first measured member, when resolved there. */
  seconds: number | null;
  quintile: number | null;
}

export function flowsVerdict(rows: readonly FlowVerdictRow[], firstMember: string | null, notShown: number): Verdict {
  const facts: string[] = [];
  if (firstMember) facts.push(`costs at ${firstMember}, engine A seconds`);
  if (notShown > 0) facts.push(`${s(notShown, "auto flow")} not shown`);
  if (rows.length === 0) return verdict([t("No flows to rank.")], facts);
  const reached = rows.filter((r) => r.statuses.length > 0 && r.statuses.every((x) => x.resolved));
  const never = rows.filter((r) => r.statuses.every((x) => !x.resolved));
  const some = rows.filter((r) => !r.statuses.every((x) => x.resolved) && r.statuses.some((x) => x.resolved));
  const parts: Part[] = [b(`${n(reached.length)} of ${s(rows.length, "flow")}`), t(` ${reached.length === 1 ? "reaches its" : "reach their"} goal on every viewport.`)];
  const misses: Part[][] = [
    ...never.map((r) => [b(r.name), t(" is never reached")]),
    ...some.map((r) => [b(r.name), t(` fails on ${listWords(r.statuses.filter((x) => !x.resolved).map((x) => x.member))}`)]),
  ];
  misses.forEach((p, i) => parts.push(t(i === 0 ? " " : "; "), ...p));
  if (misses.length > 0) parts.push(t("."));
  const costed = rows.filter((r) => r.seconds !== null);
  if (costed.length > 0 && firstMember) {
    const top = costed.reduce((a, r) => (r.seconds! > a.seconds! ? r : a));
    parts.push(t(" The costliest is "), b(top.name), t(`: ${top.seconds!.toFixed(1)} s on ${firstMember}${top.quintile !== null ? ` (Q${top.quintile})` : ""}.`));
  }
  return verdict(parts, facts, misses.length > 0 ? "attention" : "ok");
}

// ---------- Set ----------

export interface SetVerdictMember {
  name: string;
  /** The snapshot's status when its graph is readable (running, complete, budget-exhausted, interrupted), else set.json's (pending, …). */
  status: string;
  states: number | null;
  partial: number;
  unexplored: number;
}

export interface SetVerdictInput {
  members: SetVerdictMember[];
  notFound: number;
  suggestions: number;
  measured: "all" | "some" | "none";
  stale: boolean;
  previous: Previous | null;
  totalStates: number;
}

/** A member whose crawl ended: the snapshot status (graph.json) of a finished crawl. */
const CRAWLED = new Set(["complete", "budget-exhausted"]);

/** One member's one-line verdict (the set page's member rows). */
export function memberLine(x: SetVerdictMember): string {
  if (x.states === null) return x.status === "pending" ? "not crawled yet" : `${x.status}, not readable`;
  const open = x.partial + x.unexplored;
  const tail = open === 0 ? "all complete" : [x.unexplored > 0 ? `${n(x.unexplored)} unexplored` : "", x.partial > 0 ? `${n(x.partial)} partial` : ""].filter(Boolean).join(", ");
  if (x.status === "budget-exhausted") return `${s(x.states, "state")}, stopped at its budget: ${tail}`;
  if (!CRAWLED.has(x.status)) return `${s(x.states, "state")} so far (${x.status})`;
  return `${s(x.states, "state")}, ${tail}`;
}

export function setVerdict(v: SetVerdictInput): Verdict {
  const total = v.members.length;
  const crawled = v.members.filter((x) => x.states !== null && CRAWLED.has(x.status)).length;
  const facts = [s(v.totalStates, "state"), v.measured === "all" ? (v.stale ? "scores stale" : "scores measured") : v.measured === "some" ? "some members measured" : "not measured"];
  if (v.previous) facts.push(deltaWords(v.totalStates, v.previous, "state"));
  const parts: Part[] = [b(`${n(crawled)} of ${s(total, "member")}`), t(" crawled")];
  const budget = v.members.filter((x) => x.status === "budget-exhausted" && x.partial + x.unexplored > 0);
  budget.forEach((x, i) => {
    parts.push(t(i === 0 ? "; " : ", "), b(x.name), t(` stopped at its budget with ${s(x.partial + x.unexplored, "state")} not fully explored`));
  });
  parts.push(t("."));
  const asks: string[] = [];
  if (v.notFound > 0) asks.push(`${s(v.notFound, "flow is", "flows are")} not found`);
  if (v.suggestions > 0) asks.push(`${s(v.suggestions, "suggested flow waits", "suggested flows wait")} for review`);
  if (v.measured !== "all") asks.push(v.measured === "none" ? "nothing is measured yet" : "some members are not measured");
  else if (v.stale) asks.push("the scores are stale");
  if (asks.length > 0) parts.push(t(` ${listWords(asks).replace(/^./, (c) => c.toUpperCase())}.`));
  return verdict(parts, facts, asks.length > 0 || budget.length > 0 ? "attention" : "ok");
}

// ---------- Jobs ----------

export interface JobsVerdictInput {
  running: { label: string; stalled: boolean } | null;
  queued: number;
  lastFinished: { state: string; when: string } | null;
  /** Failed or crashed jobs among the recent ones. */
  failedRecent: number;
  /**
   * Pass 3: every running job that has stopped answering, by label (the queue's and any other job the Jobs
   * tab counts), and how many running jobs still answer. When given, they replace `running.stalled`.
   */
  stalled?: string[];
  answering?: number;
}

export function jobsVerdict(v: JobsVerdictInput): Verdict {
  if (v.stalled !== undefined) {
    const answering = v.answering ?? 0;
    const facts = [`${n(answering)} running`, ...(v.stalled.length > 0 ? [`${n(v.stalled.length)} not responding`] : []), `${n(v.queued)} queued`];
    if (v.lastFinished) facts.push(`last finished ${v.lastFinished.when} · ${v.lastFinished.state}`);
    if (v.stalled.length > 0) {
      const one = v.stalled.length === 1;
      // Jobs with the same label are named once, with their number: "Crawl chunk · tablet (4 jobs)".
      const counts = new Map<string, number>();
      for (const l of v.stalled) counts.set(l, (counts.get(l) ?? 0) + 1);
      const names = [...counts].map(([l, k]) => (k > 1 ? `${l} (${k} jobs)` : l));
      return verdict(
        [
          b(`${s(v.stalled.length, "job needs", "jobs need")} you. `),
          t(`${listWords(names)} ${one ? "has" : "have"} sent no heartbeat for over 2 minutes; ${one ? "its process" : "their processes"} may have stopped. Cancel ${one ? "it" : "them"}, or wait for the worker to mark ${one ? "it" : "them"} crashed, then resume the set.`),
        ],
        facts,
        "attention",
      );
    }
    return jobsVerdict({ ...v, stalled: undefined, running: answering > 0 ? v.running : null });
  }
  const facts = [`${n(v.running ? 1 : 0)} running`, `${n(v.queued)} queued`];
  if (v.lastFinished) facts.push(`last finished ${v.lastFinished.when} · ${v.lastFinished.state}`);
  if (v.running?.stalled) {
    return verdict(
      [
        b("1 job needs you. "),
        t(`${v.running.label} has sent no heartbeat for over 2 minutes; its process may have stopped. Cancel it, or wait for the worker to mark it crashed, then resume the set.`),
      ],
      facts,
      "attention",
    );
  }
  if (v.running) {
    const q = v.queued > 0 ? ` ${s(v.queued, "job waits", "jobs wait")} behind it.` : "";
    return verdict([b("1 job is running: "), t(`${v.running.label}.${q}`)], facts);
  }
  if (v.queued > 0) {
    return verdict([b(`${s(v.queued, "job waits", "jobs wait")} for the worker. `), t("Start it with ariadne queue run --watch.")], facts, "attention");
  }
  const failed = v.failedRecent > 0 ? ` ${s(v.failedRecent, "recent job")} did not finish; open ${v.failedRecent === 1 ? "it" : "them"} below for the reason.` : "";
  return verdict([t(`Nothing is running and the queue is empty.${failed}`)], facts, v.failedRecent > 0 ? "attention" : "ok");
}
