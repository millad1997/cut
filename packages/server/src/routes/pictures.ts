/** Files, frames and sound for the browser. */
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { read, type App, type Params } from '../app.ts';
import { limiter, pictureHash } from '../cache.ts';
import { notFound, UserError } from '../errors.ts';
import { exists, insideFolder, mediaKind, sendFile, writeAtomic } from '../files.ts';

const Width = z.coerce.number().int().min(16).max(7680);
/** Content-addressed answers never change under one address plus tag, but the address alone does, so browsers must revalidate. */
const REVALIDATE = 'no-cache';

export function pictureRoutes(app: App): void {
  const { http, store, services, cache } = app;
  const drawing = limiter(2), mixing = limiter(1), decoding = limiter(2);
  const wanted = (reply: FastifyReply) => () => !reply.raw.destroyed;

  http.route<Params<'id'> & { Params: { '*': string } }>({ method: ['GET', 'HEAD'], url: '/api/projects/:id/files/*', handler: async (req, reply) => {
    const dir = store.dir(req.params.id);
    if (!(await exists(dir))) throw notFound('That project');
    return sendFile(req, reply, await insideFolder(dir, req.params['*']));
  } });

  http.route<Params<'id' | 'a'>>({ method: ['GET', 'HEAD'], url: '/api/projects/:id/assets/:a/original', handler: async (req, reply) => {
    const { asset, file } = await original(req.params.id, req.params.a);
    // A project file may come from someone else, so it must not be able to point this address at an arbitrary document.
    if (!mediaKind(file)) throw new UserError(`“${asset.name}” is not a media file.`, { status: 415 });
    return sendFile(req, reply, file);
  } });

  http.get<Params<'id' | 'a'>>('/api/projects/:id/assets/:a/frame', async (req, reply) => {
    const { t, w } = read(z.object({ t: z.coerce.number().min(0).default(0), w: Width.default(640) }), req.query);
    const { asset, file, dir } = await original(req.params.id, req.params.a);
    if (asset.kind === 'audio') throw new UserError(`“${asset.name}” has no picture.`, { status: 415 });
    const sec = asset.kind === 'image' ? 0 : Math.min(t, Math.max(0, (asset.video?.durationSec ?? t) - 0.001));
    const key = `${(asset.file.hash ?? asset.id).slice(0, 24)}-${Math.round(sec * 1000)}-${w}`;
    const at = await cache.file(dir, 'frames', `${key}.jpg`, { turn: decoding, wanted: wanted(reply), make: async (to) => {
      const { frameAt, ffmpeg } = await services.use('media', 'frameAt', 'ffmpeg');
      const jpeg = ['-frames:v', '1', '-q:v', '3', '-f', 'mjpeg', 'pipe:1'];
      const data = asset.kind === 'image'
        ? await ffmpeg(['-i', asset.derived.proxy ? join(dir, asset.derived.proxy) : file, '-vf', `scale='min(${w},iw)':-2`, ...jpeg], { capture: 'stdout' })
        : await ffmpeg(['-f', 'png_pipe', '-i', 'pipe:0', ...jpeg], { input: await frameAt(file, sec, { width: w }), capture: 'stdout' });
      await writeAtomic(to, data);
    } });
    return sendFile(req, reply, at, { etag: key, cache: REVALIDATE });
  });

  http.get<Params<'id'>>('/api/projects/:id/still', async (req, reply) => {
    const { seq, f, w } = read(z.object({ seq: z.string(), f: z.coerce.number().int().min(0).default(0), w: Width.optional() }), req.query);
    const { project, dir } = await sequence(req.params.id, seq);
    const frame = Math.min(f, project.sequences[seq].duration - 1);
    const { RENDERER_VERSION } = await services.use('renderer', 'RENDERER_VERSION');
    const key = `${pictureHash(project, seq)}-${RENDERER_VERSION}-${frame}-${w ?? 'full'}`;
    // At thumbnail size the light working copy holds more detail than is shown, and opens much faster.
    const fast = w !== undefined && w <= 540;
    if (req.headers['if-none-match'] === `"${key}"`) return reply.code(304).header('etag', `"${key}"`).send();
    const at = await cache.file(dir, 'stills', `${key}.jpg`, { turn: drawing, wanted: wanted(reply), make: async (to) => {
      const { renderStill } = await services.use('exporter', 'renderStill');
      await writeAtomic(to, await renderStill({ project, projectDir: dir, sequenceId: seq, frame, ...(w && { width: w }), ...(fast && { fast }), format: 'jpeg' }));
    } });
    return sendFile(req, reply, at, { etag: key, cache: REVALIDATE });
  });

  /** The exporter's own mix, so what is heard while editing is the file a render will use. */
  const mix = async (req: FastifyRequest<Params<'id'>>, reply: FastifyReply) => {
    const { seq, music } = read(z.object({ seq: z.string(), music: z.enum(['full', 'none']).default('full') }), req.query);
    const { project, dir } = await sequence(req.params.id, seq);
    const { mixHash, cachedMix } = await services.use('exporter', 'mixHash', 'cachedMix');
    const o = { project, projectDir: dir, sequenceId: seq, music }, key = mixHash(o);
    if (req.headers['if-none-match'] === `"${key}"`) return reply.code(304).header('etag', `"${key}"`).send();
    const file = await cache.once(`${dir}|${key}`, { turn: mixing, wanted: wanted(reply), make: async () => { await store.read(req.params.id); return (await cachedMix(o)).file; } });
    return sendFile(req, reply, file, { etag: key, cache: REVALIDATE, type: 'audio/wav' });
  };
  http.route<Params<'id'>>({ method: ['GET', 'HEAD'], url: '/api/projects/:id/mix', handler: mix });

  async function sequence(id: string, seq: string) {
    const r = await store.read(id);
    if (!r.project.sequences[seq]) throw notFound('That timeline');
    return r;
  }
  async function original(id: string, assetId: string) {
    const { project, dir } = await store.read(id);
    const asset = project.assets[assetId];
    if (!asset) throw notFound('That file');
    const file = asset.file.scope === 'project' ? await insideFolder(dir, asset.file.path) : asset.file.path;
    const s = await stat(file).catch(() => null), { size, mtimeMs } = asset.file;
    if (!s) throw new UserError(`“${asset.name}” is not where it used to be.`, { status: 404, hint: 'Reconnect its disk, or relink the file.' });
    // Another file may lie there by now; the working copy still shows the one the project was made from.
    const doubtful = asset.changed || (size !== undefined && mtimeMs !== undefined && (s.size !== size || s.mtimeMs !== mtimeMs));
    return { asset, file: doubtful && asset.derived.proxy ? join(dir, asset.derived.proxy) : file, dir };
  }
}
