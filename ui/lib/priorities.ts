// The Priorities editor's request rules (ui-priorities-editor; G1 brief item 8). Pure: no node
// imports, so the client editor shows the same limits the route enforces, and node:test runs the
// route's argv against the real CLI (test/ui-priorities-argv.test.ts).
//
// Validation mirrors the CLI (src/crawl/overlay-format.ts: validatePriorityMatch, parseWeight,
// PRIORITY_ID_RE, assertTarget) and runs in the route before any spawn (R15, SEC MOD-2, MOD-9). The
// CLI checks everything again: it is the trust boundary. The argv itself is built only by buildArgv()
// in ui/lib/ariadne.ts, from the (pair, options, positionals) these helpers return: one
// `--name=value` token per option, `--json`, then `--` and the rule id.
import type { CliOptions, CommandPair } from "./ariadne.ts";

/** A target name: SLUG_RE in src/paths.ts (the test asserts they are the same). */
export const TARGET_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** A priority rule id: PRIORITY_ID_RE in src/crawl/overlay-format.ts. */
export const PRIORITY_ID_RE = /^p-[0-9a-f]{8}$/;
/** MAX_OVERLAY_PATTERN, MAX_OVERLAY_FEATURE, MAX_OVERLAY_STARS and MAX_OVERLAY_WEIGHT of the overlay. */
export const MAX_ROUTE = 200;
export const MAX_FEATURE = 300;
export const MAX_STARS = 8;
export const MAX_WEIGHT = 1000;
/** The largest request body the route reads, in bytes (413 beyond it, before it is buffered). */
export const MAX_BODY = 4096;
/** Control characters (C0, DEL, C1) and invisible format characters (Unicode Cf), as the overlay refuses them. */
const CONTROL_RE = /[\p{Cc}\p{Cf}]/u;
/**
 * A lone surrogate (a UTF-16 code unit with no partner): text that is not well-formed. A regex rather than
 * String.prototype.isWellFormed(), which the root tsconfig's ES2022 lib does not type.
 */
const LONE_SURROGATE_RE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

export type MatchKind = "route" | "feature";

/** Why a request was refused before any spawn. `field` names the form field the editor marks. */
export type Problem =
  | { field: "match"; reason: "length" | "control" | "stars" | "malformed" }
  | { field: "weight" }
  | { field: "target" }
  | { field: "id" }
  | { field: "body" };

export interface SetInput {
  target: string;
  kind: MatchKind;
  value: string;
  weight: number;
}

export interface RmInput {
  target: string;
  id: string;
}

type Parsed<T> = { ok: true; value: T } | { ok: false; problem: Problem };

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function hasExactly(o: Record<string, unknown>, keys: readonly string[]): boolean {
  const own = Object.keys(o);
  return own.length === keys.length && keys.every((k) => own.includes(k));
}

export function isTarget(v: unknown): v is string {
  return typeof v === "string" && TARGET_RE.test(v);
}

export function isPriorityId(v: unknown): v is string {
  return typeof v === "string" && PRIORITY_ID_RE.test(v);
}

/**
 * The problem with a route pattern or feature id, or null: 1..max characters (not blank), well-formed
 * (no lone surrogate), no control character, at most 8 '*' in a route.
 */
export function matchProblem(kind: MatchKind, value: unknown): Problem | null {
  if (typeof value !== "string" || value.trim() === "" || value.length > (kind === "route" ? MAX_ROUTE : MAX_FEATURE)) {
    return { field: "match", reason: "length" };
  }
  if (LONE_SURROGATE_RE.test(value)) return { field: "match", reason: "malformed" };
  if (CONTROL_RE.test(value)) return { field: "match", reason: "control" };
  if (kind === "route" && [...value].filter((c) => c === "*").length > MAX_STARS) return { field: "match", reason: "stars" };
  return null;
}

/** A finite JSON number with |weight| <= 1000. */
export function isWeight(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= MAX_WEIGHT;
}

