// The run queue's file type (contract C9), in a module with no runtime dependencies, so src/read
// (loadQueue, ui-crawl-progress) can name it: nothing reachable from src/read/index.ts may pull in
// Playwright, the crawler or node:sqlite, and src/crawl/queue.ts imports all three. The run queue
// itself (validation, enqueue, the worker) is src/crawl/queue.ts, which re-exports this type.

// ---------- C9 (verbatim) ----------

export interface QueueJob {                // ARIADNE_HOME/queue/<id>.json, IMMUTABLE once written
  jobVersion: 1; id: string;               // `${UTC stamp}-${rand4}`
  kind: 'crawl-set-chunk' | 'exemplar-batch';   // only lock-taking work is queued
  target: string; setId: string | null; createdAt: string; createdBy: 'cli' | 'ui';
  args: string[];                          // validated `crawl` argv (no shell)
  repeat: { until: 'frontier-empty' | 'once'; maxChunks: number | null };
}
