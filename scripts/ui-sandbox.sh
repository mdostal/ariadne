#!/usr/bin/env bash
# scripts/ui-sandbox.sh: a private, fail-closed instance of the Ariadne UI for the ui-quality-passes plan
# (story sandbox-start-fail-closed; contract C6). A model clicks inside it, and the UI's write paths spawn
# the binary in ARIADNE_BIN with the server's whole environment (ui/lib/ariadne.ts). So `start` serves
# nothing unless that binary is the stub its mode calls for, the home and runs folders it serves are the
# instance's own, and the server's environment is an allowlist that holds no key.
#
# Usage (run it through scripts/env.sh):
#   scripts/ui-sandbox.sh build
#   scripts/ui-sandbox.sh seed
#   scripts/ui-sandbox.sh start [--build <sha | folder>] [--mode look|act|perf] [--port N] [--with-viewer-guide]
#   scripts/ui-sandbox.sh start [--build <sha | folder>] --mode perf --data local-real --source <folder> [--port N]
#   scripts/ui-sandbox.sh stop <state file | instance folder>
#
# build   Builds the commit HEAD names into its own immutable folder <root>/builds/<sha> (the full
#         40-character SHA; story sandbox-build-by-sha). It refuses a dirty tree (`git status --porcelain`
#         prints anything, untracked files included), so the folder's name is the commit its files came
#         from, and it refuses an existing builds/<sha>: a build folder is never overwritten, and nothing
#         here deletes one. The commit is exported (`git archive`) into a workspace <root>/builds/.tmp-<sha>-*
#         and built there (`npm ci --ignore-scripts` at the root and in ui/, then `npm run build` in ui/,
#         never `npm install`; no dependency install script runs: at this commit only the root lockfile
#         has any, esbuild's binary check for tsx and fsevents for macOS, and the UI build uses neither), so the checkout's ui/.next and ui/node_modules are never touched and a server running
#         from another build keeps serving. The finished folder is assembled in the workspace and renamed
#         into place, so builds/<sha> exists whole or not at all:
#           standalone/            Next's standalone tree: standalone/ui/server.js with .next/static beside it
#           bin/ariadne            copies of the two stubs at that commit (ui/e2e/fixtures/bin), the only
#           bin/ariadne-deny-all   binaries an instance of this build ever runs
#           build.json             build_sha, built_at, wall_s, load_avg_start, load_avg_end, size_bytes
#         git runs with no global or system configuration or attributes file, a non-empty
#         .git/info/attributes is refused (git archive would apply it), and the exported stubs and their
#         copies are checked against the commit's blobs. One build runs at a time (a kernel flock on
#         <root>/builds/.lock, a regular file, held by every process of the build); with it held, stale
#         .tmp-<sha>-* workspaces of a killed build are removed. The workspace is removed at the end,
#         whatever the outcome. The final rename never replaces an existing builds/<sha>, not even an empty
#         folder. build prints the wall time with the load average beside it and the
#         folder's size on disk (stderr), then the folder's path as its last line of stdout.
# seed    Builds the one data set every capture, sweep, judging session and performance script reads (story
#         sandbox-seed-freeze; contract C16), once: <root>/seed with home/, runs/ and seed-index.json. A crawl
#         stamps its ids from the clock, so the seed is frozen under its id and archived, never regenerated:
#           - a seed exists: it must verify (its files hash to the seed_id its index names, and that is the
#             committed id when one is committed), and its archive, when present, must hash to its .sha256
#             (a missing .sha256 or a mismatch: archive-corrupt); then seed does nothing (it only rewrites a
#             missing archive from the seed) and prints the id. A seed that does not verify is refused, not
#             rebuilt. A seed file with more than one hard link, or a REAL-DATA marker anywhere in a seed,
#             is refused wherever a seed is verified.
#           - no seed, an archive: restored (the archive folder must be private first: archive-not-private).
#             The committed id names the archive (none of it: seed-lost);
#             with no committed id, the only archive (more than one: archive-ambiguous). The tar must hash to
#             its .sha256 and hold only folders and regular files under home/, runs/ and seed-index.json; it
#             is extracted into a workspace, verified as that id, frozen and renamed into place.
#           - neither: generated. The disk budget (SEED_DISK_BUDGET_BYTES) is written to
#             <root>/seed-build.json and twice it must be free under the root and the archive folder; then
#             `node --import tsx ui/e2e/fixtures/make-sandbox-seed.ts <ws>/seed` runs in a workspace
#             <root>/.seed-tmp-* with an allowlisted environment whose ARIADNE_HOME, ARIADNE_RUNS and
#             ARIADNE_LOCK are <ws>/seed/home, <ws>/seed/runs and <ws>/seed/crawl.lock (never the caller's
#             home or the machine-wide lock). It runs the nine e2e generators and the worst-case generator,
#             then crawls the fixture app on 127.0.0.1 at desktop, tablet and mobile at the budget written in
#             that file and measures it, and prints the index summary. seed writes seed-index.json from it
#             (schema 1, seed_id, sets), checks that every params value names an id the seed holds, computes
#             seed_id, makes the seed read-only (folders 0500, files 0400), writes the archive
#             <archive>/<seed_id>.tar with <seed_id>.sha256 (and <seed_id>.build.json), and renames the seed
#             into place. The log is <root>/seed-build.log; the record (budget, free space, wall time, load
#             average, the crawl's budget and states per member, sizes of the seed and the archive) is
#             <root>/seed-build.json. Its last line of stdout is the id, to commit as the one line of
#             scenarios/ui-quality/seed.id. One seed runs at a time (a kernel flock on <root>/seed.lock).
#         Replacing a seed is a deliberate act outside this script: remove the seed, its archive and the
#         committed id together, then run seed. Nothing here deletes a seed or an archive.
#         The chart site and the guide client (story sandbox-viewer-guide). Once the seed verifies (in each of the
#         three cases above), seed also keeps what `start --with-viewer-guide` serves, per seed id and build SHA, in
#         <root>/derived/<seed_id>/<build_sha>/, outside the hashed seed tree (seed_id never covers it):
#           chart/            what `node bin/ariadne.js chart <seed>/runs/<snapshot> --out <dir>` wrote: the real
#                             command, of the snapshot the seed index's default set names for viewer-graph.loaded
#           guide/client.js   what GET /client.js of `node bin/ariadne.js guide serve --config
#                             test/fixtures/configs/sandbox-guide.json <seed>/runs/<snapshot of guide-card.loaded>
#                             --host 127.0.0.1 --port 0` answered (that server is stopped at once)
#           derived.json      schema 1, seed_id, build_sha, built_at, chart_snapshot, guide_snapshot, and files:
#                             every file's path and SHA-256
#         <build_sha> is the commit HEAD names. It is built only when <root>/builds/<build_sha> exists and the tree is
#         clean (`git status --porcelain` prints nothing, untracked files included), so the files are those that
#         commit produces; otherwise, and when the default set names no such snapshot, a note says why and nothing is
#         written (seed still exits 0 with the id). The commands run from the repository with an allowlisted
#         environment (PATH, and HOME and TMPDIR inside a workspace <root>/derived/.tmp-*), read the seed only (it is
#         verified as the same id afterwards), and the folder is frozen (folders 0500, files 0400) and renamed into
#         place. An existing folder must verify against its derived.json (derived-mismatch otherwise) and is never
#         rebuilt or replaced: a second seed builds nothing, and an instance started later on the same build serves
#         the same bytes even after src/viewer or src/guide-client changed. UIQ_SANDBOX_CHART_REPO (test-only, with a
#         root other than the default) names a stand-in checkout whose bin/ariadne.js runs instead; no clean check.
#         seed_id: SHA-256 (hex) over the lines "<path> <file SHA-256 hex>\n", one per regular file under
#         home/ and runs/ (<path> relative to the seed folder, sorted by its UTF-8 bytes), followed by the line
#         "seed-index.json <SHA-256 hex of seed-index.json with its seed_id value blanked to "">\n".
#         The archive folder is <host root>/shared/ariadne/ui-quality/seed-archive (outside the working scratch).
# start   Creates the instance <root>/i-<port> with home/ and runs/, populates it, starts the standalone
#         server of a build folder as the leader of its own process group, waits for a 200 on /, writes
#         <instance>/state.json (contract C6) and prints that file's absolute path as its last line of stdout.
#   --build A 40-character SHA (served from <root>/builds/<sha>) or a folder that resolves to
#           <root>/builds/<40-character SHA>. Without it, the build of the commit HEAD names. The server is
#           <build>/standalone/ui/server.js and ARIADNE_BIN is the build's own copy of the mode's stub,
#           never the working tree's file, so a kept build keeps the stub it was built with. Before anything
#           is created, both copies must be regular files whose blobs are the commit's stubs and
#           build.json must name the folder's SHA; the server folder is re-checked just before the server
#           starts, and entered with cd -P.
#   --mode  look (default) and perf run the deny-all stub (<build>/bin/ariadne-deny-all, a copy of
#           ui/e2e/fixtures/bin/ariadne-deny-all), which exits non-zero and starts nothing; act runs the e2e
#           stub (<build>/bin/ariadne, a copy of ui/e2e/fixtures/bin/ariadne).
#   --data  fixture (default): `start` populates the instance itself, from the seed, before the server
#           listens: it copies <root>/seed's home/, runs/ and seed-index.json into the instance (files 0600,
#           folders 0700), recomputes seed_id over the copy and refuses unless it equals both the id the
#           copied index names and the committed id (scenarios/ui-quality/seed.id at HEAD; <root>/seed.id
#           for a test root); refuses a set.json under runs/ whose runDir or configPath resolves outside the
#           instance; sets heartbeatAt to the start time in each home/jobs/<id>.json that an index entry
#           marked `clock: restamped` names, and in no other file (the seed itself never changes); then
#           writes content_sha256 (after the copy and the restamp) and seed_id. The default root always
#           serves the seed. A root other than the default serves <root>/seed when it holds seed/ or seed.id
#           (seed.id without seed/: no-seed); such a seed is the caller's choice, so the instance gets the
#           empty marker <instance>/TEST-SEED and state.json's optional field test_seed: true (absent, that
#           is false, on every other instance), as an override build gets BUILD-OVERRIDE. A root other than
#           the default holding neither is populated as before the seed existed, by running
#           `node --import tsx ui/e2e/fixtures/make-runs.ts <instance>/runs`, with seed_id null.
#           A seed holding a REAL-DATA marker anywhere is refused, in every root. No option names a source
#           folder for a fixture instance.
#           local-real: only with --mode perf and --source <folder>; the folder is copied into
#           <instance>/runs, the empty marker <instance>/REAL-DATA is written and content_sha256 is null.
#           Caller-supplied data enters an instance only by this route or by a test root's seed (marked
#           TEST-SEED). So a consumer (capture, the sweeps, the session runner, every SimMan wrapper)
#           accepts an instance only when its state.json's seed_id equals the one line of
#           `git show HEAD:scenarios/ui-quality/seed.id`, and refuses one with REAL-DATA, TEST-SEED or
#           BUILD-OVERRIDE in it; data: fixture alone proves nothing.
#   --port  N from 3310 to 3399, which must be free. Without it, the first free port of that range.
#           The browser suite keeps 3301 to 3309; 3200 (`ariadne ui`) is never used and nothing falls
#           back to it.
#   --with-viewer-guide  (story sandbox-viewer-guide; contract C6 viewer_url, guide_url, guide_host_url) Also serves
#           the chart viewer and the guide card, from the derived folder of the instance's seed and build
#           (<root>/derived/<seed_id>/<build_sha>, which must verify against its derived.json). Only for a fixture
#           instance populated from a seed and served from a build folder. Three more ports of 3310 to 3399, each
#           taken under the same two locks as the instance port, with no listener and no instance folder:
#             viewer_url      the chart site, served by a loopback static server (GET and HEAD only, nothing outside
#                             the site). <viewer_url>/ is the site as built (the graph); <viewer_url>/table/ is the
#                             same page with one script added after viewer.js that presses the Table button once the
#                             viewer is up, so the table shows after a goto alone (/table/<file> is <file>).
#             guide_url       `node bin/ariadne.js guide serve --config <instance>/vg/guide-config.json
#                             <instance>/runs/<guide snapshot> --host 127.0.0.1 --port <p>`, the real command. The
#                             config is a copy of test/fixtures/configs/sandbox-guide.json with guide.server's
#                             corsOrigins set to the host page's origin and its drift log to <instance>/vg/guide-drift.jsonl.
#             guide_host_url  a loopback server that runs the fixture app (startFixture() of test/fixtures/server.ts,
#                             on its own ephemeral 127.0.0.1 ports, reached only through this one) and passes its pages
#                             through, adding to each HTML page the kept client script (/.ariadne-guide/client.js)
#                             and one script calling AriadneGuide.start(<the config's first goal>, {server: guide_url,
#                             persist: false, reportDrift: false}), so <guide_host_url>/ shows the guide's card; a page
#                             without a viewport meta also gets a device-width one (the fixture app has none).
#           Neither added script changes what the page looks like; the viewport meta changes the host page's layout at
#           touch sizes only (as any responsive host's would be). The viewer files and the client are the kept ones.
#           The three run in the instance's process group: the group leader is a bash that starts them in the
#           background, then execs the UI server (so pid = pgid is still the UI server's). Each gets `env -i` with
#           its own allowlist: PATH, HOME=<instance>/vg/home, TMPDIR=<instance>/vg/tmp, HOSTNAME=127.0.0.1,
#           ARIADNE_HOME=<instance>/home and UIQ_SANDBOX_INSTANCE=<instance> (the identity stop checks); no key, no
#           ARIADNE_BIN. Each binds 127.0.0.1 itself, whatever HOSTNAME or HOST the caller set. Their logs are
#           <instance>/vg/{viewer,guide,host}.log; they write nothing under home/ or runs/ (start checks
#           content_sha256 again once they answer), so HASH_EXCLUDE stays empty. start waits for the chart site's /,
#           the guide's /health and the host page's / to answer 200 and runs the listener check on each port.
#           Without the switch nothing is added and the three fields are null.
# stop    Takes only <root>/i-<port> (or its state.json): the root resolved as start resolves it, a port of
#         3310 to 3399, a real folder, never one whose home is the caller's ARIADNE_HOME or ARIADNE_RUNS.
#         With a regular state.json in it, it signals each process of the recorded process group that passes
#         the identity check (/proc/<pid>/environ holds ARIADNE_HOME=<instance>/home and
#         UIQ_SANDBOX_INSTANCE=<instance>), re-checked just before the signal, then deletes state.json. It
#         signals nothing else: a process that passes the identity check outside the group is reported and
#         stop exits 1. Inside an instance the e2e stub keeps its workers in the server's group (it detaches
#         them only outside a sandbox), so the group holds them. Without state.json, stop signals nothing and
#         exits 0, so a second stop changes nothing.
#
# Refusals. Each prints "ui-sandbox.sh: refused [<rule>]: <reason>" on stderr and exits 1, before any
# listener exists (a check that can only run once the server is up stops it and removes the instance):
#   usage                    an unknown verb or option, a repeated option, a bad value (exit 2)
#   bin-not-mode-stub        the caller set ARIADNE_BIN to anything but the stub the mode calls for in the build
#                            being started (a link to it, the working tree's stubs and another build's included),
#                            or the final environment's ARIADNE_BIN is not a regular executable file, not a
#                            link, directly in that build's bin/ (no link), named as that stub
#   home-outside-instance    <instance>/home resolves (after symbolic links) to anything but itself
#   runs-outside-instance    <instance>/runs resolves (after symbolic links) to anything but itself
#   instance-not-folder      <root>/i-<port> resolves to anything but itself, or is not a folder
#   local-real-needs-perf    --data local-real without --mode perf
#   local-real-needs-source  --data local-real without --source
#   source-needs-local-real  --source without --data local-real
#   source-not-folder        the --source of --data local-real is not a folder under <host root>/
#   source-copy-failed       copying the --source of --data local-real into <instance>/runs failed
#   port-out-of-range        --port outside 3310 to 3399 (3200 and 3301 to 3309 included)
#   port-in-use              --port N has a listener, a live instance or another start holding its lock
#   no-free-port             no port from 3310 to 3399 is free
#   port-locks-not-private   the host-wide port-lock folder is a link, not a folder, not ours or not 0700
#   root-outside-pantheon    the sandbox root does not resolve under <host root>/, has characters other than
#                            [A-Za-z0-9._/-], or lies under <host root>/shared/
#   root-overlaps-home       the sandbox root is inside the caller's ARIADNE_HOME or ARIADNE_RUNS, or holds it
#   root-not-private         an existing sandbox root is not a folder of this user with mode 0700 (start never
#                            changes the mode of a root it did not create)
#   build-override-needs-root  UIQ_SANDBOX_BUILD without a UIQ_SANDBOX_ROOT other than the default
#   no-node-on-path          no node 22.5 or later on the server's PATH, so the stubs could not run
#   home-outside-pantheon    HOME does not resolve under <host root>/
#   tmpdir-outside-pantheon  TMPDIR is unset or does not resolve under <host root>/
#   browsers-outside-pantheon  PLAYWRIGHT_BROWSERS_PATH is set and does not resolve under <host root>/
#   no-build                 the build folder to serve, its server.js or one of its two stubs is missing (run
#                            `build` at that commit first), or HEAD names no commit (start without --build)
#   build-not-in-root        a --build folder that does not resolve to <root>/builds/<40-character SHA>
#   build-not-private        <root>/builds or the build folder is a link, not a folder, another user's, or
#                            open to group or others (start never changes its mode)
#   build-override-with-build  UIQ_SANDBOX_BUILD and --build together
#   stub-not-commit          a stub copy in <build>/bin (or, in build, the exported stub or its copy) is not a
#                            regular file, or bin/ is a link, or its blob is not ui/e2e/fixtures/bin/<name>
#                            at the build's commit
#   build-json-mismatch      <build>/build.json is not a regular file or does not name the folder's SHA
#   server-not-in-build      <build>/standalone/ui no longer resolves to itself at the final check, or
#                            when the server enters it (cd -P; the log tail is printed with server-failed)
#   test-hooks-need-root     UIQ_SANDBOX_TEST_HOOKS without a root other than the default, or not a folder
#   test-hook-timeout        a test pause point waited 120 s
#   env-not-allowlist        the final environment holds a name outside the allowlist below
#   hostname-not-loopback    the final environment's HOSTNAME is not 127.0.0.1
#   not-group-leader         the server's pgid is not its pid
#   listener-not-loopback    a process of the instance listens on anything but 127.0.0.1, or the port's
#                            listener is not a process of the instance
#   non-regular-entry        home/ or runs/ holds something other than files and folders (a symbolic link)
#   populate-failed, server-failed  the generator or the server failed (their log tails are printed)
#   dirty-tree               `build` on a tree where `git status --porcelain` prints anything
#   no-commit                (build) HEAD does not name a commit with a 40-character SHA
#   build-exists             (build) <root>/builds/<sha> exists; it is left exactly as it is
#   build-in-progress        (build) another build holds <root>/builds/.lock
#   builds-not-private       (build) an existing <root>/builds is a link, not a folder, another user's or open
#                            to group or others (build never changes its mode)
#   local-attributes         (build) .git/info/attributes exists and is not empty
#   build-lock-not-file      (build) <root>/builds/.lock is a link or not a regular file
#   build-failed             (build) the export, `npm ci`, `npm run build` or the assembly failed, or the
#                            output lacks server.js, .next/static or a stub; no builds/<sha> is left
#   not-an-instance          (stop) the argument is not <root>/i-<port> with a port of 3310 to 3399, is a link,
#                            names the caller's home, or its state.json is not a regular file
#   no-seed                  (start, fixture) <root>/seed is missing (run `seed` first); in a test root, when
#                            <root>/seed.id exists
#   seed-not-folder          <root>/seed is a link or not a folder
#   seed-id-not-committed    (start, fixture) no seed id is committed (scenarios/ui-quality/seed.id at HEAD)
#   seed-id-invalid          the committed seed id is not one line of 64 hex characters
#   seed-real-data           a seed (or start's copy of it) holds a REAL-DATA marker anywhere
#   seed-mismatch            the seed (seed) or the instance's copy of it (start) does not hash to the
#                            seed_id its index names, or that id is not the committed one
#   seed-copy-failed         (start) copying the seed into the instance failed
#   set-path-outside-instance  (start) a set.json of the copy names a runDir or configPath outside the instance
#   restamp-failed           (start) a restamped entry names no job, or its job file is not a regular JSON file
#   seed-in-progress         (seed) another seed holds <root>/seed.lock
#   seed-lock-not-file       (seed) <root>/seed.lock is a link or not a regular file
#   seed-lost                (seed) no seed and no archive of the committed id; it is not regenerated
#   archive-ambiguous        (seed) no seed, no committed id and more than one archive
#   archive-corrupt          (seed) the archive does not hash to its .sha256 (on restore and on the no-op), its
#                            .sha256 is missing, it holds a link, a special file or a path outside home/,
#                            runs/ and seed-index.json, or it does not verify as its id
#   archive-exists           (seed) <archive>/<id>.tar exists when it would be written; it is left as it is
#   archive-not-private      (seed) the archive folder is a link, another user's or open to group or others
#                            (checked before an archive is listed, read or written)
#   archive-in-root          the archive folder lies inside the sandbox root, or holds it
#   archive-outside-pantheon the archive folder does not resolve under <host root>/
#   archive-override-needs-root    UIQ_SANDBOX_ARCHIVE without a root other than the default
#   generator-override-needs-root  UIQ_SANDBOX_SEED_GENERATOR without a root other than the default, or not a file
#   disk-budget              (seed) less than twice the seed's disk budget is free under the root or the archive
#   seed-failed              (seed) the generator failed (its log tail is printed) or the id could not be written
#   seed-index-invalid       (seed) the generator's summary is not a C16 `sets` map, or names one job in a
#                            restamped and a static entry
#   seed-params-missing      (seed) an index entry's params value names an id the seed does not hold (a stateId
#                            inside a graph.json that does not parse is accepted for an *.error key only)
#   seed-over-budget         (seed) the finished seed is larger than its disk budget
#   seed-exists              (seed) <root>/seed appeared while seed was building or restoring; left as it is
#   derived-not-private      <root>/derived or <root>/derived/<seed_id> is a link, not a folder, another user's or
#                            open to group or others
#   derived-mismatch         a derived folder is not a folder of its own, or its files differ from its derived.json
#                            (or it names another seed or build); it is left as it is
#   derive-failed            (seed) `ariadne chart` or `ariadne guide serve` failed, or a snapshot has no graph.json
#   chart-repo-needs-root    UIQ_SANDBOX_CHART_REPO without a root other than the default, or no bin/ariadne.js in it
#   viewer-guide-needs-build (start) --with-viewer-guide with the test-only override build (no build SHA)
#   viewer-guide-needs-seed  (start) --with-viewer-guide on an instance not populated from a seed
#   no-derived               (start) --with-viewer-guide and no derived folder of the seed and build (run seed at
#                            that commit with a clean tree), or the guide config or snapshot is missing
#   viewer-guide-failed      (start) an added server did not answer (its log tail is printed)
#   content-hash-changed     (start) home/ or runs/ changed while the added servers started
#
# The server's environment is built from this allowlist and nothing else (`env -i`): PATH (the folder of
# node unless it lies under /home, /root or a temp folder, then /usr/bin:/bin), HOME, TMPDIR,
# HOSTNAME=127.0.0.1, PORT, ARIADNE_HOME=<instance>/home, ARIADNE_RUNS=<instance>/runs, ARIADNE_BIN (the
# build's copy of the mode's stub), ARIADNE_STUB_LOG=<instance>/stub.log, ARIADNE_CURVES_REPO=<repo>/test/fixtures/curves,
# NEXT_TELEMETRY_DISABLED=1, NODE_ENV=production, UIQ_SANDBOX_INSTANCE=<instance> (the identity stop checks;
# it also tells the e2e stub it runs in a sandbox, where it never runs bin/ariadne.js). The caller's ARIADNE_HOME and ARIADNE_RUNS (scripts/env.sh
# always hands the real home) are never passed on. The fixture generator gets the same environment plus
# PLAYWRIGHT_BROWSERS_PATH (it crawls the fixture app in Chromium); the server never gets that one.
# The script's own node helpers run with PATH only, so a caller's NODE_OPTIONS reaches no process.
#
# content_sha256: SHA-256 (hex) over the lines "<path> <file SHA-256 hex>\n", one per regular file under
# <instance>/home and <instance>/runs, <path> relative to the instance folder with "/" separators (so it
# starts "home/" or "runs/"), the lines sorted by the UTF-8 bytes of <path>. Paths the UI server itself
# writes are left out; they are listed in HASH_EXCLUDE below, and at this commit that list is empty.
#
# Variables: UIQ_SANDBOX_ROOT (default <host root>/scratch/ariadne/ui-sandbox) is the folder that holds the
# instances, their port locks <root>/i-<port>.lock, the build folders <root>/builds/<sha> and the seed
# <root>/seed. Test-only, honoured only with a root other than the default and under <host root>/:
# UIQ_SANDBOX_ARCHIVE (the archive folder), UIQ_SANDBOX_SEED_GENERATOR (a script `seed` runs with node in place
# of make-sandbox-seed.ts, with the same environment), and <root>/seed.id (the committed id of that root).
# UIQ_SANDBOX_BUILD is a test-only override: a folder whose server.js `start` serves with the working
# tree's stubs (<repo>/ui/e2e/fixtures/bin). It is honoured only together with a UIQ_SANDBOX_ROOT other
# than the default, never with --build. UIQ_SANDBOX_TEST_HOOKS (test-only, same condition) names a folder
# for start's pause points before-guard and before-server (see hook()). All must resolve under <host root>/; the tests point them at
# $TMPDIR and at a stand-in server.js. None reaches the server. An act instance's
# home/stub-measure.json is written by start (before content_sha256) with the outcome done-simulated, so a
# measure job ends done and nothing runs.
#
# Which build an instance serves (C6 build_sha and build_dir; no other key): from a build folder,
# build_sha is its 40-character SHA and build_dir the folder <root>/builds/<sha>. With the override,
# build_sha is null, build_dir names the override folder and start writes the empty marker
# <instance>/BUILD-OVERRIDE. So a non-null build_dir does not mean an override ran: a consumer tells the
# two apart by build_sha (non-null only for a build folder) or by the marker, never by build_dir.
#
# Files: everything runs under umask 077, so the instance folder, home/ and runs/ are 0700 and state.json,
# stub.log, server.log, populate.log and the lock file are 0600. The port lock is a kernel flock on
# <root>/i-<port>.lock, held by `start` from the moment it picks the port until state.json is written; a
# holder that dies releases it, so no pid is ever read from it. A port whose folder exists but whose
# instance is not live (no process at all names its home in /proc/<pid>/environ)
# is reused only after its folder is removed: an old home or runs is never served.
set -euo pipefail
umask 077

