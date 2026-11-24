// The guide's HTTP API (PANT-1391). Read-only over loaded snapshots, plus an append-only drift log.
// docs/guide.md documents every route.
//
//   GET  /route?goal=…&from=…[&role=…&viewport=…]   RouteAnswer (JSON)
//   GET  /goals                                       configured goals and key flows
//   GET  /snapshots                                   which snapshots are loaded
//   POST /drift                                       a client reports a moved or missing control
//   GET  /drift                                       drift summary, worst first
//   GET  /client.js                                   the guide client (collector + guide.js)
//   GET  /driver.js, /driver.css                      Driver.js (MIT), if installed
//   GET  /health
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { COLLECT_SRC } from './actions.ts';
import type { GuideConfig } from './config.ts';
import { listGoals, pickSnapshot, route, routeText, type GuideSettings, type RouteAnswer } from './guide.ts';
import type { Graph } from './model.ts';

export interface GuideService {
  graphs: Graph[];
  settings: GuideSettings;
}

export interface AskInput {
  goal?: string | null;
  from?: string | null;
  role?: string | null;
  viewport?: string | null;
}

export type AskResult = { ok: true; answer: RouteAnswer; text: string } | { ok: false; status: number; error: string };

/** One question, one answer. Shared by the HTTP API, the MCP server and the CLI. */
export function ask(svc: GuideService, q: AskInput): AskResult {
  const goal = (q.goal ?? '').trim();
  if (!goal) return { ok: false, status: 400, error: 'goal is required' };
  if (goal.length > 500) return { ok: false, status: 400, error: 'goal is too long' };
  const g = pickSnapshot(svc.graphs, q.role, q.viewport);
  if (!g) {
    const have = svc.graphs.map((x) => `${x.snapshot.role}/${x.snapshot.viewport.name}`).join(', ') || 'none';
    return { ok: false, status: 404, error: `no snapshot for role=${q.role ?? '(default)'} viewport=${q.viewport ?? '(default)'}; loaded: ${have}` };
  }
  const answer = route(g, { goal, from: q.from ?? null }, svc.settings);
  return { ok: true, answer, text: routeText(answer) };
}

export function snapshotList(svc: GuideService) {
  return svc.graphs.map((g) => ({
    id: g.snapshot.id, target: g.snapshot.target, role: g.snapshot.role, viewport: g.snapshot.viewport.name,
    appVersion: g.snapshot.appVersion, finishedAt: g.snapshot.finishedAt, states: g.states.length, edges: g.edges.length,
  }));
}

// ---------- drift ----------

export interface DriftReport {
  kind: 'drift' | 'break';
  via: string | null;
  goal: string | null;
  snapshotId: string | null;
  stateId: string | null;
  controlKey: string | null;
  role: string | null;
  name: string | null;
  step: number | null;
  url: string | null;
}

const str = (v: unknown, max = 300): string | null => (typeof v === 'string' && v ? v.slice(0, max) : null);

/** Keeps only the known fields, bounded, and drops query strings and fragments from the URL. */
export function cleanDrift(raw: unknown): DriftReport | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.kind !== 'drift' && r.kind !== 'break') return null;
  let url = str(r.url, 500);
  if (url) {
    try {
      const u = new URL(url);
      url = u.origin + u.pathname;
    } catch {
      url = url.split(/[?#]/)[0];
    }
  }
  return {
    kind: r.kind, via: str(r.via, 20), goal: str(r.goal), snapshotId: str(r.snapshotId, 200), stateId: str(r.stateId, 64),
    controlKey: str(r.controlKey), role: str(r.role, 40), name: str(r.name), step: Number.isInteger(r.step) ? (r.step as number) : null, url,
  };
}

export function appendDrift(path: string, d: DriftReport, at = new Date()): void {
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, JSON.stringify({ at: at.toISOString(), ...d }) + '\n');
}

export interface DriftSummaryRow {
  snapshotId: string | null;
  stateId: string | null;
  controlKey: string | null;
  name: string | null;
  breaks: number;
  drifts: number;
  vias: Record<string, number>;
  lastAt: string;
}

/** Per control: how often it broke or drifted. Breaks first, then most reports. */
export function driftSummary(path: string): DriftSummaryRow[] {
  if (!existsSync(path)) return [];
  const rows = new Map<string, DriftSummaryRow>();
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let d: DriftReport & { at: string };
    try {
      d = JSON.parse(line);
    } catch {
      continue;
    }
    const k = `${d.snapshotId}|${d.stateId}|${d.controlKey}`;
    const row = rows.get(k) ?? { snapshotId: d.snapshotId, stateId: d.stateId, controlKey: d.controlKey, name: d.name, breaks: 0, drifts: 0, vias: {}, lastAt: d.at };
    if (d.kind === 'break') row.breaks++;
    else row.drifts++;
    if (d.via) row.vias[d.via] = (row.vias[d.via] ?? 0) + 1;
    if (d.at > row.lastAt) row.lastAt = d.at;
    rows.set(k, row);
  }
  return [...rows.values()].sort((a, b) => b.breaks - a.breaks || b.breaks + b.drifts - (a.breaks + a.drifts) || (a.controlKey ?? '').localeCompare(b.controlKey ?? ''));
}

// ---------- client bundle ----------

const GUIDE_JS = new URL('./guide-client/guide.js', import.meta.url);

/** The collector (as `collect`) followed by guide.js, in one script. */
export function clientBundle(): string {
  return `/* Ariadne guide client. Generated by guide-server.ts from src/browser/collect.js and src/guide-client/guide.js. */\n` +
    `(function(){\nvar collect = (${COLLECT_SRC});\n${readFileSync(GUIDE_JS, 'utf8')}\n})();\n`;
}

