/** Inference process for the narrator. Kept apart from listening so that neither waits for the other. */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodeWav } from '@cut/audio/wav.ts';
import type { TtsArgs, TtsReply } from './protocol.ts';
import { loadSherpa, type Sherpa } from './sherpa.ts';
import { serve } from './worker-host.ts';

let tts: InstanceType<Sherpa['OfflineTts']> | undefined;

function speak({ text, voice, speed, out }: TtsArgs): TtsReply {
  if (!tts) {
    const dir = process.env.CUT_VOICE_DIR!;
    tts = new (loadSherpa().OfflineTts)({
      model: { kokoro: { model: join(dir, 'model.onnx'), voices: join(dir, 'voices.bin'), tokens: join(dir, 'tokens.txt'), dataDir: join(dir, 'espeak-ng-data') }, numThreads: Number(process.env.CUT_THREADS) || 1, provider: 'cpu' },
      maxNumSentences: 1,
    });
  }
  const a = tts.generate({ text, sid: voice, speed });
  if (!a.samples.length) throw new Error(`The voice produced no sound for “${text.slice(0, 80)}”.`);
  writeFileSync(out, encodeWav({ sampleRate: a.sampleRate, channels: [a.samples] }, 32));
  return { seconds: a.samples.length / a.sampleRate, sampleRate: a.sampleRate };
}
serve({ speak });
