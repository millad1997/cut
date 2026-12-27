/** Two references that differ in everything CUT measures. Every number below is what the measurement has to find again. */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import type { Pcm } from '@cut/audio';
import { makeFilm, type Film } from './film.ts';

const FIXTURE: string = '../../../fixtures/footage/lib.mjs';
const { speak } = (await import(FIXTURE)) as { speak(text: string, voice: number, speed?: number): Float32Array };

const DIR = fileURLToPath(new URL('../../../.cut-test/reference/generated/', import.meta.url));
/** Words nobody would write by accident, so a leak of them can be searched for. */
export const LOGO = 'ZORBLAX', SPOKEN = 'QUINCE';

const FAST_WORDS = ['GRAB YOUR', 'BIGGEST PAN', 'ADD SOME', `${SPOKEN} JAM`, 'TURN IT', 'WAY DOWN', 'NOW WAIT', 'FOR BUBBLES', 'STIR THEM', 'REALLY SLOWLY', 'TASTE THE', 'SWEET PART', 'THEN SERVE', 'WITH BREAD'];
/** Quick, warm, loud, vertical. Every cut is on a beat at 120 a minute. */
export const FAST_SHOTS = [1, 0.5, 1, 1.5, 0.5, 1, 1, 0.5, 1.5, 1, 0.5, 1, 1, 1.5, 1];
export const fast: Film = {
  file: '', w: 720, h: 1280, seed: 3,
  shots: FAST_SHOTS.map((sec, i) => ({ sec, ...(i % 4 === 3 && { push: 5 }), ...([0, 5, 6, 9, 12, 14].includes(i) && { face: { h: 0.17, x: 0.5, y: 0.3 } }) })),
  joins: { 2: { kind: 'whip', sec: 0.3 }, 8: { kind: 'whip', sec: 0.3 }, 11: { kind: 'whip', sec: 0.3 } },
  words: { list: FAST_WORDS.map((text, i) => ({ from: 0.2 + i, to: 1 + i, text })), family: 'Inter', weight: 900, size: 64, y: 0.62, color: '#ffffff', outline: '#000000' },
  mark: { text: LOGO, size: 22, x: 0.06, y: 0.05 },
  grade: { exposure: 0.15, contrast: 0.2, saturation: 1.5, temperature: 0.35 },
  sound: { bed: { style: 'circuit', bpm: 120 } },
};
const SLOW_WORDS = ['The first thing we noticed\nwas how quiet it felt.', 'Nobody had opened that door\nfor almost eleven years.', 'So we took our time and\nwrote down every detail.', 'By evening the light had moved\nacross the whole floor.', 'That was the moment it\nstarted to make sense.', 'We went back the next day\nto look at it again.', 'And the room was just\nas we remembered it.'];
/** Slow, cool, muted, wide. Dissolves, a hand-held camera, a voice and no music. */
export const SLOW_SHOTS = [4, 5, 6, 4.5, 5.5, 5];
export const slow: Film = {
  file: '', w: 1280, h: 720, seed: 40,
  shots: SLOW_SHOTS.map((sec, i) => ({ sec, ...(i % 2 ? { shake: 5 } : { push: 1.5 }), ...(i !== 2 && { face: { h: 0.5, x: 0.36, y: 0.42 } }) })),
  joins: { 0: { kind: 'dissolve', sec: 0.8 }, 2: { kind: 'dissolve', sec: 0.8 }, 3: { kind: 'dissolve', sec: 0.8 } },
  words: { list: SLOW_WORDS.map((text, i) => ({ from: 0.5 + i * 4.2, to: 4.1 + i * 4.2, text })), family: 'DM Sans', weight: 400, size: 36, y: 0.86, color: '#f4f4f0', box: '#101010' },
  grade: { exposure: -0.35, contrast: -0.1, saturation: 0.35, temperature: -0.25 },
};
/** A calm voice with long pauses, or null where the voice is not installed. */
function voice(): Pcm | null {
  try {
    const out = new Float32Array(30 * 48000);
    for (const [at, text] of [[0.6, 'The first thing we noticed was how quiet it felt.'], [6, 'Nobody had opened that door for almost eleven years.'], [12, 'So we took our time and wrote down every detail.'], [18, 'By evening the light had moved across the whole floor.'], [24.5, 'That was the moment it started to make sense.']] as const) out.set(speak(text, 0, 0.95).map((v) => v * 0.6).subarray(0, out.length - at * 48000), Math.round(at * 48000));
    return { sampleRate: 48000, channels: [out, out] };
  } catch { return null; }
}
/** Drawn once, then reused until the description changes. */
async function drawn(name: string, f: Film): Promise<string> {
  const file = join(DIR, `${name}-${createHash('sha256').update(JSON.stringify(f, (k, v) => (k === 'voice' ? !!v : v))).digest('hex').slice(0, 10)}.mp4`);
  return existsSync(file) ? file : makeFilm({ ...f, file });
}
export const fastFile = (): Promise<string> => drawn('fast', fast);
export async function slowFile(): Promise<{ file: string; spoken: boolean }> { const v = voice(); return { file: await drawn('slow', { ...slow, sound: v ? { voice: v } : { hits: [5, 15, 25] } }), spoken: !!v }; }
/** Pictures only, no words, no sound: most groups have nothing to measure. */
export const bareFile = (): Promise<string> => drawn('bare', { file: '', w: 640, h: 360, seed: 90, shots: [{ sec: 5 }] });
