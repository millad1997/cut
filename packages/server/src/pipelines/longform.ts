/**
 * Long recordings: cuts from approved selects, one cut made again under its approvals, one story from several recordings,
 * recordings of the same event put on one clock, and translated subtitles. What can be decided without listening again
 * happens in the routes and in the page itself; only work that takes a while is a job.
 */
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_RENDER, openProject, type CutPlan, type Destination, type Platform, type Project, type Quality, type StoryIdea } from '@cut/core';
import type { AngleGroup, Select } from '@cut/footage/long/index.ts';
import { UserError } from '../errors.ts';
import type { TaskContext, TaskSpec } from '../jobs.ts';
import { finishInLook } from './reference.ts';
import { errorText, plural, publishExport, renderProgress, studioContext, type Kit } from './shared.ts';

export type Long = typeof import('@cut/footage/long/index.ts');
export const long = (): Promise<Long> => import('@cut/footage/long/index.ts');
type Read = Awaited<ReturnType<Long['readFor']>>;

/** Errors made for people arrive from the package as plain errors. */
export async function told<T>(fn: () => T | Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) { if (e instanceof Error && e.constructor === Error) throw new UserError(e.message, { status: 409, retryable: false, cause: e }); throw e; }
}

const kept = new Map<string, { key: string; made: Promise<Read>; used: number }>();
/** What the analysis of a project says, read once and kept while somebody works with it. A hour of footage takes a moment to read, and every new length or topic starts here. */
export async function reading(kit: Kit, projectId: string): Promise<{ project: Project; dir: string; read: Read }> {
  const { project, dir } = await kit.store.read(projectId), files = await Promise.all(Object.values(project.assets).filter((a) => a.origin === 'import' && a.kind !== 'image').map(async (a) => { const s = await stat(join(dir, 'derived', a.id, 'analysis.json')).catch(() => null); return `${a.id}:${s?.mtimeMs ?? 0}:${a.transcriptId ?? ''}:${a.transcriptId ? wordsKey(project, a.transcriptId) : ''}`; }));
  const key = [...files, ...project.brief.exclude].join('|'), old = kept.get(projectId);
  if (old?.key === key) { old.used = Date.now(); return { project, dir, read: await old.made }; }
  const made = long().then((l) => l.readFor({ project, projectDir: dir }));
  kept.set(projectId, { key, made, used: Date.now() });
  made.catch(() => kept.delete(projectId));
  // Two projects at a time are plenty; an analysis of an hour is some tens of megabytes.
  for (const [id] of [...kept].sort((a, b) => b[1].used - a[1].used).slice(2)) kept.delete(id);
  return { project, dir, read: await made };
}
/** Changes when a word or a speaker was corrected, without reading a whole transcript letter by letter. */
function wordsKey(p: Project, id: string): string { const w = p.transcripts[id]?.words ?? []; let h = w.length; for (const x of w) { h = (Math.imul(h, 31) + x.text.length * 7 + x.text.charCodeAt(0) + (x.speaker?.length ?? 0) * 13 + (x.speaker?.charCodeAt(x.speaker.length - 1) ?? 0)) | 0; } return String(h); }

const PLACE: Record<Destination, string> = { tiktok: 'TikTok', reels: 'Reel', shorts: 'Short', web: 'Film', other: 'Cut' };

// ───────────────────────────── cuts from selects ─────────────────────────────

export interface ShortsInput { selectIds: string[]; platforms: Platform[]; quality: Quality; render: boolean }
interface Piece { selectId: string; destination: Platform; name: string; cutId?: string; rendered?: boolean }

function insertExcerpt(d: Project, plan: CutPlan & { idea: StoryIdea }, selectId: string, l: Long): void {
  for (const a of plan.assets) d.assets[a.id] ??= a;
  for (const e of plan.evidence ?? []) d.evidence[e.id] ??= e;
  for (const s of plan.sequences) { if (d.sequences[s.id]) throw new Error(`“${plan.cut.name}” reuses the id of an existing sequence.`); d.sequences[s.id] = s; }
  const old = d.ideas.findIndex((i) => i.id === plan.idea.id), idea: StoryIdea = { ...plan.idea, status: 'made' };
  if (old < 0) d.ideas.push(idea); else d.ideas[old] = idea;
  d.cuts.push(plan.cut);
  const s = [...(l.longform(d).selects?.items ?? []), ...(l.longform(d).selects?.bench ?? [])].find((x) => x.id === selectId);
  if (s) s.cutIds.push(plan.cut.id);
}
const selectOf = (p: Project, l: Long, id: string): Select => { const q = l.longform(p).selects, s = [...(q?.items ?? []), ...(q?.bench ?? [])].find((x) => x.id === id); if (!s) throw new UserError('One of these selects is no longer in the list.', { retryable: false }); return s; };

