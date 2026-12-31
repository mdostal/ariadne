// Reads tools-judge.json beside a run's graph.json for `ariadne summarize`. Absent: null (not judged). Unreadable
// or of another schema/kind: a note on stderr and null, so the summary still prints. measures.json (`ariadne digest`)
// is read the same lenient way, for the CTA section's primary-action counts and the judge's --primary threshold.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JUDGE_FILE, parseJudge, type MeasuresLike, type ToolsJudgeFile } from './tools-judge.ts';

export function readJudgeBeside(runDir: string): ToolsJudgeFile | null {
  const f = join(runDir, JUDGE_FILE);
  if (!existsSync(f)) return null;
  try {
    return parseJudge(readFileSync(f, 'utf8'));
  } catch (e) {
    console.error(`note: ${f} not used: ${(e as Error).message}`);
    return null;
  }
}

/** A JSON file beside the run as a loose object, or null when it is absent or unreadable (a note on stderr). */
export function readJsonBeside(runDir: string, name: string): Record<string, unknown> | null {
  const f = join(runDir, name);
  if (!existsSync(f)) return null;
  try {
    const v = JSON.parse(readFileSync(f, 'utf8')) as unknown;
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
    throw new Error('not a JSON object');
  } catch (e) {
    console.error(`note: ${f} not used: ${(e as Error).message}`);
    return null;
  }
}

/** measures.json beside the run, or null. Older files (before PANT-3229) have no UI laws; readers treat that as not measured. */
export function readMeasuresBeside(runDir: string): MeasuresLike | null {
  return readJsonBeside(runDir, 'measures.json') as MeasuresLike | null;
}
