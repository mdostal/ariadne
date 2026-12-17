// The --json output of every CLI subcommand (C11 CliEnvelope) and the stable error codes (C9).
// One JSON object on stdout, newline-terminated; nothing else is printed there.
// JobErrorCode and CliEnvelope are declared once, in src/jobs.ts (with the rest of C9); this file
// re-exports them for the subcommands.
import type { CliEnvelope, JobErrorCode } from '../jobs.ts';

export type { CliEnvelope, JobErrorCode };

/** An error a subcommand reports with a stable code (non-zero exit; the envelope's `error`). */
export class CliError extends Error {
  constructor(readonly code: JobErrorCode, message: string) {
    super(message);
  }
}

export function printEnvelope<T>(env: CliEnvelope<T>, out: (s: string) => void = (s) => process.stdout.write(s)): void {
  out(`${JSON.stringify(env)}\n`);
}
