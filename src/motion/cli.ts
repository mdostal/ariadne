// `ariadne motion offer <run-dir|set-dir|set-id> [--kinds k1,k2] [--per-kind N]` (beta, D24; docs/motion-offer.md).
// For each member run: reads graph.json (and contrast.json, measures.json, tools-judge.json and motion.json when
// present), the pinned public catalogue (<ARIADNE_HOME>/deps/motion-catalogue/<commit>/..., scripts/motion-catalogue.sh)
// and the user's <ARIADNE_HOME>/scenarios/motion/house-defaults.yaml, and, when the judge's pinned dostal-tools
// checkout is there, the private transitions' ids, kinds and names. Writes motion-offer.json (Q8) beside graph.json.
// Read only otherwise, offline: no network, no browser, no crawl lock, no clock in the output, no preferences file.
// Exit 0 when every member was written; 1 on a refusal (no graph.json, no or a malformed catalogue or pin, a refused
// house-defaults.yaml, secret-shaped text left; every member is built and checked first, so nothing is written) or on
// a write that fails (the message names the file and the members already written); 2 on a usage error.
//
// `ariadne motion picks --json -- <snapshot id>` (beta, story motion-offer-page): the offer page's save, run by the UI's
// POST /api/motion/picks with the JSON body on stdin (D8 amended: stdin carries the body for this one verb; argv rules
// unchanged). Reads at most 1 MiB of stdin; the snapshot id resolves under the runs root (never a path). Checks the
// body's shape (src/motion/picks-body.ts), every kind and option against the pinned catalogue and the run's
// motion-offer.json (a pick is an option offered there, or a private entry listed there), fills the budget label from
// the catalogue (publicPick; a private pick is outsideBudget true, trips []) and the date from its own clock (local
// YYYY-MM-DD), and refuses to replace a motion-picks.json or house-defaults.yaml its reader refuses, and 'my default' on
// a private pick. Only then writes <run>/motion-picks.json (writeMotionPicks) and, for picks marked 'my default',
// <ARIADNE_HOME>/scenarios/motion/house-defaults.yaml (writeHouseDefaults: the option first for its kind, the rest
// kept). No lock: each write is atomic and the last save wins. Prints one envelope: { ok: true, data: { written, date } }
// or { ok: false, error: { code, message }, field, list?, pick?, kind?, reason? }, where the message names the field
// only, never stdin text, a note or a path; list, pick and kind say which pick or rating a refusal concerns (the index
// into the body's picks[] or ratings[] and that entry's kind), and reason 'too-large' says house-defaults.yaml would
// grow past its size limits. Exit 0 on a save, 1 on a refusal, 2 on a usage error (no --json, not exactly one id, an unknown option).
//
// `ariadne motion apply <motion-picks.json> --out <dir> [--map <kind>=<css>]...` and `ariadne motion apply --check <url>
// --patch <dir> [--run <dir>] [--json]` (beta, story motion-picks-apply): the patch for a person to apply, built from the
// picks, and the check of a build with the patch applied (src/motion/apply.ts, src/motion/apply-check.ts; docs/motion-offer.md
// "Applying picks").
//
// `ariadne motion` is D22's verb for the motion pass too; until that lands, any subcommand but `offer`, `picks` and
// `apply` is a usage error.
import { accessSync, constants, existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import type { Graph } from '../model.ts';
import { ariadneHome, ensurePrivateDir, PathEscapeError, runsRoot } from '../paths.ts';
import { printEnvelope, type JobErrorCode } from '../cli/json.ts';
import { resolveIn } from '../read/validate.ts';
import { parseGraphJson } from '../read/graph-json.ts';
import { signInAddress } from '../quality/findings.ts';
import { membersOf } from '../quality/cli.ts';
import { primaryThreshold } from '../judge/cta-primary.ts';
import { findCheckout, loadMotion, readPin, type Checkout } from '../judge/dostal-tools.ts';
import { readJudgeBeside, readJsonBeside, readMeasuresBeside } from '../judge/read.ts';
import { failReason, JUDGE_FILE } from '../judge/tools-judge.ts';
import { MOTION_CATALOGUE_FETCH, pinnedCataloguePath, readMotionCatalogue, readMotionCataloguePin, type MotionCatalogue, type MotionCataloguePin } from './catalogue.ts';
import { readMotionFile } from './contract.ts';
import { HOUSE_DEFAULTS_NAME, HouseDefaultsError, houseDefaultsPath, houseDefaultsText, readHouseDefaults, withHouseDefault, writeHouseDefaults, type HouseDefaults } from './house-defaults.ts';
import { buildOffer, MOTION_OFFER_FILE, MotionOfferError, motionOfferText, OfferRefused, PER_KIND_DEFAULT, PER_KIND_MAX, readMotionOffer, writeMotionOffer, type MotionOfferFile, type PrivateSource } from './offer.ts';
import {
  MOTION_ID_RE, MOTION_PICKS_FILE, MOTION_PICKS_KIND, MOTION_PICKS_SCHEMA, MotionPicksError, optionsFitting, parseMotionPicks, publicPick, readMotionPicks, writeMotionPicks,
  type MotionPick, type MotionPicksFile,
} from './picks.ts';
import { parsePicksBody, PICKS_FIELDS, picksAtOf, type PicksAt, type PicksField, type PicksReason } from './picks-body.ts';
import { MOTION_USAGE } from './usage.ts';
import { applyCommand, type ApplyDeps } from './apply.ts';
import { applyCheckCommand, type ApplyCheckDeps } from './apply-check.ts';

export { MOTION_USAGE };

export interface OfferDeps {
  /** Injected in tests, as JudgeDeps: the checkout finder (it runs git otherwise) and the motion loader. */
  findCheckout?: typeof findCheckout;
  loadMotion?: typeof loadMotion;
  /** The catalogue pin file (default configs/motion-catalogue.json). */
  cataloguePinFile?: string;
  /** The catalogue loader (default: the pinned folder under ARIADNE_HOME); null means not fetched. */
  loadCatalogue?: (pin: MotionCataloguePin) => MotionCatalogue | null;
}

class Refused extends Error {}

export interface PicksDeps {
  /** The catalogue pin file and loader, as for `offer`. */
  cataloguePinFile?: string;
  loadCatalogue?: (pin: MotionCataloguePin) => MotionCatalogue | null;
  /** The body (default: stdin, at most PICKS_STDIN_MAX bytes); 'too-large' past the cap. */
  readBody?: () => Promise<Buffer | 'too-large'>;
  /** Today, local, YYYY-MM-DD (default: the clock). */
  today?: () => string;
  /** The house-defaults writer (default writeHouseDefaults); tests make the second write fail. */
  writeDefaults?: (d: HouseDefaults, path: string) => void;
}

/** `ariadne motion <subcommand>`: `offer`, `picks` and `apply`. */
export async function motionCommand(argv: string[], deps: OfferDeps & PicksDeps & ApplyDeps & ApplyCheckDeps = {}): Promise<number> {
  if (argv[0] === 'offer') return offerCommand(argv.slice(1), deps);
  if (argv[0] === 'picks') return picksCommand(argv.slice(1), deps);
  if (argv[0] === 'apply') return applyCommand(argv.slice(1), { ...deps, check: (a) => applyCheckCommand(a, deps) });
  console.error(`Usage:\n${MOTION_USAGE}`);
  return 2;
}

function readGraph(runDir: string): Graph {
  const f = join(runDir, 'graph.json');
  if (!existsSync(f)) throw new Refused(`no graph.json in ${runDir}`);
  return parseGraphJson(readFileSync(f, 'utf8'));
}

/** Home folders a reason must not name: ARIADNE_HOME, the checkout folder override, the checkout (failReason adds HOME and TMPDIR). */
const homeRoots = (c: Checkout | null) => [ariadneHome(), process.env.ARIADNE_DOSTAL_TOOLS_DIR, c?.dir, homedir()];

/** The private entries, once for every member: from the checkout, or why there are none. */
async function privateSource(deps: OfferDeps): Promise<PrivateSource> {
  let checkout: Checkout | null = null;
  try {
    const c = (deps.findCheckout ?? findCheckout)(readPin());
    if ('missing' in c) return { status: 'skipped', reason: failReason(c.missing, null, homeRoots(null)) };
    checkout = c;
  } catch (e) {
    return { status: 'skipped', reason: failReason((e as Error).message, null, homeRoots(null)) };
  }
  if (!checkout.pinned) console.error(`warning: dostal-tools checkout is at ${checkout.head ?? 'an unknown commit'}, not the pinned ${checkout.pin.ref}`);
  try {
    const m = await (deps.loadMotion ?? loadMotion)(checkout);
    const names = m.names ?? {};
    // Only the package's own transitions are private; the motion-kit pieces it also lists are public (D24).
    const own = Array.isArray(m.privateIds) ? new Set(m.privateIds) : null;
    const entries = Object.entries(m.kinds ?? {})
      .filter(([id, kind]) => MOTION_ID_RE.test(id) && typeof kind === 'string' && (own === null || own.has(id)))
      .map(([id, kind]) => ({ id, kind, name: typeof names[id] === 'string' && names[id].trim() ? names[id] : null }));
    return { status: 'merged', pinned: checkout.pinned, entries };
  } catch (e) {
    return { status: 'failed', reason: failReason((e as Error)?.message ?? String(e), null, homeRoots(checkout)) };
  }
}

/** The member's printed line: detected kinds, ask-the-person kinds, the private status and the path written. */
function memberLine(f: MotionOfferFile, g: Graph, path: string): string {
  const ids = (p: (k: MotionOfferFile['kinds'][number]) => boolean) => f.kinds.filter(p).map((k) => k.kind);
  const list = (xs: string[]) => (xs.length ? xs.join(', ') : 'none');
  const spotted = f.kinds.flatMap((k) => k.private.map((e) => `${e.name ?? e.id} (${e.id}) in ${k.kind}, spotted here: ${e.spotted}`));
  const priv = f.private.status === 'merged' ? `private merged${spotted.length ? `: ${spotted.join('; ')}` : ''}` : `private ${f.private.status}`;
  const vp = g.snapshot.viewport;
  return `${f.run} (${vp.name} ${vp.width}x${vp.height}): motion offer (beta): detected ${list(ids((k) => k.status === 'detected'))}; `
    + `ask the person: ${list(ids((k) => k.status === 'ask-the-person'))}; not seen: ${list(ids((k) => k.status === 'not-seen'))}; `
    + `offered ${ids((k) => k.offered).length} kinds, ${f.perKind} per kind; ${priv}; ${path}`;
}

export async function offerCommand(argv: string[], deps: OfferDeps = {}): Promise<number> {
  let values: Record<string, string | boolean | undefined>;
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: argv, allowPositionals: true,
      options: { kinds: { type: 'string' }, 'per-kind': { type: 'string' } },
    }));
  } catch (e) {
    console.error(`${(e as Error).message}\nUsage:\n${MOTION_USAGE}`);
    return 2;
  }
  if (positionals.length !== 1) {
    console.error(`Usage:\n${MOTION_USAGE}`);
    return 2;
  }
  let perKind = PER_KIND_DEFAULT;
  if (values['per-kind'] !== undefined) {
    const v = String(values['per-kind']);
    perKind = /^\d+$/.test(v) ? Number(v) : NaN;
    if (!(perKind >= 1 && perKind <= PER_KIND_MAX)) {
      console.error(`--per-kind must be a whole number from 1 to ${PER_KIND_MAX}, not ${JSON.stringify(v)}\nUsage:\n${MOTION_USAGE}`);
      return 2;
    }
  }

  // The pinned catalogue: never fetched here.
  let pin: MotionCataloguePin;
  let catalogue: MotionCatalogue | null;
  try {
    pin = readMotionCataloguePin(deps.cataloguePinFile);
    catalogue = deps.loadCatalogue ? deps.loadCatalogue(pin) : readMotionCatalogue(pinnedCataloguePath(pin));
  } catch (e) {
    console.error(`motion offer refused: ${failReason((e as Error).message, null, homeRoots(null))}`);
    return 1;
  }
  if (!catalogue) {
    console.error(`motion offer refused: the pinned motion catalogue (${pin.tag}, ${pin.commit.slice(0, 7)}) is not fetched; run \`${MOTION_CATALOGUE_FETCH}\``);
    return 1;
  }
  const kindIds = catalogue.kinds.map((k) => k.id);

  let kinds: string[] | null = null;
  if (values.kinds !== undefined) {
    kinds = [...new Set(String(values.kinds).split(',').map((s) => s.trim()).filter(Boolean))];
    const unknown = kinds.filter((k) => !kindIds.includes(k));
    if (unknown.length || kinds.length === 0) {
      console.error(`--kinds: ${unknown.length ? `unknown kind id ${unknown.join(', ')}` : 'names no kind'}; the kinds are ${kindIds.join(', ')}`);
      return 2;
    }
  }

  let houseDefaults: HouseDefaults | null;
  let runDirs: string[];
  let graphs: Graph[];
  try {
    houseDefaults = readHouseDefaults();
    const m = membersOf(positionals[0]);
    for (const s of m.skipped) console.error(`skipped ${s}`);
    if (m.runDirs.length === 0) throw new Refused(`no member of crawl set ${m.setId} has a graph.json yet`);
    runDirs = m.runDirs;
    graphs = runDirs.map(readGraph);
  } catch (e) {
    console.error(`motion offer refused: ${(e as Error).message}`);
    return 1;
  }

  const priv = await privateSource(deps);
  if (priv.status !== 'merged') console.log(`private motion-transitions entries not offered: ${priv.reason}`);

  const out: { runDir: string; text: string; file: MotionOfferFile; g: Graph; notes: string[] }[] = [];
  const warned = new Set<string>();
  try {
    for (let i = 0; i < graphs.length; i++) {
      const g = graphs[i];
      const runDir = runDirs[i];
      const address = signInAddress(g);
      const judge = readJudgeBeside(runDir);
      let measured = false;
      try {
        measured = readMotionFile(runDir, g.snapshot.id) !== null;
      } catch (e) {
        console.error(`note: motion.json not used: ${failReason((e as Error).message, address, [runDir, ...homeRoots(null)])}`);
      }
      const { file, warnings, notes } = buildOffer({
        graph: g, contrast: readJsonBeside(runDir, 'contrast.json'), threshold: primaryThreshold(readMeasuresBeside(runDir)),
        judge, judgeMissing: judge ? null : existsSync(join(runDir, JUDGE_FILE)) ? 'refused' : 'absent',
        catalogue, pin, houseDefaults, measured, perKind, kinds, private: priv, address,
      });
      for (const w of warnings) if (!warned.has(w)) console.error(`warning: ${w}`), warned.add(w);
      out.push({ runDir, text: motionOfferText(file, catalogue, address), file, g, notes });
    }
  } catch (e) {
    if (!(e instanceof OfferRefused) && !(e instanceof MotionOfferError)) throw e;
    console.error(`motion offer refused: ${e.message}`);
    return 1;
  }
  // Every member was built and checked above; only now is anything written. A write can still fail (no space, no
  // permission): that is exit 1, naming the file and what was already written (each write is atomic, so no file is
  // ever half written).
  const written: string[] = [];
  for (const o of out) {
    const path = join(o.runDir, MOTION_OFFER_FILE);
    try {
      writeMotionOffer(o.runDir, o.text);
    } catch (e) {
      const why = failReason((e as Error).message, null, homeRoots(null));
      console.error(`motion offer failed: could not write ${path}: ${why}; ${written.length ? `already written: ${written.join(', ')}` : 'nothing written'}`);
      return 1;
    }
    written.push(path);
  }
  for (const o of out) {
    console.log(memberLine(o.file, o.g, join(o.runDir, MOTION_OFFER_FILE)));
    for (const n of o.notes) console.log(`note: ${n}`);
  }
  return 0;
}

