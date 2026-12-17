// `ariadne forecast --baseline <measures.json> --plan <plan.json>` (docs/forecast.md). Reads files only:
// no browser, no lock, no model.
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { MEASURES_VERSION, type MeasuresReport } from '../digest.ts';
import { forecast, forecastMarkdown, validatePlan } from '../forecast.ts';
import { writeFileAtomic } from '../store.ts';

export const FORECAST_USAGE =
  `  ariadne forecast --baseline <measures.json> --plan <plan.json> [--actual <measures.json>] [--out <forecast.json>] [--md <forecast.md>]
                (the scores a planned change should lead to; with --actual, the new run against them: docs/forecast.md)`;

function readMeasures(path: string): MeasuresReport {
  const r = JSON.parse(readFileSync(path, 'utf8')) as MeasuresReport;
  if (r?.measuresVersion !== MEASURES_VERSION || !Array.isArray(r.screens)) throw new Error(`${path} is not a measures.json of this version; run \`ariadne digest\``);
  return r;
}

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileAtomic(path, text);
}

/** Exit codes: 0 forecast written, or every measured screen at or under its range; 1 a screen came out worse than expected; 2 usage. */
export function forecastCommand(rest: string[]): number {
  const { values } = parseArgs({
    args: rest,
    options: { baseline: { type: 'string' }, plan: { type: 'string' }, actual: { type: 'string' }, out: { type: 'string' }, md: { type: 'string' } },
  });
  if (!values.baseline || !values.plan) {
    console.error(`Usage:\n${FORECAST_USAGE}`);
    return 2;
  }
  const plan = validatePlan(JSON.parse(readFileSync(values.plan, 'utf8')));
  const f = forecast(readMeasures(values.baseline), plan, values.actual ? readMeasures(values.actual) : null);
  if (!f.screens.length) throw new Error('forecast: no screen of the baseline matches the plan\'s scope');
  const md = forecastMarkdown(f, plan);
  if (values.out) write(values.out, `${JSON.stringify(f, null, 2)}\n`);
  if (values.md) write(values.md, md);
  if (!values.md) process.stdout.write(md);
  const worse = f.screens.filter((s) => s.actual?.outcome === 'worse');
  if (worse.length) console.error(`worse than expected: ${worse.map((s) => `${s.route} ${s.actual!.score} (expected at most ${s.expected.score[1]})`).join(', ')}`);
  return worse.length ? 1 : 0;
}
