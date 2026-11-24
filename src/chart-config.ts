// Chart viewer settings. Every number here can be overridden by a `chart` block in a target config
// (configs/*.json). docs/chart.md explains each one.
import { readFileSync } from 'node:fs';
import { merge } from './config.ts';

/** Graph-only measures the fallback score can use when no measures.json exists for a snapshot. */
export const FALLBACK_MEASURES = ['controls', 'controlsAboveFold', 'words', 'fields', 'depth', 'modals', 'linksOut'] as const;
export type FallbackMeasure = (typeof FALLBACK_MEASURES)[number];

export interface ChartConfig {
  /** Leading route segments that name a section (nav area): 1 groups /help/a and /help/b under "help". */
  sectionDepth: number;
  /** Route patterns (regex source) mapped to a named section before sectionDepth applies. First match wins. */
  sections: { match: string; name: string }[];
  /**
   * Score used when a snapshot has no measures.json (from `ariadne measure`). Same formula as
   * measures (score = 100 * sum(w * v / (v + scale)) / sum(w)), over the measures the graph alone
   * can give. The viewer labels such scores "fallback".
   */
  fallback: {
    weights: Record<FallbackMeasure, number>;
    scales: Record<FallbackMeasure, number>;
    /** Heavy when the score, or any listed measure, reaches its threshold. */
    heavy: { score: number } & Partial<Record<FallbackMeasure, number>>;
  };
  /** Upper bounds of the colour bins for the score (0-100). One more bin covers the rest. */
  scoreBins: number[];
  /** Node diameter range in px; size follows sqrt(controls), capped at sizeMaxControls. */
  nodeSize: { min: number; max: number; sizeMaxControls: number };
  /** Default thresholds for the viewer's quick filters. */
  filters: { controlsOver: number; flowStepsOver: number };
  /** Controls listed per screen in the side panel (the rest are summarised by count). */
  maxControlsListed: number;
  /** ELK layered layout options (https://eclipse.dev/elk/reference.html). */
  elk: Record<string, string>;
}

export const CHART_DEFAULTS: ChartConfig = {
  sectionDepth: 1,
  sections: [],
  fallback: {
    // Mirrors the measure defaults (docs/measures.md) for the measures a graph alone has.
    weights: { controls: 3, controlsAboveFold: 1, words: 2, fields: 2, depth: 1, modals: 1, linksOut: 0.5 },
    scales: { controls: 60, controlsAboveFold: 25, words: 600, fields: 6, depth: 3, modals: 2, linksOut: 10 },
    heavy: { score: 55, controls: 100, controlsAboveFold: 40, words: 1500, fields: 12 },
  },
  scoreBins: [20, 35, 50, 65],
  nodeSize: { min: 18, max: 72, sizeMaxControls: 300 },
  filters: { controlsOver: 100, flowStepsOver: 10 },
  maxControlsListed: 400,
  elk: {
    'elk.algorithm': 'layered',
    'elk.direction': 'RIGHT',
    'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
    'elk.layered.spacing.nodeNodeBetweenLayers': '60',
    'elk.spacing.nodeNode': '24',
    'elk.padding': '[top=28,left=12,bottom=12,right=12]',
    'elk.edgeRouting': 'POLYLINE',
    'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
  },
};

export class ChartConfigError extends Error {}

export function validateChartConfig(c: ChartConfig): ChartConfig {
  const errs: string[] = [];
  if (!(Number.isInteger(c.sectionDepth) && c.sectionDepth >= 0)) errs.push('chart.sectionDepth must be an integer >= 0');
  for (const s of c.sections) {
    try {
      new RegExp(s.match);
    } catch {
      errs.push(`chart.sections: invalid regex ${s.match}`);
    }
    if (!s.name) errs.push('chart.sections: every entry needs a name');
  }
  for (const k of FALLBACK_MEASURES) {
    if (!(c.fallback.weights[k] >= 0)) errs.push(`chart.fallback.weights.${k} must be >= 0`);
    if (!(c.fallback.scales[k] > 0)) errs.push(`chart.fallback.scales.${k} must be > 0`);
  }
  if (!c.scoreBins.every((b, i) => b > 0 && b < 100 && (i === 0 || b > c.scoreBins[i - 1]!))) {
    errs.push('chart.scoreBins must be increasing numbers between 0 and 100');
  }
  if (c.scoreBins.length < 1 || c.scoreBins.length > 6) errs.push('chart.scoreBins needs 1 to 6 bounds');
  if (!(c.nodeSize.min > 0 && c.nodeSize.max >= c.nodeSize.min && c.nodeSize.sizeMaxControls > 0)) errs.push('chart.nodeSize is invalid');
  if (errs.length) throw new ChartConfigError(`Invalid chart config:\n  - ${errs.join('\n  - ')}`);
  return c;
}

export function buildChartConfig(over: unknown = {}): ChartConfig {
  return validateChartConfig(merge(CHART_DEFAULTS, over));
}

/** Reads the `chart` block of a target config file (other keys are ignored). */
export function loadChartConfig(path?: string): ChartConfig {
  if (!path) return buildChartConfig();
  const raw = JSON.parse(readFileSync(path, 'utf8')) as { chart?: unknown };
  return buildChartConfig(raw.chart ?? {});
}
