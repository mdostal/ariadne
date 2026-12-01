// Build-time layout: ELK layered over one snapshot, sections as compound nodes. The viewer starts
// from these positions (instant on a phone) and can re-run ELK in a Web Worker on a filtered view.
// The ELK graph is built by elkGraph()/readElk() in viewer/shared.js, so build and browser agree.
import ELKModule from 'elkjs/lib/elk.bundled.js';
import type { ChartSnapshot } from './chart.ts';
import type { ChartConfig } from './chart-config.ts';
import './viewer/shared.js';

// elkjs is CommonJS; under tsx/Node ESM the class is the default export.
const ELK = ((ELKModule as unknown as { default?: unknown }).default ?? ELKModule) as new () => {
  layout(graph: ElkNode): Promise<ElkNode>;
};

export interface ElkNode {
  id: string;
  width?: number;
  height?: number;
  x?: number;
  y?: number;
  children?: ElkNode[];
  edges?: { id: string; sources: string[]; targets: string[] }[];
  layoutOptions?: Record<string, string>;
}

type LayoutCfg = Pick<ChartConfig, 'nodeSize' | 'elk'>;
type LayoutSnap = Pick<ChartSnapshot, 'nodes' | 'edges' | 'sections'>;

interface SharedLayout {
  LABEL_BOX: { minWidth: number; height: number };
  elkGraph(snap: LayoutSnap, cfg: LayoutCfg, only?: Record<string, boolean>): ElkNode;
  readElk(out: ElkNode, snap: LayoutSnap, cfg: LayoutCfg): {
    nodes: Record<string, { x: number; y: number }>;
    sections: Record<string, { x: number; y: number; w: number; h: number }>;
  };
}
const shared = (globalThis as unknown as { AriadneShared: SharedLayout }).AriadneShared;

/** Room under each node for its label. */
export const LABEL_BOX = shared.LABEL_BOX;

/** ELK input for a snapshot: leaf nodes sized like the viewer draws them, grouped by section. */
export function elkGraph(snap: LayoutSnap, cfg: LayoutCfg, only?: Set<string>): ElkNode {
  return shared.elkGraph(snap, cfg, only ? Object.fromEntries([...only].map((id) => [id, true])) : undefined);
}

/** Lays the snapshot out in place: node centres (x, y) and section boxes. */
export async function layoutSnapshot(snap: ChartSnapshot, cfg: LayoutCfg): Promise<ChartSnapshot> {
  const out = await new ELK().layout(elkGraph(snap, cfg));
  const res = shared.readElk(out, snap, cfg);
  for (const n of snap.nodes) {
    const p = res.nodes[n.id];
    if (p) Object.assign(n, p);
  }
  for (const s of snap.sections) {
    const b = res.sections[s.id];
    if (b) Object.assign(s, b);
  }
  snap.laidOut = true;
  return snap;
}
