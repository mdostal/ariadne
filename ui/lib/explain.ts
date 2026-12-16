// The "?" explainers (pass 1 graft 2: explain metrics in place). Every text is quoted from the docs that
// already define the term, with the file it comes from; none is written for the UI. The brief named
// docs/guide.md, but that file documents the route guide (`ariadne guide`) and defines none of these terms;
// the definitions live in the README's crawl-sets and crawl-progress sections and in docs/flows.md.
// Backticks of the Markdown source are dropped; the words are the docs' own.

export interface Explainer {
  /** The term, as the label of the "?" control reads it: "What is <term>?". */
  term: string;
  text: string;
  source: string;
}

export const EXPLAIN = {
  jobs: {
    term: "a job that needs you",
    text:
      "A running job with no heartbeat for over 2 minutes reads \"Not responding\" and is checked every 10 s until ariadne jobs list or the worker marks it crashed.",
    source: "README.md, crawl progress",
  },
  crawls: {
    term: "a crawl to finish",
    text:
      "Running: an active (queued or running) job's queue file names this set. It replaces \"Unfinished crawl\". Unfinished crawl: set.json says unfinished (a member stopped early, or members are pending), or running with no active job (the runner died). Resume it with --resume-set.",
    source: "README.md, crawl sets list (badges)",
  },
  scores: {
    term: "stale scores",
    text:
      "A member's scores are stale, or scores-set.json no longer matches the members' graph.json or scores.json. Re-measure the set. Stale: graph changed: graph.json changed since scores.json was written: re-measure.",
    source: "README.md, crawl sets list (badges)",
  },
  measure: {
    term: "not measured",
    text: "A crawled member has no scores.json. On the set: no crawled member has one.",
    source: "README.md, crawl sets list (badges)",
  },
  review: {
    term: "a flow to review",
    text:
      "Suggestions: the flow suggestions the crawler wrote, each once with the viewports that found it. Accepting or rejecting a suggestion goes to the target overlay, never to the file. Not found: the crawl ended (complete or budget-exhausted) without reaching it.",
    source: "README.md (Suggestions) and docs/flows.md (not-found)",
  },
  coverage: {
    term: "coverage",
    text:
      "Coverage per state: unexplored when it was not explored; partial when it was explored but actions were capped or bounded mode's maxDepth stopped it; complete otherwise.",
    source: "README.md, crawl sets list",
  },
  mode: {
    term: "mode",
    text:
      "--mode bounded (the default) caps a crawl by budget.maxStates, timeLimitSec (both counted across resumes) and a hard maxDepth. --mode full ignores those three and needs --session-limit SEC, which is one chunk. --mode flows walks towards each flow declared in the measure config.",
    source: "README.md, modes",
  },
  // pass 2 (graft 3): the terms of the data views, where they appear.
  quintile: {
    term: "Q1 to Q5",
    text:
      "Each raw value is then coloured by its within-set quantile for that leaf: its mid-rank among the set's members of the same viewport class, at the selected scope, cut into fifths (Q1 lowest … Q5 highest). It is a rank inside this crawl set, not a score.",
    source: "README.md, States table (\"relative\" colour)",
  },
  inferred: {
    term: "an inferred edge",
    text:
      "Inferred edges (a link to a known state that was seen but not clicked) are dashed. inferred-from-href: a link to the entry URL of a known state. The target is certain, so it was not clicked again.",
    source: "README.md, App graph, and docs/graph-schema.md, edge notes",
  },
} as const satisfies Record<string, Explainer>;
