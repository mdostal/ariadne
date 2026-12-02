// A linear-time regex matcher for the `{ re }` TextPatterns of tracked config files (SEC MOD-9).
//
// Config regexes are never run by the JavaScript RegExp engine: it backtracks, so patterns such as
// `.*of.*of.*done` or `a{0,16}a{0,16}…b` take seconds or hours on page text the crawled site
// controls. Here a pattern is parsed into a Thompson NFA and simulated one subject character at a
// time with a set of live states. Every character test (a literal, `.`, a class, `\d \w \s`) is a
// CharSet built once at compile time: an ASCII bitmap plus sorted, merged code point ranges, with
// case folding already applied. Testing a character is O(1) for ASCII and O(log ranges) otherwise,
// whatever the class held, so a test costs at most O(subject length x NFA states x log ranges), with
// the states capped (MAX_NFA_STATES) and the ranges bounded by the pattern length. It answers what
// `new RegExp(re, flags).test(s)` answers for the subset it accepts, which test/matcher.test.ts
// checks against the native engine.
//
// Case folding (flag i) is exact: two characters are equivalent when RegExp's Canonicalize maps them
// to the same value. The equivalence groups are derived once per mode (with and without u) by
// linking each cased code point to its upper- and lower-case variants, keeping only the links the
// native engine confirms on that single character (a one-character pattern cannot backtrack). This
// reproduces the irregular pairs: ſ ~ s and K ~ k under u only, ǅ ~ ǆ ~ Ǆ, ı alone under u.
//
// Supported: literals, `.`, classes (`[a-z]`, `[^…]`, escapes inside), `\d \D \w \W \s \S`,
// `\b \B`, `^ $`, groups `( )` `(?: )` `(?<name> )`, alternation, quantifiers `* + ? {n} {n,}
// {n,m}` (lazy forms too: laziness changes no boolean answer), escapes `\t \n \r \v \f \0 \xHH
// \uHHHH \u{…} \cX` (X an ASCII letter), and the flags i, m, s, u (d has no effect on a test).
// Refused: lookahead and lookbehind, backreferences, `\p{…}` property escapes, `\c` without an ASCII
// letter, and patterns whose NFA would exceed MAX_NFA_STATES (a large `{n,m}` repeats its body).
//
// Pure: no I/O, no node:sqlite, no paths. Reachable from src/read through matcher.ts.

/** Why a pattern cannot be compiled by the linear engine. */
export class RegexRefused extends Error {}

/** The most NFA states a compiled pattern may have: bounds the work per subject character. */
export const MAX_NFA_STATES = 500;

// ---------- CharSet ----------

/** A set of code points: sorted, merged, inclusive ranges, with an ASCII bitmap for the common case. */
export class CharSet {
  private readonly ascii = new Uint8Array(128);
  /** Flat [lo0, hi0, lo1, hi1, …], sorted and merged. */
  readonly ranges: Int32Array;

  private constructor(flat: number[]) {
    this.ranges = Int32Array.from(flat);
    for (let i = 0; i < flat.length; i += 2) {
      for (let c = flat[i]; c <= Math.min(flat[i + 1], 127); c++) this.ascii[c] = 1;
    }
  }

  /** The set of the given inclusive [lo, hi] ranges (any order, overlaps allowed). */
  static of(pairs: readonly (readonly [number, number])[]): CharSet {
    const sorted = pairs.filter(([lo, hi]) => lo <= hi).map(([lo, hi]) => [lo, hi] as [number, number]).sort((a, b) => a[0] - b[0]);
    const flat: number[] = [];
    for (const [lo, hi] of sorted) {
      const n = flat.length;
      if (n > 0 && lo <= flat[n - 1] + 1) flat[n - 1] = Math.max(flat[n - 1], hi);
      else flat.push(lo, hi);
    }
    return new CharSet(flat);
  }

  pairs(): [number, number][] {
    const out: [number, number][] = [];
    for (let i = 0; i < this.ranges.length; i += 2) out.push([this.ranges[i], this.ranges[i + 1]]);
    return out;
  }

  /** The number of ranges: a binary search costs log2 of it. */
  get rangeCount(): number {
    return this.ranges.length / 2;
  }

