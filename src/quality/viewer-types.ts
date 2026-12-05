import type { Box } from '../model.ts';

type FindingClass = 'decisive' | 'judge-confirms';
export interface Finding {
  readonly state: string;
  readonly path: string;
  readonly check: string;
  readonly class: FindingClass;
  readonly severity: string;
  readonly boxes: readonly Box[];
  readonly evidence: string;
}
export interface Findings {
  readonly findings: readonly Finding[];
  readonly undecided: readonly { check: string; fact: string; count: number }[];
}
export interface JudgedTile {
  readonly index: number;
  readonly y: number;
  readonly aligned: 'top' | 'bottom';
  readonly asked: readonly string[];
  readonly cells: readonly { criterion: string; median: number | null; range: readonly [number, number] | null; status: string }[];
  readonly counted: readonly { criterion: string; severity: string; region: string; text: string }[];
}
export interface JudgedState {
  readonly state: string;
  readonly path: string;
  readonly reason: 'representative' | 'flagged' | 'random';
  readonly flags: readonly string[];
  readonly tiles: readonly JudgedTile[];
}
export interface Judgement {
  readonly states: readonly JudgedState[];
  readonly notJudged: readonly { state: string; reason: string; detail: string }[];
  readonly criteriaNotJudged: readonly { criterion: string; reason: string }[];
  readonly sessionId: string;
  readonly model: string;
  readonly date: string;
  readonly spend: number;
  readonly images: number;
}
export type QualityArtifact<T> =
  | { status: 'available'; data: T }
  | { status: 'missing' }
  | { status: 'refused'; message: string };
export interface RunQuality {
  findings: QualityArtifact<Findings>;
  judgement: QualityArtifact<Judgement>;
}

