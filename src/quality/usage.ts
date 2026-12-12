// The `ariadne check` usage text, apart from src/quality/cli.ts so the CLI's usage needs none of the
// check code (src/cli.ts loads that only for `ariadne check`: triage reads scripts/ui-quality files).
export const CHECK_USAGE =
  `  ariadne check <run-dir|set-dir|set-id>
                (findings.json per member run from graph.json, measures.json and, when the crawl recorded it,
                 quality-facts.json: page overflow, target size, chrome share, names, landmarks, navigation
                 drift, overlap and edge flags; with the facts also clipped text, text size and contrast;
                 docs/quality.md.
                 Reads stored files only: no browser, no network)
  ariadne check --triage <run-dir|set-dir|set-id>... --out <dir> [--overlay <yaml>[,<yaml>...]]
  ariadne check --triage --capture-index <index.json> --out <dir> [--checks <dir>] [--earlier <file>]
                (triage.json (contract Q4) from stored findings.json or a capture index using
                 scenarios/ui-quality/triage.yaml only; no r/min/seed flags, no browser, no network)`;
