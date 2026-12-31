// The UI's only write path (R15, SEC MOD-2): spawn the `ariadne` CLI with an argv array, never a
// shell, and only for an allowlisted (subcommand, verb) pair. The CLI validates again: it is the
// trust boundary. proxy.ts has already checked Host, Origin and Content-Type before a route gets here.
//
// The argv is built only by buildArgv():
//   [subcommand, verb (absent for a subcommand with no verb, e.g. `measure`), `--name=value` per
//    option (a boolean flag as bare `--name`), '--json', then '--' and the positionals when there are any]
// so an option value that starts with '-' can never be read as another option, and a positional
// can never be read as an option at all.
//
// The executable is the absolute path in ARIADNE_BIN (`ariadne ui` sets it to its own CLI entry;
// the e2e sets it to the stub). There is no PATH lookup. Every spawn sets ARIADNE_CALLER=ui so the
// CLI can refuse person-only verbs.
//
// stdin (motion-offer-page, D8 amended): a call may hand the CLI a body on stdin (`motion picks` reads
// its JSON body there). Only then is stdin a pipe; it is written once, at most MAX_STDIN bytes, and
// closed. Every other call keeps stdin "ignore". The argv rules above do not change.
import { spawn } from "node:child_process";
import path from "node:path";
import type { CliEnvelope, JobErrorCode } from "../../src/jobs.ts";

export type { CliEnvelope };

/**
 * The (subcommand, verb) pairs the UI may run; a null verb is a subcommand that takes none. Each later
 * story appends exactly its own pairs (`measure`, `priorities set`, `priorities rm`, `flows accept`,
 * `flows reject`, `queue add`), never by widening an entry.
 */
export const ALLOWED_COMMANDS: readonly (readonly [string, string | null])[] = [
  ["jobs", "cancel"],
  ["measure", null], // ui-measure-action: `measure --background --json -- <snapshot or set id>`
  ["queue", "add"], // ui-crawl-progress: `queue add --name=value... --source=ui --json` (queue run, rm and list stay refused)
  ["priorities", "set"], // ui-priorities-editor: `priorities set --target=<t> --route=<p>|--feature=<f> --weight=<n> --source=ui --json`
  ["priorities", "rm"], // ui-priorities-editor: `priorities rm --target=<t> --json -- <id>`
  ["flows", "accept"], // ui-suggestions-panel: `flows accept --set=<setId> [--priority=<n>] --json -- <suggestionId>`
  ["flows", "reject"], // ui-suggestions-panel: `flows reject --set=<setId> --json -- <suggestionId>` (flows export, rename and list stay refused)
  ["motion", "picks"], // motion-offer-page: `motion picks --json -- <snapshot id>`, the JSON body on stdin (motion offer stays refused)
];

export const MAX_ARG_LENGTH = 512;
const CONTROL_RE = /[\x00-\x1f\x7f]/;
const OPTION_NAME_RE = /^[a-z][a-z0-9-]{0,40}$/;

export type CommandPair = readonly [string, string | null];
export type CliOptions = Record<string, string | boolean>;

export class ArgvError extends Error {}

function isAllowed(pair: readonly (string | null)[]): boolean {
  return pair.length === 2 && ALLOWED_COMMANDS.some(([s, v]) => s === pair[0] && v === pair[1]);
}

function checkArg(v: string, what: string): string {
  if (typeof v !== "string") throw new ArgvError(`${what} is not a string`);
  if (v.length > MAX_ARG_LENGTH) throw new ArgvError(`${what} is longer than ${MAX_ARG_LENGTH} characters`);
  if (CONTROL_RE.test(v)) throw new ArgvError(`${what} contains a control character`);
  return v;
}

