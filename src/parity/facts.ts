// What one top-level declaration offers a person and asks of the server: its controls, lists of
// choices, links, server calls, and how its handlers hang together.
import ts from 'typescript';
import { bare, eachLive, functionIn, references, type Decl, type Module } from './modules.ts';

export interface RawControl {
  line: number;
  element: string;
  labels: string[];
  handler: string;
  target: string | null;
  /** Names the handler refers to, resolved to server calls later. */
  refs: string[];
  calls: string[];
  /** An icon child, when there is no text. */
  icon: string | null;
  /** The handler is there and does nothing. */
  noop: boolean;
}

export interface Binding {
  refs: Set<string>;
  calls: Set<string>;
  /** `const { publish } = usePost()`: the hook, and the member taken from it (null: the whole result). */
  hook: { name: string; member: string | null } | null;
  /** The member a destructured name was taken from. */
  member?: string;
}

/** The fields of an object literal, each with what it refers to. */
export type Members = Map<string, { refs: string[]; calls: string[] }>;

export interface Facts {
  controls: RawControl[];
  choices: { line: number; labels: string[] }[];
  links: { target: string; line: number }[];
  calls: { name: string; line: number }[];
  bindings: Map<string, Binding>;
  /** Component props passed on: `<Editor onSave={save}>` gives Editor the parent's `save`. `*`: spread. */
  passes: { component: string; prop: string; refs: string[]; calls: string[]; members: Members | null }[];
  /** The component's props: local name to prop name. */
  props: Map<string, string>;
  /** `(props) => …` or `...rest`: names that hold props not listed one by one. */
  propsNames: Set<string>;
  /** What the function returns: by member for an object, under `` for anything else. */
  returns: Members;
}

const LABEL_ATTRS = ['aria-label', 'label', 'title', 'placeholder', 'alt', 'tooltip', 'text', 'name'];
const OPERATES = new Set(['onClick', 'onSelect', 'onSubmit', 'onPress', 'onChange', 'onInput', 'onCheckedChange', 'onPressedChange', 'onValueChange', 'onToggle', 'onDrop', 'onDoubleClick', 'onCommit', 'onPick', 'onChoose']);
const FIELD_TAGS = new Set(['button', 'input', 'select', 'textarea', 'summary']);
const CONTROL_NAME = /(Button|Link|Switch|Toggle|Checkbox|MenuItem|Select|Input|Textarea|Field|Uploader)$/;
const CHOICE_NAME = /(Tab|Option|Radio|Segment|Item|Chip|Pill)$|^option$/;
const ENTRY_LABEL = ['label', 'title', 'name', 'text', 'heading', 'cta'];
const ENTRY_ACTION = ['href', 'to', 'url', 'path', 'link', 'onClick', 'onSelect', 'action', 'run', 'perform', 'command', 'handler', 'onPress'];
const ENTRY_KEY = ['id', 'value', 'key', 'slug', 'type', 'tab', 'mode', 'kind'];
const LINK_KEY = /^(href|to|url|path|link|route|.*(Href|Url|Path|Route))$/;
const NAVIGATES = /^(push|replace|redirect|permanentRedirect|prefetch|open|assign|navigate|navigateTo|goTo|go)$/;
const HTTP_METHOD = /^(get|post|put|patch|delete|del)$/i;

