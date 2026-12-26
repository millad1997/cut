/** What happened after posting: finding the edit that was posted, measuring its sound, and making a version with one thing changed. */
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { collectDeps, DEFAULT_RENDER, openProject, type Cut, type Project, type Quality } from '@cut/core';
import { Unzip, UnzipInflate } from 'fflate';
import type { AlternateKind, AlternateMade, InsightsStore, Levels, Post, PostedEdit, PostedFrom } from '@cut/insights';
import { notFound, UserError } from '../errors.ts';
import { insideFolder } from '../files.ts';
import type { TaskSpec } from '../jobs.ts';
import { withOpening } from './render.ts';
import { errorText, plural, publishExport, renderProgress, type Kit } from './shared.ts';

const PACKAGE_LIMIT = 256 * 1024 * 1024;
/** The project file is always the first thing in a .cut package, so the gigabytes of media behind it are never read. */
async function projectInPackage(file: string): Promise<Project> {
  const parts: Uint8Array[] = [], damaged = () => new UserError('The editable copy beside that video is damaged.', { status: 422, hint: 'Choose the cut as it is now, or a saved version.', retryable: false });
  let size = 0, done = false, problem: Error | null = null;
  const zip = new Unzip((f) => {
    if (f.name !== 'project.cut' || done) return;
    f.ondata = (e, chunk, last) => { if (e) problem = e; else { size += chunk.length; if (size > PACKAGE_LIMIT) problem = damaged(); else parts.push(chunk); done = last; } };
    f.start();
  });
  zip.register(UnzipInflate);
  for await (const chunk of createReadStream(file, { highWaterMark: 1 << 18 })) { try { zip.push(new Uint8Array(chunk as Buffer)); } catch { throw damaged(); } if (problem) throw problem; if (done) break; }
  if (!done) throw damaged();
  return openProject(JSON.parse(Buffer.concat(parts).toString('utf8')));
}
/** The project as it was when a file was exported, from the editable copy saved beside that file. */
async function exportedProject(kit: Kit, dir: string, exportId: string): Promise<Project> {
  const side = (await kit.exports.get(dir, exportId)).sidecars.find((s) => s.kind === 'project');
  if (!side) throw new UserError('That video was made without an editable copy, so CUT cannot tell exactly what is in it.', { status: 409, hint: 'Choose the cut as it is now, or a saved version.' });
  return projectInPackage(await insideFolder(dir, side.file));
}
const cutIn = (p: Project, cutId: string): Cut => { const c = p.cuts.find((x) => x.id === cutId); if (!c || !p.sequences[c.sequenceId]) throw notFound('That cut'); return c; };
/** With the opening that was used switched on. */
const asOpened = (p: Project, cut: Cut, variantId?: string | null): Project => (variantId && p.sequences[cut.sequenceId].openings && p.sequences[cut.sequenceId].openings!.active !== variantId ? withOpening(p, cut, variantId) : p);

/** Ties a post to the exact edit that went out, and keeps a named version of it so its frames can still be shown later. */
export async function attachPost(kit: Kit, book: InsightsStore, postId: string, o: { projectId: string; cutId: string; posted: PostedFrom }): Promise<Post> {
  const { project, dir, rev } = await kit.store.read(o.projectId), { posted: from } = o;
  if (!book.post(postId)) throw notFound('That post');
  if (from.from === 'export') { const p = await exportedProject(kit, dir, from.id); return book.linkCut(postId, p, cutIn(p, o.cutId), { kind: 'export', id: from.id }); }
  const source = from.from === 'version' ? await kit.store.version(o.projectId, from.id) : project, cut = cutIn(source, o.cutId);
  if (from.variantId && !source.sequences[cut.sequenceId].openings?.variants.some((v) => v.id === from.variantId)) throw notFound('That opening');
  let kept = from.from === 'version' ? from.id : (await kit.store.versions(o.projectId)).find((v) => v.rev === rev && !v.auto)?.id;
  kept ??= (await kit.store.addVersion(o.projectId, `Posted: ${cut.name}`, false)).id;
  return book.linkCut(postId, asOpened(source, cut, from.variantId), cut, { kind: 'version', id: kept });
}

