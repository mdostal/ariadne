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
export type PicksAnswer = { ok: true; data: PicksSaved } | { ok: false; error: { code: string }; field?: PicksField };

export type { PicksProblem as MotionPicksProblem };
