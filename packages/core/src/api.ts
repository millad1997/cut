/** Types shared by the local server and the studio UI. Routes are listed in docs/ARCHITECTURE.md. */
import type { Patch } from './history.ts';
import type { Brief, Cut, Destination, Platform, Project } from './schema.ts';

export type JobKind = 'site' | 'media' | 'make' | 'opening' | 'render' | 'proxy' | 'research' | 'model' | 'reference' | 'film' | 'live' | 'recapture' | 'insight';
export type JobState = 'queued' | 'running' | 'paused' | 'done' | 'failed' | 'cancelled' | 'interrupted';
export interface JobStage { id: string; label: string; state: 'waiting' | 'running' | 'done' | 'skipped' | 'failed'; progress?: number; detail?: string }
export interface Job {
  id: string; projectId?: string; kind: JobKind; title: string; state: JobState;
  /** 0..1, measured from real work. Null while the amount of work is unknown. */
  progress: number | null; stages: JobStage[];
  createdAt: string; startedAt?: string; finishedAt?: string; etaSec?: number;
  error?: { message: string; hint?: string; retryable: boolean };
  result?: Record<string, unknown>; input: Record<string, unknown>; resumable: boolean;
}

export interface ProjectSummary { id: string; name: string; updatedAt: string; createdAt: string; studios: ('website' | 'footage')[]; thumb?: string; cuts: number; exports: number; durationSec?: number; offlineAssets: number }

export type Quality = 'draft' | 'standard' | 'high' | 'max';
export interface RenderSettings {
  quality: Quality; container: 'mp4' | 'webm' | 'gif' | 'png' | 'mov';
  /** Longest side is scaled from the sequence size; 1 = native. */
  scale: number; fps?: number; alpha: boolean;
  /** 'none' leaves out the music bus so the user can add an in-app track. */
  music: 'full' | 'none'; captions: 'burned' | 'none' | 'only'; encoder: 'auto' | 'software' | 'hardware'; stems: boolean;
  range?: [number, number];
}
export const DEFAULT_RENDER: RenderSettings = { quality: 'standard', container: 'mp4', scale: 1, alpha: false, music: 'full', captions: 'burned', encoder: 'auto', stems: false };

export interface QaCheck { id: string; label: string; status: 'pass' | 'warn' | 'fail' | 'not-run'; detail: string; frame?: number }
export interface ExportRecord {
  id: string; projectId: string; sequenceId: string; cutId?: string; destination?: Destination; name: string; createdAt: string;
  /** Project-relative. */
  file: string; bytes: number; width: number; height: number; durationSec: number; fps: number; settings: RenderSettings;
  /** Hash of the sequence and its dependencies when rendered, so the UI can say when an export is out of date. */
  contentHash: string; encoder: string; loudness?: { lufs: number; truePeak: number };
  sidecars: { kind: 'srt' | 'vtt' | 'cover' | 'first-frame' | 'clean-mix' | 'stems' | 'post' | 'sources' | 'plan' | 'cue-sheet' | 'project' | 'research'; file: string }[];
  qa: QaCheck[];
}

export interface MakeRequest {
  platforms: Platform[]; ideaIds?: string[]; count?: number; quality: Quality; matrix?: boolean; brief?: Partial<Brief>;
  /** Exactly these cuts, in one run. Takes the place of everything else that chooses. */
  pairs?: { ideaId: string; platform: Platform }[];
}
export interface PatchRequest {
  /** Names this edit. When it is sent again because the answer got lost, the server knows it and does not apply it twice. */
  id?: string;
  baseRev: number; label: string; patches: Patch[]; inverse: Patch[]; origin?: 'user' | 'chat' | 'insights';
}
/** `known`: the edit was already in the project, which may have moved on since, so the page has to load it. */
export interface PatchResult { rev: number; known?: true }
export interface ChatChange { id: string; /** Position in the request, for proposing again with only some of the changes. */ step?: number; summary: string; detail?: string; sequenceId: string; range?: [number, number]; patches: Patch[]; inverse: Patch[] }
export interface ChatProposal { id: string; request: string; understood: string; changes: ChatChange[]; skipped: { what: string; why: string; step?: number }[]; engine: string }

export interface Capability { id: string; label: string; status: 'ready' | 'missing' | 'optional' | 'blocked'; detail: string; local: boolean; fix?: { label: string; action: 'download' | 'command' | 'key'; value: string; bytes?: number } }
export interface Health { ok: true; version: string; platform: string; arch: string; dataDir: string; capabilities: Capability[] }

export type ServerEvent =
  | { type: 'job'; job: Job }
  | { type: 'project'; projectId: string; rev: number; origin: string; patches?: Patch[] }
  | { type: 'export'; projectId: string; export: ExportRecord }
  /** Which sites CUT may change for this project, after somebody changed that. */
  | { type: 'demo-sites'; projectId: string; demoSites: string[] }
  | { type: 'notice'; level: 'info' | 'warn' | 'error'; message: string; projectId?: string };

export interface ProjectPayload { project: Project; rev: number; canUndo: boolean; canRedo: boolean; undoLabel?: string; redoLabel?: string; recovered?: boolean }
export interface VersionInfo { id: string; label: string; createdAt: string; rev: number; auto: boolean; cuts: number }
export type CutCard = Cut & { exports: ExportRecord[] };
export interface ApiError { error: string; hint?: string }
