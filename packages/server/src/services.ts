/**
 * The other CUT packages, loaded when first needed. Starting the server must not wait for a browser, an inference
 * runtime or a font set, and one broken package must only take its own features with it.
 *
 * The shapes below are the contracts in docs/ARCHITECTURE.md, limited to what the server calls.
 */
import type { Asset, Capture, ChatProposal, Evidence, ExportRecord, FileRef, Narrator, Progress, Project, RenderSettings, ResearchSnapshot, SiteSummary, StoryIdea, Studio, Transcript, Writer } from '@cut/core';
import type { MayChange, ShotChange, Stopped } from '@cut/website';
import { messageOf, UserError } from './errors.ts';

type Job = { signal: AbortSignal };
export interface RenderProgress { frame: number; total: number; stage: string; fps: number }
export interface MixRequest { project: Project; projectDir: string; sequenceId: string; music: 'full' | 'none' }

export interface ServiceModules {
  website: {
    studio: Studio;
    analyzeSite(o: Job & { url: string; projectDir: string; /** Sites a person allowed CUT to change. */ mayChange?: MayChange; onProgress: Progress }): Promise<{ site: SiteSummary; captures: Capture[]; evidence: Evidence[]; /** Limits it ran into, as sentences for the user. */ notes?: string[]; /** The one about something that did not work because CUT only reads. */ stopped?: Stopped }>;
    recapture(o: Job & { project: Project; projectDir: string; captureIds?: string[]; mayChange?: MayChange; onProgress: Progress }): Promise<{ captures: Capture[]; changes: ShotChange[]; notes?: string[]; stopped?: Stopped; /** Facts read again; same ids as before. */ evidence?: Evidence[]; /** Facts the site no longer supports. */ withdrawn?: { evidenceId: string; claim: string; captureId: string }[] }>;
  };
  footage: {
    studio: Studio;
    analyzeFootage(o: Job & { assets: Asset[]; project: Project; projectDir: string; onProgress: Progress }): Promise<{ transcripts: Transcript[]; evidence: Evidence[]; analyses: Record<string, unknown> }>;
  };
  combined: { studio: Studio };
  film: Pick<typeof import('@cut/film'), 'plan' | 'thumbnails'>;
  research: {
    runResearch(o: Job & { project: Project; projectDir: string; onProgress: Progress }): Promise<ResearchSnapshot>;
    importResearch(o: Job & { project: Project; projectDir: string; previous: ResearchSnapshot | null; urls: string[]; notes: string; csv: string; screenshots: string[]; platform?: string; onProgress: Progress }): Promise<ResearchSnapshot>;
    confirmScreenshot(snapshot: ResearchSnapshot, observationId: string, text: string, o?: { project?: Project }): ResearchSnapshot;
    applyToIdeas(snapshot: ResearchSnapshot, ideas: StoryIdea[]): { fits: { ideaId: string; trendId: string | null }[]; comparison: { ideaId: string } | null; snapshot: ResearchSnapshot };
  };
  exporter: {
    exportKit(o: Job & { project: Project; projectDir: string; sequenceId: string; cutId?: string; settings: RenderSettings; onProgress(p: RenderProgress): void }): Promise<ExportRecord>;
    renderStill(o: { project: Project; projectDir: string; sequenceId: string; frame: number; width?: number; format: 'png' | 'jpeg'; fast?: boolean }): Promise<Uint8Array>;
    readCutPackage(o: { file: string; outDir: string; room?: number; signal?: AbortSignal }): Promise<{ project: Project; originals: string[] }>;
    mixHash(o: MixRequest): string;
    cachedMix(o: MixRequest): Promise<{ file: string; lufs: number; truePeak: number }>;
    encoderInfo(): Promise<{ hardware: string | null; reason: string }>;
  };
  media: {
    tools: { ffmpeg: string; ffprobe: string };
    tooOld(version: string): boolean;
    ffmpeg(args: string[], o?: { signal?: AbortSignal; input?: Buffer; capture?: 'stdout' }): Promise<Buffer>;
    importAsset(file: string, o?: { origin?: Asset['origin']; name?: string; projectDir?: string; signal?: AbortSignal }): Promise<Asset>;
    buildDerived(asset: Asset, projectDir: string, o: Job & { onProgress(p: { stage: string; label?: string; progress: number }): void }): Promise<Asset['derived']>;
    fingerprintFile(file: string): Promise<string>;
    frameAt(file: string, sec: number, o: { width?: number }): Promise<Buffer>;
    resolveFile(ref: FileRef, projectDir: string): string;
  };
  speech: {
    MODELS: { id: string; label: string; purpose?: string; licence?: string; bytes?: number; tier?: string }[];
    modelStatus(id: string): { state: 'ready' | 'missing' | 'partial' | 'broken'; path: string; downloadedBytes: number; totalBytes: number };
    ensureModel(id: string, o: Job & { onProgress?(p: { stage: string; bytes: number; total: number | null }): void }): Promise<string>;
    importTranscript(src: string, format: 'srt' | 'vtt' | 'txt' | 'json', assetId: string, durationSec: number): { transcript: Transcript; problems: string[] };
    transcribe(wav: string, o: Job & { assetId: string; lang?: string; diarize?: boolean; onProgress?: Progress }): Promise<Transcript>;
    /** Lowers steady noise under speech in a copy. Declines when that would not help. */
    denoise(wavIn: string, wavOut: string, o: Job & { strength: number; onProgress?(done: number): void }): Promise<{ applied: boolean; noiseFloorBefore: number; noiseFloorAfter: number; reason: string }>;
    createNarrator(): Promise<Narrator | null>;
    createWriter(): Promise<Writer | null>;
    writerOptions(): Promise<{ id: string; detail: string }[]>;
  };
  assist: {
    propose(o: { project: Project; sequenceId: string; text: string; only?: number[]; writer?: Writer | null; env: { quietSpans(assetId: string): Promise<[number, number][] | null> } }): Promise<ChatProposal>;
    quietSpans(wave: { perSecond: number; min: number[]; max: number[] }, transcript?: Transcript): [number, number][];
  };
  insights: Pick<typeof import('@cut/insights'), 'InsightsStore' | 'previewImport' | 'parseRetention' | 'findDrops' | 'proposeAlternate' | 'planOutcome' | 'settleOutcome' | 'noteFrom' | 'assertMayApply' | 'creativeVersion' | 'KIND_LABEL'>;
  director: Pick<typeof import('@cut/director'), 'editNotes'>;
  renderer: { FONTS: { family: string; weight: number; italic: boolean; pkg: string; file: string }[]; RENDERER_VERSION: string };
}
export type ServiceName = keyof ServiceModules;
/** Tests replace whole packages, or single functions of them. */
export type ServiceOverrides = { [K in ServiceName]?: Partial<ServiceModules[K]> };

