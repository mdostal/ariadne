// Dead-page triage review (finding 6): finds every Playwright call in src/ that could hold a crawl
// session for good. Used by test/crawler-dead-page.test.ts ("no Playwright call in a session module is
// outside a bound").
//
// It parses src/ with the TypeScript compiler and its type checker, so it sees every call whatever the
// receiver is named or how it was reached (`this.context`, `this.browser`, `left.cdp`, `probe.page`,
// a handle returned by another call), inside Promise.race/all, returned or stored rather than awaited.
// A call is a Playwright call when the method it calls is declared in Playwright's own type files and
// returns a promise. Each such call must be one of:
//   - inside the arguments of a bounding helper of its module (GUARDS): the call, or the function it
//     sits in, is raced against a bound there;
//   - inside an event, route or binding handler (HANDLER_REGISTRARS): Playwright runs those, and the
//     session never awaits them;
//   - discarded with `void` (nobody waits on it);
//   - justified at the call: a `// unbounded-ok: <why>` comment on its line or one of the two lines
//     above it, or `unbounded-ok: <why>` in the comment just before the function or method holding it
//     (it then covers every call in that function). The reason must say why the call cannot hang the
//     session (its caller bounds it, it runs only inside a route handler, ...).
// What it still cannot catch (see the test): a helper justified as "its caller bounds it" that gets a
// new, unbounded caller; a new call added to a function justified as a whole; a guard that is passed a promise created earlier outside it (the call itself
// is then flagged, unless justified); a session that waits on state a hung handler never sets; a
// Playwright call reached through `any`/`unknown` (no type, so not recognised).
import ts from 'typescript';
import { readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** Per module, the names of the helpers whose arguments run bounded. */
export const GUARDS: Record<string, readonly string[]> = {
  'src/crawler.ts': ['bounded', 'withTimeout'],
  'src/crawl/screenshot.ts': ['guard', 'withTimeout'],
  'src/crawl/queue.ts': ['step', 'withTimeout'],
  'src/crawl/probe-browser.ts': ['withTimeout'],
  'src/crawl/browser-process.ts': ['withTimeout'],
};

/** Methods whose callback argument is a handler Playwright runs; the session never awaits it. */
const HANDLER_REGISTRARS = new Set(['on', 'once', 'addListener', 'route', 'routeWebSocket', 'exposeBinding', 'exposeFunction', 'addEventListener']);

export interface UnboundedCall { file: string; line: number; text: string }

export interface ScanResult {
  /** Calls that are neither guarded, in a handler, discarded nor justified. */
  unbounded: UnboundedCall[];
  /** Justification comments that cover a call, with their reasons (an empty reason counts as none). */
  justified: { file: string; line: number; reason: string }[];
  /** Every module with at least one Playwright call. */
  touching: string[];
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = join(dir, d.name);
    return d.isDirectory() ? walk(p) : p.endsWith('.ts') && !p.endsWith('.d.ts') ? [p] : [];
  });
}

function isPlaywrightDecl(d: ts.Declaration): boolean {
  const f = d.getSourceFile().fileName.split(sep).join('/');
  return /\/node_modules\/(playwright|playwright-core|@playwright\/test)\//.test(f);
}

function calleeName(e: ts.Expression): string | null {
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  return null;
}

const OK_COMMENT = /\/\/\s*unbounded-ok:(.*)$/;
const OK_LEADING = /unbounded-ok:\s*([^\n*]*)/;

/** The `unbounded-ok:` reason in the comment just before the nearest enclosing function or method that has one, or null. */
function functionJustification(node: ts.Node, sf: ts.SourceFile): string | null {
  for (let p: ts.Node | undefined = node.parent; p && !ts.isSourceFile(p); p = p.parent) {
    let holder: ts.Node | null = null;
    if (ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p) || ts.isGetAccessorDeclaration(p) || ts.isConstructorDeclaration(p)) holder = p;
    else if ((ts.isArrowFunction(p) || ts.isFunctionExpression(p)) && ts.isVariableDeclaration(p.parent)) holder = p.parent.parent?.parent ?? null; // the variable statement
    else if ((ts.isArrowFunction(p) || ts.isFunctionExpression(p)) && ts.isPropertyDeclaration(p.parent)) holder = p.parent;
    if (holder === null) continue;
    for (const r of ts.getLeadingCommentRanges(sf.text, holder.getFullStart()) ?? []) {
      const m = sf.text.slice(r.pos, r.end).match(OK_LEADING);
      if (m) return m[1].trim();
    }
  }
  return null;
}

/** Scans every .ts module under `<repo>/src`. */
export function scanUnboundedCalls(repo: string): ScanResult {
  const files = walk(join(repo, 'src')).map((f) => f.split(sep).join('/'));
  const wanted = new Set(files);
  const program = ts.createProgram(files, {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true, noEmit: true, skipLibCheck: true, allowImportingTsExtensions: true, resolveJsonModule: true, types: ['node'],
  });
  const checker = program.getTypeChecker();
  const out: ScanResult = { unbounded: [], justified: [], touching: [] };
  for (const sf of program.getSourceFiles()) {
    if (!wanted.has(sf.fileName)) continue;
    const rel = relative(repo, sf.fileName).split(sep).join('/');
    const guards = new Set(GUARDS[rel] ?? []);
    const lines = sf.text.split('\n');
    let touches = false;
    const justification = (line: number): string | null => {
      for (let l = line; l >= Math.max(0, line - 2); l--) {
        const m = (lines[l] ?? '').match(OK_COMMENT);
        if (m) return m[1].trim();
      }
      return null;
    };
    const covered = (node: ts.Node): boolean => {
      let child: ts.Node = node;
      for (let p = node.parent; p && !ts.isSourceFile(p); child = p, p = p.parent) {
        if (ts.isVoidExpression(p)) return true;
        if (ts.isCallExpression(p) && p.arguments.some((a) => a === child)) {
          const name = calleeName(p.expression);
          if (name !== null && guards.has(name)) return true;
          if (name !== null && HANDLER_REGISTRARS.has(name) && ts.isPropertyAccessExpression(p.expression)) return true;
        }
      }
      return false;
    };
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node)) {
        const target = ts.isPropertyAccessExpression(node.expression) ? node.expression.name : node.expression;
        const decls = checker.getSymbolAtLocation(target)?.getDeclarations() ?? [];
        if (decls.length > 0 && decls.every(isPlaywrightDecl)) {
          const sig = checker.getResolvedSignature(node);
          const ret = sig ? checker.getReturnTypeOfSignature(sig) : undefined;
          if (ret && checker.getPropertyOfType(ret, 'then')) {
            touches = true;
            const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
            if (!covered(node)) {
              const why = justification(line) ?? functionJustification(node, sf);
              if (why === null || why === '') out.unbounded.push({ file: rel, line: line + 1, text: lines[line].trim().slice(0, 160) });
              else out.justified.push({ file: rel, line: line + 1, reason: why });
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
    if (touches) out.touching.push(rel);
  }
  return out;
}

// Run directly: prints what the scan finds (node --import tsx test/unbounded-calls.ts).
if (import.meta.url === `file://${process.argv[1]}`) {
  const r = scanUnboundedCalls(join(import.meta.dirname, '..'));
  for (const u of r.unbounded) console.log(`${u.file}:${u.line}  ${u.text}`);
  console.log(`${r.unbounded.length} unbounded; ${r.justified.length} justified; touching: ${r.touching.join(', ')}`);
}
