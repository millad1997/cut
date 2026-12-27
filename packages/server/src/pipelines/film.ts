/**
 * Films: a directed launch film, a loop for the top of a page, a teaser, and campaign stills. Each is an ordinary sequence, so it
 * can be opened in the editor, undone and exported again like any cut.
 */
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { DEFAULT_RENDER, newId, openProject, type CutPlan, type ExportRecord, type Project, type Quality, type Sequence } from '@cut/core';
import type { Still, StillSet } from '@cut/film';
import { UserError } from '../errors.ts';
import { writeAtomic } from '../files.ts';
import type { TaskSpec } from '../jobs.ts';
import { insertPlans } from './make.ts';
import { errorText, plural, publishExport, renderProgress, studioContext, type Kit } from './shared.ts';

export type FilmChoice = 'launch' | 'hero-loop' | 'teaser' | 'stills';
export interface FilmInput { kind: FilmChoice; size: { width: number; height: number }; targetSec?: [number, number]; look?: string; quality: Quality }
export const FILM_NAME: Record<FilmChoice, string> = { launch: 'launch film', 'hero-loop': 'hero loop', teaser: 'teaser', stills: 'campaign stills' };

/**
 * A film is composed at 1080 lines whatever size was asked for, and drawn larger when it is exported. That way type and camera sit
 * the same in 4K as in HD, and the timeline stays light to edit.
 */
export function composeAt(size: { width: number; height: number }): { size: { width: number; height: number }; scale: number } {
  const short = Math.min(size.width, size.height), k = 1080 / short, even = (n: number) => Math.round(n / 2) * 2;
  return { size: { width: even(size.width * k), height: even(size.height * k) }, scale: 1 / k };
}

/** Marks the frame of a sequence that is the picture. The rest of the sequence only exists so that the picture can be edited. */
export const stillMark = (s: Pick<Sequence, 'markers'>): { frame: number; label: string } | null => { const m = s.markers.find((x) => x.data?.still === true); return m ? { frame: m.frame, label: m.label } : null; };

/** Adds composed stills to a project draft. The same site and look always give the same stills, so ones that are there already are kept with the user's changes. */
export function insertStills(d: Project, set: StillSet): void {
  const shown = new Map(set.stills.map((s) => [s.sequenceId, s]));
  for (const a of set.assets) d.assets[a.id] ??= a;
  for (const s of set.sequences) {
    const still = shown.get(s.id);
    d.sequences[s.id] ??= still ? { ...s, markers: [...s.markers, { id: newId('mk'), frame: still.frame, label: still.label, kind: 'note', data: { still: true } }] } : s;
  }
}

