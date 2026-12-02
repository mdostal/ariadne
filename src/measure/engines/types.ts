// Contract C5: the shapes path-cost engines read and write. A flow is resolved to one FlowPath by
// src/measure/flows.ts (flows-resolve); every engine then times that same path (path-cost-engine-a
// implements PathCostEngine). Engines never pick their own paths (grill H5). Rules: docs/flows.md.
//
// Types only, with type-only imports: this module is reachable from src/read (src/measure/scores.ts
// imports it), so it must never reach node:sqlite, src/store.ts or playwright.
import type { ActionRef, Control, Viewport, ViewportClass } from '../../model.ts';
import type { FlowId } from '../config.ts';                 // C4, declared once in config.ts

// ---------- C5 (verbatim) ----------

export interface PathStep {
  from: string; to: string | null;         // to null = blocked last step
  action: ActionRef; control: Control | null; blocked: boolean; segment: number;
}
export interface FlowPath { flowId: FlowId; steps: PathStep[]; seams: number[];
  viewport: Viewport & { class: ViewportClass } }
export interface Operator { op: 'K' | 'P' | 'B' | 'H' | 'M' | 'TAP' | 'SCROLL' | 'CHOICE' | 'R';
  seconds: number; step: number; note: string | null }
export interface EnginePreset {
  name: string; touch: boolean; klm: { K: number; B: number; H: number; M: number; R: number };
  fitts: { a: number; b: number }; tap: { a: number; b: number };
  scroll: { perViewportSec: number }; choice: { model: 'cockburn-2007' };
}
export interface PathTiming { seconds: number; operators: Operator[]; engine: string; version: string }
export interface PathCostEngine { readonly id: string; readonly version: string;
  time(path: FlowPath, preset: EnginePreset): Promise<PathTiming>; }