// ---------- `ariadne motion picks --json -- <snapshot id>` (story motion-offer-page) ----------

/** The most stdin `motion picks` reads; more is refused with nothing written. */
export const PICKS_STDIN_MAX = 1024 * 1024;

/** Today on this machine's clock, local time, YYYY-MM-DD. */
export function localDate(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function readStdin(max: number = PICKS_STDIN_MAX): Promise<Buffer | 'too-large'> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const c of process.stdin) {
    const b = typeof c === 'string' ? Buffer.from(c) : (c as Buffer);
    total += b.length;
    if (total > max) {
      process.stdin.destroy();
      return 'too-large';
    }
    chunks.push(b);
  }
  return Buffer.concat(chunks);
}

/**
 * A refusal: its code, the field it names (never the refused text) and its exit code. `written` is set only for a
 * partial save: the files already written when a later write failed (the envelope carries it, so nobody is told
 * "nothing written" when something was).
 */
class PicksRefused extends Error {
  /** Which pick or rating the refusal concerns, when it concerns one. */
  at: PicksAt | null = null;
  /** A fixed reason beyond the field: 'too-large' for a house-defaults.yaml the save would grow past its limits. */
  reason: PicksReason | null = null;
  constructor(readonly code: JobErrorCode, message: string, readonly field: PicksField | null = null, readonly exit = 1, readonly written: string[] | null = null) {
    super(message);
  }
}

