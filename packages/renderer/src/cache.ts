import { readColoursWith } from './colour.ts';
import { currentMatrix } from './geometry.ts';
import type { Ctx2D, RenderHost, Surface } from './types.ts';

/** About 160 MB of RGBA. Shadows, glyph bitmaps, mip levels and textures share it, least recently used first out. */
const MAX_PIXELS = 40e6;

export interface Bitmap { surface: Surface; /** Offset of the bitmap's top-left from its logical origin, in full-size pixels. */ ox: number; oy: number; /** Full-size pixels per bitmap pixel; above 1 for soft bitmaps stored small. */ density: number }

export function context(s: Surface): Ctx2D {
  const c = s.getContext('2d');
  if (!c) throw new Error(`This computer could not create a ${s.width}×${s.height} drawing surface. Close other projects or lower the preview size.`);
  return c;
}
export const asImage = (s: Surface): CanvasImageSource => s as unknown as CanvasImageSource;

/** Per-host store for things that are expensive to draw and identical between frames, plus reusable scratch surfaces. */
export class RenderCache {
  private bitmaps = new Map<string, Bitmap & { px: number }>();
  private pixels = 0;
  private values = new Map<string, unknown>();
  private free = new Map<string, Surface[]>();
  private host: RenderHost;
  private measurer: Ctx2D | null = null;
  private recent = new Set<string>();
  constructor(host: RenderHost) { this.host = host; }

  /** Keys must contain everything that affects the pixels. */
  bitmap(key: string, make: () => Bitmap): Bitmap {
    const hit = this.bitmaps.get(key);
    if (hit) { this.bitmaps.delete(key); this.bitmaps.set(key, hit); return hit; }
    const b = make();
    const entry = { ...b, px: b.surface.width * b.surface.height };
    this.bitmaps.set(key, entry);
    this.pixels += entry.px;
    for (const [k, v] of this.bitmaps) {
      if (this.pixels <= MAX_PIXELS || k === key) break;
      this.bitmaps.delete(k);
      this.pixels -= v.px;
    }
    return entry;
  }

  /** True from the second time on. Lets an expensive picture be stored only once it has proved to be standing still. */
  seen(key: string): boolean {
    if (this.recent.has(key)) return true;
    this.recent.add(key);
    if (this.recent.size > 64) this.recent.delete(this.recent.values().next().value!);
    return false;
  }

  value<T>(key: string, make: () => T): T {
    if (this.values.has(key)) return this.values.get(key) as T;
    if (this.values.size > 4000) this.values.clear();
    const v = make();
    this.values.set(key, v);
    return v;
  }

  create(w: number, h: number): Surface { return this.host.createCanvas(Math.max(1, Math.ceil(w)), Math.max(1, Math.ceil(h))); }

  /** A cleared scratch surface with default state. Always give it back with `release`. */
  scratch(w: number, h: number): Surface {
    const W = Math.max(1, Math.ceil(w)), H = Math.max(1, Math.ceil(h));
    const s = this.free.get(`${W}x${H}`)?.pop();
    if (!s) return this.host.createCanvas(W, H);
    const c = context(s);
    c.reset?.();
    if (!c.reset) { c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over'; c.filter = 'none'; }
    c.clearRect(0, 0, W, H);
    return s;
  }
  release(...surfaces: Surface[]): void {
    for (const s of surfaces) {
      const k = `${s.width}x${s.height}`;
      const list = this.free.get(k) ?? [];
      if (list.length < 4) list.push(s);
      this.free.delete(k);
      this.free.set(k, list);
      // Animated sizes would otherwise pile up one pool per size.
      if (this.free.size > 16) this.free.delete(this.free.keys().next().value!);
    }
  }

  /** Context used only for measuring text. */
  measure(): Ctx2D { return (this.measurer ??= context(this.host.createCanvas(8, 8))); }

  stats(): { bitmaps: number; pixels: number } { return { bitmaps: this.bitmaps.size, pixels: this.pixels }; }
}

const caches = new WeakMap<RenderHost, RenderCache>();
export function cacheFor(host: RenderHost): RenderCache {
  let c = caches.get(host);
  if (!c) { c = new RenderCache(host); caches.set(host, c); readColoursWith(() => c!.measure()); }
  return c;
}

/**
 * Draws something that covers `rect` and is likely to stay the same for many frames, such as a page under a resting
 * camera. The second time it is stored at screen resolution, and from then on copied pixel for pixel. Only used where the
 * copy is exact: upright, and starting on whole device pixels.
 */
export function drawHeld(ctx: Ctx2D, cache: RenderCache, key: string, rect: [number, number, number, number], draw: (ctx: Ctx2D) => void): void {
  const [a, b, c, d, e, f] = currentMatrix(ctx), x = rect[0] * a + e, y = rect[1] * d + f, w = rect[2] * a, h = rect[3] * d;
  const whole = (v: number) => Math.abs(v - Math.round(v)) < 1e-4;
  const id = `held|${key}|${a}|${d}|${rect.join(',')}`;
  if (b || c || a <= 0 || d <= 0 || ![x, y, w, h].every(whole) || w * h > 9e6 || !cache.seen(id)) { draw(ctx); return; }
  const held = cache.bitmap(id, () => {
    const s = cache.create(Math.round(w), Math.round(h)), sc = context(s);
    sc.setTransform(a, 0, 0, d, -rect[0] * a, -rect[1] * d);
    draw(sc);
    return { surface: s, ox: 0, oy: 0, density: 1 };
  });
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(asImage(held.surface), Math.round(x), Math.round(y));
  ctx.restore();
}
