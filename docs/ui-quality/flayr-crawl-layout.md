# The layout a flayr crawl must use to be judged

`flayr-judge-once` cuts tiles only from a signed-in crawl of a pinned Preview deployment, and it reads the pin record
from one place only: the Ariadne home the crawl ran with. That home is found from the run folder's location, never
from a flag. A crawl made with any other layout is refused (`pin-record`, `not-a-pin-run`, `pin-mismatch`).

## The layout

Pick one base folder `<X>` for the crawl (a lane folder, for example `/pantheon/scratch/ariadne/lanes/signin`).

| What | Where | How it gets there |
|---|---|---|
| Ariadne home | `<X>/home` | `ARIADNE_HOME=<X>/home` for every command below |
| Runs folder | `<X>/<folder>` (for example `<X>/runs` or `<X>/live-runs`) | `ARIADNE_RUNS=<X>/<folder>` for the crawl |
| One run | `<X>/<folder>/<run>` | written by the crawl |
| Pin record | `<X>/home/pins/<name>.json` | `ariadne pin record --name <name> --repo <owner/repo> --pr <n> ...` with the same `ARIADNE_HOME` |

So the Ariadne home is the run folder's grandparent plus `home`: `dirname(dirname(<run>))/home`. Links are resolved
first (the real path of the run folder counts).

The pin record must be:

- a regular file (not a link), mode `0600`, owned by the user who cuts the tiles;
- in a `pins` folder no one else can write (`0700`);
- `pinVersion` 1, with a Preview `environment`;
- the same `name`, `url`, `repo`, `pr`, `branch`, `commit`, `deploymentId` and `recordedAt` as the snapshot's citation.

The crawl must cite that record: run it with `ARIADNE_PIN=<name>` (or `pin.name` in the config) and **without**
`ARIADNE_PIN_URL`, so the snapshot's `pin.source` is `record`. A crawl given `ARIADNE_PIN_URL` cites `pin.source:
env`; the tiler still requires the record above to be present and equal, so record the pin first either way.

The run must also be signed in as one `+clerk_test` address on a Clerk development instance
(`<slug>.clerk.accounts.dev`), with `snapshot.target` flayr and `startUrl` on the pin's origin.

## The shared home (the crawl of record)

The pin crawl that the story judges uses the shared home, so `<X>` is `/pantheon/shared/ariadne`:

| Setting | Value |
|---|---|
| `ARIADNE_HOME` | `/pantheon/shared/ariadne/home` |
| `ARIADNE_RUNS` | `/pantheon/shared/ariadne/runs` |
| Pin record | `/pantheon/shared/ariadne/home/pins/<name>.json` |

In this order:

1. Before the first chunk, record the pin into that home:
   `ARIADNE_HOME=/pantheon/shared/ariadne/home ariadne pin record --name <name> --repo <owner/repo> --pr <n> ...`.
   The full flags are in `docs/pinned-crawls.md` (branch `feat/signed-in-pinned-preview`). Today the home is empty (mode 0700) and the
   runs folder does not exist yet; the crawl makes it.
2. Run every chunk with `ARIADNE_HOME=/pantheon/shared/ariadne/home`, `ARIADNE_RUNS=/pantheon/shared/ariadne/runs` and
   `ARIADNE_PIN=<name>`, and without `ARIADNE_PIN_URL`.
3. Straight after the first chunk, before any more chunks and before cutting tiles, run `--check-run` on its run folder
   (below). Stop and fix the layout if it is not eligible.

**Do not move, copy or rename a run folder after the crawl.** The pin record is found from where the run folder is
(its grandparent's `home`), and a tile list records each run folder's path and hashes. A folder moved elsewhere is
refused, and one moved beside another home would be checked against the wrong record.

## Example

```sh
X=/pantheon/scratch/ariadne/lanes/signin
export ARIADNE_HOME=$X/home
ariadne pin record --name flayr-trial --repo <owner/repo> --pr <n>
ARIADNE_PIN=flayr-trial ARIADNE_RUNS=$X/live-runs ariadne crawl ...   # no ARIADNE_PIN_URL
```

## Checking a run before cutting tiles

```sh
node --import tsx scripts/ui-quality/flayr-tiles.ts --check-run <run folder> [--check-run <run folder> ...]
```

It prints, per run: the run folder, the runs folder, the Ariadne home it expects, the pin record path it looked for
(present or MISSING), the snapshot's pin name and source, and a verdict: `eligible: member ...` or
`NOT eligible [<rule>]: <why>`. It exits 0 when every run is eligible and 1 otherwise. It reads only; it writes
nothing and sends nothing.

## The one run: what the operator commits, and when

The story is judged once (planner decision 23). The spend ledger on the host
(`/pantheon/shared/ariadne/ui-quality/spend-ledger.jsonl`) enforces that, so it must never be rolled back to an older
copy. A rollback would erase the session's reservation and reopen the story. The committed copy
`docs/ui-quality/spend-ledger.jsonl` and the gate's `<gate>.used.json` guard against that, but only once they are
committed. So:

- As soon as the first tile session prints `session <id>: reserved USD ...`, and it also prints `commit now, ...`:
  run `node --import tsx scripts/ui-quality/ledger.ts copy`, then commit `docs/ui-quality/spend-ledger.jsonl` and
  `<gate>.used.json` (beside the committed gate record) on the plan branch. Do this while the session runs, not at
  integrate.
- Commit the ledger copy again after each resumed run and after any `flayr-judge.ts settle-dead`.
- Never restore the host ledger from a backup that is older than the committed copy. `ledger.ts check` refuses a
  committed copy that holds a line the host lacks.

## A session folder with no reservation

A session killed before its reservation line leaves a session folder (a `reserving` journal, nothing else) and an id lock
file beside the ledger. Nothing was reserved, no key was resolved and nothing was sent: `settle-dead` says so, `--resume`
of that folder is refused, and a fresh session starts as if it were not there. Both may be deleted.

A session killed right after its reservation line wrote no `<gate>.used.json`. The run that resumes it (after
`settle-dead`) writes the marker and prints the "commit now" line; commit then.

