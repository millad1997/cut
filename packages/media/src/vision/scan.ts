/**
 * One pass over the picture for everything that depends on WHERE something happens: which parts move and when, small
 * pictures of each moment for comparing takes, and how sharp each moment is. Camera shake is estimated and taken out first,
 * so a hand-held shot of a still room does not count as movement. No model is involved, so drawn, distant and turned
 * subjects are followed as well as faces are.
 */
import { watchPicture } from './watch.ts';

/** The picture is divided into this many cells along its longer side. */
export const GRID_LONG = 32;
/** 0..1 of the picture: x, y, w, h. */
export type Box = [number, number, number, number];

export interface Look {
  t: number;
  /** cols × rows RGB, three bytes a cell: what this moment looks like from far away. */
  rgb: number[];
  /** Fine detail in the picture. Only comparable within one recording. */
  sharp: number;
  luma: number;
}
export interface VisionScan {
  durationSec: number; cols: number; rows: number;
  /** Steps per second of `active`. */
  perSecond: number;
  /** For each step, the cells that moved as [cell, strength 1..255] pairs, flattened. Cell = row × cols + column. */
  active: number[][];
  /** Camera travel per step in fractions of the longer side, for telling a pan from a subject. */
  camera: [number, number][];
  looks: Look[]; looksPerSecond: number;
}
export interface ScanOptions { signal?: AbortSignal; onProgress?(done: number): void }

const LONG = 160, RATE = 10, STEP = 2;

/** The part of a scan that grows with the recording. */
export type Seen = Pick<VisionScan, 'active' | 'camera' | 'looks'>;
/** Takes small pictures, ten a second, and keeps what `VisionScan` holds. */
export class Sight {
  static readonly rate = RATE;
  readonly width: number; readonly height: number; readonly cols: number; readonly rows: number; readonly looksPerSecond: number;
  private readonly eye: Eye; private readonly every: number;
  private n: number; private sum: Float32Array; private cam: [number, number] = [0, 0];
  readonly seen: Seen = { active: [], camera: [], looks: [] };
  /** `first` is the number of the first picture that counts, an even one. */
  constructor(v: { width: number; height: number; durationSec: number }, first = 0) {
    const k = LONG / Math.max(v.width, v.height), cell = LONG / GRID_LONG;
    this.cols = Math.max(4, Math.round((v.width * k) / cell)); this.rows = Math.max(4, Math.round((v.height * k) / cell)); this.width = this.cols * cell; this.height = this.rows * cell;
    // Long recordings keep fewer looks, so an hour stays a few megabytes.
    this.looksPerSecond = v.durationSec > 1200 ? 0.5 : v.durationSec > 300 ? 1 : 2; this.every = RATE / this.looksPerSecond;
    this.eye = new Eye(this.width, this.height, this.cols, this.rows, cell); this.n = first; this.sum = new Float32Array(this.cols * this.rows);
  }
  /** A picture from just before the first one, to compare it with. */
  warm(rgb: Buffer): void { this.eye.see(rgb); }
  add(rgb: Buffer): void {
    const { seen, sum } = this, r = this.eye.see(rgb);
    if (this.n % this.every === 0) seen.looks.push({ t: this.n / RATE, ...this.eye.look(rgb) });
    for (let i = 0; i < sum.length; i++) sum[i] += r.cells[i] / STEP;
    this.cam = [this.cam[0] + r.shift[0] / LONG, this.cam[1] + r.shift[1] / LONG];
    if (++this.n % STEP === 0) this.step();
  }
  private step(): void { this.seen.active.push(pack(this.sum)); this.seen.camera.push([r4(this.cam[0]), r4(this.cam[1])]); this.sum = new Float32Array(this.cols * this.rows); this.cam = [0, 0]; }
  /** Closes the last step, when the recording ends in the middle of one. */
  end(): Seen { if (this.n % STEP) this.step(); return this.seen; }
}

