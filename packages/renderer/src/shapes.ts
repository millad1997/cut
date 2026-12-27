import type { AnimContext, ShapeClip, Vec2 } from '@cut/core';
import { clamp, roundRectPath, val } from './geometry.ts';
import { parsePath, polyLength, tracePolys, trimPolys, type Poly } from './path.ts';
import type { Ctx2D, Env } from './types.ts';
import { warn } from './types.ts';

const K = 0.5522847498;
/** Outline of a built-in shape as path data, starting at the top centre so draw-on animations begin where a hand would. */
function outline(c: ShapeClip, w: number, h: number, radius: number): string {
  if (c.shape === 'ellipse') {
    const x = w / 2, y = h / 2, kx = x * K, ky = y * K;
    return `M${x} 0C${x + kx} 0 ${w} ${y - ky} ${w} ${y}C${w} ${y + ky} ${x + kx} ${h} ${x} ${h}C${x - kx} ${h} 0 ${y + ky} 0 ${y}C0 ${y - ky} ${x - kx} 0 ${x} 0Z`;
  }
  const r = clamp(radius, 0, Math.min(w, h) / 2), q = r * (1 - K);
  if (r <= 0) return `M${w / 2} 0H${w}V${h}H0V0Z`;
  return `M${w / 2} 0H${w - r}C${w - q} 0 ${w} ${q} ${w} ${r}V${h - r}C${w} ${h - q} ${w - q} ${h} ${w - r} ${h}H${r}C${q} ${h} 0 ${h - q} 0 ${h - r}V${r}C0 ${q} ${q} 0 ${r} 0Z`;
}

function polys(env: Env, d: string): Poly[] {
  return env.cache.value(`path|${d}`, () => {
    try { return parsePath(d); } catch (e) { warn(env, `A shape could not be drawn. ${(e as Error).message}`); return []; }
  });
}

export function drawShape(ctx: Ctx2D, env: Env, c: ShapeClip, f: number, a: AnimContext): void {
  const [w, h] = c.box, st = c.stroke;
  const trim = c.trim ? val(env, c.trim, f, a, [0, 1] as Vec2) : ([0, 1] as Vec2);
  const whole = trim[0] <= 0 && trim[1] >= 1;
  const color = st?.color ?? c.fill ?? '#ffffff', width = st?.width ?? 8;
  ctx.lineCap = st?.cap ?? 'round';
  ctx.lineJoin = 'round';

  if (c.shape === 'line' || c.shape === 'arrow') {
    const from = c.path ? polys(env, c.path) : [{ points: [[0, h / 2], [w, h / 2]] as Vec2[], closed: false }];
    const fitted = c.path && c.viewBox ? scalePolys(from, c.viewBox, w, h) : from;
    const shown = trimPolys(fitted, trim[0], trim[1]);
    if (!shown.length) return;
    ctx.strokeStyle = color; ctx.lineWidth = width;
    if (c.shape === 'arrow') arrowHead(ctx, shown, width, trim[1] - trim[0], fitted);
    ctx.beginPath(); tracePolys(ctx, shown); ctx.stroke();
    return;
  }

  if (c.shape === 'path') {
    if (!c.path) { warn(env, `The path shape “${c.name || c.id}” has no path data.`); return; }
    const all = c.viewBox ? scalePolys(polys(env, c.path), c.viewBox, w, h) : polys(env, c.path);
    // Fill follows the draw-on so a filled drawing does not appear before its outline.
    if (c.fill && c.fill !== 'none') { ctx.save(); ctx.globalAlpha *= whole || !st ? 1 : clamp((trim[1] - trim[0] - 0.6) / 0.4, 0, 1); ctx.fillStyle = c.fill; ctx.beginPath(); tracePolys(ctx, all); ctx.fill(); ctx.restore(); }
    if (st && st.width > 0) { ctx.strokeStyle = st.color; ctx.lineWidth = st.width; ctx.beginPath(); tracePolys(ctx, trimPolys(all, trim[0], trim[1])); ctx.stroke(); }
    return;
  }

  const radius = val(env, c.radius, f, a, 0);
  if (c.fill && c.fill !== 'none') {
    ctx.save();
    if (!whole && st) ctx.globalAlpha *= clamp((trim[1] - trim[0] - 0.6) / 0.4, 0, 1);
    ctx.fillStyle = c.fill;
    ctx.beginPath();
    // Without an outline the trim wipes the fill itself.
    if (!whole && !st) { ctx.rect(w * trim[0], 0, w * Math.max(0, trim[1] - trim[0]), h); ctx.clip(); ctx.beginPath(); }
    if (c.shape === 'ellipse') ctx.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2); else roundRectPath(ctx, 0, 0, w, h, radius);
    ctx.fill();
    ctx.restore();
  }
  if (st && st.width > 0) {
    ctx.strokeStyle = st.color; ctx.lineWidth = st.width;
    ctx.beginPath();
    if (whole) { if (c.shape === 'ellipse') ctx.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2); else roundRectPath(ctx, 0, 0, w, h, radius); }
    else tracePolys(ctx, trimPolys(parsePath(outline(c, w, h, radius)), trim[0], trim[1]));
    ctx.stroke();
  }
}

function scalePolys(ps: Poly[], vb: [number, number, number, number], w: number, h: number): Poly[] {
  // Keeps proportions, like an SVG image in a box.
  const s = Math.min(w / vb[2], h / vb[3]), ox = (w - vb[2] * s) / 2 - vb[0] * s, oy = (h - vb[3] * s) / 2 - vb[1] * s;
  return ps.map((p) => ({ closed: p.closed, points: p.points.map(([x, y]) => [x * s + ox, y * s + oy] as Vec2) }));
}

/** Head grows in as the shaft is drawn, and points along the last stretch of the line. */
function arrowHead(ctx: Ctx2D, shown: Poly[], width: number, part: number, all: Poly[]): void {
  const pts = shown[shown.length - 1].points, tip = pts[pts.length - 1], total = all.reduce((n, p) => n + polyLength(p), 0);
  const size = Math.min(width * 4.2, total * 0.45) * clamp(part * 3, 0, 1);
  let back = pts[0];
  for (let i = pts.length - 2; i >= 0; i--) { back = pts[i]; if (Math.hypot(tip[0] - back[0], tip[1] - back[1]) >= size * 0.6) break; }
  const ang = Math.atan2(tip[1] - back[1], tip[0] - back[0]);
  ctx.beginPath();
  ctx.moveTo(tip[0] - Math.cos(ang - 0.6) * size, tip[1] - Math.sin(ang - 0.6) * size);
  ctx.lineTo(tip[0], tip[1]);
  ctx.lineTo(tip[0] - Math.cos(ang + 0.6) * size, tip[1] - Math.sin(ang + 0.6) * size);
  ctx.stroke();
}
