/** Routes that start jobs, and the ones that watch and steer them. */
import { createWriteStream } from 'node:fs';
import { rename, rm, statfs, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Brief, DEFAULT_RENDER, Platform, type Job, type JobKind } from '@cut/core';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { read, type App, type Params } from '../app.ts';
import { notFound, UserError } from '../errors.ts';
import { claimName, mediaKind, safeName } from '../files.ts';
import { plural, studiosOf } from '../pipelines/shared.ts';
import { relink } from '../pipelines/relink.ts';
import { siteAddress } from '../pipelines/site.ts';

const Quality = z.enum(['draft', 'standard', 'high', 'max']);
const Settings = z.object({
  quality: Quality, container: z.enum(['mp4', 'webm', 'gif', 'png', 'mov']), scale: z.number().positive().max(4), fps: z.number().positive().max(120).optional(), alpha: z.boolean(),
  music: z.enum(['full', 'none']), captions: z.enum(['burned', 'none', 'only']), encoder: z.enum(['auto', 'software', 'hardware']), stems: z.boolean(),
  range: z.tuple([z.number().int().nonnegative(), z.number().int().positive()]).refine(([a, b]) => b > a, 'The range must end after it starts.').optional(),
}).partial();
const MakeBody = z.object({ platforms: z.array(Platform).min(1, 'Choose at least one platform.').default(['tiktok', 'reels', 'shorts']), ideaIds: z.array(z.string()).max(24).optional(), count: z.number().int().min(1).max(24).optional(), quality: Quality.default('draft'), matrix: z.boolean().optional(), pairs: z.array(z.object({ ideaId: z.string(), platform: Platform })).min(1).max(72).optional(), brief: z.record(z.string(), z.unknown()).optional() });
const ResearchBody = z.discriminatedUnion('action', [
  z.object({ action: z.literal('now'), newProjects: z.boolean().optional() }),
  ...(['freeze', 'unfreeze', 'off'] as const).map((a) => z.object({ action: z.literal(a) })) as [z.ZodObject<{ action: z.ZodLiteral<'off'> }>],
  z.object({ action: z.literal('import'), urls: z.array(z.string()).max(50).optional(), notes: z.string().max(200_000).optional(), csv: z.string().max(20_000_000).optional(), platform: z.string().optional(), /** Pictures of native insights: full paths, or data: addresses, which are saved in the project. */ screenshots: z.array(z.string()).max(12).optional() }),
]);

