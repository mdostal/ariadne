// The module graph of a source checkout, down to single top-level declarations: which component or
// function refers to which, through imports, re-exports and dynamic imports. The scan walks it from the
// pages, so code that nothing renders any more does not count as a feature that is still there.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import ts from 'typescript';

/** The statements of a file that are not declarations: they run whenever the file is loaded. */
export const MODULE = '#module';

export interface DynamicImport {
  spec: string;
  /** The export picked with `.then((m) => m.X)`; null: the default export, or all of them. */
  name: string | null;
}

export interface Decl {
  name: string;
  nodes: ts.Node[];
  refs: Set<string>;
  dynamic: DynamicImport[];
  /** Its children slots are pruned and `refs` filled (Modules.linked). */
  linked: boolean;
}

export interface Module {
  file: string;
  source: ts.SourceFile;
  /** `'use server'`: its exports are server functions. */
  server: boolean;
  decls: Map<string, Decl>;
  imports: Map<string, { spec: string; name: string }>;
  exports: Map<string, { local: string } | { spec: string; name: string }>;
  stars: string[];
  /** Imports with no names: loaded for their effects. */
  effects: string[];
}

export interface Place {
  file: string;
  decl: string;
}
export const placeKey = (p: Place): string => `${p.file}|${p.decl}`;

const EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.mts', '.mjs'];

/** Strips what does not change a value: parentheses, casts, `!`, `satisfies`. */
export function bare(node: ts.Node): ts.Node {
  let n = node;
  while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || ts.isSatisfiesExpression(n) || ts.isTypeAssertionExpression(n)) n = n.expression;
  return n;
}

/** Nodes that never run or never show. Filled when a module is read (`markDead`) and linked (`Modules.prune`). */
const DEAD = new WeakSet<ts.Node>();

/** Visits the children of `node` that can run: no types, and nothing marked dead. */
export function eachLive(node: ts.Node, visit: (n: ts.Node) => void): void {
  ts.forEachChild(node, (c) => {
    if (DEAD.has(c) || ts.isTypeNode(c) || ts.isInterfaceDeclaration(c) || ts.isTypeAliasDeclaration(c) || ts.isTypeParameterDeclaration(c)) return;
    visit(c);
  });
}

/** The function of `const X = memo(forwardRef((props) => …))`. */
export function functionIn(node: ts.Node): ts.FunctionLikeDeclaration | null {
  const n = bare(node);
  if (ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n)) return n;
  if (ts.isVariableDeclaration(n)) return n.initializer ? functionIn(n.initializer) : null;
  if (ts.isCallExpression(n) && n.arguments[0] && !/(^|\.)(dynamic|lazy|createContext|useState|useMemo|useReducer|useRef)$/.test(n.expression.getText())) return functionIn(n.arguments[0]);
  return null;
}

/**
 * Marks what is written but cannot run: the dead side of a fixed condition (`false && <X/>`, also through
 * a constant of the file), what follows an unconditional return, and local functions nobody refers to.
 * `assume` gives switches a value: with `menuV2` true, `menuV2 ? <New /> : <Old />` shows New only.
 */