export async function scanVision(file: string, o: ScanOptions = {}): Promise<VisionScan> { return (await watchPicture(file, { ...o, only: 'vision' })).vision; }
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
/** Below this a cell is only compression noise. */
const QUIET = 0.7;
function pack(cells: Float32Array): number[] {
  const out: number[] = [];
  cells.forEach((v, i) => { if (v >= QUIET) out.push(i, Math.min(255, Math.max(1, Math.round(v * 4)))); });
  return out;
}

class Eye {
  private w: number; private h: number; private cols: number; private rows: number; private cell: number;
  private prev: Float32Array | null = null;
  constructor(w: number, h: number, cols: number, rows: number, cell: number) { this.w = w; this.h = h; this.cols = cols; this.rows = rows; this.cell = cell; }

  /** Mean change per cell once the camera's own movement is explained away. */
  see(rgb: Buffer): { cells: Float32Array; shift: [number, number] } {
    const { w, h, cols, rows, cell } = this, n = w * h, cur = new Float32Array(n), cells = new Float32Array(cols * rows);
    for (let i = 0, j = 0; i < n; i++, j += 3) cur[i] = 0.2126 * rgb[j] + 0.7152 * rgb[j + 1] + 0.0722 * rgb[j + 2];
    const prev = this.prev;
    this.prev = cur;
    if (!prev) return { cells, shift: [0, 0] };
    let light = 0;
    for (let i = 0; i < n; i++) light += cur[i] - prev[i];
    light /= n;
    // One global translation, solved twice: the second time without the pixels a moving subject spoils.
    let u = 0, v = 0;
    for (let round = 0; round < 3; round++) {
      let xx = 0, xy = 0, yy = 0, xt = 0, yt = 0;
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        const i = y * w + x, gx = (cur[i + 1] - cur[i - 1] + prev[i + 1] - prev[i - 1]) / 4, gy = (cur[i + w] - cur[i - w] + prev[i + w] - prev[i - w]) / 4, t = cur[i] - prev[i] - light;
        if (round && Math.abs(t + gx * u + gy * v) > (round === 1 ? 6 : 3)) continue;
        xx += gx * gx; xy += gx * gy; yy += gy * gy; xt += gx * t; yt += gy * t;
      }
      const det = xx * yy - xy * xy;
      if (det < 1e-3 * (xx + yy + 1) ** 2 * 0.01) break;
      u = clamp((-yy * xt + xy * yt) / det, -3, 3); v = clamp((xy * xt - xx * yt) / det, -3, 3);
    }
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x, gx = (cur[i + 1] - cur[i - 1] + prev[i + 1] - prev[i - 1]) / 4, gy = (cur[i + w] - cur[i - w] + prev[i + w] - prev[i - w]) / 4;
      const rest = Math.abs(cur[i] - prev[i] - light + gx * u + gy * v);
      if (rest > 2) cells[Math.floor(y / cell) * cols + Math.floor(x / cell)] += rest;
    }
    for (let i = 0; i < cells.length; i++) cells[i] /= cell * cell;
    return { cells, shift: [u, v] };
  }

  look(rgb: Buffer): Omit<Look, 't'> {
    const { w, h, cols, rows, cell } = this, sums = new Float64Array(cols * rows * 3), g = this.prev!;
    let sharp = 0, luma = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, c = (Math.floor(y / cell) * cols + Math.floor(x / cell)) * 3;
      for (let k = 0; k < 3; k++) sums[c + k] += rgb[i * 3 + k];
      luma += g[i];
      if (x && y && x < w - 1 && y < h - 1) sharp += Math.abs(4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w]);
    }
    return { rgb: Array.from(sums, (s) => Math.round(s / (cell * cell))), sharp: Math.round((sharp / (w * h)) * 100) / 100, luma: Math.round((luma / (w * h * 255)) * 1000) / 1000 };
  }
}
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
