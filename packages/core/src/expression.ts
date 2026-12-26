/**
 * Property expressions. This is a small arithmetic language with its own parser; it never touches `eval`,
 * `Function`, objects or globals, so an expression from an untrusted project file cannot do anything but compute numbers.
 *
 *   sin(t*4)*12 + value        [540 + wiggle(2, 30), 960]        p < 0.5 ? 0 : 1
 */
export type ExprScope = Record<string, number | number[]>;
type Val = number | number[];
type Node =
  | { k: 'num'; v: number } | { k: 'id'; n: string } | { k: 'arr'; items: Node[] }
  | { k: 'un'; op: string; a: Node } | { k: 'bin'; op: string; a: Node; b: Node }
  | { k: 'if'; c: Node; a: Node; b: Node } | { k: 'call'; n: string; args: Node[] } | { k: 'idx'; a: Node; i: Node };

const TOKEN = /\s*(?:(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+)|([A-Za-z_]\w*)|(<=|>=|==|!=|&&|\|\||\*\*|[-+*/%()[\],?:<>!]))/iy;

function tokenize(src: string): { t: 'n' | 'i' | 'o'; v: string }[] {
  const out: { t: 'n' | 'i' | 'o'; v: string }[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < src.length) {
    const from = TOKEN.lastIndex;
    if (!src.slice(from).trim()) break;
    const m = TOKEN.exec(src);
    if (!m) throw new SyntaxError(`Unexpected character at ${from + 1}: "${src.slice(from).trim()[0]}"`);
    out.push(m[1] !== undefined ? { t: 'n', v: m[1] } : m[2] !== undefined ? { t: 'i', v: m[2] } : { t: 'o', v: m[3] });
  }
  return out;
}

const PREC: Record<string, number> = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '>': 4, '<=': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6, '**': 8 };

function parse(src: string): Node {
  const tk = tokenize(src);
  let i = 0, depth = 0;
  const peek = () => tk[i]?.v;
  const eat = (v: string) => { if (peek() !== v || tk[i].t !== 'o') throw new SyntaxError(`Expected "${v}"${tk[i] ? ` before "${tk[i].v}"` : ' at the end'}`); i++; };
  const list = (end: string) => { const xs: Node[] = []; while (peek() !== end) { xs.push(tern()); if (peek() === ',') i++; else break; } eat(end); return xs; };
  function tern(): Node {
    if (++depth > 60) throw new SyntaxError('Expression is nested too deeply');
    const c = bin(0);
    let r = c;
    if (peek() === '?') { i++; const a = tern(); eat(':'); r = { k: 'if', c, a, b: tern() }; }
    depth--;
    return r;
  }
  function bin(min: number): Node {
    let a = unary();
    for (;;) {
      const op = tk[i]?.t === 'o' ? tk[i].v : '';
      const p = PREC[op];
      if (!p || p <= min) return a;
      i++;
      a = { k: 'bin', op, a, b: bin(op === '**' ? p - 1 : p) };
    }
  }
  function unary(): Node {
    if (tk[i]?.t === 'o' && (tk[i].v === '-' || tk[i].v === '!' || tk[i].v === '+')) { const op = tk[i++].v; return { k: 'un', op, a: bin(7) }; }
    let a = atom();
    while (peek() === '[') { i++; const ix = tern(); eat(']'); a = { k: 'idx', a, i: ix }; }
    return a;
  }
  function atom(): Node {
    const t = tk[i++];
    if (!t) throw new SyntaxError('Expression ended early');
    if (t.t === 'n') return { k: 'num', v: Number(t.v) };
    if (t.t === 'i') { if (peek() === '(') { i++; return { k: 'call', n: t.v, args: list(')') }; } return { k: 'id', n: t.v }; }
    if (t.v === '(') { const e = tern(); eat(')'); return e; }
    if (t.v === '[') return { k: 'arr', items: list(']') };
    throw new SyntaxError(`Unexpected "${t.v}"`);
  }
  const e = tern();
  if (i < tk.length) throw new SyntaxError(`Unexpected "${tk[i].v}"`);
  return e;
}

