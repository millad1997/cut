/**
 * Solid bodies: rounded slabs with real thickness. The side of a slab is traced per pixel, so its rounded corners and edges
 * catch the light smoothly. Original, generic shapes: even bezels, no notch, no marks, blank keys.
 */
import type { Vec3 } from '@cut/core';
import { asImage, context, type RenderCache } from '../cache.ts';
import type { Device } from '../device.ts';
import { roundRectPath } from '../geometry.ts';
import { clipHalf, dot, inset, nearCut, planeMap, ray, sdRound, sub, toScreen, at3, type Camera, type Frame, type Pt } from './math.ts';
import type { Target } from './fill.ts';
import { studio, wash, type Lights } from './light.ts';
import { open } from './kernel.ts';
import { toLinear, toSrgb } from './pixels.ts';

export interface Material { rgb: Vec3; /** 0 dull, 1 metal. */ metal: number }
export const METAL: Material = { rgb: [176, 180, 188], metal: 1 };
export const DARK: Material = { rgb: [44, 46, 52], metal: 0.85 };
export const PAPER: Material = { rgb: [236, 236, 232], metal: 0 };

/** `front` is the slab's front face; the body reaches `thick` units behind it. */
export interface Slab { front: Frame; r: number; thick: number; edge: Material }

export function bodyThickness(d: Device, w: number, h: number): number {
  const m = Math.min(w, h);
  return d === 'phone' ? m * 0.085 : d === 'laptop' ? w * 0.011 : d === 'browser' ? m * 0.012 : d === 'card' ? m * 0.018 : 0;
}

