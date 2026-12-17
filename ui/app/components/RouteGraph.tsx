"use client";
// RouteGraph (pass 2 graft 1, option B's route structure): the App graph with one node per route instead
// of one per state, drawn tall so it reads on a phone. It is the phone's default view of /graph/[id] and
// an option in Explore everywhere else.
//
// Data: the same GraphViewModel AppGraph draws (no new read). A route node holds the states of that
// route (the number in the circle); the edges between two routes are merged into one line with "×n",
// performed solid and inferred dashed (inferred only while "Show inferred edges" is on, as on the state
// canvas). Edges inside one route are counted on the node ("↻n"), not drawn.
//
// Layout: deterministic and on the main thread (it is small: one node per route). Layers are the BFS
// depth from the start state's route over route edges of either kind; routes it cannot reach go in one
// last layer. Within a layer, routes keep the model's order (first seen). Every position is an SVG
// attribute, so the strict style-src never blocks it. The hub's route (lib/verdicts.ts hotspots) has a
// double ring and the word "hub" in its label, never colour or dash alone.
//
// Accessibility: the SVG is one image with a summary name; the list under it holds the same routes,
// their state counts and where they lead, as text. Crawled routes are SVG text nodes and React text.
import { useMemo } from "react";
import type { GraphViewModel } from "@/lib/graph-view";
import { routeModel, W } from "@/lib/route-graph";

const fmt = (n: number): string => n.toLocaleString("en-US");

/** The path of an edge: a gentle curve from the edge of one circle to the edge of the other. */
function edgePath(a: { x: number; y: number; r: number }, b: { x: number; y: number; r: number }, bend: number): { d: string; mx: number; my: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const sx = a.x + ux * a.r;
  const sy = a.y + uy * a.r;
  const ex = b.x - ux * (b.r + 4);
  const ey = b.y - uy * (b.r + 4);
  const cx = (sx + ex) / 2 - uy * bend;
  const cy = (sy + ey) / 2 + ux * bend;
  // The count sits past the middle, toward the arrow head, clear of the source's label and note (pass 3).
  const t = a.y === b.y ? 0.5 : 0.66;
  const q = (p0: number, p1: number, p2: number): number => (1 - t) * (1 - t) * p0 + 2 * t * (1 - t) * p1 + t * t * p2;
  return { d: `M${sx.toFixed(1)},${sy.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${ex.toFixed(1)},${ey.toFixed(1)}`, mx: q(sx, cx, ex), my: q(sy, cy, ey) };
}

export function RouteGraph({ model, hub, showInferred }: { model: GraphViewModel; hub: number | null; showInferred: boolean }) {
  const rm = useMemo(() => routeModel(model, hub), [model, hub]);
  const shown = rm.edges.filter((e) => e.performed > 0 || showInferred);
  const back = new Set(rm.edges.map((e) => `${e.from}>${e.to}`));
  return (
    <section id="route-graph" tabIndex={-1} className="route-graph panel" aria-labelledby="route-graph-heading" data-route-graph>
      <h2 id="route-graph-heading" className="section-heading">
        Routes graph <span className="count">({fmt(rm.routes.length)} routes, {fmt(model.nodes.length)} states)</span>
      </h2>
      <svg
        className="route-graph-svg"
        viewBox={`0 0 ${W} ${rm.height}`}
        width={W}
        height={rm.height}
        role="img"
        aria-label={`Routes graph: ${fmt(rm.routes.length)} routes, merged edges labelled with how many state edges they hold. The list below holds the same routes.`}
        data-route-nodes={rm.routes.length}
        data-route-edges={shown.length}
      >
        <defs>
          <marker id="route-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" className="rg-arrow" />
          </marker>
        </defs>
        {shown.map((e) => {
          const a = rm.routes[e.from];
          const b = rm.routes[e.to];
          // Two routes that link both ways get two curves, bent apart.
          const { d, mx, my } = edgePath(a, b, back.has(`${e.to}>${e.from}`) ? 18 : a.layer === b.layer ? 26 : 6);
          const performed = e.performed > 0;
          const count = e.performed + (showInferred ? e.inferred : 0);
          return (
            <g key={`${e.from}>${e.to}`} data-route-edge={`${a.name}>${b.name}`}>
              <path d={d} className={performed ? "rg-edge" : "rg-edge rg-inferred"} markerEnd="url(#route-arrow)" strokeDasharray={performed ? undefined : "6 4"} />
              <text x={mx.toFixed(1)} y={(my - 4).toFixed(1)} className="rg-count" textAnchor="middle">
                ×{count}
              </text>
            </g>
          );
        })}
        {rm.routes.map((r, i) => (
          <g key={i} data-route={r.name} data-hub={r.hub ? "" : undefined}>
            {r.hub && <circle cx={r.x} cy={r.y} r={r.r + 7} className="rg-hub-ring" />}
            {r.hub && <circle cx={r.x} cy={r.y} r={r.r + 4} className="rg-hub-ring" />}
            {r.start ? (
              <polygon
                points={`${r.x},${r.y - r.r - 4} ${r.x + r.r + 4},${r.y} ${r.x},${r.y + r.r + 4} ${r.x - r.r - 4},${r.y}`}
                className="rg-node"
              />
            ) : (
              <circle cx={r.x} cy={r.y} r={r.r} className="rg-node" />
            )}
            <text x={r.x} y={r.y + 4} className="rg-states" textAnchor="middle">
              {r.states}
            </text>
            <text x={r.x} y={r.labelY} className="rg-label" textAnchor="middle">
              {r.label}
            </text>
            {(r.hub || r.within > 0) && (
              <text x={r.x} y={r.noteY} className="rg-note" textAnchor="middle">
                {[r.hub ? "hub" : "", r.within > 0 ? `↻${r.within}` : ""].filter(Boolean).join(" · ")}
              </text>
            )}
          </g>
        ))}
      </svg>
      <ul className="route-list" aria-label="Routes" data-route-list>
        {rm.routes.map((r, i) => {
          const outs = shown.filter((e) => e.from === i);
          return (
            <li key={i}>
              <span className="mono">{r.name || "(no route)"}</span> · {fmt(r.states)} {r.states === 1 ? "state" : "states"}
              {r.start && " · start"}
              {r.hub && " · hub"}
              {r.within > 0 && ` · ${fmt(r.within)} within the route`}
              {outs.length > 0 && (
                <>
                  {" "}
                  → {outs.map((e) => `${rm.routes[e.to].name || "(no route)"} ×${e.performed + (showInferred ? e.inferred : 0)}`).join(", ")}
                </>
              )}
            </li>
          );
        })}
      </ul>
      <p className="muted">
        A circle is a route and its number the states on it; the diamond is the start route; a double ring and the word “hub” mark the hub’s route. ×n is
        how many state edges a line merges.
      </p>
    </section>
  );
}
