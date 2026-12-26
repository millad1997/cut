/** Long recordings: the list of selects, the full-length master, angles, and translated subtitles. */
import { toSRT, toVTT, type Job, type Project } from '@cut/core';
import { z } from 'zod';
import { read, type App, type Params } from '../app.ts';
import { notFound, UserError } from '../errors.ts';
import { long, reading, told, writerFor, type AgainInput, type ShortsInput, type TaleInput } from '../pipelines/longform.ts';
import { plural } from '../pipelines/shared.ts';

const Quality = z.enum(['draft', 'standard', 'high', 'max']), Range = z.tuple([z.number().positive().max(7200), z.number().positive().max(7200)]).refine(([a, b]) => a < b, 'The longest length has to be longer than the shortest.');
const Size = z.object({ width: z.number().int().min(320).max(3840), height: z.number().int().min(320).max(3840) });

export function longformRoutes(app: App): void {
  const { http, store, jobs } = app;
  const underway = (projectId: string, task: string, input: object) => jobs.list(projectId).find((j) => (j.state === 'queued' || j.state === 'running') && j.input.task === task && JSON.stringify(j.input) === JSON.stringify({ task, ...input }));
  const start = (projectId: string, task: string, kind: Job['kind'], title: string, input: object): Job => underway(projectId, task, input) ?? jobs.add({ task, kind, projectId, title, input: { task, ...input } });
  const spoken = (p: Project) => Object.values(p.assets).filter((a) => a.origin === 'import' && a.transcriptId && p.transcripts[a.transcriptId]?.words.length);

  // ── a longer piece from several recordings ──
  http.post<Params<'id'>>('/api/projects/:id/longform', async (req) => {
    const b = read(z.object({ size: Size.default({ width: 1920, height: 1080 }), quality: Quality.default('draft'), targetSec: z.union([z.number().positive().max(7200).transform((n): [number, number] => [Math.round(n * 0.75), Math.round(n * 1.2)]), Range]).optional(), assetIds: z.array(z.string()).max(400).optional(), topic: z.string().trim().max(120).optional(), render: z.boolean().default(true) }), req.body), { project } = await store.read(req.params.id), talk = spoken(project);
    if (!talk.length && Object.values(project.assets).some((a) => a.meta.unheard)) throw new UserError('CUT could not listen to this footage, so there are no words to make a story from.', { status: 409, hint: 'Install what is missing in Setup, then choose “Listen again” on the recordings.' });
    if (!talk.length) throw new UserError('Nobody speaks in this footage yet, so there is no story to put in order.', { status: 409, hint: 'Add recordings with speech, or wait until CUT has listened to them.' });
    const own = b.assetIds?.length ? talk.filter((a) => b.assetIds!.includes(a.id)) : talk, seconds = own.reduce((n, a) => n + (a.audio?.durationSec ?? 0), 0);
    const targetSec = b.targetSec ?? ([Math.min(120, seconds * 0.4), Math.min(900, Math.max(60, seconds * 0.6))] as [number, number]), { render, size, quality, assetIds, topic } = b;
    return start(project.id, 'tale', 'film', 'Making a longer piece', { size, quality, targetSec, render, ...(assetIds?.length && { assetIds }), ...(topic && { topic }) } satisfies TaleInput);
  });

  // ── selects ──
  http.post<Params<'id'>>('/api/projects/:id/longform/selects', async (req) => {
    const b = read(z.object({ count: z.number().int().min(1).max(24).default(5), targetSec: Range.default([25, 60]), exclude: z.array(z.string().trim().min(1).max(80)).max(30).default([]), avoid: z.array(z.object({ assetId: z.string(), t0: z.number().nonnegative(), t1: z.number().positive() })).max(100).default([]), assetIds: z.array(z.string()).max(400).default([]), keepApproved: z.boolean().default(true) }), req.body), began = performance.now();
    const { project, read: r } = await reading(app, req.params.id), l = await long();
    if (!spoken(project).length) throw new UserError('There is no talk to choose from yet.', { status: 409, hint: 'Add a recording with speech, or wait until CUT has listened to it.' });
    const { keepApproved, ...request } = b, list = await told(() => l.findSelects(r, request, l.madeFrom(project)));
    await store.change(project.id, 'Find selects', (d) => {
      const f = l.editLongform(d), before = keepApproved ? (f.selects?.items ?? []).filter((s) => s.status === 'approved' && (!request.assetIds.length || request.assetIds.includes(s.assetId))) : [];
      // What was approved stays, with its nudged ends; the new list fills up around it.
      if (before.length) { const clash = (s: (typeof before)[number]) => before.some((x) => x.assetId === s.assetId && Math.min(x.t1, s.t1) - Math.max(x.t0, s.t0) > 0.5); const fresh = list.items.filter((s) => !clash(s)); list.bench = [...fresh.slice(Math.max(0, request.count - before.length)), ...list.bench.filter((s) => !clash(s))]; list.items = [...before.map((s) => ({ ...s })), ...fresh.slice(0, Math.max(0, request.count - before.length))]; }
      // Cuts that were made from the same passage earlier stay with it.
      const known = new Map([...(f.selects?.items ?? []), ...(f.selects?.bench ?? [])].map((s) => [s.id, s]));
      for (const s of [...list.items, ...list.bench]) { const k = known.get(s.id); if (k) s.cutIds = [...new Set([...s.cutIds, ...k.cutIds])]; }
      f.selects = list; l.syncFlags(d);
    }, { origin: 'user' });
    return { ...(await store.payload(project.id)), tookMs: Math.round(performance.now() - began) };
  });
  http.post<Params<'id'>>('/api/projects/:id/longform/shorts', async (req) => {
    const b = read(z.object({ selectIds: z.array(z.string()).min(1, 'Approve at least one select first.').max(24), platforms: z.array(z.enum(['tiktok', 'reels', 'shorts'])).min(1, 'Choose at least one platform.').max(3), quality: Quality.default('draft'), render: z.boolean().default(true) }), req.body), { project } = await store.read(req.params.id), l = await long(), q = l.longform(project).selects, ids = new Set([...(q?.items ?? []), ...(q?.bench ?? [])].map((s) => s.id));
    if (b.selectIds.some((id) => !ids.has(id))) throw notFound('One of those selects');
    return start(project.id, 'shorts', 'make', `Making ${plural(b.selectIds.length * b.platforms.length, 'cut')} from your selects`, b satisfies ShortsInput);
  });
  http.post<Params<'id' | 'c'>>('/api/projects/:id/longform/shorts/:c/again', async (req) => {
    const b = read(z.object({ quality: Quality.default('draft'), render: z.boolean().default(true), look: z.string().max(80).optional() }), req.body), { project } = await store.read(req.params.id), cut = project.cuts.find((c) => c.id === req.params.c);
    if (!cut) throw notFound('That cut');
    return start(project.id, 'again', 'make', `Making “${cut.name}” again`, { cutId: cut.id, quality: b.quality, render: b.render, ...(b.look && { look: b.look }) } satisfies AgainInput);
  });

  // ── the master ──
  http.post<Params<'id'>>('/api/projects/:id/longform/master', async (req) => {
    const b = read(z.object({ assetId: z.string().optional(), groupId: z.string().optional() }).refine((x) => x.assetId || x.groupId, 'Say which recording to open.'), req.body), { project, read: r } = await reading(app, req.params.id), l = await long(), group = b.groupId ? l.longform(project).groups[b.groupId] : undefined;
    if (b.groupId && !group) throw notFound('Those angles');
    const assetId = group?.soundId ?? b.assetId!, asset = project.assets[assetId];
    if (!asset) throw notFound('That recording');
    const old = l.mastersOf(project).find((m) => (group ? m.info.groupId === group.id : m.info.assetId === assetId && !m.info.groupId));
    if (old) return { ...(await store.payload(project.id)), sequenceId: old.sequence.id };
    const { made } = await told(async () => {
      const reel = r.reels.get(assetId), chapters = reel ? l.chaptersOf(reel.lines, reel.units, asset.audio?.durationSec ?? 0, r.scenes[assetId]) : [];
      const plan = group ? l.planAngles(project, group, chapters) : l.planMaster(asset, asset.transcriptId ? project.transcripts[asset.transcriptId] ?? null : null, chapters), id = plan.sequence.id, laughs = l.reactionsOf(r.material.analyses[assetId]);
      await store.change(project.id, group ? `Open ${plural(group.angles.length, 'angle')} as one master` : `Open “${asset.name}” as a master`, (d) => {
        l.insertMaster(d, plan, { shots: group ? 'The picture follows whoever talks, with the listener now and then.' : 'One picture all the way through.', sound: `The sound of “${asset.name}”.` });
        if (group) { l.editLongform(d).groups[group.id].masterId = id; l.replan(d, id, laughs); }
      }, { origin: 'user' });
      return { made: id };
    });
    // The master is there at once with titles in the speakers' own words. A writer may shorten them afterwards.
    void app.services.writer(project).then((w) => { if (w) jobs.add({ task: 'chapters', kind: 'make', projectId: project.id, title: 'Shortening the chapter titles', input: { task: 'chapters', sequenceId: made } }); }).catch(() => undefined);
    return { ...(await store.payload(project.id)), sequenceId: made };
  });
  http.post<Params<'id' | 's'>>('/api/projects/:id/longform/master/:s/cleanup', async (req) => {
    const { level } = read(z.object({ level: z.enum(['none', 'light', 'tight']) }), req.body), { project, read: r } = await reading(app, req.params.id), l = await long(), info = l.longform(project).masters[req.params.s];
    if (!info || !project.sequences[req.params.s]) throw notFound('That master');
    const reel = r.reels.get(info.assetId), plan = level !== 'none' && reel ? await told(() => l.planCleanup(reel, level, r.stories)) : [];
    if (level !== 'none' && !plan.length) throw new UserError('There is nothing to take out. The pauses are short and nobody hesitates.', { status: 409, retryable: false });
    let result: Awaited<ReturnType<typeof l.applyCleanup>> | undefined;
    await told(() => store.change(project.id, level === 'none' ? 'Put everything back' : `Clean up the master, ${level}`, (d) => {
      const before = l.longform(d).masters[req.params.s], byHand = l.cutByHand(d.sequences[req.params.s], before);
      result = l.applyCleanup(d, req.params.s, level, plan);
      // Angles are chosen again around the new joins, unless somebody has cut the picture by hand.
      if (before.groupId && !byHand) l.replan(d, req.params.s, l.reactionsOf(r.material.analyses[info.assetId]));
    }, { origin: 'user' }));
    return { ...(await store.payload(project.id)), cleanup: { removed: result!.removed, seconds: Math.round(result!.seconds * 10) / 10, kept: result!.kept.map((k) => ({ id: k.removal.id, why: k.why })) } };
  });

  // ── angles ──
  http.post<Params<'id'>>('/api/projects/:id/longform/angles', async (req) => {
    const { assetIds } = read(z.object({ assetIds: z.array(z.string()).max(40).optional() }), req.body), { project } = await store.read(req.params.id), heard = Object.values(project.assets).filter((a) => a.origin === 'import' && a.derived.audio && (!assetIds || assetIds.includes(a.id)));
    if (heard.length < 2) throw new UserError('Angles need at least two recordings with sound.', { status: 409, hint: 'Add the other camera’s file first.', retryable: false });
    return start(project.id, 'angles', 'media', `Comparing ${plural(heard.length, 'recording')}`, { ...(assetIds && { assetIds }) });
  });

  // ── translated subtitles ──
  http.get('/api/longform/languages', async () => { const l = await long(), w = await app.services.writerSetUp(); return { languages: l.LANGUAGES, writer: w ? { label: w.label, local: w.local } : null }; });
  http.post<Params<'id' | 's'>>('/api/projects/:id/longform/subtitles/:s/translate', async (req) => {
    const { lang } = read(z.object({ lang: z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/, 'Choose a language.') }), req.body), { project } = await store.read(req.params.id), seq = project.sequences[req.params.s], l = await long();
    if (!seq) throw notFound('That timeline');
    await writerFor(app, project);
    return start(project.id, 'translate', 'make', `Translating “${seq.name}” into ${l.languageLabel(lang)}`, { sequenceId: seq.id, lang });
  });
  http.post<Params<'id' | 's'>>('/api/projects/:id/longform/subtitles/:s/import', async (req) => {
    const b = read(z.object({ lang: z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/, 'Choose a language.'), text: z.string().min(1).max(8_000_000) }), req.body), { project } = await store.read(req.params.id), l = await long();
    if (!project.sequences[req.params.s]) throw notFound('That timeline');
    const r = await told(() => l.importTranslation(project, req.params.s, b.lang, b.text));
    await store.change(project.id, `Add ${l.languageLabel(b.lang)} subtitles`, (d) => { l.addTranslation(d, req.params.s, b.lang, r.lines, { from: 'file', engine: 'A file you imported', machine: false, at: new Date().toISOString(), check: r.check, reviewed: false }); }, { origin: 'user' });
    return { ...(await store.payload(project.id)), notes: r.notes, lines: r.lines.size, check: Object.keys(r.check).length };
  });
  http.get<Params<'id' | 's'> & { Querystring: { lang?: string; format?: string } }>('/api/projects/:id/longform/subtitles/:s', async (req, reply) => {
    const { lang, format } = read(z.object({ lang: z.string().max(16).optional(), format: z.enum(['srt', 'vtt', 'chapters']).default('srt') }), req.query), { project } = await store.read(req.params.id), seq = project.sequences[req.params.s], l = await long();
    if (!seq) throw notFound('That timeline');
    const name = seq.name.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 60) || 'subtitles', info = l.longform(project).masters[seq.id];
    if (format === 'chapters') { if (!info?.chapters.length) throw new UserError('This timeline has no chapters.', { status: 409 }); return reply.header('content-disposition', `attachment; filename="${name}-chapters.txt"`).type('text/plain; charset=utf-8').send(`${l.chapterText(seq, info)}\n`); }
    const { sequenceCues } = await import('@cut/core'), first = l.cuesOf(project, seq.id)[0]?.track.lang ?? 'en', cues = sequenceCues(project, seq.id, lang ?? first);
    if (!cues.length) throw new UserError('This timeline has no subtitles in that language.', { status: 409 });
    return reply.header('content-disposition', `attachment; filename="${name}.${lang ?? first}.${format}"`).type(`${format === 'vtt' ? 'text/vtt' : 'application/x-subrip'}; charset=utf-8`).send(format === 'vtt' ? toVTT(cues) : toSRT(cues));
  });
}
