// `ariadne judge <run-dir|set-dir|set-id>` (docs/judge.md): the UI-judge pass that runs dostal-tools on a stored
// crawl and writes tools-judge.json (contract J1) beside graph.json in each member run folder.
// - compliance: dostal-tools prelaunch-compliance-check --format result-v1 on the site (the crawl's start URL
//   origin unless --compliance-url): headless Chromium on this host, read only, signed out. Once per invocation,
//   shared by every member.
// - motion: @dostal/motion-transitions detectors over each member's stored graph (no browser, no network).
// - cta: dostal-tools' CTA check in graph mode on each member's own graph.json (no browser, no network, never a
//   URL), with --primary built from that member's contrast.json when it has UI-law samples. Any failure of the tool
//   is recorded in the part, and so is cta text the scrub cannot clean (ctaWritable); it never fails the command.
// All three come from the pinned dostal-tools checkout (configs/dostal-tools.json); nothing is copied into Ariadne.
// A missing checkout skips the part with its reason. Exit 0 when every member was written; 1 when one was refused
// (secret-shaped text left in a part other than cta; nothing written); 2 on a usage error.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { Graph } from '../model.ts';
import { writePrivateAtomic } from '../paths.ts';
import { parseGraphJson } from '../read/graph-json.ts';
import { signInAddress } from '../quality/findings.ts';
import { membersOf } from '../quality/cli.ts';
import { primaryEntries, primaryThreshold, withPrimaryFile } from './cta-primary.ts';
import { DostalToolsError, findCheckout, loadMotion, readPin, runCompliance, runCta, ToolUnavailable, type Checkout } from './dostal-tools.ts';
import { readJsonBeside, readMeasuresBeside } from './read.ts';
import { compliancePart, ctaPart, ctaWritable, failReason, JUDGE_FILE, JUDGE_KIND, judgeJson, JudgeRefused, motionPart, type CompliancePart, type CtaPart, type MotionPart, type ToolsJudgeFile } from './tools-judge.ts';
import { JUDGE_USAGE } from './usage.ts';

export { JUDGE_USAGE };

export interface JudgeDeps {
  /** Injected in tests: the compliance runner, the motion loader, the CTA runner and the checkout finder. */
  runCompliance?: typeof runCompliance;
  loadMotion?: typeof loadMotion;
  runCta?: typeof runCta;
  findCheckout?: typeof findCheckout;
}

/**
 * The cta part for one member: the tool on its graph.json, with a --primary file from its contrast.json (threshold
 * from its measures.json) while it runs. Exit 3 skips the part; every other failure is "failed" with a short,
 * scrubbed reason. The part never stops the command: the caller passes it through ctaWritable, so text the scrub cannot
 * clean fails the part, not the file.
 */
function ctaFor(run: typeof runCta, c: Checkout, runDir: string, g: Graph, address: string | null): CtaPart {
  try {
    const entries = primaryEntries(readJsonBeside(runDir, 'contrast.json'), primaryThreshold(readMeasuresBeside(runDir)));
    return withPrimaryFile(entries, (primary) => ctaPart(run(c, join(runDir, 'graph.json'), primary), g, address, [runDir, c.dir]));
  } catch (e) {
    if (e instanceof ToolUnavailable) return { status: 'skipped', reason: 'browser unavailable' };
    return { status: 'failed', reason: failReason((e as Error)?.message ?? String(e), address, [runDir, c.dir]) };
  }
}

function readGraph(runDir: string): Graph {
  const f = join(runDir, 'graph.json');
  if (!existsSync(f)) throw new JudgeRefused(`no graph.json in ${runDir}`);
  return parseGraphJson(readFileSync(f, 'utf8'));
}

function originOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? `${u.origin}/` : null;
  } catch {
    return null;
  }
}

