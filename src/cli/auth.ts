// `ariadne auth --config <file>` (D16, docs/auth.md): signs the role's Clerk test user in and writes its
// storageState under ARIADNE_HOME/auth/ (0600). Takes the crawl lock, as a crawl does: sign-in loads
// the target. Exit 0 signed in (or still fresh with --if-stale), 3 refused (never retried: wrong origin,
// key or address), 1 any other failure, 2 usage.
import { parseArgs } from 'node:util';
import { ConfigError, loadConfig, signInFor } from '../config.ts';
import { redactAuthText, signInDue, signInTestUser } from '../auth.ts';
import { AuthRefused, signInName } from '../clerk.ts';
import { acquireLock, LockError } from '../lock.ts';

export const AUTH_USAGE = `  ariadne auth --config <file> [--if-stale]
                (signs the role's Clerk test user in on a development instance, creating it on first use;
                 writes role.storageState under $ARIADNE_HOME/auth/; takes the crawl lock. --if-stale: only
                 when the storageState is missing or older than role.signIn.maxAgeSec. With role.signIn.mode
                 "ticket", the one production path: needs ARIADNE_CLERK_SECRET_KEY. docs/auth.md)`;

export async function authCommand(rest: string[]): Promise<number> {
  let values: { config?: string; 'if-stale'?: boolean };
  try {
    ({ values } = parseArgs({ args: rest, options: { config: { type: 'string' }, 'if-stale': { type: 'boolean' } } }));
  } catch (e) {
    console.error(`${(e as Error).message}\n${AUTH_USAGE}`);
    return 2;
  }
  if (!values.config) {
    console.error(AUTH_USAGE);
    return 2;
  }
  let cfg;
  try {
    cfg = loadConfig(values.config);
  } catch (e) {
    if (!(e instanceof ConfigError)) throw e;
    console.error(e.message);
    return 2;
  }
  const s = signInFor(cfg);
  if (!s) {
    console.error(`role ${cfg.role.name} of ${values.config} has no signIn: nothing to sign in`);
    return 2;
  }
  if (values['if-stale']) {
    const due = signInDue(cfg);
    if (due === null) {
      console.log(`storageState for ${signInName(s)} is fresh; not signing in again`);
      return 0;
    }
    console.log(`signing in: ${due}`);
  }
  let release: () => void;
  try {
    release = acquireLock(undefined, `auth ${cfg.target}/${cfg.role.name}`);
  } catch (e) {
    if (!(e instanceof LockError)) throw e;
    console.error(`lock-held: ${e.message}`);
    return 1;
  }
  try {
    const r = await signInTestUser(cfg, { log: (m) => console.log(m) });
    // The path only; the file's content (the session) is never printed.
    console.log(`storageState: ${r.storageState} (0600)${r.created ? '; test user created' : ''}`);
    return 0;
  } catch (e) {
    console.error(`auth failed: ${redactAuthText((e as Error).message)}`);
    return e instanceof AuthRefused || (e as { refused?: boolean }).refused ? 3 : 1;
  } finally {
    release();
  }
}
