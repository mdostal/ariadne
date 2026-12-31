// The offer page's save request (motion-offer-page): POST /api/motion/picks. Pure (no node imports), so the page's
// client code checks a body with exactly the rules the route applies before any spawn, and names the same field.
//
// The shape rules live once, in src/motion/picks-body.ts (the CLI applies them too). The route then runs
// `ariadne motion picks --json -- <snapshot id>` with the body on stdin (R15: the UI writes only through the CLI),
// which checks every id against the pinned catalogue and the run's motion-offer.json and writes the files.
import type { CliOptions, CommandPair } from "./ariadne.ts";
import {
  isPicksSnapshotId, parsePicksBody, PICKS_BODY_MAX_BYTES, PICKS_FIELDS, type PicksBody, type PicksField, type PicksParsed, type PicksProblem,
} from "../../src/motion/picks-body.ts";

export { NOTE_MAX, PICK_ROLES, PICK_SOURCES, isBadNote } from "../../src/motion/picks-body.ts";
export type { BodyPick, BodyRating, PickRole, PickSource, PicksBody, PicksField, PicksProblem } from "../../src/motion/picks-body.ts";

/** The largest request body the route reads, in bytes (413 beyond it, before it is buffered or parsed). */
export const MAX_BODY = PICKS_BODY_MAX_BYTES;

/** The body's shape, or the first field it breaks (the same rule the route and the CLI apply). */
export function parseMotionPicksBody(body: unknown): PicksParsed {
  return parsePicksBody(body);
}

/** True when `v` is a field name a refusal may carry (the route forwards only these). */
export function isPicksField(v: unknown): v is PicksField {
  return typeof v === "string" && (PICKS_FIELDS as readonly string[]).includes(v);
}

export interface PicksCall {
  pair: CommandPair;
  options: CliOptions;
  positionals: string[];
  /** The body, re-serialised from the parsed value: only the checked keys reach the CLI. */
  stdin: string;
}

/** `motion picks --json -- <snapshot id>` with the body on stdin. */
export function picksCall(body: PicksBody): PicksCall {
  if (!isPicksSnapshotId(body.run)) throw new Error("not a snapshot id");
  return { pair: ["motion", "picks"], options: {}, positionals: [body.run], stdin: JSON.stringify(body) };
}

/** What a successful save answers: the files written and the date the CLI stamped. */
export interface PicksSaved {
  written: ("motion-picks.json" | "house-defaults.yaml")[];
  date: string;
}

/** The route's answer body. Errors carry only a code and, for a refusal, the field: never the CLI's message. */
export type PicksAnswer =
  | { ok: true; data: PicksSaved }
  | { ok: false; error: { code: string }; field?: PicksField }
  /** A partial save: motion-picks.json was written, house-defaults.yaml was not. */
  | { ok: false; error: { code: string }; field: "house-defaults.yaml"; written: ["motion-picks.json"] };

/** True when a route answer is a partial save (motion-picks.json written, house-defaults.yaml not). */
export function isPartialSave(v: unknown): boolean {
  if (typeof v !== "object" || v === null) return false;
  const a = v as { ok?: unknown; field?: unknown; written?: unknown };
  return a.ok === false && a.field === "house-defaults.yaml" && Array.isArray(a.written) && a.written.length === 1 && a.written[0] === "motion-picks.json";
}

const FILE_FIELDS: readonly PicksField[] = ["motion-picks.json", "house-defaults.yaml"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isSaved(v: unknown): v is PicksSaved {
  if (typeof v !== "object" || v === null) return false;
  const d = v as { written?: unknown; date?: unknown };
  const w = JSON.stringify(d.written);
  return (w === '["motion-picks.json"]' || w === '["motion-picks.json","house-defaults.yaml"]') && typeof d.date === "string" && DATE_RE.test(d.date);
}

/**
 * The route's status and body for the CLI's envelope (see the route's header). Only the code, an allowlisted field and,
 * for a partial save, the exact written list are carried over: never the CLI's message, stderr or a path.
 */
export function picksAnswer(env: { ok: boolean; data?: unknown; error?: { code?: unknown; message?: unknown }; field?: unknown; written?: unknown }): { status: number; body: PicksAnswer } {
  if (env.ok && isSaved(env.data)) return { status: 200, body: { ok: true, data: { written: env.data.written, date: env.data.date } } };
  const code = env.ok ? "internal" : env.error?.code;
  const field = isPicksField(env.field) ? env.field : undefined;
  if (isPartialSave(env)) {
    const c = code === "invalid-config" ? "invalid-config" : "internal";
    return { status: c === "invalid-config" ? 409 : 500, body: { ok: false, error: { code: c }, field: "house-defaults.yaml", written: ["motion-picks.json"] } };
  }
  if (code === "not-found") return { status: 404, body: { ok: false, error: { code: "not-found" } } };
  if (code === "invalid-config" && field && FILE_FIELDS.includes(field)) return { status: 409, body: { ok: false, error: { code: "invalid-config" }, field } };
  if (code === "invalid-config") return { status: 400, body: { ok: false, error: { code: "invalid-config" }, ...(field ? { field } : {}) } };
  return { status: 500, body: { ok: false, error: { code: "internal" } } };
}

export type { PicksProblem as MotionPicksProblem };
