// Dead-page triage review (finding 6, round 2 N4): finds every Playwright call that could hold a crawl
// session or a queue cycle for good. Used by test/crawler-dead-page.test.ts ("no Playwright call in a
// module a session or a queue cycle uses is outside a bound") and checked itself by
// test/unbounded-calls.test.ts against fixtures that must be flagged (test/fixtures/unbounded-scan/).
//
// It parses the sources with the TypeScript compiler and its type checker, so it sees every call whatever
// the receiver is named or how it was reached (`this.context`, `left.cdp`, `probe.page`, a handle returned
// by another call, `page['evaluate']`), inside Promise.race/all, returned or stored rather than awaited.
// A Playwright method is one declared in Playwright's own type files that returns a promise.
//
// Which modules count: those a crawl session or a queue cycle can load, the static import closure of
// SESSION_ROOTS (`import type` left out). A module outside it (the contrast pass) is listed in
// `outside` and not checked; the day a session module imports it, it is checked like any other.
//
// What is flagged, in those modules:
//   - a call of a Playwright method ('call');
//   - a Playwright method used without being called right there: `.bind`, `.call`, `.apply`, assigned to
//     a variable, put in an array, passed along ('reference'): whoever calls it later is not checked;
//   - `new Promise(...)` whose executor waits on a Playwright event (`page.once('load', resolve)`)
//     ('event-wait'): it settles only if the event comes;
//   - a call of, or reference to, a function whose `unbounded-ok` justification covers its body ('caller',
//     below) from a place that is not itself bounded or justified.
//   - a Playwright object cast to `any` or `unknown` (`page as any`, `page as unknown as X`) ('cast'):
//     past the cast its calls have no Playwright type, so nothing above would see them (crawl
//     follow-ups, review 3 F8a).
// Each is accepted when it is:
//   - inside the arguments of a bounding helper (GLOBAL_GUARDS everywhere, plus GUARDS of its module):
//     the call, or the function holding it, is raced against a bound there. A helper is known by its
//     declaration, not its name (review 3 F8b): the callee must resolve to that very declaration (or,
//     for a `type` entry, have that type alias), so a local function merely named `bounded` or `step`
//     bounds nothing. A function created inside
//     that argument counts only when it runs right there: called at once, or a callback of an array
//     method or of then/catch/finally. A closure stored and called later is not bounded by the guard;
//   - inside an event, route or binding handler (HANDLER_REGISTRARS): Playwright runs those and the
//     session never awaits them;
//   - discarded with `void` (nobody waits on it);
//   - justified at its line: `// unbounded-ok: <why>` on its line or one of the two lines above;
//   - justified by its function: `unbounded-ok: <why>` in the comment just before the function, method or
//     variable holding it. That covers the function's own body only, never a function nested in it (a
//     closure, an object-literal method it returns), except one run right there as above. A
//     function-wide justification always says that whoever calls the function bounds it; so every call
//     of that function in a session module must itself be accepted by these rules (guarded, in a
//     handler, discarded, justified at its line, or inside a function justified in turn, which is then
//     checked the same way), and every reference to it that is not a call is flagged.
// What it still cannot catch: a session that waits on state a hung handler never sets; a Playwright
// object that reaches `any` without a cast at all (a value typed `any` from the start, JSON.parse); a
// guard declaration that does not really bound what it is given (the declarations GUARDS names are
// trusted, and so is any function annotated with a trusted `type` guard's alias); node-side waits (`net`
// or `ws` socket events, `fetch` with no timeout), which are outside its scope: the relay
// (src/crawl/ws-relay.ts) bounds those itself. (A method pulled out by destructuring,
// `const { evaluate } = page`, is caught: it is a reference.)
import ts from 'typescript';
import { readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

/**
 * A guard is named by its declaration (review 3 F8b), as `[<module>:]<where>`:
 *   - `<where>` a qualified name, the names of the declarations around it and its own (`Crawler.bounded`,
 *     the method of class Crawler; `probeAppVersion.step`, the const in that function; `withTimeout`, a
 *     top-level function): the callee must resolve to that declaration;
 *   - `type <Alias>`: the callee's type is that type alias (a guard passed along as a parameter or pulled
 *     out of an object, like screenshot.ts's Guard);
 *   - `<module>` is the module that declares it, relative to the root; left out, the module the guard is
 *     listed for.
 */
export type GuardSpec = string;

/** The helpers whose arguments run bounded, in every module. */
export const GLOBAL_GUARDS: readonly GuardSpec[] = ['src/crawl/browser-process.ts:withTimeout', 'src/crawl/browser-process.ts:boundedStep'];

/** Per module, more helpers whose arguments run bounded. */
export const GUARDS: Record<string, readonly GuardSpec[]> = {
  'src/crawler.ts': ['Crawler.bounded'],
  // guardFor's guard: built there, destructured in captureState, passed to maskState and hiddenMaskTarget.
  'src/crawl/screenshot.ts': ['type Guard'],
  'src/crawl/queue.ts': ['probeAppVersion.step'],
  // D16: sign-in runs inside a queue cycle under the crawl lock; every call is one step() raced against its bound, the sign-in deadline and the worker's stop.
  'src/auth.ts': ['type Step'],
};

/** The modules a crawl session or a queue cycle starts from; their static import closure is checked. */
export const SESSION_ROOTS: readonly string[] = ['src/crawler.ts', 'src/crawl/queue.ts', 'src/crawl/crawl-set.ts'];

/** Methods whose callback argument is a handler Playwright runs; the session never awaits it. */
const HANDLER_REGISTRARS = new Set(['on', 'once', 'addListener', 'route', 'routeWebSocket', 'exposeBinding', 'exposeFunction', 'addEventListener']);
/** Methods whose callback runs right where it is passed (or as part of the promise chain it is passed to). */
const RUN_IN_PLACE = new Set(['map', 'flatMap', 'filter', 'forEach', 'some', 'every', 'find', 'findIndex', 'reduce', 'then', 'catch', 'finally']);
/** Event registrations a promise can wait on. */
const EVENT_REGISTRARS = new Set(['on', 'once', 'addListener']);

export type FindingKind = 'call' | 'reference' | 'event-wait' | 'caller' | 'cast';
export interface UnboundedCall { file: string; line: number; text: string; kind: FindingKind }

export interface ScanResult {
  /** What is neither guarded, in a handler, discarded nor justified, in session modules. */
  unbounded: UnboundedCall[];
  /** Justifications that accept something, with their reasons (an empty reason counts as none). */
  justified: { file: string; line: number; reason: string; scope: 'line' | 'function' }[];
  /** Every module with at least one Playwright call. */
  touching: string[];
  /** The modules checked: the static import closure of the session roots. */
  session: string[];
  /** Modules with Playwright calls outside that closure (not checked). */
  outside: string[];
}

export interface ScanOptions {
  /** Directories under `root` to scan (default ['src']). */
  dirs?: readonly string[];
  /** Session roots, relative to `root` (default SESSION_ROOTS). */
  roots?: readonly string[];
  /** Per-module guards (default GUARDS). */
  guards?: Record<string, readonly GuardSpec[]>;
  /** Guards for every module (default GLOBAL_GUARDS). */
  globalGuards?: readonly GuardSpec[];
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = join(dir, d.name);
    return d.isDirectory() ? walk(p) : p.endsWith('.ts') && !p.endsWith('.d.ts') && !p.endsWith('.test.ts') ? [p] : [];
  });
}

