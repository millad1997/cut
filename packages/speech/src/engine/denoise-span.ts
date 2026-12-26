/**
 * Applies the noise model without replacing the recording. The model works on 16 kHz mono; what CUT takes from it is
 * only how much to lower each frequency at each moment. That gain is applied to the full-band, multichannel original,
 * never below a floor, so the room stays audible and nothing the model removed is lost completely.
 */
import { closeSync, openSync, writeSync } from 'node:fs';
import { Fft, hann } from '@cut/audio/fft.ts';
import type { DenoiseArgs } from './protocol.ts';
import { withWav } from './wav-file.ts';

/** 8 ms steps at both rates keep the two analyses aligned. */
const LOW = 16_000, LOW_SIZE = 512, LOW_HOP = 128, CONTEXT = 1;
const db = (x: number): number => 10 ** (x / 20);

export function denoiseSpan(a: DenoiseArgs, model: (x: Float32Array) => Float32Array): void {
  withWav(a.wav, (w) => {
    const rate = w.sampleRate, hop = Math.round((LOW_HOP * rate) / LOW), size = 2 ** Math.ceil(Math.log2(hop * 4));
    const first = Math.round(a.from * rate), count = Math.min(w.length, Math.round(a.to * rate)) - first;
    // Starts on a multiple of the hop, with context on both sides so that spans join without a seam.
    const lead = Math.ceil((CONTEXT * rate) / hop) * hop, total = lead * 2 + count;
    const noisy = w.mono(LOW, Math.round(((first - lead) * LOW) / rate), Math.ceil((total * LOW) / rate)).map((v) => v * a.gain);
    const gains = gainTable(noisy, model(noisy), a, Math.ceil(total / hop) + 1);

    const fft = new Fft(size), win = hann(size), re = new Float64Array(size), im = new Float64Array(size);
    const source = w.read(first - lead, total);
    const out: Float64Array[] = [];
    for (const x of source) {
      // Most recordings hold one microphone copied to both sides.
      const twin = source.slice(0, out.length).findIndex((s) => s.every((v, i) => v === x[i]));
      if (twin >= 0) { out.push(out[twin]); continue; }
      const y = new Float64Array(total), sum = new Float64Array(total);
      gains.forEach((g, t) => {
        const at = t * hop - size / 2;
        for (let i = 0; i < size; i++) { re[i] = (x[at + i] ?? 0) * win[i]; im[i] = 0; }
        fft.run(re, im);
        for (let k = 0; k <= size / 2; k++) {
          const pos = (k * rate * LOW_SIZE) / (size * LOW), j = Math.floor(pos), v = j >= LOW_SIZE / 2 - 1 ? g[LOW_SIZE / 2 + 1] : g[j] + (g[j + 1] - g[j]) * (pos - j);
          re[k] *= v; im[k] *= v;
          if (k && k < size / 2) { re[size - k] *= v; im[size - k] *= v; }
        }
        fft.run(re, im, true);
        for (let i = Math.max(0, -at); i < size && at + i < total; i++) { y[at + i] += (re[i] / size) * win[i]; sum[at + i] += win[i] * win[i]; }
      });
      for (let i = 0; i < total; i++) if (sum[i] > 1e-6) y[i] /= sum[i];
      out.push(y.subarray(lead, lead + count));
    }

    const bytes = Buffer.alloc(count * out.length * 2);
    out.forEach((x, c) => { for (let i = 0; i < count; i++) bytes.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x[i] * 32768))), (i * out.length + c) * 2); });
    const fd = openSync(a.out, 'r+');
    try { writeSync(fd, bytes, 0, bytes.length, 44 + first * out.length * 2); } finally { closeSync(fd); }
  });
}

/** Per step: a gain for each 16 kHz bin, then one more for everything above 8 kHz, which the model cannot hear. */
function gainTable(noisy: Float32Array, clean: Float32Array, a: DenoiseArgs, steps: number): Float64Array[] {
  const fft = new Fft(LOW_SIZE), win = hann(LOW_SIZE), bins = LOW_SIZE / 2 + 1, floor = db(a.floorDb), keep = db(Math.max(a.floorDb, -4));
  const power = (x: Float32Array, at: number) => {
    const re = new Float64Array(LOW_SIZE), im = new Float64Array(LOW_SIZE), p = new Float64Array(bins);
    for (let i = 0; i < LOW_SIZE; i++) re[i] = (x[at + i] ?? 0) * win[i];
    fft.run(re, im);
    for (let k = 0; k < bins; k++) p[k] = re[k] * re[k] + im[k] * im[k];
    return p;
  };
  let event = 0;
  const prev = new Float64Array(bins).fill(1);
  return Array.from({ length: steps }, (_, t) => {
    const at = t * LOW_HOP - LOW_SIZE / 2, n = power(noisy, at), c = power(clean, at);
    let en = 0, ec = 0;
    for (let k = 0; k < bins; k++) { en += n[k]; ec += c[k]; }
    // Loud, yet the model wants it gone: a laugh, a click or a slam rather than background. Those are mostly kept.
    const loud = 10 * Math.log10(en / (LOW_SIZE * LOW_SIZE * 0.1875) / (a.gain * a.gain) + 1e-12) - a.background > 12;
    event = loud && ec < en * 0.25 ? 1 : event * 0.85;
    const least = floor + (keep - floor) * event;
    const g = new Float64Array(bins + 1);
    let high = 0;
    for (let k = 0; k < bins; k++) {
      const want = Math.max(least, Math.min(1, Math.sqrt(c[k] / (n[k] + 1e-12))));
      // Falls slower than it rises, which avoids warbling and keeps word endings.
      g[k] = prev[k] = want > prev[k] ? want * 0.7 + prev[k] * 0.3 : want * 0.25 + prev[k] * 0.75;
      if (k >= bins / 2) high += g[k];
    }
    g[bins] = high / (bins - Math.ceil(bins / 2));
    return g;
  });
}
