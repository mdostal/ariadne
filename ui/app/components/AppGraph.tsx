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
// MAX_NODES states or MAX_EDGES edges the canvas is not drawn at all (the list and details still work),
// and a layout that has not finished after LAYOUT_TIMEOUT_MS is stopped the same way.
//
// Encodings (never colour alone, a legend for each): node shape = start diamond / dead end octagon /
// other ellipse; node border = coverage (solid complete, dashed partial, dotted unexplored); edge line =
// performed solid / inferred-from-href dashed (with an Okabe-Ito colour pair as a second cue); outside the
// focused neighbourhood = reduced opacity plus a dashed outline; selected = a brass outline. One neutral
// node fill (colour-by is ui-graph-color-filter's job).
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
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Core, ElementDefinition, StylesheetJson } from "cytoscape";
import type { Coverage, GraphViewModel } from "@/lib/graph-view";
import { CrawledLink } from "./CrawledLink";
import { Icon, type IconName } from "./Icon";
import "./graph.css";

/**
 * Above these the canvas is not drawn (R20, perf audit): the list and details panel still work. Measured
 * on dragon (docs/runs/2026-11-23-flayr-graph-view.md): flayr's 115 states / 799 edges lay out in about
 * 1.7 s; synthetic graphs of 500 / 2,000 take about 13 s and 1,000 / 4,000 about 28 s, and 1,500 /
 * 6,000 does not finish within the timeout.
 */
export const MAX_NODES = 1000;
export const MAX_EDGES = 4000;
/** A layout still running after this is stopped and the canvas is not drawn. */
export const LAYOUT_TIMEOUT_MS = 60_000;

type Phase = "layout" | "ready" | "too-large" | "timeout" | "failed";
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
    { selector: "edge.inferred", style: { "line-style": "dashed", "line-dash-pattern": [6, 4], "line-color": t.inferred, "target-arrow-color": t.inferred } },
    { selector: "node.state.dimmed", style: { opacity: 0.3, "outline-width": 2, "outline-style": "dashed", "outline-color": t.steel, "outline-offset": 3 } },
    { selector: "node.route.dimmed", style: { opacity: 0.45 } },
    { selector: "edge.dimmed", style: { opacity: 0.12 } },
    { selector: "node.state.selected", style: { "outline-width": 3, "outline-style": "solid", "outline-color": t.brass, "outline-offset": 3, "border-width": 3 } },
  ];
}

function probeOf(cy: Core): Probe {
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
  };
}

