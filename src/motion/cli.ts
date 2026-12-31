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
// `ariadne motion` is D22's verb for the motion pass too; until that lands, any subcommand but `offer` is a usage error.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { Graph } from '../model.ts';
import { ariadneHome } from '../paths.ts';
import { parseGraphJson } from '../read/graph-json.ts';
import { signInAddress } from '../quality/findings.ts';
import { membersOf } from '../quality/cli.ts';
import { primaryThreshold } from '../judge/cta-primary.ts';
import { findCheckout, loadMotion, readPin, type Checkout } from '../judge/dostal-tools.ts';
import { readJudgeBeside, readJsonBeside, readMeasuresBeside } from '../judge/read.ts';
import { failReason, JUDGE_FILE } from '../judge/tools-judge.ts';
import { MOTION_CATALOGUE_FETCH, pinnedCataloguePath, readMotionCatalogue, readMotionCataloguePin, type MotionCatalogue, type MotionCataloguePin } from './catalogue.ts';
import { readMotionFile } from './contract.ts';
import { readHouseDefaults, type HouseDefaults } from './house-defaults.ts';
import { buildOffer, MOTION_OFFER_FILE, MotionOfferError, motionOfferText, OfferRefused, PER_KIND_DEFAULT, PER_KIND_MAX, writeMotionOffer, type MotionOfferFile, type PrivateSource } from './offer.ts';
import { MOTION_ID_RE } from './picks.ts';
import { MOTION_USAGE } from './usage.ts';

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

/** `ariadne motion <subcommand>`: only `offer` today. */
export async function motionCommand(argv: string[], deps: OfferDeps = {}): Promise<number> {
  if (argv[0] === 'offer') return offerCommand(argv.slice(1), deps);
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