const shortsTask = (kit: Kit): TaskSpec => ({
  lane: 'render', resumable: true,
  async run(t) {
    const input = t.input as unknown as ShortsInput, l = await long(), first = await kit.store.read(t.projectId);
    const work: Piece[] = t.memo.work ? structuredClone(t.memo.work as Piece[]) : input.selectIds.flatMap((selectId) => input.platforms.map((destination) => ({ selectId, destination, name: `${PLACE[destination]}: ${selectOf(first.project, l, selectId).title}` })));
    // The page finds a cut's progress by these names: by number while it has no cut yet, by the cut after a restart.
    const names = new Map(work.map((w, i) => [w, { direct: `direct${i}`, render: w.cutId ? `render:${w.cutId}` : `render${i}` }])), id = (w: Piece) => names.get(w)!;
    t.stages(work.flatMap((w) => [...(w.cutId ? [] : [{ id: id(w).direct, label: `Directing ${w.name}`, weight: 2 }]), ...(w.rendered || !input.render ? [] : [{ id: id(w).render, label: `Rendering ${w.name}`, weight: 5 }])]));
    const save = () => { t.remember({ work }); t.result({ cutIds: work.filter((w) => w.cutId).map((w) => w.cutId!) }); }, failed: string[] = [];
    if (!t.memo.work) await kit.store.addVersion(t.projectId, `Before making ${plural(work.length, 'cut')} from selects`, true);
    save();
    let videos: Promise<void> = Promise.resolve();
    const render = async (w: Piece) => {
      const { exportKit } = await kit.services.use('exporter', 'exportKit'), { project, dir } = await kit.store.read(t.projectId), cut = project.cuts.find((c) => c.id === w.cutId);
      if (!cut) { t.skip(id(w).render, 'This cut was removed in the meantime'); return; }
      const record = await t.step(id(w).render, () => exportKit({ project, projectDir: dir, sequenceId: cut.sequenceId, cutId: cut.id, settings: { ...DEFAULT_RENDER, quality: input.quality }, signal: t.signal, onProgress: renderProgress(t, id(w).render) }));
      await publishExport(kit, t, record);
      w.rendered = true; save();
    };
    try {
      for (const w of work) {
        if (!w.cutId) try {
          await t.step(id(w).direct, async (onProgress) => {
            const ctx = await studioContext(kit, t, onProgress), { read } = await reading(kit, t.projectId), s = selectOf(ctx.project, l, w.selectId), request = l.longform(ctx.project).selects!.request;
            // A take that is already there keeps its place; this one gets the next number.
            let plan: Awaited<ReturnType<Long['directSelect']>>, variation = ctx.project.cuts.filter((c) => s.cutIds.includes(c.id) && c.destination === w.destination).length;
            do plan = await told(() => l.directSelect(ctx, s, { destination: w.destination, targetSec: request.targetSec, variation, ...(ctx.project.brief.look !== 'auto' && { look: ctx.project.brief.look }) }, read)); while (plan.sequences.some((x) => ctx.project.sequences[x.id]) && ++variation < 40);
            const done = { ...plan, ...(await finishInLook(kit, t, ctx.project, ctx.projectDir, plan)) }, trial = structuredClone(ctx.project);
            insertExcerpt(trial, done, s.id, l);
            openProject(JSON.parse(JSON.stringify(trial)));
            await kit.store.change(t.projectId, `Make ${w.name}`, (d) => insertExcerpt(d, done, s.id, l), { origin: 'director' });
            w.cutId = done.cut.id; save();
          });
        } catch (e) { if (t.signal.aborted) throw e; failed.push(`${w.name}: ${errorText(e, kit)}`); if (input.render) t.skip(id(w).render, 'It could not be directed'); continue; }
        if (input.render && !w.rendered) { videos = videos.then(() => render(w)).catch((e) => { if (t.signal.aborted) throw e; failed.push(`${w.name}: ${errorText(e, kit)}`); }); videos.catch(() => undefined); }
      }
    } finally { await videos.catch(() => undefined); }
    await videos;
    if (!work.some((w) => w.cutId)) throw new UserError(failed[0] ?? 'None of the cuts could be made.');
    for (const f of failed) t.warn(f);
  },
});

