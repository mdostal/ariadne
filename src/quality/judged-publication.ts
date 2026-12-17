// The reader's side of the publication of judged.json (contract Q3, story triage-and-judge, review 2 finding 1).
// A tile session replaces judged.json in several run folders, which no rename can do at once. While it does, each of
// those folders holds a pointer (judged.pending.json) to the publication record in the session folder; the writer
// (scripts/ui-quality/judged-publish.ts) removes the pointers only when every member is published or restored. So a
// judged.json beside a pointer is not accepted: the publication is running, or it died and has to be recovered
// (flayr-judge.ts recover --run <run folder>). This module only reads: src/read may use it.
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const JUDGED_FILE = 'judged.json';
/** Present in a run folder only while a publication of its judged.json is unfinished. */
export const JUDGED_PENDING_FILE = 'judged.pending.json';

export type PublishedJudged =
  | { status: 'absent' }
  | { status: 'ok'; text: string }
  | { status: 'pending'; message: string };

const exists = (file: string): boolean => lstatSync(file, { throwIfNoEntry: false }) !== undefined;

function regularText(file: string): string | null {
  const st = lstatSync(file, { throwIfNoEntry: false });
  if (st === undefined) return null;
  if (!st.isFile()) throw new Error(`${file} is not a regular file`);
  return readFileSync(file, 'utf8');
}

/**
 * The published judged.json of a run folder. Read, then the pointer, then read again: a change between them is
 * pending. `read` gives the file's text, or null when there is none; src/read passes its own confined reader.
 */
export function readPublishedJudged(
  runDir: string, read: () => string | null = () => regularText(join(runDir, JUDGED_FILE)),
): PublishedJudged {
  const pending = (why: string): PublishedJudged => ({
    status: 'pending',
    message: `${JUDGED_FILE} of this run is not published: ${why} (flayr-judge.ts recover --run <run folder> finishes or undoes a publication that died)`,
  });
  const first = read();
  if (exists(join(runDir, JUDGED_PENDING_FILE))) return pending(`${JUDGED_PENDING_FILE} says a publication is unfinished`);
  if (read() !== first) return pending('it changed while it was read');
  return first === null ? { status: 'absent' } : { status: 'ok', text: first };
}
