import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseReviewRound, ReviewConfigError, runReviewRound } from '../review/round.ts';

export const REVIEW_USAGE = `  ariadne review --config <file> --repo <name>
                (starts each target's server from the config, runs the configured passes of crawl,
                 contrast, digest and check, then writes <outDir>/README.md. Targets, the date and
                 the change note come from the config, not from this command.)`;

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export async function reviewCommand(rest: string[]): Promise<number> {
  let values: { config?: string; repo?: string };
  try {
    ({ values } = parseArgs({
      args: rest,
      allowPositionals: false,
      options: { config: { type: 'string' }, repo: { type: 'string' } },
    }));
  } catch (e) {
    console.error(`${(e as Error).message}\nUsage:\n${REVIEW_USAGE}`);
    return 2;
  }
  if (!values.config || !values.repo) {
    console.error(`Usage:\n${REVIEW_USAGE}`);
    return 2;
  }
  try {
    const file = parseReviewRound(readFileSync(values.config, 'utf8'));
    const workspace = resolve(dirname(resolve(values.config)), file.workspace ?? '.');
    await runReviewRound(file, { repo: values.repo, workspace, ariadneDir: REPO_ROOT });
    return 0;
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    return e instanceof ReviewConfigError ? 2 : 1;
  }
}