  has(cp: number): boolean {
    if (cp < 128) return this.ascii[cp] === 1;
    const r = this.ranges;
    let lo = 0;
    let hi = r.length / 2 - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cp < r[2 * mid]) hi = mid - 1;
      else if (cp > r[2 * mid + 1]) lo = mid + 1;
      else return true;
    }
    return false;
  }

  union(o: CharSet): CharSet {
    return CharSet.of([...this.pairs(), ...o.pairs()]);
  }

  /** Everything in [0, max] that is not in this set. */
  complement(max: number): CharSet {
    const out: [number, number][] = [];
    let next = 0;
    for (const [lo, hi] of this.pairs()) {
      if (lo > next) out.push([next, Math.min(lo - 1, max)]);
      next = hi + 1;
    }
    if (next <= max) out.push([next, max]);
    return CharSet.of(out);
  }
}

const one = (cp: number): CharSet => CharSet.of([[cp, cp]]);
const DIGIT = CharSet.of([[0x30, 0x39]]);
const WORD = CharSet.of([[0x30, 0x39], [0x41, 0x5a], [0x5f, 0x5f], [0x61, 0x7a]]);
const SPACE = CharSet.of([
  [0x09, 0x0d], [0x20, 0x20], [0xa0, 0xa0], [0x1680, 0x1680], [0x2000, 0x200a], [0x2028, 0x2029],
  [0x202f, 0x202f], [0x205f, 0x205f], [0x3000, 0x3000], [0xfeff, 0xfeff],
]);
const LINE_TERMINATORS = CharSet.of([[0x0a, 0x0a], [0x0d, 0x0d], [0x2028, 0x2029]]);

// ---------- case-folding equivalence (flag i) ----------

interface Folding {
  /** Code point -> its equivalence group (only for code points with at least one equivalent). */
  groupOf: Map<number, number[]>;
  groups: number[][];
}

const foldings = new Map<boolean, Folding>();

/** One code point as a pattern source the native engine reads literally. */
function literalSource(cp: number, u: boolean): string {
  if (u) return `\\u{${cp.toString(16)}}`;
  return `\\u${cp.toString(16).padStart(4, '0')}`;
}

/**
 * The case-folding equivalence groups of RegExp's Canonicalize, with (u) or without the u flag.
 * Computed once per mode: each code point is linked to its single-code-point upper/lower variants,
 * and to the code points that share its multi-character upper case, when the native engine confirms
 * `/^c$/i(u).test(other)`.
 */