/** Paints the visible sides (and the back, when seen from behind). The front face is painted separately, on top. */
export function drawSides(T: Target, cam: Camera, s: Slab, lights: Lights, opacity: number, cut: [number, number, number] | null, fade: ((worldY: number) => number) | null): void {
  const { front: f, r, thick } = s, back = inset(f, 0, 0, f.w, f.h, -thick), behind = dot(sub(cam.pos, f.o), f.n) < 0;
  const a = planeMap(cam, behind ? back : f), b = planeMap(cam, behind ? f : back);
  if (!a || !b || thick <= 0 || opacity <= 0.002) return;
  const { dither, words: px32 } = open();
  const pts: Pt[] = [], limits: number[][] = [];
  for (const p of [f, back]) {
    let poly: Pt[] = [[-2, -2], [p.w + 2, -2], [p.w + 2, p.h + 2], [-2, p.h + 2]];
    poly = clipHalf(poly, ...nearCut(cam, p, 1));
    if (cut) poly = clipHalf(poly, cut[0], cut[1], cut[2] + (p === back ? -thick * f.n[1] : 0));
    for (const q of poly) { const v = toScreen(cam, at3(p, q[0], q[1])); pts.push([v[0], v[1]]); limits.push(v); }
  }
  if (pts.length < 3) return;
  const y0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[1]))) - 1), y1 = Math.min(T.h - 1, Math.ceil(Math.max(...pts.map((p) => p[1]))) + 1), hull = convex(pts);
  // The middle of the front face covers its own part of the body: no need to look there.
  const m = r * 0.3 + (3 * Math.max(...limits.map((v) => Math.max(1, v[2])))) / cam.f, inner = behind || limits.some((v) => v[2] < 2) || m * 2 > Math.min(f.w, f.h) ? null : ([[m, m], [f.w - m, m], [f.w - m, f.h - m], [m, f.h - m]] as Pt[]).map((q) => { const v = toScreen(cam, at3(f, q[0], q[1])); return [v[0], v[1]] as Pt; });
  const base: Vec3 = [toLinear(s.edge.rgb[0]), toLinear(s.edge.rgb[1]), toLinear(s.edge.rgb[2])], lightA: Vec3 = [0, 0, 0], lightB: Vec3 = [0, 0, 0], n: Vec3 = [0, 0, 0], sign = behind ? -1 : 1, { w, h } = f;
  for (let y = y0; y <= y1; y++) {
    const span = rowOf(hull, y);
    if (!span) continue;
    const Y = y + 0.5, x1 = Math.min(T.w - 1, Math.ceil(span[1]) + 1), skip = inner && across(inner, Y);
    for (let x = Math.max(0, Math.floor(span[0]) - 1); x <= x1; x++) {
      if (skip && x > skip[0] && x < skip[1]) x = Math.floor(skip[1]) + 1;
      const X = x + 0.5, ia = a.zx * X + a.zy * Y + a.z0, ib = b.zx * X + b.zy * Y + b.z0;
      if (ia <= 0 || ib <= 0) continue;
      const ax = a.au + (a.ux * X + a.uy * Y + a.u0) / ia, ay = a.av + (a.vx * X + a.vy * Y + a.v0) / ia, bx = b.au + (b.ux * X + b.uy * Y + b.u0) / ib, by = b.av + (b.vx * X + b.vy * Y + b.v0) / ib;
      const da = sdRound(ax, ay, w, h, r), per = 1 / (ia * cam.f);
      if (!behind && da < -per * 2.5) continue;
      // The line of sight between the two faces, seen from the front: does it cross the outline?
      let lo = 0, hi = 1;
      for (let i = 0; i < 9; i++) { const p = lo + (hi - lo) / 3, q = hi - (hi - lo) / 3; if (sdRound(ax + (bx - ax) * p, ay + (by - ay) * p, w, h, r) < sdRound(ax + (bx - ax) * q, ay + (by - ay) * q, w, h, r)) hi = q; else lo = p; }
      let t = (lo + hi) / 2;
      const db = sdRound(bx, by, w, h, r), dt = sdRound(ax + (bx - ax) * t, ay + (by - ay) * t, w, h, r), least = Math.min(da, db, dt);
      if (db <= dt) t = 1;
      const c = Math.min(1, Math.max(0, 0.5 - least / per));
      if (c <= 0) continue;
      let from = 0, to = da <= 0 ? 0 : t;
      if (da > 0 && least < 0) for (let i = 0; i < 9; i++) { const q = (from + to) / 2; if (sdRound(ax + (bx - ax) * q, ay + (by - ay) * q, w, h, r) > 0) from = q; else to = q; }
      const px = ax + (bx - ax) * to, py = ay + (by - ay) * to, deep = to * thick;
      const wy = f.o[1] + f.u[1] * px + f.v[1] * py - f.n[1] * (behind ? thick - deep : deep);
      let k = c * opacity;
      if (cut) { if (cut[0] * px + cut[1] * py + cut[2] - f.n[1] * deep < 0) continue; if (fade) k *= fade(wy); }
      if (k <= 0.003) continue;
      // Which way the edge faces here, rolling over towards the faces at both rims.
      const qx = Math.abs(px - w / 2) - w / 2 + r, qy = Math.abs(py - h / 2) - h / 2 + r;
      let nx = 0, ny = 0;
      if (qx > 0 && qy > 0) { const l = Math.hypot(qx, qy) || 1; nx = qx / l; ny = qy / l; } else if (qx > qy) nx = 1; else ny = 1;
      if (px < w / 2) nx = -nx; if (py < h / 2) ny = -ny;
      const rim = Math.min(thick * 0.32, 7), zf = Math.max(0, 1 - deep / rim) ** 2 - Math.max(0, 1 - (thick - deep) / rim) ** 2, nz = da <= 0 ? 1 : zf * 0.85, flat = Math.sqrt(Math.max(0, 1 - nz * nz));
      for (let q = 0; q < 3; q++) n[q] = f.u[q] * nx * flat + f.v[q] * ny * flat + f.n[q] * nz * sign;
      const d = ray(cam, X, Y), dl = Math.hypot(d[0], d[1], d[2]), dn = (d[0] * n[0] + d[1] * n[1] + d[2] * n[2]) / dl;
      studio(lights, [d[0] / dl - 2 * dn * n[0], d[1] / dl - 2 * dn * n[1], d[2] / dl - 2 * dn * n[2]], lightA);
      wash(lights, n, lightB);
      const graze = (1 - Math.min(1, Math.abs(dn))) ** 4, al = Math.round(k * 255), noise = dither[((y & 63) << 6) | (x & 63)] / 256, o = T.at / 4 + y * T.w + x, under = px32[o], ia2 = 1 - k;
      let v = al << 24;
      for (let q = 0; q < 3; q++) {
        const lin = s.edge.metal * lightA[q] * (base[q] * 1.5 + 0.35 * graze) + (1 - s.edge.metal) * (base[q] * Math.min(1.05, lightB[q]) + 0.03 * lightA[q]);
        v |= Math.min(al, Math.floor(toSrgb(Math.min(1, lin)) * k + noise)) << (q * 8);
      }
      if (al < 255) for (let q = 0; q < 4; q++) { const add = Math.round(((under >>> (q * 8)) & 255) * ia2), cur = (v >>> (q * 8)) & 255; v = (v & ~(255 << (q * 8))) | (Math.min(255, cur + add) << (q * 8)); }
      px32[o] = v;
    }
  }
}
function convex(p: Pt[]): Pt[] {
  const s = [...p].sort((a, b) => a[0] - b[0] || a[1] - b[1]), turn = (o: Pt, a: Pt, b: Pt) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), half = (list: Pt[]) => { const h: Pt[] = []; for (const q of list) { while (h.length > 1 && turn(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop(); h.push(q); } h.pop(); return h; };
  return [...half(s), ...half(s.reverse())];
}
function rowOf(poly: Pt[], y: number): Pt | null {
  let a = Infinity, b = -Infinity;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], lo = Math.min(p[1], q[1]), hi = Math.max(p[1], q[1]);
    if (hi < y - 1 || lo > y + 2) continue;
    for (const Y of [Math.max(lo, y - 1), Math.min(hi, y + 2)]) { const t = hi - lo < 1e-9 ? 0 : (Y - p[1]) / (q[1] - p[1]), x = p[0] + (q[0] - p[0]) * t; a = Math.min(a, x); b = Math.max(b, x); if (hi - lo < 1e-9) { a = Math.min(a, q[0]); b = Math.max(b, q[0]); } }
  }
  return b >= a ? [a, b] : null;
}

