#!/usr/bin/env node
// Post-build trace check (D8, packaging half; outline R6). Runs as part of `npm run build`
// (postbuild, after copy-standalone-assets.mjs), and on its own:
//
//   node ui/scripts/check-trace.mjs [--standalone <dir>] [--ui <dir>]
//
// It fails (exit 1, one line per failure) unless all of these hold:
//   1. The read library is in the standalone output: the READ_API_VERSION sentinel (exported by
//      src/read/index.ts) is in a server chunk under <standalone>/ui/.next/server, or in a traced
//      src/read file under <standalone>/src/read. In a chunk it must appear quoted ("READ_API_VERSION"),
//      as an entry of the bundled module's export table: minification drops every other trace of
//      the name, and the facade's own `lib.READ_API_VERSION` access (unquoted) does not count, so
//      a facade bundled without the library behind it cannot pass. ui/lib/read.ts hands the whole
//      module namespace to its version check, which is what keeps that export table.
//   2. No file anywhere under the standalone output contains the string "node:sqlite". Symlinks are
//      followed (each real file once), so a link cannot hide a file from the scan.
//   3. Next traced only what the server needs: the standalone output holds none of the paths in
//      NOT_TRACED (UI sources, e2e, scripts, and the node:sqlite or Playwright side of src/). Their
//      presence means a dynamic filesystem call made Turbopack trace the whole project.
//   4. The facade is server-only (a static check over the UI sources; `next build` itself fails when
//      a client component imports a module that imports "server-only", and the e2e proves that
//      with a planted client page): ui/lib/read.ts starts with `import "server-only"`, no other
//      module the app bundles imports @ariadne/read or src/read, and no "use client" module imports
//      ui/lib/read.ts.
//
// --standalone and --ui exist for the negative tests (test/ui-check-trace.test.ts and
// ui/e2e/read-bridge.spec.ts), which run the check against scratch copies with planted faults.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SENTINEL = "READ_API_VERSION";
const FORBIDDEN = "node:sqlite";
/** Paths (relative to the standalone root) that only a whole-project trace copies. */
const NOT_TRACED = [
  "ui/app",
  "ui/lib",
  "ui/e2e",
  "ui/scripts",
  "ui/proxy.ts",
  "src/store.ts",
  "src/crawler.ts",
  "src/cli.ts",
  "test",
];
/** Directories of the UI sources that are never bundled into the app (Node-only tooling and tests). */
const UNBUNDLED_DIRS = new Set(["node_modules", ".next", "e2e", "scripts", "test-results", "playwright-report"]);
const SOURCE_RE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;

function parseArgs(argv) {
  const uiDefault = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const out = { ui: uiDefault, standalone: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if ((a === "--standalone" || a === "--ui") && argv[i + 1]) out[a.slice(2)] = path.resolve(argv[++i]);
    else throw new Error(`check-trace: unknown argument ${JSON.stringify(a)}`);
  }
  out.standalone ??= path.join(out.ui, ".next", "standalone");
  return out;
}

/** Every regular file under `dir`, following symlinks, each real file once. */
function* walk(dir, seen = new Set()) {
  let real;
  try {
    real = fs.realpathSync(dir);
  } catch {
    return; // a dangling link: nothing to read
  }
  if (seen.has(real)) return;
  seen.add(real);
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    let st;
    try {
      st = fs.statSync(p);
    } catch {
      continue; // dangling link
    }
    if (st.isDirectory()) yield* walk(p, seen);
    else if (st.isFile()) {
      const r = fs.realpathSync(p);
      if (seen.has(r)) continue;
      seen.add(r);
      yield p;
    }
  }
}

function contains(file, needle) {
  return fs.readFileSync(file).includes(Buffer.from(needle, "utf8"));
}