/** One excerpt made again. The parts somebody approved are compared afterwards, and a difference in one of them stops the change. */
export interface AgainInput { cutId: string; quality: Quality; render: boolean; look?: string }
const againTask = (kit: Kit): TaskSpec => ({
  lane: 'render', resumable: true,
  async run(t) {
    const input = t.input as unknown as AgainInput, l = await long();
    t.stages([...(t.memo.done ? [] : [{ id: 'direct', label: 'Making it again around what you approved', weight: 2 }]), ...(input.render ? [{ id: 'render0', label: 'Rendering', weight: 5 }] : [])]);
    if (!t.memo.done) await t.step('direct', async (onProgress) => {
      const ctx = await studioContext(kit, t, onProgress), { project } = ctx, cut = project.cuts.find((c) => c.id === input.cutId), seq = cut && project.sequences[cut.sequenceId], from = seq && l.sourceSpan(seq);
      if (!cut || !seq || !from) throw new UserError('This cut was not made from a select, so CUT cannot make it again here.', { retryable: false });
      const q = l.longform(project).selects, all = [...(q?.items ?? []), ...(q?.bench ?? [])], own = all.find((s) => s.cutIds.includes(cut.id)) ?? all.find((s) => s.assetId === from.assetId && Math.abs(s.t0 - from.t0) < 0.5), idea = project.ideas.find((i) => i.id === cut.ideaId);
      const s: Select = own ?? { id: 'sel_from', key: idea?.id ?? cut.id, assetId: from.assetId, t0: from.t0, t1: from.t1, found: [from.t0, from.t1], title: cut.name, opens: '', pays: '', why: [], cautions: [], strength: 0.7, status: 'approved', about: [], cutIds: [cut.id] };
      const takes = Number((project.settings.takes as Record<string, number> | undefined)?.[cut.id] ?? 0) + 1, r = await told(() => l.regenerate(ctx, cut.id, s, { targetSec: q?.request.targetSec ?? project.brief.targetSec, variation: takes, ...(input.look && { look: input.look }) }));
      const put = (d: Project) => {
        for (const id of r.gone) if (!r.sequences.some((x) => x.id === id)) delete d.sequences[id];
        for (const x of r.sequences) d.sequences[x.id] = x;
        for (const e of r.evidence) d.evidence[e.id] ??= e;
        const at = d.cuts.findIndex((c) => c.id === cut.id), old = d.ideas.findIndex((i) => i.id === r.idea.id);
        d.cuts[at] = { ...r.cut, ideaId: r.idea.id }; if (old < 0) d.ideas.push({ ...r.idea, status: 'made' });
        d.settings.takes = { ...((d.settings.takes as object | undefined) ?? {}), [cut.id]: takes };
        l.syncFlags(d);
      };
      const trial = structuredClone(project);
      put(trial);
      const after = openProject(JSON.parse(JSON.stringify(trial))), compared = l.compareExcerpt(project, after, seq.id);
      // Approved music under new edit points is the same piece, fitted to the new length.
      if (r.kept.includes('music') && l.sameMusic(project.sequences[seq.id], after.sequences[seq.id])) compared.music = 'same';
      const broken = r.kept.filter((k) => compared[k] === 'changed');
      if (broken.length) throw new UserError(`CUT stopped, because this would have changed something you approved: ${broken.map((k) => l.PART_NAME[k].toLowerCase()).join(', ')}.`, { retryable: false });
      await kit.store.addVersion(t.projectId, `Before making “${cut.name}” again`, true);
      await kit.store.change(t.projectId, `Make “${cut.name}” again`, put, { origin: 'user' });
      t.remember({ done: true });
      t.result({ cutIds: [cut.id], kept: r.kept, changed: r.changed, compared, summary: `${l.describeKept(r.kept)} ${r.changed.length ? `Different now: ${r.changed.join(', ')}.` : 'There was nothing else to change.'}` });
    });
    if (!input.render) return;
    const { exportKit } = await kit.services.use('exporter', 'exportKit'), { project, dir } = await kit.store.read(t.projectId), cut = project.cuts.find((c) => c.id === input.cutId);
    if (!cut) throw new UserError('This cut was removed before it could be rendered.', { retryable: false });
    await publishExport(kit, t, await t.step('render0', () => exportKit({ project, projectDir: dir, sequenceId: cut.sequenceId, cutId: cut.id, settings: { ...DEFAULT_RENDER, quality: input.quality }, signal: t.signal, onProgress: renderProgress(t, 'render0') })));
  },
});

