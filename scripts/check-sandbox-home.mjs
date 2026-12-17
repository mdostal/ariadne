#!/usr/bin/env node
// Host-rule guard, run as `posttest`: after the suite, the sandbox HOME that scripts/env.sh sets
// must still be empty. Anything in it is a file some tool wrote to "~", which would have landed in
// the real home directory without env.sh.
//
//   node scripts/check-sandbox-home.mjs          checks $HOME when it is the env.sh sandbox HOME
//   node scripts/check-sandbox-home.mjs <dir>    checks <dir>
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { hostRoot } from '../src/host-root.mjs';

// Entries allowed in the sandbox HOME. Starts empty on purpose: add a name only with a comment
// saying which tool writes it and why that cannot be redirected, and record it in the story or D4.
const ALLOW = [];

// <root>/scratch/ariadne/sandbox-home: /pantheon/scratch/ariadne/sandbox-home on dragon.
const DEFAULT_SANDBOX = join(hostRoot(), 'scratch', 'ariadne', 'sandbox-home');
const sandbox = resolve(process.env.ARIADNE_SANDBOX_HOME || DEFAULT_SANDBOX);
const home = process.env.HOME ? resolve(process.env.HOME) : '';
const dir = process.argv[2] ? resolve(process.argv[2]) : home;

if (!process.argv[2] && home !== sandbox && !home.startsWith(`${DEFAULT_SANDBOX}/`)) {
  console.log(`check-sandbox-home: HOME (${home || 'unset'}) is not the scripts/env.sh sandbox HOME; nothing to check`);
  process.exit(0);
}

let entries;
try {
  entries = readdirSync(dir).filter((e) => !ALLOW.includes(e));
} catch (e) {
  if (e.code === 'ENOENT') process.exit(0); // never created, so nothing was written
  throw e;
}
if (entries.length > 0) {
  console.error(`check-sandbox-home: ${dir} is not empty (host rule). Something wrote to HOME:`);
  for (const e of entries.sort()) console.error(`  ${e}`);
  process.exit(1);
}
console.log(`check-sandbox-home: ${dir} is empty`);
