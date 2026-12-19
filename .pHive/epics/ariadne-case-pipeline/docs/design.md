# Case pipeline: design notes

Program view: `.pHive/roadmap/ariadne-god.md` (D-G6). Stories: `../epic.yaml`.

## Today's flow (kit, dostal-tools `skills/ariadne-ui-overhaul/`)

1. `kit/pass.sh <config> <label>`: crawl desktop, grep the log for the crawl set id, resume for
   mobile, then contrast, digest, measure and chart per viewport (most output to `/dev/null`), then
   `summarize.py --save` appends a `metrics.jsonl` row and the script prints `pass-done`.
2. `panel/make_pack.py` + `pack_pages.sh` + `shot.mjs` build the evidence pack; `panel/judge.sh`
   runs 6 blind `claude -p --allowedTools Read` judges; `aggregate.py` gives means, floors and a
   Wilcoxon test.
3. `case_to_ariadne.py` copies metrics and scores-only cohort files into a shared cases folder and
   writes `numbers.json` and `case.json`; `check_case.mjs` resolves the case with the site renderer.
4. An import step copies cases into `site/cases/` (ariadne#31, released in #33).

## Target flow (Ariadne commands)

```
ariadne pass  --config app.json --label p1 --out passes/p1     -> pass.json, metrics.jsonl
ariadne pass  --config app.json --label p3 --out passes/p3
ariadne compare passes/p1 passes/p3 --md                         -> route-compare.md
ariadne pack  passes/p3                                          -> pack/ (optional)
ariadne panel run passes/p3/pack --judge "<cmd>"                 -> cohort-*.json (optional)
ariadne case build --id app --app p1=passes/p1,p3=passes/p3 --out cases/
ariadne case check cases/app
ariadne case publish cases/app --site <site checkout> --merged <PR URL>
```

Every command prints a C11 JSON envelope with `--json` and exits non-zero on failure, so agents never
parse logs. The MCP server exposes build and check (`ariadne-mcp` `mcp-case-tools`); publishing stays
a person's step.

## Shared code with the site

`site/src/pages/cases.mjs` holds `resolveCase`, `caseBody` and `casesBody`. The resolver and schema
move to `src/cases/` so the CLI and the site build share one implementation; the HTML templates stay
in `site/`.

## The panel and Proteus

The panel is judgment, not measurement, and needs a model. Ariadne ships the prompts, personas,
schema and statistics, and calls whatever judge command the user gives it; it never calls a model API
itself. Under Pantheon, `pan-heimdall-lanes` picks the lane. Proteus, a persona-swarm god in spec
phase, overlaps with this; when it is live the panel can delegate to it (operator decision 5 in the
roadmap).

## Rules carried over from the overhaul

- Publish a case only when its work is merged.
- Screenshots show fictional data only.
- Panel files are scores only; no judge free text or private route ids.
- A private repository's case has no repo or PR link.
- Every number on a card resolves to a sourced figure, or the build stops.