export function AppGraph({ snapshotId, model }: { snapshotId: string; model: GraphViewModel }) {
  const { nodes, routes, edges } = model;
  const uid = useId();
  const searchId = `${uid}-search`;
  const containerRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  const itemRefs = useRef(new Map<number, HTMLButtonElement>());
  const centerNext = useRef(false);

  const tooLarge = nodes.length > MAX_NODES || edges.length > MAX_EDGES;
  const [phase, setPhase] = useState<Phase>(tooLarge ? "too-large" : "layout");
  const [timing, setTiming] = useState<{ layoutMs: number; interactiveMs: number } | null>(null);
  const [probe, setProbe] = useState<Probe | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const selectedRef = useRef<number | null>(null);
  selectedRef.current = selected;
  const detailsRef = useRef<HTMLElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [hops, setHops] = useState<Hops>(1);
  const [showInferred, setShowInferred] = useState(true);
  const showInferredRef = useRef(true);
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
    const all = nodes.map((_, i) => i);
    if (!q) return all;
    return all.filter((i) => nodes[i].route.toLowerCase().includes(q) || nodes[i].title.toLowerCase().includes(q));
  }, [nodes, query]);
  const activeIndex = filtered.includes(active) ? active : filtered[0] ?? -1;

  const refreshProbe = useCallback(() => {
    const cy = cyRef.current;
    if (cy) setProbe(probeOf(cy));
  }, []);

  // ---- layout in the worker, then the canvas ----
  useEffect(() => {
    if (tooLarge || nodes.length === 0) return;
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
      const [{ default: cytoscape }, { layoutInWorker }] = await Promise.all([import("cytoscape"), import("@/lib/graph-layout")]);
      const laid = await layoutInWorker(
        { nodeRoute: nodes.map((n) => n.routeId), routes: routes.length, edges: edges.map((e) => [e.from, e.to] as const) },
        { timeoutMs: LAYOUT_TIMEOUT_MS, signal: ac.signal },
      );
      if (ac.signal.aborted) return;
      const elements: ElementDefinition[] = [
        ...routes.map((r, i) => ({ group: "nodes" as const, data: { id: `r${i}`, label: r || "(no route)" }, classes: "route" })),
        ...nodes.map((n, i) => ({
          group: "nodes" as const,
          data: { id: `n${i}`, parent: `r${n.routeId}`, i, sid: n.id, label: shortLabel(n.title || n.route || n.id) },
          classes: ["state", n.start ? "start" : n.deadEnd ? "dead-end" : "", `cov-${n.coverage}`].filter(Boolean).join(" "),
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
  }, [nodes, routes, edges, tooLarge, refreshProbe]);

  // ---- focus + neighbourhood on the canvas ----
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || phase !== "ready") return;
    cy.batch(() => {
      cy.elements().removeClass("dimmed selected");
      if (selected === null || hood === null) return;
      cy.nodes(".state").forEach((n) => {
        if (!hood.has(Number(n.data("i")))) n.addClass("dimmed");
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
  }, [selected, hood, phase, refreshProbe]);

  // ---- inferred-edge toggle ----
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || phase !== "ready") return;
    // A style bypass, not a class: it applies at once, so the probe below reads the new visibility.
    cy.edges(".inferred").style("display", showInferred ? "element" : "none");
    refreshProbe();
  }, [showInferred, phase, refreshProbe]);

  // ---- Escape clears the selection, wherever focus is ----
  // The details panel's content goes with the selection, so when focus was inside it (on "Open state"
  // or a URL), it moves to the cleared state's list row, or to the search field when a search hides
  // that row, instead of falling back to the page body.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const prev = selectedRef.current;
      const inDetails = prev !== null && !!detailsRef.current?.contains(document.activeElement);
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
    const i = filtered[Math.max(0, Math.min(filtered.length - 1, pos))];
    if (i === undefined) return;
    setActive(i);
    itemRefs.current.get(i)?.focus();
  };
  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && filtered.length > 0) {
      e.preventDefault();
      selectFromList(filtered[0]);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      focusItem(0);
    }
  };
  const onItemKey = (e: KeyboardEvent<HTMLButtonElement>, pos: number) => {
    const to = e.key === "ArrowDown" ? pos + 1 : e.key === "ArrowUp" ? pos - 1 : e.key === "Home" ? 0 : e.key === "End" ? filtered.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    focusItem(to);
  };
  const fit = () => {
    cyRef.current?.fit(undefined, 24);
    refreshProbe();
  };

  const sel = selected !== null ? nodes[selected] : null;
  const inferredCount = edges.filter((e) => e.kind === "inferred").length;
  const status =
    phase === "too-large"
      ? `This graph is too large to draw here: ${count(nodes.length, "state")} and ${count(edges.length, "edge")} (the canvas draws at most ${fmt(MAX_NODES)} states and ${fmt(MAX_EDGES)} edges). The state list and details still work.`
      : phase === "timeout"
        ? `The layout did not finish within ${LAYOUT_TIMEOUT_MS / 1000} s, so the graph is not drawn. The state list and details still work.`
        : phase === "failed"
          ? "Could not lay out this graph, so it is not drawn. The state list and details still work."
          : phase === "layout"
            ? `Laying out ${count(nodes.length, "state")}…`
            : `Laid out ${count(nodes.length, "state")} in ${((timing?.layoutMs ?? 0) / 1000).toFixed(1)} s.`;

  return (
    <div className="graph-view" data-graph-view>
      {/* Stops Cytoscape inserting its own <style> element, which the nonce CSP would block (see above). */}
      <span hidden id="__________cytoscape_stylesheet" />
      <section className="graph-controls panel" aria-label="Graph options">
        <label className="graph-check">
          <input type="checkbox" checked={showInferred} onChange={(e) => setShowInferred(e.target.checked)} data-inferred-toggle />
          Show inferred edges <span className="muted">({fmt(inferredCount)})</span>
        </label>
        <fieldset className="graph-hops">
          <legend>Neighbourhood</legend>
          {([1, 2] as const).map((h) => (
            <label key={h} className="graph-radio">
              <input type="radio" name={`${uid}-hops`} value={h} checked={hops === h} onChange={() => setHops(h)} />
              {h === 1 ? "1 hop" : "2 hops"}
            </label>
          ))}
        </fieldset>
        <button type="button" className="btn" onClick={fit} disabled={phase !== "ready"}>
          Fit
        </button>
        <p role="status" className="graph-status muted" data-graph-status={phase}>
          {status}
        </p>
      </section>

      <div className="graph-columns">
        <section className="graph-list panel" aria-labelledby={`${uid}-list`}>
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
          {filtered.length === 0 ? (
            <p className="empty">No state matches this search.</p>
          ) : (
            <ul className="graph-items" aria-label="States" data-graph-list>
              {filtered.map((i, pos) => {
                const n = nodes[i];
                const outside = hood !== null && !hood.has(i);
                return (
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
                        {n.deadEnd && <span className="tag">dead end</span>}
                        <CoverageWord coverage={n.coverage} />
                        {outside && <span className="graph-outside-word">outside</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <div className="graph-canvas-wrap">
          <div
            ref={containerRef}
            className="graph-canvas"
            role="img"
            aria-label={
              phase === "ready" || phase === "layout"
                ? `App graph of ${count(nodes.length, "state")} in ${count(routes.length, "route")} and ${count(edges.length, "edge")}. The state list holds the same states.`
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
          />
        </div>

        <aside ref={detailsRef} className="graph-details" aria-labelledby={`${uid}-details`} data-graph-details>
          <h2 id={`${uid}-details`} className="section-heading">
            Selected state
          </h2>
          {sel ? (
            <>
              <p className="graph-details-title" data-details-title>
                <span className="mono">{sel.route || "(no route)"}</span> · {sel.title || "(no title)"}
              </p>
              <dl className="graph-facts">
                <dt>Route</dt>
                <dd data-fact="route">{sel.route || "(no route)"}</dd>
                <dt>Title</dt>
                <dd data-fact="title">{sel.title || "(no title)"}</dd>
                <dt>Discovery depth</dt>
                <dd data-fact="depth">{sel.depth ?? "—"}</dd>
                <dt>Coverage</dt>
                <dd data-fact="coverage">
                  <CoverageWord coverage={sel.coverage} />
                </dd>
                <dt>Shape</dt>
                <dd data-fact="shape">{sel.start ? "start (diamond)" : sel.deadEnd ? "dead end (octagon)" : "other (ellipse)"}</dd>
                <dt>Links</dt>
                <dd data-fact="links">
                  {count(degree[selected!].out, "state")} out · {count(degree[selected!].in, "state")} in
                </dd>
                <dt>URL</dt>
                <dd data-fact="url">
                  <CrawledLink url={sel.url} />
                </dd>
              </dl>
              <h3 className="section-heading">Blocked edges (not drawn)</h3>
              {sel.blocked.length === 0 ? (
                <p className="muted" data-blocked-none>
                  none
                </p>
              ) : (
                <ul className="graph-blocked" data-blocked>
                  {sel.blocked.map((b, k) => (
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
                <a className="btn" href={`/snapshots/${encodeURIComponent(snapshotId)}/states/${encodeURIComponent(sel.id)}`} data-open-state>
                  Open state
                </a>
              </p>
            </>
          ) : (
            <p className="muted" data-details-empty>
              Select a state in the list or on the graph. Escape clears the selection.
            </p>
          )}
          <GraphLegend />
        </aside>
      </div>
    </div>
  );
}

/** The legends: one per encoding layer (shape, border, edge, focus). Drawn with SVG presentation attributes and classes. */
export function GraphLegend() {
  return (
    <section className="graph-legend" aria-labelledby="graph-legend-heading" data-graph-legend>
      <h3 id="graph-legend-heading" className="section-heading">
        Legend
      </h3>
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