function driverAsset(file: 'driver.js.iife.js' | 'driver.css'): string | null {
  try {
    // The package's exports map hides package.json; its main entry sits in dist/.
    const p = join(dirname(createRequire(import.meta.url).resolve('driver.js')), file);
    return existsSync(p) ? readFileSync(p, 'utf8') : null;
  } catch {
    return null;
  }
}

// ---------- HTTP ----------

export interface GuideServerOptions extends GuideService {
  server: GuideConfig['server'];
  /** Drift log path; null turns POST /drift off. Defaults to server.driftLog. */
  driftLog?: string | null;
  log?: (msg: string) => void;
}

function send(res: ServerResponse, status: number, body: unknown, type = 'application/json; charset=utf-8'): void {
  const text = typeof body === 'string' ? body : JSON.stringify(body, null, 2);
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(text);
}

/** Echoes the Origin back only when it is listed (or "*" is listed). */
function cors(req: IncomingMessage, res: ServerResponse, origins: string[]): void {
  const origin = req.headers.origin;
  if (!origin) return;
  if (origins.includes('*')) res.setHeader('access-control-allow-origin', '*');
  else if (origins.includes(origin)) {
    res.setHeader('access-control-allow-origin', origin);
    res.setHeader('vary', 'Origin');
  } else return;
  res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
  res.setHeader('access-control-allow-headers', 'content-type');
  res.setHeader('access-control-max-age', '600');
}

/** The body as text, or null when it is larger than `max`. An oversized body is drained (so the
 * 413 reaches the client) unless it keeps going far past the limit. */
function readBody(req: IncomingMessage, max: number): Promise<string | null> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size <= max) chunks.push(c);
      else if (size > max * 64) req.destroy();
    });
    req.on('end', () => resolve(size > max ? null : Buffer.concat(chunks).toString('utf8')));
    req.on('close', () => resolve(size > max ? null : Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export function createGuideServer(opts: GuideServerOptions): Server {
  const log = opts.log ?? (() => {});
  const driftLog = opts.driftLog === undefined ? opts.server.driftLog : opts.driftLog;
  let bundle: string | null = null;
  const driver: Record<string, [string | null, string]> = {
    '/driver.js': [null, 'text/javascript; charset=utf-8'],
    '/driver.css': [null, 'text/css; charset=utf-8'],
  };

  return createServer(async (req, res) => {
    try {
      cors(req, res, opts.server.corsOrigins);
      const url = new URL(req.url ?? '/', 'http://guide.local');
      const p = url.pathname.replace(/\/+$/, '') || '/';
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }
      if (req.method === 'GET' && p === '/health') return send(res, 200, { ok: true, snapshots: opts.graphs.length });
      if (req.method === 'GET' && p === '/snapshots') return send(res, 200, snapshotList(opts));
      if (req.method === 'GET' && p === '/goals') return send(res, 200, listGoals(opts.settings));
      if (req.method === 'GET' && p === '/route') {
        const q = url.searchParams;
        const r = ask(opts, { goal: q.get('goal'), from: q.get('from'), role: q.get('role'), viewport: q.get('viewport') });
        if (!r.ok) return send(res, r.status, { error: r.error });
        if (q.get('format') === 'text') return send(res, 200, r.text + '\n', 'text/plain; charset=utf-8');
        return send(res, 200, r.answer);
      }
      if (req.method === 'GET' && p === '/client.js') {
        bundle ??= clientBundle();
        return send(res, 200, bundle, 'text/javascript; charset=utf-8');
      }
      if (req.method === 'GET' && p in driver) {
        const entry = driver[p];
        entry[0] ??= driverAsset(p === '/driver.js' ? 'driver.js.iife.js' : 'driver.css');
        if (!entry[0]) return send(res, 404, { error: 'driver.js is not installed' });
        return send(res, 200, entry[0], entry[1]);
      }
      if (p === '/drift') {
        if (!driftLog) return send(res, 404, { error: 'drift log is off' });
        if (req.method === 'GET') return send(res, 200, driftSummary(driftLog));
        if (req.method === 'POST') {
          if (Number(req.headers['content-length'] ?? 0) > opts.server.maxBodyBytes) {
            res.setHeader('connection', 'close');
            return send(res, 413, { error: 'body too large' });
          }
          const body = await readBody(req, opts.server.maxBodyBytes);
          if (body === null) return send(res, 413, { error: 'body too large' });
          let parsed: unknown;
          try {
            parsed = JSON.parse(body);
          } catch {
            return send(res, 400, { error: 'body must be JSON' });
          }
          const d = cleanDrift(parsed);
          if (!d) return send(res, 400, { error: 'kind must be "drift" or "break"' });
          appendDrift(driftLog, d);
          log(`${d.kind}: ${d.controlKey ?? '?'} on ${d.stateId ?? '?'} (${d.via ?? 'missing'})`);
          return send(res, 202, { ok: true });
        }
      }
      return send(res, 404, { error: 'not found' });
    } catch (e) {
      log(`error: ${(e as Error).message}`);
      if (!res.headersSent) send(res, 500, { error: 'internal error' });
      else res.end();
    }
  });
}

/** Starts listening; resolves with the base URL. */
export async function listen(server: Server, host: string, port: number): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });
  const a = server.address() as AddressInfo;
  return `http://${a.family === 'IPv6' ? `[${a.address}]` : a.address}:${a.port}`;
}
