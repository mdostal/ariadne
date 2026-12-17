// `ariadne parity scan`: everything a Next.js App Router app offers, read from its source. No browser,
// no build, no model: the same checkout always gives the same inventory. docs/parity.md.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import { extractFacts, pattern, type Facts } from './facts.ts';
import { foldRoute, INVENTORY_VERSION, routeServes, type Inventory, type Item } from './model.ts';
import { bare, MODULE, Modules, placeKey, type Place } from './modules.ts';

export interface ScanOptions {
  /** The app inside the checkout (`apps/dashboard`). Default: the checkout itself. */
  app?: string;
  /** Import specifiers of the typed server API. Default: Convex's generated `api`. */
  rpcModules?: RegExp;
  /** Switches to take as on or off wherever the source tests a name: `{ menuV2: true }`. */
  assume?: Record<string, boolean>;
}

const PAGE = /^page\.(tsx|ts|jsx|js|mdx)$/;
const SHELL = /^(layout|template|loading|error|not-found|default)\.(tsx|ts|jsx|js)$/;
const ROUTE = /^route\.(ts|js|tsx)$/;
const SKIP_DIR = /^(node_modules|\.next|\.git|__tests__|__mocks__|dist|build|coverage|public)$/;
const TEST_FILE = /\.(test|spec|stories)\.[jt]sx?$/;

/** Labels of controls that only leave or put away. */
const DISMISS = /^(cancel|close|dismiss|back|go back|not now|never mind|maybe later|skip|hide|collapse|done|ok|okay|got it|keep editing|x|×|✕)( (dialog|modal|panel|menu|preview|this|banner))?$/i;
/** Handlers that only close: a click on the backdrop is not a feature, whatever text is in front of it. */
const LEAVES = /^(\(\w*\) => )?(on)?(close|cancel|dismiss)(\(\))?$/i;

interface Entry {
  route: string;
  files: string[];
}

function walk(dir: string, each: (file: string, name: string) => void): void {
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (e.isDirectory()) {
      if (!SKIP_DIR.test(e.name)) walk(join(dir, e.name), each);
    } else if (e.isFile()) each(join(dir, e.name), e.name);
  }
}

/** `(dashboard)/posts/@modal/(.)[id]` -> `/posts/[id]`. */
export function routeOf(segments: string[]): string {
  const kept = segments.filter((s) => !/^\([^.)][^)]*\)$/.test(s) && !s.startsWith('@')).map((s) => s.replace(/^(\(\.{1,3}\))+/, ''));
  return `/${kept.join('/')}`;
}

