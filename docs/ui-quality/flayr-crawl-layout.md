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
