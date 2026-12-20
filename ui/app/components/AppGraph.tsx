"use client";
// AppGraph (ui-graph-view, G1 brief view 18a): one snapshot's states and traversable edges on a
// Cytoscape canvas, with a searchable state list and a details panel that mirror it, so the view works
// by keyboard and screen reader without the canvas.
//
// Data: GraphViewModel (ui/lib/graph-view.ts), built on the server from loadGraph (and loadScores'
// coverage when present). Edges are exactly the traversable ones (isTraversable, planner decision A);
// blocked, budget:* and left-app edges are never drawn and are listed in the details panel.
//
// Layout: elkjs in a Web Worker (ui/lib/graph-layout.ts), applied as Cytoscape positions (the 'preset'
// layout). Nothing lays out on the main thread. The list is usable while the worker runs. Past
// MAX_NODES states, MAX_EDGES performed edges or MAX_DRAWN_EDGES edges in all the canvas is not drawn at
// all (the list and details still work), and a layout that has not finished after LAYOUT_TIMEOUT_MS is
// stopped the same way. Inferred edges are drawn but left out of the layout's input (t-047).
//
// Position cache (perf-graph-layout-cache, t-047): the positions are kept in this browser's IndexedDB
// under a SHA-256 of `layoutKey`. A visit that finds them starts no worker; data-layout-runs counts real
// worker layouts only (0 on such a visit), and data-layout-cache says what the cache did: "hit" (read),
// "stored" (laid out, then written), "miss" (laid out, write pending) or "off" (no usable store).
//
// Encodings (never colour alone, a legend for each): node shape = start diamond / dead end octagon /
// other ellipse; node border = coverage (solid complete, dashed partial, dotted unexplored); edge line =
// performed solid / inferred-from-href dashed (with an Okabe-Ito colour pair as a second cue); outside the
// focused neighbourhood = reduced opacity plus a dashed outline; selected = a brass outline.
//
// Colour by and filters (ui-graph-color-filter): the node fill is neutral until "Colour by" picks a raw
// leaf (the relative palette by quintile of its within-set quantile), or, once a curves version resolves,
// a calibrated leaf, a family or complexity (the score palette); a node with no value keeps the neutral
// fill with a dotted outline. The marks come from the server page (ui/lib/graph-color.ts, built from
// loadScores and leafQuantiles); this component only bins them (ui/lib/scale.ts) onto classes whose fills
// are the globals.css palette tokens, read through getComputedStyle like every other canvas colour. The
// value is also printed in the node label, the list row and the details panel, and ScoreScale draws the
// legend, so colour is never the only carrier. Filters (coverage, route prefix, quantile band) hide the
// states they drop and their edges, on the canvas and in the list alike (ui/lib/graph-filter.ts).
// Colour, scope and curves are URL parameters the server checks: a change is a router.replace() that
// re-renders the page with new marks while this component stays mounted. Filters are applied here at once
// and written to the URL with history.replaceState. Neither re-runs the elkjs layout: the layout effect is
// keyed by the graph's structure (state ids and edges), not by the props object, and a recolour or filter
// is a class change inside one cy.batch() (data-recolor-ms / data-filter-ms time it; data-layout-runs
// counts layouts).
//
// Pass 2, option C "Verdict first" (the page puts the verdict above): hotspot chips (Hub, Reached most,
// Partial) select the hub or the most reached state, or filter to the partial ones; "Show inferred edges"
// starts off (CHANGED: performed edges only, the hub ring carries the overview); colour by, filters,
// hops and the Routes graph fold into "Explore", which opens by itself when the URL carries a colour or
// a filter. The search and the state list stay out of the fold (the panel's P27). The hub (lib/verdicts.ts
// hotspots: the state with the most distinct states one click away) has a double ring and "hub ·" in its
// label, never colour or dash alone. RouteGraph is the phone's default view (≤ 600 px) and an Explore
// option elsewhere; the state canvas stays mounted under it and is resized when it shows again.
//
// Phone and tablet layouts (mobile-app-graph; mobile addendum 3.1, 3.2 and 9). Layout keys on width,
// target size on width or a coarse pointer. In the phone layout (720 px and narrower) the controls fold
// into one "View options" disclosure (the shared .view-options classes of globals.css; from 721 px it is
// drawn inline as the bar it was), and a List / Map switch (the `pane` URL parameter the page checks,
// list by default) shows one pane at a time: the list, with no inner scroll, its first 50 matches and
// "Show 50 more", and a selected row's details inline under it; or the map, at most
// map_max_fraction_phone of the screen tall, with its toolbar (Explore map, Fit, zoom in, zoom out) and
// the details of a tapped node under it. The canvas is laid out when it is first shown, not while the
// List pane hides it. From 721 to 1100 px the list and the map sit in two columns with the details below.
// Explore map (`aria-pressed`) shows wherever the pointer is coarse, whatever the width: until it is
// pressed, Cytoscape's user panning and zooming are off and its touch handlers never see a touch, so a
// swipe that starts on the canvas moves the page. It ends on a second press, on Escape with focus in the
// map pane, on a pane switch or on leaving the page; it is never in the URL. Fit and zoom change the view
// at once: nothing here animates.
//
// Focus + neighbourhood: selecting a state (canvas tap, list click or Enter) dims every node outside its
// 1-hop (or 2-hop) in/out neighbourhood over ALL traversable edges, inferred ones included even while the
// toggle hides them. Escape clears the selection.
//
// CSP (SEC MAJ-1): canvas labels are drawn with fillText, and everything else is React text, so crawled
// text never becomes markup. Cytoscape styles are JSON passed to the library, and its DOM writes go
// through the CSSOM (allowed). Cytoscape would also insert one <style> element (".__________cytoscape_container
// { position: relative; }"), which the nonce CSP blocks; it skips that when an element with the id
// "__________cytoscape_stylesheet" exists, so this component renders an empty, hidden one and the rule
// lives in graph.css. The canvas wrapper exposes machine-readable data-* attributes (counts, line
// styles, selection, node positions in CSS px) that mirror what Cytoscape drew, for the e2e and tools.
import { useCallback, useEffect, useId, useMemo, useRef, useState, useTransition, type KeyboardEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { Core, ElementDefinition, StylesheetJson } from "cytoscape";
import type { Coverage, GraphNodeView, GraphPane, GraphViewModel } from "@/lib/graph-view";
import type { ColorGroup, GraphColoring, NodeMark } from "@/lib/graph-color";
import { graphQuery, isFiltered, keptNodes, NO_MATCH_TEXT, type GraphFilters as Filters, type GraphView } from "@/lib/graph-filter";
import { quintileBin, scoreStep, type Step } from "@/lib/scale";
import { SCOPE_LABEL, viewQuery, type Scope } from "@/lib/score-words";
import { CrawledLink } from "./CrawledLink";
import { GraphColorControls } from "./GraphColorControls";
import { GraphFilters } from "./GraphFilters";
import { Icon, type IconName } from "./Icon";
import { NoValue, PlainValue, RelativeMark, ScorePill, ScoreScale } from "./ScoreScale";
import { Explain } from "./Explain";
import { RouteGraph } from "./RouteGraph";
import { EXPLAIN } from "@/lib/explain";
import "./graph.css";

/**
 * Above these the canvas is not drawn (R20, perf audit): the list and details panel still work. Measured
 * on dragon (docs/runs/2026-11-23-flayr-graph-view.md): flayr's 115 states / 799 edges lay out in about
 * 1.7 s; synthetic graphs of 500 / 2,000 take about 13 s and 1,000 / 4,000 about 28 s, and 1,500 /
 * 6,000 does not finish within the timeout.
 *
 * t-047: MAX_EDGES counts the edges the layout uses (performed ones); inferred edges are left out of ELK's
 * input and still drawn. On flayr's desktop member 1,322 of 1,603 drawn edges are inferred, so the cap
 * that hit at about 380 states (audit B8) now hits after MAX_NODES. MAX_DRAWN_EDGES bounds what Cytoscape
 * holds in all (performed plus inferred; flayr's density gives about 10,500 at MAX_NODES).
 */
export const MAX_NODES = 1000;
export const MAX_EDGES = 4000;
export const MAX_DRAWN_EDGES = 16_000;
/** A layout still running after this is stopped and the canvas is not drawn. */
export const LAYOUT_TIMEOUT_MS = 60_000;

/** "idle": not laid out yet, because the List pane hides the canvas in the phone layout. */
type Phase = "idle" | "layout" | "ready" | "too-large" | "timeout" | "failed";
type Hops = 1 | 2;

interface Probe {
  stateNodes: number;
  routeNodes: number;
  edges: number;
  visibleEdges: number;
  visibleInferred: number;
  performedLine: string;
  inferredLine: string;
  dimmed: number;
  positions: string;
  visibleStates: number;
  /** [state id, fill, outline style, visible] per state node, as Cytoscape computed them. */
  fills: string;
  /** The hub node's state id and outline style, as Cytoscape computed them ("" with no hub). */
  hub: string;
}

const STEPS: readonly Step[] = [1, 2, 3, 4, 5];
/** Every fill class a state node can carry (one at a time). */
const FILL_CLASSES = [...STEPS.map((s) => `fill-r${s}`), ...STEPS.map((s) => `fill-s${s}`), "fill-none"].join(" ");

/** The fill class of a mark: the relative quintile, the score step, or "no value". A plain value (no quantile) has none. */
function fillClass(m: NodeMark | null): string | null {
  if (!m) return null;
  if (m.kind === "relative") return `fill-r${quintileBin(m.quantile)}`;
  if (m.kind === "score") return `fill-s${scoreStep(m.score)}`;
  if (m.kind === "none") return "fill-none";
  return null;
}

/** The canvas label: "hub · " for the hub, then the value (or "–" for no value) before the state's short name while a colour is chosen. */
function nodeLabel(n: GraphNodeView, m: NodeMark | null, hub = false): string {
  const base = `${hub ? "hub · " : ""}${shortLabel(n.title || n.route || n.id)}`;
  if (!m) return base;
  const v = m.kind === "none" ? "–" : m.kind === "relative" ? `Q${quintileBin(m.quantile)} ${m.short}` : m.short;
  return `${v} · ${base}`;
}

/** A node's coloured-by value as text with its mark (the list row and the details panel; rule (a)). */
export function MarkValue({ mark }: { mark: NodeMark }) {
  const whole = mark.kind !== "none" && mark.whole ? <span className="tag">whole</span> : null;
  return (
    <span className="graph-mark" data-mark={mark.kind}>
      {mark.kind === "relative" && <RelativeMark quantile={mark.quantile}>{mark.text}</RelativeMark>}
      {mark.kind === "score" && (
        <>
          {mark.raw && <PlainValue>{mark.raw}</PlainValue>} <ScorePill score={mark.score} />
          {mark.note && <span className="cell-note"> {mark.note}</span>}
        </>
      )}
      {mark.kind === "plain" && <PlainValue>{mark.text}</PlainValue>}
      {mark.kind === "none" && <NoValue>{mark.text}</NoValue>}
      {whole && <> {whole}</>}
    </span>
  );
}

const COVERAGE_ICON: Record<Coverage, IconName> = { complete: "circle-filled", partial: "circle-half", unexplored: "circle" };
const fmt = (n: number): string => n.toLocaleString("en-US");
const count = (n: number, one: string, many = `${one}s`): string => `${fmt(n)} ${n === 1 ? one : many}`;
const shortLabel = (s: string, max = 28): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

function CoverageWord({ coverage }: { coverage: Coverage }) {
  return (
    <span className="coverage-label" data-coverage={coverage}>
      <Icon name={COVERAGE_ICON[coverage]} size={12} />
      {coverage}
    </span>
  );
}

/** The canvas colours, read from the page's CSS custom properties (light or dark). */
function themeOf(el: Element) {
  const cs = getComputedStyle(el);
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  return {
    ink: v("--ink", "#1e2225"),
    inkSoft: v("--steel-text", "#5a636c"),
    paper: v("--paper", "#eaecec"),
    raised: v("--paper-raised", "#f4f5f5"),
    hair: v("--hair", "#c7cdd0"),
    steel: v("--steel", "#6b7580"),
    brass: v("--brass", "#a8783a"),
    fill: v("--graph-node-fill", "#dfe3e5"),
    performed: v("--graph-edge-performed", "#0072b2"),
    inferred: v("--graph-edge-inferred", "#d55e00"),
    font: v("--font-body", "sans-serif"),
    // The two palettes (rule (a)): the globals.css tokens only; with none set, the neutral fill.
    relative: STEPS.map((s) => v(`--relative-q${s}`, v("--graph-node-fill", "#dfe3e5"))),
    score: STEPS.map((s) => v(`--score-${s}`, v("--graph-node-fill", "#dfe3e5"))),
  };
}

function graphStyle(t: ReturnType<typeof themeOf>): StylesheetJson {
  return [
    {
      selector: "node.state",
      style: {
        shape: "ellipse",
        width: 28,
        height: 28,
        "background-color": t.fill,
        "border-width": 2,
        "border-color": t.ink,
        "border-style": "solid",
        label: "data(label)",
        "font-family": t.font,
        "font-size": 10,
        color: t.ink,
        "text-valign": "bottom",
        "text-halign": "center",
        "text-margin-y": 4,
        "text-wrap": "ellipsis",
        "text-max-width": "110px",
        "min-zoomed-font-size": 7,
      },
    },
    { selector: "node.start", style: { shape: "diamond", width: 34, height: 34 } },
    { selector: "node.dead-end", style: { shape: "octagon" } },
    { selector: "node.cov-partial", style: { "border-style": "dashed" } },
    { selector: "node.cov-unexplored", style: { "border-style": "dotted", "border-width": 3 } },
    {
      selector: "node.route",
      style: {
        shape: "rectangle",
        "background-color": t.raised,
        "background-opacity": 1,
        "border-width": 1,
        "border-color": t.steel,
        "border-style": "solid",
        label: "data(label)",
        "font-family": t.font,
        "font-size": 10,
        color: t.inkSoft,
        "text-valign": "top",
        "text-halign": "center",
        "text-margin-y": -4,
        "text-wrap": "ellipsis",
        "text-max-width": "220px",
        "min-zoomed-font-size": 7,
        padding: "12px",
      },
    },
    {
      selector: "edge",
      style: {
        width: 1.5,
        "curve-style": "bezier",
        "line-color": t.performed,
        "line-style": "solid",
        "target-arrow-shape": "triangle",
        "target-arrow-color": t.performed,
        "arrow-scale": 0.8,
      },
    },
    // Fills (ui-graph-color-filter), before the focus rules so the dimmed and selected outlines win.
    ...STEPS.map((s) => ({ selector: `node.state.fill-r${s}`, style: { "background-color": t.relative[s - 1] } })),
    ...STEPS.map((s) => ({ selector: `node.state.fill-s${s}`, style: { "background-color": t.score[s - 1] } })),
    { selector: "node.state.fill-none", style: { "background-color": t.fill, "outline-width": 2, "outline-style": "dotted", "outline-color": t.ink, "outline-offset": 3 } },
    { selector: ".filtered", style: { display: "none" } },
    // The hub: a double ring and "hub ·" in its label (shape and text, never colour or dash alone).
    { selector: "node.state.hub", style: { "outline-width": 6, "outline-style": "double", "outline-color": t.ink, "outline-offset": 4, "font-weight": "bold" } },
    { selector: "edge.inferred", style: { "line-style": "dashed", "line-dash-pattern": [6, 4], "line-color": t.inferred, "target-arrow-color": t.inferred } },
    { selector: "node.state.dimmed", style: { opacity: 0.3, "outline-width": 2, "outline-style": "dashed", "outline-color": t.steel, "outline-offset": 3 } },
    { selector: "node.route.dimmed", style: { opacity: 0.45 } },
    { selector: "edge.dimmed", style: { opacity: 0.12 } },
    { selector: "node.state.selected", style: { "outline-width": 3, "outline-style": "solid", "outline-color": t.brass, "outline-offset": 3, "border-width": 3 } },
  ];
}

function probeOf(cy: Core): Probe {
  // A class change marks an element's style dirty and Cytoscape recomputes it lazily (the renderer does so
  // on its next frame), while visible() reads a per-element cache that only a recomputed style clears.
  // Reading each element's display first applies any pending style, so the counts below are current.
  cy.elements().forEach((e) => void e.style("display"));
  const states = cy.nodes(".state");
  const lines = (sel: string) => [...new Set(cy.edges(sel).map((e) => String(e.style("line-style"))))].sort().join(" ");
  // Rendered positions are CSS px from the canvas's top-left corner.
  const positions = states.map((n) => {
    const p = n.renderedPosition();
    return [String(n.data("sid")), Math.round(p.x), Math.round(p.y)];
  });
  return {
    stateNodes: states.length,
    routeNodes: cy.nodes(".route").length,
    edges: cy.edges().length,
    visibleEdges: cy.edges(":visible").length,
    visibleInferred: cy.edges(".inferred:visible").length,
    performedLine: lines(".performed"),
    inferredLine: lines(".inferred"),
    dimmed: states.filter(".dimmed").length,
    positions: JSON.stringify(positions),
    visibleStates: states.filter(":visible").length,
    fills: JSON.stringify(states.map((n) => [String(n.data("sid")), String(n.style("background-color")), String(n.style("outline-style")), n.visible()])),
    hub: states.filter(".hub").map((n) => `${String(n.data("sid"))} ${String(n.style("outline-style"))} ${String(n.data("label"))}`).join(","),
  };
}

/** The colour controls' data from the server page (ui/lib/graph-color.ts colorGroups, curvesParam, selectedCurves). */
export interface GraphColorProps {
  groups: ColorGroup[];
  /** What the curves selector shows: the graded version, or "none". */
  selectedCurves: string;
  curvesOptions: { name: string; current: boolean }[];
  /** Why colour cannot be chosen, or null. */
  disabledNote: string | null;
}

const NEUTRAL: GraphColoring = { color: "", label: "", leaf: false, marks: null, quantiles: null, legend: { relativeOver: null, noRelative: "", curves: null } };
const NO_COLOR: GraphColorProps = { groups: [], selectedCurves: "none", curvesOptions: [], disabledNote: "Not measured yet." };
const DEFAULT_VIEW: GraphView = { color: "", scope: "fold", curves: "current", cov: "all", prefix: "", band: "all" };

/** The phone layout and the target-size pointer rule (mobile addendum 1.1, 1.2), as media queries. */
const PHONE_LAYOUT = "(max-width: 720px)";
const COARSE = "(pointer: coarse)";
/** How many rows the phone layout's list shows at first and adds per "Show more" (addendum 3.1). */
export const LIST_STEP = 50;
/** One zoom button press: this factor in or out, about the canvas's centre. */
const ZOOM_STEP = 1.25;
const EXPLORE_OFF = "Pan and zoom are off. Press Explore map to move the map.";
const EXPLORE_ON = "Pan and zoom are on. Press Explore map or Escape to stop.";

/** Whether a media query matches, kept current; false on the server and before hydration. */
function useMedia(query: string): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const upd = () => setOn(mq.matches);
    upd();
    mq.addEventListener("change", upd);
    return () => mq.removeEventListener("change", upd);
  }, [query]);
  return on;
}

