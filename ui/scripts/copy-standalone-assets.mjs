#!/usr/bin/env node
// postbuild: Next's standalone output does not include .next/static or public/. Copy them beside
// the standalone server.js (.next/standalone/ui/, because outputFileTracingRoot is the repo root).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const UI_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SERVER_DIR = path.join(UI_DIR, ".next", "standalone", "ui");

if (!fs.existsSync(path.join(SERVER_DIR, "server.js"))) {
  console.error(`copy-standalone-assets: ${SERVER_DIR}/server.js is missing; is output 'standalone' set?`);
  process.exit(1);
}
const copies = [
  [path.join(UI_DIR, ".next", "static"), path.join(SERVER_DIR, ".next", "static")],
  [path.join(UI_DIR, "public"), path.join(SERVER_DIR, "public")],
];
for (const [from, to] of copies) {
  if (!fs.existsSync(from)) continue;
  fs.rmSync(to, { recursive: true, force: true });
  fs.cpSync(from, to, { recursive: true });
}
console.log(`copy-standalone-assets: static assets copied to ${path.relative(UI_DIR, SERVER_DIR)}`);
