import { mkdirSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeSequence, makeTrack, newId, type Asset, type Capture, type Cut, type CutPlan, type Destination, type Evidence, type ExportRecord, type Job, type Project, type ProjectPayload, type StoryIdea, type Studio, type TextClip } from '@cut/core';
import { createServer, type CutServer, type ServerOptions, type ServiceOverrides } from '../src/index.ts';

const AREA = fileURLToPath(new URL('../../../.cut-test/server/', import.meta.url));
export async function tempHome(): Promise<string> { mkdirSync(AREA, { recursive: true }); return mkdtemp(join(AREA, 'home-')); }

export interface Harness {
  server: CutServer; home: string; logs: string[];
  call<T = any>(method: string, url: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; body: T; headers: Record<string, unknown>; raw: Buffer }>;
  project(id: string): Promise<ProjectPayload>;
  /** Waits until a job stops. */
  finish(job: Job): Promise<Job>;
  /** Closes the server cleanly and starts another one on the same folder. */
  restart(o?: Partial<ServerOptions>): Promise<void>;
  dispose(): Promise<void>;
}
export async function harness(o: ServerOptions = {}): Promise<Harness> {
  const home = o.home ?? (await tempHome()), logs: string[] = [];
  const make = (extra: Partial<ServerOptions> = {}) => createServer({ saveDelayMs: 20, log: (m, e) => logs.push(`${m} ${e ?? ''}`), ...o, ...extra, home });
  const h: Harness = {
    server: await make(), home, logs,
    async call(method, url, body, headers = {}) {
      const r = await h.server.http.inject({ method: method as 'GET', url, headers: { host: '127.0.0.1:4747', ...headers }, ...(body !== undefined && { payload: body as object }) });
      let parsed: unknown;
      try { parsed = JSON.parse(r.body); } catch { parsed = r.body; }
      return { status: r.statusCode, body: parsed as any, headers: r.headers, raw: r.rawPayload };
    },
    project: async (id) => (await h.call('GET', `/api/projects/${id}`)).body,
    finish: (job) => h.server.app.jobs.settled(job.id),
    async restart(extra) { await h.server.close(); h.server = await make(extra); },
    async dispose() { await h.server.close(); await rm(home, { recursive: true, force: true }); },
  };
  return h;
}

export const text = (id: string, start: number, duration: number, words = id): TextClip => ({
  id, kind: 'text', name: id, start, duration, locked: false, enabled: true, blend: 'normal', effects: [], text: words, maxWidth: 900, spans: [], role: 'body',
  style: { family: 'Inter', weight: 700, italic: false, size: 80, lineHeight: 1.1, tracking: 0, color: '#fff', align: 'center', uppercase: false },
  transform: { x: 540, y: 900, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 },
});
export const asset = (id: string, path: string, scope: 'original' | 'project' = 'original'): Asset => ({
  id, kind: 'video', name: id, origin: 'import', file: { path, scope, hash: `hash-${id}` }, derived: {}, offline: false, rights: { provenance: 'test', allowed: {} }, tags: [], testAsset: true, meta: {},
  video: { width: 640, height: 360, rotation: 0, durationSec: 10, fps: 30, vfr: false, startSec: 0, hdr: false, alpha: false },
});
export const evidence = (id: string, studio: 'website' | 'footage', source: Evidence['source'] = {}): Evidence => ({ id, studio, kind: 'visual', roles: [], claim: `Claim ${id}`, basis: 'observed', source, strength: 0.8, context: [], data: {} });
export const idea = (id: string, studio: StoryIdea['studio'], total: number, extra: Partial<StoryIdea> = {}): StoryIdea => ({
  id, studio, title: `Idea ${id}`, archetype: 'demonstration', hook: 'h', firstFrame: 'f', viewer: 'v', payoff: 'p', shareLine: 's', whyWatch: 'w', sourceNote: 'n', evidence: [], beats: [], score: { total, parts: {} }, evergreen: true, status: 'proposed', writer: 'rules', ...extra,
});
export const capture = (id: string, url = 'http://localhost:9/'): Capture => ({
  id, name: id, url, finalUrl: url, pageTitle: 't', capturedAt: '2026-01-01T00:00:00Z', viewport: { width: 390, height: 844, dpr: 3, mobile: true }, script: [], frames: [{ t: 0, file: `captures/${id}/0.png`, hash: id }],
  durationSec: 1, events: [], anchors: [], layers: [], fingerprint: { text: 'a', dom: 'b', style: 'c', resources: [] }, status: 'ok', issues: [],
});

