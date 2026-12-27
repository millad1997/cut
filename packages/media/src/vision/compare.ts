/** Comparing recordings by eye: is this the same setup, what changed between two takes, and where does something move that never moved before. */
import { activity, movers, percentile, union, type Mover } from './motion.ts';
import type { Box, Look, VisionScan } from './scan.ts';

/** What stands still: the middle value of every cell over a span. Things that pass through disappear. */
export function background(s: VisionScan, from = 0, to = Infinity): Uint8Array {
  const use = s.looks.filter((l) => l.t >= from && l.t <= to), pick = use.length ? use : s.looks.slice(0, 1), n = s.cols * s.rows * 3, out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = percentile(pick.map((l) => l.rgb[i]), 0.5);
  return out;
}
const apart = (a: ArrayLike<number>, b: ArrayLike<number>, i: number) => Math.abs(a[i * 3] - b[i * 3]) + Math.abs(a[i * 3 + 1] - b[i * 3 + 1]) + Math.abs(a[i * 3 + 2] - b[i * 3 + 2]);
/** 0..1: how much of the two pictures shows the same thing in the same place. Same camera position and room score above about 0.8. */
export function sameSetup(a: VisionScan, b: VisionScan, pa: ArrayLike<number> = background(a), pb: ArrayLike<number> = background(b)): number {
  if (a.cols !== b.cols || a.rows !== b.rows) return 0;
  const n = a.cols * a.rows;
  // A plain wall matches any other plain wall, so cells with detail around them count more.
  let same = 0, all = 0;
  for (let i = 0; i < n; i++) { const w = 1 + Math.min(4, detail(pa, i, a.cols, a.rows) / 12); all += w; const d = apart(pa, pb, i); same += w * Math.max(0, 1 - d / 60); }
  return same / all;
}
function detail(p: ArrayLike<number>, i: number, cols: number, rows: number): number {
  let d = 0;
  if (i % cols < cols - 1) d = Math.max(d, apart(p, p, i) || diff(p, i, i + 1));
  if (i + cols < cols * rows) d = Math.max(d, diff(p, i, i + cols));
  return d;
}
const diff = (p: ArrayLike<number>, i: number, j: number) => Math.abs(p[i * 3] - p[j * 3]) + Math.abs(p[i * 3 + 1] - p[j * 3 + 1]) + Math.abs(p[i * 3 + 2] - p[j * 3 + 2]);

/** Parts of the picture that differ between two moments, largest first. */
export function changes(s: Pick<VisionScan, 'cols' | 'rows'>, a: ArrayLike<number>, b: ArrayLike<number>, least = 24): Mover[] {
  const grid = new Float32Array(s.cols * s.rows);
  for (let i = 0; i < grid.length; i++) { const d = apart(a, b, i); if (d >= least) grid[i] = d / 6; }
  return movers(grid, s, 0.12);
}
/** The look nearest to a moment. */
export const lookAt = (s: VisionScan, t: number): Look => s.looks.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));

/** Movement in `s` in places that stayed still all through `others`: the thing that only happens this time. */
export function newMovement(s: VisionScan, others: VisionScan[]): { from: number; to: number; box: Box; energy: number } | null {
  const known = new Uint8Array(s.cols * s.rows);
  for (const o of others) activity(o, 0, o.durationSec).forEach((v, i) => {
    if (v * o.durationSec < 6) return;
    const x = i % s.cols, y = Math.floor(i / s.cols);
    for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) if (x + k >= 0 && x + k < s.cols && y + j >= 0 && y + j < s.rows) known[(y + j) * s.cols + x + k] = 1;
  });
  const fresh = s.active.map((cells) => { let e = 0; for (let j = 0; j < cells.length; j += 2) if (!known[cells[j]]) e += cells[j + 1]; return e; });
  const top = Math.max(0, ...fresh);
  if (top < 12) return null;
  const from = fresh.findIndex((e) => e > top * 0.25);
  let to = from;
  while (to < fresh.length && Math.max(...fresh.slice(to, to + 3)) > top * 0.05) to++;
  const grid = activity(s, from / s.perSecond, to / s.perSecond).map((v, i) => (known[i] ? 0 : v)), things = movers(grid, s, 0.15);
  if (!things.length) return null;
  return { from: from / s.perSecond, to: Math.min(s.durationSec, to / s.perSecond), box: union(things.filter((m) => m.share > 0.15).map((m) => m.box)), energy: things[0].energy };
}

/** The clearest moments for a cover or a freeze: sharp, neither dark nor blown out, and not in the middle of fast movement. */
export function bestStills(s: VisionScan, count = 3, minGapSec = 1): { t: number; score: number }[] {
  const sharp = percentile(s.looks.map((l) => l.sharp), 0.95) || 1, moving = s.active.map((c) => { let e = 0; for (let j = 1; j < c.length; j += 2) e += c[j]; return e; }), fast = percentile(moving, 0.95) || 1;
  const scored = s.looks.map((l) => ({ t: l.t, score: Math.min(1, l.sharp / sharp) * (l.luma < 0.12 || l.luma > 0.93 ? 0.4 : 1) * (1 - 0.35 * Math.min(1, (moving[Math.floor(l.t * s.perSecond)] ?? 0) / fast)) })).sort((a, b) => b.score - a.score);
  const out: typeof scored = [];
  for (const x of scored) if (out.length < count && out.every((o) => Math.abs(o.t - x.t) >= minGapSec)) out.push({ t: x.t, score: Math.round(x.score * 100) / 100 });
  return out;
}
