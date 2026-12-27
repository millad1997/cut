/** The permission to change a site. Only a person gives it, for one project and one address. See DemoSites in db.ts for where it is kept, and why. */
import type { Job } from '@cut/core';
import { z } from 'zod';
import { read, type App, type Params } from '../app.ts';
import { demoOrigin } from '../db.ts';
import { UserError } from '../errors.ts';

const STOP_WITHIN_MS = 15_000;

export function demoRoutes(app: App): void {
  const { http, store, jobs, events } = app;
  http.get<Params<'id'>>('/api/projects/:id/demo-sites', async (req) => { await store.read(req.params.id); return { demoSites: store.demos.list(req.params.id) }; });

  /** Answers a withdrawal only when nothing works with the permission any more, so that whoever reads the answer can rely on it. */
  http.put<Params<'id'>>('/api/projects/:id/demo-sites', async (req) => {
    const { id } = req.params, { url, allow } = read(z.object({ url: z.string().min(1).max(4000), allow: z.boolean() }), req.body), origin = demoOrigin(url);
    const { project } = await store.read(id);
    if (!origin) throw new UserError('Only a site on this computer or in your private network can be marked as a demo.', { status: 400, hint: 'Public sites are always only read. To show one working, run a copy of it on this computer.', retryable: false });
    if (allow) store.demos.allow(id, origin); else store.demos.forget(id, origin);
    const demoSites = store.demos.list(id), tell = () => events.emit({ type: 'demo-sites', projectId: id, demoSites });
    if (allow) { tell(); return { demoSites, stopped: 0 }; }

    const of = (address: unknown) => demoOrigin(String(address ?? '')) === origin;
    // Later steps of the same jobs only work with what was already read, so there is nothing to stop.
    const onSite = (j: Job, stage: string) => j.stages.find((s) => s.id === stage)?.state !== 'done';
    const busy = jobs.list(id).filter((j) => j.state === 'running' && ((j.kind === 'site' && of(j.input.url) && onSite(j, 'look'))
      || (j.kind === 'recapture' && onSite(j, 'film') && ((j.input.captureIds as string[] | undefined) ?? Object.keys(project.captures)).some((c) => of(project.captures[c]?.url)))));
    for (const j of busy) try { jobs.cancel(j.id); } catch { /* it ended by itself just now */ }
    let timer: NodeJS.Timeout | undefined;
    const ended = await Promise.race([Promise.all(busy.map((j) => jobs.settled(j.id))).then(() => true), new Promise<false>((r) => { timer = setTimeout(() => r(false), STOP_WITHIN_MS); })]);
    clearTimeout(timer);
    tell();
    if (!ended) throw new UserError(`CUT may no longer change ${new URL(origin).host}, but the work on it has not ended yet.`, { status: 503, hint: 'Look at the list of jobs, and cancel it there if it goes on.' });
    return { demoSites, stopped: busy.length };
  });
}
