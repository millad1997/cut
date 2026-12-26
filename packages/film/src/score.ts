/**
 * The film is cut to its own music. The bed is composed first; its bars are measured to find where it holds its breath and
 * comes back, and the deciding moment of the story is placed on that downbeat. The bed ends with its own final chord.
 */
import { bedGrid, synth, BED_STYLES } from '@cut/audio';
import type { SynthClip } from '@cut/core';

export interface Score {
  params: SynthClip['params']; seed: number;
  beat: number; bar: number;
  /** Bars before the last downbeat, where the music resolves. */
  bars: number;
  /** The bar on which the music returns after its quiet moment. */
  drop: number;
  /** Seconds of the whole piece, with the last chord ringing out. */
  seconds: number;
  /** dB of each bar, for anyone who wants to look. */
  loud: number[];
}
export interface ScoreOptions { style: string; targetSec: [number, number]; seed: number; energy?: number; /** Seconds the last chord rings. */ ring?: number }

export function compose(o: ScoreOptions): Score {
  const info = BED_STYLES.find((s) => s.id === o.style) ?? BED_STYLES[0], ring = o.ring ?? 2.8, bar = 240 / info.bpm, goal = (o.targetSec[0] + o.targetSec[1]) / 2;
  const least = Math.ceil((o.targetSec[0] - ring) / bar - 1e-6), most = Math.floor((o.targetSec[1] - ring) / bar + 1e-6), bars = Math.max(6, Math.min(Math.max(least, most), Math.max(least, Math.round((goal - ring) / bar))));
  const seconds = Math.round((bars * bar + ring) * 30) / 30, params = { style: info.id, energy: o.energy ?? 0.62 }, grid = bedGrid(params, seconds);
  const pcm = synth('bed', params, o.seed, seconds), n = Math.round(bar * pcm.sampleRate), loud: number[] = [];
  for (let b = 0; b < bars; b++) { let s = 0; for (const ch of pcm.channels) for (let i = b * n; i < Math.min(ch.length, (b + 1) * n); i++) s += ch[i] * ch[i]; loud.push(10 * Math.log10(s / (n * pcm.channels.length) + 1e-9)); }
  // The strongest return after a quieter bar, in the part of the film where a turn belongs.
  let drop = Math.round(bars * 0.58), best = 1;
  for (let b = Math.max(2, Math.floor(bars * 0.42)); b <= Math.ceil(bars * 0.74) && b < bars - 2; b++) { const rise = loud[b] - loud[b - 1]; if (rise > best) { best = rise; drop = b; } }
  return { params, seed: o.seed, beat: 60 / grid.bpm, bar: 240 / grid.bpm, bars, drop, seconds, loud: loud.map((v) => Math.round(v * 10) / 10) };
}
