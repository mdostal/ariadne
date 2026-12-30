// Reads tools-judge.json beside a run's graph.json for `ariadne summarize`. Absent: null (not judged). Unreadable
// or of another schema/kind: a note on stderr and null, so the summary still prints.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JUDGE_FILE, parseJudge, type ToolsJudgeFile } from './tools-judge.ts';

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
