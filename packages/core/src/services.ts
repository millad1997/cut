/**
 * Replaceable services. Studios receive these and must work when any of them is null or unavailable:
 * no writer → rule-based wording; no narrator → caption-led cuts; no research → evergreen storytelling.
 */
import type { Asset, Cut, Destination, Evidence, Project, Sequence, StoryIdea } from './schema.ts';
import type { ResearchSnapshot } from './research.ts';

export interface ServiceInfo { id: string; label: string; /** false = data leaves this computer; the UI must say so and ask first. */ local: boolean }

export interface Writer extends ServiceInfo {
  /** Structured output only: callers validate with `schema` (JSON Schema) and must fact-check every line before use. */
  json<T>(o: { system: string; prompt: string; schema: object; maxTokens?: number; temperature?: number; seed?: number; signal?: AbortSignal }): Promise<T>;
}
export interface NarrationLine { id: string; text: string; /** Pause after the line, seconds. */ pauseAfter?: number }
export interface NarrationResult { asset: Asset; lines: { id: string; text: string; t0: number; t1: number; words: { t0: number; t1: number; text: string }[] }[] }
export interface Narrator extends ServiceInfo {
  voices: { id: string; label: string; lang: string; style?: string }[];
  /** Speaks each line into one WAV inside `projectDir/media/narration`, with word times measured from the audio. */
  speak(o: { projectDir: string; lines: NarrationLine[]; voice?: string; speed?: number; signal?: AbortSignal }): Promise<NarrationResult>;
}

export type Progress = (p: { stage: string; label?: string; progress?: number | null; detail?: string }) => void;

export interface StudioContext {
  project: Project;
  projectDir: string;
  writer: Writer | null;
  narrator: Narrator | null;
  research: ResearchSnapshot | null;
  /** Whether a person allowed CUT to change the site at this origin, asked before every request. Without it sites are only read. */
  mayChange?: (origin: string) => boolean;
  signal: AbortSignal;
  onProgress: Progress;
}

/** A finished, editable direction: ready to insert into the project in one undoable change. */
export interface CutPlan {
  cut: Cut;
  /** The main sequence, its opening variants, and anything nested. */
  sequences: Sequence[];
  assets: Asset[];
  evidence?: Evidence[];
}
export interface DirectOptions { destination: Destination; /** Forces a look id; otherwise the recipe picks. */ look?: string; /** Distinguishes repeat takes of the same idea. */ variation?: number; targetSec?: [number, number]; size?: { width: number; height: number } }

/** Both studios implement exactly this, so the server, tests and UI treat them alike. */
export interface Studio {
  id: 'website' | 'footage' | 'combined';
  /** Six ideas when the source supports them. Weak ones come back as `rejected` with a reason instead of padding the list. */
  propose(ctx: StudioContext): Promise<StoryIdea[]>;
  /** Three complementary (idea, destination) picks for the default run. */
  pick(ctx: StudioContext, ideas: StoryIdea[]): { ideaId: string; destination: Destination; why: string }[];
  direct(ctx: StudioContext, idea: StoryIdea, o: DirectOptions): Promise<CutPlan>;
}
