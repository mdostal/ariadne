// The `ariadne motion` usage text, apart from src/motion/cli.ts so the CLI's usage loads none of the motion code.
export const MOTION_USAGE =
  `  ariadne motion offer <run-dir|set-dir|set-id> [--kinds k1,k2] [--per-kind N]
                (beta, D24; motion-offer.json per member run, docs/motion-offer.md: the kinds of motion the
                 stored crawl shows, each from a named field, and N options per offered kind (default 10,
                 1 to 50) from the pinned public catalogue (configs/motion-catalogue.json, fetched by
                 scripts/motion-catalogue.sh), ranked by your <ARIADNE_HOME>/scenarios/motion/house-defaults.yaml,
                 then picks elsewhere, panel means and liveliness. --kinds replaces the offered kinds; kinds the
                 graph cannot show are listed as "ask the person". Private motion-transitions entries are listed
                 apart with "spotted here: n" when the judge's checkout is there. Read only, offline)
  ariadne motion picks --json -- <snapshot id>
                (beta, the offer page's save: reads a JSON body from stdin (at most 1 MiB), checks it against the
                 pinned catalogue and the run's motion-offer.json, and writes motion-picks.json and, for picks
                 marked "my default", <ARIADNE_HOME>/scenarios/motion/house-defaults.yaml; one JSON envelope)
  ariadne motion apply <motion-picks.json> --out <dir> [--map <kind>=<css>]...
                (beta, D24; a patch for a person to apply, docs/motion-offer.md "Applying picks": motion.css,
                 motion.js, class-map.json, reduced-motion.css, motion-guard.test.mjs and CHANGES.md, from the
                 picks, the motion-offer.json beside them and the pinned catalogue. --map gives a kind's selector
                 list (instead of the offer's samples). A private pick is its import line and class names only.
                 --out must be new or empty. Never pushes; reads the run only. Exit 0 written, 1 refused
                 (nothing written) or a write that failed, 2 usage error)
  ariadne motion apply --check <url> --patch <dir> [--run <dir>] [--json]
                (beta; loads <url>, a build with the patch applied, in headless Chromium (GET and HEAD only, that
                 origin only) and reports per pick: present, its transition against the spec, the reduced-motion
                 end state, the focus twin of a hover, nothing outside its container moving; joins the run's
                 motion.json when --run has one. Exit 0 pass, 1 findings, 2 usage or error)`;
