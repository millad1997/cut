/** Reads any stretch of a WAV file without loading the rest, so hours of sound use a fixed amount of memory. */
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { SpeechError } from '../errors.ts';

type Decode = (b: Buffer, at: number) => number;
const DECODERS: Record<string, Decode> = {
  '1/16': (b, o) => b.readInt16LE(o) / 32768,
  '1/24': (b, o) => b.readIntLE(o, 3) / 8388608,
  '1/32': (b, o) => b.readInt32LE(o) / 2147483648,
  '3/32': (b, o) => b.readFloatLE(o),
};

export class WavFile {
  readonly sampleRate: number; readonly channels: number;
  /** Sample frames in the file. */
  readonly length: number;
  private readonly fd: number; private readonly start: number; private readonly step: number; private readonly decode: Decode; private readonly bits: number;

  constructor(file: string) {
    let size: number;
    try { this.fd = openSync(file, 'r'); size = statSync(file).size; }
    catch (e) { throw new SpeechError(`Could not open the sound file ${file}.`, { hint: 'It may have been moved or deleted.', cause: e }); }
    try {
      const head = Buffer.alloc(40);
      readSync(this.fd, head, 0, 12, 0);
      if (!/^(RIFF|RF64)$/.test(head.toString('latin1', 0, 4)) || head.toString('latin1', 8, 12) !== 'WAVE') throw new SpeechError(`${file} is not a WAV file.`);
      let format = 0, channels = 0, rate = 0, bits = 0, data = -1, bytes = 0;
      for (let at = 12; at + 8 <= size && data < 0;) {
        readSync(this.fd, head, 0, 40, at);
        const id = head.toString('latin1', 0, 4), len = head.readUInt32LE(4);
        if (id === 'fmt ') {
          format = head.readUInt16LE(8); channels = head.readUInt16LE(10); rate = head.readUInt32LE(12); bits = head.readUInt16LE(22);
          if (format === 0xfffe) format = head.readUInt16LE(32);
        } else if (id === 'data') {
          data = at + 8;
          // Streamed files and those above 4 GB do not state a usable length; the sound then runs to the end of the file.
          bytes = Math.min(len === 0 || len === 0xffff_ffff ? Infinity : len, size - data);
        }
        at += 8 + len + (len & 1);
      }
      const decode = DECODERS[`${format}/${bits}`];
      if (data < 0 || !channels || !rate) throw new SpeechError(`${file} has no sound in it, or it was cut off.`);
      if (!decode) throw new SpeechError(`This kind of WAV cannot be read (format ${format}, ${bits}-bit).`, { hint: 'Convert it to 16-bit PCM.' });
      this.sampleRate = rate; this.channels = channels; this.start = data; this.bits = bits; this.step = (bits / 8) * channels; this.decode = decode;
      this.length = Math.floor(bytes / this.step);
    } catch (e) { closeSync(this.fd); throw e; }
  }

  get seconds(): number { return this.length / this.sampleRate; }

  /** Planar samples for frames [from, from + n). Positions outside the file are silent. */
  read(from: number, n: number): Float32Array[] {
    const out = Array.from({ length: this.channels }, () => new Float32Array(n));
    const a = Math.max(0, from), b = Math.min(this.length, from + n);
    if (b <= a) return out;
    const raw = Buffer.alloc((b - a) * this.step);
    readSync(this.fd, raw, 0, raw.length, this.start + a * this.step);
    const width = this.bits / 8, { decode, step } = this;
    out.forEach((x, c) => { for (let i = a - from, o = c * width; o < raw.length; i++, o += step) x[i] = decode(raw, o); });
    return out;
  }

  /** Mono at `rate` for output samples [from, from + n). The same samples come back however the file is divided into reads. */
  mono(rate: number, from: number, n: number): Float32Array {
    const k = kernel(this.sampleRate, rate);
    const lo = Math.floor((from * k.down) / k.up) - k.wing, hi = Math.ceil(((from + n) * k.down) / k.up) + k.wing + 1;
    if (this.channels === 2 && this.decode === DECODERS['1/16']) return convolve(this.mixed(lo, hi - lo), lo, k, from, n);
    const ch = this.read(lo, hi - lo), x = ch[0];
    for (let c = 1; c < ch.length; c++) for (let i = 0; i < x.length; i++) x[i] += ch[c][i];
    if (ch.length > 1) for (let i = 0; i < x.length; i++) x[i] /= ch.length;
    return convolve(x, lo, k, from, n);
  }

  /** Both channels of 16-bit stereo as one. The usual case, and an hour of it is read several times. */
  private mixed(from: number, n: number): Float32Array {
    const out = new Float32Array(n), a = Math.max(0, from), b = Math.min(this.length, from + n);
    if (b <= a) return out;
    const raw = new Uint8Array(new ArrayBuffer((b - a) * 4));
    readSync(this.fd, raw, 0, raw.length, this.start + a * 4);
    const s = new Int16Array(raw.buffer);
    for (let i = a - from, o = 0; o < s.length; i++, o += 2) out[i] = (s[o] + s[o + 1]) / 65536;
    return out;
  }

  close(): void { closeSync(this.fd); }
}

export function withWav<T>(file: string, use: (w: WavFile) => T): T {
  const w = new WavFile(file);
  try { return use(w); } finally { w.close(); }
}

interface Kernel { up: number; down: number; wing: number; phases: Float32Array[] }
const kernels = new Map<string, Kernel>();
/** Windowed-sinc low-pass filters, one per fractional position. */
function kernel(from: number, to: number): Kernel {
  const key = `${from}>${to}`;
  let k = kernels.get(key);
  if (k) return k;
  const g = gcd(from, to), up = to / g, down = from / g, cut = Math.min(1, to / from) * (from === to ? 1 : 0.94), wing = from === to ? 0 : Math.ceil(16 / cut);
  const phases = Array.from({ length: up }, (_, p) => {
    if (from === to) return Float32Array.of(1);
    const h = new Float32Array(2 * wing + 1), frac = p / up;
    let sum = 0;
    for (let i = 0; i < h.length; i++) {
      const t = i - wing - frac, w = Math.abs(t) >= wing + 1 ? 0 : 0.42 + 0.5 * Math.cos((Math.PI * t) / (wing + 1)) + 0.08 * Math.cos((2 * Math.PI * t) / (wing + 1));
      sum += h[i] = w * (t === 0 ? 1 : Math.sin(Math.PI * cut * t) / (Math.PI * cut * t));
    }
    for (let i = 0; i < h.length; i++) h[i] /= sum;
    return h;
  });
  k = { up, down, wing, phases };
  kernels.set(key, k);
  return k;
}
function convolve(x: Float32Array, base: number, k: Kernel, from: number, n: number): Float32Array {
  const out = new Float32Array(n), taps = k.phases[0].length;
  for (let i = 0; i < n; i++) {
    const at = (from + i) * k.down, whole = Math.floor(at / k.up), h = k.phases[at - whole * k.up], o = whole - k.wing - base;
    let s = 0;
    // Away from the ends every sample is there, and not having to ask makes this much faster.
    if (o >= 0 && o + taps <= x.length) for (let j = 0; j < taps; j++) s += x[o + j] * h[j];
    else for (let j = 0; j < taps; j++) s += (x[o + j] ?? 0) * h[j];
    out[i] = s;
  }
  return out;
}
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

export function resampleMono(x: Float32Array, from: number, to: number): Float32Array {
  return from === to ? x : convolve(x, 0, kernel(from, to), 0, Math.round((x.length * to) / from));
}
