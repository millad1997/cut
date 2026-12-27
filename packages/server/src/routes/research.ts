/** The user's say over what CUT read in their screenshots. Until they confirm it, none of it counts. */
import { newId, type ResearchSnapshot } from '@cut/core';
import { z } from 'zod';
import { read, type App, type Params } from '../app.ts';
import { messageOf, UserError } from '../errors.ts';
import { loadResearch, saveResearch } from '../pipelines/shared.ts';

const Body = z.union([z.object({ observationId: z.string(), text: z.string().max(8000) }).strict(), z.object({ observationId: z.string(), discard: z.literal(true) }).strict()]);

export function researchRoutes(app: App): void {
  const { http, store, services } = app;
  http.post<Params<'id'>>('/api/projects/:id/research/confirm', async (req) => {
    const body = read(Body, req.body), { project, dir } = await store.read(req.params.id), known = await loadResearch(dir, project);
    if (!known) throw new UserError('There is no research in this project yet.', { status: 409, retryable: false });
    let next: ResearchSnapshot;
    if ('discard' in body) {
      if (known.frozen) throw new UserError('This research is frozen. Unfreeze it before changing it.', { status: 409, retryable: false });
      const observations = known.observations.filter((o) => !(o.id === body.observationId && o.sourceId === 'import-screenshot'));
      if (observations.length === known.observations.length) throw new UserError('That screenshot is not in this research.', { status: 404, retryable: false });
      next = { ...known, id: newId('res'), observations, sources: known.sources.filter((s) => s.id !== 'import-screenshot' || observations.some((o) => o.sourceId === s.id)) };
    } else {
      const { confirmScreenshot } = await services.use('research', 'confirmScreenshot');
      try { next = confirmScreenshot(known, body.observationId, body.text, { project }); } catch (e) { throw new UserError(messageOf(e), { status: 409, retryable: false, cause: e }); }
    }
    await saveResearch(app, project.id, next);
    return next;
  });
}