function markDead(source: ts.SourceFile, assume: ReadonlyMap<string, boolean>): void {
  const fixed = new Map<string, boolean>();
  const uses = new Map<string, ts.Identifier[]>();
  const locals: { name: string; node: ts.Node }[] = [];
  const collect = (n: ts.Node, depth: number): void => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
      const k = bare(n.initializer).kind;
      if (ts.getCombinedNodeFlags(n) & ts.NodeFlags.Const && (k === ts.SyntaxKind.FalseKeyword || k === ts.SyntaxKind.TrueKeyword)) fixed.set(n.name.text, k === ts.SyntaxKind.TrueKeyword);
      if (depth > 0 && (ts.isArrowFunction(bare(n.initializer)) || ts.isFunctionExpression(bare(n.initializer)))) locals.push({ name: n.name.text, node: n });
    }
    if (ts.isFunctionDeclaration(n) && n.name && depth > 0) locals.push({ name: n.name.text, node: n });
    if (ts.isIdentifier(n)) uses.set(n.text, [...(uses.get(n.text) ?? []), n]);
    ts.forEachChild(n, (c) => collect(c, depth + (ts.isFunctionLike(n) ? 1 : 0)));
  };
  collect(source, 0);
  const value = (node: ts.Node): boolean | null => {
    const n = bare(node);
    if (n.kind === ts.SyntaxKind.FalseKeyword) return false;
    if (n.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (ts.isPrefixUnaryExpression(n) && n.operator === ts.SyntaxKind.ExclamationToken) {
      const v = value(n.operand);
      return v === null ? null : !v;
    }
    if (ts.isBinaryExpression(n)) {
      const [l, r] = [value(n.left), value(n.right)];
      if (n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return l === false || r === false ? false : l && r;
      if (n.operatorToken.kind === ts.SyntaxKind.BarBarToken) return l === true || r === true ? true : l === false && r === false ? false : null;
    }
    return ts.isIdentifier(n) ? (assume.get(n.text) ?? fixed.get(n.text) ?? null) : null;
  };
  /** True when nothing after this statement runs. */
  const ends = (x: ts.Statement | undefined): boolean => {
    if (!x) return false;
    if (ts.isReturnStatement(x) || ts.isThrowStatement(x)) return true;
    if (ts.isBlock(x)) return x.statements.some(ends);
    if (!ts.isIfStatement(x)) return false;
    const v = value(x.expression);
    return v === null ? ends(x.thenStatement) && ends(x.elseStatement) : ends(v ? x.thenStatement : x.elseStatement);
  };
  const walk = (n: ts.Node): void => {
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && value(n.left) === false) DEAD.add(n.right);
    if (ts.isConditionalExpression(n)) {
      const v = value(n.condition);
      if (v !== null) DEAD.add(v ? n.whenFalse : n.whenTrue);
    }
    if (ts.isIfStatement(n)) {
      const v = value(n.expression);
      if (v === false) DEAD.add(n.thenStatement);
      if (v === true && n.elseStatement) DEAD.add(n.elseStatement);
    }
    if (ts.isBlock(n)) {
      const end = n.statements.findIndex(ends);
      if (end >= 0) for (const x of n.statements.slice(end + 1)) if (!ts.isFunctionDeclaration(x)) DEAD.add(x);
    }
    ts.forEachChild(n, walk);
  };
  walk(source);
  for (const l of locals) if (!(uses.get(l.name) ?? []).some((u) => u.pos < l.node.pos || u.end > l.node.end)) DEAD.add(l.node);
}

function dynamicImport(node: ts.Node): DynamicImport | null {
  if (!ts.isCallExpression(node) || node.expression.kind !== ts.SyntaxKind.ImportKeyword) return null;
  const arg = node.arguments[0];
  if (!arg || !ts.isStringLiteralLike(arg)) return null;
  // import('x').then((m) => m.Foo) and .then((m) => ({ default: m.Foo }))
  const access = node.parent;
  const then = access && ts.isPropertyAccessExpression(access) && access.name.text === 'then' ? access.parent : null;
  if (then && ts.isCallExpression(then)) {
    const fn = then.arguments[0];
    const param = fn && ts.isArrowFunction(fn) ? fn.parameters[0]?.name : undefined;
    if (fn && ts.isArrowFunction(fn) && param && ts.isIdentifier(param)) {
      let name: string | null = null;
      const find = (n: ts.Node): void => {
        if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === param.text) name ??= n.name.text;
        else ts.forEachChild(n, find);
      };
      find(fn.body);
      return { spec: arg.text, name };
    }
  }
  return { spec: arg.text, name: null };
}

