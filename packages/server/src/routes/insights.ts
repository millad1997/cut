/** Posts and what was learned from them. Everything is kept in one file beside the projects and never leaves this computer. */
import { join } from 'node:path';
import { Brief, Platform, type Project } from '@cut/core';
import type { CutLink, ImportOptions, InsightsState, InsightsStore, Outcome, Place, Post } from '@cut/insights';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { read, type App, type Params } from '../app.ts';
import { limiter, pictureHash } from '../cache.ts';
import { messageOf, notFound, UserError } from '../errors.ts';
import { sendFile, writeAtomic } from '../files.ts';
import { attachPost, levelsOf, makeAlternate, postedEdit } from '../pipelines/insights.ts';
import { plural } from '../pipelines/shared.ts';

const Goal = Brief.shape.goal;
const Text = z.string().max(24_000_000, 'This is larger than 20 MB. Export a shorter period and try again.');
const When = z.string().max(60).nullable();
const Defaults = z.object({
  platform: Platform, sponsorship: z.enum(['organic', 'paid', 'unknown']), trial: z.boolean().nullable(), audience: z.string().max(300).nullable(), durationSec: z.number().positive().nullable(),
  projectId: z.string().nullable(), brand: z.string().max(200).nullable(), cutId: z.string().nullable(), url: z.string().max(2000).nullable(), title: z.string().max(500).nullable(), uploadedAt: When, takenAt: z.string().max(60), postId: z.string(),
}).partial();
/** The same answers the preview was made with. The file is read again here, so nothing a browser claims to have read is trusted. */
const ImportBody = z.object({
  text: Text, name: z.string().min(1).max(300), format: z.enum(['auto', 'table', 'pairs', 'json']).optional(), mapping: z.record(z.string(), z.string().max(200)).optional(), defaults: Defaults.optional(),
  decimal: z.enum(['.', ',']).optional(), dateOrder: z.enum(['dmy', 'mdy']).optional(), percentAs: z.enum(['percent', 'fraction']).optional(), delimiter: z.string().max(1).optional(), timeZone: z.string().max(60).optional(),
});
const PostPatch = z.object({
  platform: Platform, url: z.string().max(2000).nullable(), externalId: z.string().max(120).nullable(), title: z.string().max(500).nullable(), brand: z.string().max(200).nullable(), audience: z.string().max(300).nullable(),
  durationSec: z.number().positive().nullable(), sponsorship: z.enum(['organic', 'paid', 'unknown']), trial: z.boolean().nullable(), uploadedAt: z.iso.datetime().nullable(), uploadedPrecision: z.enum(['time', 'day']).nullable(),
}).partial().strict();
const Posted = z.discriminatedUnion('from', [z.object({ from: z.literal('now'), variantId: z.string().optional() }), z.object({ from: z.literal('version'), id: z.string(), variantId: z.string().optional() }), z.object({ from: z.literal('export'), id: z.string() })]);
const CurveBody = z.object({ text: Text, name: z.string().min(1).max(300), durationSec: z.number().positive().nullable().optional(), takenAt: z.iso.datetime().nullable().optional(), views: z.number().nonnegative().nullable().optional(), xUnit: z.enum(['seconds', 'percent', 'ratio']).optional(), yUnit: z.enum(['percent', 'ratio']).optional() });
const Kind = z.enum(['payoff-forward', 'tighten-setup', 'swap-opening', 'hold-result', 'remove-beat']);
const PlaceBody = z.object({ projectId: z.string().nullable(), brand: z.string().nullable() });

/** The package explains refusals in sentences; they are the user's to read, not a fault to log. */
function told<T>(fn: () => T, status = 422): T {
  try { return fn(); } catch (e) { if (e instanceof Error && !(e instanceof TypeError || e instanceof RangeError || e instanceof ReferenceError || e instanceof z.ZodError) && !('code' in e)) throw new UserError(messageOf(e), { status, retryable: false }); throw e; }
}