PROG="ui-sandbox.sh"
REPO="$(cd -- "$(dirname -- "$(realpath -- "${BASH_SOURCE[0]}")")/.." && pwd -P)"
# The host root every path stays under (the host rule; "<host root>" in the comments below, /pantheon on dragon): ARIADNE_HOST_ROOT when set (absolute, canonicalized, not /),
# else /pantheon when that folder exists (the owner's host), else <repo>/.scratch/host. scripts/env.sh and
# src/host-root.mjs resolve the same root.
resolve_host_root() {
  local r="${ARIADNE_HOST_ROOT:-}"
  if [ -n "$r" ]; then
    case "$r" in /*) ;; *) echo "$PROG: ARIADNE_HOST_ROOT=$r is not an absolute path" >&2; exit 2 ;; esac
    if command -v realpath >/dev/null 2>&1; then r="$(realpath -m -- "$r")"; fi
    [ "$r" != "/" ] || { echo "$PROG: ARIADNE_HOST_ROOT=/ is not allowed" >&2; exit 2; }
  elif [ -d /pantheon ]; then
    r=/pantheon
  else
    r="$REPO/.scratch/host"
    if command -v realpath >/dev/null 2>&1; then r="$(realpath -m -- "$r")"; fi
  fi
  printf '%s' "${r%/}"
}
HOST_ROOT="$(resolve_host_root)"
DEFAULT_ROOT="$HOST_ROOT/scratch/ariadne/ui-sandbox"
PORT_MIN=3310
PORT_MAX=3399
# Paths (relative to the instance folder) the UI server itself writes, left out of content_sha256. Empty.
HASH_EXCLUDE=()

die() { # rule, reason
  echo "$PROG: refused [$1]: $2" >&2
  exit 1
}
usage_die() {
  echo "$PROG: refused [usage]: $1" >&2
  echo "usage: $PROG build | seed | start [--build <sha | folder>] [--mode look|act|perf] [--port N] [--with-viewer-guide] | start [--build <sha | folder>] --mode perf --data local-real --source <folder> [--port N] | stop <state file | instance folder>" >&2
  exit 2
}
note() { echo "$PROG: $*" >&2; }

NODE="$(command -v node || true)"
case "$NODE" in /*) ;; *) echo "$PROG: node is not on PATH" >&2; exit 1 ;; esac

# The node helpers below run with PATH only: no NODE_OPTIONS, no key, nothing else of the caller's.
read -r -d '' HELPER_JS <<'JS' || true
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('node:http');
const [cmd, ...a] = process.argv.slice(1);

const pids = () => fs.readdirSync('/proc').filter((n) => /^\d+$/.test(n)).map(Number);
function stat(pid) {
  try {
    const s = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const r = s.slice(s.lastIndexOf(')') + 2).split(' ');
    return { state: r[0], ppid: Number(r[1]), pgid: Number(r[2]) };
  } catch {
    return null;
  }
}
function envHas(pid, entry) {
  try {
    return fs.readFileSync(`/proc/${pid}/environ`).toString('latin1').split('\0').includes(entry);
  } catch {
    return false;
  }
}
// This helper and every ancestor (the script, its caller...) are never matched or signalled.
function ancestors() {
  const out = new Set();
  for (let p = process.pid; p > 1 && !out.has(p); ) {
    out.add(p);
    const s = stat(p);
    if (!s) break;
    p = s.ppid;
  }
  return out;
}
// The identity check: a process belongs to instance <inst> only when its environ holds both
// ARIADNE_HOME=<inst>/home and UIQ_SANDBOX_INSTANCE=<inst> (start puts both in the server's environment,
// and every process the server starts inherits them).
function identity(pid, inst) {
  return envHas(pid, `ARIADNE_HOME=${inst}/home`) && envHas(pid, `UIQ_SANDBOX_INSTANCE=${inst}`);
}
// Live (non-zombie) processes that pass the identity check, split by whether they are in process group
// `pgid` (the instance's recorded group). Only `inGroup` is ever signalled.
function classify(pgid, inst) {
  const skip = ancestors();
  const inGroup = [];
  const outside = [];
  for (const p of pids()) {
    if (skip.has(p)) continue;
    const s = stat(p);
    if (!s || s.state === 'Z' || s.state === 'X') continue;
    if (!identity(p, inst)) continue;
    (pgid > 1 && s.pgid === pgid ? inGroup : outside).push(p);
  }
  return { inGroup, outside };
}
function socketInodes(pid) {
  const out = new Set();
  let fds = [];
  try {
    fds = fs.readdirSync(`/proc/${pid}/fd`);
  } catch {
    return out;
  }
  for (const fd of fds) {
    try {
      const m = fs.readlinkSync(`/proc/${pid}/fd/${fd}`).match(/^socket:\[(\d+)\]$/);
      if (m) out.add(m[1]);
    } catch {
      // closed meanwhile
    }
  }
  return out;
}
// Listening TCP sockets: { family, addr (hex as in /proc/net), port, inode }.
function listening() {
  const out = [];
  for (const family of ['tcp', 'tcp6']) {
    let text = '';
    try {
      text = fs.readFileSync(`/proc/net/${family}`, 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split('\n').slice(1)) {
      const f = line.trim().split(/\s+/);
      if (f.length < 10 || f[3] !== '0A') continue;
      const [addr, port] = f[1].split(':');
      out.push({ family, addr, port: parseInt(port, 16), inode: f[9] });
    }
  }
  return out;
}
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
function fail3(msg) {
  process.stderr.write(`${msg}\n`);
  process.exit(3);
}
const note = (msg) => process.stderr.write(`${msg}\n`);
function lstatOrNull(p) {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
}
// The index's one top-level `"seed_id": "<id or empty>"`, and its bytes with that value blanked (C16 seed_id).
const SEED_ID_RE = /"seed_id": "([0-9a-f]{64}|)"/g;
function blankIndex(bytes, file) {
  const text = bytes.toString('latin1');
  const found = [...text.matchAll(SEED_ID_RE)];
  if (found.length !== 1) fail3(`${file} holds ${found.length} "seed_id" fields; it must hold one`);
  let doc;
  try {
    doc = JSON.parse(bytes.toString('utf8'));
  } catch {
    fail3(`${file} is not JSON`);
  }
  if (!doc || doc.schema !== 1 || typeof doc.seed_id !== 'string' || doc.seed_id !== found[0][1]) fail3(`${file} is not a schema 1 seed index`);
  const keys = Object.keys(doc).join(',');
  if (keys !== 'schema,seed_id,sets') fail3(`${file} has the keys ${keys}; a seed index has schema, seed_id and sets`);
  validSets(doc.sets);
  return { stored: found[0][1], blanked: Buffer.from(text.replace(SEED_ID_RE, '"seed_id": ""'), 'latin1') };
}
// C16 sets: { <set name>: { "<view>.<state>": { params: { <route param>: <id> }, clock: static | restamped } } }.
const PARAMS = new Set(['snapshotId', 'setId', 'stateId', 'flowId', 'target', 'id']);
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
function validSets(sets) {
  const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  if (!isMap(sets) || Object.keys(sets).length === 0) fail3('sets is not a non-empty object');
  const staticJobs = new Map();
  const restampedJobs = new Map();
  for (const [name, entries] of Object.entries(sets)) {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(name) || !isMap(entries)) fail3(`sets.${name} is not a named object`);
    for (const [key, e] of Object.entries(entries)) {
      if (!/^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/.test(key)) fail3(`sets.${name}: ${key} is not a page-state key`);
      if (!isMap(e) || Object.keys(e).sort().join(',') !== 'clock,params' || !isMap(e.params)) fail3(`sets.${name}.${key} is not { params, clock }`);
      if (e.clock !== 'static' && e.clock !== 'restamped') fail3(`sets.${name}.${key}: clock ${e.clock} is not static or restamped`);
      for (const [k, v] of Object.entries(e.params)) {
        if (!PARAMS.has(k)) fail3(`sets.${name}.${key}: ${k} is not a route parameter`);
        if (typeof v !== 'string' || !ID_RE.test(v)) fail3(`sets.${name}.${key}: params.${k} is not an id`);
      }
      if (e.clock === 'restamped' && typeof e.params.id !== 'string') fail3(`sets.${name}.${key} is restamped but names no job id`);
      if (typeof e.params.id === 'string') (e.clock === 'restamped' ? restampedJobs : staticJobs).set(e.params.id, `sets.${name}.${key}`);
    }
  }
  // A job named by a static entry is captured as stored; restamping it for another entry would change it.
  for (const [id, where] of restampedJobs) {
    if (staticJobs.has(id)) fail3(`job ${id} is named by the restamped entry ${where} and by the static entry ${staticJobs.get(id)}`);
  }
  return sets;
}
// The seed's own walk: as walk(), and it refuses a file with more than one link (it would tie the seed to an
// inode outside it, which freeze would chmod) and any entry named REAL-DATA (exit 4: real data never seeds).
function seedWalk(dir, rel, files) {
  for (const name of fs.readdirSync(path.join(dir, rel))) {
    const r = `${rel}/${name}`;
    const st = fs.lstatSync(path.join(dir, r));
    if (name === 'REAL-DATA') {
      process.stderr.write(`${r} is a REAL-DATA marker; real data is never a seed\n`);
      process.exit(4);
    }
    if (st.isDirectory()) seedWalk(dir, r, files);
    else if (st.isFile() && st.nlink === 1) files.push(r);
    else if (st.isFile()) fail3(`${r} has ${st.nlink} hard links; a seed file has one`);
    else fail3(`${r} is neither a file nor a folder`);
  }
}
// The files of a derived folder (chart/ and guide/), relative and sorted; derived.json itself is left out. A link
// or anything but a file or a folder is refused.
function derivedFiles(dir) {
  const out = [];
  const rec = (rel) => {
    for (const name of fs.readdirSync(path.join(dir, rel)).sort()) {
      const r = rel ? `${rel}/${name}` : name;
      if (r === 'derived.json') continue;
      const st = fs.lstatSync(path.join(dir, r));
      if (st.isDirectory()) rec(r);
      else if (st.isFile()) out.push(r);
      else fail3(`${dir}/${r} is neither a file nor a folder`);
    }
  };
  rec('');
  return out.sort();
}
function walk(inst, rel, files) {
  for (const name of fs.readdirSync(path.join(inst, rel))) {
    const r = `${rel}/${name}`;
    const st = fs.lstatSync(path.join(inst, r));
    if (st.isDirectory()) walk(inst, r, files);
    else if (st.isFile()) files.push(r);
    else {
      process.stderr.write(`${r} is neither a file nor a folder\n`);
      process.exit(3);
    }
  }
}

switch (cmd) {
  case 'members': { // <pgid> <inst>: the instance's processes in its group, one per line
    for (const p of classify(Number(a[0]), a[1]).inGroup) console.log(p);
    break;
  }
  case 'outside': { // <pgid> <inst>: processes that pass the identity check but are not in the group
    for (const p of classify(Number(a[0]), a[1]).outside) console.log(p);
    break;
  }
  case 'home-users': { // <home>: any process whose environ names <home> as ARIADNE_HOME (never signalled)
    const skip = ancestors();
    for (const p of pids()) if (!skip.has(p) && envHas(p, `ARIADNE_HOME=${a[0]}`)) console.log(p);
    break;
  }
  case 'signal': { // <SIGNAL> <pgid> <inst>: each process in the group that passes the identity check, re-checked just before
    for (const p of classify(Number(a[1]), a[2]).inGroup) {
      const s = stat(p);
      if (!s || s.pgid !== Number(a[1]) || !identity(p, a[2])) continue;
      try {
        process.kill(p, a[0]);
      } catch {
        // already gone
      }
    }
    break;
  }
  case 'identity': // <pid> <inst>: exit 0 when the process passes the identity check
    process.exit(Number(a[0]) > 1 && identity(Number(a[0]), a[1]) ? 0 : 1);
    break;
  case 'pgid': { // <pid>
    const s = stat(Number(a[0]));
    console.log(s ? s.pgid : -1);
    break;
  }
  case 'port-busy': // <port>: exit 0 when any TCP socket listens on that port, on any address
    process.exit(listening().some((l) => l.port === Number(a[0])) ? 0 : 1);
    break;
  case 'listen-check': { // <pgid> <inst> <port>: every listener of the instance on 127.0.0.1, and the port's among them
    const { inGroup, outside } = classify(Number(a[0]), a[1]);
    const inodes = new Set();
    for (const p of [...inGroup, ...outside]) for (const i of socketInodes(p)) inodes.add(i);
    const all = listening();
    const owned = all.filter((l) => inodes.has(l.inode));
    const bad = owned.filter((l) => !(l.family === 'tcp' && l.addr === '0100007F'));
    for (const l of bad) process.stderr.write(`a process of the instance listens on ${l.family} ${l.addr}:${l.port}\n`);
    const foreign = all.filter((l) => l.port === Number(a[2]) && !inodes.has(l.inode));
    if (foreign.length > 0) process.stderr.write(`port ${a[2]} has a listener that is not a process of the instance\n`);
    const ours = owned.some((l) => l.port === Number(a[2]));
    if (!ours) process.stderr.write(`no process of the instance listens on port ${a[2]}\n`);
    process.exit(bad.length === 0 && foreign.length === 0 && ours ? 0 : 1);
    break;
  }
  case 'hash': { // <instance> [excluded relative path...]: content_sha256 of home/ and runs/
    const inst = a[0];
    const excluded = new Set(a.slice(1));
    const files = [];
    for (const top of ['home', 'runs']) walk(inst, top, files);
    const lines = files
      .filter((r) => !excluded.has(r))
      .map((r) => ({ r, b: Buffer.from(r, 'utf8') }))
      .sort((x, y) => Buffer.compare(x.b, y.b))
      .map(({ r }) => `${r} ${crypto.createHash('sha256').update(fs.readFileSync(path.join(inst, r))).digest('hex')}\n`);
    console.log(crypto.createHash('sha256').update(lines.join('')).digest('hex'));
    break;
  }
  case 'probe': { // <port> [wait ms] [path]: exit 0 on a 200 for GET http://127.0.0.1:<port><path> (default /) within the wait (default 5 s)
    const wait = /^[0-9]{1,7}$/.test(a[1] || '') ? Number(a[1]) : 5000;
    const p = /^\/[A-Za-z0-9._/-]*$/.test(a[2] || '') ? a[2] : '/';
    const req = http.get({ host: '127.0.0.1', port: Number(a[0]), path: p, timeout: wait }, (res) => {
      res.resume();
      process.exit(res.statusCode === 200 ? 0 : 1);
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => process.exit(1));
    break;
  }
  case 'seed-id': { // <folder> <strict 0|1>: prints "<computed seed_id> <the index's seed_id or ->"
    const dir = a[0];
    if (a[1] === '1') {
      const names = fs.readdirSync(dir).sort();
      if (names.join('/') !== 'home/runs/seed-index.json') fail3(`${dir} holds ${names.join(', ') || 'nothing'}; a seed holds exactly home/, runs/ and seed-index.json`);
    }
    for (const top of ['home', 'runs']) {
      const st = lstatOrNull(path.join(dir, top));
      if (!st || !st.isDirectory()) fail3(`${dir}/${top} is not a folder`);
    }
    const idxPath = path.join(dir, 'seed-index.json');
    const ist = lstatOrNull(idxPath);
    if (!ist || !ist.isFile()) fail3(`${idxPath} is not a regular file`);
    if (ist.nlink !== 1) fail3(`${idxPath} has ${ist.nlink} hard links; a seed file has one`);
    const files = [];
    for (const top of ['home', 'runs']) seedWalk(dir, top, files);
    const lines = files
      .map((r) => ({ r, b: Buffer.from(r, 'utf8') }))
      .sort((x, y) => Buffer.compare(x.b, y.b))
      .map(({ r }) => `${r} ${sha256(fs.readFileSync(path.join(dir, r)))}\n`);
    const { stored, blanked } = blankIndex(fs.readFileSync(idxPath), idxPath);
    lines.push(`seed-index.json ${sha256(blanked)}\n`);
    console.log(`${sha256(Buffer.from(lines.join(''), 'utf8'))} ${stored || '-'}`);
    break;
  }
  case 'write-index': { // <seed folder> <summary.json>: writes <seed>/seed-index.json from the summary's sets, seed_id ""
    const doc = JSON.parse(fs.readFileSync(a[1], 'utf8'));
    const sets = validSets(doc && doc.sets);
    const index = { schema: 1, seed_id: '', sets };
    fs.writeFileSync(path.join(a[0], 'seed-index.json'), `${JSON.stringify(index, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    break;
  }
  case 'fill-id': { // <seed folder> <id>: sets the index's blank seed_id to <id>
    const file = path.join(a[0], 'seed-index.json');
    if (!/^[0-9a-f]{64}$/.test(a[1])) fail3(`${a[1]} is not a seed id`);
    const { stored, blanked } = blankIndex(fs.readFileSync(file), file);
    if (stored !== '') fail3(`${file} already names seed_id ${stored}`);
    const text = blanked.toString('latin1').replace(SEED_ID_RE, `"seed_id": "${a[1]}"`);
    fs.writeFileSync(`${file}.tmp`, Buffer.from(text, 'latin1'), { mode: 0o600, flag: 'wx' });
    fs.renameSync(`${file}.tmp`, file);
    break;
  }
  case 'check-params': { // <seed folder>: every params value of the index names an id that the seed holds
    const dir = a[0];
    const index = JSON.parse(fs.readFileSync(path.join(dir, 'seed-index.json'), 'utf8'));
    const runs = path.join(dir, 'runs');
    const home = path.join(dir, 'home');
    const problems = [];
    const isFile = (p) => { const s = lstatOrNull(p); return !!s && s.isFile(); };
    const isDir = (p) => { const s = lstatOrNull(p); return !!s && s.isDirectory(); };
    const json = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return undefined; } };
    const setTargets = new Set();
    if (isDir(path.join(runs, 'sets'))) {
      for (const s of fs.readdirSync(path.join(runs, 'sets'))) {
        const m = json(path.join(runs, 'sets', s, 'set.json'));
        if (m && typeof m.target === 'string') setTargets.add(m.target);
      }
    }
    const membersOf = (setId) => {
      const m = json(path.join(runs, 'sets', setId, 'set.json'));
      return m && Array.isArray(m.members) ? m.members.map((x) => x.snapshotId).filter((x) => typeof x === 'string') : [];
    };
    for (const [set, entries] of Object.entries(index.sets)) {
      for (const [key, e] of Object.entries(entries)) {
        const p = e.params;
        const bad = (why) => problems.push(`sets.${set}.${key}: ${why}`);
        if (p.snapshotId !== undefined && !isFile(path.join(runs, p.snapshotId, 'graph.json'))) bad(`snapshotId ${p.snapshotId} has no runs/${p.snapshotId}/graph.json`);
        if (p.setId !== undefined && !isFile(path.join(runs, 'sets', p.setId, 'set.json'))) bad(`setId ${p.setId} has no runs/sets/${p.setId}/set.json`);
        if (p.id !== undefined && !isFile(path.join(home, 'jobs', `${p.id}.json`))) bad(`id ${p.id} has no home/jobs/${p.id}.json`);
        if (p.target !== undefined && !isDir(path.join(home, 'targets', p.target)) && !setTargets.has(p.target)) bad(`target ${p.target} is neither home/targets/${p.target} nor the target of a set`);
        if (p.stateId !== undefined) {
          if (p.snapshotId === undefined) bad(`stateId ${p.stateId} without a snapshotId`);
          else {
            const g = json(path.join(runs, p.snapshotId, 'graph.json'));
            // A graph.json that does not parse is an error page state's own damaged file: its state cannot be
            // listed. Only a key whose state is `error` may name one.
            if (g === undefined && !key.endsWith('.error')) bad(`stateId ${p.stateId} is in ${p.snapshotId}/graph.json, which does not parse, and ${key} is not an error page state`);
            else if (g === undefined) note(`sets.${set}.${key}: stateId ${p.stateId} is in ${p.snapshotId}/graph.json, which does not parse (a damaged file on purpose)`);
            else if (!Array.isArray(g.states) || !g.states.some((s) => s && s.id === p.stateId)) bad(`stateId ${p.stateId} is not a state of ${p.snapshotId}`);
          }
        }
        if (p.flowId !== undefined) {
          const snaps = p.setId !== undefined ? membersOf(p.setId) : [];
          const found = snaps.some((s) => { const sc = json(path.join(runs, s, 'scores.json')); return !!(sc && sc.flows && Object.prototype.hasOwnProperty.call(sc.flows, p.flowId)); });
          if (!found) bad(`flowId ${p.flowId} is in the flows of no member of ${p.setId ?? '(no setId)'}`);
        }
      }
    }
    for (const x of problems) process.stderr.write(`${x}\n`);
    process.exit(problems.length === 0 ? 0 : 1);
    break;
  }
  case 'set-paths': { // <instance>: no runDir or configPath of a set.json under runs/ resolves outside the instance
    const inst = a[0];
    const runs = path.join(inst, 'runs');
    const files = [];
    walk(inst, 'runs', files);
    const problems = [];
    for (const r of files.filter((f) => path.basename(f) === 'set.json')) {
      let m;
      try { m = JSON.parse(fs.readFileSync(path.join(inst, r), 'utf8')); } catch { continue; } // a damaged set.json names no path
      const strings = [];
      if (m && typeof m.configPath === 'string' && m.configPath !== '') strings.push(['configPath', m.configPath]);
      for (const x of (m && Array.isArray(m.members) ? m.members : [])) if (x && typeof x.runDir === 'string' && x.runDir !== '') strings.push(['runDir', x.runDir]);
      for (const [k, v] of strings) {
        const abs = path.resolve(runs, v);
        if (!abs.startsWith(`${inst}/`)) problems.push(`${r}: ${k} ${v} resolves to ${abs}, outside ${inst}`);
      }
    }
    for (const x of problems) process.stderr.write(`${x}\n`);
    process.exit(problems.length === 0 ? 0 : 1);
    break;
  }
  case 'restamp': { // <instance> <ISO time>: heartbeatAt of each job an index entry marks restamped, in the instance only
    const inst = a[0];
    const index = JSON.parse(fs.readFileSync(path.join(inst, 'seed-index.json'), 'utf8'));
    const ids = new Set();
    for (const entries of Object.values(validSets(index.sets))) {
      for (const [key, e] of Object.entries(entries)) {
        if (e.clock !== 'restamped') continue;
        if (typeof e.params.id !== 'string') fail3(`${key} is restamped but names no job id`);
        ids.add(e.params.id);
      }
    }
    for (const id of ids) {
      const file = path.join(inst, 'home', 'jobs', `${id}.json`);
      const st = lstatOrNull(file);
      if (!st || !st.isFile()) fail3(`${file} is not a regular file`);
      const job = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!job || typeof job !== 'object' || Array.isArray(job)) fail3(`${file} is not a job`);
      job.heartbeatAt = a[1];
      fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(job, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
      fs.renameSync(`${file}.tmp`, file);
    }
    console.log(ids.size);
    break;
  }
  case 'read-state': { // <state.json>: prints "<pid> <pgid>"
    const s = JSON.parse(fs.readFileSync(a[0], 'utf8'));
    if (!Number.isInteger(s.pid) || !Number.isInteger(s.pgid)) process.exit(1);
    console.log(`${s.pid} ${s.pgid}`);
    break;
  }
  case 'fetch': { // <url> <out file>: GET a loopback URL; on a 200 the body goes to <out file> (0600, never over a file), exit 0
    const u = new URL(a[0]);
    if (u.protocol !== 'http:' || u.hostname !== '127.0.0.1') fail3(`${a[0]} is not an http://127.0.0.1 URL`);
    const req = http.get(u, { timeout: 30000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        if (res.statusCode !== 200) fail3(`GET ${a[0]} answered ${res.statusCode}`);
        fs.writeFileSync(a[1], Buffer.concat(chunks), { mode: 0o600, flag: 'wx' });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => fail3(`GET ${a[0]} failed: ${e.message}`));
    break;
  }
  case 'default-snapshot': { // <seed-index.json> <page-state key>: the snapshotId the index's default set gives that key, or nothing
    let doc = null;
    try { doc = JSON.parse(fs.readFileSync(a[0], 'utf8')); } catch { doc = null; }
    const v = doc && doc.sets && doc.sets.default && doc.sets.default[a[1]] && doc.sets.default[a[1]].params ? doc.sets.default[a[1]].params.snapshotId : undefined;
    if (typeof v === 'string' && ID_RE.test(v)) console.log(v);
    break;
  }
  case 'write-derived': { // <folder> <seed_id> <build_sha> <chart snapshot> <guide snapshot>: <folder>/derived.json, every file's SHA-256
    const [dir, seedId, buildSha, chartSnap, guideSnap] = a;
    const files = {};
    for (const r of derivedFiles(dir)) files[r] = sha256(fs.readFileSync(path.join(dir, r)));
    const rec = { schema: 1, seed_id: seedId, build_sha: buildSha, built_at: new Date().toISOString(), chart_snapshot: chartSnap, guide_snapshot: guideSnap, files };
    fs.writeFileSync(path.join(dir, 'derived.json'), `${JSON.stringify(rec, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    break;
  }
  case 'check-derived': { // <folder> <seed_id> <build_sha>: derived.json names them and lists exactly the folder's files and hashes; prints the guide snapshot
    const [dir, seedId, buildSha] = a;
    const recFile = path.join(dir, 'derived.json');
    const st = lstatOrNull(recFile);
    if (!st || !st.isFile()) fail3(`${recFile} is not a regular file`);
    let rec;
    try { rec = JSON.parse(fs.readFileSync(recFile, 'utf8')); } catch { fail3(`${recFile} is not JSON`); }
    if (!rec || rec.schema !== 1 || rec.seed_id !== seedId || rec.build_sha !== buildSha) fail3(`${recFile} does not name seed ${seedId} and build ${buildSha}`);
    if (typeof rec.guide_snapshot !== 'string' || !ID_RE.test(rec.guide_snapshot)) fail3(`${recFile} names no guide snapshot`);
    const want = rec.files && typeof rec.files === 'object' ? rec.files : {};
    const got = derivedFiles(dir);
    const bad = [];
    for (const r of got) if (want[r] !== sha256(fs.readFileSync(path.join(dir, r)))) bad.push(r);
    for (const r of Object.keys(want)) if (!got.includes(r)) bad.push(r);
    if (!got.includes('chart/index.html') || !got.includes('guide/client.js')) bad.push('chart/index.html or guide/client.js missing');
    if (bad.length > 0) fail3(`${bad.length} file(s) differ from ${recFile}: ${bad.slice(0, 5).join(', ')}`);
    console.log(rec.guide_snapshot);
    break;
  }
  case 'guide-config': { // <template> <out> <host origin> <drift log> <port>: the instance's guide config; prints the first goal's name
    const [tpl, out, origin, drift, port] = a;
    let cfg;
    try { cfg = JSON.parse(fs.readFileSync(tpl, 'utf8')); } catch { fail3(`${tpl} is not JSON`); }
    const goal = cfg && cfg.guide && Array.isArray(cfg.guide.goals) && cfg.guide.goals[0] ? cfg.guide.goals[0].name : undefined;
    if (typeof goal !== 'string' || !/^[A-Za-z0-9 '’.,-]{1,80}$/.test(goal)) fail3(`${tpl} names no first guide goal of plain words`);
    cfg.guide.server = { ...(cfg.guide.server || {}), host: '127.0.0.1', port: Number(port), corsOrigins: [origin], driftLog: drift };
    fs.writeFileSync(out, `${JSON.stringify(cfg, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    console.log(goal);
    break;
  }
  case 'write-state': { // <file> <instance> <port> <pid> <pgid> <started_at> <mode> <stub> <data> <content_sha256|null> <build_sha|null> <build_dir|null> <seed_id|null> <test_seed 0|1> [<viewer_url> <guide_url> <guide_host_url> | null...]
    const [file, instance, port, pid, pgid, startedAt, mode, stub, data, sha, buildSha, buildDir, seedId, testSeed, viewerUrl, guideUrl, guideHostUrl] = a;
    const url = (v) => (typeof v === 'string' && /^http:\/\/127\.0\.0\.1:[0-9]{4}$/.test(v) ? v : null);
    const state = {
      schema: 1,
      instance,
      base_url: `http://127.0.0.1:${port}`,
      port: Number(port),
      pid: Number(pid),
      pgid: Number(pgid),
      started_at: startedAt,
      mode,
      stub,
      data,
      content_sha256: sha === 'null' ? null : sha,
      build_sha: buildSha === 'null' ? null : buildSha,
      build_dir: buildDir === 'null' ? null : buildDir,
      seed_id: seedId === 'null' || seedId === undefined ? null : seedId,
      home: `${instance}/home`,
      runs: `${instance}/runs`,
      viewer_url: url(viewerUrl),
      guide_url: url(guideUrl),
      guide_host_url: url(guideHostUrl),
    };
    // Optional (C6 version rule: a later field is optional with a default, false): present only on an
    // instance served from a test root's seed, so the key list of every other instance is unchanged.
    if (testSeed === '1') state.test_seed = true;
    fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    fs.renameSync(`${file}.tmp`, file);
    break;
  }
  default:
    process.stderr.write(`helper: unknown command ${cmd}\n`);
    process.exit(2);
}
JS

helper() { env -i PATH="$PATH" "$NODE" -e "$HELPER_JS" -- "$@"; }

# The two servers `start --with-viewer-guide` adds besides `ariadne guide serve` (story sandbox-viewer-guide).
# Each binds 127.0.0.1 only, whatever HOSTNAME or HOST say (it reads neither), and writes no file.
#   viewer <port> <chart site>   the chart site as `ariadne chart` built it, GET and HEAD only, no file outside the
#                                site folder. /table/ answers index.html with one script added after viewer.js that
#                                presses #table-btn once window.ariadneViewer exists; /table/<file> is <file>, so the
#                                page's relative assets load.
#   host <port> <fixture module> <client.js> <guide URL> <goal>
#                                starts the fixture app (startFixture() of test/fixtures/server.ts, on its own
#                                ephemeral 127.0.0.1 ports) and passes every request through to it. An HTML answer
#                                gets two script tags before </body>: /.ariadne-guide/client.js (the kept client,
#                                read once at start) and /.ariadne-guide/start.js (one AriadneGuide.start(<goal>,
#                                {server: <guide URL>, persist: false, reportDrift: false}) call). A page without a
#                                viewport meta (the fixture app has none) gets <meta name="viewport"
#                                content="width=device-width, initial-scale=1"> after <head>: without it a touch
#                                size lays the page out 980 px wide at a scale of 0.4, the card is unreadable and the
#                                viewport image is 1 px short (780x1687 at phone). Off touch sizes it changes nothing.
#                                A Location that names the fixture app's origin is rewritten to the host page's.
read -r -d '' SIDECAR_JS <<'JS' || true
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const [role, ...a] = process.argv.slice(1);
const HOST = '127.0.0.1';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.json': 'application/json', '.md': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };
const fail = (m) => { process.stderr.write(`sidecar ${role}: ${m}\n`); process.exit(1); };
const inject = (html, tags) => { const i = html.toLowerCase().lastIndexOf('</body>'); return i < 0 ? html + tags : html.slice(0, i) + tags + html.slice(i); };
const send = (res, status, type, body, head) => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(head ? undefined : body); };
const serve = (server, port) => { server.on('error', (e) => fail(e.message)); server.listen(Number(port), HOST, () => process.stdout.write(`${role}: http://${HOST}:${port}\n`)); };
const VIEWPORT_META = '<meta name="viewport" content="width=device-width, initial-scale=1">';
const viewportMeta = (html) => (/<meta\s[^>]*name\s*=\s*["']?viewport/i.test(html) ? html : html.replace(/<head(\s[^>]*)?>/i, (m) => m + VIEWPORT_META));
const TABLE_SCRIPT = '<script>(function(){function go(){var b=document.getElementById("table-btn");if(!window.ariadneViewer||!b){setTimeout(go,20);return;}if(b.getAttribute("aria-pressed")!=="true")b.click();}go();})();</script>';
if (role === 'viewer') {
  const [port, dir] = a;
  const root = fs.realpathSync(dir);
  const index = path.join(root, 'index.html');
  serve(http.createServer((req, res) => {
    const head = req.method === 'HEAD';
    if (req.method !== 'GET' && !head) return send(res, 405, 'text/plain; charset=utf-8', 'GET only\n');
    let p;
    try { p = decodeURIComponent(new URL(req.url ?? '/', `http://${HOST}`).pathname); } catch { return send(res, 400, 'text/plain; charset=utf-8', 'bad path\n', head); }
    let table = false;
    if (p.startsWith('/table/')) { p = p.slice('/table'.length); table = p === '/' || p === '/index.html'; }
    if (p.endsWith('/')) p += 'index.html';
    let real = null;
    try { real = fs.realpathSync(path.join(root, p)); } catch { real = null; }
    if (real === null || !real.startsWith(`${root}${path.sep}`) || !fs.statSync(real).isFile()) return send(res, 404, 'text/plain; charset=utf-8', 'not found\n', head);
    let body = fs.readFileSync(real);
    if (table && real === index) body = Buffer.from(inject(body.toString('utf8'), TABLE_SCRIPT), 'utf8');
    return send(res, 200, TYPES[path.extname(real).toLowerCase()] ?? 'application/octet-stream', body, head);
  }), port);
} else if (role === 'host') {
  const [port, fixtureModule, clientFile, guideUrl, goal] = a;
  const client = fs.readFileSync(clientFile);
  const startJs = `AriadneGuide.start(${JSON.stringify(goal)}, { server: ${JSON.stringify(guideUrl)}, persist: false, reportDrift: false });\n`;
  const TAGS = '<script src="/.ariadne-guide/client.js"></script><script src="/.ariadne-guide/start.js"></script>';
  const { startFixture } = await import(pathToFileURL(fixtureModule).href);
  const fx = await startFixture();
  const app = new URL(fx.url);
  const own = `http://${HOST}:${port}`;
  serve(http.createServer((req, res) => {
    const u = new URL(req.url ?? '/', own);
    if (u.pathname === '/.ariadne-guide/client.js') return send(res, 200, 'text/javascript; charset=utf-8', client, req.method === 'HEAD');
    if (u.pathname === '/.ariadne-guide/start.js') return send(res, 200, 'text/javascript; charset=utf-8', startJs, req.method === 'HEAD');
    const headers = { ...req.headers, host: app.host };
    delete headers['accept-encoding'];
    const up = http.request({ host: HOST, port: app.port, method: req.method, path: req.url, headers }, (r) => {
      const h = { ...r.headers };
      if (typeof h.location === 'string' && h.location.startsWith(app.origin)) h.location = own + h.location.slice(app.origin.length);
      if (!/^text\/html/i.test(String(r.headers['content-type'] ?? ''))) { res.writeHead(r.statusCode ?? 502, h); r.pipe(res); return; }
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => { delete h['content-length']; res.writeHead(r.statusCode ?? 502, h); res.end(inject(viewportMeta(Buffer.concat(chunks).toString('utf8')), TAGS)); });
    });
    up.on('error', () => { if (!res.headersSent) send(res, 502, 'text/plain; charset=utf-8', 'the fixture app did not answer\n'); else res.end(); });
    req.pipe(up);
  }), port);
} else {
  fail(`unknown role ${role}`);
}
JS

# Prints the canonical form of $2 (symbolic links and ".." resolved, the tail may be missing) when it lies
# under <host root>/; otherwise refuses with rule $1.
under_pantheon() {
  local abs=""
  case "$2" in /*) abs="$(realpath -m -- "$2" 2>/dev/null || true)" ;; esac
  case "$abs" in
    "$HOST_ROOT"/?*) printf '%s\n' "$abs" ;;
    *) die "$1" "${3:-$2} does not resolve under $HOST_ROOT/" ;;
  esac
}

check_home_tmp() {
  CALLER_HOME="$(under_pantheon home-outside-pantheon "${HOME:-}" "HOME=${HOME:-}")"
  CALLER_TMP="$(under_pantheon tmpdir-outside-pantheon "${TMPDIR:-}" "TMPDIR=${TMPDIR:-}")"
}

# The sandbox root, resolved the same way by start and stop: ROOT (canonical) and ROOT_OVERRIDDEN (1 when
# UIQ_SANDBOX_ROOT names a root other than the default).
resolve_root() {
  ROOT="$(under_pantheon root-outside-pantheon "${UIQ_SANDBOX_ROOT:-$DEFAULT_ROOT}" "UIQ_SANDBOX_ROOT=${UIQ_SANDBOX_ROOT:-$DEFAULT_ROOT}")"
  [[ "${ROOT#"$HOST_ROOT"}" =~ ^/[A-Za-z0-9._/-]+$ ]] || die root-outside-pantheon "the sandbox root $ROOT has characters other than [A-Za-z0-9._/-]"
  case "$ROOT/" in "$HOST_ROOT"/shared/*) die root-outside-pantheon "the sandbox root $ROOT lies under $HOST_ROOT/shared/" ;; esac
  ROOT_OVERRIDDEN=0
  if [ "$ROOT" != "$(realpath -m -- "$DEFAULT_ROOT")" ]; then ROOT_OVERRIDDEN=1; fi
}
# An existing root must be a private folder of this user; start never changes its mode.
check_root_private() {
  if [ -e "$ROOT" ] || [ -L "$ROOT" ]; then
    [ -d "$ROOT" ] && [ ! -L "$ROOT" ] || die root-not-private "the sandbox root $ROOT is not a folder"
    [ "$(stat -c %u -- "$ROOT")" = "$(id -u)" ] || die root-not-private "the sandbox root $ROOT belongs to another user"
    local m
    m="$(stat -c %a -- "$ROOT")"
    [ $((8#$m & 8#077)) -eq 0 ] || die root-not-private "the sandbox root $ROOT has mode $m; it must be 0700 (start does not change it)"
  fi
}

# The caller's ARIADNE_HOME and ARIADNE_RUNS never lie inside the sandbox root, nor hold it.
check_root_overlap() {
  local v vp
  for v in ARIADNE_HOME ARIADNE_RUNS; do
    vp="${!v:-}"
    [ -n "$vp" ] || continue
    vp="$(realpath -m -- "$vp")"
    case "$ROOT/" in "$vp"/*) die root-overlaps-home "the sandbox root $ROOT lies inside the caller's $v" ;; esac
    case "$vp/" in "$ROOT"/*) die root-overlaps-home "the caller's $v lies inside the sandbox root $ROOT" ;; esac
  done
}
# $2 must be a real folder (no link) of this user, closed to group and others; otherwise rule $1. Its mode
# is never changed here.
check_private_dir() {
  [ -d "$2" ] && [ ! -L "$2" ] || die "$1" "$2 is not a folder (or is a link)"
  [ "$(realpath -- "$2")" = "$2" ] || die "$1" "$2 resolves to $(realpath -- "$2")"
  [ "$(stat -c %u -- "$2")" = "$(id -u)" ] || die "$1" "$2 belongs to another user"
  local m
  m="$(stat -c %a -- "$2")"
  [ $((8#$m & 8#077)) -eq 0 ] || die "$1" "$2 has mode $m; it must be 0700 (it is not changed)"
}
# The commit HEAD names, as a full 40-character SHA, or nothing.
head_sha() {
  local sha
  sha="$(rgit rev-parse --verify -q 'HEAD^{commit}' 2>/dev/null)" || return 0
  if [[ "$sha" =~ ^[0-9a-f]{40}$ ]]; then printf '%s\n' "$sha"; fi
}
loadavg() { local a b c _; read -r a b c _ </proc/loadavg; printf '%s %s %s\n' "$a" "$b" "$c"; }
# git on the repository with no global or system configuration or attributes file: only the
# repository's own (a local .git/info/attributes is refused by build, see verify_attributes).
rgit() { env -i PATH="$PATH" HOME="$CALLER_HOME" GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_ATTR_NOSYSTEM=1 git -C "$REPO" "$@"; }
# Rule $1 unless both stubs in folder $2 are regular files (no link, and $2 itself no link) whose
# bytes are the blobs of ui/e2e/fixtures/bin/<name> at commit $3 (git hash-object --no-filters, so no
# attribute or filter changes what is hashed).
verify_stubs() {
  local rule="$1" dir="$2" sha="$3" name want got
  [ -d "$dir" ] && [ ! -L "$dir" ] && [ "$(realpath -- "$dir")" = "$dir" ] || die "$rule" "$dir is not a folder of its own (a link, or missing)"
  for name in ariadne ariadne-deny-all; do
    [ -f "$dir/$name" ] && [ ! -L "$dir/$name" ] || die "$rule" "$dir/$name is not a regular file (a link, or missing)"
    want="$(rgit rev-parse --verify -q "$sha:ui/e2e/fixtures/bin/$name" 2>/dev/null)" ||
      die "$rule" "commit $sha holds no ui/e2e/fixtures/bin/$name in $REPO"
    got="$(rgit hash-object --no-filters -- "$dir/$name")" || die "$rule" "git hash-object failed on $dir/$name"
    [ "$got" = "$want" ] || die "$rule" "$dir/$name is not ui/e2e/fixtures/bin/$name at $sha (blob $got, the commit has $want)"
  done
}
# The test-only pause points (UIQ_SANDBOX_TEST_HOOKS=<folder>, honoured only with a root other than the
# default): at point $1, start writes <folder>/$1.ready and waits up to 120 s for <folder>/$1.go. It lets
# a test change the build folder between a check and its use. It never reaches the server.
HOOKS=""
hook() {
  [ -n "$HOOKS" ] || return 0
  : >"$HOOKS/$1.ready"
  local i
  for i in $(seq 1 1200); do
    [ -e "$HOOKS/$1.go" ] && return 0
    sleep 0.1
  done
  die test-hook-timeout "no $HOOKS/$1.go within 120 s"
}

# ---------------------------------------------------------------------------------------------- build
BUILD_WS=""
build_cleanup() {
  local rc=$?
  # Only the workspace this build made (<root>/builds/.tmp-<sha>-*), never a build folder.
  case "$BUILD_WS" in "$ROOT/builds/.tmp-"*) rm -rf -- "$BUILD_WS" ;; esac
  exit "$rc"
}

cmd_build() {
  [ "$#" -eq 0 ] || usage_die "build takes no argument"
  check_home_tmp
  local browsers="" cache=""
  if [ -n "${PLAYWRIGHT_BROWSERS_PATH:-}" ]; then browsers="$(under_pantheon browsers-outside-pantheon "$PLAYWRIGHT_BROWSERS_PATH")"; fi
  if [ -n "${npm_config_cache:-}" ]; then cache="$(under_pantheon home-outside-pantheon "$npm_config_cache" "npm_config_cache=$npm_config_cache")"; fi
  resolve_root
  check_root_overlap
  check_root_private
  local builds="$ROOT/builds"
  if [ -e "$builds" ] || [ -L "$builds" ]; then check_private_dir builds-not-private "$builds"; fi

  # 1. A committed tree only, so builds/<sha> holds exactly what <sha> holds.
  local dirty sha
  dirty="$(rgit status --porcelain --untracked-files=all)" || die dirty-tree "git status failed in $REPO"
  if [ -n "$dirty" ]; then
    die dirty-tree "git status --porcelain prints something in $REPO; build only builds a committed tree"
  fi
  sha="$(head_sha)"
  [ -n "$sha" ] || die no-commit "HEAD in $REPO names no commit with a 40-character SHA"
  # git archive honours the uncommitted .git/info/attributes (export-subst, export-ignore), which git
  # status does not show; a non-empty one is refused, and the exported stubs are checked below anyway.
  local attrs
  attrs="$(rgit rev-parse --git-path info/attributes)" || die build-failed "git rev-parse --git-path failed in $REPO"
  case "$attrs" in /*) ;; *) attrs="$REPO/$attrs" ;; esac
  if [ -s "$attrs" ]; then die local-attributes "$attrs is not empty; git archive would apply it, so the export could differ from the commit"; fi
  local dest="$builds/$sha"
  if [ -e "$dest" ] || [ -L "$dest" ]; then die build-exists "$dest exists; a build folder is never overwritten"; fi

  # 2. One build at a time; the workspace lives beside the build folders and is removed at the end.
  if [ ! -e "$ROOT" ]; then mkdir -p -- "$ROOT"; fi
  if [ ! -e "$builds" ]; then mkdir -- "$builds"; fi
  local lock_fd ws
  if [ -L "$builds/.lock" ] || { [ -e "$builds/.lock" ] && [ ! -f "$builds/.lock" ]; }; then
    die build-lock-not-file "$builds/.lock is a link or not a regular file"
  fi
  exec {lock_fd}>>"$builds/.lock"
  flock -n "$lock_fd" || die build-in-progress "another build holds $builds/.lock"
  if [ -e "$dest" ] || [ -L "$dest" ]; then die build-exists "$dest exists; a build folder is never overwritten"; fi
  # Every process of a build holds the lock until it ends, so with the lock held a workspace is a stale
  # one from a killed build: removed (only .tmp-<sha>-* entries; never a build folder).
  for ws in "$builds"/.tmp-*; do
    [ -e "$ws" ] || [ -L "$ws" ] || continue
    [[ "${ws##*/}" =~ ^\.tmp-[0-9a-f]{40}-[A-Za-z0-9]+$ ]] || continue
    note "removing the stale workspace of a killed build: $ws"
    rm -rf -- "$ws"
  done
  trap build_cleanup EXIT
  trap 'exit 130' INT TERM
  BUILD_WS="$(mktemp -d -- "$builds/.tmp-$sha-XXXXXX")"
  local src="$BUILD_WS/src" out="$BUILD_WS/out" t0=$SECONDS load0 load1
  load0="$(loadavg)"
  note "building $sha in $BUILD_WS (load average $load0)"
  mkdir -- "$src" "$out"
  rgit archive --format=tar "$sha" | tar -x -C "$src" || die build-failed "exporting $sha with git archive failed"
  verify_stubs stub-not-commit "$src/ui/e2e/fixtures/bin" "$sha"

  # 3. npm ci at the root and in ui/, then the production build (postbuild copies .next/static beside
  #    server.js and runs check-trace.mjs), all in the workspace. Both installs run with --ignore-scripts:
  #    no dependency install script runs. At this commit only the root has any (esbuild's postinstall,
  #    which checks the platform binary of tsx's esbuild, and fsevents, macOS only), and the UI build
  #    needs neither: it uses ui/'s own dependencies, whose lockfile lists no install script. The lock
  #    stays held by every process of the build, so a killed build's leftovers keep it until they end.
  local env=(PATH="$PATH" HOME="$CALLER_HOME" TMPDIR="$CALLER_TMP" NEXT_TELEMETRY_DISABLED=1)
  if [ -n "$browsers" ]; then env+=(PLAYWRIGHT_BROWSERS_PATH="$browsers"); fi
  if [ -n "$cache" ]; then env+=(npm_config_cache="$cache"); fi
  (
    cd -- "$src"
    env -i "${env[@]}" npm ci --ignore-scripts --prefer-offline --no-audit --no-fund
    cd -- "$src/ui"
    env -i "${env[@]}" npm ci --ignore-scripts --prefer-offline --no-audit --no-fund
    env -i "${env[@]}" npm run build
  ) </dev/null >&2 || die build-failed "npm ci or npm run build failed for $sha (output above)"

  # 4. Assemble: the standalone tree and the two stubs of that commit, then one rename into place.
  local standalone="$src/ui/.next/standalone" stubs="$src/ui/e2e/fixtures/bin" name
  [ -f "$standalone/ui/server.js" ] && [ ! -L "$standalone/ui/server.js" ] && [ -d "$standalone/ui/.next/static" ] ||
    die build-failed "the build left no standalone server.js with .next/static beside it"
  mv -T -- "$standalone" "$out/standalone" || die build-failed "moving the standalone tree failed"
  mkdir -- "$out/bin"
  for name in ariadne ariadne-deny-all; do
    [ -f "$stubs/$name" ] && [ ! -L "$stubs/$name" ] || die build-failed "$sha holds no regular file ui/e2e/fixtures/bin/$name"
    cp -- "$stubs/$name" "$out/bin/$name" && chmod 0700 -- "$out/bin/$name" && cmp -s -- "$stubs/$name" "$out/bin/$name" ||
      die build-failed "copying the stub $name failed"
  done
  verify_stubs stub-not-commit "$out/bin" "$sha"
  local size wall
  size="$(du -s -B1 -- "$out" | cut -f1)"
  wall=$((SECONDS - t0))
  load1="$(loadavg)"
  env -i PATH="$PATH" "$NODE" -e '
    const [file, sha, builtAt, wall, l0, l1, size] = process.argv.slice(1);
    const n = (s) => s.split(" ").map(Number);
    const info = { schema: 1, build_sha: sha, built_at: builtAt, wall_s: Number(wall), load_avg_start: n(l0), load_avg_end: n(l1), size_bytes: Number(size) };
    require("node:fs").writeFileSync(file, JSON.stringify(info, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  ' -- "$out/build.json" "$sha" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$wall" "$load0" "$load1" "$size" || die build-failed "writing build.json failed"
  # A rename that never replaces a target, not even an empty folder: mv -n skips an existing builds/<sha>
  # (renameat2 RENAME_NOREPLACE), and the workspace's folder still being there shows it was skipped.
  mv -T --no-clobber -- "$out" "$dest" || true
  if [ -e "$out" ] || [ -L "$out" ]; then
    if [ -e "$dest" ] || [ -L "$dest" ]; then die build-exists "$dest appeared during the build; it is left as it is"; fi
    die build-failed "renaming the finished build into $dest failed"
  fi
  note "built $sha in $wall s (load average 1/5/15 min: $load0 at start, $load1 at end); $dest takes $((size / 1048576)) MB on disk ($size bytes)"
  printf '%s\n' "$dest"
}

# ----------------------------------------------------------------------------------------------- seed
# The seed (story sandbox-seed-freeze, contract C16): <root>/seed, its archive folder, the committed id.
DEFAULT_ARCHIVE="$HOST_ROOT/shared/ariadne/ui-quality/seed-archive"
SEED_ID_FILE="scenarios/ui-quality/seed.id"
# The disk budget of one seed (written to seed-build.json before the crawl). Free space must hold the seed
# and its archive: twice the budget, on the root's filesystem and on the archive's.
SEED_DISK_BUDGET_BYTES=$((2 * 1024 * 1024 * 1024))

# A PATH for node children: the folder of node unless it lies under a home or temp folder, then /usr/bin:/bin.
node_path() {
  local node_dir
  node_dir="$(dirname -- "$NODE")"
  case "$node_dir/" in
    /home/* | /root/* | /tmp/* | /var/tmp/*) echo /usr/bin:/bin ;;
    *) echo "$node_dir:/usr/bin:/bin" ;;
  esac
}

# SEED_DIR and ARCHIVE_DIR (canonical) for the resolved root. UIQ_SANDBOX_ARCHIVE is test-only: honoured
# with a root other than the default, under <host root>/. The archive never lies inside the sandbox root.
resolve_seed_paths() {
  SEED_DIR="$ROOT/seed"
  if [ -n "${UIQ_SANDBOX_ARCHIVE:-}" ]; then
    [ "$ROOT_OVERRIDDEN" = 1 ] || die archive-override-needs-root "UIQ_SANDBOX_ARCHIVE is honoured only with a UIQ_SANDBOX_ROOT other than $DEFAULT_ROOT"
    ARCHIVE_DIR="$(under_pantheon archive-outside-pantheon "$UIQ_SANDBOX_ARCHIVE" "UIQ_SANDBOX_ARCHIVE=$UIQ_SANDBOX_ARCHIVE")"
  else
    ARCHIVE_DIR="$(realpath -m -- "$DEFAULT_ARCHIVE")"
  fi
  [[ "${ARCHIVE_DIR#"$HOST_ROOT"}" =~ ^/[A-Za-z0-9._/-]+$ ]] || die archive-outside-pantheon "the archive folder $ARCHIVE_DIR has characters other than [A-Za-z0-9._/-]"
  case "$ARCHIVE_DIR/" in "$ROOT"/*) die archive-in-root "the archive folder $ARCHIVE_DIR lies inside the sandbox root $ROOT, which is working scratch" ;; esac
  case "$ROOT/" in "$ARCHIVE_DIR"/*) die archive-in-root "the sandbox root $ROOT lies inside the archive folder $ARCHIVE_DIR" ;; esac
}

# The committed seed id, or nothing when none is committed: the one line of scenarios/ui-quality/seed.id at
# HEAD (git, not the working tree), or <root>/seed.id for a root other than the default (the tests' stand-in).
committed_seed_id() {
  local v=""
  if [ "$ROOT_OVERRIDDEN" = 1 ]; then
    local f="$ROOT/seed.id"
    if [ ! -e "$f" ] && [ ! -L "$f" ]; then return 0; fi
    [ -f "$f" ] && [ ! -L "$f" ] || die seed-id-invalid "$f is not a regular file"
    v="$(cat -- "$f")"
  else
    v="$(rgit show "HEAD:$SEED_ID_FILE" 2>/dev/null)" || return 0
  fi
  [[ "$v" =~ ^[0-9a-f]{64}$ ]] || die seed-id-invalid "the committed seed id is not one line of 64 hex characters"
  printf '%s\n' "$v"
}

# "<computed> <stored>" for a seed folder (strict: exactly home/, runs/, seed-index.json), or rule $1.
seed_ids() {
  local out rc=0
  out="$(helper seed-id "$2" "${3:-1}" 2>&1)" || rc=$?
  if [ "$rc" = 4 ]; then die seed-real-data "$2: $out"; fi
  [ "$rc" = 0 ] || die "$1" "$2 is not a well-formed seed: $out"
  printf '%s\n' "$out"
}
# Refuses (seed-real-data) a folder that holds a REAL-DATA marker anywhere, at its top included.
refuse_real_data() {
  local hit
  hit="$(find "$1" -name REAL-DATA -print -quit 2>/dev/null || true)"
  [ -z "$hit" ] || die seed-real-data "$hit is a REAL-DATA marker; real data is never a seed"
}

# Rule $1 unless the folder $2 is a seed whose files hash to the id its index names, and that id is $3 when
# $3 is not empty. Prints the id.
verify_seed() {
  local ids computed stored
  refuse_real_data "$2"
  # verify_seed runs inside $(...), where bash does not apply set -e to a failed substitution: exit explicitly.
  ids="$(seed_ids "$1" "$2")" || exit 1
  computed="${ids%% *}"
  [[ "$computed" =~ ^[0-9a-f]{64}$ ]] || die "$1" "$2: no seed id could be computed"
  stored="${ids##* }"
  [ "$computed" = "$stored" ] || die "$1" "$2: its files hash to seed_id $computed, its index names $stored"
  if [ -n "${3:-}" ] && [ "$computed" != "$3" ]; then die "$1" "$2: seed_id $computed is not the committed id $3"; fi
  printf '%s\n' "$computed"
}

# Read-only: folders 0500, files 0400 (the seed's own folder last, after any rename).
freeze() {
  find "$1" -mindepth 1 -type f -exec chmod 0400 {} +
  find "$1" -mindepth 1 -type d -exec chmod 0500 {} +
}

free_bytes() { df -B1 --output=avail -- "$1" | tail -n 1 | tr -d ' '; }

# Writes <archive>/<id>.tar (home/, runs/, seed-index.json) and <id>.sha256 from the seed folder $1.
archive_seed() {
  local seed="$1" id="$2" tmp sum
  if [ ! -e "$ARCHIVE_DIR" ]; then mkdir -p -- "$ARCHIVE_DIR"; fi
  check_private_dir archive-not-private "$ARCHIVE_DIR"
  if [ -e "$ARCHIVE_DIR/$id.tar" ] || [ -L "$ARCHIVE_DIR/$id.tar" ]; then die archive-exists "$ARCHIVE_DIR/$id.tar exists; an archive is never overwritten"; fi
  tmp="$(mktemp -- "$ARCHIVE_DIR/.tmp-$id-XXXXXX")"
  tar --create --format=posix --sort=name --numeric-owner --owner=0 --group=0 --mode=u+rwX,go-rwx \
    --pax-option=delete=atime,delete=ctime -f "$tmp" -C "$seed" home runs seed-index.json || { rm -f -- "$tmp"; die seed-failed "writing the archive of $seed failed"; }
  sum="$(sha256sum -- "$tmp" | cut -d' ' -f1)"
  chmod 0400 -- "$tmp"
  mv -T --no-clobber -- "$tmp" "$ARCHIVE_DIR/$id.tar" || true
  if [ -e "$tmp" ]; then rm -f -- "$tmp"; die archive-exists "$ARCHIVE_DIR/$id.tar appeared meanwhile; left as it is"; fi
  printf '%s  %s\n' "$sum" "$id.tar" >"$ARCHIVE_DIR/$id.sha256.tmp"
  chmod 0400 -- "$ARCHIVE_DIR/$id.sha256.tmp"
  mv -T -- "$ARCHIVE_DIR/$id.sha256.tmp" "$ARCHIVE_DIR/$id.sha256"
  note "archived the seed as $ARCHIVE_DIR/$id.tar (SHA-256 $sum, $(stat -c %s -- "$ARCHIVE_DIR/$id.tar") bytes)"
}

# Restores <archive>/<id>.tar into <root>/seed through a workspace; the result must verify as seed $id.
# Rule archive-corrupt unless <archive>/<id>.tar and <id>.sha256 are regular files and the tar hashes to it.
verify_archive_hash() {
  local tar="$ARCHIVE_DIR/$1.tar" sumf="$ARCHIVE_DIR/$1.sha256" want got
  [ -f "$tar" ] && [ ! -L "$tar" ] && [ -f "$sumf" ] && [ ! -L "$sumf" ] || die archive-corrupt "$tar or $sumf is missing or not a regular file"
  want="$(cut -d' ' -f1 <"$sumf")"
  got="$(sha256sum -- "$tar" | cut -d' ' -f1)"
  [[ "$want" =~ ^[0-9a-f]{64}$ ]] && [ "$got" = "$want" ] || die archive-corrupt "$tar hashes to $got; $sumf names $want"
}

restore_seed() {
  local id="$1" tar="$ARCHIVE_DIR/$1.tar" names types n
  verify_archive_hash "$id"
  # Only folders and regular files, only under home/ and runs/ or the index, no ".." segment.
  types="$(tar -tvf "$tar" | cut -c1 | sort -u | tr -d '\n')" || die archive-corrupt "tar cannot list $tar"
  [[ "$types" =~ ^[-d]+$ ]] || die archive-corrupt "$tar holds entries that are neither folders nor regular files (types: $types)"
  names="$(tar -tf "$tar")" || die archive-corrupt "tar cannot list $tar"
  while IFS= read -r n; do
    [[ "$n" =~ ^(home|runs)(/.*)?$ || "$n" == seed-index.json ]] || die archive-corrupt "$tar holds the path $n outside home/, runs/ and seed-index.json"
    case "/$n/" in */../* | */./*) die archive-corrupt "$tar holds the path $n with a . or .. segment" ;; esac
  done <<<"$names"
  SEED_WS="$(mktemp -d -- "$ROOT/.seed-tmp-XXXXXX")"
  mkdir -- "$SEED_WS/seed"
  tar -x --no-same-owner --no-same-permissions -f "$tar" -C "$SEED_WS/seed" || die archive-corrupt "extracting $tar failed"
  verify_seed archive-corrupt "$SEED_WS/seed" "$id" >/dev/null
  freeze "$SEED_WS/seed"
  mv -T --no-clobber -- "$SEED_WS/seed" "$SEED_DIR" || true
  if [ -e "$SEED_WS/seed" ]; then die seed-exists "$SEED_DIR appeared during the restore; it is left as it is"; fi
  chmod 0500 -- "$SEED_DIR"
  note "restored the seed $id from $tar"
}

SEED_WS=""
DERIVE_WS=""
DERIVE_GUIDE_PID=""
CHART_TREE=""
seed_cleanup() {
  local rc=$?
  # The short-lived guide server of derive (a process this run started, by its pid), then the workspaces this
  # run made (<root>/.seed-tmp-*, <root>/derived/.tmp-*), never the seed, the archive or a derived folder.
  if [ -n "$DERIVE_GUIDE_PID" ]; then kill -KILL "$DERIVE_GUIDE_PID" 2>/dev/null || true; fi
  case "$SEED_WS" in
    "$ROOT/.seed-tmp-"*) chmod -R u+w -- "$SEED_WS" 2>/dev/null || true; rm -rf -- "$SEED_WS" ;;
  esac
  case "$DERIVE_WS" in
    "$ROOT/derived/.tmp-"*) chmod -R u+w -- "$DERIVE_WS" 2>/dev/null || true; rm -rf -- "$DERIVE_WS" ;;
  esac
  exit "$rc"
}

# The chart site and the guide client of seed $1 at the commit HEAD names (story sandbox-viewer-guide), kept in
# <root>/derived/<seed_id>/<build_sha>/, outside the hashed seed (see the header). $2 is the committed id (or
# empty). Built only when HEAD has a build folder and the tree is clean; otherwise a note says why and nothing
# is written. An existing folder must verify; it is never rebuilt or replaced.
derive_viewer_guide() {
  local id="$1" committed="${2:-}" sha tree dest snap gsnap out
  sha="$(head_sha)"
  if [ -z "$sha" ] || [ ! -d "$ROOT/builds/$sha" ] || [ -L "$ROOT/builds/$sha" ]; then
    note "no build folder for HEAD (${sha:-none}) under $ROOT/builds: the chart site and the guide client are kept per build, so none is built (run build first)"
    return 0
  fi
  local derived="$ROOT/derived"
  dest="$derived/$id/$sha"
  if [ -e "$derived" ] || [ -L "$derived" ]; then check_private_dir derived-not-private "$derived"; fi
  if [ -e "$dest" ] || [ -L "$dest" ]; then
    check_private_dir derived-not-private "$derived/$id"
    [ -d "$dest" ] && [ ! -L "$dest" ] && [ "$(realpath -- "$dest")" = "$dest" ] || die derived-mismatch "$dest is not a folder of its own"
    out="$(helper check-derived "$dest" "$id" "$sha" 2>&1)" || die derived-mismatch "$dest no longer matches its derived.json: $out"
    note "the chart site and the guide client of seed $id at $sha verify in $dest; nothing to do"
    return 0
  fi
  if [ -n "$CHART_TREE" ]; then
    tree="$CHART_TREE"
  else
    tree="$REPO"
    local dirty
    dirty="$(rgit status --porcelain --untracked-files=all)" || die derive-failed "git status failed in $REPO"
    if [ -n "$dirty" ]; then
      note "the tree is not clean (git status --porcelain prints something): the chart site and the guide client are built only from a clean tree at the build's commit, so none is built"
      return 0
    fi
  fi
  snap="$(helper default-snapshot "$SEED_DIR/seed-index.json" viewer-graph.loaded)"
  gsnap="$(helper default-snapshot "$SEED_DIR/seed-index.json" guide-card.loaded)"
  if [ -z "$snap" ] || [ -z "$gsnap" ]; then
    note "the seed index's default set names no snapshot for viewer-graph.loaded or guide-card.loaded: no chart site or guide client is built"
    return 0
  fi
  local s
  for s in "$snap" "$gsnap"; do
    [ -f "$SEED_DIR/runs/$s/graph.json" ] && [ ! -L "$SEED_DIR/runs/$s/graph.json" ] || die derive-failed "$SEED_DIR/runs/$s/graph.json is not a regular file"
  done
  if [ ! -e "$derived" ]; then mkdir -m 700 -- "$derived"; fi
  check_private_dir derived-not-private "$derived"
  # Stale workspaces of a killed seed (the seed lock is held, so no other seed is running).
  local ws
  for ws in "$derived"/.tmp-*; do
    [ -e "$ws" ] || [ -L "$ws" ] || continue
    [[ "${ws##*/}" =~ ^\.tmp-[A-Za-z0-9]+$ ]] || continue
    chmod -R u+w -- "$ws" 2>/dev/null || true
    rm -rf -- "$ws"
  done
  DERIVE_WS="$(mktemp -d -- "$derived/.tmp-XXXXXX")"
  local W="$DERIVE_WS" t0=$SECONDS
  mkdir -- "$W/out" "$W/out/guide" "$W/home" "$W/tmp"
  # The commands' environment: an allowlist with a home and temp folder of the workspace's own.
  local env=(PATH="$(node_path)" HOME="$W/home" TMPDIR="$W/tmp")
  note "building the chart site of $snap with \`ariadne chart\` at $sha"
  if ! (cd -- "$tree" && exec env -i "${env[@]}" timeout 1200 "$NODE" bin/ariadne.js chart "$SEED_DIR/runs/$snap" --out "$W/out/chart") >"$W/chart.log" 2>&1 </dev/null; then
    tail -n 20 -- "$W/chart.log" >&2 || true
    die derive-failed "ariadne chart failed (log above)"
  fi
  # The guide client: what `ariadne guide serve` answers on GET /client.js (an ephemeral 127.0.0.1 port, stopped at once).
  (cd -- "$tree" && exec env -i "${env[@]}" "$NODE" bin/ariadne.js guide serve --config "$tree/test/fixtures/configs/sandbox-guide.json" "$SEED_DIR/runs/$gsnap" --host 127.0.0.1 --port 0) >"$W/guide.log" 2>&1 </dev/null &
  DERIVE_GUIDE_PID=$!
  local gurl="" i
  for i in $(seq 1 600); do
    gurl="$(grep -o -m 1 -E '^guide: http://127\.0\.0\.1:[0-9]+' -- "$W/guide.log" 2>/dev/null | cut -d' ' -f2 || true)"
    [ -n "$gurl" ] && break
    kill -0 "$DERIVE_GUIDE_PID" 2>/dev/null || break
    sleep 0.1
  done
  if [ -z "$gurl" ]; then
    tail -n 20 -- "$W/guide.log" >&2 || true
    die derive-failed "ariadne guide serve did not start (log above)"
  fi
  out="$(helper fetch "$gurl/client.js" "$W/out/guide/client.js" 2>&1)" || die derive-failed "GET $gurl/client.js: $out"
  kill -TERM "$DERIVE_GUIDE_PID" 2>/dev/null || true
  for i in $(seq 1 50); do kill -0 "$DERIVE_GUIDE_PID" 2>/dev/null || break; sleep 0.1; done
  kill -KILL "$DERIVE_GUIDE_PID" 2>/dev/null || true
  wait "$DERIVE_GUIDE_PID" 2>/dev/null || true
  DERIVE_GUIDE_PID=""
  out="$(helper write-derived "$W/out" "$id" "$sha" "$snap" "$gsnap" 2>&1)" || die derive-failed "writing derived.json failed: $out"
  freeze "$W/out"
  if [ ! -e "$derived/$id" ]; then mkdir -m 700 -- "$derived/$id"; fi
  check_private_dir derived-not-private "$derived/$id"
  mv -T --no-clobber -- "$W/out" "$dest" || true
  if [ -e "$W/out" ]; then die derived-mismatch "$dest appeared meanwhile; it is left as it is"; fi
  chmod 0500 -- "$dest"
  # The commands only read the seed: it must still verify as the same id.
  local again
  again="$(verify_seed seed-mismatch "$SEED_DIR" "$committed")" || exit 1
  [ "$again" = "$id" ] || die seed-mismatch "the seed verifies as $again after the chart build, not $id"
  note "kept the chart site of $snap and the guide client in $dest ($((SECONDS - t0)) s)"
}

