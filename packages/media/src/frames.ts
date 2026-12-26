import { spawn, type ChildProcess } from 'node:child_process';
import type { Readable } from 'node:stream';
import type { Rational, VideoInfo } from '@cut/core';
import { toSdr } from './color.ts';
import { abortError, MediaError } from './errors.ts';
import { explain } from './ffmpeg.ts';
import { probeCached } from './probe.ts';
import { tools } from './tools.ts';

/** One decoded picture. `data` is reused after later calls on the same reader: copy it if you keep it. */
export interface DecodedFrame {
  data: Buffer; width: number; height: number;
  /** On screen from `t0` until `t1`, in source seconds (0 = the first picture of the file). `t1` is Infinity for the last one. */
  t0: number; t1: number;
}
export interface FrameReader {
  readonly width: number; readonly height: number;
  /** The picture on screen at source second `sec`. Before the start it is the first picture, after the end the last one. */
  frameAt(sec: number): Promise<DecodedFrame>;
  /** How far `sec` is from what this reader can serve without seeking; 0 = already decoded. For choosing between readers. */
  distance(sec: number): number;
  /** Things worth telling the user, for example that the file ends early. */
  readonly warnings: string[];
  /** Times ffmpeg had to be started, for performance tests. */
  readonly starts: number;
  close(): void;
}

/** Times within this many seconds of a frame's start count as reaching it; container clocks round to about 1 ms. */
const SLACK = 0.0015;
/** Reading on is cheaper than seeking for jumps up to this long. */
const READ_ON = 1.5;
/** Damage that leaves a gap this long (seconds) is seen as a frozen picture. */
const FROZEN = 0.25;

interface Raw { data: Buffer; t: number }

/** One running ffmpeg that produces frames in display order with their real timestamps. */
class Decoder {
  readonly #child: ChildProcess;
  readonly #size: number;
  readonly #take: () => Buffer;
  readonly #max = 3;
  #ready: Raw[] = [];
  #data: Buffer[] = [];
  #times: number[] = [];
  #part: Buffer | null = null;
  #filled = 0;
  #timeText = '';
  #stderr = '';
  #ended = false;
  #failure: Error | null = null;
  #wake: (() => void) | null = null;

