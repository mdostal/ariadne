#!/usr/bin/env bash
# scripts/ui-sandbox.sh: a private, fail-closed instance of the Ariadne UI for the ui-quality-passes plan
# (story sandbox-start-fail-closed; contract C6). A model clicks inside it, and the UI's write paths spawn
# the binary in ARIADNE_BIN with the server's whole environment (ui/lib/ariadne.ts). So `start` serves
# nothing unless that binary is the stub its mode calls for, the home and runs folders it serves are the
# instance's own, and the server's environment is an allowlist that holds no key.
#
# Usage (run it through scripts/env.sh):
#   scripts/ui-sandbox.sh build
#   scripts/ui-sandbox.sh start [--mode look|act|perf] [--port N]
#   scripts/ui-sandbox.sh start --mode perf --data local-real --source <folder> [--port N]
#   scripts/ui-sandbox.sh stop <state file | instance folder>
#
# build   Refuses a dirty tree (`git status --porcelain` prints anything); then `npm ci` and `npm run build`
#         in ui/, as the browser suite's web-server command does. The output is the standalone server
#         ui/.next/standalone/ui/server.js with .next/static beside it.
# start   Creates the instance <root>/i-<port> with home/ and runs/, populates it, starts the standalone
#         server as the leader of its own process group, waits for a 200 on /, writes <instance>/state.json
#         (contract C6) and prints that file's absolute path as its last line of stdout.
#   --mode  look (default) and perf run the deny-all stub ui/e2e/fixtures/bin/ariadne-deny-all, which exits
#           non-zero and starts nothing; act runs the e2e stub ui/e2e/fixtures/bin/ariadne.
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
#   bin-not-mode-stub        the caller set ARIADNE_BIN to anything but the stub the mode calls for (a link to
#                            it included), or the final environment's ARIADNE_BIN is not a regular file, not a
#                            link, in the repository's ui/e2e/fixtures/bin, named as that stub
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
#   no-build                 the server.js to serve is missing (run `build` first)
#   env-not-allowlist        the final environment holds a name outside the allowlist below
#   hostname-not-loopback    the final environment's HOSTNAME is not 127.0.0.1
#   not-group-leader         the server's pgid is not its pid
#   listener-not-loopback    a process of the instance listens on anything but 127.0.0.1, or the port's
#                            listener is not a process of the instance
#   non-regular-entry        home/ or runs/ holds something other than files and folders (a symbolic link)
#   populate-failed, server-failed  the generator or the server failed (their log tails are printed)
#   dirty-tree               `build` on a tree where `git status --porcelain` prints anything
#   not-an-instance          (stop) the argument is not <root>/i-<port> with a port of 3310 to 3399, is a link,
#                            names the caller's home, or its state.json is not a regular file
#
# The server's environment is built from this allowlist and nothing else (`env -i`): PATH (the folder of
# node unless it lies under /home, /root or a temp folder, then /usr/bin:/bin), HOME, TMPDIR,
# HOSTNAME=127.0.0.1, PORT, ARIADNE_HOME=<instance>/home, ARIADNE_RUNS=<instance>/runs, ARIADNE_BIN (the
# mode's stub), ARIADNE_STUB_LOG=<instance>/stub.log, ARIADNE_CURVES_REPO=<repo>/test/fixtures/curves,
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
# instances and their port locks <root>/i-<port>.lock; UIQ_SANDBOX_BUILD (default
# <repo>/ui/.next/standalone/ui) is the folder whose server.js `start` serves; it is honoured only together
# with a UIQ_SANDBOX_ROOT other than the default, and state.json's build_dir then names it (null for the
# repository's build). Both must resolve under /pantheon/; the tests point them at $TMPDIR and at a
# stand-in server.js. Neither reaches the server. An act instance's home/stub-measure.json is written by
# start (before content_sha256) with the outcome done-simulated, so a measure job ends done and nothing runs.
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
  echo "usage: $PROG build | start [--mode look|act|perf] [--port N] | start --mode perf --data local-real --source <folder> [--port N] | stop <state file | instance folder>" >&2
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
  case 'probe': { // <port>: exit 0 on a 200 for GET http://127.0.0.1:<port>/
    const req = http.get({ host: '127.0.0.1', port: Number(a[0]), path: '/', timeout: 5000 }, (res) => {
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
  case 'write-state': { // <file> <instance> <port> <pid> <pgid> <started_at> <mode> <stub> <data> <content_sha256|null> <build_dir|null>
    const [file, instance, port, pid, pgid, startedAt, mode, stub, data, sha, buildDir] = a;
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
      build_sha: null,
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

# ---------------------------------------------------------------------------------------------- build
cmd_build() {
  [ "$#" -eq 0 ] || usage_die "build takes no argument"
  check_home_tmp
  local browsers="" cache=""
  if [ -n "${PLAYWRIGHT_BROWSERS_PATH:-}" ]; then browsers="$(under_pantheon browsers-outside-pantheon "$PLAYWRIGHT_BROWSERS_PATH")"; fi
  if [ -n "${npm_config_cache:-}" ]; then cache="$(under_pantheon home-outside-pantheon "$npm_config_cache" "npm_config_cache=$npm_config_cache")"; fi
  local dirty
  dirty="$(env -i PATH="$PATH" HOME="$CALLER_HOME" git -C "$REPO" status --porcelain)" || die dirty-tree "git status failed in $REPO"
  if [ -n "$dirty" ]; then
    die dirty-tree "git status --porcelain prints something in $REPO; build only builds a committed tree"
  fi
  local env=(PATH="$PATH" HOME="$CALLER_HOME" TMPDIR="$CALLER_TMP" NEXT_TELEMETRY_DISABLED=1)
  if [ -n "$browsers" ]; then env+=(PLAYWRIGHT_BROWSERS_PATH="$browsers"); fi
  if [ -n "$cache" ]; then env+=(npm_config_cache="$cache"); fi
  (cd -- "$REPO/ui" && env -i "${env[@]}" npm ci --prefer-offline --no-audit --no-fund >&2 && env -i "${env[@]}" npm run build >&2) ||
    { echo "$PROG: build failed" >&2; exit 1; }
  local server="$REPO/ui/.next/standalone/ui/server.js"
  [ -f "$server" ] && [ -d "$REPO/ui/.next/standalone/ui/.next/static" ] ||
    { echo "$PROG: build produced no standalone server with .next/static beside it" >&2; exit 1; }
  printf '%s\n' "$server"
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
  local mode="" data="" source="" port="" seen=" "
  while [ "$#" -gt 0 ]; do
    local opt="$1" val=""
    case "$opt" in
      --mode=* | --data=* | --source=* | --port=*) val="${opt#*=}"; opt="${opt%%=*}"; shift ;;
      --mode | --data | --source | --port)
        [ "$#" -ge 2 ] || usage_die "$opt needs a value"
        val="$2"; shift 2 ;;
      *) usage_die "unknown option or argument: $opt" ;;
    esac
    case "$seen" in *" $opt "*) usage_die "$opt given twice" ;; esac
    seen="$seen$opt "
    case "$opt" in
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

  # 2. The binary: the mode's stub, never the caller's choice.
  local deny="$REPO/ui/e2e/fixtures/bin/ariadne-deny-all" e2e="$REPO/ui/e2e/fixtures/bin/ariadne" bin stub
  if [ "$mode" = act ]; then bin="$e2e"; stub=e2e; else bin="$deny"; stub=deny-all; fi
  if [ -n "${ARIADNE_BIN:-}" ]; then
    if [ -L "$ARIADNE_BIN" ] || [ "$(realpath -m -- "$ARIADNE_BIN" 2>/dev/null || true)" != "$(realpath -- "$bin")" ]; then
      die bin-not-mode-stub "ARIADNE_BIN=$ARIADNE_BIN is not the $stub stub that --mode $mode runs ($bin)"
    fi
  fi

  # 3. Where things go, all under /pantheon/.
  check_home_tmp
  local browsers=""
  if [ -n "${PLAYWRIGHT_BROWSERS_PATH:-}" ]; then browsers="$(under_pantheon browsers-outside-pantheon "$PLAYWRIGHT_BROWSERS_PATH")"; fi
  resolve_root
  local v vp
  for v in ARIADNE_HOME ARIADNE_RUNS; do
    vp="${!v:-}"
    [ -n "$vp" ] || continue
    vp="$(realpath -m -- "$vp")"
    case "$ROOT/" in "$vp"/*) die root-overlaps-home "the sandbox root $ROOT lies inside the caller's $v" ;; esac
    case "$vp/" in "$ROOT"/*) die root-overlaps-home "the caller's $v lies inside the sandbox root $ROOT" ;; esac
  done
  # Another server.js only with a root of its own: consumers accept instances of the default root only.
  local build build_dir=null
  if [ -n "${UIQ_SANDBOX_BUILD:-}" ]; then
    [ "$ROOT_OVERRIDDEN" = 1 ] ||
      die build-override-needs-root "UIQ_SANDBOX_BUILD is honoured only with a UIQ_SANDBOX_ROOT other than $DEFAULT_ROOT"
    build="$(under_pantheon no-build "$UIQ_SANDBOX_BUILD" "UIQ_SANDBOX_BUILD=$UIQ_SANDBOX_BUILD")"
    build_dir="$build"
  else
    build="$REPO/ui/.next/standalone/ui"
  fi
  [ -f "$build/server.js" ] || die no-build "$build/server.js is missing; run '$PROG build' first"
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

  # 4. The port, under its lock, and a fresh instance folder.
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

  # 5. The server's environment: an allowlist, the instance's own home and runs, the mode's stub.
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

  # 6. Populate. Fixture: start runs the generator itself; local-real: a copy of --source, marked.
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

  # 7. One guard over the final environment, just before the server starts.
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
        # A regular executable file, not a link, directly in the repository's ui/e2e/fixtures/bin (itself
        # no link), named as the mode's stub.
        [ "$val" = "$bin" ] && [ ! -L "$val" ] && [ -f "$val" ] && [ -x "$val" ] &&
          [ "$(dirname -- "$val")" = "$REPO/ui/e2e/fixtures/bin" ] &&
          [ "$(realpath -- "$REPO/ui/e2e/fixtures/bin")" = "$REPO/ui/e2e/fixtures/bin" ] &&
          [ "$(realpath -- "$val")" = "$val" ] ||
          die bin-not-mode-stub "the server's ARIADNE_BIN $val is not a regular file in $REPO/ui/e2e/fixtures/bin (a link, or another file)" ;;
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

  # 8. The server, as the leader of its own process group, bound to 127.0.0.1.
  (
    exec {LOCK_FD}>&-
    cd -- "$build"
    exec setsid env -i "${server_env[@]}" "$NODE" server.js
  ) >"$INST/server.log" 2>&1 </dev/null &
  SERVER_PID=$!
  local up=0 pgid=""
  for _ in $(seq 1 480); do
    if ! kill -0 "$SERVER_PID" 2>/dev/null; then break; fi
    if helper probe "$port"; then up=1; break; fi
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

  # 9. state.json (C6), then its path as the last line of stdout.
  helper write-state "$INST/state.json" "$INST" "$port" "$SERVER_PID" "$pgid" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$mode" "$stub" "$data" "$sha" "$build_dir"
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
