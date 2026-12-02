// Path arguments shared by the post-crawl commands merged from main (digest, contrast, guide).
import { existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** A run directory or a graph.json path -> [graph.json path, run directory]. */
export function graphPaths(p: string): [string, string] {
  return existsSync(p) && statSync(p).isDirectory() ? [join(p, 'graph.json'), p] : [p, dirname(p)];
}
