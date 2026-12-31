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
                 marked "my default", <ARIADNE_HOME>/scenarios/motion/house-defaults.yaml; one JSON envelope)`;