const posix = (p: string): string => p.split(sep).join('/');

function isPlaywrightDecl(d: ts.Declaration): boolean {
  return /\/node_modules\/(playwright|playwright-core|@playwright\/test)\//.test(posix(d.getSourceFile().fileName));
}

function calleeName(e: ts.Expression): string | null {
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  if (ts.isElementAccessExpression(e) && ts.isStringLiteralLike(e.argumentExpression)) return e.argumentExpression.text;
  return null;
}

function isFunctionLike(n: ts.Node): n is ts.FunctionLikeDeclaration {
  return ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isGetAccessorDeclaration(n) || ts.isSetAccessorDeclaration(n)
    || ts.isConstructorDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n);
}

/** `e` without the parentheses, `as` and `satisfies` around it, walking down. */
function unwrapped(e: ts.Expression): ts.Expression {
  let n = e;
  while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n)) n = n.expression;
  return n;
}

/** `e` without the parentheses around it, walking up. */
function outerOf(e: ts.Node): ts.Node {
  let n = e;
  while (n.parent && ts.isParenthesizedExpression(n.parent)) n = n.parent;
  return n;
}

const OK_COMMENT = /\/\/\s*unbounded-ok:(.*)$/;
const OK_LEADING = /unbounded-ok:\s*([^\n*]*)/;

