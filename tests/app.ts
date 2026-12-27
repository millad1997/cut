/** Runs the real server in this process, with a throwaway home folder, and talks to it over HTTP like the studio does. */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { ExportRecord, Job, MakeRequest, Project, ProjectPayload } from '@cut/core';
import { createServer } from '@cut/server';

const run = promisify(execFile);
export const root = fileURLToPath(new URL('../', import.meta.url));
export const footage = join(root, '.cut-test/footage');

/** Generates test recordings once; they are not kept in the repository. */
export async function recording(name: 'repair' | 'marbles' | 'interview' | 'founder'): Promise<string[]> {
  const dir = join(footage, name);
  if (!existsSync(join(footage, `${name}.json`))) await run(process.execPath, [join(root, 'fixtures/footage/make.mjs'), name], { maxBuffer: 1e8 });
  return (await readdir(dir)).filter((f) => f.endsWith('.mp4')).sort().map((f) => join(dir, f));
}

export async function startApp(name: string, o: { keep?: boolean } = {}) {
  const home = join(root, '.cut-test/acceptance', name);
  if (!o.keep) await rm(home, { recursive: true, force: true });
  await mkdir(home, { recursive: true });
  const server = await createServer({ home, port: 0 }), base = await server.listen();
  const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const r = await fetch(`${base}/api/${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text}`);
    return (text ? JSON.parse(text) : undefined) as T;
  };
  const finish = async (job: Job): Promise<Job> => {
    await server.app.jobs.settled(job.id);
    const done = (await call<Job[]>('GET', 'jobs')).find((j) => j.id === job.id)!;
    if (done.state !== 'done') throw new Error(`${done.title}: ${done.state}. ${done.error?.message ?? ''} ${done.error?.hint ?? ''}`);
    return done;
  };
  return {
    home, base, call, finish, server,
    dir: (id: string) => join(home, 'projects', id),
    project: async (id: string): Promise<Project> => (await call<ProjectPayload>('GET', `projects/${id}`)).project,
    create: async (projectName: string): Promise<string> => (await call<ProjectPayload>('POST', 'projects', { name: projectName })).project.id,
    site: async (id: string, url: string) => finish(await call<Job>('POST', `projects/${id}/site`, { url })),
    media: async (id: string, paths: string[]) => finish(await call<Job>('POST', `projects/${id}/media`, { paths })),
    make: async (id: string, o: Partial<MakeRequest> = {}): Promise<ExportRecord[]> => {
      await finish(await call<Job>('POST', `projects/${id}/make`, { platforms: ['tiktok', 'reels', 'shorts'], quality: 'draft', ...o }));
      return call<ExportRecord[]>('GET', `projects/${id}/exports`);
    },
    exports: (id: string) => call<ExportRecord[]>('GET', `projects/${id}/exports`),
    close: () => server.close(),
  };
}
export type AppUnderTest = Awaited<ReturnType<typeof startApp>>;

// ───────── reading finished files ─────────

export async function ffprobe(file: string): Promise<{ width: number; height: number; fps: number; frames: number; video: number; audio: number; channels: number }> {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=codec_type,width,height,avg_frame_rate,nb_read_frames,duration,channels', '-of', 'json', file]);
  const s = (JSON.parse(stdout) as { streams: Record<string, string & number>[] }).streams, v = s.find((x) => x.codec_type === 'video')!, a = s.find((x) => x.codec_type === 'audio');
  const [n, d] = String(v.avg_frame_rate).split('/').map(Number);
  return { width: Number(v.width), height: Number(v.height), fps: n / d, frames: Number(v.nb_read_frames), video: Number(v.duration), audio: Number(a?.duration ?? 0), channels: Number(a?.channels ?? 0) };
}
/** Small grey frames from `from` seconds on, one byte per pixel. */
export async function grey(file: string, from: number, seconds: number, fps = 5): Promise<Buffer[]> {
  const { stdout } = await run('ffmpeg', ['-v', 'error', '-i', file, '-vf', `trim=${from}:${from + seconds},setpts=PTS-STARTPTS,fps=${fps},scale=90:160,format=gray`, '-f', 'rawvideo', '-'], { encoding: 'buffer', maxBuffer: 1e9 });
  return Array.from({ length: Math.floor(stdout.length / 14400) }, (_, i) => stdout.subarray(i * 14400, (i + 1) * 14400));
}
export async function sound(file: string, from: number, seconds: number): Promise<Float32Array> {
  const { stdout } = await run('ffmpeg', ['-v', 'error', '-i', file, '-af', `atrim=${from}:${from + seconds}`, '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'], { encoding: 'buffer', maxBuffer: 1e9 });
  return new Float32Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + stdout.length));
}
export const difference = (a: Buffer, b: Buffer): number => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };
export const level = (x: Float32Array): number => 20 * Math.log10(Math.sqrt(x.reduce((s, v) => s + v * v, 0) / Math.max(1, x.length)) + 1e-9);

/** Every word a viewer could read or hear, and everything offered for the post. */
export function wordsOf(p: Project, cutId?: string): string {
  const cuts = p.cuts.filter((c) => !cutId || c.id === cutId), out: string[] = [];
  const seen = new Set<string>();
  const read = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const s = p.sequences[id];
    for (const v of s.openings?.variants ?? []) read(v.sequenceId);
    for (const t of s.tracks) for (const c of t.clips) { if (c.kind === 'text' || c.kind === 'caption') out.push(c.text); if (c.kind === 'sequence') read(c.sequenceId); }
  };
  for (const c of cuts) { read(c.sequenceId); out.push(c.post.caption, c.post.title, ...c.post.searchPhrases.map((x) => x.phrase), c.promise?.text ?? ''); }
  for (const i of p.ideas.filter((x) => x.status !== 'rejected')) if (!cutId) out.push(i.title, i.hook, i.payoff, i.shareLine);
  return out.join('\n');
}