cmd_seed() {
  [ "$#" -eq 0 ] || usage_die "seed takes no argument"
  check_home_tmp
  local browsers=""
  if [ -n "${PLAYWRIGHT_BROWSERS_PATH:-}" ]; then browsers="$(under_pantheon browsers-outside-pantheon "$PLAYWRIGHT_BROWSERS_PATH")"; fi
  resolve_root
  check_root_overlap
  check_root_private
  resolve_seed_paths
  local generator=""
  if [ -n "${UIQ_SANDBOX_SEED_GENERATOR:-}" ]; then
    [ "$ROOT_OVERRIDDEN" = 1 ] || die generator-override-needs-root "UIQ_SANDBOX_SEED_GENERATOR is honoured only with a UIQ_SANDBOX_ROOT other than $DEFAULT_ROOT"
    generator="$(under_pantheon generator-override-needs-root "$UIQ_SANDBOX_SEED_GENERATOR" "UIQ_SANDBOX_SEED_GENERATOR=$UIQ_SANDBOX_SEED_GENERATOR")"
    [ -f "$generator" ] || die generator-override-needs-root "$generator is not a file"
  fi
  # The test-only stand-in checkout of the chart and guide commands (story sandbox-viewer-guide), checked before
  # anything is read or locked.
  CHART_TREE=""
  if [ -n "${UIQ_SANDBOX_CHART_REPO:-}" ]; then
    [ "$ROOT_OVERRIDDEN" = 1 ] || die chart-repo-needs-root "UIQ_SANDBOX_CHART_REPO is honoured only with a UIQ_SANDBOX_ROOT other than $DEFAULT_ROOT"
    CHART_TREE="$(under_pantheon chart-repo-needs-root "$UIQ_SANDBOX_CHART_REPO" "UIQ_SANDBOX_CHART_REPO=$UIQ_SANDBOX_CHART_REPO")"
    [ -f "$CHART_TREE/bin/ariadne.js" ] || die chart-repo-needs-root "$CHART_TREE/bin/ariadne.js is not a file"
  fi
  local committed
  committed="$(committed_seed_id)"

  # One seed at a time: a kernel flock on <root>/seed.lock, held to the end.
  if [ ! -e "$ROOT" ]; then mkdir -p -- "$ROOT"; fi
  local lock_fd
  if [ -L "$ROOT/seed.lock" ] || { [ -e "$ROOT/seed.lock" ] && [ ! -f "$ROOT/seed.lock" ]; }; then
    die seed-lock-not-file "$ROOT/seed.lock is a link or not a regular file"
  fi
  exec {lock_fd}>>"$ROOT/seed.lock"
  flock -n "$lock_fd" || die seed-in-progress "another seed holds $ROOT/seed.lock"
  trap seed_cleanup EXIT
  trap 'exit 130' INT TERM
  # Stale workspaces of a killed seed (with the lock held, no other seed is running).
  local ws
  for ws in "$ROOT"/.seed-tmp-*; do
    [ -e "$ws" ] || [ -L "$ws" ] || continue
    [[ "${ws##*/}" =~ ^\.seed-tmp-[A-Za-z0-9]+(\.log)?$ ]] || continue
    note "removing the stale workspace of a killed seed: $ws"
    chmod -R u+w -- "$ws" 2>/dev/null || true
    rm -rf -- "$ws"
  done

  # 1. A seed exists: it must verify (and be the committed one, when one is committed); then nothing is done.
  if [ -e "$SEED_DIR" ] || [ -L "$SEED_DIR" ]; then
    [ -d "$SEED_DIR" ] && [ ! -L "$SEED_DIR" ] && [ "$(realpath -- "$SEED_DIR")" = "$SEED_DIR" ] || die seed-not-folder "$SEED_DIR is not a folder of its own"
    local id
    id="$(verify_seed seed-mismatch "$SEED_DIR" "$committed")"
    if [ ! -e "$ARCHIVE_DIR/$id.tar" ] && [ ! -L "$ARCHIVE_DIR/$id.tar" ]; then
      note "the archive $ARCHIVE_DIR/$id.tar is missing; writing it from the seed"
      archive_seed "$SEED_DIR" "$id"
    else
      # The archive is the only way back to this seed: it must still hash to its .sha256.
      check_private_dir archive-not-private "$ARCHIVE_DIR"
      verify_archive_hash "$id"
    fi
    note "the seed $SEED_DIR verifies as $id; nothing to do"
    derive_viewer_guide "$id" "$committed"
    printf '%s\n' "$id"
    return 0
  fi

  # 2. No seed: restore it from its archive. A committed id names the archive; without one, the only archive.
  local tars=() t
  if [ -e "$ARCHIVE_DIR" ] || [ -L "$ARCHIVE_DIR" ]; then
    check_private_dir archive-not-private "$ARCHIVE_DIR"
    for t in "$ARCHIVE_DIR"/*.tar; do
      [ -e "$t" ] || continue
      [[ "${t##*/}" =~ ^[0-9a-f]{64}\.tar$ ]] && tars+=("${t##*/}")
    done
  fi
  if [ -n "$committed" ]; then
    [ -e "$ARCHIVE_DIR/$committed.tar" ] || [ -L "$ARCHIVE_DIR/$committed.tar" ] ||
      die seed-lost "no seed at $SEED_DIR and no archive $ARCHIVE_DIR/$committed.tar of the committed id; a new crawl would stamp other ids, so seed does not regenerate it"
    restore_seed "$committed"
    derive_viewer_guide "$committed" "$committed"
    printf '%s\n' "$committed"
    return 0
  fi
  if [ "${#tars[@]}" -gt 1 ]; then die archive-ambiguous "$ARCHIVE_DIR holds ${#tars[@]} archives and no seed id is committed; commit the one to restore"; fi
  if [ "${#tars[@]}" -eq 1 ]; then
    restore_seed "${tars[0]%.tar}"
    derive_viewer_guide "${tars[0]%.tar}" "$committed"
    printf '%s\n' "${tars[0]%.tar}"
    return 0
  fi

  # 3. Neither: generate. The disk budget is written and checked before anything runs.
  local t0=$SECONDS load0 started record="$ROOT/seed-build.json" free_root free_archive
  load0="$(loadavg)"
  started="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  if [ ! -e "$ARCHIVE_DIR" ]; then mkdir -p -- "$ARCHIVE_DIR"; fi
  check_private_dir archive-not-private "$ARCHIVE_DIR"
  free_root="$(free_bytes "$ROOT")"
  free_archive="$(free_bytes "$ARCHIVE_DIR")"
  env -i PATH="$PATH" "$NODE" -e '
    const [file, budget, fr, fa, started, l0] = process.argv.slice(1);
    const rec = { schema: 1, started_at: started, disk_budget_bytes: Number(budget), free_bytes_root: Number(fr), free_bytes_archive: Number(fa), load_avg_start: l0.split(" ").map(Number) };
    require("node:fs").writeFileSync(file, JSON.stringify(rec, null, 2) + "\n", { mode: 0o600 });
  ' -- "$record" "$SEED_DISK_BUDGET_BYTES" "$free_root" "$free_archive" "$started" "$load0"
  note "disk budget of the seed: $SEED_DISK_BUDGET_BYTES bytes (recorded in $record); free: $free_root bytes under $ROOT, $free_archive under $ARCHIVE_DIR"
  if [ "$free_root" -lt $((2 * SEED_DISK_BUDGET_BYTES)) ] || [ "$free_archive" -lt $((2 * SEED_DISK_BUDGET_BYTES)) ]; then
    die disk-budget "less than twice the seed's disk budget ($((2 * SEED_DISK_BUDGET_BYTES)) bytes) is free under $ROOT or $ARCHIVE_DIR"
  fi

  SEED_WS="$(mktemp -d -- "$ROOT/.seed-tmp-XXXXXX")"
  local S="$SEED_WS/seed"
  mkdir -- "$S" "$S/home" "$S/runs"
  # The generator's environment: an allowlist; its lock, home and runs are the seed folder's own.
  local gen_env=(
    PATH="$(node_path)"
    HOME="$CALLER_HOME"
    TMPDIR="$CALLER_TMP"
    ARIADNE_HOME="$S/home"
    ARIADNE_RUNS="$S/runs"
    ARIADNE_LOCK="$S/crawl.lock"
  )
  if [ -n "$browsers" ]; then gen_env+=(PLAYWRIGHT_BROWSERS_PATH="$browsers"); fi
  local cmd=("$NODE" --import tsx ui/e2e/fixtures/make-sandbox-seed.ts "$S")
  if [ -n "$generator" ]; then cmd=("$NODE" "$generator" "$S"); fi
  note "generating the seed in $S (load average $load0)"
  # The generator keeps the seed lock (as build's processes keep theirs), so a killed seed's leftovers hold it.
  if ! (
    cd -- "$REPO"
    exec env -i "${gen_env[@]}" timeout 7200 "${cmd[@]}"
  ) >"$SEED_WS/summary.out" 2>"$SEED_WS.log" </dev/null; then
    tail -n 30 -- "$SEED_WS.log" >&2 || true
    cp -f -- "$SEED_WS.log" "$ROOT/seed-build.log" 2>/dev/null || true
    rm -f -- "$SEED_WS.log"
    die seed-failed "the seed generator failed (log above, kept in $ROOT/seed-build.log)"
  fi
  cp -f -- "$SEED_WS.log" "$ROOT/seed-build.log"
  rm -f -- "$SEED_WS.log"
  tail -n 1 -- "$SEED_WS/summary.out" >"$SEED_WS/summary.json"
  rm -f -- "$S/crawl.lock"

  # 4. Index, id, read-only, archive, then one rename into place.
  local out
  out="$(helper write-index "$S" "$SEED_WS/summary.json" 2>&1)" || die seed-index-invalid "the generator's summary is not a seed index: $out"
  out="$(helper check-params "$S" 2>&1)" || die seed-params-missing "index entries name ids the seed does not hold:
$out"
  [ -z "$out" ] || note "$out"
  local id size asize
  id="$(seed_ids seed-failed "$S")"
  id="${id%% *}"
  helper fill-id "$S" "$id"
  id="$(verify_seed seed-failed "$S")"
  size="$(du -s -B1 -- "$S" | cut -f1)"
  if [ "$size" -gt "$SEED_DISK_BUDGET_BYTES" ]; then die seed-over-budget "the seed takes $size bytes, over its budget of $SEED_DISK_BUDGET_BYTES"; fi
  freeze "$S"
  archive_seed "$S" "$id"
  asize="$(stat -c %s -- "$ARCHIVE_DIR/$id.tar")"
  mv -T --no-clobber -- "$S" "$SEED_DIR" || true
  if [ -e "$S" ]; then die seed-exists "$SEED_DIR appeared during the build; it is left as it is (the archive $id stays)"; fi
  chmod 0500 -- "$SEED_DIR"
  local wall=$((SECONDS - t0)) load1
  load1="$(loadavg)"
  env -i PATH="$PATH" "$NODE" -e '
    const fs = require("node:fs");
    const [file, summary, id, wall, l1, size, asize, archive] = process.argv.slice(1);
    const rec = JSON.parse(fs.readFileSync(file, "utf8"));
    let s = {};
    try { s = JSON.parse(fs.readFileSync(summary, "utf8")); } catch {}
    Object.assign(rec, { seed_id: id, wall_s: Number(wall), load_avg_end: l1.split(" ").map(Number), seed_bytes: Number(size), archive_bytes: Number(asize), archive, crawl: s.crawl ?? null, generators: s.generators ?? null });
    fs.writeFileSync(file, JSON.stringify(rec, null, 2) + "\n", { mode: 0o600 });
  ' -- "$record" "$SEED_WS/summary.json" "$id" "$wall" "$load1" "$size" "$asize" "$ARCHIVE_DIR/$id.tar"
  cp -f -- "$record" "$ARCHIVE_DIR/$id.build.json" && chmod 0400 -- "$ARCHIVE_DIR/$id.build.json" || true
  note "seeded $id in $wall s (load average 1/5/15 min: $load0 at start, $load1 at end); the seed takes $size bytes, its archive $asize bytes; record: $record"
  note "commit the id as the one line of $SEED_ID_FILE"
  derive_viewer_guide "$id" "$committed"
  printf '%s\n' "$id"
}