export function AppGraph({
  snapshotId, model, coloring = NEUTRAL, colorProps = NO_COLOR, view = DEFAULT_VIEW, prefixes = [], hub = null, reached = null,
  pane = "list", identity = null, phoneVerdict = null,
}: {
  /** The checked `pane` parameter (phone layout only). */
  pane?: GraphPane;
  /** The page's identity line (set · role · member · snapshot id), first in View options. */
  identity?: ReactNode;
  /** The verdict, drawn at the top of the List pane in the phone layout (the page draws it above from 721 px). */
  phoneVerdict?: ReactNode;
  /** The hub's node index (lib/verdicts.ts hotspots), or null. */
  hub?: number | null;
  /** The most reached state's node index, or null. */
  reached?: number | null;
  snapshotId: string;
  model: GraphViewModel;
  /** The marks of the chosen colour (server: graphColoring). */
  coloring?: GraphColoring;
  colorProps?: GraphColorProps;
  /** The checked URL state the page was rendered with. */
  view?: GraphView;
  /** The graph's route prefixes (routePrefixes), the prefix filter's allowlist. */
  prefixes?: string[];
}) {
  const { nodes, routes, edges } = model;
  const uid = useId();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  // Colour, scope and curves as last chosen here (the server's values once its render lands).
  const [cv, setCv] = useState({ color: view.color, scope: view.scope, curves: view.curves, shown: colorProps.selectedCurves });
  useEffect(() => {
    setCv({ color: view.color, scope: view.scope, curves: view.curves, shown: colorProps.selectedCurves });
  }, [view.color, view.scope, view.curves, colorProps.selectedCurves]);
  const [filters, setFilters] = useState<Filters>({ cov: view.cov, prefix: view.prefix, band: view.band });
  /** The band applies only while the colour is a leaf with quantiles. */
  const bandNote = coloring.quantiles
    ? null
    : coloring.leaf
      ? "No within-set quantiles for this snapshot, so there is no band to filter by."
      : "Colour by a raw leaf to filter by its quantile band.";
  const effective: Filters = bandNote ? { ...filters, band: "all" } : filters;
  const kept = useMemo(() => keptNodes(nodes, coloring.quantiles, effective), [nodes, coloring.quantiles, effective.cov, effective.prefix, effective.band]); // eslint-disable-line react-hooks/exhaustive-deps
  const keptSet = useMemo(() => new Set(kept), [kept]);
  const keptRef = useRef(keptSet);
  keptRef.current = keptSet;
  const marks = coloring.marks;

  /** The Nodes choice once made here (or given in the URL); null leaves it to the width. */
  const nodesChoice = useRef<"states" | "routes" | null>(view.nodes ?? null);
  /** The URL of a view: this page with its checked parameters (defaults left out). */
  const urlOf = (v: GraphView, p: GraphPane = pane): string => {
    const q = graphQuery(v, viewQuery(v.scope, v.curves));
    // `pane` is left out at its default (list), like every other parameter.
    return `/graph/${encodeURIComponent(snapshotId)}${p === "map" ? `${q}${q ? "&" : "?"}pane=map` : q}`;
  };
  const currentView = (over: Partial<GraphView> = {}): GraphView => ({ color: cv.color, scope: cv.scope, curves: cv.curves, ...filters, nodes: nodesChoice.current, ...over });
  const changeColor = (patch: { color?: string; scope?: Scope; curves?: string }) => {
    const next = { ...cv, ...patch, shown: patch.curves ?? cv.shown };
    setCv(next);
    // A colour that is not a leaf has no band: drop it from the URL too.
    const leafColor = !!next.color && !next.color.startsWith("family:") && next.color !== "complexity";
    const f = leafColor ? filters : { ...filters, band: "all" as const };
    if (!leafColor) setFilters(f);
    startTransition(() => router.replace(urlOf({ color: next.color, scope: next.scope, curves: next.curves, ...f, nodes: nodesChoice.current }), { scroll: false }));
  };
  const changeFilters = (patch: Partial<Filters>) => {
    const f = { ...filters, ...patch };
    setFilters(f);
    // While a colour, scope or curves navigation is in flight the URL is left alone: Next treats a
    // history.replaceState() as a navigation of its own and would drop the pending one (and with it the
    // new colour). The effect below writes the URL once that navigation settles.
    if (!pending) window.history.replaceState(null, "", urlOf(currentView(f)));
  };
  // A filter changed while a colour, scope or curves navigation was in flight is already applied here,
  // but that navigation lands on the URL it was started with (the old filters). When it settles, the URL
  // is written again from the current colour and filter state, so a reload or a shared link keeps both.
  const wasPending = useRef(false);
  useEffect(() => {
    if (wasPending.current && !pending) {
      const url = urlOf(currentView());
      if (`${window.location.pathname}${window.location.search}` !== url) window.history.replaceState(null, "", url);
    }
    wasPending.current = pending;
  }, [pending]); // eslint-disable-line react-hooks/exhaustive-deps
  const searchId = `${uid}-search`;
  const containerRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  const itemRefs = useRef(new Map<number, HTMLButtonElement>());
  const centerNext = useRef(false);

  const layoutEdges = useMemo(() => edges.filter((e) => e.kind !== "inferred").length, [edges]);
  const tooLarge = nodes.length > MAX_NODES || layoutEdges > MAX_EDGES || edges.length > MAX_DRAWN_EDGES;
  const [phase, setPhase] = useState<Phase>(tooLarge ? "too-large" : "idle");
  const narrow = useMedia(PHONE_LAYOUT);
  const coarse = useMedia(COARSE);
  /** The phone layout's List pane: the canvas is hidden, details show inline, the list is bounded. */
  const listPane = narrow && pane === "list";
  // The canvas is laid out once it is first shown (app-graph.phone.layout-on-show); then it stays.
  const [mapShown, setMapShown] = useState(false);
  useEffect(() => {
    if (pane !== "list") {
      setMapShown(true);
      return;
    }
    const mq = window.matchMedia(PHONE_LAYOUT);
    const upd = () => {
      if (!mq.matches) setMapShown(true);
    };
    upd();
    mq.addEventListener("change", upd);
    return () => mq.removeEventListener("change", upd);
  }, [pane]);
  /** Explore map (coarse pointer only): pan and zoom are off until it is pressed. */
  const [explore, setExplore] = useState(false);
  const gated = coarse && !explore;
  /** Cytoscape's user pan and zoom as last set (the data-user-pan probe), null before the canvas is ready. */
  const [userPan, setUserPan] = useState<boolean | null>(null);
  const gatedRef = useRef(gated);
  gatedRef.current = gated;
  const [limit, setLimit] = useState(LIST_STEP);
  const focusAfterMore = useRef<number | null>(null);
  const [timing, setTiming] = useState<{ layoutMs: number; interactiveMs: number } | null>(null);
  const [probe, setProbe] = useState<Probe | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const selectedRef = useRef<number | null>(null);
  selectedRef.current = selected;
  const detailsRef = useRef<HTMLElement>(null);
  const inlineRef = useRef<HTMLLIElement>(null);
  const mapPaneRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [hops, setHops] = useState<Hops>(1);
  // CHANGED in pass 2: performed edges only until the person asks for the inferred ones.
  const [showInferred, setShowInferred] = useState(false);
  const showInferredRef = useRef(false);
  // The Routes graph (option B's route structure): the phone's default, an Explore option elsewhere. Pass 3:
  // the choice is kept in the URL (`?nodes=`); with none, the width decides.
  // mobile-app-graph: the phone's Map pane opens on the state canvas (addendum 3.1), so the width no longer
  // picks the Routes graph; it shows when chosen.
  const [routesView, setRoutesViewState] = useState(view.nodes === "routes");
  const setRoutesView = (on: boolean) => {
    setRoutesViewState(on);
    nodesChoice.current = on ? "routes" : "states";
    if (!pending) window.history.replaceState(null, "", urlOf(currentView()));
  };
  // Explore opens by itself when the URL carries a colour, a scope or a filter, so a shared link shows its settings.
  const [exploreOpen] = useState(view.color !== "" || view.scope !== "fold" || isFiltered(view) || Boolean(view.nodes));
  showInferredRef.current = showInferred;
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  // Undirected adjacency over every traversable edge (inferred included, whatever the toggle says).
  const adjacency = useMemo(() => {
    const a = nodes.map(() => new Set<number>());
    for (const e of edges) {
      a[e.from].add(e.to);
      a[e.to].add(e.from);
    }
    return a.map((s) => [...s]);
  }, [nodes, edges]);
  const degree = useMemo(() => {
    const out = nodes.map(() => new Set<number>());
    const inn = nodes.map(() => new Set<number>());
    for (const e of edges) {
      out[e.from].add(e.to);
      inn[e.to].add(e.from);
    }
    return nodes.map((_, i) => ({ out: out[i].size, in: inn[i].size }));
  }, [nodes, edges]);
  const hood = useMemo(() => {
    if (selected === null) return null;
    const inside = new Set<number>([selected]);
    let frontier = [selected];
    for (let h = 0; h < hops; h++) {
      const next: number[] = [];
      for (const v of frontier) {
        for (const w of adjacency[v]) {
          if (inside.has(w)) continue;
          inside.add(w);
          next.push(w);
        }
      }
      frontier = next;
    }
    return inside;
  }, [selected, hops, adjacency]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return kept;
    return kept.filter((i) => nodes[i].route.toLowerCase().includes(q) || nodes[i].title.toLowerCase().includes(q));
  }, [nodes, kept, query]);
  // The phone layout's list shows the first `limit` matches (addendum 3.1); a new search or filter starts again at 50.
  useEffect(() => setLimit(LIST_STEP), [query, kept]);
  const shown = useMemo(() => (narrow ? filtered.slice(0, limit) : filtered), [narrow, filtered, limit]);
  const activeIndex = shown.includes(active) ? active : shown[0] ?? -1;

  const refreshProbe = useCallback(() => {
    const cy = cyRef.current;
    if (cy) setProbe(probeOf(cy));
  }, []);

  // The layout runs once per graph structure: a new props object with the same states and edges (after a
  // colour, scope or curves change) keeps the canvas and its positions.
  const layoutKey = useMemo(
    () => `${nodes.map((n) => `${n.id}@${n.routeId}`).join(",")}|${routes.join("\u0000")}|${edges.map((e) => `${e.from}>${e.to}:${e.kind}`).join(",")}`,
    [nodes, routes, edges],
  );
  const modelRef = useRef(model);
  modelRef.current = model;
  const hubRef = useRef(hub);
  hubRef.current = hub;
  const layoutKeyRef = useRef(layoutKey);
  layoutKeyRef.current = layoutKey;
  /** Worker layouts this mount really ran (a visit served from the position cache runs none). */
  const layoutRuns = useRef(0);
  const [cacheState, setCacheState] = useState<"hit" | "miss" | "stored" | "off" | null>(null);
  const [recolorMs, setRecolorMs] = useState<number | null>(null);
  const [filterMs, setFilterMs] = useState<number | null>(null);

  // ---- layout in the worker, then the canvas ----
  useEffect(() => {
    const { nodes, routes, edges } = modelRef.current;
    if (tooLarge || nodes.length === 0 || !mapShown) return;
    const container = containerRef.current;
    if (!container) return;
    const ac = new AbortController();
    let cy: Core | null = null;
    let viewportTimer: ReturnType<typeof setTimeout> | undefined;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    // A new stylesheet on a colour-scheme change; the inferred-edge bypass is applied again after it.
    const onScheme = () => {
      if (!cy) return;
      cy.style(graphStyle(themeOf(container)));
      cy.edges(".inferred").style("display", showInferredRef.current ? "element" : "none");
    };
    (async () => {
      const [{ default: cytoscape }, { layoutInWorker, layoutCacheKey, readCachedPositions, writeCachedPositions }] = await Promise.all([
        import("cytoscape"),
        import("@/lib/graph-layout"),
      ]);
      setPhase("layout");
      // The position cache first (t-047): stored positions for exactly these nodes skip the worker.
      const t0 = performance.now();
      const key = await layoutCacheKey(layoutKeyRef.current);
      const cached = key ? await readCachedPositions(key, nodes.length) : null;
      if (ac.signal.aborted) return;
      let laid: { positions: { x: number; y: number }[]; ms: number };
      if (cached) {
        laid = { positions: cached, ms: performance.now() - t0 };
        setCacheState("hit");
      } else {
        layoutRuns.current += 1;
        // Inferred edges are drawn but do not shape the layout (t-047).
        const layoutInput = edges.filter((e) => e.kind !== "inferred").map((e) => [e.from, e.to] as const);
        laid = await layoutInWorker({ nodeRoute: nodes.map((n) => n.routeId), routes: routes.length, edges: layoutInput }, { timeoutMs: LAYOUT_TIMEOUT_MS, signal: ac.signal });
        if (ac.signal.aborted) return;
        setCacheState(key ? "miss" : "off");
        if (key) {
          void writeCachedPositions(key, laid.positions).then((ok) => {
            if (!ac.signal.aborted) setCacheState(ok ? "stored" : "off");
          });
        }
      }
      const elements: ElementDefinition[] = [
        ...routes.map((r, i) => ({ group: "nodes" as const, data: { id: `r${i}`, label: r || "(no route)" }, classes: "route" })),
        ...nodes.map((n, i) => ({
          group: "nodes" as const,
          data: { id: `n${i}`, parent: `r${n.routeId}`, i, sid: n.id, label: nodeLabel(n, null, i === hubRef.current) },
          classes: ["state", n.start ? "start" : n.deadEnd ? "dead-end" : "", `cov-${n.coverage}`, keptRef.current.has(i) ? "" : "filtered", i === hubRef.current ? "hub" : ""]
            .filter(Boolean)
            .join(" "),
          position: laid.positions[i],
        })),
        ...edges.map((e, k) => ({ group: "edges" as const, data: { id: `e${k}`, source: `n${e.from}`, target: `n${e.to}` }, classes: e.kind })),
      ];
      cy = cytoscape({
        container,
        elements,
        style: graphStyle(themeOf(container)),
        layout: { name: "preset", fit: true, padding: 24 },
        minZoom: 0.05,
        maxZoom: 4,
        autounselectify: true,
        autoungrabify: true,
        boxSelectionEnabled: false,
        hideEdgesOnViewport: edges.length > 2000,
        // Explore map: with a coarse pointer, pan and zoom start off (the effect below keeps them in step).
        userPanningEnabled: !gatedRef.current,
        userZoomingEnabled: !gatedRef.current,
      });
      cyRef.current = cy;
      cy.on("tap", "node.state", (ev) => {
        const i = Number(ev.target.data("i"));
        if (Number.isInteger(i)) setSelected(i);
      });
      cy.on("viewport", () => {
        clearTimeout(viewportTimer);
        viewportTimer = setTimeout(refreshProbe, 120);
      });
      media.addEventListener("change", onScheme);
      setTiming({ layoutMs: laid.ms, interactiveMs: performance.now() });
      setPhase("ready");
    })().catch((err: unknown) => {
      if (ac.signal.aborted) return;
      setPhase(err instanceof DOMException && err.name === "TimeoutError" ? "timeout" : "failed");
    });
    return () => {
      ac.abort();
      clearTimeout(viewportTimer);
      media.removeEventListener("change", onScheme);
      cy?.destroy();
      cyRef.current = null;
    };
    // modelRef holds the graph of `layoutKey`; the effect must not re-run for a new props object.
  }, [layoutKey, tooLarge, refreshProbe, mapShown]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Explore map: user pan and zoom follow the gate (Cytoscape's API only, no style write) ----
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || phase !== "ready") return;
    cy.userPanningEnabled(!gated);
    cy.userZoomingEnabled(!gated);
    setUserPan(cy.userPanningEnabled() && cy.userZoomingEnabled());
  }, [gated, phase]);
  // While gated, a touch never reaches Cytoscape (it binds touchstart on the container and cancels the
  // moves of a drag that starts on a node), so the browser scrolls the page. A tap still selects: the
  // browser's compatibility mouse events reach Cytoscape as a click.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const stop = (e: TouchEvent) => {
      if (gatedRef.current) e.stopPropagation();
    };
    el.addEventListener("touchstart", stop, { capture: true, passive: true });
    return () => el.removeEventListener("touchstart", stop, { capture: true });
  }, []);

  // ---- recolour in place: one class and one label per state node ----
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || phase !== "ready") return;
    const t0 = performance.now();
    const ns = modelRef.current.nodes;
    cy.batch(() => {
      cy.nodes(".state").forEach((n) => {
        const i = Number(n.data("i"));
        const m = marks?.[i] ?? null;
        const cls = fillClass(m);
        n.removeClass(FILL_CLASSES);
        if (cls) n.addClass(cls);
        if (ns[i]) n.data("label", nodeLabel(ns[i], m, i === hubRef.current));
      });
    });
    setRecolorMs(performance.now() - t0);
    refreshProbe();
  }, [marks, phase, refreshProbe]);

  // ---- filters: hide the dropped states (their edges go with them) and empty route boxes ----
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || phase !== "ready") return;
    const t0 = performance.now();
    cy.batch(() => {
      cy.nodes(".state").forEach((n) => {
        n.toggleClass("filtered", !keptSet.has(Number(n.data("i"))));
      });
      cy.nodes(".route").forEach((r) => {
        r.toggleClass("filtered", r.children(".state").filter((c) => !c.hasClass("filtered")).length === 0);
      });
    });
    setFilterMs(performance.now() - t0);
    refreshProbe();
  }, [keptSet, phase, refreshProbe]);

  // A selected state that a filter hides is no longer selected.
  useEffect(() => {
    if (selected !== null && !keptSet.has(selected)) setSelected(null);
  }, [keptSet, selected]);

  // ---- focus + neighbourhood on the canvas ----
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || phase !== "ready") return;
    cy.batch(() => {
      cy.elements().removeClass("dimmed selected");
      if (selected === null || hood === null) return;
      cy.nodes(".state").forEach((n) => {
        const i = Number(n.data("i"));
        if (!hood.has(i) && keptSet.has(i)) n.addClass("dimmed");
      });
      cy.edges().forEach((e) => {
        if (e.source().hasClass("dimmed") || e.target().hasClass("dimmed")) e.addClass("dimmed");
      });
      cy.nodes(".route").forEach((r) => {
        if (r.children(":not(.dimmed)").length === 0) r.addClass("dimmed");
      });
      cy.getElementById(`n${selected}`).addClass("selected");
    });
    if (selected !== null && centerNext.current) cy.center(cy.getElementById(`n${selected}`));
    centerNext.current = false;
    refreshProbe();
  }, [selected, hood, keptSet, phase, refreshProbe]);

  // ---- inferred-edge toggle ----
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || phase !== "ready") return;
    // A style bypass, not a class: it applies at once, so the probe below reads the new visibility.
    cy.edges(".inferred").style("display", showInferred ? "element" : "none");
    refreshProbe();
  }, [showInferred, phase, refreshProbe]);

  // ---- back from the Routes graph: the canvas was hidden, so it takes its size again ----
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || phase !== "ready" || routesView) return;
    cy.resize();
    cy.fit(undefined, 24);
    refreshProbe();
  }, [routesView, phase, refreshProbe]);

  // ---- Escape clears the selection, wherever focus is ----
  // The details panel's content goes with the selection, so when focus was inside it (on "Open state"
  // or a URL), it moves to the cleared state's list row, or to the search field when a search hides
  // that row, instead of falling back to the page body.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Escape with focus in the map pane ends Explore mode (addendum 3.1, app-graph.phone.explore-ends).
      if (mapPaneRef.current?.contains(document.activeElement)) setExplore(false);
      const prev = selectedRef.current;
      const inDetails =
        prev !== null && (!!detailsRef.current?.contains(document.activeElement) || !!inlineRef.current?.contains(document.activeElement) || itemRefs.current.get(prev) === document.activeElement);
      setSelected(null);
      if (!inDetails) return;
      const row = itemRefs.current.get(prev);
      if (row) {
        setActive(prev);
        row.focus();
      } else {
        searchRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // Keep the selected state's list row in view when the canvas selects it.
  useEffect(() => {
    if (selected !== null) itemRefs.current.get(selected)?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const selectFromList = (i: number) => {
    centerNext.current = true;
    setActive(i);
    setSelected(i);
  };
  const focusItem = (pos: number) => {
    const i = shown[Math.max(0, Math.min(shown.length - 1, pos))];
    if (i === undefined) return;
    setActive(i);
    itemRefs.current.get(i)?.focus();
  };
  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && shown.length > 0) {
      e.preventDefault();
      selectFromList(shown[0]);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      focusItem(0);
    }
  };
  const onItemKey = (e: KeyboardEvent<HTMLButtonElement>, pos: number) => {
    const to = e.key === "ArrowDown" ? pos + 1 : e.key === "ArrowUp" ? pos - 1 : e.key === "Home" ? 0 : e.key === "End" ? shown.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    focusItem(to);
  };
  const fit = () => {
    cyRef.current?.fit(undefined, 24);
    refreshProbe();
  };
  /** Zoom in (factor > 1) or out about the canvas's centre, at once (no animation). */
  const zoomBy = (factor: number) => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.zoom({ level: Math.min(cy.maxZoom(), Math.max(cy.minZoom(), cy.zoom() * factor)), renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
    refreshProbe();
  };
  const showMore = () => {
    focusAfterMore.current = limit;
    setLimit(limit + LIST_STEP);
  };
  // "Show more" keeps focus on the first new row.
  useEffect(() => {
    const at = focusAfterMore.current;
    if (at === null) return;
    focusAfterMore.current = null;
    const i = shown[at];
    if (i === undefined) return;
    setActive(i);
    itemRefs.current.get(i)?.focus();
  }, [shown]);

  const sel = selected !== null ? nodes[selected] : null;
  const hubNode = hub !== null ? nodes[hub] ?? null : null;
  const reachedNode = reached !== null ? nodes[reached] ?? null : null;
  const partialCount = nodes.filter((n) => n.coverage === "partial").length;
  const inferredCount = edges.filter((e) => e.kind === "inferred").length;
  const status =
    phase === "too-large"
      ? `This graph is too large to draw here: ${count(nodes.length, "state")} and ${count(edges.length, "edge")} (the canvas draws at most ${fmt(MAX_NODES)} states, ${fmt(MAX_EDGES)} performed edges and ${fmt(MAX_DRAWN_EDGES)} edges in all). The state list and details still work.`
      : phase === "timeout"
        ? `The layout did not finish within ${LAYOUT_TIMEOUT_MS / 1000} s, so the graph is not drawn. The state list and details still work.`
        : phase === "failed"
          ? "Could not lay out this graph, so it is not drawn. The state list and details still work."
          : phase === "layout" || phase === "idle"
            ? `Laying out ${count(nodes.length, "state")}…`
            : cacheState === "hit"
              ? `Laid out ${count(nodes.length, "state")} from the layout this browser saved earlier.`
              : `Laid out ${count(nodes.length, "state")} in ${((timing?.layoutMs ?? 0) / 1000).toFixed(1)} s.`;
  // The closed View options' summary (addendum 1.7, 3.1): colour, scope and "showing k of n", as plain text.
  const colorWord = colorProps.disabledNote === null ? (coloring.marks ? coloring.label : "none") : colorProps.disabledNote.startsWith("Not measured") ? "not measured" : "off";
  const optionsSummary = `Colour by: ${colorWord} · ${SCOPE_LABEL[cv.scope]} · showing ${fmt(kept.length)} of ${fmt(nodes.length)}`;
  const more = filtered.length - shown.length;
  // The List / Map switch's links keep every other parameter (the current colour, scope, curves and filters).
  const paneHref = (p: GraphPane) => urlOf(currentView(), p);

  /** The selected state's details: in the side panel, or inline under its row in the phone layout's List pane. */
  const detailsBody = (s: GraphNodeView, si: number) => (
    <>
      <p className="graph-details-title" data-details-title>
        <span className="mono">{s.route || "(no route)"}</span> · {s.title || "(no title)"}
      </p>
      <dl className="graph-facts">
        <dt>Route</dt>
        <dd data-fact="route">{s.route || "(no route)"}</dd>
        <dt>Title</dt>
        <dd data-fact="title">{s.title || "(no title)"}</dd>
        <dt>Discovery depth</dt>
        <dd data-fact="depth">{s.depth ?? "—"}</dd>
        <dt>Coverage</dt>
        <dd data-fact="coverage">
          <CoverageWord coverage={s.coverage} />
        </dd>
        <dt>Shape</dt>
        <dd data-fact="shape">
          {s.start ? "start (diamond)" : s.deadEnd ? "dead end (octagon)" : "other (ellipse)"}
          {si === hub && " · hub (double ring)"}
        </dd>
        {marks?.[si] && (
          <>
            <dt>Fill: {coloring.label}</dt>
            <dd data-fact="color">
              <MarkValue mark={marks[si]} />
            </dd>
          </>
        )}
        <dt>Links</dt>
        <dd data-fact="links">
          {count(degree[si].out, "state")} out · {count(degree[si].in, "state")} in
        </dd>
        <dt>URL</dt>
        <dd data-fact="url">
          <CrawledLink url={s.url} />
        </dd>
      </dl>
      <h3 className="section-heading">Blocked edges (not drawn)</h3>
      {s.blocked.length === 0 ? (
        <p className="muted" data-blocked-none>
          none
        </p>
      ) : (
        <ul className="graph-blocked" data-blocked>
          {s.blocked.map((b, k) => (
            <li key={k}>
              <span className="tag">{b.kind}</span> {b.label}
              {b.reason && <span className="muted"> · {b.reason}</span>}
              {b.targetUrl && (
                <>
                  {" "}
                  → <CrawledLink url={b.targetUrl} />
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <p>
        <a className="btn" href={`/snapshots/${encodeURIComponent(snapshotId)}/states/${encodeURIComponent(s.id)}`} data-open-state>
          Open state
        </a>
      </p>
    </>
  );

  return (
    <div className="graph-view" data-graph-view data-pane={pane}>
      {/* Stops Cytoscape inserting its own <style> element, which the nonce CSP would block (see above). */}
      <span hidden id="__________cytoscape_stylesheet" />
      {/* Pass 3: a bypass past the options and the hotspot chips to the drawing itself. */}
      <a className="skip-local" href={routesView ? "#route-graph" : "#graph-drawing"} data-skip-graph>
        Skip to graph
      </a>
      <section className="graph-controls context-bar panel" aria-label="Graph options">
        {/* Addendum 1.7: closed on a phone; from 721 px (where ::details-content is supported) drawn inline. */}
        <details className="view-options" data-view-options>
          <summary>
            <span className="view-options-label">View options</span>
            <span className="view-options-summary" data-view-summary>
              {optionsSummary}
            </span>
          </summary>
          <div className="view-options-body">
            {identity && (
              <p className="muted graph-identity" data-graph-identity>
                {identity}
              </p>
            )}
            {(hubNode || reachedNode || partialCount > 0) && (
              <div className="hotspots" role="group" aria-label="Hotspots" data-hotspots>
                {hubNode && hub !== null && (
                  <button type="button" className="btn btn-quiet hotspot" aria-pressed={selected === hub} onClick={() => selectFromList(hub)} data-hotspot="hub">
                    Hub: <span className="mono">{hubNode.route || "(no route)"}</span>
                    {hubNode.start && " start"}
                  </button>
                )}
                {reachedNode && reached !== null && reached !== hub && (
                  <button type="button" className="btn btn-quiet hotspot" aria-pressed={selected === reached} onClick={() => selectFromList(reached)} data-hotspot="reached">
                    Reached most: <span className="mono">{reachedNode.route || "(no route)"}</span>
                  </button>
                )}
                {partialCount > 0 && (
                  <button
                    type="button"
                    className="btn btn-quiet hotspot"
                    aria-pressed={filters.cov === "partial"}
                    onClick={() => changeFilters({ cov: filters.cov === "partial" ? "all" : "partial" })}
                    data-hotspot="partial"
                  >
                    Partial: {fmt(partialCount)}
                  </button>
                )}
              </div>
            )}
            <span className="graph-check-row">
              <label className="graph-check">
                <input type="checkbox" checked={showInferred} onChange={(e) => setShowInferred(e.target.checked)} data-inferred-toggle />
                Show inferred edges <span className="muted">({fmt(inferredCount)})</span>
              </label>
              <Explain e={EXPLAIN.inferred} />
            </span>
            <details className="graph-explore" open={exploreOpen || undefined} data-graph-explore>
              <summary>
                Explore <span className="muted">colour by, scope, curves, coverage, route prefix, band, 1 or 2 hops, routes graph</span>
              </summary>
              <div className="graph-explore-body">
                <GraphColorControls
                  groups={colorProps.groups}
                  color={cv.color}
                  scope={cv.scope}
                  curves={cv.shown}
                  curvesOptions={colorProps.curvesOptions}
                  disabledNote={colorProps.disabledNote}
                  pending={pending}
                  onChange={changeColor}
                />
                <GraphFilters filters={effective} prefixes={prefixes} bandNote={bandNote} kept={kept.length} total={nodes.length} onChange={changeFilters} />
                <fieldset className="graph-hops">
                  <legend>Neighbourhood</legend>
                  {([1, 2] as const).map((h) => (
                    <label key={h} className="graph-radio">
                      <input type="radio" name={`${uid}-hops`} value={h} checked={hops === h} onChange={() => setHops(h)} />
                      {h === 1 ? "1 hop" : "2 hops"}
                    </label>
                  ))}
                </fieldset>
                <fieldset className="graph-hops">
                  <legend>Nodes</legend>
                  <label className="graph-radio">
                    <input type="radio" name={`${uid}-nodes`} checked={!routesView} onChange={() => setRoutesView(false)} data-nodes="states" />
                    States graph
                  </label>
                  <label className="graph-radio">
                    <input type="radio" name={`${uid}-nodes`} checked={routesView} onChange={() => setRoutesView(true)} data-nodes="routes" />
                    Routes graph
                  </label>
                </fieldset>
              </div>
            </details>
          </div>
        </details>
      </section>

      {/* Addendum 3.1: the phone layout's List / Map switch; navigation, so a full render of the chosen pane. */}
      <nav className="graph-pane-switch" aria-label="Graph pane" data-pane-switch>
        {(["list", "map"] as const).map((p) => (
          <a key={p} className="tab" href={paneHref(p)} aria-current={pane === p ? "page" : undefined} data-pane-link={p}>
            {pane === p && <Icon name="check" size={14} />}
            {p === "list" ? "List" : "Map"}
          </a>
        ))}
      </nav>

      {routesView && <RouteGraph model={model} hub={hub} showInferred={showInferred} />}

      <div className="graph-columns">
        <section className="graph-list panel" aria-labelledby={`${uid}-list`}>
          {phoneVerdict && <div className="graph-verdict-narrow">{phoneVerdict}</div>}
          <h2 id={`${uid}-list`} className="section-heading">
            States <span className="count">({filtered.length === nodes.length ? fmt(nodes.length) : `${fmt(filtered.length)} of ${fmt(nodes.length)}`})</span>
          </h2>
          <label htmlFor={searchId} className="graph-search-label">
            Search by route or title
          </label>
          <input
            id={searchId}
            ref={searchRef}
            type="search"
            className="graph-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onSearchKey}
            aria-describedby={`${uid}-search-hint`}
            autoComplete="off"
            data-graph-search
          />
          <p id={`${uid}-search-hint`} className="muted">
            Enter selects the first match; arrow keys move through the list.
          </p>
          {kept.length === 0 ? (
            <div className="graph-no-match">
              <p className="empty" data-no-match>
                {NO_MATCH_TEXT}
              </p>
              {/* Addendum 3.1 (No match): Clear filters in the List pane, where the closed View options cannot reach. */}
              {narrow && (
                <button type="button" className="btn" onClick={() => changeFilters({ cov: "all", prefix: "", band: "all" })} data-clear-filters-list>
                  Clear filters
                </button>
              )}
            </div>
          ) : filtered.length === 0 ? (
            <p className="empty">No state matches this search.</p>
          ) : (
            <ul className="graph-items" aria-label="States" data-graph-list>
              {shown.map((i, pos) => {
                const n = nodes[i];
                const outside = hood !== null && !hood.has(i);
                return [
                  <li key={n.id}>
                    <button
                      type="button"
                      ref={(el) => {
                        if (el) itemRefs.current.set(i, el);
                        else itemRefs.current.delete(i);
                      }}
                      className={`graph-item${outside ? " outside" : ""}`}
                      tabIndex={i === activeIndex ? 0 : -1}
                      aria-current={selected === i ? "true" : undefined}
                      aria-expanded={listPane ? selected === i : undefined}
                      data-state-id={n.id}
                      data-outside={outside ? "true" : undefined}
                      onClick={() => selectFromList(i)}
                      onFocus={() => setActive(i)}
                      onKeyDown={(e) => onItemKey(e, pos)}
                    >
                      <span className="graph-item-route">{n.route || "(no route)"}</span>
                      <span className="graph-item-title">{n.title || "(no title)"}</span>
                      <span className="graph-item-tags">
                        {n.start && <span className="tag">start</span>}
                        {i === hub && <span className="tag" data-hub-tag>hub</span>}
                        {n.deadEnd && <span className="tag">dead end</span>}
                        <CoverageWord coverage={n.coverage} />
                        {outside && <span className="graph-outside-word">outside</span>}
                      </span>
                      {marks?.[i] && (
                        <span className="graph-item-value" data-item-value>
                          <MarkValue mark={marks[i]} />
                        </span>
                      )}
                    </button>
                  </li>,
                  listPane && selected === i && (
                    <li key={`${n.id}-details`} ref={inlineRef} className="graph-inline-details" aria-label={`Details of ${n.route || "(no route)"}`} data-inline-details>
                      {detailsBody(n, i)}
                    </li>
                  ),
                ];
              })}
            </ul>
          )}
          {narrow && more > 0 && (
            <button type="button" className="btn graph-more" onClick={showMore} data-show-more>
              {more > LIST_STEP ? `Show ${fmt(LIST_STEP)} more · ${fmt(more)} left` : `Show ${fmt(more)} more`}
            </button>
          )}
        </section>

        <div id="graph-drawing" ref={mapPaneRef} tabIndex={-1} className={routesView ? "graph-canvas-wrap graph-canvas-off" : "graph-canvas-wrap"} data-map-pane>
          <div className="graph-map-toolbar" role="group" aria-label="Map" data-map-toolbar>
            {coarse && (
              <button type="button" className="btn graph-explore-map" aria-pressed={explore} onClick={() => setExplore(!explore)} disabled={phase !== "ready"} data-explore-map>
                {explore && <Icon name="check" size={14} />}
                Explore map
              </button>
            )}
            <button type="button" className="btn" onClick={fit} disabled={phase !== "ready" || routesView}>
              Fit
            </button>
            <button type="button" className="btn" aria-label="Zoom in" onClick={() => zoomBy(ZOOM_STEP)} disabled={phase !== "ready" || routesView} data-zoom="in">
              +
            </button>
            <button type="button" className="btn" aria-label="Zoom out" onClick={() => zoomBy(1 / ZOOM_STEP)} disabled={phase !== "ready" || routesView} data-zoom="out">
              −
            </button>
          </div>
          <div
            ref={containerRef}
            className="graph-canvas"
            role="img"
            aria-label={
              phase === "ready" || phase === "layout" || phase === "idle"
                ? `App graph of ${count(nodes.length, "state")} in ${count(routes.length, "route")} and ${count(edges.length, "edge")}.${
                    kept.length < nodes.length ? ` Filters show ${fmt(kept.length)} of ${fmt(nodes.length)} states.` : ""
                  }${coloring.marks ? ` Nodes are filled by ${coloring.label}.` : ""} The state list holds the same states.`
                : "App graph not drawn. The state list holds every state."
            }
            data-graph-canvas
            data-layout={phase}
            data-layout-ms={timing ? Math.round(timing.layoutMs) : undefined}
            data-interactive-ms={timing ? Math.round(timing.interactiveMs) : undefined}
            data-state-nodes={probe?.stateNodes}
            data-route-nodes={probe?.routeNodes}
            data-edges={probe?.edges}
            data-visible-edges={probe?.visibleEdges}
            data-visible-inferred={probe?.visibleInferred}
            data-performed-line={probe?.performedLine}
            data-inferred-line={probe?.inferredLine}
            data-dimmed={probe?.dimmed}
            data-selected={sel?.id ?? ""}
            data-node-positions={probe?.positions}
            data-visible-states={probe?.visibleStates}
            data-node-fills={probe?.fills}
            data-color={coloring.color}
            data-kept={kept.length}
            data-layout-runs={layoutRuns.current}
            data-layout-cache={cacheState ?? undefined}
            data-recolor-ms={recolorMs === null ? undefined : recolorMs.toFixed(1)}
            data-filter-ms={filterMs === null ? undefined : filterMs.toFixed(1)}
            data-hub={probe?.hub}
            data-user-pan={userPan === null ? undefined : String(userPan)}
          />
          <p role="status" className="graph-status muted" data-graph-status={phase}>
            {status}
          </p>
          {coarse && (
            <p className="graph-status muted" aria-live="polite" data-explore-status={explore ? "on" : "off"}>
              {explore ? EXPLORE_ON : EXPLORE_OFF}
            </p>
          )}
        </div>

        <aside ref={detailsRef} className="graph-details" aria-labelledby={`${uid}-details`} data-graph-details>
          <h2 id={`${uid}-details`} className="section-heading">
            Selected state
          </h2>
          {listPane ? (
            <p className="muted" data-details-inline-note>
              A selected state&apos;s details open under its row in the list. Escape closes them.
            </p>
          ) : sel && selected !== null ? (
            detailsBody(sel, selected)
          ) : (
            <p className="muted" data-details-empty>
              Select a state in the list or on the graph. Escape clears the selection.
            </p>
          )}
          <GraphLegend coloring={coloring} />
        </aside>
      </div>
    </div>
  );
}

/** The legends: one per encoding layer (shape, border, edge, focus). Drawn with SVG presentation attributes and classes. */
export function GraphLegend({ coloring = NEUTRAL }: { coloring?: GraphColoring }) {
  return (
    <section className="graph-legend" aria-labelledby="graph-legend-heading" data-graph-legend>
      <h3 id="graph-legend-heading" className="section-heading">
        Legend
      </h3>
      {coloring.marks ? (
        <div className="graph-fill-legend" data-legend="fill">
          <p className="graph-fill-title">
            Node fill: <span className="mono">{coloring.label}</span>
          </p>
          <ScoreScale relativeOver={coloring.legend.relativeOver} noRelative={coloring.legend.noRelative} curves={coloring.legend.curves} />
          <p className="muted">The value is printed in the node label, the state list and the details panel.</p>
        </div>
      ) : (
        <ul aria-label="Node fill" data-legend="fill">
          <li>
            <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
              <circle className="lg-node" cx="10" cy="10" r="7" />
            </svg>
            neutral fill: no colour chosen (see Colour by)
          </li>
        </ul>
      )}
      <ul aria-label="Node shape" data-legend="shape">
        <li>
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
            <polygon className="lg-node" points="10,2 18,10 10,18 2,10" />
          </svg>
          start
        </li>
        <li>
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
            <polygon className="lg-node" points="7,2 13,2 18,7 18,13 13,18 7,18 2,13 2,7" />
          </svg>
          dead end
        </li>
        <li>
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
            <ellipse className="lg-node" cx="10" cy="10" rx="8" ry="8" />
          </svg>
          other state
        </li>
        <li data-legend-hub>
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
            <circle className="lg-hub" cx="10" cy="10" r="9" />
            <circle className="lg-hub" cx="10" cy="10" r="7" />
            <circle className="lg-node" cx="10" cy="10" r="4" />
          </svg>
          double ring and “hub ·” in the label: the hub (most states one click away)
        </li>
      </ul>
      <ul aria-label="Node border: coverage" data-legend="border">
        <li>
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
            <circle className="lg-node" cx="10" cy="10" r="7" />
          </svg>
          solid border: complete
        </li>
        <li>
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
            <circle className="lg-node" cx="10" cy="10" r="7" strokeDasharray="4 3" />
          </svg>
          dashed border: partial
        </li>
        <li>
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
            <circle className="lg-node" cx="10" cy="10" r="7" strokeDasharray="1 3" strokeLinecap="round" strokeWidth="3" />
          </svg>
          dotted border: unexplored
        </li>
      </ul>
      <ul aria-label="Edge line" data-legend="edge">
        <li>
          <svg width="32" height="12" viewBox="0 0 32 12" aria-hidden="true" focusable="false">
            <line className="lg-performed" x1="2" y1="6" x2="30" y2="6" />
          </svg>
          solid: performed (the crawler clicked it)
        </li>
        <li>
          <svg width="32" height="12" viewBox="0 0 32 12" aria-hidden="true" focusable="false">
            <line className="lg-inferred" x1="2" y1="6" x2="30" y2="6" strokeDasharray="6 4" />
          </svg>
          dashed: inferred (link seen, not clicked by the crawler)
        </li>
      </ul>
      <ul aria-label="Focus" data-legend="focus">
        <li>
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
            <circle className="lg-selected" cx="10" cy="10" r="8" />
            <circle className="lg-node" cx="10" cy="10" r="5" />
          </svg>
          solid ring: selected state
        </li>
        <li>
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
            <circle className="lg-outside" cx="10" cy="10" r="8" strokeDasharray="3 2" />
            <circle className="lg-node lg-dim" cx="10" cy="10" r="5" />
          </svg>
          faded with a dashed ring: outside the neighbourhood
        </li>
      </ul>
      <p className="muted">Blocked, budget and left-app edges are not drawn; the selected state lists them above.</p>
    </section>
  );
}