/** The edit a post used. Prefers the project as it stands, and falls back to the copy kept when the post was attached. */
export async function postedEdit(kit: Kit, post: Post): Promise<PostedEdit & { dir: string }> {
  if (!post.projectId || !post.cutId || !post.creative) throw new UserError('This post is not attached to a cut.', { status: 409, hint: 'Attach it to see what was on screen at each moment.', retryable: false });
  const { creativeVersion } = await kit.services.use('insights', 'creativeVersion');
  const { project, dir } = await kit.store.read(post.projectId).catch((e) => { if (e instanceof UserError && e.status === 404) throw new UserError('The project this post came from is no longer here.', { status: 404, hint: 'If you deleted it, restore it from the trash.', retryable: false }); throw e; });
  const { hash, kept, openingVariantId } = post.creative, same = (p: Project, c: Cut) => creativeVersion(p, c.sequenceId).hash === hash;
  const now = project.cuts.find((c) => c.id === post.cutId);
  if (now && project.sequences[now.sequenceId]) {
    if (same(project, now)) return { project, cut: now, current: true, dir };
    // Only another opening is switched on. That is still the same cut.
    if (openingVariantId && project.sequences[now.sequenceId].openings?.variants.some((v) => v.id === openingVariantId)) { const p = asOpened(project, now, openingVariantId); if (same(p, now)) return { project: p, cut: now, current: false, dir }; }
  }
  const old = kept ? await (kept.kind === 'version' ? kit.store.version(post.projectId, kept.id) : exportedProject(kit, dir, kept.id)).catch(() => null) : null;
  if (old) { const cut = cutIn(old, post.cutId), p = asOpened(old, cut, openingVariantId); if (same(p, cut)) return { project: p, cut, current: false, dir }; }
  throw new UserError(now ? 'This cut has changed since it was posted, and no copy of the posted edit is left.' : 'This cut is no longer in the project, and no copy of the posted edit is left.', { status: 409, hint: 'Attach the post again to the version that went out.', retryable: false });
}

const measured = new Map<string, Levels>();
/** Loudness along the finished mix, for saying how loud one moment is against the rest. */
export async function levelsOf(kit: Kit, project: Project, dir: string, sequenceId: string): Promise<Levels> {
  const { mixHash, cachedMix } = await kit.services.use('exporter', 'mixHash', 'cachedMix'), o = { project, projectDir: dir, sequenceId, music: 'full' as const }, key = mixHash(o), known = measured.get(key);
  if (known) return known;
  const { file } = await cachedMix(o), { decodeWav } = await import('@cut/audio'), { Meter } = await import('@cut/audio/loudness.ts');
  // ITU-R BS.1770: power of the weighted signal to loudness.
  const lufs = (z: number) => Math.round(Math.max(-70, z > 0 ? -0.691 + 10 * Math.log10(z) : -70) * 10) / 10;
  const pcm = decodeWav(await readFile(file)), meter = new Meter(pcm.channels.length, pcm.sampleRate, true);
  meter.push(pcm.channels);
  meter.finish();
  const levels: Levels = { stepSec: 0.1, windowSec: 0.4, lufs: Array.from(meter.blocks(), lufs), overall: Math.max(-70, Math.round(meter.integrated() * 10) / 10) };
  if (measured.size > 50) measured.delete(measured.keys().next().value!);
  measured.set(key, levels);
  return levels;
}

