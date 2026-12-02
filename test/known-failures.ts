// Known-failure files (contract C8) for node:test. The mechanism has one implementation,
// ui/e2e/mobile/known-failures.ts (owned by mobile-projects-harness), which the browser specs import
// directly; this module re-exports it for the checks that run under `npm test`, so both runners apply
// the same rule and field list.
//
//   ui/e2e/known-failures/<family>/<view>.<check-id>.json   one file per view and check
//
// Rule: while a file exists, its check is expected to fail at the sizes it lists (and in its scheme,
// when one is set). A check that holds there while the file exists fails the run and names the file to
// delete. With no file, a failing check fails the run. A reader rejects an unknown schema and an
// unknown key. Under node:test only an assertion failure counts as the check failing (the default of
// KnownFailures): any other error (a crashed page, a broken scanner) is rethrown, file or no file.
export {
  C1_VIEWS, C8_FAMILIES, C8_KEYS, C15_SIZES, c8Verdict, CheckFailure, FAMILY_VIEWS, isAssertionFailure, isCheckFailure,
  KNOWN_FAILURES_ROOT, KnownFailures, parseKnownFailure, readFamily,
} from '../ui/e2e/mobile/known-failures.ts';
export type { CheckRun, KnownFailure, Outcome, Scheme, SizeId } from '../ui/e2e/mobile/known-failures.ts';
