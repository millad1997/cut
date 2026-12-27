/** Starting a film, and handing out its campaign stills. */
import { z } from 'zod';
import { read, type App, type Params } from '../app.ts';
import { limiter, pictureHash } from '../cache.ts';
import { notFound, UserError } from '../errors.ts';
import { sendFile, writeAtomic } from '../files.ts';
import { FILM_NAME, stillFile, stillMark, type FilmInput } from '../pipelines/film.ts';

const LENGTH = { launch: [20, 45], 'hero-loop': [6, 10], teaser: [8, 20], stills: [0, 0] } as const;
const Body = z.object({
  kind: z.enum(['launch', 'hero-loop', 'teaser', 'stills']),
  /** Up to 4K. The short side is 1080 or 2160 lines for the shapes the interface offers. */
  size: z.object({ width: z.number().int().min(320).max(3840), height: z.number().int().min(320).max(3840) }).default({ width: 1920, height: 1080 }).refine((s) => Math.max(s.width, s.height) / Math.min(s.width, s.height) <= 2.4, 'A film cannot be that narrow.'),
  targetSec: z.union([z.number().transform((n): [number, number] => [n - 1, n + 1]), z.tuple([z.number().positive(), z.number().positive()])]).optional(),
  look: z.string().max(80).optional(), quality: z.enum(['draft', 'standard', 'high', 'max']).default('standard'),
});

export function filmRoutes(app: App): void {
  const { http, store, jobs, services, cache } = app, drawing = limiter(1);

  http.post<Params<'id'>>('/api/projects/:id/films', async (req) => {
    const body = read(Body, req.body), { project } = await store.read(req.params.id);
    if (!project.sites.length || !Object.keys(project.captures).length) throw new UserError('A film is directed from a website, and this project has none yet.', { status: 409, hint: 'Paste an address first.' });
    const { kind, targetSec, ...rest } = body, [least, most] = LENGTH[kind];
    if (targetSec && kind !== 'stills' && (targetSec[0] > targetSec[1] || targetSec[1] < least || targetSec[0] > most)) throw new UserError(`A ${FILM_NAME[kind]} runs ${least} to ${most} seconds.`, { retryable: false });
    const input: FilmInput = { ...rest, kind, ...(targetSec && kind !== 'stills' && { targetSec: [Math.max(least, targetSec[0]), Math.min(most, targetSec[1])] }) };
    const same = jobs.list(project.id).find((j) => j.kind === 'film' && (j.state === 'queued' || j.state === 'running') && JSON.stringify(j.input) === JSON.stringify(input));
    const name = project.sites[0].productName || project.name;
    return same ?? jobs.add({ task: 'film', kind: 'film', projectId: project.id, title: `Making the ${FILM_NAME[kind]} for ${name}`, input: { ...input } });
  });

  /** One still at full size, drawn from the project as it is now, so a change made in the editor is in the download. */
  http.get<Params<'id' | 's'> & { Querystring: { scale?: string } }>('/api/projects/:id/films/stills/:s', async (req, reply) => {
    const { scale } = read(z.object({ scale: z.coerce.number().min(0.1).max(4).default(1) }), req.query), { project, dir } = await store.read(req.params.id), seq = project.sequences[req.params.s], mark = seq && stillMark(seq);
    if (!mark) throw notFound('That still');
    const { RENDERER_VERSION } = await services.use('renderer', 'RENDERER_VERSION'), width = Math.min(3840, Math.round(seq.width * scale)), key = `${pictureHash(project, seq.id)}-${RENDERER_VERSION}-${mark.frame}-${width}`;
    const file = await cache.file(dir, 'stills', `${key}.png`, { turn: drawing, wanted: () => !reply.raw.destroyed, make: async (to) => {
      const { renderStill } = await services.use('exporter', 'renderStill');
      await writeAtomic(to, await renderStill({ project, projectDir: dir, sequenceId: seq.id, frame: mark.frame, width, format: 'png' }));
    } });
    reply.header('content-disposition', `inline; filename="${stillFile({ label: mark.label, width, height: Math.round((seq.height * width) / seq.width) })}"`);
    return sendFile(req, reply, file, { etag: key, cache: 'no-cache' });
  });
}