function foldingFor(u: boolean): Folding {
  const known = foldings.get(u);
  if (known) return known;
  const max = u ? 0x1ffff : 0xffff;  // every cased code point lies below U+20000
  const parent = new Map<number, number>();
  const find = (x: number): number => {
    let r = x;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
    let y = x;
    while (y !== r) { const nx = parent.get(y)!; parent.set(y, r); y = nx; }
    return r;
  };
  const join = (a: number, b: number): void => {
    if (!parent.has(a)) parent.set(a, a);
    if (!parent.has(b)) parent.set(b, b);
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  // Code points whose full upper case is several characters (ΐ -> Ϊ́, ﬅ -> ST): no single-code-point
  // variant links them, but simple case folding may (ΐ ~ ΐ, ﬅ ~ ﬆ). Grouped by that upper case and
  // confirmed natively below.
  const byMultiUpper = new Map<string, number[]>();
  for (let cp = 0; cp <= max; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    const c = String.fromCodePoint(cp);
    const up = c.toUpperCase();
    const lo = c.toLowerCase();
    if (up === c && lo === c) continue; // uncased
    if (up.length > c.length) {
      const b = byMultiUpper.get(up);
      if (b) b.push(cp);
      else byMultiUpper.set(up, [cp]);
    }
    const variants = new Set([up, lo, up.toLowerCase(), lo.toUpperCase()]);
    variants.delete(c);
    let rx: RegExp | null = null;
    for (const v of variants) {
      const vcp = v.codePointAt(0)!;
      if (v.length !== String.fromCodePoint(vcp).length) continue; // not a single code point
      if (!u && vcp > 0xffff) continue;
      rx ??= new RegExp(`^${literalSource(cp, u)}$`, u ? 'iu' : 'i');
      if (rx.test(v)) join(cp, vcp);
    }
  }
  for (const bucket of byMultiUpper.values()) {
    for (let a = 0; a < bucket.length; a++) {
      const rx = new RegExp(`^${literalSource(bucket[a], u)}$`, u ? 'iu' : 'i');
      for (let b = a + 1; b < bucket.length; b++) if (rx.test(String.fromCodePoint(bucket[b]))) join(bucket[a], bucket[b]);
    }
  }
  const byRoot = new Map<number, number[]>();
  for (const cp of parent.keys()) {
    const r = find(cp);
    const g = byRoot.get(r);
    if (g) g.push(cp);
    else byRoot.set(r, [cp]);
  }
  const groups = [...byRoot.values()].filter((g) => g.length > 1).map((g) => g.sort((a, b) => a - b));
  const groupOf = new Map<number, number[]>();
  for (const g of groups) for (const cp of g) groupOf.set(cp, g);
  const f = { groupOf, groups };
  foldings.set(u, f);
  return f;
}

/** `set` plus every character equivalent to one of its members under the i flag. */
function foldSet(set: CharSet, u: boolean): CharSet {
  const { groups, groupOf } = foldingFor(u);
  const extra: [number, number][] = [];
  const pairs = set.pairs();
  const size = pairs.reduce((n, [lo, hi]) => n + (hi - lo + 1), 0);
  if (size <= 64) {
    // A small set (a literal, a short class): look each member's group up.
    for (const [lo, hi] of pairs) {
      for (let cp = lo; cp <= hi; cp++) for (const x of groupOf.get(cp) ?? []) if (!set.has(x)) extra.push([x, x]);
    }
  } else {
    for (const g of groups) {
      if (g.some((cp) => set.has(cp))) for (const cp of g) if (!set.has(cp)) extra.push([cp, cp]);
    }
  }
  return extra.length ? CharSet.of([...pairs, ...extra]) : set;
}

// ---------- parser ----------

type AssertKind = '^' | '$' | 'b' | 'B';
type Node =
  | { t: 'char'; set: CharSet }
  | { t: 'assert'; kind: AssertKind }
  | { t: 'group'; alt: Node[][] }
  | { t: 'rep'; node: Node; min: number; max: number };   // max Infinity: unbounded

interface Flags { i: boolean; m: boolean; s: boolean; u: boolean }

interface State {
  id: number;
  op: 'char' | 'split' | 'assert' | 'match';
  set?: CharSet;
  kind?: AssertKind;
  out?: State;
  out1?: State;
}

/** The word characters of \w, \W, \b: with i and u, also what folds into them (ſ, K), as RegExp does. */
function wordSetFor(f: Flags): CharSet {
  return f.i && f.u ? foldSet(WORD, true) : WORD;
}

class Parser {
  private pos = 0;
  private readonly chars: string[];
  private readonly max: number;
  private readonly word: CharSet;

  constructor(src: string, private readonly f: Flags) {
    this.chars = f.u ? Array.from(src) : src.split('');
    this.max = f.u ? 0x10ffff : 0xffff;
    this.word = wordSetFor(f);
  }

  parse(): Node {
    const alt = this.alternation();
    if (this.pos < this.chars.length) throw new RegexRefused(`unexpected "${this.chars[this.pos]}"`);
    return { t: 'group', alt };
  }

  private peek(k = 0): string | undefined {
    return this.chars[this.pos + k];
  }

  private rest(): string {
    return this.chars.slice(this.pos, this.pos + 24).join('');
  }

  private alternation(): Node[][] {
    const branches = [this.sequence()];
    while (this.peek() === '|') {
      this.pos++;
      branches.push(this.sequence());
    }
    return branches;
  }

  private sequence(): Node[] {
    const items: Node[] = [];
    while (this.pos < this.chars.length && this.peek() !== '|' && this.peek() !== ')') {
      const atom = this.atom();
      const q = this.quantifier();
      if (q) {
        if (atom.t === 'assert') throw new RegexRefused('a quantifier on an assertion is not supported');
        items.push({ t: 'rep', node: atom, min: q.min, max: q.max });
      } else items.push(atom);
    }
    return items;
  }

  private quantifier(): { min: number; max: number } | null {
    const c = this.peek();
    let q: { min: number; max: number } | null = null;
    if (c === '*') q = { min: 0, max: Infinity };
    else if (c === '+') q = { min: 1, max: Infinity };
    else if (c === '?') q = { min: 0, max: 1 };
    else if (c === '{') {
      const m = this.rest().match(/^\{(\d+)(,(\d*))?\}/);
      if (!m) return null; // a literal '{' (non-unicode patterns only; RegExp refused it otherwise)
      const min = Number(m[1]);
      const max = m[2] === undefined ? min : m[3] === '' ? Infinity : Number(m[3]);
      this.pos += m[0].length - 1;
      q = { min, max };
    }
    if (!q) return null;
    this.pos++;
    if (this.peek() === '?') this.pos++; // lazy: the same boolean answer
    return q;
  }

  /** A set as a character test: folded under the i flag. */
  private test(set: CharSet): Node {
    return { t: 'char', set: this.f.i ? foldSet(set, this.f.u) : set };
  }

  private atom(): Node {
    const c = this.chars[this.pos++];
    if (c === '(') return this.group();
    if (c === '[') return { t: 'char', set: this.charClass() };
    if (c === '.') return { t: 'char', set: this.f.s ? CharSet.of([[0, this.max]]) : LINE_TERMINATORS.complement(this.max) };
    if (c === '^') return { t: 'assert', kind: '^' };
    if (c === '$') return { t: 'assert', kind: '$' };
    if (c === '\\') {
      const e = this.escape(false);
      if (e.t === 'assert') return e;
      return this.test(e.set);
    }
    return this.test(one(c.codePointAt(0)!));
  }

  private group(): Node {
    if (this.peek() === '?') {
      const n = this.peek(1);
      if (n === ':') this.pos += 2;
      else if (n === '=' || n === '!') throw new RegexRefused('lookahead is not supported');
      else if (n === '<' && (this.peek(2) === '=' || this.peek(2) === '!')) throw new RegexRefused('lookbehind is not supported');
      else if (n === '<') {
        const close = this.chars.indexOf('>', this.pos);
        if (close < 0) throw new RegexRefused('unterminated group name');
        this.pos = close + 1;
      } else throw new RegexRefused(`group syntax "(?${n ?? ''}" is not supported`);
    }
    const alt = this.alternation();
    if (this.chars[this.pos++] !== ')') throw new RegexRefused('unterminated group');
    return { t: 'group', alt };
  }

  private hex(n: number): string | null {
    const s = this.chars.slice(this.pos, this.pos + n).join('');
    if (s.length !== n || !/^[0-9a-fA-F]+$/.test(s)) return null;
    this.pos += n;
    return s;
  }

  /**
   * After a backslash: one code point (`cp`), a set, or (outside a class) an assertion. In a class,
   * `\b` is a backspace.
   */
  private escape(inClass: boolean): { t: 'cp'; cp: number; set: CharSet } | { t: 'set'; set: CharSet } | { t: 'assert'; kind: AssertKind } {
    const cp = (x: number) => ({ t: 'cp' as const, cp: x, set: one(x) });
    const e = this.chars[this.pos++];
    if (e === undefined) throw new RegexRefused('a trailing backslash');
    switch (e) {
      case 'd': return { t: 'set', set: DIGIT };
      case 'D': return { t: 'set', set: DIGIT.complement(this.max) };
      case 'w': return { t: 'set', set: this.word };
      case 'W': return { t: 'set', set: this.word.complement(this.max) };
      case 's': return { t: 'set', set: SPACE };
      case 'S': return { t: 'set', set: SPACE.complement(this.max) };
      case 'b': return inClass ? cp(8) : { t: 'assert', kind: 'b' };
      case 'B':
        if (inClass) throw new RegexRefused('\\B in a class');
        return { t: 'assert', kind: 'B' };
      case 't': return cp(9);
      case 'n': return cp(10);
      case 'v': return cp(11);
      case 'f': return cp(12);
      case 'r': return cp(13);
      case '0':
        if (this.peek() !== undefined && /[0-9]/.test(this.peek()!)) throw new RegexRefused('octal escapes are not supported');
        return cp(0);
      case 'x': {
        const h = this.hex(2);
        return cp(h === null ? 0x78 : parseInt(h, 16));
      }
      case 'u': {
        if (this.f.u && this.peek() === '{') {
          const close = this.chars.indexOf('}', this.pos);
          const h = close < 0 ? '' : this.chars.slice(this.pos + 1, close).join('');
          if (!/^[0-9a-fA-F]{1,6}$/.test(h)) throw new RegexRefused('a malformed \\u{…} escape');
          this.pos = close + 1;
          return cp(parseInt(h, 16));
        }
        const h = this.hex(4);
        if (h === null) return cp(0x75);
        let code = parseInt(h, 16);
        // Under u, 😀 is one code point.
        if (this.f.u && code >= 0xd800 && code <= 0xdbff && this.peek() === '\\' && this.peek(1) === 'u') {
          const save = this.pos;
          this.pos += 2;
          const lo = this.hex(4);
          const low = lo === null ? -1 : parseInt(lo, 16);
          if (low >= 0xdc00 && low <= 0xdfff) code = (code - 0xd800) * 0x400 + (low - 0xdc00) + 0x10000;
          else this.pos = save;
        }
        return cp(code);
      }
      case 'c': {
        const l = this.peek();
        if (l === undefined || !/^[A-Za-z]$/.test(l)) throw new RegexRefused('\\c must be followed by an ASCII letter');
        this.pos++;
        return cp(l.charCodeAt(0) % 32);
      }
      case 'k': throw new RegexRefused('backreferences are not supported');
      case 'p':
      case 'P':
        if (this.f.u) throw new RegexRefused('\\p{…} property escapes are not supported');
        return cp(e.codePointAt(0)!);
      default:
        if (/[1-9]/.test(e)) throw new RegexRefused('backreferences are not supported');
        return cp(e.codePointAt(0)!);
    }
  }

  /** After '['. The class as one CharSet: members unioned, folded under i, then negated (as RegExp does). */
  private charClass(): CharSet {
    const negate = this.peek() === '^';
    if (negate) this.pos++;
    const pairs: [number, number][] = [];
    const add = (s: CharSet): void => { pairs.push(...s.pairs()); };
    const item = (): { t: 'cp'; cp: number; set: CharSet } | { t: 'set'; set: CharSet } => {
      const c = this.chars[this.pos++];
      if (c === undefined) throw new RegexRefused('unterminated class');
      if (c !== '\\') {
        const x = c.codePointAt(0)!;
        return { t: 'cp', cp: x, set: one(x) };
      }
      const e = this.escape(true);
      if (e.t === 'assert') throw new RegexRefused('an assertion in a class');
      return e;
    };
    while (this.peek() !== ']') {
      if (this.pos >= this.chars.length) throw new RegexRefused('unterminated class');
      const a = item();
      if (a.t === 'cp' && this.peek() === '-' && this.peek(1) !== ']' && this.peek(1) !== undefined) {
        this.pos++;
        const b = item();
        if (b.t === 'cp') {
          if (a.cp > b.cp) throw new RegexRefused('a class range out of order');
          pairs.push([a.cp, b.cp]);
        } else {
          // Annex B: [a-\d] is 'a', '-' and the digits.
          add(a.set);
          pairs.push([0x2d, 0x2d]);
          add(b.set);
        }
        continue;
      }
      add(a.set);
    }
    this.pos++; // ']'
    let set = CharSet.of(pairs);
    if (this.f.i) set = foldSet(set, this.f.u);
    return negate ? set.complement(this.max) : set;
  }
}

/** An upper bound on the NFA states a node compiles to (capped, so it never overflows). */
function estimate(n: Node): number {
  const cap = (x: number): number => Math.min(x, 1e9);
  switch (n.t) {
    case 'char':
    case 'assert':
      return 1;
    case 'group':
      return cap(n.alt.reduce((s, seq) => s + seq.reduce((a, x) => a + estimate(x), 0), 0) + n.alt.length);
    case 'rep': {
      const body = estimate(n.node);
      const copies = n.max === Infinity ? n.min + 1 : n.max;
      return cap(body * Math.max(copies, 1) + (n.max === Infinity ? 1 : n.max - n.min));
    }
  }
}

/** A compiled pattern: test() runs in O(subject length x states x log class ranges). */
export class LinearRegex {
  private constructor(
    private readonly start: State,
    private readonly states: number,
    private readonly f: Flags,
    private readonly word: CharSet,
    /** The largest range count of any character test in the pattern. */
    readonly maxRanges: number,
  ) {}

  /** Compiles `re` with `flags`; throws RegexRefused for what the engine does not support. */
  static compile(re: string, flags: string): LinearRegex {
    const f: Flags = { i: flags.includes('i'), m: flags.includes('m'), s: flags.includes('s'), u: flags.includes('u') };
    const ast = new Parser(re, f).parse();
    if (estimate(ast) > MAX_NFA_STATES) throw new RegexRefused(`the pattern is too large (over ${MAX_NFA_STATES} states; a large {n,m} repeats its body)`);
    let count = 0;
    let maxRanges = 0;
    const mk = (s: Omit<State, 'id'>): State => ({ ...s, id: count++ });
    const match = mk({ op: 'match' });
    // compile(node, next): the state that matches `node` and then continues at `next`.
    const compile = (n: Node, next: State): State => {
      switch (n.t) {
        case 'char':
          maxRanges = Math.max(maxRanges, n.set.rangeCount);
          return mk({ op: 'char', set: n.set, out: next });
        case 'assert': return mk({ op: 'assert', kind: n.kind, out: next });
        case 'group': {
          const starts = n.alt.map((seq) => seq.reduceRight((s, x) => compile(x, s), next));
          return starts.reduceRight((rest, s) => mk({ op: 'split', out: s, out1: rest }));
        }
        case 'rep': {
          let s: State;
          if (n.max === Infinity) {
            const loop = mk({ op: 'split' });
            loop.out = compile(n.node, loop);
            loop.out1 = next;
            s = loop;
          } else {
            s = next;
            for (let k = 0; k < n.max - n.min; k++) s = mk({ op: 'split', out: compile(n.node, s), out1: next });
          }
          for (let k = 0; k < n.min; k++) s = compile(n.node, s);
          return s;
        }
      }
    };
    const start = compile(ast, match);
    return new LinearRegex(start, count, f, wordSetFor(f), maxRanges);
  }

  /** The number of NFA states (at most MAX_NFA_STATES). */
  get size(): number {
    return this.states;
  }

  /** What `new RegExp(re, flags).test(subject)` answers, in linear time. */
  test(subject: string): boolean {
    return this.run(subject).matched;
  }

  /**
   * The work a test of `subject` does, in NFA state visits (each visit is at most one character-set
   * lookup). A state is visited at most once per subject position, so this never exceeds
   * size x (positions + 1), where positions is the subject's length in code units, or in code
   * points under u. @internal For tests: a deterministic bound where wall-clock time is not.
   */
  countSteps(subject: string): { matched: boolean; steps: number; positions: number } {
    return this.run(subject);
  }

  private run(subject: string): { matched: boolean; steps: number; positions: number } {
    // Code points under u, UTF-16 code units otherwise (as RegExp reads the subject).
    const cps: number[] = [];
    if (this.f.u) for (const ch of subject) cps.push(ch.codePointAt(0)!);
    else for (let i = 0; i < subject.length; i++) cps.push(subject.charCodeAt(i));
    const n = cps.length;
    const mark = new Int32Array(this.states).fill(-1);
    const word = (cp: number | undefined): boolean => cp !== undefined && this.word.has(cp);
    const lt = (cp: number | undefined): boolean => cp !== undefined && LINE_TERMINATORS.has(cp);
    let matched = false;
    const holds = (kind: AssertKind, i: number): boolean => {
      const prev = i > 0 ? cps[i - 1] : undefined;
      const cur = i < n ? cps[i] : undefined;
      switch (kind) {
        case '^': return i === 0 || (this.f.m && lt(prev));
        case '$': return i === n || (this.f.m && lt(cur));
        case 'b': return word(prev) !== word(cur);
        case 'B': return word(prev) === word(cur);
      }
    };
    // Adds `s` and everything reachable from it without reading a character, at position i.
    let steps = 0;
    const add = (list: State[], s: State | undefined, i: number): void => {
      if (!s || matched || mark[s.id] === i) return;
      mark[s.id] = i;
      steps++;
      switch (s.op) {
        case 'match': matched = true; return;
        case 'char': list.push(s); return;
        case 'split': add(list, s.out, i); add(list, s.out1, i); return;
        case 'assert': if (holds(s.kind!, i)) add(list, s.out, i); return;
      }
    };
    let list: State[] = [];
    add(list, this.start, 0);
    for (let i = 0; i < n && !matched; i++) {
      const c = cps[i];
      const next: State[] = [];
      for (const s of list) if (s.set!.has(c)) add(next, s.out, i + 1);
      add(next, this.start, i + 1); // an unanchored search starts again at every position
      list = next;
    }
    return { matched, steps, positions: n };
  }
}

/** @internal The case-folding equivalence group of `cp` under the i flag (tests). */
export function foldGroup(cp: number, u: boolean): number[] {
  return foldingFor(u).groupOf.get(cp) ?? [cp];
}
