import type { Asset, Transcript, Word } from '@cut/core';
import { flagWords, toSentences } from '@cut/speech';
import type { VisionScan } from '@cut/media';
import type { Passage, PassagePair } from '../src/listen.ts';
import type { Material } from '../src/material.ts';
import type { FootageAnalysis } from '../src/types.ts';

/** A transcript from a script: `[speaker, text, pause before]`. Words take a third of a second. */
export function script(assetId: string, lines: [string, string, number?][]): Transcript {
  const words: Word[] = [];
  let t = 0.5;
  for (const [speaker, text, gap = 0.3] of lines) { t += gap; for (const w of text.split(' ')) { words.push({ t0: t, t1: t + 0.22, text: w, speaker, conf: 0.95 }); t += 0.3; } }
  const flagged = flagWords(words);
  return { id: `tr_${assetId}`, assetId, lang: 'en', engine: 'test', words: flagged, sentences: toSentences(flagged), speakers: {}, imported: false };
}
export const asset = (id: string, o: Partial<Asset> = {}): Asset => ({ id, kind: 'video', name: id, origin: 'import', file: { path: `/clips/${id}.mp4`, scope: 'original', hash: `hash-${id}` }, video: { width: 1920, height: 1080, rotation: 0, durationSec: 120, fps: 30, vfr: false, startSec: 0, hdr: false, alpha: false }, audio: { streams: 1, channels: 2, sampleRate: 48000, durationSec: 120, startSec: 0 }, derived: {}, offline: false, rights: { provenance: 'test', allowed: {} }, tags: [], testAsset: true, meta: {}, ...o });
export const passage = (t0: number, t1: number, o: Partial<Passage> = {}): Passage => ({ t0, t1, level: -24, lufs: -23, steady: -25, hum: 30, humHz: 60, bands: [], onsets: [], ...o });
export const analysis = (assetId: string, o: Partial<FootageAnalysis> & { passages?: Passage[]; pairs?: PassagePair[] } = {}): FootageAnalysis => {
  const { passages = [], pairs = [], ...rest } = o;
  return { version: 1, assetId, durationSec: 120, done: {}, sound: { level: [], floor: -60, speech: [], passages, pairs, jumps: [], clipped: [], dead: [], events: [] }, vision: null, scenes: [], motion: [], actions: [], people: [], faces: { faces: [] }, text: [], stills: [], closeup: null, unusable: [], skipped: [], ...rest };
};
export const talk = (lines: [string, string, number?][], o: Partial<Material> & { exclude?: string[]; analysis?: Parameters<typeof analysis>[1] } = {}): Material => ({ assets: { a: asset('a', { transcriptId: 'tr_a' }) }, transcripts: { tr_a: script('a', lines) }, analyses: { a: analysis('a', o.analysis) }, brief: { exclude: o.exclude ?? [], topic: '', cleanup: 'light' } });
/** A scan of a still room in which a few cells move at given times: `[second, column, row, strength]`. */
export function scan(moves: [number, number, number, number][], durationSec: number, room = 120, cols = 32, rows = 18): VisionScan {
  const active = Array.from({ length: Math.ceil(durationSec * 5) }, (_, i) => moves.filter(([t]) => Math.floor(t * 5) === i).flatMap(([, c, r, e]) => [r * cols + c, e]));
  const rgb = Array.from({ length: cols * rows * 3 }, (_, i) => (Math.floor(i / 3) % 7 === 0 ? room - 60 : room)), looks = Array.from({ length: Math.ceil(durationSec * 2) }, (_, i) => ({ t: i / 2, rgb, sharp: 5, luma: 0.5 }));
  return { durationSec, cols, rows, perSecond: 5, active, camera: active.map(() => [0, 0] as [number, number]), looks, looksPerSecond: 2 };
}
