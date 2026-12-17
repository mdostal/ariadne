// The Suggestions panel's request rules, words and client call (ui-suggestions-panel; G1 brief item 11).
// Pure: no node imports and no read-library import, so the client list, the route and the root node test
// (test/ui-flows-argv.test.ts) share it.
//
// POST /api/flows takes exactly {action, setId, id} plus an optional priority. Validation mirrors the CLI
// (src/cli/flows.ts: SUGGESTION_ID_RE, MAX_ACCEPT_PRIORITY, isSetId) and runs in the route before any
// spawn (R15, SEC MOD-2); the CLI checks everything again, as the trust boundary. The argv is built only
// by buildArgv() in ui/lib/ariadne.ts from the (pair, options, positionals) flowsCall() returns:
//   accept: ['flows','accept','--set=<setId>', ('--priority=<n>',) '--json','--','<id>']
//   reject: ['flows','reject','--set=<setId>','--json','--','<id>']
// so a negative priority stays inside its own `--priority=-3` token and the id can never be an option.
// `flows export`, `flows rename` and `flows list` are never built here: the schema allows only accept and
// reject, ALLOWED_COMMANDS holds only those two pairs, and the CLI refuses export and rename for
// ARIADNE_CALLER=ui.
import type { JobErrorCode } from "../../src/jobs.ts";
import type { CliOptions, CommandPair } from "./ariadne.ts";
import { ERROR_TEXT } from "./job-messages";

/** A suggestion id: SUGGESTION_ID_RE in src/crawl/overlay.ts (16 lower-case hex). */
export const SUGGESTION_ID_RE = /^[0-9a-f]{16}$/;
/** A crawl set id: SET_ID_RE in src/read/validate.ts (the test asserts they are the same). */
export const SET_ID_RE = /^[a-z0-9][a-z0-9-]{0,140}-set-\d{8}T\d{6}Z$/;
/** MAX_ACCEPT_PRIORITY in src/crawl/overlay.ts: an accept's priority is an integer in [-100, 100]. */
export const MAX_PRIORITY = 100;
/**
 * The largest request body the route accepts, in bytes: beyond it the answer is 413 and nothing is spawned
 * (readCappedJson in ./request-body.ts, which says what the cap does not limit).
 */
export const MAX_BODY = 4096;
/** New suggestions shown before "Show all (n)" (design decision: read-side display cap, R12). */
export const NEW_SHOWN = 25;

export type FlowsAction = "accept" | "reject";
export type FlowsField = "body" | "action" | "setId" | "id" | "priority";

export interface FlowsInput {
  action: FlowsAction;
  setId: string;
  id: string;
  priority: number | null;
}

type Parsed<T> = { ok: true; value: T } | { ok: false; field: FlowsField };

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function isSuggestionId(v: unknown): v is string {
  return typeof v === "string" && SUGGESTION_ID_RE.test(v);
}

/** An accept priority: an integer JSON number in [-100, 100]. */
export function isPriority(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && Math.abs(v) <= MAX_PRIORITY;
}

const KEYS = ["action", "setId", "id", "priority"];

/**
 * POST /api/flows: exactly {action, setId, id} and optionally priority. action is 'accept' or 'reject'
 * (export, rename, list and anything else: field action); setId has the crawl set id form (the route then
 * requires it to be a listed set); id is 16 lower-case hex; priority is absent, null or an integer in
 * [-100, 100], and only an accept may carry a non-null one. Every refusal names its field.
 */
export function parseFlowsBody(body: unknown): Parsed<FlowsInput> {
  if (!isPlainObject(body)) return { ok: false, field: "body" };
  const keys = Object.keys(body);
  if (keys.some((k) => !KEYS.includes(k)) || !["action", "setId", "id"].every((k) => keys.includes(k))) return { ok: false, field: "body" };
  const { action, setId, id } = body;
  if (action !== "accept" && action !== "reject") return { ok: false, field: "action" };
  if (typeof setId !== "string" || !SET_ID_RE.test(setId)) return { ok: false, field: "setId" };
  if (!isSuggestionId(id)) return { ok: false, field: "id" };
  const priority = body.priority === undefined ? null : body.priority;
  if (priority !== null && (action !== "accept" || !isPriority(priority))) return { ok: false, field: "priority" };
  return { ok: true, value: { action, setId, id, priority: priority === null ? null : priority === 0 ? 0 : priority } };
}

export interface CliCall {
  pair: CommandPair;
  options: CliOptions;
  positionals: string[];
}

/** The (pair, options, positionals) of one validated request: option order is argv order (buildArgv keeps it). */
export function flowsCall(input: FlowsInput): CliCall {
  if (input.action === "accept") {
    const options: CliOptions = { set: input.setId };
    if (input.priority !== null) options.priority = String(input.priority);
    return { pair: ["flows", "accept"], options, positionals: [input.id] };
  }
  return { pair: ["flows", "reject"], options: { set: input.setId }, positionals: [input.id] };
}

/** The C6 flow id an accepted suggestion gets: 'sugg-' + the first 8 hex of its id. */
export function suggestedFlowId(id: string): string {
  return `sugg-${id.slice(0, 8)}`;
}

// ---------- display ----------

/** One new suggestion as the client list shows it (built by the page from loadSuggestions; no read here). */
export interface SuggestionCard {
  id: string;
  name: string;
  score: number;
  viewports: string[];
  from: string;
  to: string;
  evidence: { rule: string; detail: string; stateId: string; href: string | null }[];
  featureId: string | null;
}

/** A feature heading: its label (the feature's name from features.json, else its id) and the Features view link. */
export interface FeatureHeading {
  label: string;
  href: string | null;
}

