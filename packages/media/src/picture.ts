import { spawn } from 'node:child_process';
import { join } from 'node:path';
import type { Asset } from '@cut/core';
import { resolveFile } from './asset.ts';
import { toSdr } from './color.ts';
import { abortError, MediaError } from './errors.ts';
import { explain, waitFor } from './ffmpeg.ts';
import { probeCached } from './probe.ts';
import { tools } from './tools.ts';

/** First picture of a new shot. `score` is 0..1: how different it is from the picture before. */
export interface SceneCut { t: number; score: number }
/** What one pass over the picture measures. Series have `perSecond` values per second, starting at source second 0. */
export interface PictureScan {
  durationSec: number; fps: number; perSecond: number;
  scenes: SceneCut[];
  /** 0..1, how much of the picture changes between frames. Overall brightness changes and cuts are not counted. */
  motion: number[];
  /** 0..1 average brightness. */
  brightness: number[];
  /** Where the movement is, 0..1 across and down the picture; null while nothing moves. */
  motionCentre: ([number, number] | null)[];
}
export interface PictureOptions {
  signal?: AbortSignal;
  onProgress?(p: { stage: string; progress: number }): void;
  /** 0..1; higher finds more cuts. Default 0.5. */
  sensitivity?: number;
}
export interface PictureAnalysis extends PictureScan {
  version: 1; assetId: string;
  /** What this analysis did not look at, so callers never read "no faces" into a missing field. */
  notChecked: string[];
}

export const PICTURE_LONG = 64;
const LONG = PICTURE_LONG, PER_SECOND = 4;

