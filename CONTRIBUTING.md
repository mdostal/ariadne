# Contributing to Ariadne

Thanks for helping. Bug reports, docs fixes and pull requests are all welcome.

## Set up

You need Node 22.5 or later and git. Chromium comes from Playwright.

```sh
git clone https://github.com/mdostal/ariadne.git && cd ariadne
scripts/env.sh npm ci
scripts/env.sh npx playwright install chromium
```

`scripts/env.sh <command>` runs a command with every write (HOME, TMPDIR, Playwright's browsers,
the npm cache and `ARIADNE_HOME`) under one folder, so the tests never touch your real home
directory or `/tmp`.

- **The folder:** `ARIADNE_HOST_ROOT` sets it. It defaults to `.scratch/host` in your checkout,
  which git ignores.
- **On the maintainer's machine** it is `/pantheon`.
- **More detail:** [docs/contributing-tests.md](docs/contributing-tests.md).

## Check a change

```sh
scripts/env.sh npm run typecheck
scripts/env.sh npm test                       # the unit and integration suite; it crawls a local fixture app, with no network
scripts/env.sh npm --prefix ui ci             # the review UI, if you touched ui/
scripts/env.sh npm --prefix ui run test:e2e
```

CI runs the typecheck and the unit suite on every push and pull request.

## What a change needs

- **A test.** Integration tests crawl `test/fixtures/server.ts`, never a real site. Add new fixture
  pages under `/v2/` (see [test/fixtures/README.md](test/fixtures/README.md)).
- **Docs.** Update the doc that describes the behaviour (`docs/`), and `CHANGELOG.md` for anything
  a user would notice.
- **Safety stays on.** Don't weaken the crawl safety rules: no mutating requests, no destructive
  controls, robots.txt and polite pauses. A change that needs an exception makes it a config
  option that is off by default, and says why in [docs/decisions.md](docs/decisions.md).
- **No secrets or real user data.** Keep them out of code, fixtures, logs and screenshots. Configs
  for signed-in crawls point at test users only, and session files live under `ARIADNE_HOME/auth`.

## Pull requests

Branch from `dev` and open the pull request against `dev`. `main` holds releases. Keep each
pull request to one change, and describe how you checked it.

## Conduct

Please follow the [code of conduct](CODE_OF_CONDUCT.md).