/** Deterministic hash noise in 0..1, identical in every JS engine. */
export function rand(seed: number, n = 0): number {
  let h = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul((n | 0) + 0x7f4a7c15, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}
/** Smooth value noise in -1..1. */
export function noise1(x: number, seed = 1): number {
  const i = Math.floor(x), u = x - i, s = u * u * (3 - 2 * u);
  return (rand(seed, i) * (1 - s) + rand(seed, i + 1) * s) * 2 - 1;
}

const scalar = (v: Val): number => (typeof v === 'number' ? v : v[0] ?? 0);
const F: Record<string, (a: number[], s: ExprScope) => number> = {
  sin: ([x]) => Math.sin(x), cos: ([x]) => Math.cos(x), tan: ([x]) => Math.tan(x), abs: ([x]) => Math.abs(x),
  floor: ([x]) => Math.floor(x), ceil: ([x]) => Math.ceil(x), round: ([x]) => Math.round(x), sqrt: ([x]) => Math.sqrt(Math.max(0, x)),
  exp: ([x]) => Math.exp(x), log: ([x]) => Math.log(x), pow: ([x, y]) => Math.pow(x, y), sign: ([x]) => Math.sign(x), fract: ([x]) => x - Math.floor(x),
  min: (a) => Math.min(...a), max: (a) => Math.max(...a), clamp: ([x, a = 0, b = 1]) => Math.min(b, Math.max(a, x)),
  mix: ([a, b, t]) => a + (b - a) * t, step: ([e, x]) => (x < e ? 0 : 1),
  smoothstep: ([a, b, x]) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); },
  /** wiggle(perSecond, amount, channel?) */
  wiggle: ([freq, amp, ch = 0], s) => noise1(scalar(s.t) * freq, scalar(s.seed) + ch * 101) * amp,
  random: ([n = 0], s) => rand(scalar(s.seed), n), noise: ([x], s) => noise1(x, scalar(s.seed)),
};
export const EXPRESSION_FUNCTIONS = Object.keys(F);
export const EXPRESSION_VARIABLES = ['f', 't', 'd', 'p', 'seed', 'value', 'pi'];

function zip(a: Val, b: Val, fn: (x: number, y: number) => number): Val {
  if (typeof a === 'number' && typeof b === 'number') return fn(a, b);
  const n = Math.max(typeof a === 'number' ? 0 : a.length, typeof b === 'number' ? 0 : b.length);
  return Array.from({ length: n }, (_, i) => fn(typeof a === 'number' ? a : a[i] ?? 0, typeof b === 'number' ? b : b[i] ?? 0));
}

function run(n: Node, s: ExprScope): Val {
  switch (n.k) {
    case 'num': return n.v;
    case 'arr': return n.items.map((x) => scalar(run(x, s)));
    case 'id': if (n.n === 'pi') return Math.PI; if (Object.hasOwn(s, n.n)) return s[n.n]; throw new ReferenceError(`Unknown name "${n.n}"`);
    case 'un': { const a = run(n.a, s); return n.op === '-' ? zip(0, a, (_, y) => -y) : n.op === '!' ? (scalar(a) ? 0 : 1) : a; }
    case 'if': return scalar(run(n.c, s)) ? run(n.a, s) : run(n.b, s);
    case 'idx': { const a = run(n.a, s); return typeof a === 'number' ? a : a[Math.floor(scalar(run(n.i, s)))] ?? 0; }
    case 'call': { if (!Object.hasOwn(F, n.n)) throw new ReferenceError(`Unknown function "${n.n}"`); return F[n.n](n.args.map((x) => scalar(run(x, s))), s); }
    case 'bin': {
      const a = run(n.a, s), b = run(n.b, s);
      switch (n.op) {
        case '+': return zip(a, b, (x, y) => x + y); case '-': return zip(a, b, (x, y) => x - y);
        case '*': return zip(a, b, (x, y) => x * y); case '/': return zip(a, b, (x, y) => (y === 0 ? 0 : x / y));
        case '%': return zip(a, b, (x, y) => (y === 0 ? 0 : x - y * Math.floor(x / y))); case '**': return zip(a, b, Math.pow);
        case '<': return +(scalar(a) < scalar(b)); case '>': return +(scalar(a) > scalar(b)); case '<=': return +(scalar(a) <= scalar(b)); case '>=': return +(scalar(a) >= scalar(b));
        case '==': return +(scalar(a) === scalar(b)); case '!=': return +(scalar(a) !== scalar(b)); case '&&': return scalar(a) && scalar(b); default: return scalar(a) || scalar(b);
      }
    }
  }
}

const cache = new Map<string, Node>();
function compiled(src: string): Node {
  let n = cache.get(src);
  if (!n) { n = parse(src); if (cache.size > 500) cache.clear(); cache.set(src, n); }
  return n;
}
/** Throws SyntaxError/ReferenceError with a readable message; the editor shows it and the renderer falls back to the base value. */
export function evalExpression(src: string, scope: ExprScope): Val { return run(compiled(src), scope); }
export function checkExpression(src: string): string | null {
  try { evalExpression(src, { f: 0, t: 0, d: 1, p: 0, seed: 1, value: 0 }); return null; } catch (e) { return (e as Error).message; }
}