# ---------------------------------------------------------------------------------------------- start
INST=""
CREATED=0
SERVER_PID=""
STARTED=0
LOCK_FD=""
HOST_LOCK_FD=""

start_cleanup() {
  local rc=$?
  if [ "$STARTED" = 1 ]; then return; fi
  if [ -n "$SERVER_PID" ]; then
    helper signal SIGTERM "$SERVER_PID" "$INST" || true
    for _ in $(seq 1 50); do
      [ -z "$(helper members "$SERVER_PID" "$INST")" ] && break
      sleep 0.1
    done
    helper signal SIGKILL "$SERVER_PID" "$INST" || true
  fi
  if [ "$CREATED" = 1 ] && [ -n "$INST" ]; then rm -rf -- "$INST"; fi
  exit "$rc"
}

# Port locks are host-wide as well as per root: two starts under different roots (two lanes' test roots,
# or a test root and the default one) could otherwise both pick a port while each is still populating,
# before anything listens, and the second one's readiness probe would reach the other's server. The
# host lock lives at one fixed private folder, whatever the root.
HOST_PORT_LOCKS="$HOST_ROOT/scratch/ariadne/ui-sandbox-ports"

# Tries the kernel locks of one port, the host-wide one first; on success HOST_LOCK_FD and LOCK_FD hold them.
take_lock() {
  local h="$HOST_PORT_LOCKS/$1.lock" f="$ROOT/i-$1.lock"
  if [ ! -e "$HOST_PORT_LOCKS" ]; then (umask 077 && mkdir -p -- "$HOST_PORT_LOCKS") || return 1; fi
  if [ -L "$HOST_PORT_LOCKS" ] || [ ! -d "$HOST_PORT_LOCKS" ] || [ ! -O "$HOST_PORT_LOCKS" ] \
    || [ -n "$(find "$HOST_PORT_LOCKS" -maxdepth 0 -perm /077 2>/dev/null)" ]; then
    die port-locks-not-private "$HOST_PORT_LOCKS must be a real folder of this user with mode 0700"
  fi
  if [ -L "$h" ] || { [ -e "$h" ] && [ ! -f "$h" ]; }; then return 1; fi
  if [ -L "$f" ] || { [ -e "$f" ] && [ ! -f "$f" ]; }; then return 1; fi
  exec {HOST_LOCK_FD}>>"$h"
  if ! flock -n "$HOST_LOCK_FD"; then
    exec {HOST_LOCK_FD}>&-
    HOST_LOCK_FD=""
    return 1
  fi
  exec {LOCK_FD}>>"$f"
  if flock -n "$LOCK_FD"; then return 0; fi
  exec {LOCK_FD}>&- {HOST_LOCK_FD}>&-
  LOCK_FD=""
  HOST_LOCK_FD=""
  return 1
}
drop_lock() {
  if [ -n "$LOCK_FD" ]; then exec {LOCK_FD}>&-; fi
  if [ -n "$HOST_LOCK_FD" ]; then exec {HOST_LOCK_FD}>&-; fi
  LOCK_FD=""
  HOST_LOCK_FD=""
  local fd
  for fd in "${SIDE_FDS[@]}"; do exec {fd}>&-; done
  SIDE_FDS=()
}

