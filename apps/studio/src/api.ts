/**
 * Typed client for the local server. Every route in docs/ARCHITECTURE.md has one function here, and nothing else in
 * the studio builds an /api URL by hand.
 */
import type { CheckpointChoices, LiveRecord, Suggestion } from '@cut/livekit';
import type {
  Asset, Brief, BrandKit, Capability, ChatProposal, ExportRecord, Health, Job, MakeRequest, PatchRequest, PatchResult, Project,
  ProjectPayload, ProjectSummary, Quality, RenderSettings, ResearchSnapshot, Transcript, VersionInfo, Word,
} from '@cut/core';

export class ApiFailure extends Error {
  /** 0 means the server did not answer at all. */
  readonly status: number;
  readonly hint?: string;
  /** Everything else the server said, such as `canAccept` when a relinked file is a different recording. */
  readonly data: Record<string, unknown>;
  constructor(status: number, message: string, hint?: string, data: Record<string, unknown> = {}) { super(message); this.name = 'ApiFailure'; this.status = status; this.hint = hint; this.data = data; }
  get offline(): boolean { return this.status === 0; }
}
export const OFFLINE_MESSAGE = 'CUT’s local server is not answering.';

type Body = object | FormData | undefined;
async function call<T>(method: string, path: string, body?: Body, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    const json = body !== undefined && !(body instanceof FormData);
    res = await fetch(path, { method, signal, headers: json ? { 'content-type': 'application/json' } : undefined, body: json ? JSON.stringify(body) : (body as FormData | undefined) });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw new ApiFailure(0, OFFLINE_MESSAGE, 'Start it again with ./cut in the CUT folder. This page reconnects by itself.');
  }
  const text = await res.text();
  let data: unknown;
  try { data = text ? JSON.parse(text) : undefined; } catch { data = undefined; }
  if (!res.ok) {
    const e = data as { error?: string; hint?: string } | undefined;
    // The dev proxy answers 5xx with no JSON when nothing is listening behind it.
    if (!e?.error && res.status >= 500) throw new ApiFailure(0, OFFLINE_MESSAGE);
    throw new ApiFailure(res.status, e?.error ?? `The server refused this (${res.status}).`, e?.hint, e as Record<string, unknown> | undefined);
  }
  return data as T;
}
const get = <T>(path: string, signal?: AbortSignal) => call<T>('GET', path, undefined, signal);
const post = <T>(path: string, body: Body = {}) => call<T>('POST', path, body);

