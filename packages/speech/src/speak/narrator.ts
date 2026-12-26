import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NarrationLine, NarrationResult, Narrator } from '@cut/core';
import { decodeWav, encodeWav } from '@cut/audio/wav.ts';
import { SpeechError, throwIfAborted } from '../errors.ts';
import { speaker } from '../engine/speak.ts';
import type { TtsReply } from '../engine/protocol.ts';
import { resampleMono } from '../engine/wav-file.ts';
import { alignText, fill, type AlignedText } from '../listen/align.ts';
import { pickRecogniser, recogniseSpan } from '../listen/transcribe.ts';
import { MODELS } from '../models/registry.ts';
import { modelStatus } from '../models/install.ts';
import { hasSay, sayLine, sayVoices } from './say.ts';
import { assemble, levelLines, tighten } from './shape.ts';
import { spokenWords } from './spoken.ts';
import { KOKORO_VOICES, type Voice } from './voices.ts';

export interface NarratorOptions { engine?: 'kokoro' | 'say' }
/** `close` ends the voice process; the next line starts it again. */
export type SpeechNarrator = Narrator & { close(): void };
/** Part of the cache key: raise it when the sound of a finished narration changes. */
const VERSION = 1;
const RATE = 48_000, PAUSE = 0.28;

/** The best narrator available on this computer, or null when there is none. */
export async function createNarrator(o: NarratorOptions = {}): Promise<SpeechNarrator | null> {
  if (o.engine !== 'say' && modelStatus('tts-kokoro-en').state === 'ready') {
    return narrator('kokoro', 'Kokoro', KOKORO_VOICES, async (text, voice, speed, out, signal) => { await speaker().call<TtsReply>('speak', { text, voice: voice.sid, speed, out }, signal); }, () => speaker().stop());
  }
  if (o.engine !== 'kokoro' && hasSay()) {
    const voices = await sayVoices();
    if (voices.length) return narrator('say', 'macOS voices', voices, (text, voice, speed, out, signal) => sayLine({ text, voice: voice.id, speed, out, signal }), () => {});
  }
  return null;
}

type Speak = (text: string, voice: Voice, speed: number, out: string, signal?: AbortSignal) => Promise<void>;
export function narrator(id: string, label: string, voices: Voice[], speak: Speak, close: () => void): SpeechNarrator {
  return {
    id, label, local: true, close,
    voices: voices.map(({ sid: _, ...v }) => v),
    async speak({ projectDir, lines, voice: wanted, speed = 1, signal }) {
      throwIfAborted(signal);
      const voice = wanted ? voices.find((v) => v.id === wanted) : voices[0];
      if (!voice) throw new SpeechError(`There is no voice called “${wanted}”.`, { hint: `Choose one of: ${voices.map((v) => v.label).join(', ')}.` });
      if (!lines.some((l) => sayable(l.text))) throw new SpeechError('There is nothing to say: every line of the script is empty.');
      const pace = Math.max(0.6, Math.min(1.6, speed));
      const key = createHash('sha256').update(JSON.stringify([VERSION, id, voice.id, pace, lines.map((l) => [l.id, l.text, l.pauseAfter ?? null]), timingModel()])).digest('hex').slice(0, 20);
      const dir = join(projectDir, 'media', 'narration'), name = `narration-${key}`;
      const saved = await reuse(dir, name);
      if (saved) return saved;

      await mkdir(dir, { recursive: true });
      const takes = await record(lines, voice, pace, speak, signal);
      const gains = levelLines(takes, RATE);
      const { samples, places } = assemble(lines.map((l, i) => ({ x: takes[i], gain: gains[i], pauseAfter: l.pauseAfter ?? (i < lines.length - 1 && takes[i].length ? PAUSE : 0) })), RATE);
      const wav = join(dir, `${name}.wav`), part = join(dir, `${name}.part.wav`);
      const bytes = encodeWav({ sampleRate: RATE, channels: [samples, samples] }, 16);
      await writeFile(part, bytes);

      const unheard: string[] = [], timed: NarrationResult['lines'] = [];
      for (let i = 0; i < lines.length; i++) {
        const { t0, t1 } = places[i], text = lines[i].text.trim();
        const a = takes[i].length ? await timeLine(part, text, t0, t1, signal) : { words: [], unheard: [], agreement: 1 };
        unheard.push(...a.unheard.map((k) => a.words[k].text));
        timed.push({ id: lines[i].id, text, t0: r3(t0), t1: r3(t1), words: a.words.map((w) => ({ t0: r3(w.t0), t1: r3(w.t1), text: w.text })) });
      }
      await rename(part, wav);
      const seconds = samples.length / RATE, info = await stat(wav), spec = MODELS.find((m) => m.id === 'tts-kokoro-en')!;
      const result: NarrationResult = {
        asset: {
          id: `ast_${name.slice(10, 22)}`, kind: 'audio', name: `Narration, ${voice.label}`, origin: 'narration',
          file: { path: `media/narration/${name}.wav`, scope: 'project', size: info.size, mtimeMs: info.mtimeMs, hash: fingerprint(bytes) },
          audio: { streams: 1, channels: 2, sampleRate: RATE, layout: 'stereo', codec: 'pcm_s16le', durationSec: seconds, startSec: 0 },
          // Already 48 kHz stereo and aligned to zero, so it is its own working copy.
          derived: { audio: `media/narration/${name}.wav` },
          offline: false, tags: ['narration'], testAsset: false,
          rights: { provenance: `Computer-generated speech, made on this computer with ${label} (voice: ${voice.label})`, license: id === 'kokoro' ? spec.licence : undefined, allowed: {}, note: id === 'kokoro' ? 'The voice model’s licence allows commercial use. Some platforms ask you to label synthetic voices.' : 'Apple’s macOS licence limits system voices to personal, non-commercial use.' },
          meta: { voice: voice.id, speed: pace, wordTimes: timingModel() ? 'measured' : 'estimated', ...(unheard.length ? { unheard } : {}) },
        },
        lines: timed,
      };
      await writeFile(join(dir, `${name}.json`), JSON.stringify(result));
      return result;
    },
  };
}

