/**
 * Solid bodies: rounded slabs with real thickness. The side of a slab is traced per pixel, so its rounded corners and edges
 * catch the light smoothly. Original, generic shapes: even bezels, no notch, no marks, blank keys.
 */
import type { Vec3 } from '@cut/core';
import { asImage, context, type RenderCache } from '../cache.ts';
import type { Device } from '../device.ts';
import { roundRectPath } from '../geometry.ts';
import { at3, clipHalf, dot, inset, nearCut, planeMap, ray, sub, toScreen, type Camera, type Frame, type PlaneMap, type Pt } from './math.ts';
import type { Target } from './fill.ts';
import { lampBlock, type Lights } from './light.ts';
import { open } from './kernel.ts';
import { srgbTable, toLinear } from './pixels.ts';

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

/** Paints the visible sides (and the back, when seen from behind). The front face is painted separately, on top. `floor` limits a mirror image to below a floor and fades it with depth. */
export function drawSides(T: Target, cam: Camera, s: Slab, lights: Lights, opacity: number, floor: { y: number; fade: number } | null): void {
  const { front: f, r, thick } = s, back = inset(f, 0, 0, f.w, f.h, -thick), behind = dot(sub(cam.pos, f.o), f.n) < 0, a = planeMap(cam, behind ? back : f), b = planeMap(cam, behind ? f : back);
  if (!a || !b || thick <= 0 || opacity <= 0.002) return;
  const pts: Pt[] = [], depths: number[] = [];
  for (const p of [f, back]) for (const q of clipHalf([[-2, -2], [p.w + 2, -2], [p.w + 2, p.h + 2], [-2, p.h + 2]], ...nearCut(cam, p, 1))) { const v = toScreen(cam, at3(p, q[0], q[1])); pts.push([v[0], v[1]]); depths.push(v[2]); }
  if (pts.length < 3) return;
  // A rectangle that fits inside the rounded front, three pixels from its edge.
  const m = r * 0.3 + (3 * Math.max(...depths)) / cam.f, clear = !behind && Math.min(...depths) > 2 && m * 2 < Math.min(f.w, f.h), hull = convex(pts), k = open(), d0 = ray(cam, 0, 0);
  const inner = clear ? ([[m, m], [f.w - m, m], [f.w - m, f.h - m], [m, f.h - m]] as Pt[]).map((q) => toScreen(cam, at3(f, q[0], q[1]))) : [];
  const map = (x: PlaneMap) => [x.zx, x.zy, x.z0, x.au, x.ux, x.uy, x.u0, x.av, x.vx, x.vy, x.v0];
  k.doubles.set([
    T.at, T.w, T.h, ...map(a), ...map(b), f.w, f.h, r, thick, behind ? -1 : 1, opacity, cam.f, s.edge.metal, lights.ambient, ...s.edge.rgb.map(toLinear), ...f.o, ...f.u, ...f.v, ...f.n,
    ...d0, ...sub(ray(cam, 1, 0), d0), ...sub(ray(cam, 0, 1), d0), floor?.y ?? 0, floor?.fade ?? 0, srgbTable(), lights.lamps.length, ...lampBlock(lights),
    hull.length, ...hull.flat(), inner.length, ...inner.flatMap((q) => [q[0], q[1]]),
  ], k.params / 8);
  k.sides(k.params);
}
function convex(p: Pt[]): Pt[] {
  const s = [...p].sort((a, b) => a[0] - b[0] || a[1] - b[1]), turn = (o: Pt, a: Pt, b: Pt) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), half = (list: Pt[]) => { const h: Pt[] = []; for (const q of list) { while (h.length > 1 && turn(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop(); h.push(q); } h.pop(); return h; };
  return [...half(s), ...half(s.reverse())];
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
