/** SVG path data → polylines, so paths can be measured and drawn on gradually. */
import type { Vec2 } from '@cut/core';

export interface Poly { points: Vec2[]; closed: boolean }
const ARGS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/** Throws a readable error for malformed data. */
export function parsePath(d: string, tolerance = 0.25): Poly[] {
  const out: Poly[] = [];
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) ?? [];
  let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, cx = 0, cy = 0, last = '';
  let cur: Poly | null = null;
  const line = (nx: number, ny: number) => { if (!cur) { cur = { points: [[x, y]], closed: false }; out.push(cur); } cur.points.push([nx, ny]); x = nx; y = ny; };
  const curve = (fn: (t: number) => Vec2, size: number) => { const n = Math.min(96, Math.max(4, Math.ceil(Math.sqrt(size / tolerance)))); for (let k = 1; k <= n; k++) line(...fn(k / n)); };
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) cmd = tokens[i++]; else if (!cmd) throw new Error('The path must start with a move command, for example “M 0 0”.');
    const up = cmd.toUpperCase(), rel = cmd !== up, need = ARGS[up];
    if (need === undefined) throw new Error(`The path uses an unknown command “${cmd}”.`);
    // Compact paths write the two arc flags without spaces: “a5 5 0 0110 10”.
    if (up === 'A') for (const k of [3, 4]) { const t = tokens[i + k]; if (t && t.length > 1 && /^[01]/.test(t)) tokens.splice(i + k, 1, t[0], t.slice(1)); }
    const a = tokens.slice(i, i + need).map(Number);
    if (a.length < need || a.some((v) => !Number.isFinite(v))) throw new Error(`The path command “${cmd}” is missing numbers.`);
    i += need;
    const ox = rel ? x : 0, oy = rel ? y : 0, fx = x, fy = y;
    switch (up) {
      case 'M': x = a[0] + ox; y = a[1] + oy; sx = x; sy = y; cur = { points: [[x, y]], closed: false }; out.push(cur); cmd = rel ? 'l' : 'L'; break;
      case 'L': line(a[0] + ox, a[1] + oy); break;
      case 'H': line(a[0] + ox, y); break;
      case 'V': line(x, a[0] + oy); break;
      case 'C': case 'S': {
        const [x1, y1] = up === 'C' ? [a[0] + ox, a[1] + oy] : last === 'C' || last === 'S' ? [2 * x - cx, 2 * y - cy] : [x, y];
        const o = up === 'C' ? 2 : 0, x2 = a[o] + ox, y2 = a[o + 1] + oy, ex = a[o + 2] + ox, ey = a[o + 3] + oy;
        curve((t) => { const q = 1 - t; return [q * q * q * fx + 3 * q * q * t * x1 + 3 * q * t * t * x2 + t * t * t * ex, q * q * q * fy + 3 * q * q * t * y1 + 3 * q * t * t * y2 + t * t * t * ey]; }, Math.hypot(x1 - fx, y1 - fy) + Math.hypot(x2 - x1, y2 - y1) + Math.hypot(ex - x2, ey - y2));
        cx = x2; cy = y2; break;
      }
      case 'Q': case 'T': {
        const [x1, y1] = up === 'Q' ? [a[0] + ox, a[1] + oy] : last === 'Q' || last === 'T' ? [2 * x - cx, 2 * y - cy] : [x, y];
        const o = up === 'Q' ? 2 : 0, ex = a[o] + ox, ey = a[o + 1] + oy;
        curve((t) => { const q = 1 - t; return [q * q * fx + 2 * q * t * x1 + t * t * ex, q * q * fy + 2 * q * t * y1 + t * t * ey]; }, Math.hypot(x1 - fx, y1 - fy) + Math.hypot(ex - x1, ey - y1));
        cx = x1; cy = y1; break;
      }
      case 'A': arc(fx, fy, a, a[5] + ox, a[6] + oy, curve, line); break;
      case 'Z': if (cur) { (cur as Poly).closed = true; if (x !== sx || y !== sy) line(sx, sy); } x = sx; y = sy; cur = null; cmd = ''; break;
    }
    last = up;
  }
  return out.filter((p) => p.points.length > 1);
}

