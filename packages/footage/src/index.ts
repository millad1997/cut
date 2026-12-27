/** The footage studio. See docs/ARCHITECTURE.md; `analyze.ts` studies recordings, `stories.ts` finds stories in them, `direct.ts` makes cuts. */
export { analyzeFootage, type AnalyzeOptions } from './analyze.ts';
export { loadAnalyses, loadAnalysis } from './shelf.ts';
export type { Action, Closeup, FootageAnalysis, Person, SoundEvent } from './types.ts';
export { measureSound, quietSpans, Wav, type Passage, type PassagePair, type SoundMap, type Span } from './listen.ts';
export { readLines, readUnits, mendTurns, type Line, type Tag, type Unit } from './lines.ts';
export { trim, levelVoices, roomTone, type Piece, type Removed, type TrimOptions } from './assemble.ts';
export { frame, fits, personFor, type Shot, type Subject } from './reframe.ts';
export { findStories, type Beat, type Found, type Insert, type Story } from './stories.ts';
export { materialOf, reels, type Material, type Reel } from './material.ts';
export { Cutter, type Framing } from './cutter.ts';
export { direct } from './direct.ts';
export { studio } from './studio.ts';