export function workRoutes(app: App): void {
  const { http, store, jobs } = app;
  const start = async (projectId: string, task: string, kind: JobKind, title: string, input: Record<string, unknown>): Promise<Job> => { await store.read(projectId); return jobs.add({ task, kind, title, projectId, input }); };
  /** Starting the same thing twice (a double click, two tabs) returns the job that is already on its way. */
  const underway = (projectId: string, kind: JobKind, same: (j: Job) => boolean) => jobs.list(projectId).find((j) => j.kind === kind && (j.state === 'queued' || j.state === 'running') && same(j));

  http.post<Params<'id'>>('/api/projects/:id/site', async (req) => {
    const url = siteAddress(read(z.object({ url: z.string().min(1, 'Paste a website address.').max(4000) }), req.body).url);
    return underway(req.params.id, 'site', (j) => j.input.url === url) ?? start(req.params.id, 'site', 'site', `Reading ${new URL(url).host}`, { url });
  });
  http.post<Params<'id'>>('/api/projects/:id/recapture', async (req) => {
    const { captureIds } = read(z.object({ captureIds: z.array(z.string()).optional() }), req.body);
    const { project } = await store.read(req.params.id);
    const unknown = captureIds?.find((c) => !project.captures[c]);
    if (unknown) throw notFound('One of those shots');
    if (!Object.keys(project.captures).length) throw new UserError('There are no website shots in this project.', { status: 409 });
    return start(req.params.id, 'recapture', 'recapture', `Refilming ${plural(captureIds?.length || Object.keys(project.captures).length, 'shot')}`, { ...(captureIds && { captureIds }) });
  });

  http.post<Params<'id'>>('/api/projects/:id/media', async (req) => {
    const { dir } = await store.read(req.params.id);
    const input = req.isMultipart() ? await receive(req, join(dir, 'media', 'uploads')) : read(z.object({ paths: z.array(z.string().min(1)).min(1, 'Choose at least one file or folder.').max(5000) }), req.body);
    return start(req.params.id, 'media', 'media', input.paths.length === 1 ? `Adding ${basename(input.paths[0])}` : `Adding ${plural(input.paths.length, 'item')}`, input);
  });
  /** Studies a recording again where parts were left out, for example because the speech models were not installed yet. */
  http.post<Params<'id' | 'a'>>('/api/projects/:id/assets/:a/listen', async (req) => {
    const { project, dir } = await store.read(req.params.id), a = project.assets[req.params.a];
    if (!a) throw notFound('That recording');
    return start(req.params.id, 'media', 'media', `Listening to ${a.name} again`, { paths: [a.file.scope === 'project' ? join(dir, a.file.path) : a.file.path], again: true });
  });
  http.post<Params<'id' | 'a'>>('/api/projects/:id/assets/:a/relink', async (req) => {
    const { path, accept } = read(z.object({ path: z.string().min(1), accept: z.boolean().default(false) }), req.body);
    const r = await relink(app, req.params.id, req.params.a, path, accept);
    if (r.rebuild.length) jobs.add({ task: 'proxy', kind: 'proxy', projectId: req.params.id, title: r.rebuild.length === 1 ? `Preparing ${r.asset.name}` : `Preparing ${plural(r.rebuild.length, 'file')}`, input: { assetIds: r.rebuild } });
    if (r.alsoFound.length) app.events.emit({ type: 'notice', level: 'info', projectId: req.params.id, message: `${plural(r.alsoFound.length, 'other missing file')} ${r.alsoFound.length === 1 ? 'was' : 'were'} in the same folder and ${r.alsoFound.length === 1 ? 'is' : 'are'} linked again too.` });
    return r.asset;
  });

  http.post<Params<'id'>>('/api/projects/:id/ideas', async (req) => {
    const { refresh } = read(z.object({ refresh: z.boolean().default(false) }), req.body);
    const { project } = await store.read(req.params.id);
    const studios = studiosOf(project);
    if (!studios.length) throw new UserError('There is nothing to make a story from yet.', { status: 409, hint: 'Add a website address or some footage first.' });
    // core has no job kind for ideas alone; it is the last step of an analysis, so it uses that studio's kind.
    return start(req.params.id, 'ideas', studios.includes('website') ? 'site' : 'media', 'Finding stories', { refresh, only: 'ideas' });
  });
  http.post<Params<'id'>>('/api/projects/:id/make', async (req) => {
    const { brief, ...request } = read(MakeBody, req.body);
    const { project } = await store.read(req.params.id);
    if (!studiosOf(project).length) throw new UserError('There is nothing to make a cut from yet.', { status: 409, hint: 'Add a website address or some footage first.' });
    if (brief && Object.keys(brief).length) await store.change(req.params.id, 'Change brief', (d) => { Object.assign(d.brief, Brief.parse({ ...d.brief, ...brief }), { assumed: d.brief.assumed.filter((k) => !(k in brief)) }); }, { origin: 'user' });
    return underway(req.params.id, 'make', (j) => JSON.stringify(j.input) === JSON.stringify(request)) ?? start(req.params.id, 'make', 'make', 'Making your cuts', request);
  });
  http.post<Params<'id' | 'c'>>('/api/projects/:id/cuts/:c/openings/render', async (req) => {
    const body = read(z.object({ variantIds: z.array(z.string()).optional(), quality: Quality.default('draft') }), req.body);
    const cut = (await store.read(req.params.id)).project.cuts.find((c) => c.id === req.params.c);
    if (!cut) throw notFound('That cut');
    return start(req.params.id, 'opening', 'opening', `Rendering openings of ${cut.name}`, { cutId: cut.id, ...body });
  });
  http.post<Params<'id'>>('/api/projects/:id/render', async (req) => {
    const { settings, sequenceId, cutId } = read(z.object({ sequenceId: z.string(), cutId: z.string().optional(), settings: Settings.default({}) }), req.body);
    const seq = (await store.read(req.params.id)).project.sequences[sequenceId];
    if (!seq) throw notFound('That timeline');
    return start(req.params.id, 'render', 'render', `Rendering ${seq.name}`, { sequenceId, ...(cutId && { cutId }), settings: { ...DEFAULT_RENDER, ...settings } });
  });
  http.post<Params<'id'>>('/api/projects/:id/research', async (req) => {
    const input = read(ResearchBody, req.body);
    const titles: Record<string, string> = { now: 'Researching', freeze: 'Freezing research', unfreeze: 'Unfreezing research', off: 'Turning research off', import: 'Reading your references' };
    const pictures = (input as { screenshots?: string[] }).screenshots;
    const saved = pictures && { screenshots: await saveScreenshots(join((await store.read(req.params.id)).dir, 'research', 'screenshots'), pictures) };
    return start(req.params.id, 'research', 'research', titles[input.action], { ...input, ...saved });
  });

  http.get<{ Querystring: { project?: string } }>('/api/jobs', (req) => Promise.resolve(jobs.list(req.query.project)));
  http.post<Params<'id'>>('/api/jobs/:id/cancel', (req) => Promise.resolve(jobs.cancel(req.params.id)));
  http.post<Params<'id'>>('/api/jobs/:id/pause', (req) => Promise.resolve(jobs.pause(req.params.id)));
  http.post<Params<'id'>>('/api/jobs/:id/resume', (req) => Promise.resolve(jobs.resume(req.params.id)));
  http.post<Params<'id'>>('/api/jobs/:id/retry', (req) => Promise.resolve(jobs.resume(req.params.id)));
}

