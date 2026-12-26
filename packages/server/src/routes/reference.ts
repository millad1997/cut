/** Looks learned from reference videos: learning, keeping them for other projects, and styling a cut. */
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, realpath, rm, stat, unlink } from 'node:fs/promises';
import { extname, isAbsolute, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { newId, type Project } from '@cut/core';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { read, type App, type Params } from '../app.ts';
import { notFound, UserError } from '../errors.ts';
import { mediaKind, readJson, writeAtomic } from '../files.ts';
import { freeLabel, reference, savedLook, type LearnInput, type StyleInput } from '../pipelines/reference.ts';

const MOST = 3, LookId = /^look_[a-z0-9]{4,20}$/;
const Label = z.string().trim().max(80).optional();

export function referenceRoutes(app: App): void {
  const { http, store, jobs, home } = app, library = join(home, 'looks'), incoming = join(home, 'incoming');

  // ── learning ──
  http.post<Params<'id'>>('/api/projects/:id/references', async (req) => {
    await store.read(req.params.id);
    await sweep();
    const input = req.isMultipart() ? await receive(req) : await fromPaths(read(z.object({ paths: z.array(z.string().min(1)).min(1, 'Choose at least one reference video.').max(MOST, `Choose up to ${MOST} references.`), label: Label }), req.body));
    return jobs.add({ task: 'reference', kind: 'reference', projectId: req.params.id, title: `Learning a look from ${input.paths.length === 1 ? 'a reference' : `${input.paths.length} references`}`, input: { ...input } });
  });
  async function fromPaths(o: { paths: string[]; label?: string }): Promise<LearnInput> {
    const paths = await Promise.all([...new Set(o.paths)].map(async (p) => {
      if (/^https?:/i.test(p)) throw new UserError('CUT does not download videos from other sites.', { hint: 'Save the video yourself, if you are allowed to, and choose the file.', retryable: false });
      if (!isAbsolute(p)) throw new UserError('CUT needs the full path of a reference video.', { retryable: false });
      const real = await realpath(p).catch(() => { throw new UserError('That reference video does not exist any more.', { status: 404 }); });
      if (!(await stat(real)).isFile() || mediaKind(real) !== 'video') throw new UserError('A reference has to be a video file.', { status: 415, retryable: false });
      return real;
    }));
    return { paths, ...(o.label && { label: o.label }) };
  }
  /** Copies live outside the project under a number instead of their name, and only until they have been measured. */
  async function receive(req: FastifyRequest): Promise<LearnInput> {
    const temp = join(incoming, newId('ref')), paths: string[] = [];
    let label: string | undefined, refused = '';
    await mkdir(temp, { recursive: true });
    try {
      for await (const part of req.parts()) {
        if (part.type !== 'file') { if (part.fieldname === 'label' && typeof part.value === 'string') label = part.value.trim().slice(0, 80); continue; }
        if (mediaKind(part.filename) !== 'video') { refused = 'A reference has to be a video file.'; part.file.resume(); continue; }
        if (paths.length >= MOST) { refused = `Choose up to ${MOST} references.`; part.file.resume(); continue; }
        const file = join(temp, `${paths.length + 1}${extname(part.filename).toLowerCase().replace(/[^.a-z0-9]/g, '')}`);
        await pipeline(part.file, createWriteStream(file));
        paths.push(file);
      }
      if (refused || !paths.length) throw new UserError(refused || 'No video was received.', { status: refused ? 415 : 400, retryable: false });
      return { paths, temp, ...(label && { label }) };
    } catch (e) { await rm(temp, { recursive: true, force: true }); throw e; }
  }
  /** Copies whose job was cancelled before it began, or ended with the computer. */
  async function sweep(): Promise<void> {
    const alive = new Set(jobs.list().filter((j) => j.kind === 'reference' && !['done', 'failed', 'cancelled'].includes(j.state)).map((j) => j.input.temp));
    for (const d of await readdir(incoming).catch(() => [] as string[])) if (d.startsWith('ref_') && !alive.has(join(incoming, d))) await rm(join(incoming, d), { recursive: true, force: true });
  }
  void sweep().catch((e) => app.log('Old reference copies could not be removed.', e));

  // ── styling ──
  http.post<Params<'id' | 'l'>>('/api/projects/:id/looks/:l/apply', async (req) => {
    const body = read(z.object({ cutId: z.string(), replace: z.string().optional(), quality: z.enum(['draft', 'standard', 'high', 'max']).default('draft') }), req.body), { project } = await store.read(req.params.id), look = await savedLook(project, req.params.l), cut = project.cuts.find((c) => c.id === body.cutId);
    if (!cut) throw notFound('That cut');
    if (styledOf(project)[cut.id]) throw new UserError('This is already a styled copy. Choose the original it came from.', { status: 409, retryable: false });
    return jobs.add({ task: 'style', kind: 'reference', projectId: project.id, title: `Styling ${cut.name} as ${look.label}`, input: { cutId: cut.id, lookId: look.id, quality: body.quality, ...(body.replace && { replace: body.replace }) } satisfies StyleInput });
  });
  http.delete<Params<'id' | 'c'>>('/api/projects/:id/styled/:c', async (req) => {
    const { dropStyled } = await reference(), { project } = await store.read(req.params.id);
    if (!styledOf(project)[req.params.c]) throw notFound('That styled copy');
    await store.change(req.params.id, 'Remove styled copy', (d) => dropStyled(d, req.params.c), { origin: 'user' });
    return store.payload(req.params.id);
  });

  // ── looks for every project ──
  const fileOf = (id: string) => { if (!LookId.test(id)) throw notFound('That look'); return join(library, `${id}.json`); };
  const kept = async (id: string) => { const { learnedOf, resolveLook } = await reference(), raw = await readJson<{ label?: string }>(fileOf(id)), learned = learnedOf(raw); return raw && learned ? resolveLook({ id, label: String(raw.label ?? 'Learned look').slice(0, 80), learned }) : null; };
  http.get('/api/looks', async () => {
    const ids = (await readdir(library).catch(() => [] as string[])).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).filter((id) => LookId.test(id));
    return (await Promise.all(ids.map((id) => kept(id).catch((e) => { app.log(`The saved look ${id} could not be read.`, e); return null; })))).filter((l) => l !== null).sort((a, b) => a.label.localeCompare(b.label));
  });
  http.put<Params<'l'>>('/api/looks/:l', async (req) => {
    const { projectId } = read(z.object({ projectId: z.string() }), req.body), file = fileOf(req.params.l), look = await savedLook((await store.read(projectId)).project, req.params.l);
    await mkdir(library, { recursive: true });
    await writeAtomic(file, JSON.stringify(look));
    return look;
  });
  http.delete<Params<'l'>>('/api/looks/:l', async (req) => { await unlink(fileOf(req.params.l)).catch((e) => { throw e.code === 'ENOENT' ? notFound('That look') : e; }); return { removed: req.params.l }; });
  http.post<Params<'id'>>('/api/projects/:id/looks', async (req) => {
    const { from } = read(z.object({ from: z.string() }), req.body), look = await kept(from);
    if (!look) throw notFound('That look');
    await store.change(req.params.id, `Add the look ${look.label}`, (d) => { d.looks[look.id] ??= { ...look, label: freeLabel(d, look.label) }; }, { origin: 'user' });
    return store.payload(req.params.id);
  });
}
const styledOf = (p: Project): Record<string, unknown> => (p.settings.styled ?? {}) as Record<string, unknown>;