/** The identifiers a piece of code refers to (not property names, not attribute names, not types). */
export function references(node: ts.Node, into: Set<string>, dynamic?: DynamicImport[]): void {
  const visit = (n: ts.Node): void => {
    if (ts.isIdentifier(n)) {
      const p = n.parent;
      if (ts.isPropertyAccessExpression(p) && p.name === n) return;
      if ((ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p) || ts.isPropertyDeclaration(p)) && p.name === n) return;
      if (ts.isJsxAttribute(p)) return;
      // `<nav>` is an element, not the constant `nav`.
      if ((ts.isJsxOpeningLikeElement(p) || ts.isJsxClosingElement(p)) && /^[a-z]/.test(n.text)) return;
      if (ts.isBindingElement(p) && p.propertyName === n) return;
      into.add(n.text);
      return;
    }
    // `post.publish`, `<Panels.Editor>`, `this.props.onSave`: the member is kept with its root.
    if (ts.isPropertyAccessExpression(n)) {
      if (ts.isIdentifier(n.expression)) return void into.add(`${n.expression.text}.${n.name.text}`);
      if (ts.isPropertyAccessExpression(n.expression) && n.expression.getText() === 'this.props') return void into.add(`props.${n.name.text}`);
    }
    const d = dynamic ? dynamicImport(n) : null;
    if (d) dynamic!.push(d);
    eachLive(n, visit);
  };
  visit(node);
}

function bindingNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap((e) => (ts.isOmittedExpression(e) ? [] : bindingNames(e.name)));
}

const has = (node: ts.Node, kind: ts.SyntaxKind): boolean => ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind);

export function parseModule(file: string, text: string, assume: ReadonlyMap<string, boolean> = new Map()): Module {
  // Plain .js files may hold JSX; in .ts files `<T>x` is a cast.
  const kind = /\.m?ts$/.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.TSX;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  markDead(source, assume);
  const first = source.statements[0];
  const m: Module = { file, source, server: !!first && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) && first.expression.text === 'use server', decls: new Map(), imports: new Map(), exports: new Map(), stars: [], effects: [] };
  const declare = (name: string, node: ts.Node): void => {
    const d = m.decls.get(name) ?? { name, nodes: [], refs: new Set<string>(), dynamic: [], linked: false };
    d.nodes.push(node);
    m.decls.set(name, d);
  };
  const later: ts.Statement[] = [];
  for (const s of source.statements) {
    if (ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier)) {
      const spec = s.moduleSpecifier.text;
      const c = s.importClause;
      if (!c) m.effects.push(spec);
      if (!c || c.isTypeOnly) continue;
      if (c.name) m.imports.set(c.name.text, { spec, name: 'default' });
      const b = c.namedBindings;
      if (b && ts.isNamespaceImport(b)) m.imports.set(b.name.text, { spec, name: '*' });
      else if (b) for (const e of b.elements) if (!e.isTypeOnly) m.imports.set(e.name.text, { spec, name: (e.propertyName ?? e.name).text });
    } else if (ts.isExportDeclaration(s)) {
      if (s.isTypeOnly) continue;
      const spec = s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier) ? s.moduleSpecifier.text : null;
      if (!s.exportClause) {
        if (spec) m.stars.push(spec);
      } else if (ts.isNamespaceExport(s.exportClause)) {
        if (spec) m.exports.set(s.exportClause.name.text, { spec, name: '*' });
      } else {
        for (const e of s.exportClause.elements) {
          const name = (e.propertyName ?? e.name).text;
          m.exports.set(e.name.text, spec ? { spec, name } : { local: name });
        }
      }
    } else if (ts.isExportAssignment(s)) {
      const e = bare(s.expression);
      if (ts.isIdentifier(e)) m.exports.set('default', { local: e.text });
      else {
        declare('default', s.expression);
        m.exports.set('default', { local: 'default' });
      }
    } else if (ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s) || ts.isEnumDeclaration(s)) {
      const isDefault = has(s, ts.SyntaxKind.DefaultKeyword);
      const name = s.name?.text ?? 'default';
      declare(name, s);
      if (has(s, ts.SyntaxKind.ExportKeyword)) m.exports.set(isDefault ? 'default' : name, { local: name });
    } else if (ts.isVariableStatement(s)) {
      for (const d of s.declarationList.declarations) {
        for (const name of bindingNames(d.name)) {
          declare(name, d);
          if (has(s, ts.SyntaxKind.ExportKeyword)) m.exports.set(name, { local: name });
        }
      }
    } else if (!ts.isInterfaceDeclaration(s) && !ts.isTypeAliasDeclaration(s)) later.push(s);
  }
  for (const s of later) {
    // `Panel.displayName = '…'` belongs to Panel: it must not keep Panel alive.
    const e = ts.isExpressionStatement(s) && ts.isBinaryExpression(s.expression) && ts.isPropertyAccessExpression(s.expression.left) ? s.expression.left.expression : null;
    declare(e && ts.isIdentifier(e) && m.decls.has(e.text) ? e.text : MODULE, s);
  }
  return m;
}

