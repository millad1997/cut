/** Decodes parts of a reference to small pictures in memory. Nothing is written to disk. */
import { spawn } from 'node:child_process';
import { abortError, explain, MediaError, probeCached, toSdr, tools, waitFor } from '@cut/media';

export interface Window { from: number; to: number }
export interface Small {
  fps: number; from: number; w: number; h: number;
  /** One byte a pixel, w × h, per frame. */
  gray: Uint8Array[];
  /** Coarse colour: cw × ch cells, three values each, per frame. */
  cells: Float32Array[]; cw: number; ch: number;
}

/** Decodes [from, to) at a fixed rate and hands over each frame. The buffer is reused, so copy what you keep. */
export async function eachFrame(file: string, o: { win: Window; fps: number; width: number; height: number; format: 'rgb24' | 'gray'; signal?: AbortSignal }, take: (data: Buffer, i: number) => void): Promise<number> {
  const p = await probeCached(file);
  if (!p.video) throw new MediaError('This file has no picture to measure.');
  const { win, fps, width: w, height: h } = o, size = w * h * (o.format === 'gray' ? 1 : 3), total = Math.max(1, Math.round((win.to - win.from) * fps));
  const child = spawn(tools.ffmpeg, ['-hide_banner', '-nostats', '-loglevel', 'error', '-nostdin', '-threads', process.env.CUT_THREADS ?? '0', ...(win.from > 0 ? ['-ss', win.from.toFixed(3)] : []), '-i', file, '-map', `0:${p.videoIndex}`,
    '-vf', `settb=AVTB,setpts=PTS-STARTPTS-1000,fps=${fps}:round=up:start_time=0,${toSdr(p.video, { width: w, height: h }, o.format, 'fast').replace('flags=bilinear', 'flags=area')}`, '-frames:v', String(total), '-f', 'rawvideo', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const done = waitFor(child, o.signal);
  done.catch(() => undefined);
  let stderr = '', filled = 0, n = 0;
  child.stderr.setEncoding('utf8').on('data', (s: string) => { stderr = (stderr + s).slice(-8192); });
  const part = Buffer.alloc(size);
  for await (const chunk of child.stdout as AsyncIterable<Buffer>) for (let at = 0; at < chunk.length;) {
    const k = Math.min(size - filled, chunk.length - at);
    chunk.copy(part, filled, at, at + k);
    filled += k; at += k;
    if (filled === size) { filled = 0; take(part, n++); }
  }
  const { code, signal } = await done;
  if (o.signal?.aborted) throw abortError();
  if (code !== 0 && !n) throw explain(stderr, [file], signal);
  return n;
}

export const LONG = 160;
const CELL = 8;
export async function decodeSmall(file: string, win: Window, o: { signal?: AbortSignal; onProgress?(done: number): void } = {}): Promise<Small> {
  const p = await probeCached(file);
  if (!p.video) throw new MediaError('This file has no picture to measure.');
  const v = p.video, k = LONG / Math.max(v.width, v.height), w = Math.max(CELL, Math.round((v.width * k) / CELL) * CELL), h = Math.max(CELL, Math.round((v.height * k) / CELL) * CELL);
  const native = p.nominalFps ? p.nominalFps.num / p.nominalFps.den : v.fps || 30, fps = native > 32 ? native / Math.ceil(native / 32) : Math.max(8, native), cw = w / CELL, ch = h / CELL, total = Math.max(1, (win.to - win.from) * fps);
  const out: Small = { fps, from: win.from, w, h, gray: [], cells: [], cw, ch };
  await eachFrame(file, { win, fps, width: w, height: h, format: 'rgb24', signal: o.signal }, (d, i) => {
    const g = new Uint8Array(w * h), c = new Float32Array(cw * ch * 3);
    for (let y = 0, q = 0, j = 0; y < h; y++) for (let x = 0; x < w; x++, q++, j += 3) {
      const r = d[j], gg = d[j + 1], b = d[j + 2], at = ((y >> 3) * cw + (x >> 3)) * 3;
      g[q] = (r * 54 + gg * 183 + b * 19) >> 8;
      c[at] += r; c[at + 1] += gg; c[at + 2] += b;
    }
    for (let q = 0; q < c.length; q++) c[q] /= CELL * CELL;
    out.gray.push(g); out.cells.push(c);
    if (i % 60 === 0) o.onProgress?.(Math.min(1, i / total));
  });
  o.onProgress?.(1);
  return out;
}

/** The whole file when it is short. Otherwise evenly spaced stretches, each long enough to hold several shots. */
export function windowsFor(seconds: number, most = 180, piece = 30): Window[] {
  if (seconds <= most) return [{ from: 0, to: seconds }];
  const n = Math.floor(most / piece);
  return Array.from({ length: n }, (_, i) => { const from = ((seconds - piece) * i) / (n - 1); return { from, to: from + piece }; });
}