/** Endpoint arc → centre form, following the SVG implementation notes. */
function arc(x0: number, y0: number, a: number[], x: number, y: number, curve: (fn: (t: number) => Vec2, size: number) => void, line: (x: number, y: number) => void): void {
  let rx = Math.abs(a[0]), ry = Math.abs(a[1]);
  if (!rx || !ry) { line(x, y); return; }
  if (x0 === x && y0 === y) return;
  const phi = (a[2] * Math.PI) / 180, c = Math.cos(phi), s = Math.sin(phi), dx = (x0 - x) / 2, dy = (y0 - y) / 2;
  const x1 = c * dx + s * dy, y1 = -s * dx + c * dy, l = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (l > 1) { rx *= Math.sqrt(l); ry *= Math.sqrt(l); }
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  const k = (Boolean(a[3]) !== Boolean(a[4]) ? 1 : -1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - den) / den));
  const cxp = (k * rx * y1) / ry, cyp = (-k * ry * x1) / rx, cx = c * cxp - s * cyp + (x0 + x) / 2, cy = s * cxp + c * cyp + (y0 + y) / 2;
  const t0 = Math.atan2((y1 - cyp) / ry, (x1 - cxp) / rx), t1 = Math.atan2((-y1 - cyp) / ry, (-x1 - cxp) / rx);
  let d = t1 - t0;
  if (a[4] && d < 0) d += Math.PI * 2;
  if (!a[4] && d > 0) d -= Math.PI * 2;
  curve((t) => { const q = t0 + d * t, X = rx * Math.cos(q), Y = ry * Math.sin(q); return [c * X - s * Y + cx, s * X + c * Y + cy]; }, Math.abs(d) * Math.max(rx, ry));
}

export function polyLength(p: Poly): number { let n = 0; for (let i = 1; i < p.points.length; i++) n += Math.hypot(p.points[i][0] - p.points[i - 1][0], p.points[i][1] - p.points[i - 1][1]); return n; }

/** The part of a set of polylines between `from` and `to` (0..1 of their combined length). */
export function trimPolys(ps: Poly[], from: number, to: number): Poly[] {
  if (from <= 0 && to >= 1) return ps;
  const total = ps.reduce((n, p) => n + polyLength(p), 0), a = Math.max(0, from) * total, b = Math.min(1, to) * total;
  if (b <= a) return [];
  const out: Poly[] = [];
  let run = 0;
  for (const p of ps) {
    let cur: Vec2[] = [];
    for (let i = 1; i < p.points.length; i++) {
      const [x0, y0] = p.points[i - 1], [x1, y1] = p.points[i], len = Math.hypot(x1 - x0, y1 - y0), s = run, e = run + len;
      run = e;
      if (len === 0 || e <= a || s >= b) continue;
      const u = Math.max(0, (a - s) / len), v = Math.min(1, (b - s) / len);
      if (!cur.length) cur.push([x0 + (x1 - x0) * u, y0 + (y1 - y0) * u]);
      cur.push([x0 + (x1 - x0) * v, y0 + (y1 - y0) * v]);
    }
    if (cur.length > 1) out.push({ points: cur, closed: false });
    cur = [];
  }
  return out;
}
export function tracePolys(ctx: CanvasRenderingContext2D, ps: Poly[], sx = 1, sy = 1, ox = 0, oy = 0): void {
  for (const p of ps) {
    p.points.forEach(([x, y], i) => (i ? ctx.lineTo(x * sx + ox, y * sy + oy) : ctx.moveTo(x * sx + ox, y * sy + oy)));
    if (p.closed) ctx.closePath();
  }
}
