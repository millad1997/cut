/** Generated sound: effects, room tone and rhythmic beds. Everything is original, seeded and reproducible. */
import type { SynthClip } from '@cut/core';
import { clamp, dbToGain, RATE, Rng, stereo, type Pcm } from '../pcm.ts';
import { Bed, gridOf, readNumber, type Params } from './bed.ts';
import * as sfx from './sfx.ts';
import type { Sample } from './voices.ts';

export { BED_STYLES, type BedInfo } from './bed.ts';
export type Generator = SynthClip['generator'];

/** Serves samples of one generated sound. Reading in order is cheap; jumping is allowed. Outside the sound there is silence. */
export interface SynthReader { read(from: number, n: number, l: Float32Array, r: Float32Array): void }

type Shot = Exclude<Generator, 'bed' | 'room'>;
/** Peak level of each effect in dBFS. Together with beds at about -18 LUFS they are balanced when every clip sits at 0 dB. */
const SHOTS: Record<Shot, { make: (s: sfx.Shape) => Sample; peak: number }> = {
  tap: { make: sfx.tap, peak: -11 }, click: { make: sfx.click, peak: -13 }, key: { make: sfx.key, peak: -12 }, tick: { make: sfx.tick, peak: -16 }, pop: { make: sfx.pop, peak: -13 },
  whoosh: { make: sfx.whoosh, peak: -11 }, riser: { make: sfx.riser, peak: -10 }, impact: { make: sfx.impact, peak: -4 }, success: { make: sfx.success, peak: -13 }, error: { make: sfx.error, peak: -12 },
  'sub-drop': { make: sfx.subDrop, peak: -9 }, shimmer: { make: sfx.shimmer, peak: -17 },
};

export interface SynthParam { key: string; label: string; min: number; max: number; step: number; /** Missing for a bed's tempo, which defaults to its style's own (see BED_STYLES). */ default?: number; unit?: string }
const pitch: SynthParam = { key: 'pitch', label: 'Pitch', min: -24, max: 24, step: 1, default: 0, unit: 'semitones' };
const bright: SynthParam = { key: 'bright', label: 'Brightness', min: 0, max: 1, step: 0.05, default: 0.5 };
const decay: SynthParam = { key: 'decay', label: 'Length', min: 0.4, max: 2.5, step: 0.1, default: 1 };
const peak: SynthParam = { key: 'peak', label: 'Peak position', min: 0.1, max: 0.9, step: 0.05, default: 0.55 };
/** Controls each generator understands. Beds also take `style`, `key` ('D', 'F#', 'Bb') and `bars`; every generator takes `offset` and `length` (seconds). */
export const SYNTH_PARAMS: Record<Generator, SynthParam[]> = {
  tap: [pitch, bright, decay], click: [pitch, bright, decay], key: [pitch, bright, decay], tick: [pitch, bright, decay], pop: [pitch, bright, decay],
  whoosh: [pitch, bright, peak, { key: 'travel', label: 'Direction', min: -1, max: 1, step: 0.1, default: 0.6 }], riser: [pitch, bright], impact: [pitch, bright, decay], success: [pitch, bright, decay], error: [pitch, bright, decay],
  'sub-drop': [pitch], shimmer: [pitch, bright, decay, { ...peak, default: 0.35 }], room: [bright],
  bed: [{ key: 'bpm', label: 'Tempo', min: 50, max: 200, step: 1, unit: 'BPM' }, { key: 'energy', label: 'Energy', min: 0, max: 1, step: 0.05, default: 0.6 }, { key: 'loop', label: 'Loop', min: 0, max: 1, step: 1, default: 0 }],
};

/** The part of a longer sound that a clip plays: a trimmed or split clip keeps its place in the original. */
function part(params: Params, seconds: number): { offset: number; length: number } {
  const offset = readNumber(params, 'offset', 0, 0, 86400);
  return { offset, length: Math.max(0.001, readNumber(params, 'length', offset + seconds, 0, 86400)) };
}
/** Beats of a bed clip in seconds from the clip's start, exactly as `synth('bed', …)` plays them. See `gridOf`. */
export function bedGrid(params: Params, seconds: number): { bpm: number; beats: number[]; downbeats: number[] } {
  const { offset, length } = part(params, seconds), g = gridOf(params, length);
  const cut = (list: number[]) => (offset ? list.map((t) => t - offset).filter((t) => t > -1e-6) : list).filter((t) => t < seconds);
  return { bpm: g.bpm, beats: cut(g.beats), downbeats: cut(g.downbeats) };
}
/** True when the sound starts and ends at silence on its own, so the mixer must not soften its edges. */
export const isWhole = (gen: Generator, params: Params, seconds: number): boolean => { if (gen === 'room') return false; const p = part(params, seconds); return p.offset === 0 && p.length <= seconds + 1e-6 && !(gen === 'bed' && readNumber(params, 'loop', 0, 0, 1) >= 0.5); };

