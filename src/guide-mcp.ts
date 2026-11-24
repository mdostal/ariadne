// The guide as an MCP server over stdio (PANT-1391): newline-delimited JSON-RPC 2.0, the MCP stdio
// transport. Hand-rolled to keep the dependency list short; it speaks only what the tools need
// (initialize, ping, tools/list, tools/call).
//
// Agents get the same RouteAnswer as GET /route. Driving the browser stays with Playwright MCP
// (D0): each step carries a role+name locator for it. Steps with agentMayActivate=false are for a
// person to press, never an agent.
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { listGoals } from './guide.ts';
import { appendDrift, ask, cleanDrift, snapshotList, type GuideService } from './guide-server.ts';

export const PROTOCOL_VERSION = '2025-06-18';
const SUPPORTED = new Set(['2024-11-05', '2025-03-26', '2025-06-18']);

export const TOOLS = [
  {
    name: 'ariadne_how_do_i',
    title: 'How do I…',
    description:
      'Answers "how do I <goal>" for the mapped app: the shortest sequence of steps from the current screen, each with the control\'s ' +
      'role, accessible name, selector, a Playwright locator and where it sits on screen. Never press a step whose agentMayActivate is ' +
      'false; that one is for the person.',
    inputSchema: {
      type: 'object',
      properties: {
        goal: { type: 'string', description: 'What the person wants to do, in their words, e.g. "connect an ad account".' },
        from: { type: 'string', description: 'Where they are: the current URL or path, or a screen signature from a previous answer. Defaults to the start page.' },
        role: { type: 'string', description: 'Snapshot role, e.g. "signed-out". Defaults to the first loaded.' },
        viewport: { type: 'string', description: 'Snapshot viewport, e.g. "desktop" or "phone". Defaults to desktop.' },
      },
      required: ['goal'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'ariadne_goals',
    title: 'Known goals',
    description: 'Lists the named goals and key flows the guide knows, and the loaded snapshots. Free-text goals also work.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'ariadne_report_drift',
    title: 'Report a moved or missing control',
    description:
      'Report that a step\'s control was not where the snapshot said: kind "drift" when it was found another way (say how in via), ' +
      '"break" when it was not found at all. Feeds the re-crawl list.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['drift', 'break'] },
        via: { type: 'string', description: 'How it was found instead, e.g. "roleName", "loose".' },
        goal: { type: 'string' },
        snapshotId: { type: 'string' },
        stateId: { type: 'string' },
        controlKey: { type: 'string' },
        role: { type: 'string' },
        name: { type: 'string' },
        step: { type: 'integer' },
        url: { type: 'string', description: 'Page URL; query string and fragment are dropped.' },
      },
      required: ['kind'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
] as const;

interface Rpc {
  jsonrpc: '2.0';
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

type ToolResult = { content: { type: 'text'; text: string }[]; structuredContent?: unknown; isError?: boolean };

export interface McpOptions extends GuideService {
  driftLog: string | null;
  version: string;
}

function callTool(o: McpOptions, name: string, args: Record<string, unknown>): ToolResult {
  const s = (v: unknown) => (typeof v === 'string' ? v : null);
  if (name === 'ariadne_how_do_i') {
    const r = ask(o, { goal: s(args.goal), from: s(args.from), role: s(args.role), viewport: s(args.viewport) });
    if (!r.ok) return { content: [{ type: 'text', text: r.error }], isError: true };
    return { content: [{ type: 'text', text: `${r.text}\n\n${JSON.stringify(r.answer)}` }], structuredContent: r.answer };
  }
  if (name === 'ariadne_goals') {
    const out = { goals: listGoals(o.settings), snapshots: snapshotList(o) };
    return { content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out };
  }
  if (name === 'ariadne_report_drift') {
    if (!o.driftLog) return { content: [{ type: 'text', text: 'drift log is off' }], isError: true };
    const d = cleanDrift(args);
    if (!d) return { content: [{ type: 'text', text: 'kind must be "drift" or "break"' }], isError: true };
    appendDrift(o.driftLog, d);
    return { content: [{ type: 'text', text: 'recorded' }] };
  }
  return { content: [{ type: 'text', text: `unknown tool ${name}` }], isError: true };
}

/** One request -> one response (null for notifications). Exported for tests. */
export function handle(o: McpOptions, msg: Rpc): object | null {
  const id = msg.id ?? null;
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id, result });
  const err = (code: number, message: string) => ({ jsonrpc: '2.0', id, error: { code, message } });
  if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return err(-32600, 'invalid request');
  const isNotification = msg.id === undefined;
  if (isNotification) return null; // notifications/initialized, notifications/cancelled, ...
  switch (msg.method) {
    case 'initialize': {
      const asked = typeof msg.params?.protocolVersion === 'string' ? msg.params.protocolVersion : PROTOCOL_VERSION;
      return ok({
        protocolVersion: SUPPORTED.has(asked) ? asked : PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'ariadne-guide', version: o.version },
        instructions: 'Ask ariadne_how_do_i how to do something in the mapped app, then drive or highlight each step. Never activate a step with agentMayActivate=false.',
      });
    }
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: TOOLS });
    case 'tools/call': {
      const name = msg.params?.name;
      if (typeof name !== 'string') return err(-32602, 'params.name is required');
      if (!TOOLS.some((t) => t.name === name)) return err(-32602, `unknown tool ${name}`);
      const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
      try {
        return ok(callTool(o, name, args));
      } catch (e) {
        return ok({ content: [{ type: 'text', text: (e as Error).message }], isError: true });
      }
    }
    default:
      return err(-32601, `method not found: ${msg.method}`);
  }
}

/** Serves until the input ends. Logs go to stderr; stdout carries only protocol messages. */
export function serveMcp(o: McpOptions, input: Readable = process.stdin, output: Writable = process.stdout): Promise<void> {
  const rl = createInterface({ input, crlfDelay: Infinity });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let msg: Rpc | Rpc[];
    try {
      msg = JSON.parse(line);
    } catch {
      output.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }) + '\n');
      return;
    }
    const list = Array.isArray(msg) ? msg : [msg];
    const out = list.map((m) => handle(o, m)).filter((r): r is object => r !== null);
    if (out.length) output.write(JSON.stringify(Array.isArray(msg) ? out : out[0]) + '\n');
  });
  return new Promise((resolve) => rl.on('close', () => resolve()));
}
