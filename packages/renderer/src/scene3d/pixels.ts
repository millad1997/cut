/** Pictures ready for the 3D scene: colour multiplied by alpha, with a stack of ever smaller copies. */
import { alloc, open } from './kernel.ts';

export interface Level { /** Address of its first pixel. */ at: number; w: number; h: number }
/** `levels[i]` is the picture at 1/2ⁱ size, each pixel the exact average of four. */
export interface Texture { w: number; h: number; levels: Level[]; opaque: boolean; blocks: number[] }

export const pack = (r: number, g: number, b: number, a = 1): number => {
  const k = Math.min(1, Math.max(0, a)), c = (v: number) => Math.round(Math.min(255, Math.max(0, v)) * k);
  return (c(r) | (c(g) << 8) | (c(b) << 16) | (Math.round(k * 255) << 24)) >>> 0;
};

/** Takes plain RGBA bytes as a canvas returns them. */
export function makeTexture(data: Uint8ClampedArray, w: number, h: number, opaque: boolean): Texture {
  const k = open(), sizes: [number, number][] = [[w, h]];
  while (Math.max(...sizes.at(-1)!) > 4) { const [a, b] = sizes.at(-1)!; sizes.push([Math.max(2, (a + 1) >> 1), Math.max(2, (b + 1) >> 1)]); }
  // Reads always take two pixels each way, so even a line gets a second row.
  const W = Math.max(2, w), H = Math.max(2, h);
  sizes[0] = [W, H];
  const base = alloc(sizes.reduce((s, [a, b]) => s + a * b * 4 + 16, 0)), levels: Level[] = [];
  let at = base;
  for (const [a, b] of sizes) { levels.push({ at, w: a, h: b }); at += Math.ceil((a * b * 4) / 16) * 16; }
  if (W === w && H === h) k.bytes.set(data, base);
  else for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const s = (Math.min(h - 1, y) * w + Math.min(w - 1, x)) * 4; for (let c = 0; c < 4; c++) k.bytes[base + (y * W + x) * 4 + c] = data[s + c]; }
  const solid = opaque || k.premultiply(base, W * H) === 1;
  for (let i = 1; i < levels.length; i++) { const s = levels[i - 1], d = levels[i]; k.halve(s.at, s.w, s.h, d.at, d.w, d.h); }
  return { w, h, levels, opaque: solid, blocks: [base] };
}

export const toLinear = (v: number): number => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
const curve = (v: number): number => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
let fine: { at: number; table: Float32Array } | null = null;
/** Linear light 0–1 to an sRGB value 0–255, from a table with 4096 steps along the square root. */
function fineTable(): { at: number; table: Float32Array } {
  if (fine) return fine;
  const at = alloc(4098 * 4), table = open().floats.subarray(at / 4, at / 4 + 4098);
  for (let i = 0; i < 4098; i++) table[i] = curve(Math.min(1, (i / 4096) ** 2));
  return (fine = { at, table });
}
export const srgbTable = (): number => fineTable().at;
export function toSrgb(v: number): number {
  const { table } = fineTable(), x = Math.sqrt(v <= 0 ? 0 : v >= 1 ? 1 : v) * 4096, i = x | 0;
  return table[i] + (table[i + 1] - table[i]) * (x - i);
}
let tables: { lin: number; srgb: number } | null = null;
/** Addresses of: sRGB byte → 16-bit linear light, and back. A byte survives the round trip unchanged. */
export function lightTables(): { lin: number; srgb: number } {
  if (tables) return tables;
  const k = open(), lin = alloc(1024), srgb = alloc(65536);
  for (let i = 0; i < 256; i++) k.words[lin / 4 + i] = Math.round(toLinear(i) * 65535);
  for (let i = 0; i < 65536; i++) k.bytes[srgb + i] = Math.round(curve(i / 65535));
  for (let i = 0; i < 256; i++) k.bytes[srgb + k.words[lin / 4 + i]] = i;
  return (tables = { lin, srgb });
}