# The ports of the servers --with-viewer-guide adds (story sandbox-viewer-guide): each one of 3310 to 3399, not
# the instance's, under the same two kernel locks as an instance port (host-wide and per root), with no listener
# and no instance folder <root>/i-<port>. The locks are held, as the instance port's is, until state.json is
# written. SIDE_PORTS lists the ports taken; SIDE_FDS the lock descriptors.
SIDE_FDS=()
SIDE_PORTS=()
take_side_port() {
  local p h f hfd rfd
  for p in $(seq "$PORT_MIN" "$PORT_MAX"); do
    [ "$p" != "$1" ] || continue
    case " ${SIDE_PORTS[*]} " in *" $p "*) continue ;; esac
    h="$HOST_PORT_LOCKS/$p.lock"
    f="$ROOT/i-$p.lock"
    if [ -L "$h" ] || { [ -e "$h" ] && [ ! -f "$h" ]; }; then continue; fi
    if [ -L "$f" ] || { [ -e "$f" ] && [ ! -f "$f" ]; }; then continue; fi
    exec {hfd}>>"$h"
    if ! flock -n "$hfd"; then exec {hfd}>&-; continue; fi
    exec {rfd}>>"$f"
    if ! flock -n "$rfd"; then exec {rfd}>&- {hfd}>&-; continue; fi
    if helper port-busy "$p" || [ -e "$ROOT/i-$p" ] || [ -L "$ROOT/i-$p" ]; then exec {rfd}>&- {hfd}>&-; continue; fi
    SIDE_FDS+=("$hfd" "$rfd")
    SIDE_PORTS+=("$p")
    return 0
  done
  die no-free-port "no port from $PORT_MIN to $PORT_MAX is free for the servers --with-viewer-guide adds"
}