const RESERVE = 1024 ** 3;
/** Streams uploaded files to disk as they arrive. If the upload breaks off, nothing half-copied is left behind. */
async function receive(req: FastifyRequest, folder: string): Promise<{ paths: string[]; refused?: string[] }> {
  const kept: string[] = [], refused: string[] = [];
  let current: string | null = null;
  try {
    const size = Number(req.headers['content-length'] ?? 0);
    for await (const part of req.parts()) {
      if (part.type !== 'file') continue;
      const name = safeName(part.filename, 'upload');
      if (!mediaKind(name)) { refused.push(name); part.file.resume(); continue; }
      const file = await claimName(folder, name);
      if (!kept.length) {
        const disk = await statfs(folder);
        if (size > disk.bavail * disk.bsize - RESERVE) { await rm(file, { force: true }); throw new UserError('There is not enough free disk space to copy these files into the project.', { status: 507, hint: 'Free some space, or add them with Browse, which uses them where they are.' }); }
      }
      current = `${file}.part`;
      kept.push(file);
      await pipeline(part.file, createWriteStream(current));
      await rename(current, file);
      current = null;
    }
  } catch (e) {
    await Promise.all([...kept, ...(current ? [current] : [])].map((f) => rm(f, { force: true })));
    throw e;
  }
  if (!kept.length) throw new UserError(refused.length ? `${refused[0]} is not a video, sound or picture file CUT knows.` : 'No files were received.', { status: refused.length ? 415 : 400 });
  return { paths: kept, ...(refused.length && { refused }) };
}

async function saveScreenshots(folder: string, list: string[]): Promise<string[]> {
  return Promise.all(list.map(async (x) => {
    const data = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=]+)$/.exec(x);
    if (data) { const file = await claimName(folder, `screenshot.${data[1]}`); await writeFile(file, Buffer.from(data[2], 'base64')); return file; }
    if (!isAbsolute(x) || mediaKind(x) !== 'image') throw new UserError('A screenshot must be a PNG, JPEG or WebP picture.');
    return x;
  }));
}