const ENTITIES: Record<string, string> = { amp: '&', apos: "'", quot: '"', lt: '<', gt: '>', nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…', mdash: '—', ndash: '–', larr: '←', rarr: '→', times: '×', middot: '·' };
const fold = (s: string): string => s.replace(/&(\w+);/g, (whole, e) => ENTITIES[e] ?? whole).replace(/\s+/g, ' ').trim();
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** A string or template with each `${…}` as `*`; null when it is neither. */
export function pattern(node: ts.Node | undefined): string | null {
  if (!node) return null;
  const n = bare(node);
  if (ts.isStringLiteralLike(n)) return n.text;
  if (ts.isTemplateExpression(n)) return n.head.text + n.templateSpans.map((s) => `*${s.literal.text}`).join('');
  return null;
}

/** An in-app path: no host, no file, dynamic parts as `*`, query kept only where its value is fixed. */
export function linkTarget(raw: string): string | null {
  if (!/^\/(?!\/)/.test(raw) || /^\/(api|_next)\//.test(raw) || /\.(png|jpe?g|svg|webp|gif|mp4|webm|mp3|ico|css|js|json|pdf|txt|xml|woff2?)(\?|$)/i.test(raw) || /\s/.test(raw)) return null;
  const [path, query] = raw.split('#')[0].split('?');
  const p = path.replace(/\*+/g, '*').replace(/\/+$/, '') || '/';
  const tab = new URLSearchParams(query ?? '').get('tab');
  return tab && tab !== '*' ? `${p}?tab=${tab}` : p;
}

/** The server endpoint a string names, if any: `/api/…`, also behind a host expression. */
function endpoint(raw: string): string | null {
  const i = raw.indexOf('/api/');
  if (i < 0 || (i > 0 && !/^(\*|https?:\/\/[^/]*)$/.test(raw.slice(0, i)))) return null;
  return raw.slice(i).split(/[?#]/)[0].replace(/\*+/g, '*').replace(/\/+$/, '');
}

const line = (m: Module, n: ts.Node): number => m.source.getLineAndCharacterOfPosition(n.getStart(m.source)).line + 1;

/** `api.posts.create` as written, through casts; null when the expression is not a member chain. */
function chain(node: ts.Node): string[] | null {
  const n = bare(node);
  if (ts.isIdentifier(n)) return [n.text];
  if (ts.isPropertyAccessExpression(n)) {
    const head = chain(n.expression);
    return head ? [...head, n.name.text] : null;
  }
  return null;
}

export interface FactsOptions {
  /** Is this imported name the typed server API? `api.posts.create` is then a call. */
  isRpc: (name: string) => boolean;
  /** Is this name a `'use server'` function? Using it is then a call. */
  isServerAction: (name: string) => boolean;
  /** The value behind an imported constant: `ROUTES.billing`, `SAVE_LABEL`. */
  constant: (name: string) => string | null;
}

export function extractFacts(m: Module, decl: Decl, opts: FactsOptions): Facts {
  const f: Facts = { controls: [], choices: [], links: [], calls: [], bindings: new Map(), passes: [], props: new Map(), propsNames: new Set(), returns: new Map() };
  const rpcRoots = new Set([...m.imports.keys()].filter(opts.isRpc));
  /** `const posting = api.posting` */
  const rpcAlias = new Map<string, string[]>();
  for (const d of m.decls.values()) {
    for (const n of d.nodes) {
      if (!ts.isVariableDeclaration(n) || !n.initializer || !ts.isIdentifier(n.name)) continue;
      const c = chain(n.initializer);
      if (c && c.length > 1 && rpcRoots.has(c[0])) rpcAlias.set(n.name.text, c);
    }
  }

  const callOf = (n: ts.Node): string | null => {
    if (ts.isIdentifier(n)) {
      const p = n.parent;
      const isName = (ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isPropertyAssignment(p) && p.name === n) || ts.isJsxAttribute(p) || ts.isImportSpecifier(p) || ts.isExportSpecifier(p);
      return !isName && m.imports.has(n.text) && opts.isServerAction(n.text) ? `action ${n.text}` : null;
    }
    if (ts.isPropertyAccessExpression(n)) {
      const up = n.parent;
      if (ts.isPropertyAccessExpression(up) && up.expression === n) return null;
      const c = chain(n);
      if (c && rpcRoots.has(c[0])) return c.length > 2 ? c.slice(1).join('.') : null;
      if (c && rpcAlias.has(c[0])) return [...rpcAlias.get(c[0])!.slice(1), ...c.slice(1)].join('.');
      return null;
    }
    if (ts.isCallExpression(n)) {
      const callee = chain(n.expression);
      const last = callee?.at(-1) ?? '';
      const first = pattern(n.arguments[0]);
      if (last === 'makeFunctionReference' && first) return first.replace(/[/:]/g, '.');
      // apiClient.post('/content/generate'): the client adds the prefix.
      if (first?.startsWith('/') && !first.startsWith('/api/') && callee && callee.length > 1 && HTTP_METHOD.test(last) && /(api|http|axios|client)/i.test(callee.at(-2)!)) {
        return `${last.toUpperCase().replace('DEL', 'DELETE').replace('DELETEETE', 'DELETE')} ${first.split('?')[0].replace(/\*+/g, '*').replace(/\/+$/, '')}`;
      }
      return null;
    }
    if (ts.isStringLiteralLike(n) || ts.isTemplateExpression(n)) {
      const e = endpoint(pattern(n)!);
      return e ? `${httpMethod(n)}${e}` : null;
    }
    return null;
  };

  /** `POST ` of the request a URL is used in; empty when the code around it does not say. */
  const httpMethod = (url: ts.Node): string => {
    let n: ts.Node = url;
    while (n.parent && (ts.isParenthesizedExpression(n.parent) || ts.isAsExpression(n.parent) || ts.isConditionalExpression(n.parent) || ts.isBinaryExpression(n.parent))) n = n.parent;
    const call = n.parent;
    if (!call || !ts.isCallExpression(call) || !call.arguments.includes(n as ts.Expression)) return '';
    const name = chain(call.expression)?.at(-1) ?? '';
    if (HTTP_METHOD.test(name)) return `${/^del/i.test(name) ? 'DELETE' : name.toUpperCase()} `;
    for (const a of call.arguments) {
      const o = bare(a);
      if (!ts.isObjectLiteralExpression(o)) continue;
      for (const p of o.properties) {
        if (ts.isPropertyAssignment(p) && p.name.getText(m.source) === 'method') {
          const v = pattern(p.initializer);
          return v ? `${v.toUpperCase()} ` : '';
        }
      }
      if (o.properties.some((p) => ts.isSpreadAssignment(p))) return '';
    }
    // fetch(url) alone is a GET. fetch(url, init) and postJson(url) do not say.
    return name === 'fetch' && call.arguments.length === 1 ? 'GET ' : '';
  };

  const callsIn = (node: ts.Node): string[] => {
    const out = new Set<string>();
    const visit = (n: ts.Node): void => {
      const c = callOf(n);
      if (c) out.add(c);
      eachLive(n, visit);
    };
    visit(node);
    return [...out];
  };
  const refsIn = (node: ts.Node): string[] => {
    const out = new Set<string>();
    references(node, out);
    return [...out];
  };

  /** Constant strings of this file, for `<Button>{SAVE_LABEL}</Button>`. */
  const constant = (name: string): string | null => opts.constant(name);
  /** Every fixed text an expression can come to: `saving ? 'Saving…' : 'Save'` gives both. */
  const texts = (node: ts.Node): string[] => {
    const n = bare(node);
    const own = pattern(n);
    if (own !== null) return [own];
    if (ts.isConditionalExpression(n)) return [...texts(n.whenTrue), ...texts(n.whenFalse)];
    if (ts.isBinaryExpression(n)) return [...texts(n.left), ...texts(n.right)].filter((t) => t.length > 1);
    if (ts.isIdentifier(n) || (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression))) {
      const c = constant(n.getText(m.source));
      return c === null ? [] : [c];
    }
    // t('billing.cancel'): the key stands for the label.
    if (ts.isCallExpression(n) && /^(t|translate|formatMessage)$/.test(chain(n.expression)?.at(-1) ?? '')) {
      const key = pattern(n.arguments[0]);
      return key ? [key] : [];
    }
    if (ts.isJsxElement(n) || ts.isJsxFragment(n)) return jsxText(n);
    return [];
  };
  const isControlTag = (n: ts.Node): boolean => {
    const o = ts.isJsxElement(n) ? n.openingElement : ts.isJsxSelfClosingElement(n) ? n : null;
    return o !== null && controlOf(o) !== null;
  };
  /** The text of an element, without the text of controls nested in it. Variants of a branch stay apart. */
  const jsxText = (node: ts.JsxElement | ts.JsxFragment): string[] => {
    let fixed = '';
    const variants: string[] = [];
    for (const c of node.children) {
      if (ts.isJsxText(c)) fixed += ` ${c.text}`;
      else if (ts.isJsxExpression(c)) {
        if (!c.expression) continue;
        const t = texts(c.expression);
        if (t.length === 1) fixed += ` ${t[0]}`;
        else variants.push(...t);
      } else if ((ts.isJsxElement(c) || ts.isJsxFragment(c)) && !isControlTag(c)) fixed += ` ${jsxText(c)[0] ?? ''}`;
    }
    fixed = fold(fixed);
    return [...(fixed ? [fixed] : []), ...variants.map(fold)].filter((t) => /[\p{L}\p{N}]/u.test(t));
  };

  const attrs = (o: ts.JsxOpeningLikeElement): Map<string, ts.Node> => {
    const out = new Map<string, ts.Node>();
    for (const a of o.attributes.properties) {
      if (!ts.isJsxAttribute(a)) continue;
      const v = a.initializer;
      out.set(a.name.getText(m.source), v && ts.isJsxExpression(v) ? (v.expression ?? a) : (v ?? a));
    }
    return out;
  };
  const isNoop = (h: ts.Node): boolean => /^\(?\w*\)?\s*=>\s*\{?\s*\w+\.(stopPropagation|preventDefault)\(\);?\s*\}?$/.test(fold(h.getText(m.source)));

  /** The handler and link of an element, or null when nobody can operate it. */
  const controlOf = (o: ts.JsxOpeningLikeElement): { tag: string; handler: ts.Node | null; href: ts.Node | null; at: Map<string, ts.Node> } | null => {
    const tag = o.tagName.getText(m.source);
    const at = attrs(o);
    const href = at.get('href') ?? at.get('to') ?? null;
    let handler: ts.Node | null = null;
    for (const [k, v] of at) if (OPERATES.has(k) && !isNoop(v)) handler ??= v;
    if (tag === 'form') handler ??= at.get('action') ?? null;
    const labelled = LABEL_ATTRS.some((a) => a !== 'name' && at.has(a)) || [...at.keys()].some((k) => /[a-z](Label|Text|Title)$/.test(k))
      // <ConfirmButton onConfirm={…}>Delete</ConfirmButton>
      || (CONTROL_NAME.test(tag) && ts.isJsxOpeningElement(o) && o.parent.children.some((c) => !ts.isJsxText(c) || /\S/.test(c.text)));
    // <EmptyState actionLabel="Create" onAction={…} />
    if (!handler && labelled && /^[A-Z]/.test(tag)) for (const [k, v] of at) if (/^on[A-Z]/.test(k) && !/^on(Open|Close|Error|Load|Key|Mouse|Focus|Blur|Pointer|Drag)/.test(k)) handler ??= v;
    if (tag === 'input' && pattern(at.get('type')) === 'hidden') return null;
    if (handler || href) return { tag, handler, href, at };
    if (FIELD_TAGS.has(tag) || (/^[A-Z]/.test(tag) && CONTROL_NAME.test(tag) && labelled)) return { tag, handler, href, at };
    return null;
  };

  /** An empty function, one that returns nothing, or one that only says "coming soon"; also by name. */
  const doesNothing = (handler: ts.Node, depth = 0): boolean => {
    const h = bare(handler);
    if (h.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(h) && h.text === 'undefined')) return true;
    if (ts.isIdentifier(h)) return depth < 3 && localFns.has(h.text) && doesNothing(localFns.get(h.text)!, depth + 1);
    const fn = functionIn(h);
    if (!fn?.body) return false;
    if (/coming soon/i.test(fn.body.getText(m.source))) return true;
    if (ts.isBlock(fn.body)) {
      const live = fn.body.statements.filter((x) => !(ts.isExpressionStatement(x) && /^\w+\.(preventDefault|stopPropagation)\(\)$/.test(x.expression.getText(m.source))));
      return live.length === 0 || (live.length === 1 && ts.isReturnStatement(live[0]) && !live[0].expression);
    }
    const b = bare(fn.body);
    if (ts.isCallExpression(b) && b.arguments.length === 0 && ts.isIdentifier(b.expression)) return doesNothing(b.expression, depth + 1);
    return b.kind === ts.SyntaxKind.NullKeyword || ts.isVoidExpression(b) && ts.isNumericLiteral(b.expression) || (ts.isIdentifier(b) && b.text === 'undefined');
  };
  const localFns = new Map<string, ts.Node>();
  for (const node of decl.nodes) {
    const find = (x: ts.Node): void => {
      if (ts.isVariableDeclaration(x) && ts.isIdentifier(x.name) && x.initializer && functionIn(x.initializer)) localFns.set(x.name.text, x.initializer);
      if (ts.isFunctionDeclaration(x) && x.name) localFns.set(x.name.text, x);
      eachLive(x, find);
    };
    find(node);
  }

  const iconIn = (node: ts.Node): string | null => {
    let icon: string | null = null;
    const visit = (n: ts.Node): void => {
      if (icon) return;
      if (ts.isJsxSelfClosingElement(n) && /^[A-Z]/.test(n.tagName.getText(m.source))) icon = n.tagName.getText(m.source);
      else ts.forEachChild(n, visit);
    };
    ts.forEachChild(node, visit);
    return icon;
  };

  /** The label of a field that has none of its own: `<label>` or `<Field label=…>` around it, or a `<label>` just before it. */
  const labelAround = (node: ts.Node): string[] => {
    let n = node;
    for (let up = 0; up < 4 && n.parent; up++) {
      let p = n.parent;
      while (p && !ts.isJsxElement(p) && !ts.isJsxFragment(p)) {
        if (ts.isFunctionLike(p) || ts.isJsxAttribute(p)) return [];
        p = p.parent;
      }
      if (!p) return [];
      const before = p.children.filter((c) => c.pos < node.pos && ts.isJsxElement(c) && /^(label|legend|Label)$/.test(c.openingElement.tagName.getText(m.source))).at(-1);
      if (before) return jsxText(before as ts.JsxElement);
      if (ts.isJsxElement(p)) {
        const tag = p.openingElement.tagName.getText(m.source);
        if (tag === 'label') return jsxText(p);
        if (/(Field|Row|Setting|Label|Group)$/.test(tag)) {
          const at = attrs(p.openingElement);
          const own = ['label', 'title', 'legend', 'name'].flatMap((a) => (at.has(a) ? texts(at.get(a)!) : []));
          if (own.length) return own.map(fold);
        }
      }
      n = p;
    }
    return [];
  };

  const addControl = (o: ts.JsxOpeningLikeElement, c: NonNullable<ReturnType<typeof controlOf>>): void => {
    const el = ts.isJsxOpeningElement(o) ? o.parent : null;
    const labels = new Set<string>();
    if (el && c.tag !== 'select' && c.tag !== 'form') for (const t of jsxText(el)) labels.add(clip(t, 100));
    for (const a of LABEL_ATTRS) {
      const v = c.at.get(a);
      if (v && (a !== 'name' || labels.size === 0)) for (const t of texts(v)) if (t) labels.add(clip(fold(t), 100));
    }
    for (const [k, v] of c.at) if (/[a-z](Label|Text|Title)$/.test(k)) for (const t of texts(v)) labels.add(clip(fold(t), 100));
    if (labels.size === 0 && (FIELD_TAGS.has(c.tag) || CONTROL_NAME.test(c.tag))) for (const t of labelAround(el ?? o)) labels.add(clip(t, 100));
    const raw = c.href ? texts(c.href) : [];
    f.controls.push({
      line: line(m, o),
      element: c.tag,
      labels: [...labels].slice(0, 8),
      handler: c.handler ? clip(fold(c.handler.getText(m.source)), 160) : c.href ? clip(fold(c.href.getText(m.source)), 160) : '',
      target: raw.map(linkTarget).find((t) => t !== null) ?? raw.find((t) => /^(https?:|mailto:)/.test(t)) ?? null,
      refs: c.handler ? refsIn(c.handler) : [],
      calls: c.handler ? callsIn(c.handler) : [],
      icon: el ? iconIn(el) : null,
      noop: c.handler !== null && doesNothing(c.handler),
    });
  };

  const prop = (o: ts.ObjectLiteralExpression, names: string[]): ts.Node | null => {
    for (const name of names) {
      for (const p of o.properties) {
        if ((ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p) || ts.isShorthandPropertyAssignment(p)) && p.name.getText(m.source).replace(/['"]/g, '') === name) {
          return ts.isPropertyAssignment(p) ? p.initializer : p;
        }
      }
    }
    return null;
  };

  const membersOf = (node: ts.Node): Members | null => {
    const o = bare(node);
    if (!ts.isObjectLiteralExpression(o)) return null;
    const out: Members = new Map();
    for (const p of o.properties) {
      if (ts.isSpreadAssignment(p) || !p.name) continue;
      const v = ts.isPropertyAssignment(p) ? p.initializer : p;
      out.set(p.name.getText(m.source).replace(/['"]/g, ''), { refs: ts.isShorthandPropertyAssignment(p) ? [p.name.text] : refsIn(v), calls: callsIn(v) });
    }
    return out;
  };

  /** Names this file maps over: `TABS.map(…)`. A list of plain strings shown that way is a list of choices. */
  const mapped = new Set([...m.source.text.matchAll(/\b(\w+)\.map\(/g)].map((x) => x[1]));
  const choicesDone = new Set<ts.Node>();
  const visit = (n: ts.Node): void => {
    const call = callOf(n);
    if (call) f.calls.push({ name: call, line: line(m, n) });

    if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
      const tag = n.tagName.getText(m.source);
      const c = controlOf(n);
      if (c) addControl(n, c);
      const at = c?.at ?? attrs(n);
      if (/^[A-Z]/.test(tag)) {
        for (const [prop, v] of at) {
          const refs = refsIn(v);
          if (/^on[A-Z]/.test(prop) || refs.length) f.passes.push({ component: tag, prop, refs, calls: callsIn(v), members: membersOf(v) });
        }
        for (const a of n.attributes.properties) if (ts.isJsxSpreadAttribute(a)) f.passes.push({ component: tag, prop: '*', refs: refsIn(a.expression), calls: [], members: membersOf(a.expression) });
      }
      // Siblings that are the choices of one list: <option>, <Tab value=…>.
      const el = ts.isJsxOpeningElement(n) ? n.parent : n;
      const list = el.parent;
      if (!c && CHOICE_NAME.test(tag) && at.has('value') && (ts.isJsxElement(list) || ts.isJsxFragment(list)) && !choicesDone.has(list)) {
        choicesDone.add(list);
        const labels = list.children.flatMap((s) => (ts.isJsxElement(s) && CHOICE_NAME.test(s.openingElement.tagName.getText(m.source)) ? jsxText(s).slice(0, 1) : []));
        if (labels.length) f.choices.push({ line: line(m, list), labels });
      }
    }

    if (ts.isArrayLiteralExpression(n) && n.elements.length >= 2 && n.elements.every((e) => ts.isStringLiteralLike(e) && /^[\p{L}\p{N}][^/:.]*$/u.test(e.text))) {
      let up: ts.Node = n.parent;
      while (ts.isAsExpression(up) || ts.isParenthesizedExpression(up) || ts.isSatisfiesExpression(up)) up = up.parent;
      const shown = ts.isPropertyAccessExpression(up) ? up.name.text === 'map' : ts.isVariableDeclaration(up) && ts.isIdentifier(up.name) && mapped.has(up.name.text);
      if (shown && /<[A-Za-z]/.test(m.source.text)) f.choices.push({ line: line(m, n), labels: n.elements.map((e) => (e as ts.StringLiteral).text) });
    }
    if (ts.isArrayLiteralExpression(n)) {
      const rows = n.elements.map(bare).filter(ts.isObjectLiteralExpression);
      if (rows.length >= 2 && rows.length === n.elements.length) {
        const labels = rows.map((o) => {
          const l = prop(o, ENTRY_LABEL);
          return l && prop(o, ENTRY_KEY) && !prop(o, ENTRY_ACTION) ? (texts(l)[0] ?? null) : null;
        });
        if (labels.every((l) => l !== null && l !== '')) f.choices.push({ line: line(m, n), labels: labels.map((l) => clip(fold(l!), 80)) });
      }
    }

    if (ts.isObjectLiteralExpression(n)) {
      const label = prop(n, ENTRY_LABEL);
      const action = prop(n, ENTRY_ACTION);
      const names = label ? texts(label) : [];
      if (action && names.length) {
        const raw = texts(action);
        const isFn = ts.isArrowFunction(bare(action)) || ts.isFunctionExpression(bare(action)) || ts.isMethodDeclaration(action) || ts.isIdentifier(bare(action));
        const target = raw.map(linkTarget).find((t) => t !== null) ?? null;
        if (isFn || target) {
          f.controls.push({
            line: line(m, n), element: 'entry', labels: names.map((t) => clip(fold(t), 100)), handler: clip(fold(action.getText(m.source)), 160),
            target, refs: refsIn(action), calls: callsIn(action), icon: null, noop: !target && doesNothing(action),
          });
        }
      }
    }

    // Ways to a page: href="…", { href: '…' }, router.push('…'), redirect('…').
    if (ts.isStringLiteralLike(n) || ts.isTemplateExpression(n)) {
      const target = linkTarget(pattern(n)!);
      if (target && leads(n)) f.links.push({ target, line: line(m, n) });
    } else if ((ts.isIdentifier(n) || (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression))) && leads(n)) {
      const value = constant(n.getText(m.source));
      const target = value === null ? null : linkTarget(value);
      if (target) f.links.push({ target, line: line(m, n) });
    }

    if (ts.isVariableDeclaration(n) && n.initializer) bind(n.name, n.initializer);
    if (ts.isFunctionDeclaration(n) && n.name && !decl.nodes.includes(n)) addBinding(n.name.text, { refs: new Set(refsIn(n)), calls: new Set(callsIn(n)), hook: null });
    eachLive(n, visit);
  };

  /** True when a path string is used to go there, not to compare with the current path. */
  const leads = (node: ts.Node): boolean => {
    let n = node;
    for (let p = n.parent; p; n = p, p = p.parent) {
      if (ts.isJsxAttribute(p)) return LINK_KEY.test(p.name.getText(m.source));
      if (ts.isPropertyAssignment(p)) return p.initializer === n && LINK_KEY.test(p.name.getText(m.source).replace(/['"]/g, ''));
      if (ts.isCallExpression(p)) return p.arguments.includes(n as ts.Expression) && NAVIGATES.test(chain(p.expression)?.at(-1) ?? '');
      if (ts.isBinaryExpression(p)) {
        const op = p.operatorToken.kind;
        if (op === ts.SyntaxKind.EqualsToken) return /(href|location)$/.test(p.left.getText(m.source));
        if (op !== ts.SyntaxKind.QuestionQuestionToken && op !== ts.SyntaxKind.BarBarToken && op !== ts.SyntaxKind.AmpersandAmpersandToken) return false;
      }
      if (ts.isVariableDeclaration(p)) return ts.isIdentifier(p.name) && /(href|url|path|route|link|target|destination)$/i.test(p.name.text);
      // A helper that builds a link: `function campaignHref(id) { return `/campaigns/${id}` }`
      if (ts.isFunctionLike(p)) {
        const name = (p as ts.FunctionLikeDeclaration).name ?? (ts.isVariableDeclaration(p.parent) ? p.parent.name : undefined);
        return /(href|url|path|route|link)/i.test(name?.getText(m.source) ?? '');
      }
    }
    return false;
  };

  const addBinding = (name: string, b: Binding): void => {
    const old = f.bindings.get(name);
    if (old) {
      for (const r of b.refs) old.refs.add(r);
      for (const c of b.calls) old.calls.add(c);
      old.hook ??= b.hook;
    } else f.bindings.set(name, b);
  };
  const hookOf = (init: ts.Node): string | null => {
    const n = bare(init);
    if (!ts.isCallExpression(n) || !ts.isIdentifier(n.expression)) return null;
    const name = n.expression.text;
    return /^use[A-Z]/.test(name) && !/^use(Context|State|Reducer|Ref|Memo|Callback|Effect|Mutation|Action|Query|Transition|Id|Router|SearchParams|Pathname)$/.test(name) ? name : null;
  };
  const bind = (name: ts.BindingName, init: ts.Node): void => {
    // What a query returned is data: using it in a handler is not a call.
    const read = bare(init);
    if (ts.isCallExpression(read) && /^use\w*(Query|Queries|SWR)$/.test(chain(read.expression)?.at(-1) ?? '')) return;
    const hook = hookOf(init);
    if (ts.isIdentifier(name)) {
      addBinding(name.text, hook ? { refs: new Set(), calls: new Set(callsIn(init)), hook: { name: hook, member: null } } : { refs: new Set(refsIn(init)), calls: new Set(callsIn(init)), hook: null });
      return;
    }
    for (const e of name.elements) {
      if (ts.isOmittedExpression(e) || !ts.isIdentifier(e.name)) continue;
      const member = (e.propertyName ?? e.name).getText(m.source);
      if (hook) addBinding(e.name.text, { refs: new Set(), calls: new Set(), hook: { name: hook, member } });
      // `const [open, setOpen] = useState(…)`: a setter leads to no server call.
      else if (!ts.isArrayBindingPattern(name)) addBinding(e.name.text, { refs: new Set(refsIn(init)), calls: new Set(callsIn(init)), hook: null, member });
    }
  };

  for (const n of decl.nodes) {
    const fn = functionIn(n);
    const p = fn?.parameters[0]?.name;
    if (p && ts.isObjectBindingPattern(p)) {
      for (const e of p.elements) {
        if (!ts.isIdentifier(e.name)) continue;
        if (e.dotDotDotToken) f.propsNames.add(e.name.text);
        else f.props.set(e.name.text, (e.propertyName ?? e.name).getText(m.source));
      }
    }
    if (p && ts.isIdentifier(p)) f.propsNames.add(p.text);
    if (ts.isClassDeclaration(n)) f.propsNames.add('props');
    if (fn?.body) {
      const given = (v: ts.Node): void => {
        const all = membersOf(v) ?? new Map([['', { refs: refsIn(v), calls: callsIn(v) }]]);
        for (const [k, x] of all) {
          const old = f.returns.get(k);
          f.returns.set(k, old ? { refs: [...old.refs, ...x.refs], calls: [...old.calls, ...x.calls] } : x);
        }
      };
      const find = (x: ts.Node): void => {
        if (ts.isReturnStatement(x)) {
          if (x.expression) given(x.expression);
        } else if (!ts.isFunctionLike(x)) eachLive(x, find);
      };
      if (/^use[A-Z]/.test(decl.name) || decl.name === 'default') {
        if (ts.isBlock(fn.body)) eachLive(fn.body, find);
        else given(fn.body);
      }
    }
    // `const { onSave } = props`
    const taken = (x: ts.Node): void => {
      if (ts.isVariableDeclaration(x) && ts.isObjectBindingPattern(x.name) && x.initializer && f.propsNames.has(x.initializer.getText(m.source).replace(/^this\./, ''))) {
        for (const e of x.name.elements) if (ts.isIdentifier(e.name)) f.props.set(e.name.text, (e.propertyName ?? e.name).getText(m.source));
      }
      eachLive(x, taken);
    };
    taken(n);
    visit(n);
  }
  for (const k of f.props.keys()) f.bindings.delete(k);
  return f;
}
