import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { globSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

export class ReviewConfigError extends Error {}

export interface ReviewServer {
  command: string[];
  cwd?: string;
  readyUrl?: string;
  env?: Record<string, string>;
}

export interface ReviewTarget {
  surface: string;
  url: string;
  themeKey?: string;
  server?: ReviewServer;
}

export interface ReviewRepo {
  name: string;
  changeNote: string;
  outDir: string;
  method?: string;
  adjudication?: string;
  ticket?: string;
  servers?: ReviewServer[];
  targets: ReviewTarget[];
}

export interface ReviewRoundFile {
  date: string;
  passes: number;
  viewports: string[];
  workspace?: string;
  budget?: { maxStates?: number; maxDepth?: number; timeLimitSec?: number };
  repos: ReviewRepo[];
}

export interface ReviewRunner {
  (args: string[], cwd: string): Promise<void>;
}

export interface RunReviewOptions {
  repo: string;
  workspace: string;
  ariadneDir: string;
  runner?: ReviewRunner;
  log?: (line: string) => void;
  readyTimeoutMs?: number;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function needString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new ReviewConfigError(`${label} must be a non-empty string`);
  return value;
}

function needCommand(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.some((part) => typeof part !== 'string' || part === '')) {
    throw new ReviewConfigError(`${label} must be a non-empty command array`);
  }
  return value;
}

export function parseReviewRound(text: string): ReviewRoundFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new ReviewConfigError(`review config is not JSON: ${(e as Error).message}`);
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new ReviewConfigError('review config must be an object');
  const file = raw as Record<string, unknown>;
  const date = needString(file.date, 'date');
  if (!DATE_RE.test(date)) throw new ReviewConfigError('date must be YYYY-MM-DD');
  const passes = file.passes;
  if (typeof passes !== 'number' || !Number.isInteger(passes) || passes < 1 || passes > 20) {
    throw new ReviewConfigError('passes must be an integer from 1 to 20');
  }
  if (!Array.isArray(file.viewports) || file.viewports.length === 0 || file.viewports.some((v) => typeof v !== 'string' || !/^\d+x\d+$/.test(v))) {
    throw new ReviewConfigError('viewports must be a list of WxH strings');
  }
  if (!Array.isArray(file.repos) || file.repos.length === 0) throw new ReviewConfigError('repos must list at least one repo');
  const repos = file.repos.map((item, i) => parseRepo(item, i));
  const names = repos.map((r) => r.name);
  if (new Set(names).size !== names.length) throw new ReviewConfigError('repo names must be unique');
  const budget = file.budget === undefined ? undefined : parseBudget(file.budget);
  const workspace = file.workspace === undefined ? undefined : needString(file.workspace, 'workspace');
  return { date, passes, viewports: file.viewports as string[], workspace, budget, repos };
}

function parseBudget(value: unknown): ReviewRoundFile['budget'] {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new ReviewConfigError('budget must be an object');
  const b = value as Record<string, unknown>;
  const out: NonNullable<ReviewRoundFile['budget']> = {};
  for (const key of ['maxStates', 'maxDepth', 'timeLimitSec'] as const) {
    if (b[key] === undefined) continue;
    if (typeof b[key] !== 'number' || !Number.isInteger(b[key]) || (b[key] as number) < 0) throw new ReviewConfigError(`budget.${key} must be a non-negative integer`);
    out[key] = b[key] as number;
  }
  return out;
}

function parseRepo(value: unknown, index: number): ReviewRepo {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new ReviewConfigError(`repos[${index}] must be an object`);
  const repo = value as Record<string, unknown>;
  const name = needString(repo.name, `repos[${index}].name`);
  if (name.includes('/') || name.includes('..')) throw new ReviewConfigError(`repos[${index}].name must be a single path segment`);
  if (!Array.isArray(repo.targets) || repo.targets.length === 0) throw new ReviewConfigError(`${name}: targets must list at least one surface`);
  return {
    name,
    changeNote: needString(repo.changeNote, `${name}.changeNote`),
    outDir: needString(repo.outDir, `${name}.outDir`),
    method: repo.method === undefined ? undefined : needString(repo.method, `${name}.method`),
    adjudication: repo.adjudication === undefined ? undefined : needString(repo.adjudication, `${name}.adjudication`),
    ticket: repo.ticket === undefined ? undefined : needString(repo.ticket, `${name}.ticket`),
    servers: repo.servers === undefined ? undefined : parseServers(repo.servers, name),
    targets: repo.targets.map((target, t) => parseTarget(target, `${name}.targets[${t}]`)),
  };
}

function parseServers(value: unknown, name: string): ReviewServer[] {
  if (!Array.isArray(value)) throw new ReviewConfigError(`${name}.servers must be an array`);
  return value.map((server, i) => parseServer(server, `${name}.servers[${i}]`));
}

