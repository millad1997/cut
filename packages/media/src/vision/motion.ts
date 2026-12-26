/** Reading a scan: where things move, which moving things belong together, when movement starts, peaks and stops. Pure functions. */
import type { Box, VisionScan } from './scan.ts';

export interface Mover { box: Box; /** Centre of the movement itself, 0..1. */ at: [number, number]; /** Share of all movement in the span, 0..1. */ share: number; /** Mean strength per second. */ energy: number }
type Grid = Pick<VisionScan, 'cols' | 'rows'>;

/** Total movement per cell over a span, in strength per second. */
export function activity(s: VisionScan, from: number, to: number): Float32Array {
  const out = new Float32Array(s.cols * s.rows), a = Math.max(0, Math.floor(from * s.perSecond)), b = Math.min(s.active.length, Math.max(a + 1, Math.ceil(to * s.perSecond)));
  for (let i = a; i < b; i++) { const cells = s.active[i]; for (let j = 0; j < cells.length; j += 2) out[cells[j]] += cells[j + 1]; }
  const n = Math.max(1, b - a);
  for (let i = 0; i < out.length; i++) out[i] /= n;
  return out;
}

/** Groups neighbouring moving cells into things. `floor` is the part of the strongest cell below which a cell is ignored. */
export function movers(grid: Float32Array, { cols, rows }: Grid, floor = 0.1): Mover[] {
  const soft = blur(grid, cols, rows), top = Math.max(...soft), all = grid.reduce((a, b) => a + b, 0);
  if (top < 1 || !all) return [];
  const seen = new Uint8Array(soft.length), out: Mover[] = [];
  for (let start = 0; start < soft.length; start++) {
    if (seen[start] || soft[start] < Math.max(0.6, top * floor)) continue;
    const queue = [start], own: number[] = [];
    seen[start] = 1;
    for (let q = queue.pop(); q !== undefined; q = queue.pop()) {
      own.push(q);
      const cx = q % cols, cy = Math.floor(q / cols);
      for (let y = Math.max(0, cy - 1); y <= Math.min(rows - 1, cy + 1); y++) for (let x = Math.max(0, cx - 1); x <= Math.min(cols - 1, cx + 1); x++) { const i = y * cols + x; if (!seen[i] && soft[i] >= Math.max(0.6, top * floor)) { seen[i] = 1; queue.push(i); } }
    }
    let e = 0, mx = 0, my = 0, x0 = cols, y0 = rows, x1 = 0, y1 = 0;
    for (const i of own) {
      const x = i % cols, y = Math.floor(i / cols), v = grid[i];
      e += v; mx += v * (x + 0.5); my += v * (y + 0.5);
      if (v > 0) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + 1); y1 = Math.max(y1, y + 1); }
    }
    if (e > 0) out.push({ box: [x0 / cols, y0 / rows, (x1 - x0) / cols, (y1 - y0) / rows], at: [mx / e / cols, my / e / rows], share: e / all, energy: e });
  }
  return out.sort((a, b) => b.energy - a.energy);
}
function blur(g: Float32Array, cols: number, rows: number): Float32Array {
  const out = new Float32Array(g.length);
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    let s = 0, n = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const X = x + i, Y = y + j; if (X < 0 || Y < 0 || X >= cols || Y >= rows) continue; const k = i || j ? 1 : 2; s += g[Y * cols + X] * k; n += k; }
    out[y * cols + x] = s / n;
  }
  return out;
}
/** Movement in one part of the picture, per step. */
export function energyIn(s: VisionScan, box: Box = [0, 0, 1, 1]): number[] {
  const inside = cellsIn(box, s);
  return s.active.map((cells) => { let e = 0; for (let j = 0; j < cells.length; j += 2) if (inside[cells[j]]) e += cells[j + 1]; return e; });
}
export function cellsIn([x, y, w, h]: Box, { cols, rows }: Grid): Uint8Array {
  const out = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (c + 0.5 >= x * cols && c + 0.5 <= (x + w) * cols && r + 0.5 >= y * rows && r + 0.5 <= (y + h) * rows) out[r * cols + c] = 1;
  return out;
}

export interface MotionSpan { from: number; to: number; peak: number; /** Relative to the liveliest moment of the recording, 0..1. */ strength: number; path: [number, number][]; box: Box }
/** Stretches in which something moves, with where it went. */
export function motionSpans(s: VisionScan, o: { minSec?: number; joinSec?: number; box?: Box } = {}): MotionSpan[] {
  const e = smooth(energyIn(s, o.box), 1), top = percentile(e, 0.98), base = percentile(e, 0.1), cut = base + (top - base) * 0.12;
  if (top < 4) return [];
  const raw: [number, number][] = [];
  for (let i = 0; i < e.length; i++) if (e[i] > cut) { const from = i; while (i < e.length && e[i] > cut) i++; raw.push([from, i]); }
  const joined: [number, number][] = [];
  for (const r of raw) { const last = joined.at(-1); if (last && r[0] - last[1] <= (o.joinSec ?? 0.6) * s.perSecond) last[1] = r[1]; else joined.push([...r]); }
  return joined.filter(([a, b]) => (b - a) / s.perSecond >= (o.minSec ?? 0.4)).map(([a, b]) => {
    let peak = a;
    for (let i = a; i < b; i++) if (e[i] > e[peak]) peak = i;
    const grid = activity(s, a / s.perSecond, b / s.perSecond), things = movers(grid, s, 0.06);
    return { from: a / s.perSecond, to: Math.min(s.durationSec, b / s.perSecond), peak: (peak + 0.5) / s.perSecond, strength: Math.min(1, e[peak] / top), path: pathOf(s, a, b, o.box), box: union(things.length ? things.map((m) => m.box) : [[0, 0, 1, 1]]) };
  });
}
/** Centre of the movement for each step; while nothing moves it stays where it was, and before that where it will be. */
export function pathOf(s: VisionScan, a: number, b: number, box?: Box): [number, number][] {
  const inside = box && cellsIn(box, s), steps: { e: number; x: number; y: number }[] = [];
  for (let i = a; i < b; i++) {
    const c = s.active[i] ?? [];
    let e = 0, x = 0, y = 0;
    for (let j = 0; j < c.length; j += 2) if (!inside || inside[c[j]]) { e += c[j + 1]; x += c[j + 1] * ((c[j] % s.cols) + 0.5); y += c[j + 1] * (Math.floor(c[j] / s.cols) + 0.5); }
    steps.push({ e, x, y });
  }
  // A few stray cells while the picture is otherwise still are noise, not a direction.
  const least = percentile(steps.map((p) => p.e), 0.9) * 0.08, out = steps.map((p): [number, number] | null => (p.e > least && p.e > 0 ? [p.x / p.e / s.cols, p.y / p.e / s.rows] : null));
  let last = out.find((p) => p !== null) ?? ([0.5, 0.5] as [number, number]);
  return out.map((p) => (last = p ?? [last[0], last[1]]));
}
export const union = (b: Box[]): Box => { const x = Math.min(...b.map((r) => r[0])), y = Math.min(...b.map((r) => r[1])); return [x, y, Math.max(...b.map((r) => r[0] + r[2])) - x, Math.max(...b.map((r) => r[1] + r[3])) - y]; };
export const percentile = (v: ArrayLike<number>, p: number): number => { const s = Array.from(v).sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.floor(s.length * p)))] : 0; };
export function smooth(v: number[], radius: number): number[] { return v.map((_, i) => { let s = 0, n = 0; for (let j = Math.max(0, i - radius); j <= Math.min(v.length - 1, i + radius); j++) { s += v[j]; n++; } return s / n; }); }
