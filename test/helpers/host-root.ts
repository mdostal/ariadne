// The host root for the tests: the folder every test write stays under (src/host-root.mjs).
// On dragon it is /pantheon; elsewhere ARIADNE_HOST_ROOT (scripts/env.sh exports it) or
// <repo>/.scratch/host. Tests use these instead of a literal /pantheon.
import { join } from 'node:path';
import { hostRoot, realUnderHostRoot, underHostRoot } from '../../src/host-root.mjs';

export { canonicalPath, OWNER_HOST_ROOT, hostDefaults, hostRoot, LOCAL_ROOT } from '../../src/host-root.mjs';

/** The root this test run uses. */
export const HOST_ROOT = hostRoot();
/** <root>/scratch: where agent scratch lives. */
export const HOST_SCRATCH = join(HOST_ROOT, 'scratch');
/** <root>/shared: the host's shared state (the machine-wide ARIADNE_HOME lives in it). */
export const HOST_SHARED = join(HOST_ROOT, 'shared');

/** `p` resolves strictly below the host root (`..` folded, links not followed). */
export const underRoot = (p: string | undefined | null): boolean => underHostRoot(p, HOST_ROOT);
/** `p` resolves strictly below the host root with links followed. */
export const realUnderRoot = (p: string | undefined | null): boolean => realUnderHostRoot(p, HOST_ROOT);

/** The guard message the host-rule checks print. */
export const HOST_RULE_HINT = 'host rule: run tests via scripts/env.sh';

/** A RegExp-safe copy of `s`. */
export const reEscape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
