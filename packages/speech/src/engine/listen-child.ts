/** Inference process for everything that listens: speech, words, speakers, sounds and noise. */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { denoiseSpan } from './denoise-span.ts';
import type { AsrArgs, AsrReply, DenoiseArgs, DiarizeReply, SpanArgs, TagArgs, TagReply } from './protocol.ts';
import { loadSherpa } from './sherpa.ts';
import { withWav } from './wav-file.ts';
import { serve } from './worker-host.ts';

const RATE = 16_000;
const sherpa = loadSherpa();
const numThreads = Number(process.env.CUT_THREADS) || 1;
const models = process.env.CUT_MODEL_DIRS ? JSON.parse(process.env.CUT_MODEL_DIRS) as Record<string, string> : {};
const file = (id: string, name: string): string => join(models[id], name);

/**
 * Threads that wait for work normally spin, which keeps cores busy with nothing. Letting them sleep gives the same results for a
 * quarter to a half less processor time, and on a busy computer also sooner. And as every passage has another length, a store of
 * used memory only ever grows; without one, a recogniser that has heard an hour holds 0.2 GB of its own instead of 1.5.
 * `lean` is a settings file that came with a model.
 */
function calm(lean?: string): string {
  const own = lean && existsSync(lean) ? readFileSync(lean, 'utf8').trim() : '', dir = join(tmpdir(), 'cut-speech'), file = join(dir, own ? 'calm-lean.config' : 'calm.config'), text = `${own ? `${own}\n` : ''}SessionConfig.session.intra_op.allow_spinning=0\nEnableCpuMemArena=0\nEnableMemPattern=0\n`;
  try {
    if (!existsSync(file) || readFileSync(file, 'utf8') !== text) { mkdirSync(dir, { recursive: true }); writeFileSync(`${file}.${process.pid}`, text); renameSync(`${file}.${process.pid}`, file); }
    return `cpu:${file}`;
  } catch { return own ? `cpu:${lean}` : 'cpu'; }
}

const loaded = new Map<string, unknown>();
setFlagsFromString('--expose_gc');
const collect = runInNewContext('gc') as () => void;
/**
 * Lets a model go before another one is loaded. The native memory behind it, close to a gigabyte for a recogniser, is only given
 * back when the garbage collector has seen the small object in front of it, and that hardly ever happens by itself.
 */
async function letGo(slot: string, unless?: string): Promise<void> {
  const have = loaded.get(slot) as { key: string } | undefined;
  if (!have || have.key === unless) return;
  loaded.delete(slot);
  collect();
  await new Promise((r) => setImmediate(r));
}
/** Loads a model once. `slot` holds one model at a time; call `letGo` first when it may hold another. */
function model<T>(slot: string, key: string, make: () => T): T {
  const have = loaded.get(slot) as { key: string; value: T } | undefined;
  if (have?.key === key) return have.value;
  loaded.delete(slot);
  const value = make();
  loaded.set(slot, { key, value });
  return value;
}
const audio = ({ wav, from, to }: SpanArgs): Float32Array => withWav(wav, (w) => {
  const a = Math.round(from * RATE);
  return w.mono(RATE, a, Math.max(0, Math.round(Math.min(to, w.seconds) * RATE) - a));
});

/** Speech regions in seconds from `from`. */
function speech(args: SpanArgs): [number, number][] {
  const vad = model('vad', '', () => new sherpa.Vad({
    sileroVad: { model: file('vad-silero', 'silero_vad.onnx'), threshold: 0.4, minSilenceDuration: 0.18, minSpeechDuration: 0.12, windowSize: 512, maxSpeechDuration: 3600 },
    sampleRate: RATE, numThreads: 1, provider: 'cpu', debug: false,
  }, 400));
  vad.reset();
  const x = levelled(audio(args)), out: [number, number][] = [];
  const drain = () => { for (; !vad.isEmpty(); vad.pop()) { const s = vad.front(); out.push([s.start / RATE, (s.start + s.samples.length) / RATE]); } };
  for (let i = 0; i + 512 <= x.length; i += 512) { vad.acceptWaveform(x.subarray(i, i + 512)); drain(); }
  vad.flush(); drain();
  return out;
}

async function recognise(args: AsrArgs): Promise<AsrReply> {
  await letGo('asr', args.model);
  const dir = models[args.model];
  const rec = model('asr', args.model, () => {
    // Shipped with newer packages: reads the weights from disk on demand, which cuts memory from 1.8 GB to about 0.4 GB.
    const lean = join(dir, 'ort.config');
    return new sherpa.OfflineRecognizer({
      featConfig: { sampleRate: RATE, featureDim: 80 },
      modelConfig: {
        transducer: { encoder: join(dir, 'encoder.int8.onnx'), decoder: join(dir, 'decoder.int8.onnx'), joiner: join(dir, 'joiner.int8.onnx') },
        tokens: join(dir, 'tokens.txt'), modelType: 'nemo_transducer', numThreads, provider: calm(lean), debug: 0,
      },
    });
  });
  const x = audio(args), level = levels(x);
  const s = rec.createStream();
  s.acceptWaveform({ samples: levelled(x), sampleRate: RATE });
  rec.decode(s);
  const r = rec.getResult(s);
  return { tokens: r.tokens, t: r.timestamps, d: r.durations, logProb: r.ys_log_probs, level };
}