/** POST /api/priorities: exactly {target, match: {route} | {feature}, weight}. */
export function parseSetBody(body: unknown): Parsed<SetInput> {
  if (!isPlainObject(body) || !hasExactly(body, ["target", "match", "weight"])) return { ok: false, problem: { field: "body" } };
  if (!isTarget(body.target)) return { ok: false, problem: { field: "target" } };
  const m = body.match;
  if (!isPlainObject(m) || Object.keys(m).length !== 1 || !("route" in m || "feature" in m)) {
    return { ok: false, problem: { field: "match", reason: "length" } };
  }
  const kind: MatchKind = "route" in m ? "route" : "feature";
  const value = m[kind];
  const bad = matchProblem(kind, value);
  if (bad) return { ok: false, problem: bad };
  if (!isWeight(body.weight)) return { ok: false, problem: { field: "weight" } };
  return { ok: true, value: { target: body.target, kind, value: value as string, weight: body.weight } };
}

/** DELETE /api/priorities: exactly {target, id}, the id matching ^p-[0-9a-f]{8}$. */
export function parseRmBody(body: unknown): Parsed<RmInput> {
  if (!isPlainObject(body) || !hasExactly(body, ["target", "id"])) return { ok: false, problem: { field: "body" } };
  if (!isTarget(body.target)) return { ok: false, problem: { field: "target" } };
  if (!isPriorityId(body.id)) return { ok: false, problem: { field: "id" } };
  return { ok: true, value: { target: body.target, id: body.id } };
}

export interface CliCall {
  pair: CommandPair;
  options: CliOptions;
  positionals: string[];
}

/**
 * `priorities set --target=<t> --route=<p> | --feature=<f> --weight=<n> --source=ui --json`. The option
 * order is the argv order (buildArgv keeps insertion order), and a value that starts with '-' (a
 * negative weight, a route like `--target=other`) stays inside its own `--name=value` token.
 */
export function setCall(input: SetInput): CliCall {
  return {
    pair: ["priorities", "set"],
    options: { target: input.target, [input.kind]: input.value, weight: String(input.weight), source: "ui" },
    positionals: [],
  };
}

/** `priorities rm --target=<t> --json -- <id>`. */
export function rmCall(input: RmInput): CliCall {
  return { pair: ["priorities", "rm"], options: { target: input.target }, positionals: [input.id] };
}

// ---------- display ----------

/** A weight with its sign as text: "+10", "−5" (U+2212, as the brief writes it), "0". */
export function signedWeight(w: number): string {
  if (w > 0) return `+${w}`;
  if (w < 0) return `−${Math.abs(w)}`;
  return "0";
}

/**
 * A weight field's text as the request value: a decimal number (a leading U+2212 is read as '-') becomes
 * a number; anything else is sent as typed, so the route refuses it (400, field weight) and the form
 * shows the designed field error.
 */
export function weightFromText(t: string): number | string {
  const s = t.trim().replace(/^−/, "-");
  return /^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(s) ? Number(s) : t;
}

/** The designed field-error texts (G1 brief item 8). Never the CLI's message. */
export function problemText(p: Problem, kind: MatchKind): string {
  if (p.field === "match") {
    const what = kind === "route" ? "Pattern" : "Feature";
    if (p.reason === "control") return `${what} cannot contain control or invisible characters.`;
    if (p.reason === "stars") return `Pattern can hold at most ${MAX_STARS} '*'.`;
    if (p.reason === "malformed") return `${what} must be well-formed text.`;
    return `${what} is required (1–${kind === "route" ? MAX_ROUTE : MAX_FEATURE} characters).`;
  }
  if (p.field === "weight") return `Weight must be a number between −${MAX_WEIGHT} and ${MAX_WEIGHT}.`;
  if (p.field === "target") return "This target name is not valid.";
  return "The request was not valid. Reload the page and try again.";
}

/** A Problem from an API answer body ({field, reason?}), or null when it names none. */
export function problemFrom(body: unknown): Problem | null {
  if (!isPlainObject(body)) return null;
  const f = body.field;
  if (f === "match") {
    const r = body.reason;
    return { field: "match", reason: r === "control" || r === "stars" || r === "malformed" ? r : "length" };
  }
  if (f === "weight" || f === "target" || f === "id" || f === "body") return { field: f };
  return null;
}
