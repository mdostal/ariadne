# Ariadne standalone: design notes

Program view: `.pHive/roadmap/ariadne-god.md`. Stories: `../epic.yaml`.

## Problem

| Gap | Evidence |
|---|---|
| Not installable from a registry | `package.json` has `"private": true`; README "Quick start" is clone + `npm ci` |
| Host layout leaks into runtime | `src/host-root.mjs:19` `DRAGON_ROOT = '/pantheon'`, used when the folder exists; the fallback `LOCAL_ROOT` is `<repo>/.scratch/host`, which would sit inside `node_modules` for an installed package |
| Shared browser store | `scripts/env.sh` sets `PLAYWRIGHT_BROWSERS_PATH` to `<root>/scratch/ms-playwright`, a store other tools share; any `playwright install` there deletes revisions whose owning playwright-core is not linked (a Chromium revision another worktree needed was removed on 2026-12-18) |
| Node version | `engines.node >= 24`, but nothing stops an older node before tsx fails with an obscure error |
| Load tuning | `maxLoadAvg: 30` default (`src/config.ts:523`) suits one 32-core host only |
| Queueing across processes | One crawl lock per machine; agents built an external FIFO ticket script with live slot counts to share the host |

## Approach

- **Runtime versus dev tooling.** The host rule (`scripts/env.sh`, `src/host-root.mjs`, test
  pre-checks) is dev tooling for this repo and stays. The runtime CLI reads only `ARIADNE_*` variables
  and XDG/home defaults. Pantheon deployments set `ARIADNE_HOME` and `ARIADNE_RUNS` explicitly in the
  compose service.
- **Default locations** (installed package): `ARIADNE_HOME` = `$XDG_DATA_HOME/ariadne` or
  `~/.ariadne` (existing users keep `~/.ariadne` if it exists); runs = `<ARIADNE_HOME>/runs`; browsers
  = `<ARIADNE_HOME>/browsers`. A git checkout run through `scripts/env.sh` keeps today's layout.
- **Browsers.** Ariadne passes its own store as `PLAYWRIGHT_BROWSERS_PATH` to every Playwright call
  it makes, so Playwright's registry GC only ever sees Ariadne's own links. `--shared-ok` exists for
  hosts that insist on one store, guarded by a before/after listing.
- **Packaging.** Keep the tsx launcher for the launch (no build step, matches today), ship compiled
  JS later (`sa-compiled-dist`). The package includes skills and the Claude plugin manifest so
  `ariadne agent init` can copy them (see `ariadne-skills`).
- **Name.** `ariadne` is taken on npm. Recommended `@mdostal/ariadne`; the bin stays `ariadne`.

## Out of scope

The Tauri desktop app and its release workflow stay in `ariadne-distribution` (wave 3).

## Risks

- Moving the default `ARIADNE_HOME` for installed packages must not orphan existing `~/.ariadne` data;
  the rule above keeps `~/.ariadne` when it already exists.
- npm provenance needs the publish workflow on GitHub-hosted runners; if Actions billing blocks
  private repos again it does not affect this public repo, but the operator must hold the npm token
  (through Portunus, never in the repo).