const PACKAGES: Record<ServiceName, { spec: string; does: string }> = {
  website: { spec: '@cut/website', does: 'The website studio' },
  footage: { spec: '@cut/footage', does: 'The footage studio' },
  combined: { spec: '@cut/combined', does: 'The studio that combines a website with footage' },
  film: { spec: '@cut/film', does: 'Making films' },
  research: { spec: '@cut/research', does: 'Research' },
  exporter: { spec: '@cut/export', does: 'Rendering' },
  media: { spec: '@cut/media', does: 'Reading media files' },
  speech: { spec: '@cut/speech', does: 'Speech and writing' },
  assist: { spec: '@cut/assist', does: 'Direction by chat' },
  insights: { spec: '@cut/insights', does: 'Learning from posts' },
  director: { spec: '@cut/director', does: 'Checking an edit' },
  renderer: { spec: '@cut/renderer', does: 'Drawing frames' },
};

export class Services {
  readonly #given: ServiceOverrides;
  readonly #loaded = new Map<ServiceName, Promise<Record<string, unknown>>>();
  readonly #reported = new Set<ServiceName>();
  readonly #log: (message: string, error?: unknown) => void;
  #writer?: Promise<Writer | null>;
  #narrator?: Promise<Narrator | null>;

  constructor(given: ServiceOverrides, log: (message: string, error?: unknown) => void) { this.#given = given; this.#log = log; }

  /** Loads a package and makes sure it has the parts asked for, so a gap shows up as one sentence instead of a crash later. */
  async use<K extends ServiceName, P extends keyof ServiceModules[K] & string>(name: K, ...parts: P[]): Promise<Pick<ServiceModules[K], P>> {
    const { spec, does } = PACKAGES[name];
    const given = this.#given[name] as Record<string, unknown> | undefined;
    const covered = given && parts.every((p) => p in given);
    let mod: Record<string, unknown> = given ?? {};
    if (!covered) {
      let load = this.#loaded.get(name);
      if (!load) { load = import(spec) as Promise<Record<string, unknown>>; this.#loaded.set(name, load); }
      try { mod = { ...(await load), ...given }; } catch (e) {
        this.#loaded.delete(name);
        if (!this.#reported.has(name)) this.#log(`Loading ${spec} failed.`, e); // once is enough; the health page asks again and again
        this.#reported.add(name);
        throw new UserError(`${does} could not be started.`, { status: 501, hint: `Run ./cut doctor in the CUT folder to check the installation. (${messageOf(e).split('\n')[0]})`, retryable: true, cause: e });
      }
    }
    const missing = parts.filter((p) => mod[p] === undefined);
    if (missing.length) throw new UserError(`${does} does not support this yet.`, { status: 501, hint: `${spec} has no ${missing.join(' or ')}.`, retryable: false });
    return mod as Pick<ServiceModules[K], P>;
  }

  /**
   * The writer this project may use, or null. A confidential project never gets one that sends its words to another computer.
   * Everything that hands project text to a writer has to ask here.
   */
  async writer(p: Pick<Project, 'brief'>): Promise<Writer | null> {
    const w = await this.writerSetUp();
    return w && (w.local || !p.brief.confidential) ? w : null;
  }
  /** The writer that is set up, whatever the project: to name it, never to give it words. Kept between jobs, because loading a model takes seconds. */
  async writerSetUp(): Promise<Writer | null> {
    this.#writer ??= this.use('speech', 'createWriter').then((s) => s.createWriter()).catch((e) => { this.#log('No writer is available; wording falls back to rules.', e); this.#writer = undefined; return null; });
    return this.#writer;
  }
  async narrator(): Promise<Narrator | null> {
    this.#narrator ??= this.use('speech', 'createNarrator').then((s) => s.createNarrator()).catch((e) => { this.#log('No narrator is available; cuts are led by captions.', e); this.#narrator = undefined; return null; });
    return this.#narrator;
  }
  /** After a model was installed, the next job should find it. */
  forgetVoices(): void { void this.#stopVoices(); }
  async #stopVoices(): Promise<void> {
    const running = [this.#writer, this.#narrator];
    this.#writer = this.#narrator = undefined;
    for (const p of running) {
      const s = (await p) as { close?(): unknown } | null | undefined;
      await Promise.resolve(s?.close?.()).catch((e) => this.#log('Stopping a speech service failed.', e));
    }
  }
  async close(): Promise<void> { await this.#stopVoices(); }
}
