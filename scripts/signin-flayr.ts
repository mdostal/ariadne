#!/usr/bin/env -S node --import tsx
// Signs a flayr test account in on production and writes its storageState (PANT-1574).
//
//   tsx scripts/signin-flayr.ts <profileKey> [--force] [--max-age-hours 6] [--profile-file F] [--config F]
//
// profileKey: primary | second_org | no_org (keys of the Portunus profile flayr-test-accounts-profile).
// The profile JSON comes from $FLAYR_TEST_ACCOUNTS (portunus inject --var FLAYR_TEST_ACCOUNTS) or
// --profile-file. The Clerk secret comes from $FLAYR_CLERK_SECRET_KEY, else GCP Secret Manager
// (ffe-cicd/social-engine-prod-clerk-secret-key; $ARIADNE_GCLOUD_ACCOUNT / $ARIADNE_GCLOUD_IMPERSONATE
// pick the identity). Output: $ARIADNE_HOME/auth/flayr-<key>.json, 0600. Skips the sign-in when the
// file is younger than --max-age-hours. Exit codes: 0 ok/fresh, 2 usage, 3 refused, 1 other failure.
import { parseArgs } from 'node:util';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ariadneHome, loadConfig } from '../src/config.ts';
import {
  FLAYR_POLICY, FLAYR_ROLES, FLAYR_SECRET, TicketSignInRefused,
  accountForRole, flayrStatePath, isFresh, parseProfile, readSecretKey, ticketSignIn,
} from '../src/ticket-signin.ts';

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      force: { type: 'boolean', default: false },
      'max-age-hours': { type: 'string', default: '6' },
      'profile-file': { type: 'string' },
      config: { type: 'string' },
    },
  });
  const key = positionals[0];
  const maxAge = Number(values['max-age-hours']);
  if (!key || positionals.length > 1 || !(maxAge > 0)) {
    console.error('Usage: signin-flayr.ts <primary|second_org|no_org> [--force] [--max-age-hours N] [--profile-file F] [--config F]');
    return 2;
  }
  const root = resolve(import.meta.dirname, '..');
  const configPath = values.config ?? (FLAYR_ROLES[key] ? resolve(root, FLAYR_ROLES[key]) : null);
  if (!configPath) {
    console.error(`no role config for "${key}"; pass --config`);
    return 2;
  }
  const cfg = loadConfig(configPath);
  const out = flayrStatePath(ariadneHome(), key);
  if (cfg.role.storageState && resolve(cfg.role.storageState) !== resolve(out)) {
    console.error(`warning: ${configPath} reads ${cfg.role.storageState}, this writes ${out}`);
  }
  if (!values.force && isFresh(out, maxAge)) {
    console.log(`${out} is younger than ${maxAge} h; not re-minting (--force to re-mint)`);
    return 0;
  }
  const profileText = values['profile-file'] ? readFileSync(values['profile-file'], 'utf8') : process.env.FLAYR_TEST_ACCOUNTS;
  if (!profileText) throw new TicketSignInRefused('no test-account profile: set FLAYR_TEST_ACCOUNTS (portunus inject) or pass --profile-file');
  const account = accountForRole(parseProfile(profileText, key), cfg);
  const secretKey = await readSecretKey({
    ...FLAYR_SECRET,
    gcp: { ...FLAYR_SECRET.gcp!, account: process.env.ARIADNE_GCLOUD_ACCOUNT || null, impersonate: process.env.ARIADNE_GCLOUD_IMPERSONATE || null },
  });
  const r = await ticketSignIn({ account, config: cfg, out, policy: FLAYR_POLICY, signInPath: '/sign-in', secretKey });
  console.log(`storageState written: ${r.out} (0600)`);
  return 0;
}

main().then((c) => process.exit(c), (e) => {
  console.error(e instanceof TicketSignInRefused ? e.message : `sign-in failed: ${(e as Error).message.split('\n')[0]}`);
  process.exit(e instanceof TicketSignInRefused ? 3 : 1);
});