/** Decodes the whole file once at thumbnail size. Prefer passing the proxy: it is much quicker to decode. */
export async function scanPicture(file: string, o: PictureOptions = {}): Promise<PictureScan> {
  const p = await probeCached(file);
  if (!p.video) throw new MediaError('This file has no picture to analyse.');
  const v = p.video, k = LONG / Math.max(v.width, v.height);
  const w = Math.max(8, Math.round(v.width * k)), h = Math.max(8, Math.round(v.height * k)), size = w * h * 3;
  const rate = p.nominalFps ?? { num: 30, den: 1 }, fps = rate.num / rate.den;
  const child = spawn(tools.ffmpeg, ['-hide_banner', '-nostats', '-loglevel', 'error', '-nostdin', '-threads', process.env.CUT_THREADS ?? '0', '-i', file, '-map', `0:${p.videoIndex}`,
    '-vf', `settb=AVTB,setpts=PTS-STARTPTS-2000,fps=${rate.num}/${rate.den}:round=up:start_time=0,${toSdr(v, { width: w, height: h }, 'rgb24', 'fast').replace('flags=bilinear', 'flags=area')}`, '-f', 'rawvideo', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const done = waitFor(child, o.signal);
  done.catch(() => undefined);
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (s: string) => { stderr = (stderr + s).slice(-8192); });

  const track = new Track(w, h, fps);
  const total = Math.max(1, Math.round(v.durationSec * fps));
  let part: Buffer = Buffer.alloc(size), filled = 0, frames = 0;
  for await (const chunk of child.stdout as AsyncIterable<Buffer>) {
    let at = 0;
    while (at < chunk.length) {
      const n = Math.min(size - filled, chunk.length - at);
      chunk.copy(part, filled, at, at + n);
      filled += n; at += n;
      if (filled === size) {
        part = track.add(part); filled = 0;
        if (++frames % 60 === 0) o.onProgress?.({ stage: 'picture', progress: Math.min(1, frames / total) });
      }
    }
  }
  const { code, signal } = await done;
  if (o.signal?.aborted) throw abortError();
  if (code !== 0 && !frames) throw explain(stderr, [file], signal);
  o.onProgress?.({ stage: 'picture', progress: 1 });
  return { durationSec: frames / fps, fps, ...track.result(o.sensitivity ?? 0.5) };
}

export async function detectScenes(file: string, o: PictureOptions = {}): Promise<SceneCut[]> {
  return (await scanPicture(file, o)).scenes;
}

/** Shots, movement and brightness of one asset, read from its proxy when there is one. */
export async function analyzePicture(asset: Asset, projectDir: string, o: PictureOptions = {}): Promise<PictureAnalysis> {
  if (asset.kind !== 'video') throw new MediaError(`“${asset.name}” is not a video.`);
  const file = asset.derived.proxy ? join(projectDir, asset.derived.proxy) : resolveFile(asset.file, projectDir);
  return { version: 1, assetId: asset.id, ...(await scanPicture(file, o)), notChecked: ['faces', 'subject', 'text'] };
}

const BINS = 8;
/** What every frame leaves behind. Parts of a recording that were read one after the other are joined by joining these. */
export interface FrameSeries { diff: number[]; hist: number[]; luma: number[]; move: number[]; centre: ([number, number] | null)[]; back: number[][] }
export class Track implements FrameSeries {
  readonly #w: number; readonly #h: number; readonly #fps: number;
  /** The last few pictures, newest first. */
  #past: Buffer[] = [];
  #prevHist = new Float32Array(BINS * 3);
  #prevMean = 0;
  /** Per frame, compared with the frame before. */
  readonly diff: number[] = []; readonly hist: number[] = []; readonly luma: number[] = []; readonly move: number[] = []; readonly centre: ([number, number] | null)[] = [];
  /** Difference from 2, 3 and 4 frames back, to tell a flash from a cut. */
  readonly back: number[][] = [];
  constructor(w: number, h: number, fps: number) { this.#w = w; this.#h = h; this.#fps = fps; }

  /** Takes ownership of `cur` and returns a buffer that can be filled next. */
  add(cur: Buffer): Buffer {
    const n = this.#w * this.#h, prev = this.#past[0], hist = new Float32Array(BINS * 3);
    let sum = 0;
    for (let i = 0; i < cur.length; i += 3) {
      sum += 0.2126 * cur[i] + 0.7152 * cur[i + 1] + 0.0722 * cur[i + 2];
      for (let c = 0; c < 3; c++) hist[c * BINS + (cur[i + c] >> 5)] += 1 / (3 * n);
    }
    const mean = sum / n;
    let diff = 0, move = 0, mx = 0, my = 0, hd = 0;
    if (prev) {
      const shift = mean - this.#prevMean;
      for (let i = 0, k = 0; i < cur.length; i += 3, k++) {
        const dr = cur[i] - prev[i], dg = cur[i + 1] - prev[i + 1], db = cur[i + 2] - prev[i + 2];
        diff += Math.abs(dr) + Math.abs(dg) + Math.abs(db);
        const m = Math.abs(0.2126 * dr + 0.7152 * dg + 0.0722 * db - shift);
        if (m > 6) { move += m; mx += m * (k % this.#w); my += m * Math.floor(k / this.#w); }
      }
      for (let i = 0; i < hist.length; i++) hd += Math.abs(hist[i] - this.#prevHist[i]) / 2;
    }
    this.back.push(this.#past.slice(1).map((old) => { let d = 0; for (let i = 0; i < cur.length; i++) d += Math.abs(cur[i] - old[i]); return d / (n * 3); }));
    this.diff.push(diff / (n * 3)); this.hist.push(hd); this.luma.push(mean / 255); this.move.push(move / (n * 255));
    this.centre.push(move > n * 0.4 ? [(mx / move + 0.5) / this.#w, (my / move + 0.5) / this.#h] : null);
    this.#prevHist = hist; this.#prevMean = mean;
    this.#past.unshift(cur);
    return this.#past.length > 4 ? this.#past.pop()! : Buffer.alloc(cur.length);
  }

  /** Everything seen so far, without the first `warm` frames, which only served to have something to compare with. */
  series(warm = 0): FrameSeries { return { diff: this.diff.slice(warm), hist: this.hist.slice(warm), luma: this.luma.slice(warm), move: this.move.slice(warm), centre: this.centre.slice(warm), back: this.back.slice(warm) }; }
  /** Goes on from frames that were seen earlier. */
  join(s: FrameSeries): void { for (const k of ['diff', 'hist', 'luma', 'move', 'centre', 'back'] as const) for (const v of s[k]) (this[k] as unknown[]).push(v); }

  /** A cut stands out from the frames around it; fast movement raises all of them together. */
  #cuts(sensitivity: number): number[] {
    const floor = 22 - 20 * sensitivity, ratio = 5.5 - 4 * sensitivity, gap = Math.max(2, Math.round(this.#fps * 0.2)), out: number[] = [];
    for (let i = 1; i < this.diff.length; i++) {
      const d = this.diff[i];
      if (d < floor || this.hist[i] < 0.08) continue;
      let around = 0, n = 0;
      for (let j = i - 6; j <= i + 6; j++) if (j > 0 && j !== i && j < this.diff.length) { around += this.diff[j]; n++; }
      if (d < ratio * (n ? around / n : 0) + 2) continue;
      // A flash or a bad frame: within three frames the picture is back to what it was before (start), or is again what it was (end).
      const returns = (b: number | undefined) => b !== undefined && b < d * 0.35;
      if ([1, 2, 3].some((j) => returns(this.back[i + j]?.[j - 1])) || this.back[i].some(returns)) continue;
      const last = out.at(-1);
      if (last !== undefined && i - last < gap) { if (this.diff[last] < d) out[out.length - 1] = i; continue; }
      out.push(i);
    }
    return out;
  }

  result(sensitivity: number): Pick<PictureScan, 'perSecond' | 'scenes' | 'motion' | 'brightness' | 'motionCentre'> {
    const cuts = this.#cuts(sensitivity), isCut = new Set(cuts), motion: number[] = [], brightness: number[] = [], motionCentre: ([number, number] | null)[] = [];
    const round = (x: number) => Math.round(x * 10000) / 10000;
    for (let s = 0; s * this.#fps / PER_SECOND < this.diff.length; s++) {
      const a = Math.round((s * this.#fps) / PER_SECOND), b = Math.min(this.diff.length, Math.max(a + 1, Math.round(((s + 1) * this.#fps) / PER_SECOND)));
      let m = 0, mn = 0, l = 0, x = 0, y = 0, cw = 0;
      for (let i = a; i < b; i++) {
        l += this.luma[i];
        if (i === 0 || isCut.has(i)) continue;
        m += this.move[i]; mn++;
        const c = this.centre[i];
        if (c) { x += c[0] * this.move[i]; y += c[1] * this.move[i]; cw += this.move[i]; }
      }
      motion.push(round(mn ? m / mn : 0)); brightness.push(round(l / (b - a))); motionCentre.push(cw ? [round(x / cw), round(y / cw)] : null);
    }
    return { perSecond: PER_SECOND, motion, brightness, motionCentre, scenes: cuts.map((i) => ({ t: i / this.#fps, score: round(Math.min(1, this.diff[i] / 80)) })) };
  }
}
