import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rm, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { activateOpening, Brief, BrandKit, Word, type PatchRequest, type Project, type ProjectPayload, type Sentence, type Transcript } from '@cut/core';
import { z } from 'zod';
import { read, type App, type Params } from '../app.ts';
import { chosenFields } from '../brief.ts';
import { notFound, UserError } from '../errors.ts';
import { exists, safeName } from '../files.ts';
import { checkFiles, linkKnown, unprepared } from '../pipelines/relink.ts';
import type { Summaries } from '../summaries.ts';

const Name = z.string().trim().min(1, 'A name is needed.').max(200);
const ImmerPatch = z.object({ op: z.enum(['add', 'replace', 'remove']), path: z.array(z.union([z.string(), z.number().int()])).max(64), value: z.unknown().optional() });
const PatchBody = z.object({ id: z.string().regex(/^[\w-]{1,80}$/).optional(), baseRev: z.number().int(), label: z.string().max(200).default('Edit'), patches: z.array(ImmerPatch).min(1).max(20_000), inverse: z.array(ImmerPatch).default([]), origin: z.enum(['user', 'chat', 'insights']).default('user') });
const ProjectChange = z.object({ name: Name.optional(), brief: z.record(z.string(), z.unknown()).optional(), brand: z.record(z.string(), z.unknown()).optional() }).strict();

