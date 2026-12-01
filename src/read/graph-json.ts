// JSON-only graph readers. This module and everything under src/read never import node:sqlite, so
// the UI bundle stays free of it (D2); src/store.ts re-exports readGraphJson for existing callers.
import { readFileSync } from 'node:fs';
import type { Graph } from '../model.ts';
import { SCHEMA_VERSION } from '../model.ts';

/** The one version rule: a graph of any other schemaVersion is refused. */
function checked(g: Graph | null | undefined, where: string): Graph {
  if (g?.snapshot?.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(`Unsupported graph schemaVersion ${g?.snapshot?.schemaVersion}${where} (expected ${SCHEMA_VERSION})`);
  }
  return g;
}

/** The graph in the text of a graph.json. */
export function parseGraphJson(text: string): Graph {
  return checked(JSON.parse(text) as Graph | null, '');
}

/**
 * Decoded from bytes: readFileSync(path, 'utf8') refuses a file of more UTF-8 bytes than V8's string
 * limit, which a non-ASCII graph within the limit in characters can have (docs/graph-schema.md, "Size limit").
 */
export function readGraphJson(path: string): Graph {
  return parseGraphJson(readFileSync(path).toString('utf8'));
}

/** The graph inside the text of a run directory's checkpoint.json (a crawl has graph.json only once it finishes). */
export function parseCheckpointGraph(text: string): Graph {
  return checked((JSON.parse(text) as { graph?: Graph } | null)?.graph, ' in checkpoint');
}