export interface AlternateRequest { cutId: string; kind: AlternateKind; postId?: string; curveId?: string; dropId?: string; variantId?: string; noteId?: string }
/** Makes one alternate, adds it to the project as a single undoable change, and writes down what is expected of it before anything is posted. */
export async function makeAlternate(kit: Kit, book: InsightsStore, projectId: string, o: AlternateRequest): Promise<AlternateMade> {
  const { proposeAlternate, findDrops, planOutcome, assertMayApply, KIND_LABEL } = await kit.services.use('insights', 'proposeAlternate', 'findDrops', 'planOutcome', 'assertMayApply', 'KIND_LABEL');
  const now = (await kit.store.read(projectId)).project;
  if (o.noteId) {
    const note = book.notes().find((n) => n.id === o.noteId);
    if (!note) throw notFound('That lesson');
    try { assertMayApply(note, book.consents(), { projectId, brand: now.brand.name || null }); } catch (e) {
      if (e instanceof Error && e.name === 'ConsentRequiredError') throw new UserError(e.message, { status: 409, retryable: false, extra: { consent: note.id } });
      throw e;
    }
  }
  const record = o.postId ? book.record(o.postId) : null, curve = o.curveId ? record?.curves.find((c) => c.id === o.curveId) : undefined;
  if (o.postId && (!record || (record.post.projectId && record.post.projectId !== projectId))) throw notFound('That post');
  if (o.curveId && !curve) throw notFound('That retention graph');
  // What people watched is what gets changed, even when the cut in the project has moved on since.
  const base = record?.post.creative && record.post.cutId === o.cutId ? await postedEdit(kit, record.post) : { project: now, cut: cutIn(now, o.cutId) };
  const { project, cut } = base;
  let drop = null;
  if (o.dropId) {
    if (!curve) throw new UserError('A drop needs the graph it was found in.', { status: 400, retryable: false });
    const report = findDrops(curve, project, cut.sequenceId, { cut, views: curve.views });
    drop = report.drops.find((d) => d.id === o.dropId) ?? null;
    if (!drop) throw notFound('That drop');
    if (!report.aligned) throw new UserError('The graph and this cut are different lengths, so CUT cannot tell which moment to change.', { status: 409, hint: 'Attach the post to the version that went out.', retryable: false });
  }
  const r = proposeAlternate(project, cut, drop, { kind: o.kind, ...(o.variantId && { variantId: o.variantId }), curve });
  if (!r.ok) throw new UserError(r.skipped[0]?.why ?? 'That change is not possible here.', { status: 409, retryable: false });
  for (const s of r.sequences) { const d = collectDeps({ ...project, sequences: Object.fromEntries(r.sequences.map((x) => [x.id, x])) }, s.id); if ([...d.assets].some((a) => !now.assets[a]) || [...d.captures].some((c) => !now.captures[c])) throw new UserError('The posted cut uses material that has since been removed from the project.', { status: 409, hint: 'Add it again, or undo removing it.', retryable: false }); }
  const { rev } = await kit.store.change(projectId, `Make alternate “${KIND_LABEL[o.kind]}”`, (d) => { for (const s of r.sequences) d.sequences[s.id] = s; d.cuts.push(r.cut); }, { origin: 'insights' });
  const outcome = book.saveOutcome({ ...planOutcome(r, cut, now), postIds: o.postId ? [o.postId] : [] });
  return { cut: r.cut, outcomeId: outcome.id, rev, change: r.change, prediction: r.prediction, verified: r.verified, skipped: r.skipped };
}

/** Renders whichever of two versions has no up-to-date file yet, so they can be played side by side. */
export const versionsTask = (kit: Kit): TaskSpec => ({
  lane: 'render', resumable: true,
  async run(t) {
    const { cutIds, quality } = t.input as { cutIds: string[]; quality: Quality };
    const { exportKit } = await kit.services.use('exporter', 'exportKit');
    const { project, dir } = await kit.store.read(t.projectId), cuts = cutIds.map((id) => cutIn(project, id)), done = { ...((t.memo.done as Record<string, string> | undefined) ?? {}) }, failures: string[] = [];
    t.stages(cuts.map((c) => ({ id: c.id, label: c.derivedFrom ? 'Making the changed version' : 'Making the original' })));
    for (const c of cuts) {
      if (done[c.id]) { t.update(c.id, { state: 'done' }); continue; }
      try {
        const record = await t.step(c.id, () => exportKit({ project, projectDir: dir, sequenceId: c.sequenceId, cutId: c.id, settings: { ...DEFAULT_RENDER, quality }, signal: t.signal, onProgress: renderProgress(t, c.id) }));
        await publishExport(kit, t, record);
        done[c.id] = record.id;
        t.remember({ done });
      } catch (e) { if (t.signal.aborted) throw e; failures.push(`“${c.name}”: ${errorText(e, kit)}`); }
    }
    if (failures.length === cuts.length) throw new UserError(`${plural(failures.length, 'version')} could not be made. ${failures[0]}`);
    for (const f of failures) t.warn(f);
  },
});
