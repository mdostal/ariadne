// `ariadne pages`: contrast and motion over every page of a repo's sites, as one saved report.
// The measuring is in src/pages/measure.ts; what counts as a finding is in src/pages/report.ts.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { ConfigError } from '../config.ts';
import { browserPid, closeBrowserBounded, launchChromium } from '../crawl/browser-process.ts';
import { loadPagesConfig, type PagesConfig, type PageSpec, type SiteSpec } from '../pages/config.ts';
import { measurePage, type MotionPreference, type PageRow, type Scheme } from '../pages/measure.ts';
import { buildReport, pageId, reportText, type PagesReport } from '../pages/report.ts';
import { serveFolder } from '../pages/static-server.ts';
import { stop, waitReady } from '../review/round.ts';

export const PAGES_USAGE = `  ariadne pages --config <pages.json> --out <dir> [--root <repo>] [--only <text>] [--widths 390,1280] [--jobs 2] [--notes <file.md>]
                measures contrast (light and dark) and motion on every page the config names and writes <out>/report.md and results.json
                a folder site is measured whole: every .html file in it; exit 1 when a finding is open (docs/pages.md)`;

const SCHEMES: Scheme[] = ['light', 'dark'];

function gitState(root: string): { commit: string | null; dirty: boolean } {
  const git = (...args: string[]) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  const head = git('rev-parse', 'HEAD');
  if (head.status !== 0) return { commit: null, dirty: false };
  return { commit: head.stdout.trim(), dirty: git('status', '--porcelain', '--untracked-files=no').stdout.trim() !== '' };
}

export async function runPages(config: PagesConfig, opts: { widths: number[]; jobs: number; only?: string; log: (s: string) => void }): Promise<PagesReport> {
  const git = gitState(config.root);
  const rows: PageRow[] = [];
  const children: ChildProcess[] = [];
  const closers: (() => Promise<void>)[] = [];
  const browser = await launchChromium({ headless: true, timeout: 60_000, args: ['--disable-gpu'], ...(process.env.ARIADNE_CHROMIUM ? { executablePath: process.env.ARIADNE_CHROMIUM } : {}) });
  const pid = await browserPid(browser);
  // Ending the run early ends the servers it started; the browser goes with the process.
  const ended = (code: number) => () => { for (const c of children) c.kill(); process.exit(code); };
  const onTerm = ended(143), onInt = ended(130);
  process.once('SIGTERM', onTerm).once('SIGINT', onInt);
  try {
    const work: { site: SiteSpec; base: string; spec: PageSpec; at: { width: number; scheme: Scheme; motionPreference: MotionPreference } }[] = [];
    for (const site of config.sites) {
      const specs = site.pages.filter((p) => !opts.only || pageId({ site: site.name, page: p.name }).includes(opts.only));
      if (specs.length === 0) continue;
      let base = site.url;
      if (site.static) {
        const served = await serveFolder(site.static, site.mount);
        closers.push(served.close);
        base = served.url;
      }
      for (const s of site.servers) {
        opts.log(`starting ${s.command.join(' ')}`);
        const child = spawn(s.command[0], s.command.slice(1), { cwd: s.cwd, stdio: 'ignore', env: { ...process.env, ...s.env } });
        child.on('error', (e) => opts.log(`${s.command[0]}: ${e.message}`));
        children.push(child);
        await waitReady(s.readyUrl, child, 120_000);
      }
      // Motion once per width (a theme changes colours, not timing); contrast per width and theme.
      for (const spec of specs) for (const width of opts.widths) {
        work.push({ site, base: base!, spec, at: { width, scheme: 'light', motionPreference: 'no-preference' } });
        for (const scheme of SCHEMES) work.push({ site, base: base!, spec, at: { width, scheme, motionPreference: 'reduce' } });
      }
    }
    if (work.length === 0) throw new ConfigError(`no page matches ${JSON.stringify(opts.only)}`);
    let next = 0;
    const out: PageRow[] = new Array(work.length);
    await Promise.all(Array.from({ length: Math.min(opts.jobs, work.length) }, async () => {
      while (next < work.length) {
        const i = next++;
        const w = work[i];
        out[i] = await measurePage(browser, w.site, w.base, w.spec, w.at);
        // A busy machine can time a page out once; a page that really fails does it again.
        if (out[i].loadError) out[i] = await measurePage(browser, w.site, w.base, w.spec, w.at);
        opts.log(`${i + 1}/${work.length} ${pageId(out[i])} ${w.at.width} ${w.at.scheme} ${w.at.motionPreference}${out[i].loadError ? `: ${out[i].loadError}` : ''}`);
      }
    }));
    rows.push(...out);
  } finally {
    process.off('SIGTERM', onTerm).off('SIGINT', onInt);
    await closeBrowserBounded(browser, pid, opts.log);
    await Promise.all(children.map((c) => stop(c)));
    await Promise.all(closers.map((c) => c()));
  }
  return buildReport(config, rows, { measuredAt: new Date().toISOString(), ...git, widths: opts.widths, schemes: SCHEMES, partial: opts.only ?? null });
}

/** Exit codes: 0 every page measured and no finding open, 1 a finding is open, 2 usage or config. */
export async function pagesCommand(rest: string[]): Promise<number> {
  let config: PagesConfig;
  let widths: number[];
  let jobs: number;
  let v: { config?: string; out?: string; root?: string; only?: string; widths?: string; jobs?: string; notes?: string };
  try {
    ({ values: v } = parseArgs({ args: rest, options: { config: { type: 'string' }, out: { type: 'string' }, root: { type: 'string' }, only: { type: 'string' }, widths: { type: 'string' }, jobs: { type: 'string' }, notes: { type: 'string' } } }));
    if (!v.config || !v.out) throw new ConfigError('--config and --out are needed');
    widths = (v.widths ?? '390,1280').split(',').map(Number);
    if (widths.some((w) => !Number.isInteger(w) || w < 200 || w > 4000)) throw new ConfigError('--widths must be widths from 200 to 4000');
    jobs = Number(v.jobs ?? 2);
    if (!Number.isInteger(jobs) || jobs < 1 || jobs > 4) throw new ConfigError('--jobs must be 1 to 4');
    if (v.notes && !existsSync(v.notes)) throw new ConfigError(`no such file: ${v.notes}`);
    config = loadPagesConfig(v.config, v.root ?? repoRoot(v.config));
  } catch (e) {
    console.error(`${(e as Error).message}\nUsage:\n${PAGES_USAGE}`);
    return 2;
  }
  const report = await runPages(config, { widths, jobs, only: v.only, log: (s) => console.error(s) });
  mkdirSync(v.out, { recursive: true });
  writeFileSync(join(v.out, 'results.json'), `${JSON.stringify(report, null, 1)}\n`);
  writeFileSync(join(v.out, 'report.md'), reportText(report, v.notes ? readFileSync(v.notes, 'utf8') : ''));
  const open = report.findings.filter((f) => f.accepted === null);
  for (const f of open) console.log(`${f.kind}  ${f.page}  ${f.on}  ${f.detail}  [${f.at.join(', ')}]`);
  console.log(`pages: ${report.ok ? 'pass' : `${open.length} open finding(s)`}, ${report.pages.length} page(s), ${join(v.out, 'report.md')}`);
  return report.ok ? 0 : 1;
}

/** The git checkout the config is in, else the config's folder. */
function repoRoot(file: string): string {
  const dir = dirname(resolve(file));
  const r = spawnSync('git', ['-C', dir, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : dir;
}