export async function judgeCommand(argv: string[], deps: JudgeDeps = {}): Promise<number> {
  let values: Record<string, string | boolean | undefined>;
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        'compliance-url': { type: 'string' },
        profile: { type: 'string', default: '' },
        'no-compliance': { type: 'boolean', default: false },
        'no-motion': { type: 'boolean', default: false },
        'no-cta': { type: 'boolean', default: false },
        'no-browser': { type: 'boolean', default: false },
      },
    }));
  } catch (e) {
    console.error(`${(e as Error).message}\nUsage:\n${JUDGE_USAGE}`);
    return 2;
  }
  if (positionals.length !== 1) {
    console.error(`Usage:\n${JUDGE_USAGE}`);
    return 2;
  }
  const find = deps.findCheckout ?? findCheckout;
  const comply = deps.runCompliance ?? runCompliance;
  const load = deps.loadMotion ?? loadMotion;
  const cta = deps.runCta ?? runCta;
  const profile = String(values.profile ?? '').split(',').map((s) => s.trim()).filter(Boolean);

  let runDirs: string[];
  let graphs: Graph[];
  try {
    const m = membersOf(positionals[0]);
    for (const s of m.skipped) console.error(`skipped ${s}`);
    if (m.runDirs.length === 0) throw new JudgeRefused(`no member of crawl set ${m.setId} has a graph.json yet`);
    runDirs = m.runDirs;
    graphs = runDirs.map(readGraph);
  } catch (e) {
    console.error(`judge refused: ${(e as Error).message}`);
    return 1;
  }

  let checkout: Checkout | null = null;
  let missing = '';
  try {
    const c = find(readPin());
    if ('missing' in c) missing = c.missing;
    else checkout = c;
  } catch (e) {
    missing = (e as Error).message;
  }
  if (checkout && !checkout.pinned) console.error(`warning: dostal-tools checkout is at ${checkout.head ?? 'an unknown commit'}, not the pinned ${checkout.pin.ref}`);

  // Compliance: once, for the site, shared by every member.
  const address = signInAddress(graphs[0]);
  let compliance: CompliancePart;
  if (values['no-compliance']) compliance = { status: 'skipped', reason: '--no-compliance' };
  else if (!checkout) compliance = { status: 'skipped', reason: missing };
  else {
    const url = typeof values['compliance-url'] === 'string' ? values['compliance-url'] : originOf(graphs[0].snapshot.startUrl);
    if (!url) compliance = { status: 'skipped', reason: 'the crawl has no http(s) start URL; pass --compliance-url' };
    else {
      try {
        compliance = compliancePart(comply(checkout, url, profile, { noBrowser: Boolean(values['no-browser']) }), url, address);
      } catch (e) {
        if (!(e instanceof DostalToolsError) && !(e instanceof JudgeRefused)) throw e;
        compliance = { status: 'failed', reason: e.message.slice(0, 300) };
      }
    }
  }

  let motion: Awaited<ReturnType<typeof load>> | null = null;
  let motionSkip: MotionPart | null = null;
  if (values['no-motion']) motionSkip = { status: 'skipped', reason: '--no-motion' };
  else if (!checkout) motionSkip = { status: 'skipped', reason: missing };
  else {
    try {
      motion = await load(checkout);
    } catch (e) {
      motionSkip = { status: 'failed', reason: (e as Error).message.slice(0, 300) };
    }
  }

  let ctaSkip: CtaPart | null = null;
  if (values['no-cta']) ctaSkip = { status: 'skipped', reason: '--no-cta' };
  else if (!checkout) ctaSkip = { status: 'skipped', reason: missing };
  else if (!existsSync(join(checkout.dir, checkout.pin.cta))) ctaSkip = { status: 'skipped', reason: `${checkout.pin.cta} not found in the dostal-tools checkout (a commit before the CTA check)` };

  const out: { runDir: string; text: string; file: ToolsJudgeFile }[] = [];
  try {
    for (let i = 0; i < graphs.length; i++) {
      const g = graphs[i];
      const addr = signInAddress(g);
      const vp = g.snapshot.viewport;
      let mp: MotionPart;
      if (motionSkip) mp = motionSkip;
      else {
        try {
          mp = motionPart(motion!.auditMotion(motion!.fromAriadneGraph(g)) as never, g, addr, motion!.kinds);
        } catch (e) {
          if (e instanceof JudgeRefused) throw e;
          mp = { status: 'failed', reason: (e as Error).message.slice(0, 300) };
        }
      }
      const file: ToolsJudgeFile = {
        schema: 1, kind: JUDGE_KIND, run: g.snapshot.id, target: g.snapshot.target,
        member: { name: vp.name, width: vp.width, height: vp.height },
        dostal_tools: checkout ? { repo: checkout.pin.repo, ref: checkout.pin.ref, head: checkout.head, pinned: checkout.pinned } : null,
        compliance, motion: mp, cta: ctaWritable(ctaSkip ?? ctaFor(cta, checkout!, runDirs[i], g, addr), addr),
      };
      out.push({ runDir: runDirs[i], text: judgeJson(file, addr), file });
    }
  } catch (e) {
    if (e instanceof JudgeRefused) {
      console.error(`judge refused: ${e.message}`);
      return 1;
    }
    throw e;
  }
  for (const o of out) writePrivateAtomic(join(o.runDir, JUDGE_FILE), o.text);
  for (const o of out) {
    const c = o.file.compliance, m = o.file.motion, k = o.file.cta!;
    const cs = c.status === 'checked' ? `compliance: not found ${c.counts?.not_found ?? 0}, issues ${c.counts?.issues ?? 0}, needs a person ${c.counts?.needs_human ?? 0}` : `compliance ${c.status}`;
    const ms = m.status === 'checked' ? `motion options: ${m.ranked?.length ?? 0} on ${m.screens?.length ?? 0} states` : `motion ${m.status}`;
    const ks = k.status === 'checked' ? `calls to action: ${(k.screens ?? []).reduce((n, s) => n + s.actions.length, 0)} flagged on ${k.screens?.length ?? 0} states` : `cta ${k.status}`;
    console.log(`${o.file.run} (${o.file.member.name} ${o.file.member.width}x${o.file.member.height}): ${cs}; ${ms}; ${ks}; ${join(o.runDir, JUDGE_FILE)}`);
  }
  return 0;
}
