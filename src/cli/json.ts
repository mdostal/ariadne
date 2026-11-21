// The --json output of every CLI subcommand (C11 CliEnvelope) and the stable error codes (C9).
// One JSON object on stdout, newline-terminated; nothing else is printed there.

export type JobErrorCode = 'stale-graph' | 'lock-held' | 'invalid-config' | 'not-found'
  | 'running' | 'cancelled' | 'crashed' | 'internal';

export interface CliEnvelope<T> { ok: boolean; data?: T; jobId?: string;
  error?: { code: JobErrorCode; message: string } }               // every subcommand's --json output

/** An error a subcommand reports with a stable code (non-zero exit; the envelope's `error`). */
export class CliError extends Error {
  constructor(readonly code: JobErrorCode, message: string) {
    super(message);
  }
}

export function printEnvelope<T>(env: CliEnvelope<T>, out: (s: string) => void = (s) => process.stdout.write(s)): void {
  out(`${JSON.stringify(env)}\n`);
}
