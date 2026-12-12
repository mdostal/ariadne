// The reader of a run's live facts (contract Q2, <run folder>/quality-facts.json) for `ariadne check`
// (story check-live-rules). The shape and the version rule (an unknown schema or kind is refused) are the
// writer's own parser's, src/crawl/quality-facts.ts; this module adds the file handling and the lookup.
// It reads one file: no browser, no network.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  parseQualityFactsFile, QUALITY_FACTS_FILE, QualityFactsError, sanitizeQualityControlKey,
  type QualityControlFacts, type QualityFactsFile, type StateQualityFacts,
} from '../crawl/quality-facts.ts';
import { EMAIL_PATTERN } from './findings-format.ts';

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
 */
export const pseudonymised = sanitizeQualityControlKey;

function redactToken(match: string): string {
  return `<redacted:${createHash('sha256').update(match).digest('hex').slice(0, 8)}>`;
}

/**
 * After collector redaction, a dotted handle right after `|` or `/` (such as `link|@acme.studio|0` or
 * `/u/@jane.doe`) still matches the writer's EMAIL_PATTERN. Redact each matching segment so the writer's
 * scan does not refuse the run, without loosening the scan itself.
 */
function redactRemainingEmail(text: string, sep: '|' | '/'): string {
  if (!EMAIL_PATTERN.test(text)) return text;
  const partPattern = sep === '|' ? /[^\s|@"'<>()]*@[^\s|@"'<>()]*/g : /[^\s/@"'<>()]*@[^\s/@"'<>()]*/g;
  return text.split(sep).map((part) => part.replace(partPattern, redactToken)).join(sep);
}

/** Live-finding form of a Control.key: collector pseudonyms, plus any handle that EMAIL_PATTERN still matches. */
export function safeControlKey(key: string): string {
  return redactRemainingEmail(sanitizeQualityControlKey(key), '|');
}

/** Live-finding form of a Control.name: collector pseudonyms, plus any handle that EMAIL_PATTERN still matches. */
export function safeControlName(name: string): string {
  return redactRemainingEmail(sanitizeQualityControlKey(name), '|');
}

/** Live-finding form of a route path: collector pseudonyms per segment, plus any handle EMAIL_PATTERN matches. */
export function safeRoutePath(path: string): string {
  return redactRemainingEmail(path.split('/').map(sanitizeQualityControlKey).join('/'), '/');
}
