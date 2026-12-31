// The body of a motion-picks save (story motion-offer-page): what POST /api/motion/picks takes and what
// `ariadne motion picks --json -- <snapshot id>` reads from stdin. Pure (no imports, no I/O), so the offer page's
// client code, the route (ui/lib/motion-picks.ts) and the CLI apply the same shape rules. It checks shape only; the CLI
// then checks every id against the pinned catalogue and the run's motion-offer.json, fills the budget label and the
// date, and passes the whole file through parseMotionPicks (src/motion/picks.ts) before anything is written.
//
//   { "run": "<snapshot id>", "pickedBy": "owner" | "client" | "user" | "team",
//     "picks":   [{ "kind", "option", "source": "public" | "private", "myDefault": boolean, "note": string | null,
//                   "outsideBudget"?: boolean, "trips"?: string[] }],      (optional: must then match the label)
//     "ratings": [{ "kind", "option", "rating": 1..5 }] }
//
// A refusal names one field (PicksProblem.field), and for a pick or rating its kind, option and index, so the page
// can mark the control. It never carries the refused text. The CLI's envelope and the route's answer carry the same
// place as `list`, `pick` and `kind` (PicksAt, picksAtOf): all three or none.

/** The largest body the route parses (413 past it, before any spawn). */
export const PICKS_BODY_MAX_BYTES = 256 * 1024;
/** The most a body may hold: one pick per catalogue kind, and ratings well past any offer. */
export const PICKS_MAX = 64;
export const RATINGS_MAX = 4000;
/** Q7's limits and id rules (PICK_NOTE_MAX, MOTION_ID_RE, MOTION_PICK_ROLES and the snapshot id rule). */
export const NOTE_MAX = 300;
export const PICK_ID_RE = /^[a-z0-9][a-z0-9-]{0,80}$/;
export const PICK_ROLES = ['owner', 'client', 'user', 'team'] as const;
export const PICK_SOURCES = ['public', 'private'] as const;
const SNAPSHOT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/;
/** Control, format and line or paragraph separator characters: a note is one plain line. */
const FORBIDDEN_RE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const LONE_SURROGATE_RE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

export type PickRole = (typeof PICK_ROLES)[number];
export type PickSource = (typeof PICK_SOURCES)[number];

/** The fields a refusal can name. The two file names are the CLI's: an existing file it will not replace. */
export const PICKS_FIELDS = [
  'body', 'run', 'pickedBy', 'picks', 'kind', 'option', 'source', 'myDefault', 'note', 'rating', 'motion-picks.json', 'house-defaults.yaml',
] as const;
export type PicksField = (typeof PICKS_FIELDS)[number];

export interface PicksProblem {
  field: PicksField;
  /** Where: picks[index] or ratings[index], with its kind and option when they are ids. */
  in?: 'picks' | 'ratings';
  index?: number;
  kind?: string;
  option?: string;
}

/**
 * Where a refusal is, when it concerns one pick or rating: `list` and `pick` (the index into the body's picks[] or
 * ratings[]) and that entry's `kind` id. A refusal of the whole body (run, pickedBy, body, a file) has none.
 */
export interface PicksAt {
  list: 'picks' | 'ratings';
  pick: number;
  kind: string;
}

/** A refusal reason beyond the field (house-defaults.yaml only): the save would grow it past its size limits. */
export const PICKS_REASONS = ['too-large'] as const;
export type PicksReason = (typeof PICKS_REASONS)[number];

/** The PicksAt of a parse problem, or null when it does not name one entry with a kind id. */
export function picksAtOf(p: PicksProblem): PicksAt | null {
  return p.in !== undefined && p.index !== undefined && p.kind !== undefined ? { list: p.in, pick: p.index, kind: p.kind } : null;
}

/**
 * `at` when it names an entry of `body` (an integer index within that list, whose kind is `at.kind`), else null: the
 * route forwards only a place it has checked against the body it sent.
 */
export function checkedAt(at: { list?: unknown; pick?: unknown; kind?: unknown }, body: { picks: readonly { kind: string }[]; ratings: readonly { kind: string }[] }): PicksAt | null {
  if (at.list !== 'picks' && at.list !== 'ratings') return null;
  const entries = at.list === 'picks' ? body.picks : body.ratings;
  const i = at.pick;
  if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= entries.length) return null;
  if (typeof at.kind !== 'string' || entries[i].kind !== at.kind) return null;
  return { list: at.list, pick: i, kind: at.kind };
}

export interface BodyPick {
  kind: string;
  option: string;
  source: PickSource;
  myDefault: boolean;
  note: string | null;
  outsideBudget?: boolean;
  trips?: string[];
}