function git(dir: string, args: string[]): string | null {
  try {
    return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

/** `{ source: '/old', destination: '/new' }` objects of the app's config and redirect tables. */
function redirectsIn(files: string[]): { source: string; destination: string }[] {
  const out = new Map<string, { source: string; destination: string }>();
  for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const visit = (n: ts.Node): void => {
      if (ts.isObjectLiteralExpression(n)) {
        const get = (k: string): string | null => {
          const p = n.properties.find((x) => ts.isPropertyAssignment(x) && x.name.getText(source).replace(/['"]/g, '') === k);
          return p && ts.isPropertyAssignment(p) && ts.isStringLiteralLike(p.initializer) ? p.initializer.text : null;
        };
        const from = get('source');
        const to = get('destination');
        const star = (s: string): string => s.replace(/:\w+\*/g, '**').replace(/:\w+(\([^)]*\))?/g, '*').replace(/\/+$/, '') || '/';
        // With `has` or `missing` it depends on the request, so it says nothing about the page.
        const always = !n.properties.some((x) => x.name && /^(has|missing)$/.test(x.name.getText(source)));
        if (always && from?.startsWith('/') && to) out.set(from, { source: star(from), destination: star(to) });
      }
      ts.forEachChild(n, visit);
    };
    visit(source);
  }
  return [...out.values()].sort((a, b) => (a.source < b.source ? -1 : 1));
}

export function scan(srcDir: string, opts: ScanOptions = {}): Inventory {
  const root = resolve(srcDir);
  const app = join(root, opts.app ?? '.');
  const appDir = [join(app, 'src', 'app'), join(app, 'app')].find((d) => existsSync(d));
  if (!appDir) throw new Error(`parity scan: no app/ or src/app/ directory under ${app}; only Next.js App Router apps can be scanned (--app names the app inside a monorepo)`);
  const rpcModules = opts.rpcModules ?? /(^|\/)_generated\/api(\.js)?$/;
  const rel = (f: string): string => relative(app, f).split(sep).join('/');

  // 1. The pages, each with the layouts around it.
  const entries: Entry[] = [];
  const shells: { dir: string; file: string }[] = [];
  const pages: { dir: string; file: string }[] = [];
  const endpoints = new Set<string>();
  const modules = new Modules(app, root, new Map(Object.entries(opts.assume ?? {})));
  walk(appDir, (file, name) => {
    const dir = file.slice(0, -name.length - 1);
    const segs = relative(appDir, dir).split(sep).filter(Boolean);
    if (segs.some((s) => s.startsWith('_'))) return;
    if (PAGE.test(name)) pages.push({ dir, file });
    else if (SHELL.test(name)) shells.push({ dir, file });
    else if (ROUTE.test(name)) {
      for (const k of modules.get(file)!.exports.keys()) if (/^(GET|POST|PUT|PATCH|DELETE)$/.test(k)) endpoints.add(`${k} ${foldRoute(routeOf(segs))}`);
    }
  });
  if (pages.length === 0) throw new Error(`parity scan: no page files under ${appDir}`);
  // A redirect wins over the page file behind it; a layout that does not render its children shows none of its pages.
  const configs = ['next.config.ts', 'next.config.js', 'next.config.mjs'].map((n) => join(app, n)).filter((f) => existsSync(f));
  const tables = configs.flatMap((f) => [...modules.get(f)!.imports.values()].map((i) => modules.resolve(f, i.spec)).filter((x) => x !== null));
  const redirects = redirectsIn([...configs, ...tables]);
  const blind = shells.filter((s) => /^(layout|template)\./.test(s.file.slice(s.dir.length + 1)) && modules.exported(s.file, 'default').some((p) => modules.component(p).some((c) => modules.dropsChildren(c))));
  const routeFor = (dir: string): string => foldRoute(routeOf(relative(appDir, dir).split(sep).filter(Boolean)));
  const served = pages.filter((p) => !redirects.some((r) => routeServes(r.source, routeFor(p.dir))) && !blind.some((b) => p.dir === b.dir || p.dir.startsWith(b.dir + sep)));
  pages.splice(0, pages.length, ...served);
  for (const p of pages) entries.push({ route: foldRoute(routeOf(relative(appDir, p.dir).split(sep).filter(Boolean))), files: [p.file] });
  // A layout is live as long as some page sits under it. It is its own entry, so shell controls do not repeat per page.
  for (const s of shells) {
    if (!pages.some((p) => p.dir === s.dir || p.dir.startsWith(s.dir + sep))) continue;
    entries.push({ route: `layout ${foldRoute(routeOf(relative(appDir, s.dir).split(sep).filter(Boolean)))}`, files: [s.file] });
  }
  entries.sort((a, b) => (a.route < b.route ? -1 : a.route > b.route ? 1 : 0));

  // 2. What each page reaches, declaration by declaration.
  const nextOf = new Map<string, Place[]>();
  const places = new Map<string, Place>();
  const reachedBy = new Map<string, Set<string>>();
  for (const e of entries) {
    const queue: Place[] = [];
    const seen = new Set<string>();
    const push = (p: Place): void => {
      const k = placeKey(p);
      if (seen.has(k)) return;
      seen.add(k);
      places.set(k, p);
      queue.push(p);
    };
    for (const f of e.files) for (const p of [...modules.exported(f, '*'), { file: f, decl: MODULE }]) push(p);
    while (queue.length) {
      const p = queue.pop()!;
      const k = placeKey(p);
      let next = nextOf.get(k);
      if (!next) nextOf.set(k, (next = modules.next(p)));
      for (const n of next) push(n);
    }
    for (const k of seen) {
      let r = reachedBy.get(k);
      if (!r) reachedBy.set(k, (r = new Set()));
      r.add(e.route);
    }
  }

  // 3. The facts of each live declaration.
  const facts = new Map<string, Facts>();
  for (const [k, p] of places) {
    const m = modules.get(p.file);
    const d = m?.decls.get(p.decl);
    if (!m || !d) continue;
    facts.set(k, extractFacts(m, d, {
      isRpc: (name) => modules.isRpc(p.file, name, rpcModules),
      isServerAction: (name) => modules.named(p.file, name).some((t) => modules.get(t.file)!.server),
      constant: (name) => constantOf(modules, p.file, name),
    }));
  }
  const callsOf = resolver(modules, facts);

  // 4. The inventory.
  const routeSets: string[][] = [];
  const setIndex = new Map<string, number>();
  const routesOf = (key: string): number => {
    const list = [...(reachedBy.get(key) ?? [])].sort();
    const id = list.join('\n');
    let i = setIndex.get(id);
    if (i === undefined) {
      i = routeSets.push(list) - 1;
      setIndex.set(id, i);
    }
    return i;
  };
  const mergeRoutes = (keys: Iterable<string>): number => {
    const all = new Set<string>();
    for (const k of keys) for (const r of reachedBy.get(k) ?? []) all.add(r);
    const list = [...all].sort();
    const id = list.join('\n');
    let i = setIndex.get(id);
    if (i === undefined) setIndex.set(id, (i = routeSets.push(list) - 1));
    return i;
  };
  const blank = { labels: [], element: '', handler: '', target: null, calls: [], choices: [], dismiss: false, noop: false, unnamed: false };
  const items: Item[] = [];
  for (const p of pages) {
    const route = foldRoute(routeOf(relative(appDir, p.dir).split(sep).filter(Boolean)));
    items.push({ ...blank, kind: 'page', name: route, file: rel(p.file), line: 1, symbol: 'page', routes: routesOf(placeKey({ file: p.file, decl: MODULE })) });
  }
  const pageRoutes = [...new Set(items.map((i) => i.name))];
  const doors = new Map<string, { file: string; line: number; symbol: string; from: Set<string> }>();
  const calls = new Map<string, { file: string; line: number; symbol: string; from: Set<string> }>();
  const note = (map: typeof doors, name: string, p: Place, line: number, key: string): void => {
    const at = map.get(name);
    if (at) at.from.add(key);
    else map.set(name, { file: rel(p.file), line, symbol: p.decl, from: new Set([key]) });
  };
  const sorted = [...facts].sort(([a], [b]) => (a < b ? -1 : 1));
  /** The page a link leads to: the one written the same way, else the one with the fewest dynamic segments that serves it. */
  const pageFor = (target: string): string | null => {
    const path = target.split('?')[0];
    if (pageRoutes.includes(path)) return path;
    const hits = pageRoutes.filter((r) => routeServes(r, path)).sort((a, b) => (a.match(/\*/g)?.length ?? 0) - (b.match(/\*/g)?.length ?? 0));
    return hits[0] ?? null;
  };
  for (const [key, f] of sorted) {
    const p = places.get(key)!;
    const file = rel(p.file);
    for (const c of f.calls) note(calls, c.name, p, c.line, key);
    for (const l of f.links) {
      const page = pageFor(l.target);
      if (!page) continue;
      note(doors, page, p, l.line, key);
      const tab = l.target.split('?')[1];
      if (tab) note(doors, `${page}?${tab}`, p, l.line, key);
    }
    for (const c of f.controls) {
      const reached = new Set([...c.calls, ...callsOf(key, c.refs)]);
      const label = c.labels[0] ?? (c.icon ? `[${c.icon}]` : c.target ?? '');
      items.push({
        kind: 'control', name: label || `(${c.element})`, file, line: c.line, symbol: p.decl, labels: c.labels, element: c.element, handler: c.handler,
        target: c.target, calls: [...reached].sort(), choices: [], routes: routesOf(key),
        dismiss: reached.size === 0 && ((c.labels.length > 0 && c.labels.every((l) => DISMISS.test(l))) || LEAVES.test(c.handler)),
        noop: c.noop,
        unnamed: c.labels.length === 0 && reached.size === 0 && c.target === null,
      });
    }
    for (const c of f.choices) items.push({ ...blank, kind: 'choices', name: c.labels.slice(0, 4).join(' / '), file, line: c.line, symbol: p.decl, choices: [...new Set(c.labels)], routes: routesOf(key) });
  }
  for (const [kind, map] of [['door', doors], ['call', calls]] as const) {
    for (const [name, at] of [...map].sort(([a], [b]) => (a < b ? -1 : 1))) items.push({ ...blank, kind, name, file: at.file, line: at.line, symbol: at.symbol, routes: mergeRoutes(at.from) });
  }

  // 5. Files with controls that no page reaches.
  const live = new Set([...places.values()].map((p) => p.file));
  const deadFiles: string[] = [];
  let files = 0;
  walk(existsSync(join(app, 'src')) ? join(app, 'src') : app, (file, name) => {
    if (!/\.(tsx|jsx|js)$/.test(name) || TEST_FILE.test(name)) return;
    files++;
    if (!live.has(file) && /\bon(Click|Select|Submit|Change)=|\bhref=/.test(readFileSync(file, 'utf8'))) deadFiles.push(rel(file));
  });
  const status = git(app, ['status', '--porcelain', '--untracked-files=no', '--', '.']);
  return {
    version: INVENTORY_VERSION,
    app: opts.app ?? '.',
    commit: git(app, ['rev-parse', 'HEAD']),
    dirty: status !== null && status !== '',
    assumed: opts.assume ?? {},
    scannedAt: new Date().toISOString(),
    routeSets,
    redirects,
    endpoints: [...endpoints].sort(),
    items,
    stats: { files, liveFiles: live.size, pages: pages.length, deadFiles, unresolved: [...modules.unresolved].sort() },
  };
}

/** A string constant, or a member of a constant object, in this file or where it is imported from. */
function constantOf(modules: Modules, file: string, name: string): string | null {
  const member = name.split('.')[1];
  for (const p of modules.named(file, name)) {
    const n = modules.get(p.file)?.decls.get(p.decl)?.nodes[0];
    if (!n || !ts.isVariableDeclaration(n) || !n.initializer) continue;
    let v: ts.Node = bare(n.initializer);
    if (ts.isCallExpression(v) && v.arguments[0] && /^Object\.freeze$/.test(v.expression.getText())) v = bare(v.arguments[0]);
    if (ts.isObjectLiteralExpression(v)) {
      const f = v.properties.find((x) => x.name?.getText().replace(/['"]/g, '') === member);
      return f && ts.isPropertyAssignment(f) ? pattern(f.initializer) : null;
    }
    // `import * as routes`: the member is the constant itself.
    if (!member || p.decl === member) return pattern(v as ts.Expression);
  }
  return null;
}

/**
 * Follows a handler's names to the server calls behind them: through local functions, custom hooks,
 * context, props handed down by a parent, and imported helpers.
 */
function resolver(modules: Modules, facts: Map<string, Facts>): (key: string, refs: string[]) => Set<string> {
  type Pass = Facts['passes'][number] & { key: string };
  const users = new Map<string, Pass[]>();
  const providers = new Map<string, Pass[]>();
  const push = (map: Map<string, Pass[]>, p: Place, pass: Pass): void => {
    const k = placeKey(p);
    map.set(k, [...(map.get(k) ?? []), pass]);
  };
  for (const [key, f] of facts) {
    const file = key.split('|')[0];
    for (const pass of f.passes) {
      if (pass.prop === 'value' && /\.Provider$/.test(pass.component)) for (const p of modules.named(file, pass.component.split('.')[0])) push(providers, p, { ...pass, key });
      else for (const p of modules.named(file, pass.component)) for (const c of modules.component(p)) push(users, c, { ...pass, key });
    }
  }
  const memo = new Map<string, Set<string>>();
  const follow = (key: string, ref: string, depth: number, trail: Set<string>): Set<string> => {
    const id = `${key}#${ref}`;
    const known = memo.get(id);
    if (known) return known;
    const out = new Set<string>();
    if (depth > 9 || trail.has(id)) return out;
    trail.add(id);
    const add = (calls: Iterable<string>, at = key, refs: Iterable<string> = []): void => {
      for (const x of calls) out.add(x);
      for (const r of refs) if (at !== key || r !== ref) for (const x of follow(at, r, depth + 1, trail)) out.add(x);
    };
    const f = facts.get(key);
    const file = key.split('|')[0];
    const [name, member] = ref.split('.');

    /** The value of a context, as some provider sets it. */
    const context = (at: string, ctx: string, want: string | undefined): void => {
      for (const p of modules.named(at.split('|')[0], ctx)) {
        for (const v of providers.get(placeKey(p)) ?? []) {
          const m = want ? v.members?.get(want) : undefined;
          if (m) add(m.calls, v.key, m.refs);
          else if (!v.members || !want) add(v.calls, v.key, v.refs.map((r) => (want && !r.includes('.') ? `${r}.${want}` : r)));
        }
      }
    };
    /** What a hook gives back, or one member of it. */
    const hook = (hookName: string, want: string | undefined): void => {
      for (const h of modules.named(file, hookName)) {
        const hk = placeKey(h);
        const hf = facts.get(hk);
        if (!hf) continue;
        const whole = hf.returns.get('');
        const part = want ? hf.returns.get(want) : undefined;
        if (part) add(part.calls, hk, part.refs);
        else if (whole) {
          const ctx = whole.refs.find((r) => /Context|Ctx/.test(r));
          if (whole.refs.includes('useContext') || whole.refs.includes('use')) {
            for (const r of whole.refs) if (!/^use(Context)?$/.test(r)) context(hk, r, want);
          } else {
            add(whole.calls, hk, whole.refs.map((r) => (want && hf.bindings.has(r) ? `${r}.${want}` : r)));
            if (ctx) context(hk, ctx, want);
          }
        } else if (!want) for (const x of hf.returns.values()) add(x.calls, hk, x.refs);
      }
    };
    const prop = (want: string): void => {
      for (const u of users.get(key) ?? []) {
        if (u.prop === want) add(u.calls, u.key, u.refs);
        else if (u.prop === '*') {
          const m = u.members?.get(want);
          if (m) add(m.calls, u.key, m.refs);
          else if (!u.members) add([], u.key, u.refs.map((r) => (r.includes('.') ? r : `${r}.${want}`)));
        }
      }
    };

    const b = f?.bindings.get(name);
    if (b) {
      add(b.calls, key, b.refs);
      if (b.refs.has('useContext') || b.refs.has('use')) for (const r of b.refs) context(key, r, b.member ?? member);
      if (b.hook) hook(b.hook.name, b.hook.member ?? member);
    } else if (f?.props.has(name)) prop(f.props.get(name)!);
    else if (f?.propsNames.has(name) && member) prop(member);
    else {
      for (const p of modules.named(file, ref)) {
        const k = placeKey(p);
        const pf = facts.get(k);
        // A helper function: everything it calls. A component or hook named in a handler is not followed.
        if (!pf || k === key || /^([A-Z][a-z]|use[A-Z])/.test(p.decl)) continue;
        add(pf.calls.map((c) => c.name), k, [...(modules.linked(p)?.refs ?? [])].filter((r) => !pf.bindings.has(r.split('.')[0])));
      }
    }
    trail.delete(id);
    if (trail.size === 0 || out.size) memo.set(id, out);
    return out;
  };
  return (key, refs) => {
    const out = new Set<string>();
    for (const r of refs) for (const c of follow(key, r, 0, new Set())) out.add(c);
    return out;
  };
}