# The rule an existing folder breaks, or nothing: <root>/i-<port> must be a real folder and its home/
# and runs/ (when present) must resolve to themselves.
folder_rule() {
  local inst="$1" sub
  if [ -L "$inst" ] || [ ! -d "$inst" ] || [ "$(realpath -- "$inst")" != "$inst" ]; then echo instance-not-folder; return; fi
  for sub in home runs; do
    if [ -e "$inst/$sub" ] || [ -L "$inst/$sub" ]; then
      if [ "$(realpath -m -- "$inst/$sub")" != "$inst/$sub" ] || [ ! -d "$inst/$sub" ]; then echo "$sub-outside-instance"; return; fi
    fi
  done
}

# With the port's lock held: "free", "stale" (a folder with no live instance), "busy" or a refusal rule.
port_status() {
  local port="$1" inst="$ROOT/i-$1"
  if helper port-busy "$port"; then echo busy; return; fi
  if [ ! -e "$inst" ] && [ ! -L "$inst" ]; then echo free; return; fi
  local rule
  rule="$(folder_rule "$inst")"
  if [ -n "$rule" ]; then echo "$rule"; return; fi
  # Any process whose environ names this home counts as a live instance (read only; nothing is signalled).
  if [ -n "$(helper home-users "$inst/home")" ]; then echo busy; return; fi
  echo stale
}