export function projectRoutes(app: App, summaries: Summaries): void {
  const { http, store } = app;
  const checked = new Map<string, number>();

  http.get('/api/projects', () => summaries.list());
  http.post('/api/projects', async (req) => {
    const { name } = read(z.object({ name: Name.optional() }), req.body);
    return store.create(name ?? 'Untitled', {}, (p) => { p.settings.research = app.prefs.get('research', 'off'); });
  });
  /** Opens an exported `.cut` file as a project of its own. */
  http.post('/api/projects/open', async (req) => {
    if (!req.isMultipart()) throw new UserError('Choose a .cut file to open.');
    const { readCutPackage } = await app.services.use('exporter', 'readCutPackage');
    const part = await req.file();
    if (!part) throw new UserError('Choose a .cut file to open.');
    const { bavail, bsize } = await statfs(app.home), room = bavail * bsize - 1024 ** 3, name = safeName(part.filename, 'project.cut').replace(/\.cut$/i, '');
    if (Number(req.headers['content-length'] ?? 0) * 2 > room) { part.file.resume(); throw new UserError('There is not enough free disk space to open this project.', { status: 507, hint: 'Free some space, then try again.' }); }
    const file = join(app.home, `.received-${randomUUID()}.cut`);
    try {
      await pipeline(part.file, createWriteStream(file));
      const payload = await store.adopt(async (dir) => {
        const { project } = await readCutPackage({ file, outDir: dir, room });
        project.name ||= name;
        project.settings.research = app.prefs.get('research', 'off');
        return project;
      });
      const { id } = payload.project, { missing } = await linkKnown(app, id), { project } = await store.read(id);
      const make = Object.values(project.assets).filter(unprepared).map((a) => a.id);
      if (make.length) app.jobs.add({ task: 'proxy', kind: 'proxy', projectId: id, title: `Preparing ${make.length === 1 ? project.assets[make[0]].name : `${make.length} files`}`, input: { assetIds: make } });
      return { ...await store.payload(id), missing };
    } finally { await rm(file, { force: true }); }
  });
  http.get<Params<'id'>>('/api/projects/:id', async (req) => {
    const { id } = req.params, opening = !store.isOpen(id);
    const payload = await store.payload(id);
    // Disks come and go while CUT is running, so this is looked at again whenever the project is loaded.
    if (Date.now() - (checked.get(id) ?? 0) > 10_000) {
      checked.set(id, Date.now());
      void checkFiles(app, id).catch((e) => app.log('Checking for missing files failed.', e));
    }
    if (opening) void app.cache.tidy(store.dir(id)).catch((e) => app.log('Tidying the cache failed.', e));
    return payload;
  });
  http.patch<Params<'id'>>('/api/projects/:id', async (req) => {
    const { name, brief, brand } = read(ProjectChange, req.body);
    const label = name && !brief && !brand ? 'Rename project' : brand && !brief ? 'Change brand' : 'Change brief';
    await store.change(req.params.id, label, (d) => {
      if (name) d.name = name;
      if (brief) {
        const next = Brief.parse({ ...d.brief, ...brief });
        const set = Object.keys(brief).filter((k) => k !== 'assumed');
        // What a person typed is no longer an assumption, and CUT will not replace it later.
        Object.assign(d.brief, next, { assumed: next.assumed.filter((k) => !set.includes(k)) });
        d.settings.briefChosen = [...new Set([...chosenFields(d), ...set])];
      }
      if (brand) d.brand = BrandKit.parse({ ...d.brand, ...brand });
    }, { origin: 'user' });
    return store.payload(req.params.id);
  });
  http.delete<Params<'id'>>('/api/projects/:id', async (req) => {
    if (!(await exists(store.dir(req.params.id)))) throw notFound('That project');
    await app.jobs.cancelProject(req.params.id);
    return { trashed: await store.moveToTrash(req.params.id) };
  });
  http.post<Params<'id'>>('/api/projects/:id/duplicate', (req) => store.duplicate(req.params.id));
  http.get('/api/trash', () => store.listTrash());
  http.post<Params<'entry'>>('/api/trash/:entry/restore', (req) => store.restoreFromTrash(req.params.entry));

  http.post<Params<'id'>>('/api/projects/:id/patch', (req) => store.patch(req.params.id, read(PatchBody, req.body) as PatchRequest));
  /** Steps through history. A step can put another recording behind an asset, whose working files may not exist any more. */
  const back = async (id: string, go: () => Promise<ProjectPayload>): Promise<ProjectPayload> => {
    const { project: before } = await store.read(id), now = await go();
    const other = Object.values(now.project.assets).filter((a) => a.file.scope === 'original' && before.assets[a.id] && before.assets[a.id].file.hash !== a.file.hash).map((a) => a.id);
    if (other.length) { checked.delete(id); app.jobs.add({ task: 'proxy', kind: 'proxy', projectId: id, title: `Preparing ${other.length === 1 ? now.project.assets[other[0]].name : `${other.length} files`}`, input: { assetIds: other } }); }
    return now;
  };
  http.post<Params<'id'>>('/api/projects/:id/undo', (req) => back(req.params.id, () => store.step(req.params.id, 'undo')));
  http.post<Params<'id'>>('/api/projects/:id/redo', (req) => back(req.params.id, () => store.step(req.params.id, 'redo')));

  http.get<Params<'id'>>('/api/projects/:id/versions', (req) => store.versions(req.params.id));
  http.post<Params<'id'>>('/api/projects/:id/versions', (req) => store.addVersion(req.params.id, read(z.object({ label: Name }), req.body).label, false));
  http.get<Params<'id' | 'v'>>('/api/projects/:id/versions/:v', async (req) => ({ project: await store.version(req.params.id, req.params.v) }));
  http.post<Params<'id' | 'v'>>('/api/projects/:id/versions/:v/restore', (req) => store.restore(req.params.id, req.params.v));

  http.post<Params<'id' | 'c'>>('/api/projects/:id/cuts/:c/opening', async (req) => {
    const { variantId } = read(z.object({ variantId: z.string() }), req.body);
    await store.change(req.params.id, 'Switch opening', (d) => {
      const cut = d.cuts.find((c) => c.id === req.params.c);
      if (!cut) throw notFound('That cut');
      if (!d.sequences[cut.sequenceId]?.openings?.variants.some((v) => v.id === variantId)) throw new UserError('That opening is not part of this cut.', { status: 404 });
      activateOpening(d, cut.sequenceId, variantId);
    }, { origin: 'user' });
    return store.payload(req.params.id);
  });
  http.get<Params<'id' | 'c'>>('/api/projects/:id/cuts/:c/checks', async (req) => {
    const { project } = await store.read(req.params.id), cut = project.cuts.find((c) => c.id === req.params.c);
    if (!cut) throw notFound('That cut');
    return { notes: (await app.services.use('director', 'editNotes')).editNotes(project, cut) };
  });

  const TranscriptBody = z.union([
    z.object({ words: z.array(Word).max(500_000) }).strict(),
    z.object({ import: z.object({ format: z.enum(['srt', 'vtt', 'txt', 'json']), text: z.string().min(1, 'The file is empty.') }) }).strict(),
  ]);
  http.post<Params<'id' | 't'>>('/api/projects/:id/transcripts/:t', async (req) => {
    const body = read(TranscriptBody, req.body), { id, t } = req.params;
    const { project } = await store.read(id);
    const known: Transcript | undefined = project.transcripts[t] ?? project.transcripts[project.assets[t]?.transcriptId ?? ''];
    if ('words' in body) {
      if (!known) throw notFound('That transcript');
      const next: Transcript = { ...known, words: body.words, sentences: sentencesOf(body.words, known.sentences) };
      await store.change(id, 'Correct transcript', (d) => { d.transcripts[known.id] = next; }, { origin: 'user' });
      return next;
    }
    // Without a speech model there is no transcript yet, so the address may name the recording instead.
    const asset = project.assets[known?.assetId ?? t];
    if (!asset) throw notFound('That recording');
    const { importTranscript } = await app.services.use('speech', 'importTranscript');
    const { transcript, problems } = importTranscript(body.import.text, body.import.format, asset.id, asset.video?.durationSec ?? asset.audio?.durationSec ?? 0);
    await store.change(id, `Import transcript for ${asset.name}`, (d: Project) => {
      if (known && known.id !== transcript.id) delete d.transcripts[known.id];
      d.transcripts[transcript.id] = transcript;
      d.assets[asset.id].transcriptId = transcript.id;
    }, { origin: 'user' });
    return { ...transcript, problems };
  });
}

/** Rebuilds sentences after words were corrected. Ids are kept where a sentence still starts at the same moment, because evidence quotes them. */
export function sentencesOf(words: Word[], old: Sentence[]): Sentence[] {
  const out: Sentence[] = [];
  let from = 0;
  words.forEach((w, i) => {
    const next = words[i + 1];
    const ends = !next || /[.!?…。！？]["'”’)]*$/.test(w.text) || next.t0 - w.t1 > 0.9 || next.speaker !== w.speaker;
    if (!ends) return;
    const first = words[from];
    const same = old.find((s) => Math.abs(s.t0 - first.t0) < 0.02 && !out.some((o) => o.id === s.id));
    out.push({ id: same?.id ?? `s${from}_${Math.round(first.t0 * 1000)}`, w0: from, w1: i + 1, t0: first.t0, t1: w.t1, text: words.slice(from, i + 1).map((x) => x.text).join(' '), ...(first.speaker && { speaker: first.speaker }) });
    from = i + 1;
  });
  return out;
}