const refuse = (field: PicksField, what = 'is not valid', at: PicksAt | null = null): never => {
  const e = new PicksRefused('invalid-config', `motion picks refused: ${field} ${what}; nothing written`, field);
  e.at = at;
  throw e;
};

/**
 * The field a parseMotionPicks refusal names, and the index and list it names (its message is never shown: it may
 * quote the body).
 */
function fieldOfPicksError(message: string): { field: PicksField; list: 'picks' | 'ratings' | null; index: number | null } {
  const m = message.match(/: (picks|ratings)\[(\d+)\](?:\.(\w+))?/);
  const list = m ? (m[1] as 'picks' | 'ratings') : null;
  const index = m ? Number(m[2]) : null;
  const f = m?.[3];
  if (f === 'kind' || f === 'option' || f === 'source' || f === 'note' || f === 'myDefault' || f === 'pickedBy') return { field: f, list, index };
  if (f === 'rating' || list === 'ratings') return { field: 'rating', list, index };
  return { field: 'picks', list, index };
}

export async function picksCommand(argv: string[], deps: PicksDeps = {}): Promise<number> {
  const dashes = argv.indexOf('--');
  const json = (dashes < 0 ? argv : argv.slice(0, dashes)).includes('--json');
  const answer = (env: Parameters<typeof printEnvelope>[0] & { field?: PicksField; reason?: PicksReason } & Partial<PicksAt>, exit: number): number => {
    if (json) printEnvelope(env);
    else if (!env.ok) console.error(env.error?.message);
    return exit;
  };
  const failed = (e: PicksRefused) =>
    answer({
      ok: false, error: { code: e.code, message: e.message }, ...(e.field ? { field: e.field } : {}), ...(e.at ?? {}), ...(e.reason ? { reason: e.reason } : {}),
      ...(e.written ? { written: e.written } : {}),
    }, e.exit);
  let positionals: string[];
  try {
    ({ positionals } = parseArgs({ args: argv, allowPositionals: true, strict: true, options: { json: { type: 'boolean' } } }));
  } catch (e) {
    return failed(new PicksRefused('invalid-config', `${(e as Error).message}\nUsage:\n${MOTION_USAGE}`, null, 2));
  }
  if (!json || positionals.length !== 1) return failed(new PicksRefused('invalid-config', `motion picks takes --json and one snapshot id\nUsage:\n${MOTION_USAGE}`, null, 2));
  // The body comes on stdin, read to its end: at a terminal that would wait for ever, so a TTY is refused with the usage.
  if (!deps.readBody && process.stdin.isTTY) return failed(new PicksRefused('invalid-config', `motion picks reads the picks body (JSON) on stdin, not from a terminal\nUsage:\n${MOTION_USAGE}`, null, 2));
  try {
    const date = (deps.today ?? localDate)();
    return answer({ ok: true, data: await savePicks(positionals[0], deps, date) }, 0);
  } catch (e) {
    if (e instanceof PicksRefused) return failed(e);
    // Anything else is a write that failed (no space, no permission): named by file only, never by path.
    const msg = e instanceof Error ? e.message : String(e);
    return failed(new PicksRefused('internal', `motion picks failed: ${failReason(msg, null, homeRoots(null)).slice(0, 300)}`));
  }
}