// ───────────────────────────── one story from several recordings ─────────────────────────────

export interface TaleInput { size: { width: number; height: number }; quality: Quality; targetSec: [number, number]; assetIds?: string[]; topic?: string; render: boolean }
const taleTask = (kit: Kit): TaskSpec => ({
  lane: 'render', resumable: true,
  async run(t) {
    const input = t.input as unknown as TaleInput, l = await long();
    t.stages([...(t.memo.cutId ? [] : [{ id: 'plan', label: 'Finding the story across the recordings', weight: 2 }]), ...(input.render ? [{ id: 'render', label: 'Rendering', weight: 9 }] : [])]);
    const cutId = (t.memo.cutId as string | undefined) ?? await t.step('plan', async (onProgress) => {
      const ctx = await studioContext(kit, t, onProgress);
      let plan: Awaited<ReturnType<Long['directTale']>>, variation = 0;
      do plan = await told(() => l.directTale(ctx, { targetSec: input.targetSec, size: input.size, variation, ...(input.assetIds && { assetIds: input.assetIds }), ...(input.topic && { topic: input.topic }), ...(input.size.height > input.size.width && { destination: 'other' as const }) })); while (plan.sequences.some((s) => ctx.project.sequences[s.id]) && ++variation < 40);
      const { idea, tale } = plan, insert = (d: Project) => {
        for (const e of plan.evidence ?? []) d.evidence[e.id] ??= e;
        for (const s of plan.sequences) d.sequences[s.id] = { ...s, role: 'film' };
        const at = d.ideas.findIndex((i) => i.id === idea.id); if (at < 0) d.ideas.push({ ...idea, status: 'made' });
        d.cuts.push(plan.cut);
      }, trial = structuredClone(ctx.project);
      insert(trial); openProject(JSON.parse(JSON.stringify(trial)));
      await kit.store.addVersion(t.projectId, 'Before the longer piece', true);
      await kit.store.change(t.projectId, `Make “${plan.cut.name}”`, insert, { origin: 'director' });
      t.remember({ cutId: plan.cut.id });
      t.result({ cutIds: [plan.cut.id], story: tale.told.map((x) => ({ role: x.role, why: x.why, assetId: x.block.reel.asset.id, t0: x.block.lines[0].t0, t1: x.block.lines.at(-1)!.t1, quote: x.block.lines.map((q) => q.text).join(' ') })), order: tale.because });
      for (const n of tale.notes) t.warn(n);
      return plan.cut.id;
    });
    if (!input.render) return;
    const { exportKit } = await kit.services.use('exporter', 'exportKit'), { project, dir } = await kit.store.read(t.projectId), cut = project.cuts.find((c) => c.id === cutId);
    if (!cut) throw new UserError('This piece was removed before it could be rendered.', { retryable: false });
    await publishExport(kit, t, await t.step('render', () => exportKit({ project, projectDir: dir, sequenceId: cut.sequenceId, cutId, settings: { ...DEFAULT_RENDER, quality: input.quality }, signal: t.signal, onProgress: renderProgress(t, 'render') })));
  },
});

// ───────────────────────────── several angles ─────────────────────────────

const anglesTask = (kit: Kit): TaskSpec => ({
  lane: 'analysis', resumable: false,
  async run(t) {
    t.stages([{ id: 'sync', label: 'Comparing what the recordings heard' }]);
    await t.step('sync', async (onProgress) => {
      const l = await long(), { project, dir, read } = await reading(kit, t.projectId), r = await told(() => l.findGroups({ project, projectDir: dir, analyses: read.material.analyses, ...(t.input.assetIds ? { assetIds: t.input.assetIds as string[] } : {}), signal: t.signal, onProgress }));
      await kit.store.change(t.projectId, r.groups.length ? `Group ${plural(r.groups.length, 'event')} by sound` : 'Look for angles', (d) => { const f = l.editLongform(d); for (const g of r.groups) f.groups[g.id] = { ...g, ...(f.groups[g.id] && { overrides: f.groups[g.id].overrides, options: f.groups[g.id].options, masterId: f.groups[g.id].masterId }) } satisfies AngleGroup; }, { origin: 'user' });
      t.result({ groups: r.groups.map((g) => g.id), notes: r.notes });
      if (!r.groups.length) for (const n of r.notes) t.warn(n);
    });
  },
});