cmd_start() {
  local build_opt="" mode="" data="" source="" port="" seen=" " with_vg=0
  while [ "$#" -gt 0 ]; do
    local opt="$1" val=""
    case "$opt" in
      --with-viewer-guide)
        case "$seen" in *" $opt "*) usage_die "$opt given twice" ;; esac
        seen="$seen$opt "
        with_vg=1
        shift
        continue ;;
      --with-viewer-guide=*) usage_die "--with-viewer-guide takes no value" ;;
      --build=* | --mode=* | --data=* | --source=* | --port=*) val="${opt#*=}"; opt="${opt%%=*}"; shift ;;
      --build | --mode | --data | --source | --port)
        [ "$#" -ge 2 ] || usage_die "$opt needs a value"
        val="$2"; shift 2 ;;
      *) usage_die "unknown option or argument: $opt" ;;
    esac
    case "$seen" in *" $opt "*) usage_die "$opt given twice" ;; esac
    seen="$seen$opt "
    case "$opt" in
      --build) build_opt="$val" ;;
      --mode) mode="$val" ;;
      --data) data="$val" ;;
      --source) source="$val" ;;
      --port) port="$val" ;;
    esac
  done
  case "$seen" in *" --mode "*) ;; *) mode=look ;; esac
  case "$seen" in *" --data "*) ;; *) data=fixture ;; esac
  case "$mode" in look | act | perf) ;; *) usage_die "--mode must be look, act or perf" ;; esac
  case "$data" in fixture | local-real) ;; *) usage_die "--data must be fixture or local-real" ;; esac
  case "$seen" in
    *" --build "*)
      [[ "$build_opt" =~ ^[0-9a-f]{40}$ ]] || case "$build_opt" in */*) ;; *) usage_die "--build takes a 40-character commit SHA or a build folder" ;; esac
      ;;
  esac

  # 1. The options. Caller-supplied data enters only through --data local-real --mode perf --source.
  case "$seen" in
    *" --source "*) [ "$data" = local-real ] || die source-needs-local-real "--source names data for --data local-real only; a fixture instance is populated by start itself" ;;
  esac
  if [ "$data" = local-real ]; then
    [ "$mode" = perf ] || die local-real-needs-perf "--data local-real is accepted only with --mode perf"
    case "$seen" in *" --source "*) ;; *) die local-real-needs-source "--data local-real needs --source <folder>" ;; esac
  fi
  case "$seen" in
    *" --port "*)
      [[ "$port" =~ ^[0-9]{1,5}$ ]] || usage_die "--port must be a number"
      port=$((10#$port))
      if [ "$port" -lt "$PORT_MIN" ] || [ "$port" -gt "$PORT_MAX" ]; then
        die port-out-of-range "--port $port is outside $PORT_MIN to $PORT_MAX (3200 is ariadne ui, 3301 to 3309 the browser suite)"
      fi
      ;;
  esac

  # 2. Where things go, all under the host root ($HOST_ROOT; /pantheon on dragon).
  check_home_tmp
  local browsers=""
  if [ -n "${PLAYWRIGHT_BROWSERS_PATH:-}" ]; then browsers="$(under_pantheon browsers-outside-pantheon "$PLAYWRIGHT_BROWSERS_PATH")"; fi
  resolve_root
  check_root_overlap
  if [ -n "${UIQ_SANDBOX_TEST_HOOKS:-}" ]; then
    [ "$ROOT_OVERRIDDEN" = 1 ] || die test-hooks-need-root "UIQ_SANDBOX_TEST_HOOKS is honoured only with a UIQ_SANDBOX_ROOT other than $DEFAULT_ROOT"
    HOOKS="$(under_pantheon test-hooks-need-root "$UIQ_SANDBOX_TEST_HOOKS")"
    [ -d "$HOOKS" ] || die test-hooks-need-root "$HOOKS is not a folder"
  fi

  # 3. The build to serve and the folder its stubs come from. A build folder <root>/builds/<sha> brings
  #    its own copies of both stubs; the test-only override (another server.js, only with a root of its
  #    own: consumers accept instances of the default root only) runs the working tree's stubs.
  local build bin_dir build_dir=null build_sha=null kind
  if [ -n "${UIQ_SANDBOX_BUILD:-}" ]; then
    [ "$ROOT_OVERRIDDEN" = 1 ] ||
      die build-override-needs-root "UIQ_SANDBOX_BUILD is honoured only with a UIQ_SANDBOX_ROOT other than $DEFAULT_ROOT"
    case "$seen" in *" --build "*) die build-override-with-build "UIQ_SANDBOX_BUILD and --build name two builds; give one" ;; esac
    kind=override
    build="$(under_pantheon no-build "$UIQ_SANDBOX_BUILD" "UIQ_SANDBOX_BUILD=$UIQ_SANDBOX_BUILD")"
    build_dir="$build"
    bin_dir="$REPO/ui/e2e/fixtures/bin"
    [ -f "$build/server.js" ] || die no-build "$build/server.js is missing"
  else
    kind=sha
    local bsha="" p
    if [ -z "$build_opt" ]; then
      bsha="$(head_sha)"
      [ -n "$bsha" ] || die no-build "HEAD in $REPO names no commit; give --build <sha | folder>"
    elif [[ "$build_opt" =~ ^[0-9a-f]{40}$ ]]; then
      bsha="$build_opt"
    else
      case "$build_opt" in /*) p="$build_opt" ;; *) p="$PWD/$build_opt" ;; esac
      p="$(realpath -m -- "$p")"
      [ "${p%/*}" = "$ROOT/builds" ] && [[ "${p##*/}" =~ ^[0-9a-f]{40}$ ]] ||
        die build-not-in-root "--build $build_opt resolves to $p, not to a folder $ROOT/builds/<40-character SHA>"
      bsha="${p##*/}"
    fi
    build_dir="$ROOT/builds/$bsha"
    build_sha="$bsha"
    check_root_private
    if [ ! -e "$build_dir" ] && [ ! -L "$build_dir" ]; then
      die no-build "$build_dir is missing; run '$PROG build' at commit $bsha first"
    fi
    check_private_dir build-not-private "$ROOT/builds"
    check_private_dir build-not-private "$build_dir"
    build="$build_dir/standalone/ui"
    bin_dir="$build_dir/bin"
    [ -f "$build/server.js" ] && [ ! -L "$build/server.js" ] && [ "$(realpath -- "$build")" = "$build" ] ||
      die no-build "$build/server.js is missing, or a link on the way leaves $build_dir"
    local name
    for name in ariadne ariadne-deny-all; do
      [ -e "$bin_dir/$name" ] || [ -L "$bin_dir/$name" ] || die no-build "$build_dir holds no stub bin/$name"
    done
    # Both copies are the commit's stubs, and build.json names the commit the folder is named by.
    verify_stubs stub-not-commit "$bin_dir" "$bsha"
    [ -f "$build_dir/build.json" ] && [ ! -L "$build_dir/build.json" ] ||
      die build-json-mismatch "$build_dir/build.json is not a regular file"
    env -i PATH="$PATH" "$NODE" -e '
      const [file, sha] = process.argv.slice(1);
      let info;
      try { info = JSON.parse(require("node:fs").readFileSync(file, "utf8")); } catch { process.exit(1); }
      process.exit(info && info.build_sha === sha ? 0 : 1);
    ' -- "$build_dir/build.json" "$bsha" || die build-json-mismatch "$build_dir/build.json does not name build_sha $bsha"
  fi

  # 4. The binary: the build's copy of the mode's stub, never the caller's choice.
  local bin stub
  if [ "$mode" = act ]; then bin="$bin_dir/ariadne"; stub=e2e; else bin="$bin_dir/ariadne-deny-all"; stub=deny-all; fi
  if [ -n "${ARIADNE_BIN:-}" ]; then
    if [ -L "$ARIADNE_BIN" ] || [ "$(realpath -m -- "$ARIADNE_BIN" 2>/dev/null || true)" != "$(realpath -m -- "$bin")" ]; then
      die bin-not-mode-stub "ARIADNE_BIN=$ARIADNE_BIN is not the $stub stub that --mode $mode runs ($bin)"
    fi
  fi
  check_root_private
  # The server's PATH: the folder of the node that runs it, unless that lies under a home or temp folder,
  # then /usr/bin and /bin. The stubs' "#!/usr/bin/env node" must find a node (22.5 or later, as package.json requires) on it.
  local server_path stub_node
  server_path="$(node_path)"
  stub_node="$(env -i PATH="$server_path" sh -c 'command -v node' || true)"
  [ -n "$stub_node" ] && env -i PATH="$server_path" "$stub_node" -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 5) ? 0 : 1)' ||
    die no-node-on-path "no node 22.5 or later on the server's PATH $server_path, so the stubs could not run"
  if [ "$data" = local-real ]; then
    [ -d "$source" ] || die source-not-folder "--source $source is not a folder"
    source="$(under_pantheon source-not-folder "$source")"
    [ -d "$source" ] || die source-not-folder "--source $source is not a folder"
  fi
  # The seed (story sandbox-seed-freeze): fixture data of the default root always comes from <root>/seed, and
  # so does that of another root that holds a seed folder. Its id is checked on the instance's copy below.
  local seed_mode=0 seed_committed="" seed_id=null
  if [ "$data" = fixture ]; then
    resolve_seed_paths
    # A test root is in seed mode when it holds seed/ or seed.id: with seed.id and no seed/, no-seed, never
    # the make-runs fallback.
    if [ "$ROOT_OVERRIDDEN" = 0 ] || [ -e "$SEED_DIR" ] || [ -L "$SEED_DIR" ] || [ -e "$ROOT/seed.id" ] || [ -L "$ROOT/seed.id" ]; then
      seed_mode=1
      [ -e "$SEED_DIR" ] || [ -L "$SEED_DIR" ] || die no-seed "$SEED_DIR is missing; run '$PROG seed' first"
      [ -d "$SEED_DIR" ] && [ ! -L "$SEED_DIR" ] && [ "$(realpath -- "$SEED_DIR")" = "$SEED_DIR" ] ||
        die seed-not-folder "$SEED_DIR is not a folder of its own (a link, or not a folder)"
      refuse_real_data "$SEED_DIR"
      seed_committed="$(committed_seed_id)"
      [ -n "$seed_committed" ] || die seed-id-not-committed "no seed id is committed ($SEED_ID_FILE at HEAD, or <root>/seed.id for a test root); start serves only the committed seed"
    fi
  fi
  # The viewer and the guide (story sandbox-viewer-guide): only for a seeded fixture instance of a build folder,
  # from the derived folder of that seed and build, which must verify against its derived.json.
  local vg_dir="" vg_snap="" vg_template="$REPO/test/fixtures/configs/sandbox-guide.json"
  if [ "$with_vg" = 1 ]; then
    [ "$kind" = sha ] || die viewer-guide-needs-build "--with-viewer-guide serves the chart site kept for a build folder; the test-only override build has none"
    [ "$seed_mode" = 1 ] || die viewer-guide-needs-seed "--with-viewer-guide serves the snapshot of the seed; this instance is not populated from a seed"
    vg_dir="$ROOT/derived/$seed_committed/$build_sha"
    if [ ! -e "$vg_dir" ] && [ ! -L "$vg_dir" ]; then
      die no-derived "$vg_dir is missing; run '$PROG seed' at commit $build_sha with a clean tree first"
    fi
    check_private_dir derived-not-private "$ROOT/derived"
    check_private_dir derived-not-private "$ROOT/derived/$seed_committed"
    [ -d "$vg_dir" ] && [ ! -L "$vg_dir" ] && [ "$(realpath -- "$vg_dir")" = "$vg_dir" ] || die derived-mismatch "$vg_dir is not a folder of its own"
    vg_snap="$(helper check-derived "$vg_dir" "$seed_committed" "$build_sha" 2>&1)" || die derived-mismatch "$vg_dir no longer matches its derived.json: $vg_snap"
    [ -f "$vg_template" ] && [ ! -L "$vg_template" ] || die no-derived "$vg_template is not a regular file"
  fi

  # 5. The port, under its lock, and a fresh instance folder.
  # A root start creates is 0700 (umask 077); an existing one was checked above and is left as it is.
  if [ ! -e "$ROOT" ]; then mkdir -p -- "$ROOT"; fi
  trap start_cleanup EXIT
  trap 'exit 130' INT TERM
  local st=""
  if [ -n "$port" ]; then
    take_lock "$port" || die port-in-use "another start holds port $port"
    st="$(port_status "$port")"
    case "$st" in
      free | stale) ;;
      busy) die port-in-use "port $port has a listener or a live instance" ;;
      instance-not-folder) die "$st" "$ROOT/i-$port is not a plain folder" ;;
      *) die "$st" "$ROOT/i-$port/${st%%-*} resolves outside the instance folder" ;;
    esac
  else
    local p
    for p in $(seq "$PORT_MIN" "$PORT_MAX"); do
      take_lock "$p" || continue
      st="$(port_status "$p")"
      case "$st" in
        free | stale) port="$p"; break ;;
        busy) ;;
        *) note "skipping port $p: $ROOT/i-$p breaks the rule $st" ;;
      esac
      drop_lock
    done
    [ -n "$port" ] || die no-free-port "no port from $PORT_MIN to $PORT_MAX is free"
  fi
  # The three added servers' ports: the chart site, the guide server, the host page (in that order).
  if [ "$with_vg" = 1 ]; then
    take_side_port "$port"
    take_side_port "$port"
    take_side_port "$port"
  fi
  INST="$ROOT/i-$port"
  if [ "$st" = stale ]; then
    note "removing the folder of a dead instance: $INST"
    rm -rf -- "$INST"
  fi
  CREATED=1
  mkdir -m 700 -- "$INST" "$INST/home" "$INST/runs"
  : >"$INST/stub.log"
  : >"$INST/server.log"
  # The override is recorded explicitly: build_sha stays null and this marker exists (see the header).
  if [ "$kind" = override ]; then : >"$INST/BUILD-OVERRIDE"; fi
  # A test root's seed is the caller's choice, not the committed seed of the default root: marked so, as the
  # override is (the empty marker TEST-SEED and state.json's test_seed: true).
  local test_seed=0
  if [ "$seed_mode" = 1 ] && [ "$ROOT_OVERRIDDEN" = 1 ]; then test_seed=1; : >"$INST/TEST-SEED"; fi

  # 6. The server's environment: an allowlist, the instance's own home and runs, the build's copy of the mode's stub.
  local server_env=(
    PATH="$server_path"
    HOME="$CALLER_HOME"
    TMPDIR="$CALLER_TMP"
    HOSTNAME=127.0.0.1
    PORT="$port"
    ARIADNE_HOME="$INST/home"
    ARIADNE_RUNS="$INST/runs"
    ARIADNE_BIN="$bin"
    ARIADNE_STUB_LOG="$INST/stub.log"
    ARIADNE_CURVES_REPO="$REPO/test/fixtures/curves"
    NEXT_TELEMETRY_DISABLED=1
    NODE_ENV=production
    UIQ_SANDBOX_INSTANCE="$INST"
  )

  # 7. Populate. Fixture: a verified copy of the seed (or, for a test root without one, the generator run by
  #    start itself); local-real: a copy of --source, marked.
  local sha=null
  if [ "$seed_mode" = 1 ]; then
    local t0=$SECONDS ids computed stored restamped
    note "populating $INST from the seed $SEED_DIR"
    cp -R -P --no-preserve=all -- "$SEED_DIR/home/." "$INST/home/" &&
      cp -R -P --no-preserve=all -- "$SEED_DIR/runs/." "$INST/runs/" &&
      cp -P --no-preserve=all -- "$SEED_DIR/seed-index.json" "$INST/seed-index.json" ||
      die seed-copy-failed "copying the seed $SEED_DIR into $INST failed"
    # The copy is what is served, so the copy is what is verified: its files must hash to the id its index
    # names, and that id must be the committed one.
    ids="$(seed_ids seed-mismatch "$INST" 0)"
    computed="${ids%% *}"
    stored="${ids##* }"
    [ "$computed" = "$stored" ] || die seed-mismatch "the seed's files hash to seed_id $computed, its index names $stored ($SEED_DIR was changed after freezing)"
    [ "$computed" = "$seed_committed" ] || die seed-mismatch "the seed's id $computed is not the committed id $seed_committed"
    local paths_out
    paths_out="$(helper set-paths "$INST" 2>&1)" || die set-path-outside-instance "a set.json of the seed names a path outside $INST: $paths_out"
    # Clock rule (C16): only the jobs of entries marked restamped get a fresh heartbeat, in the copy.
    restamped="$(helper restamp "$INST" "$(date -u +%Y-%m-%dT%H:%M:%S.%3NZ)" 2>&1)" || die restamp-failed "$restamped"
    seed_id="$computed"
    note "populated from the seed $seed_id in $((SECONDS - t0)) s ($restamped restamped job(s))"
  elif [ "$data" = fixture ]; then
    local t0=$SECONDS gen_env=("${server_env[@]}")
    if [ -n "$browsers" ]; then gen_env+=(PLAYWRIGHT_BROWSERS_PATH="$browsers"); fi
    note "populating $INST/runs with ui/e2e/fixtures/make-runs.ts"
    if ! (
      exec {LOCK_FD}>&- {HOST_LOCK_FD}>&-
      cd -- "$REPO"
      exec env -i "${gen_env[@]}" timeout 1200 "$NODE" --import tsx ui/e2e/fixtures/make-runs.ts "$INST/runs"
    ) >"$INST/populate.log" 2>&1 </dev/null; then
      tail -n 20 -- "$INST/populate.log" >&2 || true
      die populate-failed "ui/e2e/fixtures/make-runs.ts failed (log above)"
    fi
    note "populated in $((SECONDS - t0)) s"
  else
    cp -R -P -- "$source/." "$INST/runs/" || die source-copy-failed "copying --source $source into $INST/runs failed"
    : >"$INST/REAL-DATA"
  fi
  # On act instances the e2e stub's measure jobs end done without running anything (never bin/ariadne.js).
  if [ "$mode" = act ]; then
    printf '%s\n' '{"stepMs":1200,"outcome":"done-simulated"}' >"$INST/home/stub-measure.json"
  fi
  local hash_out
  hash_out="$(helper hash "$INST" "${HASH_EXCLUDE[@]}" 2>&1)" || die non-regular-entry "$hash_out"
  if [ "$data" = fixture ]; then sha="$hash_out"; fi

  # 7b. The viewer and the guide (--with-viewer-guide): <instance>/vg/ holds their home, temp folder, logs, the
  #     guide's config and its drift log, all outside home/ and runs/ (so outside content_sha256).
  local vg_port="" guide_port="" host_port="" vg_goal="" side_env=() launch=""
  if [ "$with_vg" = 1 ]; then
    vg_port="${SIDE_PORTS[0]}"
    guide_port="${SIDE_PORTS[1]}"
    host_port="${SIDE_PORTS[2]}"
    mkdir -m 700 -- "$INST/vg" "$INST/vg/home" "$INST/vg/tmp"
    : >"$INST/vg/viewer.log"
    : >"$INST/vg/guide.log"
    : >"$INST/vg/host.log"
    [ -f "$INST/runs/$vg_snap/graph.json" ] && [ ! -L "$INST/runs/$vg_snap/graph.json" ] ||
      die no-derived "the guide's snapshot $vg_snap has no runs/$vg_snap/graph.json in the instance"
    vg_goal="$(helper guide-config "$vg_template" "$INST/vg/guide-config.json" "http://127.0.0.1:$host_port" "$INST/vg/guide-drift.jsonl" "$guide_port" 2>&1)" ||
      die no-derived "the guide config $vg_template cannot be used: $vg_goal"
    side_env=(
      PATH="$server_path"
      HOME="$INST/vg/home"
      TMPDIR="$INST/vg/tmp"
      HOSTNAME=127.0.0.1
      ARIADNE_HOME="$INST/home"
      UIQ_SANDBOX_INSTANCE="$INST"
    )
  fi

  hook before-guard
  # 8. One guard over the final environment, just before the server starts.
  local kv k val allowed=" PATH HOME TMPDIR HOSTNAME PORT ARIADNE_HOME ARIADNE_RUNS ARIADNE_BIN ARIADNE_STUB_LOG ARIADNE_CURVES_REPO NEXT_TELEMETRY_DISABLED NODE_ENV UIQ_SANDBOX_INSTANCE "
  local inst_real
  inst_real="$(realpath -- "$INST")"
  [ "$inst_real" = "$ROOT/i-$port" ] && [ ! -L "$INST" ] || die instance-not-folder "$INST resolves to $inst_real"
  for kv in "${server_env[@]}"; do
    k="${kv%%=*}"
    val="${kv#*=}"
    case "$allowed" in *" $k "*) ;; *) die env-not-allowlist "$k is not in the server allowlist" ;; esac
    case "$k" in
      ARIADNE_BIN)
        # A regular executable file, not a link, directly in the stub folder of the build being served
        # (<build>/bin, or the repository's ui/e2e/fixtures/bin for the override; itself no link), named as
        # the mode's stub. For a build folder, that stub folder is the build folder's own bin/.
        { [ "$kind" = override ] || [ "$bin_dir" = "$build_dir/bin" ]; } &&
          [ "$val" = "$bin" ] && [ ! -L "$val" ] && [ -f "$val" ] && [ -x "$val" ] &&
          [ "$(dirname -- "$val")" = "$bin_dir" ] &&
          [ "$(realpath -- "$bin_dir")" = "$bin_dir" ] &&
          [ "$(realpath -- "$val")" = "$val" ] ||
          die bin-not-mode-stub "the server's ARIADNE_BIN $val is not a regular file in $bin_dir (a link, or another file)" ;;
      PATH)
        case ":$val:" in *:/home/* | *:/root/* | *:/tmp/* | *:/var/tmp/* | *::*) die env-not-allowlist "the server's PATH $val holds a home, temp or empty entry" ;; esac ;;
      UIQ_SANDBOX_INSTANCE) [ "$val" = "$inst_real" ] || die instance-not-folder "UIQ_SANDBOX_INSTANCE=$val" ;;
      ARIADNE_HOME)
        [ -d "$val" ] && [ "$(realpath -- "$val")" = "$inst_real/home" ] ||
          die home-outside-instance "the server's ARIADNE_HOME $val resolves outside $inst_real" ;;
      ARIADNE_RUNS)
        [ -d "$val" ] && [ "$(realpath -- "$val")" = "$inst_real/runs" ] ||
          die runs-outside-instance "the server's ARIADNE_RUNS $val resolves outside $inst_real" ;;
      HOME) under_pantheon home-outside-pantheon "$val" >/dev/null ;;
      TMPDIR) under_pantheon tmpdir-outside-pantheon "$val" >/dev/null ;;
      HOSTNAME) [ "$val" = 127.0.0.1 ] || die hostname-not-loopback "HOSTNAME=$val" ;;
      PORT) [ "$val" = "$port" ] || die port-out-of-range "PORT=$val" ;;
    esac
  done
  # The added servers' environment: its own allowlist, no key, no ARIADNE_BIN or ARIADNE_RUNS; ARIADNE_HOME and
  # UIQ_SANDBOX_INSTANCE are the identity stop checks, and HOME and TMPDIR lie inside the instance.
  local side_allowed=" PATH HOME TMPDIR HOSTNAME ARIADNE_HOME UIQ_SANDBOX_INSTANCE "
  for kv in "${side_env[@]}"; do
    k="${kv%%=*}"
    val="${kv#*=}"
    case "$side_allowed" in *" $k "*) ;; *) die env-not-allowlist "$k is not in the allowlist of the added servers" ;; esac
    case "$k" in
      PATH)
        case ":$val:" in *:/home/* | *:/root/* | *:/tmp/* | *:/var/tmp/* | *::*) die env-not-allowlist "the added servers' PATH $val holds a home, temp or empty entry" ;; esac ;;
      HOME | TMPDIR) [ -d "$val" ] && [ "$(realpath -- "$val")" = "$inst_real/vg/${val##*/}" ] || die home-outside-instance "the added servers' $k $val resolves outside $inst_real/vg" ;;
      ARIADNE_HOME) [ "$(realpath -- "$val")" = "$inst_real/home" ] || die home-outside-instance "the added servers' ARIADNE_HOME $val resolves outside $inst_real" ;;
      UIQ_SANDBOX_INSTANCE) [ "$val" = "$inst_real" ] || die instance-not-folder "UIQ_SANDBOX_INSTANCE=$val" ;;
      HOSTNAME) [ "$val" = 127.0.0.1 ] || die hostname-not-loopback "HOSTNAME=$val" ;;
    esac
  done
  if [ "$with_vg" = 1 ]; then
    # The launcher: run by bash as the group leader (setsid), it starts the three servers in the background, in
    # the same process group and session, each with `env -i` and the allowlist above, then execs the UI server
    # with its own allowlist, so the leader's pid stays the UI server's. Every word is quoted with printf %q.
    local q_side="" w
    for w in "${side_env[@]}"; do q_side+=" $(printf '%q' "$w")"; done
    local q_srv=""
    for w in "${server_env[@]}"; do q_srv+=" $(printf '%q' "$w")"; done
    local qn qr qi
    qn="$(printf '%q' "$NODE")"
    qr="$(printf '%q' "$REPO")"
    qi="$(printf '%q' "$INST/vg")"
    launch="set -u"
    launch+=$'\n'"( cd -- $qr && exec env -i$q_side $qn bin/ariadne.js guide serve --config $(printf '%q' "$INST/vg/guide-config.json") $(printf '%q' "$INST/runs/$vg_snap") --host 127.0.0.1 --port $guide_port ) >$qi/guide.log 2>&1 </dev/null &"
    launch+=$'\n'"( cd -- $qr && exec env -i$q_side $qn --import tsx --input-type=module -e $(printf '%q' "$SIDECAR_JS") -- host $host_port $(printf '%q' "$REPO/test/fixtures/server.ts") $(printf '%q' "$vg_dir/guide/client.js") http://127.0.0.1:$guide_port $(printf '%q' "$vg_goal") ) >$qi/host.log 2>&1 </dev/null &"
    launch+=$'\n'"( cd -- $qi && exec env -i$q_side $qn --input-type=module -e $(printf '%q' "$SIDECAR_JS") -- viewer $vg_port $(printf '%q' "$vg_dir/chart") ) >$qi/viewer.log 2>&1 </dev/null &"
    launch+=$'\n'"exec env -i$q_srv $qn server.js"
  fi

  # The server folder, re-checked as bin/ is: still the folder step 3 checked, inside the build, no link.
  if [ "$kind" = sha ]; then
    [ "$build" = "$build_dir/standalone/ui" ] && [ ! -L "$build_dir/standalone" ] && [ ! -L "$build" ] &&
      [ "$(realpath -- "$build")" = "$build" ] && [ -f "$build/server.js" ] && [ ! -L "$build/server.js" ] ||
      die server-not-in-build "$build no longer resolves to itself inside $build_dir (a link, or another folder)"
  else
    [ "$(realpath -- "$build")" = "$build" ] && [ -f "$build/server.js" ] ||
      die server-not-in-build "$build no longer resolves to itself"
  fi
  hook before-server

  # 9. The server, as the leader of its own process group, bound to 127.0.0.1. Its folder is entered with
  #    cd -P and compared once more, so a link swapped in after the guard is not followed.
  (
    exec {LOCK_FD}>&- {HOST_LOCK_FD}>&-
    for fd in "${SIDE_FDS[@]}"; do exec {fd}>&-; done
    cd -P -- "$build" && [ "$(pwd -P)" = "$build" ] || {
      echo "$PROG: refused [server-not-in-build]: $build resolves to $(pwd -P) at the server's start" >&2
      exit 1
    }
    if [ -n "$launch" ]; then exec setsid env -i "${server_env[@]}" "$BASH" -c "$launch"; fi
    exec setsid env -i "${server_env[@]}" "$NODE" server.js
  ) >"$INST/server.log" 2>&1 </dev/null &
  SERVER_PID=$!
  # Readiness: one request in flight at a time, with a long wait. `/` lists every run synchronously and
  # closing a timed-out request does not stop that render, so short probes repeated against a large
  # local-real source queued listing after listing and the server never answered in time (review of
  # perf-scripts-restore, 1 GB at load ~60). A refused connection (not listening yet) returns at once,
  # so the long wait only applies once the server accepts. Bounded by wall time, not by a try count.
  local up=0 pgid="" ready_deadline=$((SECONDS + 600))
  while [ "$SECONDS" -lt "$ready_deadline" ]; do
    if ! kill -0 "$SERVER_PID" 2>/dev/null; then break; fi
    if helper probe "$port" 120000; then up=1; break; fi
    sleep 0.25
  done
  if [ "$up" != 1 ]; then
    tail -n 20 -- "$INST/server.log" >&2 || true
    die server-failed "the server did not answer 200 on / at http://127.0.0.1:$port (log above)"
  fi
  pgid="$(helper pgid "$SERVER_PID")"
  [ "$pgid" = "$SERVER_PID" ] || die not-group-leader "the server's pgid $pgid is not its pid $SERVER_PID"
  helper identity "$SERVER_PID" "$INST" || die server-failed "the process on the recorded pid is not this instance's server"
  helper listen-check "$SERVER_PID" "$INST" "$port" || die listener-not-loopback "the instance must listen on 127.0.0.1:$port only"

  # 9b. The added servers: each answers (the chart site on /, the guide on /health, the host page on /), each
  #     port is a listener of the instance's own, every listener of the instance is on 127.0.0.1, and they
  #     wrote nothing under home/ or runs/ (content_sha256 is unchanged).
  local urls=(null null null)
  if [ "$with_vg" = 1 ]; then
    local sp spath sname ok deadline=$((SECONDS + 180))
    for sp in "$vg_port:/:viewer" "$guide_port:/health:guide" "$host_port:/:host"; do
      sname="${sp##*:}"
      spath="${sp#*:}"
      spath="${spath%:*}"
      ok=0
      while [ "$SECONDS" -lt "$deadline" ]; do
        if helper probe "${sp%%:*}" 30000 "$spath"; then ok=1; break; fi
        [ -n "$(helper members "$SERVER_PID" "$INST")" ] || break
        sleep 0.25
      done
      if [ "$ok" != 1 ]; then
        tail -n 20 -- "$INST/vg/$sname.log" >&2 || true
        die viewer-guide-failed "the $sname server did not answer 200 on http://127.0.0.1:${sp%%:*}$spath (log above)"
      fi
      helper listen-check "$SERVER_PID" "$INST" "${sp%%:*}" || die listener-not-loopback "the $sname server must listen on 127.0.0.1:${sp%%:*} only"
    done
    local again
    again="$(helper hash "$INST" "${HASH_EXCLUDE[@]}" 2>&1)" || die non-regular-entry "$again"
    [ "$again" = "$hash_out" ] || die content-hash-changed "home/ or runs/ changed while the added servers started"
    urls=("http://127.0.0.1:$vg_port" "http://127.0.0.1:$guide_port" "http://127.0.0.1:$host_port")
  fi

  # 10. state.json (C6), then its path as the last line of stdout.
  helper write-state "$INST/state.json" "$INST" "$port" "$SERVER_PID" "$pgid" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$mode" "$stub" "$data" "$sha" "$build_sha" "$build_dir" "$seed_id" "$test_seed" "${urls[@]}"
  STARTED=1
  drop_lock
  note "$mode instance ($stub stub, $data data) at http://127.0.0.1:$port"
  printf '%s\n' "$INST/state.json"
}