interface Alias {
  prefix: string;
  wildcard: boolean;
  targets: string[];
}

/** `"@/*": ["./src/*"]` of a tsconfig, resolved, through `extends`. Comments and trailing commas are allowed. */
function pathAliases(file: string, seen = new Set<string>()): Alias[] {
  if (seen.has(file) || !existsSync(file)) return [];
  seen.add(file);
  const { config } = ts.readConfigFile(file, (f) => readFileSync(f, 'utf8'));
  const dir = dirname(file);
  const own = config?.compilerOptions?.paths as Record<string, string[]> | undefined;
  if (own) {
    const base = resolve(dir, config.compilerOptions.baseUrl ?? '.');
    return Object.entries(own).map(([k, v]) => ({ prefix: k.replace(/\*$/, ''), wildcard: k.endsWith('*'), targets: v.map((t) => resolve(base, t.replace(/\*$/, ''))) }));
  }
  // The last config that sets `paths` wins.
  for (const e of [config?.extends ?? []].flat().reverse() as string[]) {
    const at = resolve(dir, e);
    const hit = pathAliases(e.startsWith('.') || e.startsWith('/') ? (existsSync(at) && statSync(at).isFile() ? at : `${at}.json`) : join(dir, 'node_modules', e), seen);
    if (hit.length) return hit;
  }
  return [];
}

/** The packages of the monorepo around the app, by name. */
function workspacePackages(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const look = (dir: string, depth: number): void => {
    const file = join(dir, 'package.json');
    if (existsSync(file)) {
      try {
        const name = (JSON.parse(readFileSync(file, 'utf8')) as { name?: string }).name;
        if (name) out.set(name, dir);
      } catch {
        // Not a package.
      }
    }
    if (depth === 0) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isDirectory() && !/^(node_modules|\..*|dist|build)$/.test(e.name)) look(join(dir, e.name), depth - 1);
  };
  look(root, 2);
  return out;
}

/** Reads and links the modules of one app on demand. */
export class Modules {
  private readonly cache = new Map<string, Module | null>();
  private readonly resolved = new Map<string, string | null>();
  private readonly aliases: Alias[];
  private readonly packages: Map<string, string>;
  readonly unresolved = new Set<string>();

  /** `root`: the checkout around the app, for the packages of a monorepo. `assume`: switches taken as on or off. */
  constructor(appDir: string, root = appDir, private readonly assume: ReadonlyMap<string, boolean> = new Map()) {
    const config = ['tsconfig.json', 'jsconfig.json'].map((n) => join(appDir, n)).find((f) => existsSync(f));
    this.aliases = config ? pathAliases(config) : [];
    this.packages = workspacePackages(root);
  }

  get(file: string): Module | null {
    let m = this.cache.get(file);
    if (m === undefined) {
      m = /\.(d\.ts|json|css|svg|png)$/.test(file) ? null : parseModule(file, readFileSync(file, 'utf8'), this.assume);
      this.cache.set(file, m);
    }
    return m;
  }

  private onDisk(path: string): string | null {
    if (/\.[a-z]+$/i.test(path) && existsSync(path) && statSync(path).isFile()) return path;
    const bases = /\.[mc]?jsx?$/.test(path) ? [path, path.replace(/\.[mc]?jsx?$/, '')] : [path];
    for (const b of bases) for (const e of EXTENSIONS) if (existsSync(b + e)) return b + e;
    for (const e of EXTENSIONS) if (existsSync(join(path, `index${e}`))) return join(path, `index${e}`);
    return null;
  }