const recent = new Map<string, [Float32Array, Float32Array]>();
/** Finished sounds are kept while they total less than this, so replaying an edit does not rebuild its bed. */
const KEEP_SAMPLES = 40e6, WHOLE_BED_SEC = 150;
function remember(key: string, make: () => [Float32Array, Float32Array]): [Float32Array, Float32Array] {
  const hit = recent.get(key), v = hit ?? make();
  recent.delete(key); recent.set(key, v);
  let total = 0;
  for (const [k, x] of [...recent].reverse()) { total += x[0].length * 2; if (total > KEEP_SAMPLES && k !== key) recent.delete(k); }
  return v;
}

export function openSynth(gen: Generator, params: Params, seed: number, seconds: number): SynthReader {
  const { offset, length } = part(params, seconds), shift = Math.round(offset * RATE), total = Math.round(length * RATE);
  if (gen === 'room') { const room = new sfx.RoomTone(seed, readNumber(params, 'bright', 0.5, 0, 1)); return { read: (from, n, l, r) => room.read(from + shift, n, l, r) }; }
  if (gen === 'bed' && length > WHOLE_BED_SEC) { const bed = new Bed(params, seed, length); return { read: (from, n, l, r) => bed.read(from + shift, n, l, r) }; }
  const [a, b] = remember(JSON.stringify([gen, seed, total, Object.entries(params).filter(([k]) => k !== 'offset' && k !== 'length').sort(([x], [y]) => (x < y ? -1 : 1))]), () => {
    if (gen !== 'bed') return shot(gen, params, seed, total);
    const x = stereo(total).channels as [Float32Array, Float32Array];
    new Bed(params, seed, length).read(0, total, x[0], x[1]);
    return x;
  });
  const copy = (src: Float32Array, dst: Float32Array, from: number, n: number) => { dst.fill(0, 0, n); const s = Math.max(0, from), e = Math.min(src.length, from + n); if (e > s) dst.set(src.subarray(s, e), s - from); };
  return { read: (from, n, l, r) => { copy(a, l, from + shift, n); copy(b, r, from + shift, n); } };
}

function shot(gen: Shot, params: Params, seed: number, total: number): [Float32Array, Float32Array] {
  const spec = SHOTS[gen];
  const num = (key: string): number => { const d = SYNTH_PARAMS[gen].find((p) => p.key === key); return d?.default === undefined ? NaN : readNumber(params, key, d.default, d.min, d.max); };
  const or = (v: number, d: number): number => (Number.isNaN(v) ? d : v);
  const made = spec.make({ rng: new Rng(seed * 7919 + gen.length * 31), seconds: total / RATE, pitch: Math.pow(2, or(num('pitch'), 0) / 12), bright: or(num('bright'), 0.5), decay: or(num('decay'), 1), peak: or(num('peak'), 0.5), travel: or(num('travel'), 0) });
  const [l, r] = made instanceof Float32Array ? [made, made.slice()] : made;
  let top = 0;
  for (const x of [l, r]) for (const v of x) if (Math.abs(v) > top) top = Math.abs(v);
  // Seeds differ by up to 1.5 dB, the way repeated taps do.
  const g = top ? dbToGain(spec.peak + new Rng(seed + 17).bi() * 0.75) / top : 0;
  const fit = (x: Float32Array): Float32Array => {
    const y = new Float32Array(total); y.set(x.subarray(0, total));
    for (let i = 0; i < total; i++) y[i] *= g;
    if (x.length > total) { const f = Math.min(total, Math.round(clamp((total / RATE) * 0.3, 0.004, 0.12) * RATE)); for (let i = 0; i < f; i++) y[total - 1 - i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / f); }
    else for (let i = 0; i < Math.min(48 * 5, total); i++) y[total - 1 - i] *= i / (48 * 5);
    return y;
  };
  return [fit(l), fit(r)];
}

/** Renders a generated sound of exactly `seconds`, 48 kHz stereo. */
export function synth(gen: Generator, params: Params, seed: number, seconds: number): Pcm {
  if (!(seconds > 0)) throw new Error('A generated sound needs a length above zero.');
  const out = stereo(Math.round(seconds * RATE));
  openSynth(gen, params, seed, seconds).read(0, out.channels[0].length, out.channels[0], out.channels[1]);
  return out;
}