function parseTarget(value: unknown, label: string): ReviewTarget {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new ReviewConfigError(`${label} must be an object`);
  const target = value as Record<string, unknown>;
  const surface = needString(target.surface, `${label}.surface`);
  const url = needString(target.url, `${label}.url`);
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ReviewConfigError(`${label}.url is not a URL`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new ReviewConfigError(`${label}.url must be http(s)`);
  const server = target.server === undefined ? undefined : parseServer(target.server, `${label}.server`);
  return {
    surface,
    url,
    themeKey: target.themeKey === undefined ? undefined : needString(target.themeKey, `${label}.themeKey`),
    server,
  };
}

function parseServer(value: unknown, label: string): ReviewServer {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new ReviewConfigError(`${label} must be an object`);
  const server = value as Record<string, unknown>;
  return {
    command: needCommand(server.command, `${label}.command`),
    cwd: server.cwd === undefined ? undefined : needString(server.cwd, `${label}.cwd`),
    readyUrl: server.readyUrl === undefined ? undefined : needString(server.readyUrl, `${label}.readyUrl`),
    env: server.env === undefined ? undefined : parseEnv(server.env, `${label}.env`),
  };
}

function parseEnv(value: unknown, label: string): Record<string, string> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new ReviewConfigError(`${label} must be an object of strings`);
  const env: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== 'string') throw new ReviewConfigError(`${label}.${key} must be a string`);
    env[key] = item;
  }
  return env;
}

function underWorkspace(workspace: string, rel: string, label: string): string {
  if (isAbsolute(rel)) throw new ReviewConfigError(`${label} must be relative to the workspace`);
  const abs = resolve(workspace, rel);
  const root = resolve(workspace);
  if (abs !== root && !abs.startsWith(`${root}/`)) throw new ReviewConfigError(`${label} escapes the workspace`);
  return abs;
}

interface FindingFile {
  member?: { width?: number };
  findings?: Array<{ severity?: string; check?: string; evidence?: string }>;
}

function readFindings(dir: string): Array<{ pass: number; surface: string; width: string; major: number; minor: number; info: number; details: string[] }> {
  const rows = [];
  for (const file of globSync('pass-*/**/findings.json', { cwd: dir })) {
    const pass = Number(/^pass-(\d+)\//.exec(file)?.[1] ?? '0');
    const surface = file.split('/')[1] ?? 'unknown';
    let data: FindingFile;
    try {
      data = JSON.parse(readFileSync(join(dir, file), 'utf8')) as FindingFile;
    } catch {
      continue;
    }
    const findings = Array.isArray(data.findings) ? data.findings : [];
    const count = (severity: string) => findings.filter((f) => f.severity === severity).length;
    const width = data.member?.width === undefined ? '-' : String(data.member.width);
    rows.push({
      pass,
      surface,
      width,
      major: count('major'),
      minor: count('minor'),
      info: count('info'),
      details: findings.map((f) => `- ${surface}/${width}: **${f.check ?? 'finding'}** — ${f.evidence ?? ''}`),
    });
  }
  return rows.sort((a, b) => a.pass - b.pass || a.surface.localeCompare(b.surface) || a.width.localeCompare(b.width));
}

export function reportMarkdown(repo: ReviewRepo, date: string, outDir: string): string {
  const rows = readFindings(outDir);
  const table = rows.map((r) => `| ${r.pass} | ${r.surface} | ${r.width} | ${r.major} | ${r.minor} | ${r.info} |`).join('\n');
  const last = Math.max(0, ...rows.map((r) => r.pass));
  const details = rows.filter((r) => r.pass === last).flatMap((r) => r.details);
  const title = repo.ticket ? `${repo.ticket} — ${repo.name}` : `${repo.name}`;
  return `# ${title}: review round ${date}

${repo.changeNote}

## Scope and method

${repo.method ?? `Sequential passes over the targets in the review config, at the configured viewports. Each pass crawls, measures contrast, writes a digest and runs \`ariadne check\`. Dates, targets and this note come from the config file, not from the runner.`}

## Automated findings by pass

| Pass | Surface | Width | Major | Minor | Info |
|---|---|---|---|---|---|
${table || '| — | — | — | — | — | — |'}

## Final adjudication

${repo.adjudication ?? 'Raw `ariadne check` findings from the last pass. Nothing in the runner relabels them.'}

${details.length ? details.join('\n') : '- None in the completed final findings files.'}
`;
}

export async function waitReady(url: string, child: ChildProcess, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let last = 'no response';
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server exited ${child.exitCode} before ${url} was ready`);
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (res.ok || res.status < 500) return;
      last = `HTTP ${res.status}`;
    } catch (e) {
      last = (e as Error).message;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`server did not become ready at ${url} (${last})`);
}

