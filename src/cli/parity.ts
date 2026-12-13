// `ariadne parity`: does a branch still have every feature? `scan` reads an app's source, `register`
// gives each feature a permanent id, `check` finds each one again after a refactor. Reads files only:
// no browser, no lock, no network, no model. docs/parity.md.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { liveReport } from '../parity/live.ts';
import { INVENTORY_VERSION, REGISTER_VERSION, type Decision, type FeatureMap, type Inventory, type Register } from '../parity/model.ts';
import { checkParity, emptyRegister, readDecisions, updateRegister } from '../parity/register.ts';
import { headline, parityMarkdown } from '../parity/report.ts';
import { scan } from '../parity/scan.ts';
import { readGraphJson, writeFileAtomic } from '../store.ts';
import { graphPaths } from './run-paths.ts';

export const PARITY_USAGE = `  ariadne parity scan --src <checkout> [--app <dir>] [--assume <switch=true|false>...] --out <inventory.json>
  ariadne parity register (--src <checkout> [--app <dir>] | --inventory <file>) --out <register.json> [--name N] [--map <groups.json>]
                (a new register; when --out exists, brings it up to the scan and keeps every id that still matches.
                 Refused while a feature is gone without a sign-off: --decisions <file>)
  ariadne parity check --register <register.json> (--src <checkout> [--app <dir>] | --inventory <file>) [--decisions <file>]
                [--approvers a,b] [--strict] [--run <runDir>...] [--baseline-run <runDir>...] [--md <file>] [--json <file>] [--title T]
                [--assume <switch=true|false>...]
                (Next.js App Router apps; each feature must be found, found elsewhere, or signed off in --decisions.
                 exit 1 when one is gone unexplained: docs/parity.md)`;

function readJson<T>(file: string, version?: number): T {
  let data: T & { version?: number };
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`${file}: ${(e as Error).message}`);
  }
  if (version !== undefined && data.version !== version) throw new Error(`${file}: version ${data.version}, this ariadne reads version ${version}; make it again`);
  return data;
}

function write(file: string, text: string): void {
  mkdirSync(dirname(resolve(file)), { recursive: true });
  writeFileAtomic(resolve(file), text);
}

/** One feature per line: a register is meant to be committed and reviewed as a diff. */
function registerJson(r: Register): string {
  const { features, ...head } = r;
  const sorted = [...features].sort((a, b) => (a.id < b.id ? -1 : 1));
  return `${JSON.stringify(head, null, 1).slice(0, -2)},\n "features": [\n${sorted.map((f) => JSON.stringify(f)).join(',\n')}\n]}\n`;
}

/** Exit codes: 0 written, or every feature accounted for; 1 a feature is gone unexplained; 2 usage. */
export function parityCommand(argv: string[]): number {
  const [sub, ...rest] = argv;
  const usage = (why?: string): number => {
    if (why) console.error(why);
    console.error(`Usage:\n${PARITY_USAGE}`);
    return 2;
  };
  if (sub !== 'scan' && sub !== 'register' && sub !== 'check') return usage();
  const { values: v } = parseArgs({
    args: rest,
    options: {
      src: { type: 'string' }, assume: { type: 'string', multiple: true }, app: { type: 'string' }, inventory: { type: 'string' }, out: { type: 'string' }, name: { type: 'string' }, map: { type: 'string' },
      register: { type: 'string' }, decisions: { type: 'string' }, approvers: { type: 'string' }, strict: { type: 'boolean', default: false },
      run: { type: 'string', multiple: true }, 'baseline-run': { type: 'string', multiple: true }, md: { type: 'string' }, json: { type: 'string' }, title: { type: 'string' },
    },
  });
  const assume: Record<string, boolean> = {};
  for (const a of v.assume ?? []) {
    const [, name, value] = /^([\w$]+)=(true|false)$/.exec(a) ?? [];
    if (!name) return usage(`parity ${sub}: --assume ${a}: expected <switch>=true or <switch>=false`);
    assume[name] = value === 'true';
  }
  if (v.assume && (sub === 'register' || v.inventory)) return usage(`parity ${sub}: --assume is for scan --src and check --src`);
  if (!v.src && !v.inventory) return usage(`parity ${sub}: --src is required`);
  const reg = sub === 'check' && v.register ? readJson<Register>(v.register, REGISTER_VERSION) : null;
  const old = sub === 'register' && v.out && existsSync(v.out) ? readJson<Register>(v.out, REGISTER_VERSION) : null;
  const inv = v.inventory ? readJson<Inventory>(v.inventory, INVENTORY_VERSION) : scan(v.src!, { app: v.app ?? reg?.app ?? old?.app, assume });
  let decisions: Decision[] = [];
  try {
    if (v.decisions) decisions = readDecisions(readJson(v.decisions));
  } catch (e) {
    console.error((e as Error).message);
    return 2;
  }
  const approvers = v.approvers?.split(',').map((s) => s.trim()).filter(Boolean);

  if (sub === 'scan') {
    if (!v.out) return usage('parity scan: --out is required');
    write(v.out, `${JSON.stringify(inv)}\n`);
    console.error(`${inv.items.length} features on ${inv.stats.pages} pages, from ${inv.stats.liveFiles} files some page reaches (${inv.stats.deadFiles.length} files with controls that none does)`);
    if (inv.stats.unresolved.length) console.error(`${inv.stats.unresolved.length} imports could not be followed; what is behind them is not in the inventory: ${inv.stats.unresolved.slice(0, 5).join(', ')}`);
    return 0;
  }
  if (sub === 'register') {
    if (!v.out) return usage('parity register: --out is required');
    if (old) {
      const c = checkParity(old, inv, { decisions, approvers });
      if (!c.passed) {
        console.error(`${headline(c)}\nparity register: ${v.out} was left as it is; run parity check for the list`);
        return 1;
      }
    }
    const next = updateRegister(old ?? emptyRegister(v.name ?? basename(resolve(v.src ?? v.inventory!)), inv.app), inv, v.map ? readJson<FeatureMap>(v.map) : null);
    write(v.out, registerJson(v.name ? { ...next, name: v.name } : next));
    console.error(`${next.features.length} features registered at ${next.commit?.slice(0, 12) ?? 'no commit'}`);
    return 0;
  }
  if (!reg) return usage('parity check: --register is required');
  const c = checkParity(reg, inv, { decisions, approvers, strict: v.strict });
  const graphs = (dirs: string[] | undefined) => (dirs ?? []).map((d) => readGraphJson(graphPaths(d)[0]));
  const live = v.run ? liveReport(c, inv.items.filter((i) => i.kind === 'page'), (i) => inv.routeSets[i.routes], graphs(v.run), graphs(v['baseline-run'])) : undefined;
  const md = parityMarkdown(c, { title: v.title, live });
  if (v.md) write(v.md, md);
  else process.stdout.write(md);
  if (v.json) write(v.json, `${JSON.stringify({ ...c, live })}\n`);
  console.error(headline(c));
  return c.passed ? 0 : 1;
}