/** Module specifiers a source file imports or re-exports (static, side-effect and dynamic forms). */
function specifiers(text) {
  const out = [];
  const re = /\b(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|\bimport\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const m of text.matchAll(re)) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

function isClientModule(text) {
  // A directive is the first statement: skip leading comments and blank lines.
  const body = text.replace(/^(?:\s+|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*/, "");
  return /^['"]use client['"]/.test(body);
}

/** True when `spec`, imported from `file`, names the read library directly (the alias or a path into src/read). */
function namesReadLib(spec, file, repoRoot) {
  if (spec === "@ariadne/read" || spec.startsWith("@ariadne/read/")) return true;
  if (!spec.startsWith(".")) return false;
  const target = path.resolve(path.dirname(file), spec);
  const readDir = path.join(repoRoot, "src", "read");
  return target === readDir || target.startsWith(readDir + path.sep);
}

function namesFacade(spec, file, uiDir) {
  if (spec === "@/lib/read" || spec === "@/lib/read.ts") return true;
  if (!spec.startsWith(".")) return false;
  const target = path.resolve(path.dirname(file), spec).replace(/\.ts$/, "");
  return target === path.join(uiDir, "lib", "read");
}

function bundledSources(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (UNBUNDLED_DIRS.has(ent.name)) continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) bundledSources(p, out);
    else if (ent.isFile() && SOURCE_RE.test(ent.name) && !/\.config\.(ts|mjs|js)$/.test(ent.name)) out.push(p);
  }
  return out;
}

export function checkTrace({ standalone, ui }) {
  const failures = [];
  const notes = [];
  const repoRoot = path.dirname(ui);
  const serverDir = path.join(standalone, "ui", ".next", "server");
  if (!fs.existsSync(path.join(standalone, "ui", "server.js")) || !fs.existsSync(serverDir)) {
    failures.push(`${standalone} is not a standalone output (no ui/server.js or ui/.next/server); run the build first`);
    return { failures, notes };
  }

  // 1. The read library is in the output.
  const sentinelIn = [];
  for (const f of walk(serverDir)) {
    if (/\.(js|mjs|cjs)$/.test(f) && (contains(f, `"${SENTINEL}"`) || contains(f, `'${SENTINEL}'`))) sentinelIn.push(f);
  }
  const tracedRead = path.join(standalone, "src", "read");
  if (fs.existsSync(tracedRead)) for (const f of walk(tracedRead)) if (contains(f, SENTINEL)) sentinelIn.push(f);
  if (sentinelIn.length === 0) {
    failures.push(`the read library is missing: no server chunk under ${path.relative(standalone, serverDir)} and no traced src/read file contains ${SENTINEL}`);
  } else {
    notes.push(`read library found (${SENTINEL} in ${sentinelIn.map((f) => path.relative(standalone, f)).join(", ")})`);
  }

  // 2. node:sqlite is nowhere in the output.
  let scanned = 0;
  for (const f of walk(standalone)) {
    scanned++;
    if (contains(f, FORBIDDEN)) failures.push(`${path.relative(standalone, f)} contains "${FORBIDDEN}"`);
  }
  notes.push(`${scanned} files scanned for "${FORBIDDEN}"`);

  // 3. Only what the server needs was traced.
  for (const rel of NOT_TRACED) {
    if (fs.existsSync(path.join(standalone, rel))) failures.push(`${rel} is in the standalone output: something made Next trace the whole project`);
  }

  // 4. The facade is server-only and is the only door.
  const facade = path.join(ui, "lib", "read.ts");
  if (!fs.existsSync(facade)) {
    failures.push("ui/lib/read.ts is missing");
  } else {
    const firstStatement = fs.readFileSync(facade, "utf8").replace(/^(?:\s+|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*/, "");
    if (!/^import\s+['"]server-only['"];?/.test(firstStatement)) failures.push('ui/lib/read.ts does not start with `import "server-only"`');
  }
  for (const f of bundledSources(ui)) {
    const text = fs.readFileSync(f, "utf8");
    const rel = path.relative(ui, f);
    const specs = specifiers(text);
    if (f !== facade && specs.some((s) => namesReadLib(s, f, repoRoot))) {
      failures.push(`ui/${rel} imports the read library directly; import it through ui/lib/read.ts`);
    }
    if (isClientModule(text) && specs.some((s) => namesFacade(s, f, ui))) {
      failures.push(`ui/${rel} is a client module and imports ui/lib/read.ts (server-only)`);
    }
  }
  return { failures, notes };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  const { failures, notes } = checkTrace(args);
  if (failures.length) {
    for (const f of failures) console.error(`check-trace: FAIL ${f}`);
    process.exit(1);
  }
  for (const n of notes) console.log(`check-trace: ${n}`);
  console.log("check-trace: ok");
}
