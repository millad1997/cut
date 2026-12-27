/** How a reference sounds, as numbers: how loud, how even, how much music, speech and silence. The sound itself is deleted after measuring. */
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { decodeWav, detectBeats, detectOnsets, loudness } from '@cut/audio';
import { ffmpeg } from '@cut/media';
import { detectSounds, detectSpeech } from '@cut/speech';
import { least, round } from './stats.ts';
import type { Certainty, Group, Sound } from './types.ts';

export interface Heard { group: Group<Sound>; beats: number[]; /** 0..1 */ pulse: number; bpm: number; speech: [number, number][] | null }
const FROM = 600;
const cover = (spans: [number, number][]): number => spans.reduce((n, [a, b]) => n + b - a, 0);

export async function measureSound(file: string, o: { hasAudio: boolean; seconds: number; workDir: string; signal?: AbortSignal; onProgress?(done: number): void }): Promise<Heard> {
  const quiet = (why: string): Heard => ({ group: { certainty: 'none', data: null, notes: [why] }, beats: [], pulse: 0, bpm: 0, speech: null });
  if (!o.hasAudio) return quiet('This reference has no sound.');
  const wav = join(o.workDir, `sound-${process.pid}-${Math.random().toString(36).slice(2, 8)}.wav`), notes: string[] = [], seconds = Math.min(o.seconds, FROM);
  if (o.seconds > FROM) notes.push('Only the first ten minutes were listened to.');
  try {
    await ffmpeg(['-y', '-i', file, '-map', '0:a:0', '-t', String(seconds), '-af', 'aresample=async=1:first_pts=0', '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', wav], { signal: o.signal });
    const pcm = decodeWav(await readFile(wav)), l = loudness(pcm), long = pcm.channels[0].length / pcm.sampleRate;
    o.onProgress?.(0.3);
    if (l.integrated <= -69) return quiet('The sound of this reference is silent from start to end.');
    // Silence is judged in tenths of a second against the piece's own loudness, so a quiet film is not called silent.
    const cell = Math.round(pcm.sampleRate / 10), floor = Math.max(-60, l.integrated - 28);
    let still = 0, cells = 0;
    for (let i = 0; i + cell <= pcm.channels[0].length; i += cell, cells++) { let e = 0; for (const c of pcm.channels) for (let j = i; j < i + cell; j++) e += c[j] * c[j]; if (10 * Math.log10(e / (cell * pcm.channels.length) + 1e-12) < floor) still++; }
    const beat = detectBeats(pcm), onsets = detectOnsets(pcm);
    o.onProgress?.(0.55);
    const soft = async <T>(run: () => Promise<T>, what: string): Promise<T | null> => { try { return await run(); } catch (e) { if (o.signal?.aborted) throw e; notes.push(`${what} is not installed, so CUT could not tell.`); return null; } };
    const speech = await soft(() => detectSpeech(wav, { signal: o.signal }), 'The part that hears speech');
    o.onProgress?.(0.7);
    const events = await soft(() => detectSounds(wav, { signal: o.signal }), 'The part that recognises music');
    const heard = events && cover(joined(events.filter((e) => e.label === 'music' || e.label === 'singing').map((e): [number, number] => [e.t0, e.t1]))) / long;
    const music = heard === null ? (beat.confidence > 0.45 ? 1 : null) : heard;
    if (heard === null && music !== null) notes.push('A steady pulse suggests music all the way through. That is a guess.');
    // A sound counts as an effect when it falls outside speech and off the beat. Under music that misses some and invents some.
    const steps = beat.confidence > 0.35 && beat.bpm ? 60 / beat.bpm / 4 : 0, off = onsets.filter((t) => !(speech ?? []).some(([a, b]) => t > a - 0.1 && t < b + 0.1) && !(steps && beat.beats.length && Math.abs((((t - beat.beats[0]) / steps) % 1 + 1.5) % 1 - 0.5) < 0.22)), outside = Math.max(1, long - (speech ? cover(speech) : 0));
    const musical = (music ?? 0) > 0.25, effects = musical && !steps ? null : round((off.length / outside) * 60, 1);
    if (musical) notes.push(effects === null ? 'Effects could not be told apart from the music, so they were not counted.' : 'Effects under music are hard to tell from drums, so that count is rough.');
    const sure: Certainty = least(long >= 8 ? 'good' : 'fair', events && speech ? 'good' : 'low');
    return {
      beats: beat.beats, pulse: beat.confidence, bpm: beat.bpm, speech,
      group: { certainty: sure, notes, data: { lufs: round(l.integrated, 1), range: round(l.range, 1), peak: round(l.truePeak, 1), silence: round(cells ? still / cells : 0, 3), speech: speech && round(Math.min(1, cover(speech) / long), 3), music: music === null ? null : round(Math.min(1, music), 3), bpm: beat.confidence > 0.35 && beat.bpm ? round(beat.bpm, 1) : null, pulse: round(beat.confidence, 2), effects } },
    };
  } catch (e) {
    if (o.signal?.aborted) throw e;
    return quiet(`The sound of this reference could not be read, so it was not measured.`);
  } finally { await rm(wav, { force: true }); }
}
function joined(v: [number, number][]): [number, number][] { const out: [number, number][] = []; for (const [a, b] of [...v].sort((p, q) => p[0] - q[0])) { const l = out.at(-1); if (l && a <= l[1]) l[1] = Math.max(l[1], b); else out.push([a, b]); } return out; }