  constructor(args: string[], size: number, take: () => Buffer) {
    this.#size = size;
    this.#take = take;
    this.#child = spawn(tools.ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe', 'pipe'] });
    this.#child.stdout!.on('data', (b: Buffer) => this.#bytes(b));
    (this.#child.stdio[3] as Readable).setEncoding('utf8').on('data', (s: string) => this.#stamps(s));
    this.#child.stderr!.setEncoding('utf8').on('data', (s: string) => { this.#stderr = (this.#stderr + s).slice(-16384); });
    this.#child.once('error', (e) => { this.#failure = new MediaError(`Could not start ffmpeg: ${e.message}`); this.#ended = true; this.#notify(); });
    this.#child.once('close', (code, signal) => {
      if (code !== 0) this.#failure = explain(this.#stderr, args, signal);
      this.#ended = true;
      this.#notify();
    });
  }
  /** Whatever ffmpeg complained about before it wrote the last picture. Both arrive in the same round of reading, so waiting for that round to end is enough. */
  async complaint(): Promise<string> { await new Promise((r) => setImmediate(r)); return this.#stderr.trim(); }

  #bytes(b: Buffer) {
    let o = 0;
    while (o < b.length) {
      this.#part ??= this.#take();
      const n = Math.min(this.#size - this.#filled, b.length - o);
      b.copy(this.#part, this.#filled, o, o + n);
      this.#filled += n;
      o += n;
      if (this.#filled === this.#size) { this.#data.push(this.#part); this.#part = null; this.#filled = 0; }
    }
    this.#pair();
  }
  #stamps(s: string) {
    this.#timeText += s;
    const lines = this.#timeText.split('\n');
    this.#timeText = lines.pop()!;
    for (const l of lines) { const m = /pts_time:(\S+)/.exec(l); if (m) this.#times.push(Number(m[1])); }
    this.#pair();
  }
  #pair() {
    while (this.#data.length && this.#times.length) this.#ready.push({ data: this.#data.shift()!, t: this.#times.shift()! });
    if (this.#ready.length + this.#data.length >= this.#max) this.#child.stdout!.pause();
    if (this.#ready.length) this.#notify();
  }
  #notify() { const w = this.#wake; this.#wake = null; w?.(); }

  /** Next frame, or null at the end of the file. A failure after some frames is kept for the caller to inspect. */
  async next(): Promise<Raw | null> {
    for (;;) {
      const f = this.#ready.shift();
      if (f) { if (this.#ready.length + this.#data.length < this.#max) this.#child.stdout!.resume(); return f; }
      if (this.#ended) { if (this.#failure) throw this.#failure; return null; }
      this.#child.stdout!.resume();
      await new Promise<void>((r) => { this.#wake = r; });
    }
  }
  close() {
    this.#ended = true;
    this.#child.stdout?.destroy();
    this.#child.kill('SIGKILL');
    this.#notify();
  }
}

export interface FrameReaderOptions {
  width: number; height: number;
  /** Not needed for accuracy; kept for callers that know their output rate and want fewer decoded frames per second. */
  fps?: Rational;
  quality?: 'fast' | 'good';
  /** Frames kept in memory. The default of 4 suits forward playback; use about 16 when playing backwards, so each seek serves many frames. */
  keep?: number;
  signal?: AbortSignal;
  threads?: number;
}

/** Reads pictures by source second. Correct for variable frame rates because it uses each frame's own timestamp, never a frame number. */
export function openFrameReader(file: string, o: FrameReaderOptions): FrameReader { return new Reader(file, o); }

class Reader implements FrameReader {
  readonly width: number;
  readonly height: number;
  readonly warnings: string[] = [];
  starts = 0;
  readonly #file: string;
  readonly #o: FrameReaderOptions;
  readonly #keep: number;
  readonly #size: number;
  #free: Buffer[] = [];
  /** Consecutive frames, oldest first. The last one's end is unknown until the next is decoded. */
  #frames: Raw[] = [];
  #decoder: Decoder | null = null;
  #atEnd = false;
  #queue: Promise<unknown> = Promise.resolve();
  #closed = false;
  /**
   * Tried first on a Mac; any complaint falls back to software for the rest of this reader's life. A hardware decoder that is
   * lost partway (sleep, another program) leaves pictures out and still ends well, so its error text is the only sign.
   * CUT_HWDEC=0 turns it off, 1 forces the attempt.
   */
  #hardware = process.env.CUT_HWDEC ? process.env.CUT_HWDEC !== '0' : process.platform === 'darwin';

  constructor(file: string, o: FrameReaderOptions) {
    if (!(o.width > 0 && o.height > 0)) throw new MediaError('A frame reader needs a picture size.');
    this.#file = file;
    this.#o = o;
    this.width = Math.round(o.width);
    this.height = Math.round(o.height);
    this.#size = this.width * this.height * 4;
    this.#keep = Math.max(3, o.keep ?? 4);
    o.signal?.addEventListener('abort', () => this.close(), { once: true });
  }

  frameAt(sec: number): Promise<DecodedFrame> {
    const p = this.#queue.then(() => this.#find(Math.max(0, sec)));
    this.#queue = p.catch(() => undefined);
    return p;
  }
  distance(sec: number): number {
    const first = this.#frames[0], last = this.#frames.at(-1);
    if (!first || !last) return Infinity;
    if (sec < first.t - SLACK) return READ_ON + first.t - sec;
    return sec <= last.t ? 0 : sec - last.t;
  }
  close() {
    this.#closed = true;
    this.#decoder?.close();
    this.#decoder = null;
    this.#frames = [];
    this.#free = [];
  }

  #hit(sec: number): DecodedFrame | null {
    const f = this.#frames;
    for (let i = f.length - 1; i >= 0; i--) {
      if (f[i].t > sec + SLACK) continue;
      const last = i === f.length - 1;
      if (last && !this.#atEnd) return null;
      return { data: f[i].data, width: this.width, height: this.height, t0: f[i].t, t1: last ? Infinity : f[i + 1].t };
    }
    return null;
  }

  async #find(sec: number): Promise<DecodedFrame> {
    const buffered = this.#hit(sec);
    if (buffered) return buffered;
    const first = this.#frames[0], last = this.#frames.at(-1);
    const forward = last !== undefined && this.#decoder !== null && sec >= first.t - SLACK && sec - last.t <= READ_ON;
    if (!forward) {
      // Playing backwards: start early enough that the next few requests are already decoded.
      const backwards = first !== undefined && sec < first.t && first.t - sec < 1;
      const lead = backwards && this.#frames.length > 1 ? ((this.#frames.at(-1)!.t - first.t) / (this.#frames.length - 1)) * Math.max(0, this.#keep - 3) : 0;
      await this.#seek(sec, lead);
    }
    for (;;) {
      const f = this.#hit(sec);
      if (f) return f;
      if (this.#closed) throw abortError();
      if (this.#atEnd) {
        // Only possible when even the first picture starts after `sec`.
        const only = this.#frames[0];
        if (!only) throw new MediaError('No picture could be decoded from this file.', { hint: 'It may be damaged.' });
        return { data: only.data, width: this.width, height: this.height, t0: only.t, t1: this.#frames[1]?.t ?? Infinity };
      }
      try { await this.#pull(); } catch (e) {
        if (this.#closed || !this.#hardware) throw e;
        this.#hardware = false;
        await this.#seek(sec, 0);
      }
    }
  }

  async #pull(): Promise<void> {
    let raw: Raw | null = null;
    try {
      raw = await this.#decoder!.next();
      const lost = this.#hardware && await this.#decoder?.complaint();
      if (lost) { if (raw) this.#free.push(raw.data); throw new MediaError(`The hardware decoder failed: ${lost}`); }
    } catch (e) {
      if (this.#closed) throw abortError();
      if (this.#hardware || !this.#frames.length) throw e;
      this.warnings.push(`Reading stopped at ${this.#frames.at(-1)!.t.toFixed(2)} s because the file is damaged there: ${(e as Error).message}`);
    }
    if (!raw) { this.#atEnd = true; return; }
    const last = this.#frames.at(-1);
    if (last && raw.t <= last.t) { this.#free.push(raw.data); return; }
    if (last && raw.t - last.t > FROZEN && await this.#decoder?.complaint()) this.warnings.push(`The picture stands still from ${last.t.toFixed(2)} to ${raw.t.toFixed(2)} s because the file is damaged there.`);
    this.#frames.push(raw);
    while (this.#frames.length > this.#keep) this.#free.push(this.#frames.shift()!.data);
  }

  /**
   * Starts decoding so that the first frame is at or before `sec`. ffmpeg drops frames that start before the seek point,
   * so CUT aims a little early, and much earlier when the file turns out to have a long still stretch.
   */
  async #seek(sec: number, lead: number): Promise<void> {
    const info = await probeCached(this.#file);
    if (!info.video) throw new MediaError('This file has no picture.');
    let back = 0.12 + lead;
    for (;;) {
      this.#decoder?.close();
      this.#free.push(...this.#frames.map((f) => f.data));
      this.#free.length = Math.min(this.#free.length, 6);
      this.#frames = [];
      this.#atEnd = false;
      const from = Math.max(0, sec - back);
      this.#decoder = this.#start(info.video, info.containerStartSec, info.videoIndex ?? 0, from);
      let error: unknown = null;
      try { await this.#pull(); } catch (e) { error = e; }
      if (this.#closed) throw abortError();
      const got = this.#frames[0];
      if (got && (got.t <= sec + SLACK || from === 0)) return;
      if (error && this.#hardware) { this.#hardware = false; continue; }
      if (from === 0) { if (error) throw error; return; }
      // Nothing at or before `sec` yet: a gap between frames, the end of the file, or damage. Look further back.
      back = back * 6 + 0.5;
    }
  }

  #start(v: VideoInfo, containerStart: number, index: number, from: number): Decoder {
    this.starts++;
    const abs = v.startSec + from;
    // FFmpeg's own VP8/VP9 decoders ignore transparency; libvpx does not.
    const decoder = v.alpha && (v.codec === 'vp9' || v.codec === 'vp8') ? ['-c:v', v.codec === 'vp9' ? 'libvpx-vp9' : 'libvpx'] : [];
    const seek = from > 0 ? ['-ss', (abs - containerStart).toFixed(6)] : [];
    const args = [
      '-hide_banner', '-nostats', '-loglevel', 'error', '-nostdin', '-threads', String(this.#o.threads ?? 2),
      ...(this.#hardware && !decoder.length ? ['-hwaccel', 'videotoolbox'] : []), ...decoder,
      '-copyts', ...seek, '-i', this.#file, '-map', `0:${index}`, '-an', '-sn', '-dn',
      '-vf', `metadata=mode=add:key=cut:value=1,metadata=mode=print:file=pipe\\\\:3:direct=1,${toSdr(v, this, 'rgba', this.#o.quality)}`,
      '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1',
    ];
    const inner = new Decoder(args, this.#size, () => this.#free.pop() ?? Buffer.allocUnsafeSlow(this.#size));
    const next = inner.next.bind(inner);
    inner.next = async () => { const f = await next(); return f && { data: f.data, t: f.t - v.startSec }; };
    return inner;
  }
}

/** Exact frame at a source second as PNG, upright and in SDR colour. */
export async function frameAt(file: string, sec: number, o: { width?: number } = {}): Promise<Buffer> {
  const { video: v } = await probeCached(file);
  if (!v) throw new MediaError('This file has no picture.');
  const width = Math.max(2, Math.round(Math.min(o.width ?? v.width, v.width)));
  const height = Math.max(2, Math.round((v.height * width) / v.width));
  const reader = openFrameReader(file, { width, height, keep: 3 });
  try {
    const f = await reader.frameAt(sec);
    const { createCanvas, ImageData } = await import('@napi-rs/canvas');
    const c = createCanvas(width, height);
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(f.data.buffer, f.data.byteOffset, f.data.length), width, height), 0, 0);
    return await c.encode('png');
  } finally { reader.close(); }
}