const r3 = (x: number): number => Math.round(x * 1000) / 1000;
const sayable = (text: string): string => spokenWords(text).map((w) => w.said).filter(Boolean).join(' ').replace(/^[\s,.;:-]+/, '');
const timingModel = (): string | null => { try { return pickRecogniser('en'); } catch { return null; } };

/** The same script, voice and speed always give the same recording, so an unchanged narration is not made twice. */
async function reuse(dir: string, name: string): Promise<NarrationResult | null> {
  try {
    const r = JSON.parse(await readFile(join(dir, `${name}.json`), 'utf8')) as NarrationResult;
    const info = await stat(join(dir, `${name}.wav`));
    return info.size === r.asset.file.size ? r : null;
  } catch { return null; }
}

async function record(lines: NarrationLine[], voice: Voice, speed: number, speak: Speak, signal?: AbortSignal): Promise<Float32Array[]> {
  const tmp = mkdtempSync(join(tmpdir(), 'cut-voice-'));
  try {
    const takes: Float32Array[] = [];
    for (const [i, l] of lines.entries()) {
      const pieces: Float32Array[] = [];
      for (const [k, text] of split(sayable(l.text)).entries()) {
        const out = join(tmp, `${i}-${k}.wav`);
        await speak(text, voice, speed, out, signal);
        const { sampleRate, channels: [x] } = decodeWav(readFileSync(out));
        pieces.push(tighten(resampleMono(x, sampleRate, RATE), RATE));
      }
      takes.push(join2(pieces));
    }
    return takes;
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}
/** The voice model loses its place in very long sentences, so those are divided at a comma or a space. */
function split(text: string, max = 280): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const head = rest.slice(0, max), at = [/[.!?](?=\s[^.!?]*$)/, /[,;:](?=\s[^,;:]*$)/, /\s(?=\S*$)/].map((re) => head.search(re)).find((k) => k > max * 0.35) ?? max - 1;
    out.push(rest.slice(0, at + 1).trim());
    rest = rest.slice(at + 1).trim();
  }
  return rest ? [...out, rest] : out;
}
function join2(pieces: Float32Array[]): Float32Array {
  const gap = Math.round(RATE * 0.18), out = new Float32Array(pieces.reduce((n, p) => n + p.length, 0) + gap * Math.max(0, pieces.length - 1));
  let at = 0;
  for (const p of pieces) { out.set(p, at); at += p.length + gap; }
  return out;
}

async function timeLine(wav: string, text: string, t0: number, t1: number, signal?: AbortSignal): Promise<AlignedText> {
  const model = timingModel();
  if (!model) return { words: fill(spokenWords(text).map((w) => w.text), spokenWords(text).map(() => null), t0, t1), unheard: [], agreement: 0 };
  const heard = await recogniseSpan(wav, t0 - 0.12, t1 + 0.12, model, signal);
  return alignText(text, heard.filter((w) => w.t1 > t0 && w.t0 < t1).map((w) => ({ ...w, t0: Math.max(t0, w.t0), t1: Math.min(t1, w.t1) })), t0, t1);
}

/** Matches `fingerprintFile` in @cut/media: SHA-256 over the size and the first and last 4 MiB. */
function fingerprint(b: Uint8Array): string {
  const edge = 4 * 1024 * 1024, h = createHash('sha256').update(String(b.length)).update(b.subarray(0, edge));
  if (b.length > edge) h.update(b.subarray(Math.max(edge, b.length - edge)));
  return h.digest('hex');
}
