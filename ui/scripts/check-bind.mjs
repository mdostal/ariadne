#!/usr/bin/env node
// SEC MAJ-2: proves that every documented way to start the UI listens on 127.0.0.1 ONLY.
// Run after a build, through scripts/env.sh:
//
//   scripts/env.sh npm --prefix ui run build && scripts/env.sh npm --prefix ui run test:bind
//
// It first installs with `npm ci` (never `npm install`; SEC MOD-8). Each case then spawns the real
// command with a hostile ambient environment (HOSTNAME=0.0.0.0, which Next's standalone server binds
// when it is set, and HOST / ARIADNE_UI_HOST=0.0.0.0), waits for the port to listen, and reads the
// kernel's LISTEN sockets for that port from /proc/net/tcp and /proc/net/tcp6. Every one must be
// 127.0.0.1: not 0.0.0.0, not ::, not an interface address. A successful connect to 127.0.0.1 is
// not accepted as proof, because a wildcard bind passes it too. There is no override case: the UI
// has no option or environment variable that changes the bind address.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const UI_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_DIR = path.resolve(UI_DIR, "..");
const CLI = path.join(REPO_DIR, "bin", "ariadne.js");
const HOSTILE = { HOSTNAME: "0.0.0.0", HOST: "0.0.0.0", ARIADNE_UI_HOST: "0.0.0.0" };

const CASES = [
  { name: "npm start", argv: ["npm", "start", "--", "--port", "$PORT"], env: HOSTILE },
  { name: "npm run dev", argv: ["npm", "run", "dev", "--", "--port", "$PORT"], env: HOSTILE },
  { name: "npm run start:standalone", argv: ["npm", "run", "start:standalone"], env: HOSTILE },
  { name: "ariadne ui --port $PORT (HOSTNAME=0.0.0.0, HOST=0.0.0.0)", argv: [process.execPath, CLI, "ui", "--port", "$PORT"], env: HOSTILE },
  { name: "ariadne ui --port $PORT (HOSTNAME unset)", argv: [process.execPath, CLI, "ui", "--port", "$PORT"], env: {}, unset: ["HOSTNAME", "HOST", "ARIADNE_UI_HOST"] },
];

if (!fs.existsSync("/proc/net/tcp")) {
  console.error("check-bind: /proc/net/tcp is missing; this proof needs Linux");
  process.exit(1);
}
if (!fs.existsSync(path.join(UI_DIR, ".next", "standalone", "ui", "server.js"))) {
  console.error("check-bind: no standalone build; run scripts/env.sh npm --prefix ui run build first");
  process.exit(1);
}

console.log("check-bind: npm ci");
const ci = spawnSync("npm", ["ci", "--prefer-offline", "--no-audit", "--no-fund"], { cwd: UI_DIR, stdio: "inherit" });
if (ci.status !== 0) process.exit(ci.status ?? 1);

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

function decodeV4(hex) {
  // Little-endian u32.
  return [3, 2, 1, 0].map((i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16)).join(".");
}

function decodeV6(hex) {
  if (/^0{32}$/.test(hex)) return "::";
  if (hex === "00000000000000000000000001000000") return "::1";
  if (hex.startsWith("0000000000000000FFFF0000")) return `::ffff:${decodeV4(hex.slice(24))}`;
  return `v6:${hex}`;
}

/** The local address of every LISTEN socket on `port`, from the kernel's tables. */
function listenAddrs(port) {
  const addrs = [];
  for (const [file, v6] of [["/proc/net/tcp", false], ["/proc/net/tcp6", true]]) {
    let text;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    for (const line of text.trim().split("\n").slice(1)) {
      const [, local, , state] = line.trim().split(/\s+/);
      const [hexAddr, hexPort] = local.split(":");
      if (state !== "0A" || parseInt(hexPort, 16) !== port) continue; // 0A = LISTEN
      addrs.push(v6 ? decodeV6(hexAddr) : decodeV4(hexAddr));
    }
  }
  return addrs;
}

async function runCase(c) {
  const port = await freePort();
  const env = { ...process.env, ...c.env, PORT: String(port) };
  for (const k of c.unset ?? []) delete env[k];
  const [cmd, ...args] = c.argv.map((a) => (a === "$PORT" ? String(port) : a));
  const child = spawn(cmd, args, { cwd: UI_DIR, env, stdio: ["ignore", "ignore", "pipe"], detached: true, shell: false });
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));
  try {
    const deadline = Date.now() + 120_000;
    let addrs = [];
    while (Date.now() < deadline && child.exitCode === null) {
      addrs = listenAddrs(port);
      if (addrs.length) break;
      await new Promise((r) => setTimeout(r, 300));
    }
    if (!addrs.length) return { ok: false, msg: `${c.name}: never listened on ${port}\n${stderr.slice(-2000)}` };
    // Give a second listener (another family or address) time to appear before judging.
    await new Promise((r) => setTimeout(r, 1000));
    addrs = listenAddrs(port);
    const ok = addrs.length > 0 && addrs.every((a) => a === "127.0.0.1");
    return { ok, msg: `${c.name}: LISTEN on ${addrs.join(", ")} (expected exactly 127.0.0.1)` };
  } finally {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {}
    // Wait for the port to close so the next case starts clean.
    const until = Date.now() + 10_000;
    while (Date.now() < until && listenAddrs(port).length) await new Promise((r) => setTimeout(r, 200));
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {}
  }
}

let failed = 0;
for (const c of CASES) {
  const { ok, msg } = await runCase(c);
  console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`);
  if (!ok) failed++;
}
console.log(`check-bind: ${CASES.length - failed} of ${CASES.length} cases bound to 127.0.0.1 only`);
process.exit(failed ? 1 : 0);
