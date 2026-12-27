/** What CUT knows about one recording. Stored as JSON in `derived/<asset>/analysis.json`; every number is measured from the file. */
import type { Box, FaceTrack, MotionSpan, SeenText, VisionScan } from '@cut/media';
import type { Passage, PassagePair, Span } from './listen.ts';
import type { Doubt } from './rehear.ts';

export interface SoundEvent { label: string; t0: number; t1: number; score: number }
/** One person followed through the picture by their face. */
export interface Person { id: string; path: { t: number; box: Box }[]; /** Part of the recording in which the face was found, 0..1. */ seen: number; /** The voice that belongs to this face; with several, the one heard longest. */ speaker?: string; /** Set when the same place in the picture has another voice in every part of the recording, such as a new guest in the same chair. */ voices?: { from: number; to: number; speaker?: string }[] }
/** Something done with the hands or a tool: movement in one place, often with sounds of its own. */
export interface Action { t0: number; t1: number; box: Box; hits: number[]; energy: number }
export interface Closeup { of: string; t0: number; t1: number; score: number; why: string }

export interface FootageAnalysis {
  version: 1; assetId: string; durationSec: number;
  /** Which parts are done, and from which file and method. A part is made again when either changes. */
  done: Partial<Record<Part, string>>;
  sound: { level: number[]; floor: number; speech: Span[]; passages: Passage[]; pairs: PassagePair[]; jumps: { t: number; db: number }[]; clipped: Span[]; dead: Span[]; events: SoundEvent[] } | null;
  vision: VisionScan | null;
  scenes: { t: number; score: number }[];
  motion: MotionSpan[];
  actions: Action[];
  people: Person[];
  faces: FaceTrack;
  text: SeenText[];
  stills: { t: number; score: number }[];
  /** Set when this recording looks like a nearer view of a moment in another one. A guess, and always described as one. */
  closeup?: Closeup | null;
  /** Stretches that should not be used, and why. */
  unusable: { t0: number; t1: number; why: string }[];
  /** Words nobody could make out, or that were put right by a second listen. */
  doubts?: Doubt[];
  /** Stretches that had a second listen, and how many with unclear words did not get one because time was up. */
  again?: { heard: Span[]; left: number };
  /** What was not looked at, in sentences for the user. */
  skipped: string[];
}
export type Part = 'heard' | 'words' | 'sound' | 'vision' | 'faces' | 'text' | 'closeup';