/** A cut with a body and two openings that share a handoff at frame 30. */
export function plan(ideaId: string, destination: Destination, name = `${ideaId} for ${destination}`): CutPlan {
  const opening = (label: string) => makeSequence({ name: label, width: 1080, height: 1920, duration: 30, role: 'opening', tracks: [makeTrack('visual', 'Titles', [text(newId('clip'), 0, 30, label)])] });
  const a = opening('First'), b = opening('Second');
  const nested = { ...text(newId('clip'), 0, 30), kind: 'sequence' as const, sequenceId: a.id, sourceIn: 0, box: [1080, 1920] as [number, number] };
  const main = makeSequence({ name, width: 1080, height: 1920, duration: 120, tracks: [makeTrack('visual', 'Picture', [nested as never, text(newId('clip'), 30, 90, 'body')])] });
  main.openings = { handoff: 30, clipId: nested.id, active: 'a', variants: [{ id: 'a', label: 'First', hypothesis: '', sequenceId: a.id }, { id: 'b', label: 'Second', hypothesis: '', sequenceId: b.id }] };
  const cut: Cut = { id: newId('cut'), ideaId, destination, sequenceId: main.id, name, look: 'plain', direction: { opening: '', shots: '', sound: '', text: '', ending: '', voice: 'captions' }, post: { caption: '', title: '', searchPhrases: [], hashtags: [] }, covers: [], testPlan: [], warnings: [], approved: false, createdAt: new Date().toISOString() };
  return { cut, sequences: [main, a, b], assets: [] };
}

export const fakeStudio = (id: Studio['id'], ideas: StoryIdea[], direct: Studio['direct'] = async (_c, i, o) => plan(i.id, o.destination)): Studio => ({
  id, propose: async () => structuredClone(ideas), direct,
  pick: (_c, list) => list.slice(0, 3).map((i, n) => ({ ideaId: i.id, destination: (['tiktok', 'reels', 'shorts'] as const)[n], why: 'fits' })),
});

/** Stands in for the exporter: writes a small file and reports frames, stopping when told to. */
export function fakeExporter(o: { frameMs?: number; seen?: { sequenceId: string; quality: string; project: Project }[]; fail?: (sequenceId: string) => string | null } = {}): NonNullable<ServiceOverrides['exporter']> {
  return {
    exportKit: async (k) => {
      o.seen?.push({ sequenceId: k.sequenceId, quality: k.settings.quality, project: k.project });
      const total = 10;
      for (let frame = 1; frame <= total; frame++) {
        if (k.signal.aborted) throw Object.assign(new Error('Cancelled.'), { name: 'AbortError' });
        await new Promise((r) => setTimeout(r, o.frameMs ?? 1));
        k.onProgress({ frame, total, stage: 'Drawing', fps: 30 });
      }
      const why = o.fail?.(k.sequenceId);
      if (why) throw new Error(why);
      const id = newId('exp'), seq = k.project.sequences[k.sequenceId];
      mkdirSync(join(k.projectDir, 'exports', id), { recursive: true });
      await writeFile(join(k.projectDir, 'exports', id, 'cut.mp4'), 'video');
      return { id, projectId: k.project.id, sequenceId: k.sequenceId, cutId: k.cutId, name: seq.name, createdAt: new Date().toISOString(), file: `exports/${id}/cut.mp4`, bytes: 5, width: seq.width, height: seq.height, durationSec: 4, fps: 30, settings: k.settings, contentHash: 'x', encoder: 'fake', sidecars: [], qa: [] } satisfies ExportRecord;
    },
  };
}
export const quiet: ServiceOverrides = { speech: { createWriter: async () => null, createNarrator: async () => null } };