export interface AcceptedRow {
  id: string;
  name: string;
  flowId: string;
  flowHref: string | null;
  priority: number | null;
}

export interface RejectedRow {
  id: string;
  name: string;
  evidence: string;
  at: string;
}

/** The new cards grouped by featureId, groups ordered by their best-ranked card, cards in the given (read) order. */
export function groupByFeature<T extends { featureId: string | null }>(cards: readonly T[]): { featureId: string | null; cards: T[] }[] {
  const groups = new Map<string | null, T[]>();
  for (const c of cards) {
    const g = groups.get(c.featureId);
    if (g) g.push(c);
    else groups.set(c.featureId, [c]);
  }
  return [...groups.entries()].map(([featureId, list]) => ({ featureId, cards: list }));
}

type Pattern = string | { re?: unknown };
interface MatcherLike {
  route?: Pattern;
  title?: Pattern;
  heading?: Pattern;
  dialog?: Pattern;
  control?: { role?: string; name?: Pattern };
}

const patternText = (p: Pattern | undefined): string =>
  typeof p === "string" ? `"${p}"` : p && typeof p === "object" && typeof p.re === "string" ? `/${p.re}/` : '""';

/** A StateMatcher (C4) in words: 'route "/compose" and control button "Publish"'. Crawled text: render as text only. */
export function matcherWords(m: unknown): string {
  if (typeof m !== "object" || m === null) return "any state";
  const x = m as MatcherLike;
  const parts: string[] = [];
  if (x.route !== undefined) parts.push(`route ${patternText(x.route)}`);
  if (x.title !== undefined) parts.push(`title ${patternText(x.title)}`);
  if (x.heading !== undefined) parts.push(`heading ${patternText(x.heading)}`);
  if (x.dialog !== undefined) parts.push(`dialog ${patternText(x.dialog)}`);
  if (x.control !== undefined && typeof x.control === "object" && x.control !== null) {
    parts.push(`control ${typeof x.control.role === "string" ? `${x.control.role} ` : ""}${patternText(x.control.name)}`);
  }
  return parts.length === 0 ? "any state" : parts.join(" and ");
}

/** A priority as text: "priority 3", "priority −3" (U+2212, as the brief writes signs), "no priority". */
export function priorityText(p: number | null): string {
  if (p === null) return "no priority";
  return p < 0 ? `priority −${Math.abs(p)}` : `priority ${p}`;
}

/** A Priority field's text as a request value: '' is null, an integer in range is that number, anything else 'invalid'. */
export function parsePriorityField(t: string): number | null | "invalid" {
  const s = t.trim().replace(/^−/, "-");
  if (s === "") return null;
  if (!/^[+-]?\d{1,3}$/.test(s)) return "invalid";
  const n = Number(s);
  return Math.abs(n) <= MAX_PRIORITY ? (n === 0 ? 0 : n) : "invalid";
}

export const PRIORITY_FIELD_ERROR = `Priority must be a whole number from −${MAX_PRIORITY} to ${MAX_PRIORITY}.`;

/**
 * The designed text of a failed accept or reject (rule (f): a quick CLI write shows the code's title and
 * message next to the control; item 11 words not-found for a suggestion). Never the CLI's message or stderr.
 */
export const WRITE_ERROR_TEXT: Readonly<Record<JobErrorCode, { title: string; message: string }>> = {
  "not-found": { title: "Not found", message: "This suggestion no longer exists. Reload the page." },
  "invalid-config": {
    title: ERROR_TEXT["invalid-config"].title,
    message: "Ariadne refused this change. Nothing was saved. Reload the page and try again.",
  },
  "lock-held": {
    title: "Overlay busy",
    message: "Another change to this target's overlay was being saved at the same moment. Nothing was saved. Try again.",
  },
  running: { title: ERROR_TEXT.running.title, message: "Another change is in progress. Nothing was saved. Try again." },
  "stale-graph": { title: ERROR_TEXT.internal.title, message: "An unexpected error stopped this change. Nothing was saved." },
  cancelled: { title: ERROR_TEXT.internal.title, message: "An unexpected error stopped this change. Nothing was saved." },
  crashed: { title: ERROR_TEXT.internal.title, message: "An unexpected error stopped this change. Nothing was saved." },
  "app-unreachable": { title: ERROR_TEXT.internal.title, message: "An unexpected error stopped this change. Nothing was saved." },
  "sign-in-failed": { title: ERROR_TEXT.internal.title, message: "An unexpected error stopped this change. Nothing was saved." },
  internal: { title: ERROR_TEXT.internal.title, message: "An unexpected error stopped this change. Nothing was saved." },
};

const ERROR_CODES = new Set(Object.keys(WRITE_ERROR_TEXT));

export type FlowsResult = { ok: true } | { ok: false; code: JobErrorCode; field: FlowsField | null };

/** The browser side of POST /api/flows: one same-origin JSON POST, the answer reduced to ok or a designed code. */
export async function postFlows(body: { action: FlowsAction; setId: string; id: string; priority: number | null }): Promise<FlowsResult> {
  try {
    const res = await fetch("/api/flows", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body.priority === null ? { action: body.action, setId: body.setId, id: body.id } : body),
    });
    const answer = (await res.json().catch(() => null)) as { ok?: unknown; error?: { code?: unknown }; field?: unknown } | null;
    if (res.ok && answer?.ok === true) return { ok: true };
    const code = typeof answer?.error?.code === "string" && ERROR_CODES.has(answer.error.code) ? (answer.error.code as JobErrorCode) : "internal";
    const field = (["body", "action", "setId", "id", "priority"] as const).find((f) => f === answer?.field) ?? null;
    return { ok: false, code, field };
  } catch {
    return { ok: false, code: "internal", field: null };
  }
}