export const filmTask = (kit: Kit): TaskSpec => ({
  lane: 'render', resumable: true,
  async run(t) {
    const input = t.input as unknown as FilmInput, { size, scale } = composeAt(input.size), makesFilm = input.kind !== 'stills', withStills = input.kind === 'launch' || !makesFilm;
    // What is finished survives a pause: `placed` once the direction is in the project, `exportId` once its file is.
    const memo = t.memo as { placed?: { cutId?: string; stills: Still[] }; exportId?: string };
    t.stages([
      ...(memo.placed ? [] : [{ id: 'plan', label: makesFilm ? 'Directing the film' : 'Composing the stills', weight: 1 }]),
      ...(makesFilm && !memo.exportId ? [{ id: 'render', label: 'Rendering the film', weight: 12 }] : []),
      ...(withStills ? [{ id: 'stills', label: 'Drawing the campaign stills', weight: 2 }] : []),
    ]);

    const placed = memo.placed ?? await t.step('plan', async (onProgress) => {
      const film = await kit.services.use('film', 'plan', 'thumbnails'), ctx = await studioContext(kit, t, onProgress), { project } = ctx, look = input.look ? { look: input.look } : {};
      let plan: CutPlan | null = null;
      // Asking again for the same film gives another take. A take's ids follow from its number, so a number still in use is passed over.
      const takes = project.cuts.filter((c) => { const s = project.sequences[c.sequenceId]; return c.ideaId === `film:${input.kind}` && s?.width === size.width && s.height === size.height; }).length;
      if (makesFilm) for (let variation = takes; !plan || plan.sequences.some((s) => project.sequences[s.id]); variation++) {
        plan = await film.plan(ctx, { kind: input.kind as Exclude<FilmChoice, 'stills'>, size, variation, ...look, ...(input.targetSec && { targetSec: input.targetSec }) });
      }
      let set: StillSet | null = null;
      if (withStills) {
        try { set = await film.thumbnails(ctx, look); } catch (e) { if (t.signal.aborted || !makesFilm) throw e; t.warn(`The film is being made without campaign stills: ${errorText(e, kit)}`); }
        for (const w of set?.warnings ?? []) if (!plan?.cut.warnings.includes(w)) t.warn(w);
      }
      const insert = (d: Project) => { if (plan) insertPlans(d, [plan], project); if (set) insertStills(d, set); };
      // Tried on a copy first, so a faulty direction is refused before it reaches the project.
      const trial = structuredClone(project);
      insert(trial);
      openProject(JSON.parse(JSON.stringify(trial)));
      await kit.store.addVersion(t.projectId, `Before the ${FILM_NAME[input.kind]}`, true);
      await kit.store.change(t.projectId, makesFilm ? `Make “${plan!.cut.name}”` : 'Make campaign stills', insert, { origin: 'director' });
      const done = { ...(plan && { cutId: plan.cut.id }), stills: set?.stills ?? [] };
      t.remember({ placed: done });
      return done;
    });
    t.result({ ...(placed.cutId && { cutIds: [placed.cutId] }), stills: placed.stills.map((s) => s.sequenceId) });

    let record: ExportRecord | null = null;
    if (makesFilm) {
      const { project, dir } = await kit.store.read(t.projectId), cut = project.cuts.find((c) => c.id === placed.cutId);
      if (!cut || !project.sequences[cut.sequenceId]) throw new UserError('This film was removed before it could be rendered.', { retryable: false });
      if (memo.exportId) record = await kit.exports.get(dir, memo.exportId).catch(() => null);
      else {
        const { exportKit } = await kit.services.use('exporter', 'exportKit');
        record = await t.step('render', () => exportKit({ project, projectDir: dir, sequenceId: cut.sequenceId, cutId: cut.id, settings: { ...DEFAULT_RENDER, quality: input.quality, scale }, signal: t.signal, onProgress: renderProgress(t, 'render') }));
        await publishExport(kit, t, record);
        t.remember({ exportId: record.id });
      }
    }
    if (withStills) await t.step('stills', () => drawStills(kit, t.projectId, placed.stills, record, t.signal, (n, label) => t.update('stills', { state: 'running', progress: n / placed.stills.length, detail: label }))).then((made) => { if (!made) t.skip('stills', 'They were removed in the meantime'); else t.result({ drawn: made, detail: plural(made, 'still') }); });
  },
});

export const STILLS_FOLDER = 'exports/campaign-stills';
/** Writes each still as a full-size PNG beside the other finished files, and lists them with the film when there is one. */
async function drawStills(kit: Kit, projectId: string, stills: Still[], film: ExportRecord | null, signal: AbortSignal, onProgress: (n: number, label: string) => void): Promise<number> {
  const { renderStill } = await kit.services.use('exporter', 'renderStill'), { project, dir } = await kit.store.read(projectId), there = stills.filter((s) => project.sequences[s.sequenceId]), files: string[] = [];
  const folder = film ? `${dirname(film.file)}/stills` : STILLS_FOLDER;
  await mkdir(join(dir, folder), { recursive: true });
  for (const [i, s] of there.entries()) {
    signal.throwIfAborted();
    onProgress(i, `${s.label}, ${s.width}×${s.height}`);
    const file = `${folder}/${stillFile(s)}`;
    await writeAtomic(join(dir, file), await renderStill({ project, projectDir: dir, sequenceId: s.sequenceId, frame: stillMark(project.sequences[s.sequenceId])?.frame ?? s.frame, format: 'png' }));
    files.push(file);
  }
  if (film && files.length) {
    const full: ExportRecord = { ...film, sidecars: [...film.sidecars.filter((s) => !files.includes(s.file)), ...files.map((file) => ({ kind: 'cover' as const, file }))] };
    await kit.exports.add(dir, full);
    kit.events.emit({ type: 'export', projectId, export: full });
  }
  return files.length;
}
export const stillFile = (s: { label: string; width: number; height: number }): string => `${s.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${s.width}x${s.height}.png`;