/** Quiet recordings are recognised badly, so they are raised before the model hears them. The file is not changed. */
function levelled(x: Float32Array): Float32Array {
  let peak = 0;
  for (let i = 0; i < x.length; i++) { const v = Math.abs(x[i]); if (v > peak) peak = v; }
  const gain = Math.min(30, 0.7 / Math.max(peak, 1e-6));
  return gain > 1.4 && peak > 1e-5 ? x.map((v) => v * gain) : x;
}
function levels(x: Float32Array): number[] {
  const n = RATE / 100;
  return Array.from({ length: Math.ceil(x.length / n) }, (_, k) => {
    let s = 0;
    for (let i = k * n; i < Math.min(x.length, (k + 1) * n); i++) s += x[i] * x[i];
    return Math.round(10 * Math.log10(s / n + 1e-10));
  });
}

function tag(args: TagArgs): TagReply {
  const tagger = model('tag', '', () => new sherpa.AudioTagging({
    model: { ced: file('tag-ced-mini', 'model.int8.onnx'), numThreads, provider: calm(), debug: 0 }, labels: file('tag-ced-mini', 'class_labels_indices.csv'), topK: 527,
  }));
  const names: string[] = [], scores: number[][] = [];
  const x = audio(args), n = Math.round(args.window * RATE), step = Math.round(args.hop * RATE);
  for (let at = 0; at === 0 || at + n <= x.length + step / 2; at += step) {
    const s = tagger.createStream(), w = new Float32Array(n);
    w.set(x.subarray(at, Math.min(x.length, at + n)));
    s.acceptWaveform({ samples: w, sampleRate: RATE });
    const row: number[] = [];
    for (const e of tagger.compute(s, 527)) { names[e.index] ??= e.name; row[e.index] = Math.round(e.prob * 1000) / 1000; }
    scores.push(row);
  }
  return { names, scores, level: levels(x) };
}

/** Speaker turns within one block, and a voice print for each speaker so blocks can be matched to each other. */
async function diarize(args: SpanArgs): Promise<DiarizeReply> {
  // The recogniser is large and back within a second or two when it is needed again.
  await letGo('asr');
  const embedding = { model: file('spk-titanet', 'nemo_en_titanet_small.onnx'), numThreads, provider: calm(), debug: false };
  const dia = model('diar', '', () => new sherpa.OfflineSpeakerDiarization({
    // The default shift of 0.1 looks at every moment ten times. Four times gives the same turns in a third of the time.
    segmentation: { pyannote: { model: file('diar-pyannote', 'model.onnx'), windowShiftRatio: 0.25 }, numThreads, provider: calm(), debug: false },
    embedding, clustering: { numClusters: -1, threshold: 0.55 }, minDurationOn: 0.2, minDurationOff: 0.4,
  }));
  const ext = model('voice', '', () => new sherpa.SpeakerEmbeddingExtractor(embedding));
  const x = levelled(audio(args));
  if (x.length < RATE / 2) return { segments: [], voices: {} };
  const segments = dia.process(x).map((s) => ({ t0: s.start, t1: s.end, speaker: s.speaker }));
  const voices: Record<number, number[]> = {};
  for (const speaker of new Set(segments.map((s) => s.speaker))) {
    const own = segments.filter((s) => s.speaker === speaker).sort((a, b) => (b.t1 - b.t0) - (a.t1 - a.t0));
    const s = ext.createStream();
    for (let i = 0, heard = 0; i < own.length && heard < 30; i++) {
      const piece = x.subarray(Math.floor(own[i].t0 * RATE), Math.floor(Math.min(own[i].t1, own[i].t0 + 12) * RATE));
      s.acceptWaveform({ samples: piece, sampleRate: RATE });
      heard += piece.length / RATE;
    }
    s.inputFinished();
    if (ext.isReady(s)) voices[speaker] = Array.from(ext.compute(s));
  }
  return { segments, voices };
}

/** Loudness of a span in dBFS per 10 ms. */
const level = (args: SpanArgs): number[] => levels(audio(args));

const denoise = (args: DenoiseArgs): void => {
  const model16 = model('denoise', '', () => new sherpa.OfflineSpeechDenoiser({ model: { gtcrn: { model: file('denoise-gtcrn', 'gtcrn_simple.onnx') }, numThreads: 1, provider: 'cpu', debug: false } }));
  denoiseSpan(args, (x) => model16.run({ samples: x, sampleRate: RATE }).samples);
};

serve({ speech, recognise, tag, diarize, level, denoise });
