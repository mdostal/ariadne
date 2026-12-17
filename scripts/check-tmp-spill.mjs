#!/usr/bin/env node
// Host-rule guard for /tmp. `pretest` records when the run starts; `posttest` fails the run when
// entries that Chromium or Playwright are known to create appeared in /tmp or /var/tmp during it,
// and warns (exit 0) about new D-Bus sockets. Such entries ignore TMPDIR or follow a TMPDIR that
// env.sh did not set.
//
//   node scripts/check-tmp-spill.mjs start [--marker <file>]
//   node scripts/check-tmp-spill.mjs check [--marker <file>] [--uid <n>] [<dir>...]
//
// The marker defaults to $TMPDIR/ariadne-tmp-spill-start.json and must be under the host root
// (src/host-root.mjs: /pantheon on dragon). `check`
// scans the given directories (default /tmp and /var/tmp; top level only) and removes the marker.
// With no marker it checks nothing: the run did not start through `npm test`. --uid checks as that
// uid instead of this process's; the unit test uses it to show other owners' entries are ignored.
//
// On a shared machine other users, and this user's other sessions (other lanes, desktop apps:
// Bambu Studio keeps eight /tmp/dbus-* sockets per window), write to /tmp too. So an entry counts
// only when all three hold: it is owned by this uid, it was created after the start marker, and its
// name matches FAIL or WARN. Nothing is ever deleted; the check lists the entries.
// dbus-* only warns: Ariadne was shown not to create them (t-033: env.sh sets
// DBUS_SESSION_BUS_ADDRESS=disabled:, and dragon's libdbus cannot autolaunch), while Bambu Studio,
// running as the same uid, makes eight per window at any time during a long test run.
// "Created" is the entry's birth time (its mtime where the filesystem records none), compared with
// the marker file's own mtime, not with Date.now(): file times come from the kernel's coarse clock,
// which can lag Date.now() by a tick, so a file made just after Date.now() can carry an earlier time.
import { lstatSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { hostRoot, underHostRoot } from '../src/host-root.mjs';

// Names Chromium and Playwright create in a temp directory: a new one fails the run.
const FAIL = [
  /^\.org\.chromium\.Chromium\./, // Chromium temp files and directories
  /^playwright/, // playwright-artifacts-*, playwright_chromiumdev_profile-*, ...
];
// dbus-daemon listening on unix:tmpdir=/tmp (D-Bus session autolaunch): a new one only warns.
const WARN = [/^dbus-/];
const DEFAULT_DIRS = ['/tmp', '/var/tmp'];

const usage = () => {
  console.error('usage: check-tmp-spill.mjs start [--marker <file>] | check [--marker <file>] [--uid <n>] [<dir>...]');
  process.exit(2);
};

const [mode, ...rest] = process.argv.slice(2);
let marker = join(tmpdir(), 'ariadne-tmp-spill-start.json');
let uid = process.getuid();
const dirs = [];
for (let i = 0; i < rest.length; i++) {
  if (rest[i] === '--marker' && rest[i + 1]) marker = rest[++i];
  else if (rest[i] === '--uid' && /^\d+$/.test(rest[i + 1] ?? '')) uid = Number(rest[++i]);
  else if (rest[i].startsWith('--')) usage();
  else dirs.push(resolve(rest[i]));
}
marker = resolve(marker);

if (mode === 'start') {
  const root = hostRoot();
  if (!underHostRoot(marker, root)) {
    console.error(`check-tmp-spill: marker ${marker} is not under ${root}/ (host rule); run tests via scripts/env.sh`);
    process.exit(1);
  }
  mkdirSync(dirname(marker), { recursive: true });
  writeFileSync(marker, `${JSON.stringify({ startedAt: new Date().toISOString(), pid: process.pid })}\n`);
  process.exit(0);
}
if (mode !== 'check') usage();

let startMs;
try {
  startMs = statSync(marker).mtimeMs;
} catch (e) {
  if (e.code !== 'ENOENT') throw e;
  console.log(`check-tmp-spill: no start marker (${marker}); nothing to check`);
  process.exit(0);
}

const spill = [];
const warned = [];
for (const dir of dirs.length > 0 ? dirs : DEFAULT_DIRS) {
  let names;
  try {
    names = readdirSync(dir);
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'EACCES') continue;
    throw e;
  }
  for (const name of names) {
    const fails = FAIL.some((re) => re.test(name));
    if (!fails && !WARN.some((re) => re.test(name))) continue;
    let st;
    try {
      st = lstatSync(join(dir, name));
    } catch (e) {
      if (e.code === 'ENOENT') continue; // removed since the listing
      throw e;
    }
    if (st.uid !== uid) continue;
    const created = st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs;
    if (created <= startMs) continue; // same tick as the marker: before the tests started
    const kind = st.isSocket() ? 'socket' : st.isDirectory() ? 'directory' : st.isSymbolicLink() ? 'symlink' : 'file';
    (fails ? spill : warned).push(`${join(dir, name)} (${kind}, ${new Date(created).toISOString()})`);
  }
}
rmSync(marker, { force: true });

const since = new Date(startMs).toISOString();
const hint = 'Another session of the same user can create these too: `ss -xlp | grep <path>` shows who holds a socket. Do not delete entries you did not create.';
if (warned.length > 0) {
  console.error(`check-tmp-spill: warning: D-Bus sockets owned by uid ${uid} appeared in /tmp during the run, since ${since} (not failing: Ariadne does not create these; see t-033):`);
  for (const s of warned.sort()) console.error(`  ${s}`);
  if (spill.length === 0) console.error(hint);
}
if (spill.length > 0) {
  console.error(`check-tmp-spill: entries owned by uid ${uid} appeared outside TMPDIR during the run (host rule), since ${since}:`);
  for (const s of spill.sort()) console.error(`  ${s}`);
  console.error(hint);
  process.exit(1);
}
console.log(`check-tmp-spill: no new Chromium or Playwright entries in ${(dirs.length > 0 ? dirs : DEFAULT_DIRS).join(', ')}`);
