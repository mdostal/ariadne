# Running the tests on any machine

The tests and the dev tooling write only under one folder, the **host root**:

1. `ARIADNE_HOST_ROOT`, when you set it (an absolute path other than `/`);
2. else `/pantheon`, when that folder exists (the maintainer's host);
3. else `<repo>/.scratch/host`, which is gitignored.

On a fresh checkout you set nothing: everything lands in `.scratch/host/` inside the repo.

```sh
npm ci
npm ci --prefix ui                                   # only for the ui/ typecheck and e2e
scripts/env.sh npx playwright install chromium       # add --with-deps on a bare Linux box
scripts/env.sh npm run typecheck
scripts/env.sh npm --prefix ui run typecheck
scripts/env.sh npm test                              # the unit suite: long, give it time
```

`scripts/env.sh <command>` resolves the root, exports it as `ARIADNE_HOST_ROOT`, and points every
place a tool writes at it before it runs the command:

| Variable | Default |
| --- | --- |
| `TMPDIR` | `<root>/scratch/tmp` |
| `ARIADNE_HOME` | `<root>/shared/ariadne/home` |
| `PLAYWRIGHT_BROWSERS_PATH` | `<root>/scratch/ms-playwright` |
| `npm_config_cache` | `<root>/cache/npm` |
| `UV_CACHE_DIR` | `<root>/cache/uv` |
| `XDG_CACHE_HOME` | `<root>/cache/xdg` (one the caller set outside the root is dropped) |
| `ARIADNE_SANDBOX_HOME`, and `HOME` | `<root>/scratch/ariadne/sandbox-home` |

You may pre-set any of them, but only to a path under the root; anything else is refused and nothing
runs. `. scripts/env.sh` exports the same values into your current shell (bash or zsh).

Plain `npm test` without `scripts/env.sh` stops before any test runs with "run tests via
scripts/env.sh": its `pretest` check needs `HOME` and `TMPDIR` under the root. After the suite,
`posttest` fails the run when a tool wrote into the sandbox `HOME`, or left Chromium or Playwright
entries in `/tmp` or `/var/tmp`.

To keep the files somewhere else, set the root, for example
`ARIADNE_HOST_ROOT=$HOME/ariadne-host scripts/env.sh npm test`. To clean up, delete the root
(`rm -rf .scratch/host` for the default).

## Tests that need more than the repo

A few tests drive the SimMan judge or real browsers against an external checkout, or need a key.
When their prerequisite is missing (as on a CI runner) they are skipped, and the skip reason names
what is missing. The flayr tiler's tests (`test/ui-quality-flayr-judge.test.ts`) need ImageMagick 7
at `/usr/bin/magick`; Ubuntu ships ImageMagick 6, so they are skipped there. Nothing in the unit suite
calls a paid API or needs a secret.

The UI end-to-end suite (`npm run test:ui`) needs a production build of `ui/` and is not part of
`npm test`.

## CI

`.github/workflows/ci.yml` runs the same steps on `ubuntu-latest` with Node 24: `npm ci`,
Playwright Chromium with its system packages, both typechecks, then the unit suite in three parallel
jobs (`scripts/env.sh node scripts/test-shard.mjs k/3`, which together run exactly the files of `npm test`). It
uses no secrets; the runner has no `/pantheon`, so the root is `.scratch/host`.