  /** Where a workspace package says it starts. */
  private entry(dir: string): string[] {
    const p = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { source?: string; main?: string; exports?: unknown };
    const dot = p.exports && typeof p.exports === 'object' ? ((p.exports as Record<string, unknown>)['.'] ?? p.exports) : p.exports;
    const found = (x: unknown): string[] => (typeof x === 'string' ? [x] : x && typeof x === 'object' ? Object.values(x).flatMap(found) : []);
    return [p.source, ...found(dot), p.main].filter((x): x is string => typeof x === 'string').filter((x) => !x.endsWith('.d.ts')).map((x) => join(dir, x));
  }

  /** The file an import leads to; null for a package, a generated file or one that is not there. */
  resolve(from: string, spec: string): string | null {
    const key = spec.startsWith('.') ? `${dirname(from)}|${spec}` : spec;
    const known = this.resolved.get(key);
    if (known !== undefined) return known;
    let local = spec.startsWith('.');
    let hit = local ? this.onDisk(resolve(dirname(from), spec)) : null;
    if (!local) {
      for (const a of this.aliases) {
        if (a.wildcard ? !spec.startsWith(a.prefix) : spec !== a.prefix) continue;
        local = true;
        for (const t of a.targets) hit ??= this.onDisk(a.wildcard ? join(t, spec.slice(a.prefix.length)) : t);
        if (hit) break;
      }
      const name = spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/');
      const dir = hit ? undefined : this.packages.get(name);
      if (dir) {
        local = true;
        const sub = spec.slice(name.length + 1);
        const tries = sub ? [join(dir, sub), join(dir, 'src', sub)] : [...this.entry(dir), join(dir, 'src', 'index'), join(dir, 'index')];
        for (const t of tries) hit ??= this.onDisk(t);
      }
    }
    if (local && !hit && !/_generated\//.test(spec)) this.unresolved.add(spec);
    this.resolved.set(key, hit);
    return hit;
  }

  /** Where an exported name is declared, through any number of re-exports. `*` gives every export. */
  exported(file: string, name: string, seen = new Set<string>()): Place[] {
    const key = `${file}|${name}`;
    if (seen.has(key)) return [];
    seen.add(key);
    const m = this.get(file);
    if (!m) return [];
    if (name === '*') {
      const own = [...m.exports.keys()].flatMap((n) => this.exported(file, n, seen));
      const starred = m.stars.flatMap((s) => {
        const t = this.resolve(file, s);
        return t ? this.exported(t, '*', seen) : [];
      });
      return [...own, ...starred];
    }
    const e = m.exports.get(name);
    if (e && 'spec' in e) {
      const t = this.resolve(file, e.spec);
      return t ? this.exported(t, e.name, seen) : [];
    }
    if (e) return this.named(file, e.local);
    for (const s of m.stars) {
      const t = this.resolve(file, s);
      const hit = t ? this.exported(t, name, seen) : [];
      if (hit.length) return hit;
    }
    return [];
  }

  /** What a name in a file stands for: a declaration of the file, or the import behind it. */
  named(file: string, name: string): Place[] {
    const m = this.get(file);
    if (!m) return [];
    const [root, member] = name.split('.');
    if (m.decls.has(root)) return [{ file, decl: root }];
    const i = m.imports.get(root);
    if (!i) return [];
    const t = this.resolve(file, i.spec);
    // `import * as Panels`: `<Panels.Editor>` leads to Editor alone.
    return t ? this.exported(t, i.name === '*' && member ? member : i.name) : [];
  }

  /** True when a name is the typed server API, imported directly or through re-exports of the app. */
  isRpc(file: string, name: string, rpc: RegExp, depth = 0): boolean {
    const m = this.get(file);
    const i = m?.imports.get(name);
    if (i) return rpc.test(i.spec) || (depth < 4 && this.reexportsRpc(this.resolve(file, i.spec), i.name, rpc, depth));
    return false;
  }

  private reexportsRpc(file: string | null, name: string, rpc: RegExp, depth: number): boolean {
    const m = file ? this.get(file) : null;
    if (!file || !m) return false;
    const e = m.exports.get(name);
    if (e && 'local' in e) return this.isRpc(file, e.local, rpc, depth + 1);
    if (e) return rpc.test(e.spec) || this.reexportsRpc(this.resolve(file, e.spec), e.name, rpc, depth + 1);
    return depth < 4 && m.stars.some((s) => rpc.test(s) || this.reexportsRpc(this.resolve(file, s), name, rpc, depth + 1));
  }

  /** The component behind `memo(X)`, `dynamic(() => import('./X'))` and `lazy(…)`. */
  component(place: Place, depth = 0): Place[] {
    const n = this.get(place.file)?.decls.get(place.decl)?.nodes[0];
    if (!n || depth > 4 || functionIn(n)) return [place];
    const init = bare(ts.isVariableDeclaration(n) && n.initializer ? n.initializer : n);
    if (ts.isIdentifier(init)) return this.named(place.file, init.text).flatMap((p) => this.component(p, depth + 1));
    if (!ts.isCallExpression(init) || !init.arguments[0]) return [place];
    const dyn: DynamicImport[] = [];
    references(init, new Set(), dyn);
    const inner = dyn.length
      ? dyn.flatMap((d) => {
          const t = this.resolve(place.file, d.spec);
          return t ? this.exported(t, d.name ?? 'default') : [];
        })
      : ts.isIdentifier(bare(init.arguments[0])) ? this.named(place.file, (bare(init.arguments[0]) as ts.Identifier).text) : [];
    return inner.length ? inner.flatMap((p) => this.component(p, depth + 1)) : [place];
  }

  /** True when a component takes no notice of its children: what is written inside it never shows. */
  dropsChildren(place: Place): boolean {
    const decl = this.linked(place);
    const fn = decl?.nodes[0] ? functionIn(decl.nodes[0]) : null;
    if (!fn?.body) return false;
    const p = fn.parameters[0]?.name;
    if (!p) return true;
    if (ts.isArrayBindingPattern(p) || (ts.isObjectBindingPattern(p) && p.elements.some((e) => e.dotDotDotToken))) return false;
    const refs = new Set<string>();
    references(fn.body, refs);
    if (ts.isIdentifier(p)) return !refs.has(p.text) && !refs.has(`${p.text}.children`);
    const own = p.elements.find((e) => (e.propertyName ?? e.name).getText() === 'children');
    return !own || !refs.has(own.name.getText()) && ![...refs].some((r) => r.startsWith(`${own.name.getText()}.`));
  }

  /** A declaration with its references, after cutting the children of components that drop them. */
  linked(place: Place): Decl | null {
    const d = this.get(place.file)?.decls.get(place.decl);
    if (!d) return null;
    if (d.linked) return d;
    d.linked = true;
    const prune = (n: ts.Node): void => {
      if (ts.isJsxElement(n)) {
        const tag = n.openingElement.tagName.getText();
        const to = /^[A-Z]/.test(tag) && !/\.Provider$/.test(tag) ? this.named(place.file, tag).flatMap((p) => this.component(p)) : [];
        if (to.length && to.every((p) => placeKey(p) !== placeKey(place) && this.dropsChildren(p))) for (const c of n.children) DEAD.add(c);
      }
      eachLive(n, prune);
    };
    for (const n of d.nodes) prune(n);
    for (const n of d.nodes) references(n, d.refs, d.dynamic);
    return d;
  }

  /** The declarations one declaration leads to. */
  next(place: Place): Place[] {
    const m = this.get(place.file);
    if (!m) return [];
    const out: Place[] = [];
    if (place.decl === MODULE) {
      for (const s of m.effects) {
        const t = this.resolve(place.file, s);
        if (t) out.push({ file: t, decl: MODULE });
      }
    } else out.push({ file: place.file, decl: MODULE });
    const d = this.linked(place);
    if (!d) return out;
    for (const r of d.refs) if (r !== place.decl) out.push(...this.named(place.file, r));
    for (const dyn of d.dynamic) {
      const t = this.resolve(place.file, dyn.spec);
      if (!t) continue;
      const hit = this.exported(t, dyn.name ?? 'default');
      out.push(...(hit.length ? hit : this.exported(t, '*')));
    }
    return out;
  }
}
