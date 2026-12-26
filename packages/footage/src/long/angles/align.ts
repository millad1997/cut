/**
 * Finds out whether two recordings heard the same event, and how their clocks relate. First roughly, by the rise and fall of
 * the sound over the whole length; then to the sample, by comparing short stretches all along the overlap. Two devices never
 * run at exactly the same speed, so the result is a line: `other = rate * reference + offset`, in seconds.
 *
 * Only what both microphones could hear is compared: the voice band, and changes instead of levels, because a phone at the
 * back of the room and a clip-on microphone agree on when something happened and on little else.
 */
import { Fft } from '@cut/audio/fft.ts';
import { Wav } from '../../listen.ts';

export interface Alignment {
  offset: number; rate: number;
  /** 0..1. Below `SURE` the two are not treated as one event. */
  confidence: number;
  /** What is left between the line and the single measurements, milliseconds: typical and worst. */
  errorMs: number; worstMs: number;
  /** Seconds of the reference that both recorded. */
  overlap: [number, number];
  checks: { t: number; lag: number; quality: number; used: boolean }[];
}
export const SURE = 0.35;
/** Steps per second of the rough comparison. */
export const COARSE = 50;
const FINE = 12000, DOWN = 4;

const smooth = (x: Float32Array, n: number) => { const out = new Float32Array(x.length); let s = 0; for (let i = 0; i < x.length; i++) { s += x[i]; if (i >= n) s -= x[i - n]; out[i] = s / Math.min(n, i + 1); } return out; };
/** How suddenly the voice band gets louder, 50 times a second, with level and slow changes taken out. */
export async function onsetCurve(path: string, signal?: AbortSignal): Promise<Float32Array> {
  const wav = await Wav.open(path);
  try {
    const hop = 48000 / COARSE, out = new Float32Array(Math.ceil(wav.samples / hop)), low = 1 - Math.exp((-2 * Math.PI * 300) / 48000), high = 1 - Math.exp((-2 * Math.PI * 3200) / 48000);
    let a = 0, b = 0, c = 0, at = 0, k = 0, sum = 0, n = 0;
    for (; at < wav.seconds; at += 60) {
      signal?.throwIfAborted();
      const { mono } = await wav.read(at, at + 60);
      for (let i = 0; i < mono.length; i++) { a += (mono[i] - a) * low; b += (mono[i] - a - b) * high; c += (b - c) * high; sum += c * c; if (++n === hop) { out[k++] = Math.log10(sum / n + 1e-9); sum = n = 0; } }
    }
    if (n) out[k++] = Math.log10(sum / n + 1e-9);
    const level = smooth(out.subarray(0, k) as Float32Array, 3), rise = new Float32Array(k);
    for (let i = 2; i < k; i++) rise[i] = Math.max(-0.6, Math.min(1, level[i] - level[i - 2]));
    return rise;
  } finally { await wav.close(); }
}

/** Best rough shift of `b` against `a` in steps, with how far it stands out from every other shift. */
export function coarse(a: Float32Array, b: Float32Array): { shift: number; score: number; z: number } {
  let size = 2; while (size < a.length + b.length) size <<= 1;
  const f = new Fft(size), ar = new Float64Array(size), ai = new Float64Array(size), br = new Float64Array(size), bi = new Float64Array(size), mean = (x: Float32Array) => { let s = 0; for (const v of x) s += v; return s / Math.max(1, x.length); }, ma = mean(a), mb = mean(b);
  for (let i = 0; i < a.length; i++) ar[i] = a[i] - ma;
  for (let i = 0; i < b.length; i++) br[i] = b[i] - mb;
  f.run(ar, ai); f.run(br, bi);
  for (let i = 0; i < size; i++) { const x = ar[i] * br[i] + ai[i] * bi[i], y = ar[i] * bi[i] - ai[i] * br[i]; ar[i] = x; ai[i] = y; }
  f.run(ar, ai, true);
  // Prefix sums of energy give every shift the correlation of exactly the part that overlaps.
  const pre = (x: Float32Array, m: number) => { const p = new Float64Array(x.length + 1); for (let i = 0; i < x.length; i++) p[i + 1] = p[i] + (x[i] - m) ** 2; return p; }, pa = pre(a, ma), pb = pre(b, mb), least = Math.min(COARSE * 20, 0.5 * Math.min(a.length, b.length));
  let best = -1, shift = 0, sum = 0, sq = 0, n = 0;
  for (let d = -(a.length - 1); d < b.length; d++) { // b[i + d] lies on a[i]
    const i0 = Math.max(0, -d), i1 = Math.min(a.length, b.length - d), len = i1 - i0;
    if (len < least) continue;
    const e = Math.sqrt((pa[i1] - pa[i0]) * (pb[i1 + d] - pb[i0 + d])), r = e > 0 ? ar[(d + size) % size] / size / e : 0, w = r * Math.sqrt(len);
    sum += w; sq += w * w; n++;
    if (w > best) { best = w; shift = d; }
  }
  const sd = Math.sqrt(Math.max(1e-12, sq / Math.max(1, n) - (sum / Math.max(1, n)) ** 2)), i0 = Math.max(0, -shift), len = Math.min(a.length, b.length - shift) - i0;
  return { shift, score: best / Math.sqrt(Math.max(1, len)), z: (best - sum / Math.max(1, n)) / sd };
}

