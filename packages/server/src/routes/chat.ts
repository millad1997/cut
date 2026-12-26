/** Direction by chat. This route only proposes; the studio applies the change list through the ordinary patch route, so it can be undone. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { App, Params } from '../app.ts';
import { notFound, UserError } from '../errors.ts';

const Body = z.object({ text: z.string().trim().min(1).max(2000), sequenceId: z.string(), only: z.array(z.number().int().nonnegative()).max(20).optional() });

export function chatRoutes(app: App): void {
  app.http.post<Params<'id'>>('/api/projects/:id/chat', async (req) => {
    const body = Body.safeParse(req.body);
    if (!body.success) throw new UserError('Say what you would like changed.', { status: 400 });
    const { project, dir } = await app.store.read(req.params.id);
    if (!project.sequences[body.data.sequenceId]) throw notFound('That timeline');
    const { propose, quietSpans } = await app.services.use('assist', 'propose', 'quietSpans');
    const seen = new Map<string, [number, number][] | null>();
    return propose({
      project, ...body.data, writer: await app.services.writer(project),
      env: {
        async quietSpans(assetId) {
          if (seen.has(assetId)) return seen.get(assetId)!;
          const rel = project.assets[assetId]?.derived.waveform;
          let spans: [number, number][] | null = null;
          if (rel) try { spans = quietSpans(JSON.parse(await readFile(join(dir, rel), 'utf8')), Object.values(project.transcripts).find((t) => t.assetId === assetId)); } catch { /* unreadable waveform: the reply says CUT cannot tell */ }
          seen.set(assetId, spans);
          return spans;
        },
      },
    });
  });
}
