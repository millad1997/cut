/**
 * Memory and entry points of the compiled inner loops (kernel/kernel.c). Pictures, outlines and shadows live in one block
 * of memory shared by every scene in the process; the least recently used ones make room when it fills up.
 */
import { KERNEL } from './kernel/kernel.wasm.ts';

interface Exports {
  __heap_base: WebAssembly.Global; setup(): number;
  premultiply(px: number, n: number): number; unmultiply(px: number, n: number): void;
  halve(src: number, w: number, h: number, dst: number, nw: number, nh: number): void;
  fill(params: number): void; room(params: number): void; sides(params: number): void; shadow(params: number): void; enlarge(cells: number, nx: number, out: number, w: number, h: number, solid: number): void;
  soften(px: number, w: number, h: number, spare: number): void; overlay(half: number, w: number, h: number, out: number, W: number, H: number, k: number): void;
  expose(src: number, n: number, sum: number, square: number): void; develop(sum: number, n: number, count: number, out: number, square: number): void;
}
/** Only reserved, not used: untouched pages cost nothing. Never grows, so views into it stay valid. Smaller where a browser refuses. */
const SIZES = [1024, 512, 256].map((mb) => mb << 20);
/** Prepared pictures are kept while they total less than this share: about fourteen interface pictures at double density. */
const KEEP = 0.3;

export interface Kernel extends Exports { bytes: Uint8Array; words: Uint32Array; floats: Float32Array; doubles: Float64Array; /** 64×64 thresholds, 0–255. */ dither: Uint8Array; /** Where `fill` reads its parameters. */ params: number }
let kernel: Kernel | null = null, limit = 0;
let free: { at: number; size: number }[] = [];
const taken = new Map<number, number>();

export function open(): Kernel {
  if (kernel) return kernel;
  const bin = atob(KERNEL), code = new Uint8Array(bin.length);
  for (let i = 0; i < code.length; i++) code[i] = bin.charCodeAt(i);
  let memory: WebAssembly.Memory | null = null, why: unknown;
  for (const size of SIZES) try { memory = new WebAssembly.Memory({ initial: size >> 16, maximum: size >> 16 }); break; } catch (e) { why = e; }
  if (!memory) throw new Error(`3D scenes need 256 MB of free memory: ${(why as Error).message}`);
  const b = memory.buffer;
  limit = b.byteLength * KEEP;
  const x = new WebAssembly.Instance(new WebAssembly.Module(code), { env: { memory } }).exports as unknown as Exports, base = Math.ceil(Number(x.__heap_base.value) / 16) * 16, dither = x.setup();
  free = [{ at: base + 4096, size: b.byteLength - base - 4096 }];
  kernel = Object.assign(Object.create(null) as Kernel, x, { bytes: new Uint8Array(b), words: new Uint32Array(b), floats: new Float32Array(b), doubles: new Float64Array(b), dither: new Uint8Array(b, dither, 4096), params: base });
  return kernel;
}

/** Address of `bytes` of memory, not cleared. */
export function alloc(bytes: number): number {
  const size = Math.max(16, Math.ceil(bytes / 16) * 16);
  open();
  for (;;) {
    const i = free.findIndex((f) => f.size >= size);
    if (i >= 0) { const f = free[i], at = f.at; if (f.size === size) free.splice(i, 1); else { f.at += size; f.size -= size; } taken.set(at, size); return at; }
    if (!dropOldest()) throw new Error('This 3D scene needs more memory than CUT sets aside. Render it at a smaller size.');
  }
}
export function release(at: number): void {
  const size = taken.get(at);
  if (size === undefined) return;
  taken.delete(at);
  let i = free.findIndex((f) => f.at > at);
  if (i < 0) i = free.length;
  free.splice(i, 0, { at, size });
  for (const j of [i, i - 1]) if (j >= 0 && free[j + 1] && free[j].at + free[j].size === free[j + 1].at) { free[j].size += free[j + 1].size; free.splice(j + 1, 1); }
}

// ───────────────────────────── kept results ─────────────────────────────

interface Kept { value: unknown; bytes: number; blocks: number[]; held: number }
const kept = new Map<string, Kept>();
let total = 0, turn = 0;
function dropOldest(): boolean {
  for (const [k, e] of kept) if (e.held !== turn) { kept.delete(k); total -= e.bytes; e.blocks.forEach(release); return true; }
  return false;
}
let depth = 0;
/** Results used while one scene is drawn (and any scenes nested in it) are not dropped before it is finished. */
export function scene<T>(draw: () => T): T {
  if (!depth) { turn++; while (total > limit && dropOldest()); }
  depth++;
  try { return draw(); } finally { depth--; }
}
/** Returns the stored result for `key`, or makes it. `key` must contain everything that affects it; `bytes` is memory held outside the block. */
export function keep<T extends { blocks: number[]; bytes?: number }>(key: string, make: () => T): T {
  const hit = kept.get(key);
  if (hit) { kept.delete(key); hit.held = turn; kept.set(key, hit); return hit.value as T; }
  const value = make(), bytes = value.blocks.reduce((s, b) => s + (taken.get(b) ?? 0), value.bytes ?? 0);
  kept.set(key, { value, bytes, blocks: value.blocks, held: turn });
  total += bytes;
  return value;
}
export const keptBytes = (): number => total;