# ----------------------------------------------------------------------------------------------- stop
cmd_stop() {
  [ "$#" -eq 1 ] || usage_die "stop takes one argument: a state file or an instance folder"
  resolve_root
  # Only <root>/i-<port>: the root resolved as start resolves it, a port of the instance range, a real
  # folder (no link on the way), and, for anything to be signalled, a regular state.json in it.
  local arg="$1" inst name port
  case "$arg" in /*) ;; *) arg="$PWD/$arg" ;; esac
  arg="$(realpath -m -s -- "$arg")"
  case "$arg" in */state.json) inst="${arg%/state.json}" ;; *) inst="$arg" ;; esac
  name="${inst##*/}"
  [ "${inst%/*}" = "$ROOT" ] || die not-an-instance "$1 is not an instance folder of the sandbox root $ROOT"
  [[ "$name" =~ ^i-([0-9]{4})$ ]] || die not-an-instance "$1 is not named i-<port>"
  port="${BASH_REMATCH[1]}"
  if [ "$port" -lt "$PORT_MIN" ] || [ "$port" -gt "$PORT_MAX" ]; then die not-an-instance "$1: port $port is outside $PORT_MIN to $PORT_MAX"; fi
  [ -d "$inst" ] && [ ! -L "$inst" ] && [ "$(realpath -- "$inst")" = "$inst" ] || die not-an-instance "$inst is not a real folder"
  local home="$inst/home" v
  case "$home/" in "$HOST_ROOT"/shared/*) die not-an-instance "$home lies under $HOST_ROOT/shared/" ;; esac
  for v in ARIADNE_HOME ARIADNE_RUNS; do
    if [ -n "${!v:-}" ] && [ "$(realpath -m -- "${!v}")" = "$(realpath -m -- "$home")" ]; then
      die not-an-instance "$home is the caller's $v"
    fi
  done
  local state="$inst/state.json"
  if [ ! -e "$state" ] && [ ! -L "$state" ]; then
    note "no state file at $state; nothing signalled"
    return 0
  fi
  [ -f "$state" ] && [ ! -L "$state" ] || die not-an-instance "$state is not a regular file"
  local ids pid=0 pgid=0
  if ids="$(helper read-state "$state" 2>/dev/null)"; then
    pid="${ids%% *}"
    pgid="${ids##* }"
  fi
  if [ "$pgid" -le 1 ] || [ "$pgid" != "$pid" ]; then
    note "$state names no usable process group; nothing signalled"
    pgid=0
  elif ! helper identity "$pid" "$inst"; then
    note "pid $pid is not this instance's server (its environment does not name ARIADNE_HOME=$home and UIQ_SANDBOX_INSTANCE=$inst); it was not signalled"
  fi
  # Signalled: only processes of the recorded group that pass the identity check, each re-checked.
  if [ "$pgid" -gt 1 ] && [ -n "$(helper members "$pgid" "$inst")" ]; then
    helper signal SIGTERM "$pgid" "$inst"
    for _ in $(seq 1 100); do
      [ -z "$(helper members "$pgid" "$inst")" ] && break
      sleep 0.1
    done
    if [ -n "$(helper members "$pgid" "$inst")" ]; then
      helper signal SIGKILL "$pgid" "$inst"
      for _ in $(seq 1 50); do
        [ -z "$(helper members "$pgid" "$inst")" ] && break
        sleep 0.1
      done
    fi
    local left
    left="$(helper members "$pgid" "$inst")"
    if [ -n "$left" ]; then
      echo "$PROG: processes of $inst are still running: $(echo "$left" | tr '\n' ' ')" >&2
      exit 1
    fi
    note "stopped $inst"
  fi
  # A process of the instance outside its recorded group is never signalled: stop reports it and fails.
  local outside
  outside="$(helper outside "$pgid" "$inst")"
  if [ -n "$outside" ]; then
    echo "$PROG: processes of $inst run outside its process group and were not signalled: $(echo "$outside" | tr '\n' ' '); state.json kept" >&2
    exit 1
  fi
  rm -f -- "$state"
}

[ "$#" -ge 1 ] || usage_die "no verb"
verb="$1"
shift
case "$verb" in
  build) cmd_build "$@" ;;
  seed) cmd_seed "$@" ;;
  start) cmd_start "$@" ;;
  stop) cmd_stop "$@" ;;
  *) usage_die "unknown verb $verb" ;;
esac
