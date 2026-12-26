/** The parts of sherpa-onnx-node that CUT uses. The package ships no type declarations. */
import { createRequire } from 'node:module';

export interface Wave { samples: Float32Array; sampleRate: number }
interface Stream { acceptWaveform(w: Wave): void }
export interface Sherpa {
  OfflineRecognizer: new (config: object) => { createStream(): Stream; decode(s: Stream): void; getResult(s: Stream): { text: string; tokens: string[]; timestamps: number[]; durations: number[]; ys_log_probs: number[] } };
  OfflineTts: new (config: object) => { numSpeakers: number; sampleRate: number; generate(o: { text: string; sid: number; speed: number }): Wave };
  Vad: new (config: object, bufferSeconds: number) => { acceptWaveform(x: Float32Array): void; isEmpty(): boolean; front(): { start: number; samples: Float32Array }; pop(): void; flush(): void; reset(): void };
  AudioTagging: new (config: object) => { createStream(): Stream; compute(s: Stream, topK: number): { name: string; prob: number; index: number }[] };
  OfflineSpeakerDiarization: new (config: object) => { sampleRate: number; process(x: Float32Array): { start: number; end: number; speaker: number }[] };
  SpeakerEmbeddingExtractor: new (config: object) => { dim: number; createStream(): Stream & { inputFinished(): void }; isReady(s: Stream): boolean; compute(s: Stream): Float32Array };
  OfflineSpeechDenoiser: new (config: object) => { sampleRate: number; run(w: Wave): Wave };
}
/** Loads a native library, so only inference processes may call it. */
export const loadSherpa = (): Sherpa => createRequire(import.meta.url)('sherpa-onnx-node') as Sherpa;