export function insightsRoutes(app: App): void {
  const { http, store, jobs, services, prefs, cache } = app, file = join(app.home, 'playbook.sqlite'), drawing = limiter(2), measuring = limiter(1);
  let opened: Promise<InsightsStore> | undefined;
  /** Opened on first use, and tried again if it could not be. */
  const book = (): Promise<InsightsStore> => (opened ??= services.use('insights', 'InsightsStore').then(({ InsightsStore }) => told(() => new InsightsStore(file), 500)).catch((e) => { opened = undefined; throw e; }));
  http.addHook('onClose', async () => { (await opened?.catch(() => null))?.close(); });
  const postOf = (b: InsightsStore, id: string): Post => { const p = b.post(id); if (!p) throw notFound('That post'); return p; };

  // ── everything at once: it is a small file, and every view needs most of it ──
  http.get('/api/insights', async (): Promise<InsightsState> => {
    const b = await book(), records = b.records(), outcomes = b.outcomes(), notes = b.notes(), projects = new Map<string, Project | null>(), links: Record<string, CutLink> = {};
    for (const id of new Set([...records.map((r) => r.post.projectId), ...outcomes.map((o) => o.projectId), ...notes.map((n) => n.projectId)])) if (id) projects.set(id, await store.read(id).then((r) => r.project, () => null));
    for (const { post } of records) {
      if (!post.projectId || !post.cutId) continue;
      const p = projects.get(post.projectId), cut = p?.cuts.find((c) => c.id === post.cutId);
      links[post.id] = { projectId: post.projectId, projectName: p?.name ?? '', brand: p?.brand.name ?? '', cutId: post.cutId, cutName: cut?.name ?? post.title ?? '', sequenceId: cut?.sequenceId ?? post.creative?.sequenceId ?? '', ...(!p ? { gone: 'Its project was deleted.' } : !cut ? { gone: 'This cut is no longer in the project.' } : {}) };
    }
    const undone = (o: Outcome) => o.result === 'pending' && !!o.projectId && !projects.get(o.projectId)?.cuts.some((c) => c.id === o.cutId);
    return { records, links, projects: Object.fromEntries([...projects].flatMap(([id, p]) => (p ? [[id, p.name]] : []))), outcomes: outcomes.filter((o) => !undone(o)), notes, consents: b.consents(), imports: b.imports(), goal: prefs.get('insights.goal', 'reach'), file };
  });
  http.post('/api/insights/goal', async (req) => { const { goal } = read(z.object({ goal: Goal }), req.body); prefs.set('insights.goal', goal); return { goal }; });

  // ── numbers ──
  const options = (body: unknown) => read(ImportBody, body) as ImportOptions;
  http.post('/api/insights/preview', async (req) => { const { previewImport } = await services.use('insights', 'previewImport'), o = options(req.body); return told(() => previewImport(o)); });
  http.post('/api/insights/import', async (req) => { const { previewImport } = await services.use('insights', 'previewImport'), b = await book(), o = options(req.body); return told(() => b.commit(previewImport(o))); });

  http.post('/api/insights/posts', async (req) => {
    const body = read(PostPatch.extend({ platform: Platform }), req.body), b = await book();
    return told(() => b.savePost({ url: null, externalId: null, title: null, projectId: null, brand: null, cutId: null, durationSec: null, audience: null, sponsorship: 'unknown', uploadedAt: null, uploadedPrecision: null, trial: body.platform === 'reels' ? null : false, ...body }));
  });
  http.patch<Params<'p'>>('/api/insights/posts/:p', async (req) => { const b = await book(), patch = read(PostPatch, req.body); postOf(b, req.params.p); return told(() => b.editPost(req.params.p, patch)); });
  http.delete<Params<'p'>>('/api/insights/posts/:p', async (req) => { const b = await book(); postOf(b, req.params.p); b.deletePost(req.params.p); return { ok: true }; });
  http.delete<Params<'s'>>('/api/insights/readings/:s', async (req) => { (await book()).deleteReading(req.params.s); return { ok: true }; });

  // ── the cut a post used ──
  http.post<Params<'p'>>('/api/insights/posts/:p/attach', async (req) => {
    const body = read(z.object({ projectId: z.string(), cutId: z.string(), posted: Posted.default({ from: 'now' }) }), req.body), b = await book();
    return attachPost(app, b, postOf(b, req.params.p).id, body);
  });
  http.post<Params<'p'>>('/api/insights/posts/:p/detach', async (req) => { const b = await book(); return b.unlinkCut(postOf(b, req.params.p).id); });
  http.get<Params<'p'>>('/api/insights/posts/:p/posted', async (req) => { const { dir: _dir, ...posted } = await postedEdit(app, postOf(await book(), req.params.p)); return posted; });
  http.get<Params<'p'>>('/api/insights/posts/:p/still', async (req, reply) => {
    const { f, w } = read(z.object({ f: z.coerce.number().int().min(0).default(0), w: z.coerce.number().int().min(16).max(2160).default(360) }), req.query);
    const { project, cut, dir } = await postedEdit(app, postOf(await book(), req.params.p)), seq = project.sequences[cut.sequenceId], frame = Math.min(f, seq.duration - 1);
    const { RENDERER_VERSION } = await services.use('renderer', 'RENDERER_VERSION'), key = `${pictureHash(project, seq.id)}-${RENDERER_VERSION}-${frame}-${w}`;
    const at = await cache.file(dir, 'stills', `${key}.jpg`, { turn: drawing, wanted: () => !reply.raw.destroyed, make: async (to) => {
      const { renderStill } = await services.use('exporter', 'renderStill');
      await writeAtomic(to, await renderStill({ project, projectDir: dir, sequenceId: seq.id, frame, width: w, format: 'jpeg', ...(w <= 540 && { fast: true }) }));
    } });
    return sendFile(req, reply, at, { etag: key, cache: 'no-cache' });
  });

  // ── retention ──
  http.post<Params<'p'>>('/api/insights/posts/:p/curve', async (req) => {
    const o = read(CurveBody, req.body), b = await book(), post = postOf(b, req.params.p), { parseRetention } = await services.use('insights', 'parseRetention');
    const r = told(() => parseRetention({ ...o, durationSec: o.durationSec ?? post.durationSec, postId: post.id }));
    if (!r.ok) throw new UserError(r.reason, { status: 422, retryable: false, extra: { code: r.code, problems: r.problems } });
    return { curve: b.saveCurve(post.id, r.curve), problems: r.problems };
  });
  http.delete<Params<'c'>>('/api/insights/curves/:c', async (req) => { (await book()).deleteCurve(req.params.c); return { ok: true }; });
  http.get<Params<'id'>>('/api/projects/:id/insights/levels', async (req) => {
    const { seq, post } = read(z.object({ seq: z.string(), post: z.string().optional() }), req.query);
    const { project, dir } = post ? await postedEdit(app, postOf(await book(), post)) : await store.read(req.params.id);
    if (project.id !== req.params.id || !project.sequences[seq]) throw notFound('That timeline');
    return measuring(() => levelsOf(app, project, dir, seq));
  });

  // ── one change at a time ──
  http.post<Params<'id'>>('/api/projects/:id/insights/alternate', async (req) => {
    const body = read(z.object({ cutId: z.string(), kind: Kind, postId: z.string().optional(), curveId: z.string().optional(), dropId: z.string().optional(), variantId: z.string().optional(), noteId: z.string().optional() }), req.body);
    return makeAlternate(app, await book(), req.params.id, body);
  });
  http.post<Params<'id'>>('/api/projects/:id/insights/versions', async (req) => {
    const body = read(z.object({ cutIds: z.array(z.string()).min(1).max(4), quality: z.enum(['draft', 'standard', 'high', 'max']).default('draft') }), req.body), { project } = await store.read(req.params.id);
    if (body.cutIds.some((c) => !project.cuts.some((x) => x.id === c))) throw notFound('One of those cuts');
    const running = jobs.list(project.id).find((j) => j.kind === 'insight' && (j.state === 'queued' || j.state === 'running') && JSON.stringify(j.input) === JSON.stringify(body));
    return running ?? jobs.add({ task: 'versions', kind: 'insight', projectId: project.id, title: body.cutIds.length === 1 ? `Making “${project.cuts.find((c) => c.id === body.cutIds[0])!.name}”` : `Making ${plural(body.cutIds.length, 'version')} to compare`, input: body });
  });

  // ── playbook ──
  http.post<Params<'o'>>('/api/insights/outcomes/:o/settle', async (req) => {
    const { original, alternate, bucket } = read(z.object({ original: z.string(), alternate: z.string(), bucket: z.enum(['early', '24h', '7d', 'other']).default('7d') }), req.body), b = await book();
    const o = b.outcomes().find((x) => x.id === req.params.o), a = b.record(original), z2 = b.record(alternate);
    if (!o) throw notFound('That experiment');
    if (!a || !z2) throw notFound('One of those posts');
    const { settleOutcome, noteFrom } = await services.use('insights', 'settleOutcome', 'noteFrom'), outcome = b.saveOutcome(told(() => settleOutcome(o, a, z2, bucket)));
    // Checking again replaces what the earlier check taught.
    for (const n of b.notes()) if (n.evidence.outcomeIds.includes(outcome.id)) b.deleteNote(n.id);
    const note = noteFrom(outcome);
    return { outcome, note: note && b.saveNote(note) };
  });
  http.post('/api/insights/notes', async (req) => {
    const n = read(z.object({ text: z.string().trim().min(1, 'Write the lesson first.').max(1000), kind: Kind.nullable().default(null), scope: z.enum(['project', 'brand']), projectId: z.string().nullable(), brand: z.string().nullable() }), req.body);
    if (n.scope === 'brand' && !n.brand?.trim()) throw new UserError('Give the project a brand name first, so CUT knows where this lesson belongs.', { status: 409, retryable: false });
    return (await book()).saveNote({ ...n, status: 'hypothesis', evidence: { text: 'Written by you.', outcomeIds: [], postIds: [] }, createdAt: new Date().toISOString() });
  });
  http.patch<Params<'n'>>('/api/insights/notes/:n', async (req) => {
    const patch = read(z.object({ text: z.string().trim().min(1).max(1000), scope: z.enum(['project', 'brand']) }).partial(), req.body), b = await book(), n = b.notes().find((x) => x.id === req.params.n);
    if (!n) throw notFound('That lesson');
    if (patch.scope === 'brand' && !n.brand?.trim()) throw new UserError('This lesson came from a project without a brand name, so it stays with that project.', { status: 409, retryable: false });
    return b.saveNote({ ...n, ...patch });
  });
  http.delete<Params<'n'>>('/api/insights/notes/:n', async (req) => { (await book()).deleteNote(req.params.n); return { ok: true }; });
  http.post<Params<'n'>>('/api/insights/notes/:n/consent', async (req) => { const at = read(PlaceBody, req.body) as Place, b = await book(); if (!b.notes().some((n) => n.id === req.params.n)) throw notFound('That lesson'); return told(() => b.grantConsent(req.params.n, at), 409); });
  http.delete<Params<'n'>>('/api/insights/notes/:n/consent', async (req) => { (await book()).revokeConsent(req.params.n); return { ok: true }; });

  // ── the user's own copy ──
  http.get('/api/insights/export', async (_req: FastifyRequest, reply: FastifyReply) => {
    const data = (await book()).export();
    return reply.header('content-disposition', `attachment; filename="cut-playbook-${data.exportedAt.slice(0, 10)}.json"`).type('application/json; charset=utf-8').send(JSON.stringify(data, null, 1));
  });
  http.post('/api/insights/restore', async (req) => { const b = await book(); return told(() => b.restore(req.body)); });
  http.post('/api/insights/reset', async (req) => { read(z.object({ confirm: z.literal('erase', 'Confirm that everything should be erased.') }), req.body); (await book()).reset(); return { ok: true }; });
}
