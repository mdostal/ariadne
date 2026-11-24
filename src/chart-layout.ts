// Build-time layout: ELK layered over one snapshot, sections as compound nodes. The viewer starts
// from these positions (instant on a phone) and can re-run ELK in a Web Worker on a filtered view.
import ELKModule from 'elkjs/lib/elk.bundled.js';
import { nodeSize, type ChartSnapshot } from './chart.ts';
import type { ChartConfig } from './chart-config.ts';

// elkjs is CommonJS; under tsx/Node ESM the class is the default export.
const ELK = ((ELKModule as unknown as { default?: unknown }).default ?? ELKModule) as new () => {
  layout(graph: ElkNode): Promise<ElkNode>;
};

interface ElkNode {
  id: string;
  width?: number;
  height?: number;
  x?: number;
  y?: number;
  children?: ElkNode[];
  edges?: { id: string; sources: string[]; targets: string[] }[];
  layoutOptions?: Record<string, string>;
}

/** Room under each node for its label. */
export const LABEL_BOX = { minWidth: 110, height: 22 };

const sectionNodeId = (s: string) => `section:${s}`;

/** ELK input for a snapshot: leaf nodes sized like the viewer draws them, grouped by section. */
export function elkGraph(snap: Pick<ChartSnapshot, 'nodes' | 'edges' | 'sections'>, cfg: Pick<ChartConfig, 'nodeSize' | 'elk'>, only?: Set<string>): ElkNode {
  const nodes = only ? snap.nodes.filter((n) => only.has(n.id)) : snap.nodes;
  const keep = new Set(nodes.map((n) => n.id));
  const bySection = new Map<string, ElkNode[]>();
  for (const n of nodes) {
    const d = nodeSize(n.m.controls ?? 0, cfg.nodeSize);
    const list = bySection.get(n.section) ?? [];
    list.push({ id: n.id, width: Math.max(d, LABEL_BOX.minWidth), height: d + LABEL_BOX.height });
    bySection.set(n.section, list);
  }
  return {
    id: 'root',
    layoutOptions: cfg.elk,
    children: [...bySection.entries()].map(([s, children]) => ({ id: sectionNodeId(s), children, layoutOptions: cfg.elk })),
    edges: snap.edges
      .filter((e) => keep.has(e.from) && keep.has(e.to))
      .map((e) => ({ id: e.id, sources: [e.from], targets: [e.to] })),
  };
}

/** Lays the snapshot out in place: node centres (x, y) and section boxes. */
export async function layoutSnapshot(snap: ChartSnapshot, cfg: Pick<ChartConfig, 'nodeSize' | 'elk'>): Promise<ChartSnapshot> {
  const elk = new ELK();
  const out = await elk.layout(elkGraph(snap, cfg));
  const byId = new Map(snap.nodes.map((n) => [n.id, n]));
  const secById = new Map(snap.sections.map((s) => [sectionNodeId(s.id), s]));
  for (const sec of out.children ?? []) {
    const sx = sec.x ?? 0;
    const sy = sec.y ?? 0;
    const s = secById.get(sec.id);
    if (s) Object.assign(s, { x: sx, y: sy, w: sec.width ?? 0, h: sec.height ?? 0 });
    for (const c of sec.children ?? []) {
      const n = byId.get(c.id);
      if (!n) continue;
      const d = nodeSize(n.m.controls ?? 0, cfg.nodeSize);
      // Centre of the circle: horizontally centred, at the top of the box (label goes below).
      n.x = Math.round(sx + (c.x ?? 0) + (c.width ?? 0) / 2);
      n.y = Math.round(sy + (c.y ?? 0) + d / 2);
    }
  }
  snap.laidOut = true;
  return snap;
}