/** One stretch of voice band at 12 kHz. */
async function stretch(wav: Wav, from: number, seconds: number): Promise<Float32Array> {
  const pad = 0.05, { mono } = await wav.read(Math.max(0, from - pad), from + seconds + pad), lead = Math.round((from - Math.max(0, from - pad)) * 48000), n = Math.round(seconds * FINE), out = new Float32Array(n);
  // A short sinc keeps frequencies above the new rate from folding back.
  for (let i = 0; i < n; i++) { let v = 0; for (let k = -16; k <= 16; k++) { const j = lead + i * DOWN + k; if (j >= 0 && j < mono.length) v += mono[j] * TAPS[k + 16]; } out[i] = v; }
  return out;
}
const TAPS = (() => { const fc = 0.105, t = Array.from({ length: 33 }, (_, i) => { const k = i - 16, w = 0.54 + 0.46 * Math.cos((Math.PI * k) / 16); return w * (k ? Math.sin(2 * Math.PI * fc * k) / (Math.PI * k) : 2 * fc); }), s = t.reduce((a, b) => a + b, 0); return t.map((x) => x / s); })();

/** The lag of `b` behind `a` in seconds, to a fraction of a sample, looking only at timing and not at how loud each pitch is. */
export function lagOf(a: Float32Array, b: Float32Array, reachSec: number, rate = FINE): { lag: number; quality: number } {
  let size = 2; while (size < a.length + b.length) size <<= 1;
  const f = new Fft(size), ar = new Float64Array(size), ai = new Float64Array(size), br = new Float64Array(size), bi = new Float64Array(size);
  for (let i = 0; i < a.length; i++) ar[i] = a[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / a.length));
  for (let i = 0; i < b.length; i++) br[i] = b[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / b.length));
  f.run(ar, ai); f.run(br, bi);
  const lo = Math.floor((180 * size) / rate), hi = Math.min(size / 2 - 1, Math.floor((3800 * size) / rate));
  // Half whitening: enough to sharpen the peak in an echoing room, without giving silence in some bands a vote.
  for (let i = 0; i <= size / 2; i++) { const x = ar[i] * br[i] + ai[i] * bi[i], y = ar[i] * bi[i] - ai[i] * br[i], m = i >= lo && i <= hi ? 1 / Math.pow(Math.hypot(x, y) + 1e-12, 0.75) : 0; ar[i] = x * m; ai[i] = y * m; if (i && i < size / 2) { ar[size - i] = ar[i]; ai[size - i] = -ai[i]; } }
  f.run(ar, ai, true);
  const reach = Math.min(size / 2 - 2, Math.ceil(reachSec * rate)), at = (d: number) => ar[(d + size) % size];
  let best = -Infinity, d0 = 0, sq = 0;
  for (let d = -reach; d <= reach; d++) { const v = at(d); sq += v * v; if (v > best) { best = v; d0 = d; } }
  let second = 0; for (let d = -reach; d <= reach; d++) if (Math.abs(d - d0) > rate * 0.004) second = Math.max(second, at(d));
  const l = at(d0 - 1), r = at(d0 + 1), den = l - 2 * best + r, part = Math.abs(den) > 1e-12 ? Math.max(-0.5, Math.min(0.5, (0.5 * (l - r)) / den)) : 0, rms = Math.sqrt(sq / (2 * reach + 1));
  return { lag: (d0 + part) / rate, quality: Math.abs(d0) >= reach - 1 ? 0 : Math.max(0, Math.min(1, ((best / (rms || 1) - 4) / 12) * Math.min(1, (best / (second || 1e-9) - 1) * 2.5))) };
}