export function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((done) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
    }, 2_000);
    child.once('exit', () => {
      clearTimeout(timer);
      done();
    });
    child.kill('SIGTERM');
  });
}

export async function runReviewRound(file: ReviewRoundFile, options: RunReviewOptions): Promise<string> {
  const repo = file.repos.find((r) => r.name === options.repo);
  if (!repo) throw new ReviewConfigError(`no repo ${JSON.stringify(options.repo)} in the review config (have ${file.repos.map((r) => r.name).join(', ')})`);
  const log = options.log ?? ((line) => console.error(line));
  const outDir = underWorkspace(options.workspace, repo.outDir, `${repo.name}.outDir`);
  const runner = options.runner ?? defaultRunner(options.ariadneDir);
  const budget = {
    maxStates: file.budget?.maxStates ?? 1,
    maxDepth: file.budget?.maxDepth ?? 0,
    timeLimitSec: file.budget?.timeLimitSec ?? 60,
  };
  const children: ChildProcess[] = [];
  try {
    const started = new Set<string>();
    const start = async (server: ReviewServer, readyUrl: string): Promise<void> => {
      const key = JSON.stringify([server.command, server.cwd ?? '', server.env ?? {}]);
      if (started.has(key)) return;
      started.add(key);
      const cwd = server.cwd ? underWorkspace(options.workspace, server.cwd, 'server.cwd') : options.workspace;
      log(`starting ${server.command.join(' ')}`);
      const child = spawn(server.command[0], server.command.slice(1), {
        cwd,
        stdio: 'ignore',
        env: server.env ? { ...process.env, ...server.env } : process.env,
      });
      children.push(child);
      await waitReady(server.readyUrl ?? readyUrl, child, options.readyTimeoutMs ?? 60_000);
    };
    for (const server of repo.servers ?? []) await start(server, server.readyUrl ?? repo.targets[0].url);
    for (const target of repo.targets) {
      if (target.server) await start(target.server, target.url);
    }
    for (let pass = 1; pass <= file.passes; pass++) {
      for (const target of repo.targets) {
        const surfaceDir = join(outDir, `pass-${pass}`, target.surface);
        mkdirSync(join(surfaceDir, 'runs'), { recursive: true });
        const key = `${repo.name}-${target.surface}`;
        const crawlConfig = {
          target: key,
          startUrl: target.url,
          role: { name: 'isolated-local' },
          outDir: join(surfaceDir, 'runs'),
          budget,
          politeness: { actionDelayMs: 250, settleTimeoutMs: 1500 },
          contrast: {
            maxStates: budget.maxStates,
            uiLaws: true,
            themes: ['light', 'dark'].map((theme) => ({
              name: theme,
              colorScheme: theme,
              ...(target.themeKey ? { localStorage: { [target.themeKey]: theme } } : {}),
            })),
          },
        };
        const configPath = join(surfaceDir, 'config.json');
        writeFileSync(configPath, `${JSON.stringify(crawlConfig, null, 2)}\n`);
        log(`pass ${pass} ${key}: crawl`);
        await runner(['crawl', '--config', configPath, '--viewports', file.viewports.join(',')], options.ariadneDir);
        const graphs = globSync('*/graph.json', { cwd: join(surfaceDir, 'runs') });
        if (graphs.length === 0) throw new Error(`pass ${pass} ${key}: crawl wrote no graph.json`);
        for (const graphRel of graphs) {
          const graph = join(surfaceDir, 'runs', graphRel);
          const runDir = dirname(graph);
          log(`pass ${pass} ${key}: contrast, digest, check (${dirname(graphRel)})`);
          await runner(['contrast', '--config', configPath, graph], options.ariadneDir);
          await runner(['digest', '--config', configPath, runDir], options.ariadneDir);
          await runner(['check', runDir], options.ariadneDir);
        }
      }
    }
    const md = reportMarkdown(repo, file.date, outDir);
    writeFileSync(join(outDir, 'README.md'), md);
    log(`wrote ${join(outDir, 'README.md')}`);
    return join(outDir, 'README.md');
  } finally {
    await Promise.all(children.map((child) => stop(child)));
  }
}

function defaultRunner(ariadneDir: string): ReviewRunner {
  const bin = join(ariadneDir, 'bin', 'ariadne.js');
  return (args) => new Promise((resolveRun, reject) => {
    const child = spawn(process.execPath, [bin, ...args], { cwd: ariadneDir, stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolveRun();
      else reject(new Error(`ariadne ${args[0]} exited ${code}`));
    });
  });
}
