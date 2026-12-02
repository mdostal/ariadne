// The App graph's layout worker (ui-graph-view): elkjs's own worker script, bundled as a Web Worker
// entry. ui/lib/graph-layout.ts creates it with `new Worker(new URL("./elk-layout.worker.ts",
// import.meta.url))`, the form the bundler turns into a separate worker chunk served from /_next/static
// (no CDN). elk-worker.min.js registers its message handler on `self` when it runs in a worker; the
// main thread talks to it through elkjs's elk-api.js (ELK with workerFactory). The layout therefore
// never runs on the main thread. This file runs in the browser only and is never part of src/read.
import "elkjs/lib/elk-worker.min.js";