async function savePicks(id: string, deps: PicksDeps, date: string): Promise<{ written: string[]; date: string }> {
  // The id only: a snapshot folder under the runs root (as `measure` takes it from the UI), never a path.
  const notFound = (what: string): never => {
    throw new PicksRefused('not-found', `motion picks: ${what}`);
  };
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/.test(id) || id.includes('..')) notFound('not a snapshot id');
  let runDir = '';
  try {
    runDir = resolveIn(runsRoot(), id);
  } catch (e) {
    if (e instanceof PathEscapeError) notFound('not a snapshot id');
    throw e;
  }
  let isRun = false;
  try {
    isRun = statSync(runDir).isDirectory();
  } catch {
    isRun = false;
  }
  if (!isRun) notFound(`no snapshot ${id}`);

  // The body: at most 1 MiB of UTF-8 JSON, then its shape.
  const raw = await (deps.readBody ?? readStdin)();
  if (raw === 'too-large') refuse('body', `is over ${PICKS_STDIN_MAX} bytes`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw as Buffer));
  } catch {
    refuse('body', 'is not UTF-8 JSON');
  }
  const shape = parsePicksBody(parsed);
  if (!shape.ok) refuse(shape.problem.field, undefined, picksAtOf(shape.problem));
  const body = (shape as Extract<typeof shape, { ok: true }>).value;
  if (body.run !== id) refuse('run', 'is not the snapshot id the save is for');

  // The pinned catalogue and the run's offer.
  let pin: MotionCataloguePin;
  let catalogue: MotionCatalogue | null;
  try {
    pin = readMotionCataloguePin(deps.cataloguePinFile);
    catalogue = deps.loadCatalogue ? deps.loadCatalogue(pin) : readMotionCatalogue(pinnedCataloguePath(pin));
  } catch {
    throw new PicksRefused('invalid-config', 'motion picks refused: the pinned motion catalogue cannot be read; nothing written');
  }
  if (!catalogue) notFound(`the pinned motion catalogue (${pin.commit.slice(0, 7)}) is not fetched; run \`${MOTION_CATALOGUE_FETCH}\``);
  const cat = catalogue as MotionCatalogue;
  let offer: MotionOfferFile | null;
  try {
    offer = readMotionOffer(runDir, cat, id);
  } catch {
    throw new PicksRefused('invalid-config', `motion picks refused: ${MOTION_OFFER_FILE} cannot be read; build it again with \`ariadne motion offer\`; nothing written`);
  }
  if (!offer) notFound(`no ${MOTION_OFFER_FILE} for ${id}; run \`ariadne motion offer\` first`);
  const off = offer as MotionOfferFile;
  if (off.catalogue.commit !== pin.commit) {
    throw new PicksRefused('invalid-config', `motion picks refused: ${MOTION_OFFER_FILE} was built from another catalogue commit; build it again; nothing written`);
  }

  // An existing motion-picks.json is replaced only when its reader takes it.
  try {
    readMotionPicks(runDir, cat, id);
  } catch {
    refuse(MOTION_PICKS_FILE, 'exists and cannot be read; it is not replaced');
  }

  const kindIds = new Set(cat.kinds.map((k) => k.id));
  const offered = (kind: string) => off.kinds.find((k) => k.kind === kind);
  const isPrivateEntry = (kind: string, option: string) => offered(kind)?.private.some((e) => e.id === option) ?? false;
  const isOfferedPublic = (kind: string, option: string) => offered(kind)?.options.some((o) => o.id === option) ?? false;

  const picks: MotionPick[] = body.picks.map((p, i) => {
    const at: PicksAt = { list: 'picks', pick: i, kind: p.kind };
    if (!kindIds.has(p.kind)) refuse('kind', 'is not a catalogue kind', at);
    const base = { kind: p.kind, option: p.option, myDefault: p.myDefault, note: p.note, pickedBy: body.pickedBy, date };
    let pick: MotionPick;
    if (p.source === 'public') {
      if (!isOfferedPublic(p.kind, p.option) || !optionsFitting(cat, p.kind).some((o) => o.id === p.option)) refuse('option', 'is not an option offered for its kind', at);
      pick = publicPick(cat, base);
    } else {
      if (!isPrivateEntry(p.kind, p.option) || cat.options.some((o) => o.id === p.option)) refuse('option', 'is not a private entry listed for its kind', at);
      if (p.myDefault) refuse('myDefault', 'cannot be set on a private pick (house defaults hold public catalogue options only)', at);
      pick = { ...base, source: 'private', outsideBudget: true, trips: [] };
    }
    // Budget fields the body sends must be the label's; the label is what is saved either way.
    if (p.outsideBudget !== undefined && p.outsideBudget !== pick.outsideBudget) refuse('picks', 'has outsideBudget that is not its budget label', at);
    if (p.trips !== undefined && JSON.stringify([...p.trips].sort()) !== JSON.stringify([...pick.trips].sort())) refuse('picks', 'has trips that are not its budget label', at);
    return pick;
  });
  for (const [i, r] of body.ratings.entries()) {
    const at: PicksAt = { list: 'ratings', pick: i, kind: r.kind };
    if (!kindIds.has(r.kind)) refuse('kind', 'is not a catalogue kind', at);
    if (!isOfferedPublic(r.kind, r.option) && !isPrivateEntry(r.kind, r.option)) refuse('option', 'is not an option offered for its kind', at);
  }

  const file: MotionPicksFile = { schema: MOTION_PICKS_SCHEMA, kind: MOTION_PICKS_KIND, run: id, catalogue: { commit: pin.commit }, picks, ratings: body.ratings };
  try {
    parseMotionPicks(JSON.stringify(file), MOTION_PICKS_FILE, cat, id);
  } catch (e) {
    if (e instanceof MotionPicksError) {
      // The file's picks and ratings are the body's, in the body's order: picks[i] names body.picks[i].
      const { field, list, index } = fieldOfPicksError(e.message);
      const entry = list !== null && index !== null ? (list === 'picks' ? body.picks : body.ratings)[index] : undefined;
      refuse(field, undefined, entry && list && index !== null ? { list, pick: index, kind: entry.kind } : null);
    }
    throw e;
  }

  // Every check for both files comes before either is written: the picks file's reader (above), the house defaults'
  // reader and limits, and both folders writable. Only a failure inside the second write itself (the file changed
  // between this read and the writer's own re-read, its read-back differs, no space) can leave one file written; that
  // is answered as a partial save naming what was written, never as "nothing written".
  const defaults = picks.filter((p) => p.myDefault);
  let next: HouseDefaults | null = null;
  if (defaults.length) {
    try {
      next = readHouseDefaults();
      for (const p of defaults) next = withHouseDefault(next, p.kind, p.option);
      houseDefaultsText(next as HouseDefaults);
    } catch (e) {
      if (e instanceof HouseDefaultsError && e.reason === 'too-large') {
        const tooLarge = new PicksRefused('invalid-config', `motion picks refused: ${HOUSE_DEFAULTS_NAME} would grow past its size limits; it is not replaced; nothing written`, HOUSE_DEFAULTS_NAME);
        tooLarge.reason = 'too-large';
        throw tooLarge;
      }
      if (e instanceof HouseDefaultsError) refuse(HOUSE_DEFAULTS_NAME, 'exists and cannot be read; it is not replaced');
      throw e;
    }
  }
  const writable = (dir: string, what: string) => {
    try {
      accessSync(dir, constants.W_OK);
    } catch {
      throw new PicksRefused('internal', `motion picks failed: ${what} cannot be written; nothing written`);
    }
  };
  writable(runDir, "the snapshot's folder");
  const defaultsPath = houseDefaultsPath();
  if (next) {
    try {
      ensurePrivateDir(dirname(defaultsPath));
    } catch {
      throw new PicksRefused('internal', `motion picks failed: the folder for ${HOUSE_DEFAULTS_NAME} cannot be made; nothing written`);
    }
    writable(dirname(defaultsPath), `the folder for ${HOUSE_DEFAULTS_NAME}`);
  }

  writeMotionPicks(runDir, file, cat);
  const written = [MOTION_PICKS_FILE];
  if (next) {
    try {
      (deps.writeDefaults ?? writeHouseDefaults)(next, defaultsPath);
    } catch (e) {
      const why = e instanceof HouseDefaultsError ? 'it changed or did not read back as written' : failReason(e instanceof Error ? e.message : String(e), null, homeRoots(null)).slice(0, 300);
      throw new PicksRefused(
        e instanceof HouseDefaultsError ? 'invalid-config' : 'internal',
        `motion picks: saved only in part: ${MOTION_PICKS_FILE} was written; ${HOUSE_DEFAULTS_NAME} was not (${why})`,
        HOUSE_DEFAULTS_NAME, 1, [...written],
      );
    }
    written.push(HOUSE_DEFAULTS_NAME);
  }
  return { written, date };
}

/** Every field a `motion picks` refusal can name (the route forwards only these). */
export const MOTION_PICKS_FIELDS: readonly PicksField[] = PICKS_FIELDS;
