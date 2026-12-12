// The reader of a run's live facts (contract Q2, <run folder>/quality-facts.json) for `ariadne check`
// (story check-live-rules). The shape and the version rule (an unknown schema or kind is refused) are the
// writer's own parser's, src/crawl/quality-facts.ts; this module adds the file handling and the lookup.
// It reads one file: no browser, no network.
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  parseQualityFactsFile, QUALITY_FACTS_FILE, QualityFactsError, sanitizeQualityControlKey,
  type QualityControlFacts, type QualityFactsFile, type StateQualityFacts,
} from '../crawl/quality-facts.ts';

export { QUALITY_FACTS_FILE, QualityFactsError };
export type { ClippedTextFact, QualityControlFacts, QualityFactsFile, StateQualityFacts } from '../crawl/quality-facts.ts';

/**
 * The facts of run `run`, or null when the run folder has none (the check then runs on stored data only).
 * Throws QualityFactsError for a file that is not a regular one, does not parse, has another schema or
 * kind, or belongs to another run.
 */
export function readQualityFacts(runDir: string, run: string): QualityFactsFile | null {
  const file = join(runDir, QUALITY_FACTS_FILE);
  const st = lstatSync(file, { throwIfNoEntry: false });
  if (st === undefined) return null;
  if (!st.isFile()) throw new QualityFactsError(`${QUALITY_FACTS_FILE} is not a regular file`);
  return parseQualityFactsFile(readFileSync(file, 'utf8'), run);
}

/** The facts of one state, or undefined when the collector recorded none for it. */
export function stateFacts(file: QualityFactsFile, state: string): StateQualityFacts | undefined {
  return Object.hasOwn(file.states, state) ? file.states[state] : undefined;
}

/** The facts of the control with stored key `key`: the collector writes keys pseudonymised. */
export function controlFacts(facts: StateQualityFacts, key: string): QualityControlFacts | undefined {
  for (const k of [sanitizeQualityControlKey(key), key]) if (Object.hasOwn(facts.controls, k)) return facts.controls[k];
  return undefined;
}

/**
 * The text with every e-mail address, URL query and URL fragment replaced by the collector's pseudonym.
 * Live findings carry names and keys in this form, so one link named by an address does not stop the run.
 */
export const pseudonymised = sanitizeQualityControlKey;
