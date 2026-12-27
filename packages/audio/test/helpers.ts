import { createProject, makeSequence, makeTrack, type Asset, type AudioClip, type Project, type Rational, type Sequence, type SynthClip } from '@cut/core';
import { RATE, type Pcm, type PcmSource } from '../src/index.ts';

export const pcm = (sec: number, f: (t: number, channel: number, i: number) => number): Pcm => ({ sampleRate: RATE, channels: [0, 1].map((c) => Float32Array.from({ length: Math.round(sec * RATE) }, (_, i) => f(i / RATE, c, i))) });
export const tone = (hz: number, amp: number, sec: number): Pcm => pcm(sec, (t) => amp * Math.sin(2 * Math.PI * hz * t));

/** A source that behaves like the real one: silence outside the file, exact sample positions. */
export function memory(files: Record<string, Pcm>): PcmSource & { reads: number; largest: number } {
  return {
    reads: 0, largest: 0,
    async read(id, { from, to }) {
      const a = Math.round(from * RATE), n = Math.round(to * RATE) - a, f = files[id];
      if (!f) throw new Error(`no file ${id}`);
      this.reads++; this.largest = Math.max(this.largest, n);
      return { sampleRate: RATE, channels: f.channels.map((x) => { const y = new Float32Array(n), s = Math.max(0, a), e = Math.min(x.length, a + n); if (e > s) y.set(x.subarray(s, e), s - a); return y; }) };
    },
  };
}

export const asset = (id: string, sec = 10): Asset => ({ id, kind: 'audio', name: id, origin: 'import', file: { path: `/${id}.wav` }, audio: { streams: 1, channels: 2, sampleRate: RATE, durationSec: sec, startSec: 0 }, derived: {}, offline: false, rights: {} as Asset['rights'] }) as unknown as Asset;
const base = { name: '', locked: false, enabled: true, gain: 0, pan: 0, fadeIn: 0, fadeOut: 0, fx: [] };
let n = 0;
export const audio = (assetId: string, start: number, duration: number, extra: Partial<AudioClip> = {}): AudioClip => ({ ...base, id: `a${n++}`, kind: 'audio', assetId, start, duration, sourceIn: 0, speed: 1, clean: false, channel: 'both', bus: 'voice', ...extra });
export const fxClip = (generator: SynthClip['generator'], start: number, duration: number, extra: Partial<SynthClip> = {}): SynthClip => ({ ...base, id: `s${n++}`, kind: 'synth', generator, params: {}, seed: 1, start, duration, bus: generator === 'bed' ? 'music' : 'sfx', ...extra });

export function project(clips: (AudioClip | SynthClip)[][], o: { frames: number; fps?: Rational; raw?: boolean; assets?: string[]; edit?(s: Sequence): void }): Project {
  const p = createProject('t', {}, 'prj_test');
  for (const id of o.assets ?? [...new Set(clips.flat().flatMap((c) => (c.kind === 'audio' ? [c.assetId] : [])))]) p.assets[id] = asset(id);
  const s = makeSequence({ id: 's', name: 's', width: 1080, height: 1920, duration: o.frames, fps: o.fps, tracks: clips.map((c, i) => makeTrack('audio', `A${i}`, c, { id: `A${i}` })) });
  if (o.raw) s.master.normalize = false;
  o.edit?.(s);
  p.sequences.s = s;
  return p;
}
export const rms = (x: Float32Array, from = 0, to = x.length): number => { from = Math.round(from); to = Math.round(to); let s = 0; for (let i = from; i < to; i++) s += x[i] * x[i]; return Math.sqrt(s / Math.max(1, to - from)); };
export const db = (g: number): number => 20 * Math.log10(g + 1e-12);
/** Largest step between neighbouring samples. */
export const jump = (x: Float32Array, from = 0, to = x.length): number => { let m = Math.abs(x[from]); for (let i = Math.max(1, from); i < to; i++) m = Math.max(m, Math.abs(x[i] - x[i - 1])); return m; };
/** Level of one frequency, as the amplitude of a sine. */
export function level(x: Float32Array, hz: number, from = 0, to = x.length): number { from = Math.round(from); to = Math.round(to); let re = 0, im = 0; for (let i = from; i < to; i++) { const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i - from)) / (to - from)); re += x[i] * w * Math.cos((2 * Math.PI * hz * i) / RATE); im += x[i] * w * Math.sin((2 * Math.PI * hz * i) / RATE); } return (4 * Math.hypot(re, im)) / (to - from); }