const enc = encodeURIComponent;
const at = (id: string, rest = '') => `/api/projects/${enc(id)}${rest}`;
const query = (o: Record<string, string | number | undefined>) => {
  const q = Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${enc(String(v))}`).join('&');
  return q ? `?${q}` : '';
};

// ───────────── shapes the contract names but core does not type ─────────────

export interface BrowseEntry { name: string; path: string; kind: 'folder' | 'video' | 'audio' | 'image' | 'subtitle' | 'other'; size?: number; modifiedAt?: string }
export interface BrowseResult { path: string; parent: string | null; entries: BrowseEntry[]; roots?: { label: string; path: string }[] }
export interface ModelInfo { id: string; label: string; purpose?: string; bytes?: number; license?: string; state: 'ready' | 'missing' | 'downloading' | 'broken'; detail?: string; optional?: boolean }
export type ResearchAction =
  /** `newProjects` also decides for projects made from now on. */
  | { action: 'now'; newProjects?: boolean }
  | { action: 'freeze' | 'unfreeze' | 'off' }
  /** `screenshots` are full paths or data: addresses. */
  | { action: 'import'; urls?: string[]; notes?: string; csv?: string; screenshots?: string[]; platform?: string };

/** What CUT can direct from a website besides short cuts. Stills are pictures only. */
export type FilmKind = 'launch' | 'hero-loop' | 'teaser' | 'stills';
export interface FilmRequest { kind: FilmKind; size: { width: number; height: number }; targetSec?: [number, number]; look?: string; quality: Quality }
export interface VoiceInfo { id: string; label: string; lang: string; style?: string }
export interface VoiceList { /** Null when no narrator is installed. */ engine: string | null; local: boolean; voices: VoiceInfo[]; sample: string }
/** What a cut says, with the seconds at which it says it. `spoken` is false for words that are only on screen. */
export interface Script { lines: { id: string; text: string; spoken: boolean; from: number; to: number }[]; seconds: number }
export interface VoiceoverRequest { place: 'lines' | 'whole'; /** Second of the recording at which the film began to play. */ startsAt: number; original: 'keep' | 'lower' | 'off'; recorded: boolean }
export type Live = LiveRecord & { /** Address of the player. */ path: string };
export type LiveRequest = { sequenceId: string; publicDemo?: string; checkpoints?: (CheckpointChoices & { id?: string; frame?: number; label?: string; clipId?: string })[] };

export const api = {
  health: (signal?: AbortSignal) => get<Health>('/api/health', signal),
  events: () => new EventSource('/api/events'),
  /** Who suggests wording, and whether words leave this computer for it. */
  writer: () => get<Capability>('/api/setup/writer'),
  researchNewProjects: (newProjects: boolean) => post<Capability>('/api/setup/research', { newProjects }),

  projects: () => get<ProjectSummary[]>('/api/projects'),
  createProject: (name?: string) => post<ProjectPayload>('/api/projects', name ? { name } : {}),
  project: (id: string) => get<ProjectPayload>(at(id)),
  updateProject: (id: string, change: { name?: string; brief?: Partial<Brief>; brand?: Partial<BrandKit> }) => call<ProjectPayload>('PATCH', at(id), change),
  /** Moves the project to CUT's trash. `trashed` is the folder it went to; its name is what `restoreProject` needs. */
  deleteProject: (id: string) => call<{ trashed: string }>('DELETE', at(id)),
  restoreProject: (entry: string) => post<ProjectPayload>(`/api/trash/${enc(entry)}/restore`),
  duplicateProject: (id: string) => post<ProjectPayload>(at(id, '/duplicate')),
  patch: (id: string, change: PatchRequest) => post<PatchResult>(at(id, '/patch'), change),
  undo: (id: string) => post<ProjectPayload>(at(id, '/undo')),
  redo: (id: string) => post<ProjectPayload>(at(id, '/redo')),

  versions: (id: string) => get<VersionInfo[]>(at(id, '/versions')),
  saveVersion: (id: string, label: string) => post<VersionInfo>(at(id, '/versions'), { label }),
  version: (id: string, v: string) => get<{ project: Project }>(at(id, `/versions/${enc(v)}`)),
  restoreVersion: (id: string, v: string) => post<ProjectPayload>(at(id, `/versions/${enc(v)}/restore`)),

  /** Sites on this computer that CUT may change for this project. */
  demoSites: (id: string) => get<{ demoSites: string[] }>(at(id, '/demo-sites')),
  /** Taking the permission back answers only when no reading or filming works with it any more. `stopped` counts what was ended for that. */
  allowDemo: (id: string, url: string, allow: boolean) => call<{ demoSites: string[]; stopped: number }>('PUT', at(id, '/demo-sites'), { url, allow }),
  addSite: (id: string, url: string) => post<Job>(at(id, '/site'), { url }),
  recapture: (id: string, captureIds?: string[]) => post<Job>(at(id, '/recapture'), { captureIds }),
  /** Uses files where they are. */
  addPaths: (id: string, paths: string[]) => post<Job>(at(id, '/media'), { paths }),
  /** Copies files into the project. Browsers do not reveal where a dropped file lives, so this is the only way to accept a drop. */
  upload: (id: string, files: File[], o: UploadOptions = {}) => send<Job>(at(id, '/media'), files, o),
  /** Opens an exported `.cut` file as a new project. `missing` names the assets whose recordings are not on this computer. */
  openCut: (file: File, o: UploadOptions = {}) => send<ProjectPayload & { missing: string[] }>('/api/projects/open', [file], o),
  /** `accept` allows a different recording of the same kind; CUT refuses one otherwise. */
  relink: (id: string, assetId: string, path: string, accept = false) => post<Asset>(at(id, `/assets/${enc(assetId)}/relink`), { path, accept }),
  /** Studies a recording again where parts were left out before. */
  listen: (id: string, assetId: string) => post<Job>(at(id, `/assets/${enc(assetId)}/listen`)),
  /** Corrects words, or imports a subtitle file. Without a transcript yet, pass the asset's id instead. `problems` lists what was wrong with the file. */
  transcript: (id: string, transcriptId: string, change: { words: Word[] } | { import: { format: 'srt' | 'vtt' | 'txt' | 'json'; text: string } }) =>
    post<Transcript & { problems?: string[] }>(at(id, `/transcripts/${enc(transcriptId)}`), change),

  ideas: (id: string, refresh = false) => post<Job>(at(id, '/ideas'), { refresh }),
  make: (id: string, request: MakeRequest) => post<Job>(at(id, '/make'), request),
  /** What is worth a look in the edit as it is now, which can differ from the finished file. */
  editNotes: (id: string, cutId: string) => get<{ notes: string[] }>(at(id, `/cuts/${enc(cutId)}/checks`)),
  switchOpening: (id: string, cutId: string, variantId: string) => post<ProjectPayload>(at(id, `/cuts/${enc(cutId)}/opening`), { variantId }),
  renderOpenings: (id: string, cutId: string, quality: Quality, variantIds?: string[]) => post<Job>(at(id, `/cuts/${enc(cutId)}/openings/render`), { variantIds, quality }),
  render: (id: string, request: { sequenceId: string; cutId?: string; settings: RenderSettings }) => post<Job>(at(id, '/render'), request),
  exports: (id: string) => get<ExportRecord[]>(at(id, '/exports')),
  reveal: (id: string, exportId: string) => post<unknown>(at(id, `/exports/${enc(exportId)}/reveal`)),

  makeFilm: (id: string, request: FilmRequest) => post<Job>(at(id, '/films'), request),
  makeLongform: (id: string, request: object) => post<Job>(at(id, '/longform'), request),

  liveSuggestions: (id: string, sequenceId: string) => get<Suggestion[]>(at(id, `/live/suggestions${query({ sequenceId })}`)),
  makeLive: (id: string, request: LiveRequest) => post<Job>(at(id, '/live'), request),
  lives: (id: string) => get<Live[]>(at(id, '/live')),
  revealLive: (id: string, liveId: string) => post<{ path: string }>(at(id, `/live/${enc(liveId)}/reveal`)),
  removeLive: (id: string, liveId: string) => call<unknown>('DELETE', at(id, `/live/${enc(liveId)}`)),

  voices: () => get<VoiceList>('/api/voices'),
  script: (id: string, cutId: string) => get<Script>(at(id, `/cuts/${enc(cutId)}/script`)),
  voiceover: (id: string, cutId: string, file: Blob, name: string, o: VoiceoverRequest) => {
    const form = new FormData();
    for (const [k, v] of Object.entries({ place: o.place, startsAt: String(o.startsAt), original: o.original, recorded: o.recorded ? 'yes' : 'no' })) form.append(k, v);
    form.append('file', file, name);
    return call<Job>('POST', at(id, `/cuts/${enc(cutId)}/voiceover`), form);
  },
  /** Text read from a screenshot counts only after a person has checked it. */
  confirmScreenshot: (id: string, observationId: string, text: string) => post<ResearchSnapshot>(at(id, '/research/confirm'), { observationId, text }),
  discardScreenshot: (id: string, observationId: string) => post<ResearchSnapshot>(at(id, '/research/confirm'), { observationId, discard: true }),

  /** `only` proposes the same request again with some of its changes. Nothing is applied by either. */
  chat: (id: string, text: string, sequenceId: string, only?: number[]) => post<ChatProposal>(at(id, '/chat'), { text, sequenceId, only }),
  startResearch: (id: string, request: ResearchAction) => post<Job>(at(id, '/research'), request),
  research: (id: string) => get<ResearchSnapshot | null>(at(id, '/research')),

  jobs: (projectId?: string) => get<Job[]>(`/api/jobs${query({ project: projectId })}`),
  cancelJob: (id: string) => post<Job>(`/api/jobs/${enc(id)}/cancel`),
  pauseJob: (id: string) => post<Job>(`/api/jobs/${enc(id)}/pause`),
  resumeJob: (id: string) => post<Job>(`/api/jobs/${enc(id)}/resume`),

  browse: (path?: string) => get<BrowseResult>(`/api/browse${query({ path })}`),
  models: () => get<ModelInfo[]>('/api/setup/models'),
  downloadModel: (id: string) => post<Job>(`/api/setup/models/${enc(id)}`),
};

/** Addresses for <img>, <video>, <audio> and downloads. */
export const url = {
  still: (id: string, sequenceId: string, frame: number, width?: number, version?: string | number) => at(id, `/still${query({ seq: sequenceId, f: Math.round(frame), w: width, v: version })}`),
  mix: (id: string, sequenceId: string, music: 'full' | 'none' = 'full', version?: string | number) => at(id, `/mix${query({ seq: sequenceId, music, v: version })}`),
  assetFrame: (id: string, assetId: string, sec: number, width?: number) => at(id, `/assets/${enc(assetId)}/frame${query({ t: Number(sec.toFixed(3)), w: width })}`),
  original: (id: string, assetId: string) => at(id, `/assets/${enc(assetId)}/original`),
  /** `path` is project-relative, exactly as stored in the project. */
  file: (id: string, path: string) => at(id, `/files/${path.split('/').map(enc).join('/')}`),
  /** A campaign still at full size, drawn from the project as it is now. */
  campaignStill: (id: string, sequenceId: string, scale = 1) => at(id, `/films/stills/${enc(sequenceId)}${query({ scale: scale === 1 ? undefined : scale })}`),
  voiceSample: (voiceId: string) => `/api/voices/${enc(voiceId)}/sample`,
  font: (family: string, weight: number, italic = false) => `/fonts/${enc(family)}/${weight}/${italic ? 'italic' : 'normal'}`,
};

interface UploadOptions { onProgress?(sent: number, total: number): void; signal?: AbortSignal }
function send<T>(address: string, files: File[], o: UploadOptions): Promise<T> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    for (const f of files) form.append('files', f, f.name);
    const x = new XMLHttpRequest(); // fetch cannot report upload progress
    x.open('POST', address);
    x.responseType = 'text';
    x.upload.onprogress = (e) => { if (e.lengthComputable) o.onProgress?.(e.loaded, e.total); };
    x.onerror = () => reject(new ApiFailure(0, 'The copy stopped because CUT’s local server is not answering.'));
    x.onabort = () => reject(new DOMException('The copy was cancelled.', 'AbortError'));
    x.onload = () => {
      let data: any;
      try { data = JSON.parse(x.responseText); } catch { data = undefined; }
      if (x.status >= 200 && x.status < 300) resolve(data as T);
      else reject(new ApiFailure(x.status, data?.error ?? `The files could not be added (${x.status}).`, data?.hint));
    };
    o.signal?.addEventListener('abort', () => x.abort());
    x.send(form);
  });
}
