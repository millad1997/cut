import { open, rm } from 'node:fs/promises';
import { wavHeader } from '@cut/audio/wav.ts';
import { listener } from '../engine/listen.ts';
import { withWav } from '../engine/wav-file.ts';
import { requireModel } from '../models/install.ts';
import { detectSpeech, type Span } from './transcribe.ts';

export interface DenoiseResult {
  /** False means no file was written and the original should be used. */
  applied: boolean;
  /** Level between words, dBFS. */
  noiseFloorBefore: number; noiseFloorAfter: number;
  /** What was done, or why nothing was, in one sentence. */
  reason: string;
}
export interface DenoiseOptions {
  /** 0 to 1. Background is lowered by at most `24 × strength` dB; 0.5 is a good start. */
  strength: number;
  signal?: AbortSignal; onProgress?(done: number): void;
}
const BLOCK = 30;

/**
 * Lowers steady background noise under speech and writes a 16-bit WAV of the same length and layout. It declines, and
 * writes nothing, when the recording is already quiet, has no speech, or would lose more voice than noise.
 */
export async function denoise(wavIn: string, wavOut: string, o: DenoiseOptions): Promise<DenoiseResult> {
  requireModel('denoise-gtcrn');
  const strength = Math.max(0, Math.min(1, o.strength)), { signal } = o;
  const w = withWav(wavIn, (x) => ({ seconds: x.seconds, length: x.length, channels: x.channels, sampleRate: x.sampleRate }));
  const speech = await detectSpeech(wavIn, { signal, onProgress: (p) => o.onProgress?.(p * 0.2) });
  const before = summarise(await levels(wavIn, w.seconds, signal), speech);
  const decline = (reason: string): DenoiseResult => ({ applied: false, noiseFloorBefore: before.noise, noiseFloorAfter: before.noise, reason });
  if (strength === 0) return decline('Noise reduction is set to zero.');
  if (!speech.length) return decline('No speech was found, so there is nothing to separate from the noise. The sound was left as it is.');
  // Measured: from about 32 dB between voice and background, the processing itself costs more than it removes.
  if (before.voice - before.noise > 32 || before.noise < -60) return decline('The background is already quiet. The sound was left as it is.');

  const args = { wav: wavIn, out: wavOut, gain: 10 ** ((-23 - before.voice) / 20), floorDb: -24 * strength, background: before.noise };
  const file = await open(wavOut, 'w');
  try { await file.write(wavHeader(w.length, w.channels, w.sampleRate, 16)); await file.truncate(44 + w.length * w.channels * 2); } finally { await file.close(); }
  let after: Summary;
  try {
    for (let from = 0; from < w.seconds; from += BLOCK) {
      await listener().call('denoise', { ...args, from, to: Math.min(w.seconds, from + BLOCK) }, signal);
      o.onProgress?.(0.2 + 0.75 * Math.min(1, (from + BLOCK) / w.seconds));
    }
    after = summarise(await levels(wavOut, w.seconds, signal), speech);
  } catch (e) { await rm(wavOut, { force: true }); throw e; }

  const quieter = before.noise - after.noise, voiceLost = before.voice - after.voice;
  const verdict = quieter < 2 ? 'Noise reduction made no audible difference here, so the original sound is kept.'
    : voiceLost > 3 ? 'Noise reduction would have damaged the voice, so the original sound is kept.' : null;
  if (verdict) { await rm(wavOut, { force: true }); return decline(verdict); }
  return { applied: true, noiseFloorBefore: before.noise, noiseFloorAfter: after.noise, reason: `Background noise is ${Math.round(quieter)} dB lower. The original file is unchanged.` };
}

async function levels(wav: string, seconds: number, signal?: AbortSignal): Promise<number[]> {
  const out: number[] = [];
  for (let from = 0; from < seconds; from += 300) out.push(...await listener().call<number[]>('level', { wav, from, to: Math.min(seconds, from + 300) }, signal));
  return out;
}
interface Summary { /** dBFS */ noise: number; voice: number }
/** Median level between words and typical level of the voice. */
export function summarise(level: number[], speech: Span[]): Summary {
  const spoken = new Uint8Array(level.length), near = new Uint8Array(level.length);
  for (const [a, b] of speech) { spoken.fill(1, Math.round(a * 100), Math.round(b * 100)); near.fill(1, Math.max(0, Math.round(a * 100) - 10), Math.round(b * 100) + 10); }
  const sorted = (keep: (i: number) => boolean) => level.filter((v, i) => keep(i) && v > -95).sort((a, b) => a - b);
  const all = sorted(() => true), gaps = sorted((i) => !near[i]), voice = sorted((i) => !!spoken[i]);
  // With almost no pauses, the quietest moments are the best guide to the background.
  const noise = gaps.length >= 50 ? gaps[Math.floor(gaps.length / 2)] : all[Math.floor(all.length * 0.05)] ?? -100;
  return { noise, voice: voice[Math.floor(voice.length * 0.7)] ?? noise };
}
