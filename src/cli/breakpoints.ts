// `ariadne breakpoints <url> [--config <file>] [--json]`: the CSS breakpoints of one page (C10
// BreakpointReport), as `--viewports auto` would find them. Loads the page once, read-only, in the
// probe browser (src/crawl/probe-browser.ts). Takes no crawl lock: it is one polite page load, not a
// crawl. [SEC MIN-1] The URL must be http: or https:, checked before any browser starts.
import { parseArgs } from 'node:util';
import { ConfigError, loadConfig, type CrawlConfig } from '../config.ts';
import { BreakpointsUnreachableError, checkProbeUrl, detectBreakpoints, ProbeRefusedError } from '../crawl/breakpoints.ts';
import type { BreakpointReport } from '../crawl/crawl-set-types.ts';
import { printEnvelope, type CliEnvelope, type JobErrorCode } from './json.ts';

export const BREAKPOINTS_USAGE = '  ariadne breakpoints <url> [--config <file>] [--json]   (http(s) only; no crawl lock)';

export interface BreakpointsDeps {
  detect: typeof detectBreakpoints;
  out: (s: string) => void;
  err: (s: string) => void;
}

/** Exit codes: 0 report printed; 2 usage or invalid URL/config ('invalid-config'); 1 anything else. */
export async function breakpointsCommand(rest: string[], _deps: Partial<BreakpointsDeps> = {}): Promise<number> {
  const deps: BreakpointsDeps = {
    detect: detectBreakpoints,
    out: (s) => process.stdout.write(s),
    err: (s) => process.stderr.write(s),
    ..._deps,
  };
  const json = rest.includes('--json');
  const fail = (code: JobErrorCode, message: string, exit: number): number => {
    if (json) printEnvelope<BreakpointReport>({ ok: false, error: { code, message } }, deps.out);
    else deps.err(`${message}\n`);
    return exit;
  };
  let values: { config?: string; json?: boolean };
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { config: { type: 'string' }, json: { type: 'boolean' } } }));
  } catch (e) {
    return fail('invalid-config', `${(e as Error).message}\nUsage:\n${BREAKPOINTS_USAGE}`, 2);
  }
  if (positionals.length !== 1) return fail('invalid-config', `Usage:\n${BREAKPOINTS_USAGE}`, 2);
  const url = positionals[0];
  let cfg: CrawlConfig | undefined;
  try {
    checkProbeUrl(url); // [SEC MIN-1]: before the config, robots.txt and any browser
    if (values.config) cfg = loadConfig(values.config);
  } catch (e) {
    return fail('invalid-config', (e as Error).message, 2);
  }
  try {
    const report = await deps.detect(url, cfg, { log: json ? undefined : (m) => deps.err(`${m}\n`) });
    if (json) printEnvelope({ ok: true, data: report } satisfies CliEnvelope<BreakpointReport>, deps.out);
    else {
      const lines = [`${report.url}: breakpoints ${report.widths.join(', ') || 'none'} (source ${report.source}, ${report.unreadableSheets} unreadable sheets)`];
      for (const b of report.bands) lines.push(`  ${b.min}-${b.max ?? ''} px -> auto-${b.pick}`);
      deps.out(`${lines.join('\n')}\n`);
    }
    return 0;
  } catch (e) {
    if (e instanceof ConfigError) return fail('invalid-config', e.message, 2);
    // robots.txt (or safety, at a redirect hop) refuses the URL: it may not be loaded at all.
    if (e instanceof ProbeRefusedError) return fail('invalid-config', e.message, 1);
    if (e instanceof BreakpointsUnreachableError) return fail('not-found', e.message, 1);
    return fail('internal', e instanceof Error ? e.message : String(e), 1);
  }
}
