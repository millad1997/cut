/**
 * Every model CUT can download, with where it comes from, what it may be used for and the checksum of the exact file
 * that was tested. Vision models are listed here too so that one command installs everything.
 */
import { homedir } from 'node:os';
import { join } from 'node:path';

export type ModelTier = 'core' | 'better' | 'optional';
export interface ModelSpec {
  id: string;
  label: string;
  /** What the user gets, in one sentence. */
  purpose: string;
  licence: string; licenceUrl: string;
  /** core: installed by setup. better: a clear improvement worth the download. optional: for particular needs. */
  tier: ModelTier;
  /** Size of the download, and its SHA-256. */
  bytes: number; sha256: string;
  /** Tried in order. `oci:<repo>` fetches the blob named by `sha256` from Docker Hub, anonymously. */
  urls: string[];
  /** Used only when the person allows it with CUT_MODEL_SOURCE=huggingface: not reachable from the machine CUT was built on, so untested. */
  alternates?: string[];
  /** Set for archives; everything else is a single file stored under `files[0]`. */
  archive?: 'tar.bz2';
  /** Must exist and not be empty for the model to count as installed. */
  files: string[];
  /** Unified or system memory this needs to be comfortable. */
  minMemoryGb?: number;
  languages?: string[];
  note?: string;
}

