/**
 * Messages between CUT and its inference processes. Requests are small and stateless: they name a file and a range,
 * so a crash loses one request and cancelling means not sending the next one.
 */
export interface Request { id: number; op: string; args: unknown }
export type Reply =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; message: string; hint?: string };

export interface SpanArgs { wav: string; /** Seconds. */ from: number; to: number }
export interface AsrArgs extends SpanArgs { model: string }
export interface AsrReply {
  tokens: string[];
  /** Seconds from `from`. */
  t: number[]; d: number[]; logProb: number[];
  /** Loudness in dBFS, one value per 10 ms. */
  level: number[];
}
export interface TtsArgs { text: string; voice: number; speed: number; out: string }
export interface TtsReply { seconds: number; sampleRate: number }
export interface TagReply { names: string[]; scores: number[][]; /** dBFS per 10 ms. */ level: number[] }
export interface TagArgs extends SpanArgs { window: number; hop: number }
export interface DiarizeReply { segments: { t0: number; t1: number; speaker: number }[]; voices: Record<number, number[]> }
export interface DenoiseArgs extends SpanArgs {
  /** An existing WAV of the same shape (16-bit, header written), into which this span is written. */
  out: string;
  /** Raises the recording to the level the model expects. */
  gain: number;
  /** Most any sound may be lowered, in dB (negative). */
  floorDb: number;
  /** dBFS of the background; sounds well above it are treated as events and mostly kept. */
  background: number;
}

export interface WriteArgs { model: string; system: string; prompt: string; schema: object; maxTokens: number; temperature: number; seed: number }
export interface WriteReply { text: string; cutShort: boolean }
