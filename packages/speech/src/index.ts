/** Listening, speaking and writing on this computer. See docs/ARCHITECTURE.md for the contract. */
export { SpeechError } from './errors.ts';
export { MODELS, modelsDir, modelSpec, recommendedWriter, SPEECH_LANGUAGES, type ModelSpec, type ModelTier } from './models/registry.ts';
export { ensureModel, modelStatus, type EnsureOptions, type ModelStatus } from './models/install.ts';
export { ChangedFileError, type DownloadProgress } from './models/download.ts';
export { detectSpeech, transcribe, type TranscribeOptions } from './listen/transcribe.ts';
export { alignTranscript, importTranscript, type ImportedTranscript, type TranscriptFormat } from './listen/import.ts';
export { detectSounds, SOUNDS, type SoundEvent } from './listen/sounds.ts';
export { denoise, type DenoiseOptions, type DenoiseResult } from './listen/denoise.ts';
export { flagWords, toSentences } from './listen/words.ts';
export { createNarrator, type NarratorOptions, type SpeechNarrator } from './speak/narrator.ts';
export { createWriter, writerOptions, type WriterOption, type WriterProvider } from './write/index.ts';