const SHERPA = 'https://github.com/k2-fsa/sherpa-onnx/releases/download';
const CC_BY = { licence: 'CC BY 4.0', licenceUrl: 'https://creativecommons.org/licenses/by/4.0/' };
const APACHE = { licence: 'Apache 2.0', licenceUrl: 'https://www.apache.org/licenses/LICENSE-2.0' };
const MIT = { licence: 'MIT', licenceUrl: 'https://opensource.org/license/mit' };
const TRANSDUCER = ['encoder.int8.onnx', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt'];

/** Languages Parakeet v3 was trained on. Anything else needs an imported transcript. */
export const SPEECH_LANGUAGES = ['bg', 'hr', 'cs', 'da', 'nl', 'en', 'et', 'fi', 'fr', 'de', 'el', 'hu', 'it', 'lv', 'lt', 'mt', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'es', 'sv', 'uk'];

export const MODELS: ModelSpec[] = [
  {
    id: 'vad-silero', label: 'Speech detector', purpose: 'Finds where people talk, so silences can be tightened and long recordings split safely.',
    ...MIT, tier: 'core', bytes: 643_854, sha256: '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6',
    urls: [`${SHERPA}/asr-models/silero_vad.onnx`], files: ['silero_vad.onnx'],
  },
  {
    id: 'asr-parakeet-v3', label: 'Transcription, 25 languages', purpose: 'Turns speech into text with a time for every word. European languages, including English.',
    ...CC_BY, tier: 'core', bytes: 488_140_948, sha256: '45894326b0394a80b928be7f80dad937e94275acd0ebbd8de356c95f4d539f9d', languages: SPEECH_LANGUAGES,
    urls: [`${SHERPA}/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2`], archive: 'tar.bz2', files: TRANSDUCER,
    note: 'NVIDIA Parakeet TDT 0.6B v3, converted by the sherpa-onnx project.',
  },
  {
    id: 'tts-kokoro-en', label: 'Narrator', purpose: 'Reads scripts aloud in eleven English voices.',
    ...APACHE, tier: 'core', bytes: 319_625_534, sha256: '912804855a04745fa77a30be545b3f9a5d15c4d66db00b88cbcd4921df605ac7', languages: ['en'],
    urls: [`${SHERPA}/tts-models/kokoro-en-v0_19.tar.bz2`], archive: 'tar.bz2', files: ['model.onnx', 'voices.bin', 'tokens.txt', 'espeak-ng-data/phontab'],
    note: 'Kokoro 82M v0.19. Pronunciation uses espeak-ng data (GPL 3.0), which stays on this computer.',
  },
  {
    id: 'diar-pyannote', label: 'Speaker changes', purpose: 'Finds the points where a different person starts talking.',
    ...MIT, tier: 'core', bytes: 6_958_444, sha256: '24615ee884c897d9d2ba09bb4d30da6bb1b15e685065962db5b02e76e4996488',
    urls: [`${SHERPA}/speaker-segmentation-models/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2`], archive: 'tar.bz2', files: ['model.onnx'],
  },
  {
    id: 'spk-titanet', label: 'Voice matching', purpose: 'Recognises when the same person speaks again.',
    ...CC_BY, tier: 'core', bytes: 40_257_283, sha256: 'ad4a1802485d8b34c722d2a9d04249662f2ece5d28a7a039063ca22f515a789e',
    urls: [`${SHERPA}/speaker-recongition-models/nemo_en_titanet_small.onnx`], files: ['nemo_en_titanet_small.onnx'],
  },
  {
    id: 'tag-ced-mini', label: 'Sound events', purpose: 'Notices laughter, applause, impacts, clicks, music and noise.',
    ...APACHE, tier: 'core', bytes: 47_658_399, sha256: 'bec8bfa0af2c20ec3a9e7c6dd6c92d0fb6e96d6b25370ebe7a48e7283a60a02c',
    urls: [`${SHERPA}/audio-tagging-models/sherpa-onnx-ced-mini-audio-tagging-2024-04-19.tar.bz2`], archive: 'tar.bz2', files: ['model.int8.onnx', 'class_labels_indices.csv'],
  },
  {
    id: 'denoise-gtcrn', label: 'Noise reduction', purpose: 'Lowers steady background noise under speech.',
    ...MIT, tier: 'core', bytes: 535_638, sha256: 'e77603ac0c23dac3227dd2d7135b3a585cbee2679048aecfa886657d3ae1b534',
    urls: [`${SHERPA}/speech-enhancement-models/gtcrn_simple.onnx`], files: ['gtcrn_simple.onnx'],
  },
  {
    id: 'face-blaze-short', label: 'Face finder', purpose: 'Finds faces so vertical crops keep people in frame.',
    ...APACHE, tier: 'core', bytes: 229_746, sha256: 'b4578f35940bf5a1a655214a1cce5cab13eba73c1297cd78e1a04c2380b0152f',
    urls: ['https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite'], files: ['blaze_face_short_range.tflite'],
  },
  {
    id: 'asr-parakeet-v2', label: 'Transcription, English only', purpose: 'Fewer mistakes and better punctuation than the 25-language model when the speech is English.',
    ...CC_BY, tier: 'better', bytes: 482_423_982, sha256: '32138e576b4f074155bb3c51f3a7c242c741948b5fce2c6e670cfbf43ccd4775', languages: ['en'],
    urls: [`${SHERPA}/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2`], archive: 'tar.bz2', files: TRANSDUCER,
  },
  {
    id: 'writer-qwen3-4b', label: 'Local writer', purpose: 'Suggests hooks, lines and post text on this computer. Works on any supported machine.',
    ...APACHE, tier: 'better', bytes: 2_497_281_120, sha256: '3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597', minMemoryGb: 8,
    urls: ['oci:ai/qwen3'], alternates: ['https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf'], files: ['model.gguf'],
    note: 'Qwen3 4B Instruct 2507, Q4_K_M (ai/qwen3:4b-instruct-2507-q4_K_M on Docker Hub).',
  },
  {
    id: 'writer-qwen3-30b', label: 'Local writer, large', purpose: 'Noticeably better hooks and lines. Recommended for Macs with 32 GB of memory or more.',
    ...APACHE, tier: 'optional', bytes: 18_556_686_752, sha256: '6c997b8af17debdfb01d890214400ccbab00db6acc0ba8da5de1cc906c4774d0', minMemoryGb: 32,
    urls: ['oci:ai/qwen3'], alternates: ['https://huggingface.co/unsloth/Qwen3-30B-A3B-Instruct-2507-GGUF/resolve/main/Qwen3-30B-A3B-Instruct-2507-Q4_K_M.gguf'], files: ['model.gguf'],
    note: 'Qwen3 30B-A3B Instruct 2507, Q4_K_M (ai/qwen3:30b-a3b-instruct-2507-q4_K_M on Docker Hub).',
  },
  {
    id: 'asr-parakeet-110m', label: 'Transcription, small and fast', purpose: 'English only. Misses more words, but loads quickly and needs little memory.',
    ...CC_BY, tier: 'optional', bytes: 108_035_095, sha256: 'f628312e9fdf8686374cb01a69425c41732529d540860311f16f37cbc32cfe9b', languages: ['en'],
    urls: [`${SHERPA}/asr-models/sherpa-onnx-nemo-parakeet_tdt_transducer_110m-en-36000-int8.tar.bz2`], archive: 'tar.bz2', files: TRANSDUCER,
  },
];

export const modelsDir = (env: NodeJS.ProcessEnv = process.env): string => env.CUT_MODELS || join(homedir(), '.cut', 'models');
export const modelDir = (id: string): string => join(modelsDir(), id);
export function modelSpec(id: string): ModelSpec {
  const m = MODELS.find((x) => x.id === id);
  if (!m) throw new Error(`There is no model called “${id}”. Known models: ${MODELS.map((x) => x.id).join(', ')}.`);
  return m;
}
/** The model setup should suggest for this much memory. */
export const recommendedWriter = (memoryGb: number): string => (memoryGb >= 31 ? 'writer-qwen3-30b' : 'writer-qwen3-4b');