export interface BodyRating {
  kind: string;
  option: string;
  rating: number;
}

export interface PicksBody {
  run: string;
  pickedBy: PickRole;
  picks: BodyPick[];
  ratings: BodyRating[];
}

export type PicksParsed = { ok: true; value: PicksBody } | { ok: false; problem: PicksProblem };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const keysIn = (o: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []) =>
  required.every((k) => Object.hasOwn(o, k)) && Object.keys(o).every((k) => required.includes(k) || optional.includes(k));

export const isPickId = (v: unknown): v is string => typeof v === 'string' && PICK_ID_RE.test(v);
export const isPicksSnapshotId = (v: unknown): v is string => typeof v === 'string' && SNAPSHOT_RE.test(v) && !v.includes('..');

/** True when a note is refused: null is no note; a string must be 1..300 characters, not blank, one plain line. */
export function isBadNote(v: unknown): boolean {
  if (v === null) return false;
  if (typeof v !== 'string' || v.trim() === '' || [...v].length > NOTE_MAX) return true;
  return LONE_SURROGATE_RE.test(v) || FORBIDDEN_RE.test(v);
}

/** The body's shape, or the first field it breaks. */
export function parsePicksBody(body: unknown): PicksParsed {
  const no = (problem: PicksProblem): PicksParsed => ({ ok: false, problem });
  if (!isObj(body) || !keysIn(body, ['run', 'pickedBy', 'picks', 'ratings'])) return no({ field: 'body' });
  if (!isPicksSnapshotId(body.run)) return no({ field: 'run' });
  if (typeof body.pickedBy !== 'string' || !(PICK_ROLES as readonly string[]).includes(body.pickedBy)) return no({ field: 'pickedBy' });
  if (!Array.isArray(body.picks) || body.picks.length > PICKS_MAX) return no({ field: 'picks' });
  if (!Array.isArray(body.ratings) || body.ratings.length > RATINGS_MAX) return no({ field: 'rating' });

  const picks: BodyPick[] = [];
  const pickedKinds = new Set<string>();
  for (const [index, p] of (body.picks as unknown[]).entries()) {
    const at = (field: PicksField): PicksParsed => no({ field, in: 'picks', index, ...(isObj(p) && isPickId(p.kind) ? { kind: p.kind } : {}), ...(isObj(p) && isPickId(p.option) ? { option: p.option } : {}) });
    if (!isObj(p) || !keysIn(p, ['kind', 'option', 'source', 'myDefault', 'note'], ['outsideBudget', 'trips'])) return at('body');
    if (!isPickId(p.kind)) return at('kind');
    if (!isPickId(p.option)) return at('option');
    if (typeof p.source !== 'string' || !(PICK_SOURCES as readonly string[]).includes(p.source)) return at('source');
    if (typeof p.myDefault !== 'boolean') return at('myDefault');
    if (isBadNote(p.note)) return at('note');
    if (p.outsideBudget !== undefined && typeof p.outsideBudget !== 'boolean') return at('picks');
    if (p.trips !== undefined && !(Array.isArray(p.trips) && p.trips.length <= 20 && p.trips.every(isPickId))) return at('picks');
    if (pickedKinds.has(p.kind)) return at('picks');
    pickedKinds.add(p.kind);
    picks.push({
      kind: p.kind, option: p.option, source: p.source as PickSource, myDefault: p.myDefault, note: p.note as string | null,
      ...(p.outsideBudget !== undefined ? { outsideBudget: p.outsideBudget } : {}), ...(p.trips !== undefined ? { trips: [...(p.trips as string[])] } : {}),
    });
  }

  const ratings: BodyRating[] = [];
  const rated = new Set<string>();
  for (const [index, r] of (body.ratings as unknown[]).entries()) {
    const at = (field: PicksField): PicksParsed => no({ field, in: 'ratings', index, ...(isObj(r) && isPickId(r.kind) ? { kind: r.kind } : {}), ...(isObj(r) && isPickId(r.option) ? { option: r.option } : {}) });
    if (!isObj(r) || !keysIn(r, ['kind', 'option', 'rating'])) return at('body');
    if (!isPickId(r.kind)) return at('kind');
    if (!isPickId(r.option)) return at('option');
    if (typeof r.rating !== 'number' || !Number.isInteger(r.rating) || r.rating < 1 || r.rating > 5) return at('rating');
    const key = `${r.kind} ${r.option}`;
    if (rated.has(key)) return at('rating');
    rated.add(key);
    ratings.push({ kind: r.kind, option: r.option, rating: r.rating });
  }
  return { ok: true, value: { run: body.run, pickedBy: body.pickedBy as PickRole, picks, ratings } };
}