/** Where the line at height Y crosses a convex outline. */
function across(poly: Pt[], Y: number): Pt | null {
  let a = Infinity, b = -Infinity;
  for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; if (p[1] > Y !== q[1] > Y) { const x = p[0] + ((q[0] - p[0]) * (Y - p[1])) / (q[1] - p[1]); a = Math.min(a, x); b = Math.max(b, x); } }
  return b > a + 4 ? [a + 1, b - 1] : null;
}

/** Keyboard side of a laptop: blank keys and a touch area, drawn once. */
export function deckPicture(cache: RenderCache, w: number, h: number): { surface: CanvasImageSource; w: number; h: number } {
  const k = Math.min(2, 2400 / w), b = cache.bitmap(`deck|${w.toFixed(1)}|${h.toFixed(1)}`, () => {
    const s = cache.create(w * k, h * k), c = context(s);
    c.scale(k, k);
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#8f939b'); g.addColorStop(0.5, '#a9adb5'); g.addColorStop(1, '#b9bdc4');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    const kx = w * 0.09, kw = w - kx * 2, ky = h * 0.1, kh = h * 0.47, gap = w * 0.0052, rows = [14, 14, 13, 12, 11], rh = (kh - gap * rows.length) / (rows.length + 0.6);
    c.fillStyle = 'rgba(20,22,27,0.32)'; c.beginPath(); roundRectPath(c, kx - gap * 1.6, ky - gap * 1.6, kw + gap * 3.2, kh + gap * 3.2, gap * 2.4); c.fill();
    const key = (x: number, y: number, kw2: number, kh2: number) => { c.fillStyle = '#23252b'; c.beginPath(); roundRectPath(c, x, y, kw2, kh2, gap * 1.1); c.fill(); c.fillStyle = 'rgba(255,255,255,0.055)'; c.beginPath(); roundRectPath(c, x, y, kw2, Math.max(1, kh2 * 0.07), gap); c.fill(); };
    let y = ky;
    rows.forEach((n, r) => {
      const hh = r === 0 ? rh * 0.6 : rh, wide = [0, 0, 0.6, 0.95, 1.45][r], unit = (kw - gap * (n - 1)) / (n + wide * 2 * (r > 1 ? 1 : 0));
      let x = kx;
      for (let i = 0; i < n; i++) { const kw2 = unit * (r > 1 && (i === 0 || i === n - 1) ? 1 + wide : 1); key(x, y, kw2, hh); x += kw2 + gap; }
      y += hh + gap;
    });
    const bar = [1, 1, 1.25, 5.4, 1.25, 1, 1, 1, 1], u = (kw - gap * (bar.length - 1)) / bar.reduce((a, v) => a + v, 0);
    let x = kx;
    for (const v of bar) { key(x, y, u * v, rh); x += u * v + gap; }
    c.fillStyle = 'rgba(255,255,255,0.1)'; c.strokeStyle = 'rgba(20,22,27,0.28)'; c.lineWidth = Math.max(1, w * 0.0012);
    c.beginPath(); roundRectPath(c, w * 0.32, h * 0.645, w * 0.36, h * 0.3, w * 0.008); c.fill(); c.stroke();
    return { surface: s, ox: 0, oy: 0, density: 1 };
  });
  return { surface: asImage(b.surface), w: b.surface.width, h: b.surface.height };
}