/** Shorter chapter titles from the writer. A title somebody typed is left alone, and so is one the writer could not base on what was said. */
const chaptersTask = (kit: Kit): TaskSpec => ({
  lane: 'light', resumable: false,
  async run(t) {
    const seqId = String(t.input.sequenceId), l = await long();
    t.stages([{ id: 'titles', label: 'Reading what each part is about' }]);
    await t.step('titles', async () => {
      const { project, read } = await reading(kit, t.projectId), info = l.longform(project).masters[seqId], reel = info && read.reels.get(info.assetId), writer = await writerFor(kit, project);
      if (!info?.chapters.length || !reel) return;
      const was = new Map(info.chapters.map((c) => [c.id, c.title])), named = await l.nameChapters(writer, info.chapters, reel.lines, t.signal);
      await kit.store.change(t.projectId, 'Shorten the chapter titles', (d) => { const m = l.editLongform(d).masters[seqId]; for (const c of m?.chapters ?? []) { const n = named.find((x) => x.id === c.id); if (n && c.title === was.get(c.id)) c.title = n.title; } l.syncFlags(d); }, { origin: 'user' });
    });
  },
});

// ───────────────────────────── translation ─────────────────────────────

const translateTask = (kit: Kit): TaskSpec => ({
  // An hour of subtitles takes a while on a small machine, so what is translated survives a pause.
  lane: 'analysis', resumable: true,
  async run(t) {
    const { sequenceId, lang } = t.input as { sequenceId: string; lang: string }, l = await long(), writer = await writerFor(kit, (await kit.store.read(t.projectId)).project);
    t.stages([{ id: 'translate', label: `Translating into ${l.languageLabel(lang)}` }]);
    await t.step('translate', async () => {
      const { project } = await kit.store.read(t.projectId), before = l.cuesOf(project, sequenceId).flatMap((x) => x.cues.map((c) => `${c.id}${c.text}`)).join();
      const r = await told(() => l.translateSequence(writer, project, sequenceId, lang, { signal: t.signal, have: t.memo.done as never, onProgress: (p, now) => { t.remember({ done: { lines: Object.fromEntries(now.lines), check: now.check, kept: now.kept } }); t.update('translate', { state: 'running', progress: p, detail: `${now.lines.size} lines` }); } }));
      if (r.kept.length === r.lines.size) throw new UserError('The writer returned nothing that could be used.', { hint: 'Export the subtitles as SRT, translate them elsewhere, and import the file here.' });
      const now = (await kit.store.read(t.projectId)).project;
      if (l.cuesOf(now, sequenceId).flatMap((x) => x.cues.map((c) => `${c.id}${c.text}`)).join() !== before) t.warn('The subtitles were changed while they were being translated. Lines that changed keep the old translation, or have none.');
      await kit.store.change(t.projectId, `Translate the subtitles into ${l.languageLabel(lang)}`, (d) => { l.addTranslation(d, sequenceId, lang, r.lines, { from: r.from, engine: r.engine, machine: true, at: new Date().toISOString(), check: r.check, reviewed: false }); }, { origin: 'user' });
      t.result({ cues: r.cues, check: Object.keys(r.check).length, kept: r.kept.length, engine: r.engine });
    });
  },
});
export async function writerFor(kit: Kit, p: Project) {
  const w = await kit.services.writerSetUp();
  if (!w) throw new UserError('No writer is installed, so CUT cannot translate by itself.', { status: 409, retryable: false, hint: 'Install one under Setup, or export the subtitles as SRT, translate them elsewhere, and import the file here.' });
  if (!w.local && p.brief.confidential) throw new UserError('This project is confidential, and the writer that is set up would send its words to another company.', { status: 409, retryable: false, hint: 'Use the writer on this computer, or import a translated SRT file.' });
  return w;
}

export const longformTasks = (kit: Kit): Record<string, TaskSpec> => ({ shorts: shortsTask(kit), again: againTask(kit), tale: taleTask(kit), angles: anglesTask(kit), translate: translateTask(kit), chapters: chaptersTask(kit) });