/** Line through the measurements that most of them agree on. */
export function fitLine(p: { t: number; lag: number; quality: number }[], tolerance = 0.004): { offset: number; slope: number; used: boolean[] } {
  let best = { offset: p[0]?.lag ?? 0, slope: 0 }, votes = -1;
  const count = (o: number, s: number) => p.reduce((n, x) => n + (Math.abs(x.lag - o - s * x.t) < tolerance ? x.quality : 0), 0);
  const consider = (o: number, s: number) => { const v = count(o, s) - Math.abs(s) * 50; if (Math.abs(s) < 0.002 && v > votes) { votes = v; best = { offset: o, slope: s }; } };
  for (let i = 0; i < p.length; i++) { consider(p[i].lag, 0); for (let j = i + 1; j < p.length; j++) if (p[j].t - p[i].t > 5) { const s = (p[j].lag - p[i].lag) / (p[j].t - p[i].t); consider(p[i].lag - s * p[i].t, s); } }
  let used = p.map((x) => Math.abs(x.lag - best.offset - best.slope * x.t) < tolerance);
  for (let round = 0; round < 3; round++) {
    let w = 0, st = 0, sl = 0, tt = 0, tl = 0;
    p.forEach((x, i) => { if (!used[i]) return; const q = x.quality; w += q; st += q * x.t; sl += q * x.lag; tt += q * x.t * x.t; tl += q * x.t * x.lag; });
    const den = w * tt - st * st;
    if (w > 0 && den > 1e-6 && used.filter(Boolean).length >= 3) { const s = (w * tl - st * sl) / den; best = { slope: s, offset: (sl - s * st) / w }; } else if (w > 0) best = { slope: 0, offset: sl / w };
    used = p.map((x) => Math.abs(x.lag - best.offset - best.slope * x.t) < tolerance);
  }
  return { ...best, used };
}

/** Relates the clock of `b` to that of `a`. Null when they do not seem to be the same event. */
export async function align(a: { path: string; curve: Float32Array }, b: { path: string; curve: Float32Array }, o: { signal?: AbortSignal; checks?: number } = {}): Promise<Alignment | null> {
  const rough = coarse(a.curve, b.curve);
  if (rough.score < 0.12 || rough.z < 7) return null;
  const [wa, wb] = [await Wav.open(a.path), await Wav.open(b.path)];
  try {
    const shift = rough.shift / COARSE, from = Math.max(0, -shift), to = Math.min(wa.seconds, wb.seconds - shift), len = to - from;
    const window = Math.min(6, len / 3), n = Math.max(3, Math.min(o.checks ?? 40, Math.floor(len / (window * 1.2)))), found: { t: number; lag: number; quality: number }[] = [];
    // The rough shift belongs to the middle; far from it a slow clock may already be off by a tenth of a second.
    let drift = 0, base = shift;
    const order = Array.from({ length: n }, (_, i) => i).sort((x, y) => Math.abs(x - n / 2) - Math.abs(y - n / 2));
    for (const i of order) {
      o.signal?.throwIfAborted();
      const start = lively(a.curve, from + ((len - window) * i) / Math.max(1, n - 1), window, from, to), guess = base + drift * start;
      if (start + guess < 0 || start + guess + window > wb.seconds) continue;
      const r = lagOf(await stretch(wa, start, window), await stretch(wb, start + guess, window), 0.25);
      found.push({ t: start + window / 2, lag: guess + r.lag, quality: r.quality });
      const good = found.filter((x) => x.quality > 0.25);
      if (good.length >= 4) { const f = fitLine(good); if (f.used.filter(Boolean).length >= 3) { base = f.offset; drift = f.slope; } }
    }
    const good = found.filter((x) => x.quality > 0.12);
    if (good.length < Math.min(3, n)) return null;
    const f = fitLine(good), left = good.map((x, i) => ({ x, used: f.used[i], e: Math.abs(x.lag - f.offset - f.slope * x.t) * 1000 })), own = left.filter((x) => x.used).map((x) => x.e).sort((p, q) => p - q);
    const agree = left.filter((x) => x.used).reduce((s, x) => s + x.x.quality, 0) / Math.max(1e-9, left.reduce((s, x) => s + x.x.quality, 0)), confidence = Math.min(1, agree * Math.min(1, own.length / Math.min(4, n)) * Math.min(1, 0.35 + rough.score * 1.6));
    if (confidence < SURE || own.length < 2) return null;
    return {
      offset: f.offset, rate: 1 + f.slope, confidence: Math.round(confidence * 100) / 100, errorMs: r2(own[Math.floor(own.length / 2)]), worstMs: r2(own[own.length - 1]), overlap: [Math.max(0, -f.offset / (1 + f.slope)), Math.min(wa.seconds, (wb.seconds - f.offset) / (1 + f.slope))],
      checks: found.sort((x, y) => x.t - y.t).map((x) => ({ t: r2(x.t), lag: x.lag, quality: r2(x.quality), used: Math.abs(x.lag - f.offset - f.slope * x.t) < 0.004 && x.quality > 0.12 })),
    };
  } finally { await wa.close(); await wb.close(); }
}
const r2 = (x: number) => Math.round(x * 100) / 100;
/** The busiest place near a wished-for start: silence tells nothing about timing. */
function lively(curve: Float32Array, at: number, window: number, from: number, to: number): number {
  let best = at, most = -1;
  for (let d = -6; d <= 6; d += 1.5) { const s = Math.max(from, Math.min(to - window, at + d)); let e = 0; for (let i = Math.round(s * COARSE); i < Math.round((s + window) * COARSE); i++) e += (curve[i] ?? 0) ** 2; if (e > most * 1.15) { most = e; best = s; } }
  return best;
}
