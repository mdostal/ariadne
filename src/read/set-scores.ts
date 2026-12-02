// Reading a crawl set's scores-set.json (C2 SetScoresFile) for C11 loadSetScores (ui-app-overview).
//
// Like everything under src/read: no path to node:sqlite, and the file is read through openIn()
// (readTextIn), which refuses a symlink or a path outside the runs root. loadSetScoresIn takes a root,
// so it is not re-exported from src/read/index.ts; createReadApi() calls it after its readSet() has
// checked the set id with isSetId and read set.json under the same root.
import type { SetScoresFile } from '../measure/scores.ts';
import { setScoresFileError } from '../measure/scores.ts';
import { PathEscapeError } from '../paths.ts';
import { UnsupportedScoresError } from './scores.ts';
import { isSetId, NoScoresError, NotFoundError, readTextIn } from './validate.ts';

/**
 * <runs root>/sets/<setId>/scores-set.json, validated (setScoresFileError) and checked to be this
 * set's file. Throws NotFoundError for a malformed id or a file or directory that is a symlink or
 * resolves outside the runs root; NoScoresError (a NotFoundError) when the set has no scores-set.json
 * (it was never measured as a set); UnsupportedScoresError for a file that is not JSON, not a
 * SetScoresFile, or another set's (re-measuring the set rewrites it). Writes nothing.
 * @internal src/read/index.ts only (takes a root).
 */
export function loadSetScoresIn(root: string, setId: string): SetScoresFile {
  if (!isSetId(setId)) throw new NotFoundError('No crawl set with that id');
  let text: string | null;
  try {
    text = readTextIn(root, 'sets', setId, 'scores-set.json');
  } catch (e) {
    if (e instanceof PathEscapeError) throw new NotFoundError(`No crawl set ${setId}`);
    throw e;
  }
  if (text === null) throw new NoScoresError(`Crawl set ${setId} has no scores-set.json: run \`ariadne measure ${setId}\``);
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    throw new UnsupportedScoresError(`scores-set.json of crawl set ${setId} is not JSON; re-measure the set`);
  }
  const why = setScoresFileError(file);
  if (why !== null) throw new UnsupportedScoresError(`scores-set.json of crawl set ${setId} is not a set scores file (${why}); re-measure the set`);
  if ((file as SetScoresFile).setId !== setId) throw new UnsupportedScoresError(`scores-set.json of crawl set ${setId} belongs to another set; re-measure the set`);
  return file as SetScoresFile;
}