/** The argv for one allowlisted CLI call. Throws ArgvError for anything else, before any spawn. */
export function buildArgv(pair: readonly (string | null)[], options: CliOptions = {}, positionals: readonly string[] = []): string[] {
  if (!Array.isArray(pair) || !isAllowed(pair)) {
    throw new ArgvError(`command not allowed: ${JSON.stringify(Array.isArray(pair) ? pair.join(" ").slice(0, 80) : pair)}`);
  }
  const argv: string[] = pair[1] === null ? [pair[0] as string] : [pair[0] as string, pair[1]];
  for (const [name, value] of Object.entries(options)) {
    if (!OPTION_NAME_RE.test(name) || name === "json") throw new ArgvError(`bad option name ${JSON.stringify(name.slice(0, 40))}`);
    if (value === true) argv.push(checkArg(`--${name}`, `option ${name}`));
    else if (value === false) continue;
    else argv.push(checkArg(`--${name}=${checkArg(value, `option ${name}`)}`, `option ${name}`));
  }
  argv.push("--json");
  if (positionals.length > 0) {
    argv.push("--");
    for (const [i, p] of positionals.entries()) argv.push(checkArg(p, `argument ${i + 1}`));
  }
  return argv;
}

function failure(code: JobErrorCode, message: string): CliEnvelope<never> {
  return { ok: false, error: { code, message } };
}

/** Collected output beyond this is dropped; an envelope is small. */
const MAX_OUTPUT = 1024 * 1024;
/** The most a call may write to the CLI's stdin (the CLI itself reads at most 1 MiB). */
export const MAX_STDIN = 1024 * 1024;

export interface RunOptions {
  signal?: AbortSignal;
  /** A body for the CLI's stdin (UTF-8, at most MAX_STDIN bytes); stdin is a pipe only when this is given. */
  stdin?: string;
}

/**
 * Runs one allowlisted CLI call and returns its --json envelope. Never throws for a CLI failure:
 * a refused argv, a missing or relative ARIADNE_BIN, a spawn error or unparseable output come back
 * as { ok: false, error: { code: 'internal' } }. The caller never shows error.message to the user.
 */
export function runAriadne<T>(
  pair: readonly (string | null)[],
  options: CliOptions = {},
  positionals: readonly string[] = [],
  run?: AbortSignal | RunOptions,
): Promise<CliEnvelope<T>> {
  const { signal, stdin } = run instanceof AbortSignal ? { signal: run, stdin: undefined } : (run ?? {});
  let argv: string[];
  try {
    argv = buildArgv(pair, options, positionals);
  } catch (e) {
    return Promise.resolve(failure("internal", (e as Error).message));
  }
  let input: Buffer | null = null;
  if (stdin !== undefined) {
    if (typeof stdin !== "string") return Promise.resolve(failure("internal", "stdin is not a string"));
    input = Buffer.from(stdin, "utf8");
    if (input.length > MAX_STDIN) return Promise.resolve(failure("internal", `stdin is over ${MAX_STDIN} bytes`));
  }
  const bin = process.env.ARIADNE_BIN;
  if (!bin || !path.isAbsolute(bin)) {
    return Promise.resolve(failure("internal", "ARIADNE_BIN is not set to an absolute path"));
  }
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(bin, argv, {
        shell: false,
        signal,
        env: { ...process.env, ARIADNE_CALLER: "ui" },
        stdio: [input === null ? "ignore" : "pipe", "pipe", "pipe"],
      });
    } catch (e) {
      resolve(failure("internal", `cannot start the CLI: ${(e as Error).message}`));
      return;
    }
    if (input !== null && child.stdin) {
      // A CLI that exits before reading it all closes the pipe: that is its answer, not an error here.
      child.stdin.on("error", () => {});
      child.stdin.end(input);
    }
    let stdout = "";
    // stdout and stderr are always pipes (stdio above), so they are never null here.
    child.stdout!.on("data", (chunk: Buffer) => {
      if (stdout.length < MAX_OUTPUT) stdout += chunk.toString("utf8");
    });
    // stderr is drained and dropped: it never reaches the UI.
    child.stderr!.on("data", () => {});
    let settled = false;
    const settle = (env: CliEnvelope<T>) => {
      if (!settled) {
        settled = true;
        resolve(env);
      }
    };
    child.on("error", (e: Error) => settle(failure("internal", `cannot start the CLI: ${e.message}`)));
    child.on("close", () => {
      const line = stdout.trim().split("\n").pop() ?? "";
      try {
        const env = JSON.parse(line) as CliEnvelope<T>;
        if (env && typeof env === "object" && typeof env.ok === "boolean") {
          settle(env);
          return;
        }
      } catch {
        // fall through
      }
      settle(failure("internal", "the CLI did not print a JSON envelope"));
    });
  });
}
