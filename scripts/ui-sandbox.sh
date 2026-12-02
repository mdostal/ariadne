#!/usr/bin/env bash
# scripts/ui-sandbox.sh: a private, fail-closed instance of the Ariadne UI for the ui-quality-passes plan
# (story sandbox-start-fail-closed; contract C6). A model clicks inside it, and the UI's write paths spawn
# the binary in ARIADNE_BIN with the server's whole environment (ui/lib/ariadne.ts). So `start` serves
# nothing unless that binary is the stub its mode calls for, the home and runs folders it serves are the
# instance's own, and the server's environment is an allowlist that holds no key.
#
# Usage (run it through scripts/env.sh):
#   scripts/ui-sandbox.sh build
#   scripts/ui-sandbox.sh start [--build <sha | folder>] [--mode look|act|perf] [--port N]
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
#   --data  fixture (default): `start` populates the instance itself by running
#           `node --import tsx ui/e2e/fixtures/make-runs.ts <instance>/runs` before the server listens, and
#           writes content_sha256. No option names a source folder for a fixture instance.
#           local-real: only with --mode perf and --source <folder>; the folder is copied into
#           <instance>/runs, the empty marker <instance>/REAL-DATA is written and content_sha256 is null.
#           This is the only route by which caller-supplied data enters an instance.
#   --port  N from 3310 to 3399, which must be free. Without it, the first free port of that range.
#           The browser suite keeps 3301 to 3309; 3200 (`ariadne ui`) is never used and nothing falls
#           back to it.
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
#   source-not-folder        the --source of --data local-real is not a folder under /pantheon/
#   source-copy-failed       copying the --source of --data local-real into <instance>/runs failed
#   port-out-of-range        --port outside 3310 to 3399 (3200 and 3301 to 3309 included)
#   port-in-use              --port N has a listener, a live instance or another start holding its lock
#   no-free-port             no port from 3310 to 3399 is free
#   root-outside-pantheon    the sandbox root does not resolve under /pantheon/, has characters other than
#                            [A-Za-z0-9._/-], or lies under /pantheon/shared/
#   root-overlaps-home       the sandbox root is inside the caller's ARIADNE_HOME or ARIADNE_RUNS, or holds it
#   root-not-private         an existing sandbox root is not a folder of this user with mode 0700 (start never
#                            changes the mode of a root it did not create)
#   build-override-needs-root  UIQ_SANDBOX_BUILD without a UIQ_SANDBOX_ROOT other than the default
#   no-node-on-path          no node 22.5 or later on the server's PATH, so the stubs could not run
#   home-outside-pantheon    HOME does not resolve under /pantheon/
#   tmpdir-outside-pantheon  TMPDIR is unset or does not resolve under /pantheon/
#   browsers-outside-pantheon  PLAYWRIGHT_BROWSERS_PATH is set and does not resolve under /pantheon/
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
# Variables: UIQ_SANDBOX_ROOT (default /pantheon/scratch/ariadne/ui-sandbox) is the folder that holds the
# instances, their port locks <root>/i-<port>.lock and the build folders <root>/builds/<sha>.
# UIQ_SANDBOX_BUILD is a test-only override: a folder whose server.js `start` serves with the working
# tree's stubs (<repo>/ui/e2e/fixtures/bin). It is honoured only together with a UIQ_SANDBOX_ROOT other
# than the default, never with --build. UIQ_SANDBOX_TEST_HOOKS (test-only, same condition) names a folder
# for start's pause points before-guard and before-server (see hook()). All must resolve under /pantheon/; the tests point them at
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
DEFAULT_ROOT="/pantheon/scratch/ariadne/ui-sandbox"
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
  echo "usage: $PROG build | start [--build <sha | folder>] [--mode look|act|perf] [--port N] | start [--build <sha | folder>] --mode perf --data local-real --source <folder> [--port N] | stop <state file | instance folder>" >&2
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
  case 'probe': { // <port> [wait ms]: exit 0 on a 200 for GET http://127.0.0.1:<port>/ within the wait (default 5 s)
    const wait = /^[0-9]{1,7}$/.test(a[1] || '') ? Number(a[1]) : 5000;
    const req = http.get({ host: '127.0.0.1', port: Number(a[0]), path: '/', timeout: wait }, (res) => {
      res.resume();
      process.exit(res.statusCode === 200 ? 0 : 1);
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => process.exit(1));
    break;
  }
  case 'read-state': { // <state.json>: prints "<pid> <pgid>"
    const s = JSON.parse(fs.readFileSync(a[0], 'utf8'));
    if (!Number.isInteger(s.pid) || !Number.isInteger(s.pgid)) process.exit(1);
    console.log(`${s.pid} ${s.pgid}`);
    break;
  }
  case 'write-state': { // <file> <instance> <port> <pid> <pgid> <started_at> <mode> <stub> <data> <content_sha256|null> <build_sha|null> <build_dir|null>
    const [file, instance, port, pid, pgid, startedAt, mode, stub, data, sha, buildSha, buildDir] = a;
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
      seed_id: null,
      home: `${instance}/home`,
      runs: `${instance}/runs`,
      viewer_url: null,
      guide_url: null,
      guide_host_url: null,
    };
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

# Prints the canonical form of $2 (symbolic links and ".." resolved, the tail may be missing) when it lies
# under /pantheon/; otherwise refuses with rule $1.
under_pantheon() {
  local abs=""
  case "$2" in /*) abs="$(realpath -m -- "$2" 2>/dev/null || true)" ;; esac
  case "$abs" in
    /pantheon/?*) printf '%s\n' "$abs" ;;
    *) die "$1" "${3:-$2} does not resolve under /pantheon/" ;;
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
  [[ "$ROOT" =~ ^/pantheon/[A-Za-z0-9._/-]+$ ]] || die root-outside-pantheon "the sandbox root $ROOT has characters other than [A-Za-z0-9._/-]"
  case "$ROOT/" in /pantheon/shared/*) die root-outside-pantheon "the sandbox root $ROOT lies under /pantheon/shared/" ;; esac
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

# ---------------------------------------------------------------------------------------------- start
INST=""
CREATED=0
SERVER_PID=""
STARTED=0
LOCK_FD=""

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

# Tries the kernel lock of one port; on success LOCK_FD holds it.
take_lock() {
  local f="$ROOT/i-$1.lock"
  if [ -L "$f" ] || { [ -e "$f" ] && [ ! -f "$f" ]; }; then return 1; fi
  exec {LOCK_FD}>>"$f"
  if flock -n "$LOCK_FD"; then return 0; fi
  exec {LOCK_FD}>&-
  LOCK_FD=""
  return 1
}
drop_lock() {
  if [ -n "$LOCK_FD" ]; then exec {LOCK_FD}>&-; fi
  LOCK_FD=""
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
  local build_opt="" mode="" data="" source="" port="" seen=" "
  while [ "$#" -gt 0 ]; do
    local opt="$1" val=""
    case "$opt" in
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

  # 2. Where things go, all under /pantheon/.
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
  local server_path node_dir stub_node
  node_dir="$(dirname -- "$NODE")"
  case "$node_dir/" in
    /home/* | /root/* | /tmp/* | /var/tmp/*) server_path=/usr/bin:/bin ;;
    *) server_path="$node_dir:/usr/bin:/bin" ;;
  esac
  stub_node="$(env -i PATH="$server_path" sh -c 'command -v node' || true)"
  [ -n "$stub_node" ] && env -i PATH="$server_path" "$stub_node" -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 5) ? 0 : 1)' ||
    die no-node-on-path "no node 22.5 or later on the server's PATH $server_path, so the stubs could not run"
  if [ "$data" = local-real ]; then
    [ -d "$source" ] || die source-not-folder "--source $source is not a folder"
    source="$(under_pantheon source-not-folder "$source")"
    [ -d "$source" ] || die source-not-folder "--source $source is not a folder"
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

  # 7. Populate. Fixture: start runs the generator itself; local-real: a copy of --source, marked.
  local sha=null
  if [ "$data" = fixture ]; then
    local t0=$SECONDS gen_env=("${server_env[@]}")
    if [ -n "$browsers" ]; then gen_env+=(PLAYWRIGHT_BROWSERS_PATH="$browsers"); fi
    note "populating $INST/runs with ui/e2e/fixtures/make-runs.ts"
    if ! (
      exec {LOCK_FD}>&-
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
    exec {LOCK_FD}>&-
    cd -P -- "$build" && [ "$(pwd -P)" = "$build" ] || {
      echo "$PROG: refused [server-not-in-build]: $build resolves to $(pwd -P) at the server's start" >&2
      exit 1
    }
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

  # 10. state.json (C6), then its path as the last line of stdout.
  helper write-state "$INST/state.json" "$INST" "$port" "$SERVER_PID" "$pgid" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$mode" "$stub" "$data" "$sha" "$build_sha" "$build_dir"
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
  case "$home/" in /pantheon/shared/*) die not-an-instance "$home lies under /pantheon/shared/" ;; esac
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
  start) cmd_start "$@" ;;
  stop) cmd_stop "$@" ;;
  *) usage_die "unknown verb $verb" ;;
esac
