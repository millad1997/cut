/**
 * CUT Live: making live versions, and showing them. The player page comes from CUT's own build, never from the project folder,
 * because it runs with CUT's permissions; only its data comes from the project.
 */
import { spawn } from 'node:child_process';
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { LiveRecord } from '@cut/livekit';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { read, type App, type Params } from '../app.ts';
import { hintOf, messageOf, notFound, UserError } from '../errors.ts';
import { exists, insideFolder, readJson, sendFile } from '../files.ts';
import { livekit, type LiveInput } from '../pipelines/live.ts';
import { LIVE_CSP } from '../security.ts';

const DATA = /^(manifest\.json|poster\.webp|film\.(mp4|webm)|captions\.[A-Za-z0-9-]+\.vtt|states\/\d+\/[0-9a-f]+\.webp)$/;
const isLiveId = (s: string): boolean => /^live_[a-z0-9]{4,20}$/.test(s);

/** Errors made for people arrive from the package as plain errors with a hint. */
async function told<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) { if (e instanceof Error && e.name === 'LiveError') throw new UserError(messageOf(e), { status: 409, hint: hintOf(e), retryable: false }); throw e; }
}

export function liveRoutes(app: App, playerDir: string): void {
  const { http, store, jobs } = app;
  const ownPort = () => (http.server.address() as AddressInfo | null)?.port;
  const ports = () => { const p = ownPort(); return p ? [p] : []; };
  let demos: Promise<InstanceType<(typeof import('@cut/livekit'))['DemoHost']>> | undefined;
  const host = () => (demos ??= livekit().then((k) => new k.DemoHost(ports)));
  http.addHook('onClose', async () => { await (await demos?.catch(() => null))?.close(); });

  // ── making them ──
  const Body = async () => {
    const { CheckpointChoices } = await livekit();
    const Checkpoint = CheckpointChoices.extend({ id: z.string().max(80).optional(), frame: z.number().int().nonnegative().optional(), label: z.string().max(80).optional(), clipId: z.string().optional() }).refine((c) => c.id !== undefined || c.frame !== undefined, 'A checkpoint needs a frame, or the id of one that is already on the timeline.');
    return z.object({ sequenceId: z.string(), exportId: z.string().optional(), checkpoints: z.array(Checkpoint).max(12).optional(), publicDemo: z.url({ protocol: /^https?$/ }).optional() });
  };
  http.post<Params<'id'>>('/api/projects/:id/live', async (req) => told(async () => {
    const body = read(await Body(), req.body), { project } = await store.read(req.params.id), seq = project.sequences[body.sequenceId];
    if (!seq) throw notFound('That timeline');
    const { describeCheckpoint, demoUrl } = await livekit();
    // Say what is wrong now, not after minutes of rendering.
    for (const { id, frame, label: _l, ...c } of body.checkpoints ?? []) {
      const f = frame ?? seq.markers.find((m) => m.id === id && m.kind === 'checkpoint')?.frame;
      if (f === undefined) throw notFound('One of those checkpoints');
      describeCheckpoint(project, seq.id, f, c);
      if (c.url) demoUrl(c.url, ports());
    }
    return jobs.add({ task: 'live', kind: 'live', projectId: project.id, title: `Making ${seq.name} live`, input: { ...body, ownPorts: ports(), playerDir } satisfies LiveInput });
  }));
  http.get<Params<'id'> & { Querystring: { sequenceId?: string } }>('/api/projects/:id/live/suggestions', async (req) => told(async () => {
    const { project } = await store.read(req.params.id), { sequenceId } = read(z.object({ sequenceId: z.string() }), req.query);
    if (!project.sequences[sequenceId]) throw notFound('That timeline');
    return (await livekit()).suggestCheckpoints(project, sequenceId);
  }));
  http.get<Params<'id'>>('/api/projects/:id/live', async (req) => { const { dir } = await store.read(req.params.id); return (await recordsIn(dir)).map((r) => ({ ...r, path: `/live/${r.id}/` })); });
  http.post<Params<'id' | 'l'>>('/api/projects/:id/live/:l/reveal', async (req) => {
    const { dir } = await store.read(req.params.id), r = (await recordsIn(dir)).find((x) => x.id === req.params.l);
    if (!r) throw notFound('That live version');
    const folder = await insideFolder(dir, r.folder);
    spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', process.platform === 'darwin' ? ['-R', folder] : [folder], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
    return { path: folder };
  });

  http.delete<Params<'id' | 'l'>>('/api/projects/:id/live/:l', async (req) => {
    const { dir } = await store.read(req.params.id);
    if (!isLiveId(req.params.l) || !(await exists(join(dir, 'live', req.params.l)))) throw notFound('That live version');
    await rm(join(dir, 'live', req.params.l), { recursive: true, force: true });
    return { ok: true };
  });

  // ── showing them ──
  const known = new Map<string, string>();
  /** Live versions are found by looking for their folder, so a project that was copied here brings its own along. */
  const find = async (id: string): Promise<{ record: LiveRecord; dir: string }> => {
    if (!isLiveId(id)) throw notFound('That live film');
    for (const p of [known.get(id), ...(await store.ids())]) {
      const dir = p && store.dir(p);
      if (!dir || !(await exists(join(dir, 'live', id, 'live.json')))) continue;
      const { LiveRecord } = await livekit(), r = LiveRecord.safeParse(await readJson(join(dir, 'live', id, 'live.json')).catch(() => null));
      if (!r.success) throw new UserError('This live version is damaged. Make it again.', { status: 422, retryable: false });
      known.set(id, p!);
      return { record: r.data, dir };
    }
    throw notFound('That live film');
  };
  const playerAt = (req: FastifyRequest) => `http://${req.headers.host}`;

  http.get<Params<'id'>>('/live/:id(^live_[a-z0-9]+$)', (req, reply) => reply.redirect(`/live/${req.params.id}/`));
  http.route<{ Params: { id: string; '*'?: string } }>({
    method: ['GET', 'HEAD'], url: '/live/:id(^live_[a-z0-9]+$)/*',
    handler: async (req, reply): Promise<FastifyReply | unknown> => {
      const rel = req.params['*'] ?? '';
      if (rel.startsWith('assets/')) return sendFile(req, reply, await insideFolder(playerDir, rel), { cache: 'public, max-age=31536000, immutable' });
      const page = rel === '' || rel === 'index.html';
      // For somebody who follows an old link, the player says so in words; a program gets the error itself.
      const found = await find(req.params.id).catch((e: unknown) => { if (page) return null; throw e; });
      if (page) {
        if (!(await exists(join(playerDir, 'index.html')))) throw new UserError('The live player has not been built yet.', { status: 503, hint: 'Stop CUT, run npm run build in its folder, then start it again.' });
        // The browser itself keeps the frame on the demos of this film, wherever a page inside it tries to go.
        const frames = (found ? await (await host()).origins(found.record, playerAt(req)) : []).join(' ') || "'none'";
        reply.header('content-security-policy', LIVE_CSP.replace(/frame-src [^;]*/, `frame-src ${frames}`));
        return sendFile(req, reply, join(playerDir, 'index.html'), { cache: 'no-store' });
      }
      const { record, dir } = found!;
      if (rel === 'session.json') return (await host()).session(record, playerAt(req));
      if (!DATA.test(rel)) throw notFound('That file');
      return sendFile(req, reply, await insideFolder(await insideFolder(dir, record.folder), rel), rel.endsWith('.json') ? {} : { cache: 'private, max-age=3600' });
    },
  });

  async function recordsIn(dir: string): Promise<LiveRecord[]> {
    const { LiveRecord } = await livekit();
    const all = await Promise.all((await readdir(join(dir, 'live')).catch(() => [] as string[])).filter(isLiveId).map(async (id) => LiveRecord.safeParse(await readJson(join(dir, 'live', id, 'live.json')).catch(() => null))));
    return all.flatMap((r) => (r.success ? [r.data] : [])).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }
}