/** Scans every .ts module under `<root>/<dirs>` (default `<root>/src`). */
export function scanUnboundedCalls(root: string, o: ScanOptions = {}): ScanResult {
  const files = (o.dirs ?? ['src']).flatMap((d) => walk(join(root, d))).map(posix);
  const wanted = new Set(files);
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true, noEmit: true, skipLibCheck: true, allowImportingTsExtensions: true, resolveJsonModule: true, types: ['node'],
  };
  const program = ts.createProgram(files, options);
  const checker = program.getTypeChecker();
  const guardsOf = o.guards ?? GUARDS;
  const globalGuards = o.globalGuards ?? GLOBAL_GUARDS;
  const rel = (f: string): string => posix(relative(root, f));
  const sources = program.getSourceFiles().filter((sf) => wanted.has(posix(sf.fileName)));

  // ---- the session modules: the static import closure of the roots ----
  const importsOf = (sf: ts.SourceFile): string[] => {
    const out: string[] = [];
    const add = (spec: ts.Expression | undefined): void => {
      if (!spec || !ts.isStringLiteralLike(spec)) return;
      const r = ts.resolveModuleName(spec.text, sf.fileName, options, ts.sys).resolvedModule?.resolvedFileName;
      if (r && wanted.has(posix(r))) out.push(posix(r));
    };
    for (const st of sf.statements) {
      if (ts.isImportDeclaration(st) && !st.importClause?.isTypeOnly) add(st.moduleSpecifier);
      if (ts.isExportDeclaration(st) && !st.isTypeOnly) add(st.moduleSpecifier);
    }
    const dyn = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) add(n.arguments[0]);
      ts.forEachChild(n, dyn);
    };
    dyn(sf);
    return out;
  };
  const byName = new Map(sources.map((sf) => [posix(sf.fileName), sf]));
  const session = new Set<string>();
  const queue = (o.roots ?? SESSION_ROOTS).map((r) => posix(resolve(root, r)));
  while (queue.length > 0) {
    const f = queue.pop()!;
    if (session.has(f) || !byName.has(f)) continue;
    session.add(f);
    queue.push(...importsOf(byName.get(f)!));
  }
  const inSession = (sf: ts.SourceFile): boolean => session.has(posix(sf.fileName));

  // ---- helpers over the syntax tree ----
  const linesOf = new Map<ts.SourceFile, string[]>();
  const lineAt = (sf: ts.SourceFile, n: ts.Node): number => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line;
  const lineJustification = (sf: ts.SourceFile, line: number): string | null => {
    let lines = linesOf.get(sf);
    if (!lines) linesOf.set(sf, (lines = sf.text.split('\n')));
    for (let l = line; l >= Math.max(0, line - 2); l--) {
      const m = (lines[l] ?? '').match(OK_COMMENT);
      if (m) return m[1].trim();
    }
    return null;
  };

  /** A function that runs right where it is: called at once, or a callback of an array method or then/catch/finally. */
  const runsInPlace = (fn: ts.Node): boolean => {
    const at = outerOf(fn);
    const p = at.parent;
    if (!p) return false;
    if (ts.isCallExpression(p) && p.expression === at) return true; // (async () => { ... })()
    if (ts.isCallExpression(p) && p.arguments.some((a) => a === at)) {
      const name = calleeName(p.expression);
      return name !== null && RUN_IN_PLACE.has(name) && ts.isPropertyAccessExpression(p.expression);
    }
    return false;
  };

  /** The qualified name of a declaration: the names of the classes, functions, methods and function-holding variables around it, and its own. */
  const qualifiedName = (d: ts.Declaration): string => {
    const names: string[] = [];
    for (let n: ts.Node | undefined = d; n && !ts.isSourceFile(n); n = n.parent) {
      const nm = (n as ts.NamedDeclaration).name;
      const named = ts.isClassDeclaration(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isVariableDeclaration(n)
        || ts.isPropertyDeclaration(n);
      if (named && nm && ts.isIdentifier(nm)) {
        // A variable counts around another declaration only when it holds a function.
        if (n !== d && ts.isVariableDeclaration(n) && !(n.initializer && isFunctionLike(unwrapped(n.initializer)))) continue;
        names.unshift(nm.text);
      }
    }
    return names.join('.');
  };
  const resolveAliasSym = (s: ts.Symbol | undefined): ts.Symbol | undefined => (s && s.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(s) : s);
  /** Whether the callee of `call` is one of `specs` (listed for module `owner`), by declaration or by type alias. */
  const isGuard = (call: ts.CallExpression, specs: readonly GuardSpec[], owner: string): boolean => {
    const name = calleeName(call.expression);
    if (name === null) return false;
    for (const spec of specs) {
      const colon = spec.indexOf(':');
      const file = colon >= 0 ? spec.slice(0, colon) : owner;
      const where = colon >= 0 ? spec.slice(colon + 1) : spec;
      if (where.startsWith('type ')) {
        const alias = checker.getTypeAtLocation(call.expression).aliasSymbol;
        if (alias && alias.name === where.slice(5) && (alias.getDeclarations() ?? []).some((d) => rel(d.getSourceFile().fileName) === file)) return true;
        continue;
      }
      if (where.split('.').pop() !== name) continue;
      const sym = resolveAliasSym(symbolOf(call.expression));
      if ((sym?.getDeclarations() ?? []).some((d) => rel(d.getSourceFile().fileName) === file && qualifiedName(d) === where)) return true;
    }
    return false;
  };

  /** Guarded, in a handler or discarded (see the top of this file). */
  const covered = (node: ts.Node, sf: ts.SourceFile): boolean => {
    const owner = rel(sf.fileName);
    const specs = [...globalGuards, ...(guardsOf[owner] ?? [])];
    let child: ts.Node = node;
    for (let p = node.parent; p && !ts.isSourceFile(p); child = p, p = p.parent) {
      if (ts.isVoidExpression(p)) return true;
      if (ts.isCallExpression(p) && p.arguments.some((a) => a === child)) {
        if (isGuard(p, specs, owner)) return true;
        const name = calleeName(p.expression);
        if (name !== null && HANDLER_REGISTRARS.has(name) && ts.isPropertyAccessExpression(p.expression)) return true;
      }
      // A function between the node and any guard further up must run right there; otherwise (stored,
      // returned, passed on) it runs later, outside that guard.
      if (isFunctionLike(p) && !runsInPlace(p)) {
        const at = outerOf(p);
        const call = at.parent;
        if (call && ts.isCallExpression(call) && call.arguments.some((a) => a === at)) {
          const name = calleeName(call.expression);
          if (isGuard(call, specs, owner) || (name !== null && HANDLER_REGISTRARS.has(name) && ts.isPropertyAccessExpression(call.expression))) return true;
        }
        return false;
      }
    }
    return false;
  };

  /** The node holding a function's justification comment (a declaration, a variable statement, a property), or null for a function that has none of its own (a callback, a closure). */
  const holderOf = (fn: ts.Node): ts.Node | null => {
    if (ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn) || ts.isGetAccessorDeclaration(fn) || ts.isSetAccessorDeclaration(fn) || ts.isConstructorDeclaration(fn)) return fn;
    const at = outerOf(fn);
    const p = at.parent;
    if (p && ts.isVariableDeclaration(p) && p.initializer === at) return p.parent?.parent ?? null; // the variable statement
    if (p && (ts.isPropertyDeclaration(p) || ts.isPropertyAssignment(p)) && p.initializer === at) return p;
    return null;
  };
  const leadingJustification = (holder: ts.Node, sf: ts.SourceFile): string | null => {
    for (const r of ts.getLeadingCommentRanges(sf.text, holder.getFullStart()) ?? []) {
      const m = sf.text.slice(r.pos, r.end).match(OK_LEADING);
      if (m) return m[1].trim();
    }
    return null;
  };
  /** The function whose body holds `node` for justification purposes: the nearest one that does not run in place. */
  const bodyOwner = (node: ts.Node): ts.Node | null => {
    for (let p = node.parent; p && !ts.isSourceFile(p); p = p.parent) {
      if (isFunctionLike(p) && !runsInPlace(p)) return p;
    }
    return null;
  };
  /** The function-wide justification covering `node`: its body owner's own, never an outer function's. */
  const functionJustification = (node: ts.Node, sf: ts.SourceFile): { reason: string; holder: ts.Node } | null => {
    const fn = bodyOwner(node);
    if (fn === null) return null;
    const holder = holderOf(fn);
    if (holder === null) return null;
    const reason = leadingJustification(holder, sf);
    return reason === null ? null : { reason, holder };
  };

  /** Whether a Playwright method: declared in Playwright's types, returning a promise. */
  const playwrightAsync = (sym: ts.Symbol | undefined, at: ts.Node): boolean => {
    const decls = sym?.getDeclarations() ?? [];
    if (decls.length === 0 || !decls.every(isPlaywrightDecl)) return false;
    const type = checker.getTypeOfSymbolAtLocation(sym!, at);
    return type.getCallSignatures().some((sig) => !!checker.getPropertyOfType(checker.getReturnTypeOfSignature(sig), 'then'));
  };
  const symbolOf = (e: ts.Expression): ts.Symbol | undefined => {
    if (ts.isPropertyAccessExpression(e)) return checker.getSymbolAtLocation(e.name);
    if (ts.isElementAccessExpression(e)) return checker.getSymbolAtLocation(e.argumentExpression) ?? checker.getSymbolAtLocation(e);
    return checker.getSymbolAtLocation(e);
  };

  /** Whether a type is (or, for a union, includes) an object type declared in Playwright's types. */
  const playwrightType = (t: ts.Type): boolean => {
    if (t.isUnion()) return t.types.some(playwrightType);
    const decls = (t.getSymbol() ?? t.aliasSymbol)?.getDeclarations() ?? [];
    return decls.length > 0 && decls.every(isPlaywrightDecl);
  };

  const out: ScanResult = { unbounded: [], justified: [], touching: [], session: [], outside: [] };
  /** Functions with a function-wide justification that accepted something: every caller is checked. */
  const justifiedFns = new Map<ts.Node, { sf: ts.SourceFile; reason: string }>();

  /** Records `node` as accepted (with which justification) or as a finding. */
  const judge = (node: ts.Node, sf: ts.SourceFile, kind: FindingKind, flag: boolean): void => {
    if (covered(node, sf)) return;
    const line = lineAt(sf, node);
    const lineWhy = lineJustification(sf, line);
    if (lineWhy !== null && lineWhy !== '') {
      out.justified.push({ file: rel(sf.fileName), line: line + 1, reason: lineWhy, scope: 'line' });
      return;
    }
    const fnWhy = functionJustification(node, sf);
    if (fnWhy !== null && fnWhy.reason !== '') {
      out.justified.push({ file: rel(sf.fileName), line: line + 1, reason: fnWhy.reason, scope: 'function' });
      justifiedFns.set(fnWhy.holder, { sf, reason: fnWhy.reason });
      return;
    }
    if (flag) {
      const lines = linesOf.get(sf) ?? sf.text.split('\n');
      out.unbounded.push({ file: rel(sf.fileName), line: line + 1, text: `[${kind}] ${lines[line].trim().slice(0, 160)}`, kind });
    }
  };

  for (const sf of sources) {
    const checked = inSession(sf);
    let touches = false;
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node)) {
        const sigDecl = checker.getResolvedSignature(node)?.getDeclaration();
        const viaSig = !!sigDecl && isPlaywrightDecl(sigDecl);
        if (viaSig || playwrightAsync(symbolOf(node.expression), node.expression)) {
          const sig = checker.getResolvedSignature(node);
          const ret = sig ? checker.getReturnTypeOfSignature(sig) : undefined;
          if (ret && checker.getPropertyOfType(ret, 'then')) {
            touches = true;
            judge(node, sf, 'call', checked);
          }
        }
      }
      if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
        // A Playwright method that is not called right here (the callee of a call is judged above).
        const at = outerOf(node);
        const isCallee = !!at.parent && ts.isCallExpression(at.parent) && at.parent.expression === at;
        if (!isCallee && playwrightAsync(symbolOf(node), node)) {
          touches = true;
          judge(node, sf, 'reference', checked);
        }
      }
      if ((ts.isAsExpression(node) || ts.isTypeAssertionExpression(node))
        && (node.type.kind === ts.SyntaxKind.AnyKeyword || node.type.kind === ts.SyntaxKind.UnknownKeyword)
        && playwrightType(checker.getTypeAtLocation(node.expression))) {
        // A Playwright object cast to any or unknown: what is called on it past the cast is not seen.
        touches = true;
        judge(node, sf, 'cast', checked);
      }
      if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'Promise') {
        // A promise that settles only when a Playwright event comes.
        let waits = false;
        const find = (n: ts.Node): void => {
          if (waits) return;
          if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && EVENT_REGISTRARS.has(n.expression.name.text)) {
            const decls = checker.getSymbolAtLocation(n.expression.name)?.getDeclarations() ?? [];
            if (decls.length > 0 && decls.every(isPlaywrightDecl)) waits = true;
          }
          ts.forEachChild(n, find);
        };
        node.arguments?.forEach(find);
        if (waits) {
          touches = true;
          judge(node, sf, 'event-wait', checked);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
    if (touches) {
      out.touching.push(rel(sf.fileName));
      if (!checked) out.outside.push(rel(sf.fileName));
    }
  }
  out.touching = [...new Set(out.touching)].sort();
  out.outside.sort();
  out.session = [...session].map(rel).sort();

  // ---- every caller of a function justified as a whole ----
  const symbolOfHolder = (h: ts.Node): ts.Symbol | undefined => {
    if (ts.isVariableStatement(h)) {
      const d = h.declarationList.declarations[0];
      return d ? checker.getSymbolAtLocation(d.name) : undefined;
    }
    const name = (h as ts.NamedDeclaration).name;
    return name ? checker.getSymbolAtLocation(name) : undefined;
  };
  const resolveAlias = (s: ts.Symbol | undefined): ts.Symbol | undefined => (s && s.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(s) : s);
  const checkedHolders = new Set<ts.Node>();
  for (;;) {
    const pending = [...justifiedFns.keys()].filter((h) => !checkedHolders.has(h));
    if (pending.length === 0) break;
    const targets = new Map<ts.Symbol, ts.Node>();
    for (const h of pending) {
      checkedHolders.add(h);
      const s = symbolOfHolder(h);
      if (s) targets.set(s, h);
    }
    for (const sf of sources) {
      if (!inSession(sf)) continue;
      const visit = (node: ts.Node): void => {
        if (ts.isIdentifier(node)) {
          const target = resolveAlias(checker.getSymbolAtLocation(node));
          const holder = target ? targets.get(target) : undefined;
          const p = node.parent;
          const declName = p && (p as ts.NamedDeclaration).name === node && (ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p) || ts.isVariableDeclaration(p) || ts.isPropertyDeclaration(p) || ts.isPropertyAssignment(p));
          const spec = p && (ts.isImportSpecifier(p) || ts.isExportSpecifier(p) || ts.isImportClause(p));
          const inType = (): boolean => {
            for (let a: ts.Node | undefined = p; a && !ts.isSourceFile(a); a = a.parent) if (ts.isTypeNode(a)) return true;
            return false;
          };
          if (holder && !declName && !spec && !inType()) {
            const ref = p && ts.isPropertyAccessExpression(p) && p.name === node ? p : node;
            const at = outerOf(ref);
            const call = at.parent && ts.isCallExpression(at.parent) && at.parent.expression === at ? at.parent : null;
            judge(call ?? ref, sf, 'caller', true);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
  }
  return out;
}

// Run directly: prints what the scan finds (node --import tsx test/unbounded-calls.ts).
if (import.meta.url === `file://${process.argv[1]}`) {
  const r = scanUnboundedCalls(join(dirname(new URL(import.meta.url).pathname), '..'));
  for (const u of r.unbounded) console.log(`${u.file}:${u.line}  ${u.text}`);
  console.log(`${r.unbounded.length} unbounded; ${r.justified.length} justified; session: ${r.session.length} modules; touching: ${r.touching.join(', ')}; outside: ${r.outside.join(', ')}`);
}
