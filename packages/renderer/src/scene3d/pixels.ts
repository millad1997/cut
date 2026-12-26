/**
 * Pixels as packed 32-bit words (little-endian RGBA, colour multiplied by alpha). Two channels are processed per
 * multiplication, and every step is integer arithmetic, so Node and every browser produce the same bytes.
 */
import type { RenderCache } from '../cache.ts';

export interface Level { w: number; h: number; px: Uint32Array }
/** `levels[i]` is the picture at 1/2ⁱ size, each pixel the exact average of four. */
export interface Texture { w: number; h: number; levels: Level[]; opaque: boolean; bytes: number }

export const MASK = 0x00ff00ff;
export const pack = (r: number, g: number, b: number, a = 1): number => {
  const k = Math.min(1, Math.max(0, a)), c = (v: number) => Math.round(Math.min(255, Math.max(0, v)) * k);
  return (c(r) | (c(g) << 8) | (c(b) << 16) | (Math.round(k * 255) << 24)) >>> 0;
};

function halveLevel(l: Level): Level {
  const w = Math.max(1, (l.w + 1) >> 1), h = Math.max(1, (l.h + 1) >> 1), s = l.px, d = new Uint32Array(w * h);
  for (let y = 0; y < h; y++) {
    const r0 = Math.min(l.h - 1, y * 2) * l.w, r1 = Math.min(l.h - 1, y * 2 + 1) * l.w;
    for (let x = 0; x < w; x++) {
      const x0 = Math.min(l.w - 1, x * 2), x1 = Math.min(l.w - 1, x * 2 + 1);
      const a = s[r0 + x0], b = s[r0 + x1], c = s[r1 + x0], e = s[r1 + x1];
      const rb = ((a & MASK) + (b & MASK) + (c & MASK) + (e & MASK) + 0x20002) >>> 2, ag = (((a >>> 8) & MASK) + ((b >>> 8) & MASK) + ((c >>> 8) & MASK) + ((e >>> 8) & MASK) + 0x20002) >>> 2;
      d[y * w + x] = (rb & MASK) | ((ag & MASK) << 8);
    }
  }
  return { w, h, px: d };
}

/** Takes unmultiplied RGBA bytes as a canvas returns them. The bytes are reused, not copied. */
export function makeTexture(data: Uint8ClampedArray, w: number, h: number, opaque: boolean): Texture {
  const px = new Uint32Array(data.buffer, data.byteOffset, w * h);
  let solid = true;
  if (!opaque) for (let i = 0; i < px.length; i++) {
    const c = px[i], a = c >>> 24;
    if (a === 255) continue;
    solid = false;
    if (a === 0) { px[i] = 0; continue; }
    const k = Math.imul(a, 0x101) + 1; // a / 255 in 16 bits, exact at both ends
    const r = (Math.imul(c & 255, k) + 0x8000) >>> 16, g = (Math.imul((c >>> 8) & 255, k) + 0x8000) >>> 16, b = (Math.imul((c >>> 16) & 255, k) + 0x8000) >>> 16;
    px[i] = r | (g << 8) | (b << 16) | (a << 24);
  }
  const levels: Level[] = [{ w, h, px }];
  let bytes = px.byteLength;
  while (Math.max(levels.at(-1)!.w, levels.at(-1)!.h) > 4) { const l = halveLevel(levels.at(-1)!); levels.push(l); bytes += l.px.byteLength; }
  return { w, h, levels, opaque: solid, bytes };
}

/** Bounded store of prepared pictures, one per host. Least recently used goes first. */
class Store {
  private map = new Map<string, { v: unknown; bytes: number }>();
  private bytes = 0;
  private limit: number;
  constructor(limit: number) { this.limit = limit; }
  get<T>(key: string, make: () => { v: T; bytes: number }): T {
    const hit = this.map.get(key);
    if (hit) { this.map.delete(key); this.map.set(key, hit); return hit.v as T; }
    const e = make();
    this.map.set(key, e); this.bytes += e.bytes;
    for (const [k, x] of this.map) { if (this.bytes <= this.limit || k === key) break; this.map.delete(k); this.bytes -= x.bytes; }
    return e.v;
  }
}
const stores = new WeakMap<RenderCache, Store>();
/** 220 MB: about ten prepared interface pictures at double density. */
export function storeFor(cache: RenderCache): Store { let s = stores.get(cache); if (!s) stores.set(cache, (s = new Store(220e6))); return s; }

// ───────────────────────────── light ─────────────────────────────

export const toLinear = (v: number): number => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
export const toSrgb = (v: number): number => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
let tables: { lin: Uint32Array; srgb: Uint8Array } | null = null;
/** sRGB byte ↔ linear light in 16 bits. A byte survives the round trip unchanged. */
export function lightTables(): { lin: Uint32Array; srgb: Uint8Array } {
  if (tables) return tables;
  const lin = new Uint32Array(256), srgb = new Uint8Array(65536);
  for (let i = 0; i < 256; i++) lin[i] = Math.round(toLinear(i) * 65535);
  for (let i = 0; i < 65536; i++) srgb[i] = Math.round(toSrgb(i / 65535));
  for (let i = 0; i < 256; i++) srgb[lin[i]] = i;
  return (tables = { lin, srgb });
}

/** 64×64 thresholds 0–255 without visible pattern; hides the steps that 8-bit gradients would show. */
export const DITHER: Uint8Array = (() => {
  const d = new Uint8Array(4096);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) { const a = 0.06711056 * x + 0.00583715 * y, b = 52.9829189 * (a - Math.floor(a)); d[y * 64 + x] = Math.floor((b - Math.floor(b)) * 256); }
  return d;
})();
