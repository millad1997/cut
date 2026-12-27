import { activateOpening, type Cut, type Project, type Quality, type RenderSettings } from '@cut/core';
import { DEFAULT_RENDER } from '@cut/core';
import { notFound, UserError } from '../errors.ts';
import type { TaskSpec } from '../jobs.ts';
import { errorText, plural, publishExport, renderProgress, type Kit } from './shared.ts';

export const renderTask = (kit: Kit): TaskSpec => ({
  lane: 'render', resumable: true,
  async run(t) {
    t.stages([{ id: 'render', label: 'Rendering' }]);
    const { exportKit } = await kit.services.use('exporter', 'exportKit');
    const { project, dir } = await kit.store.read(t.projectId);
    const { sequenceId, cutId, settings } = t.input as { sequenceId: string; cutId?: string; settings: RenderSettings };
    if (!project.sequences[sequenceId]) throw new UserError('This timeline was removed before it could be rendered.', { retryable: false });
    const record = await t.step('render', () => exportKit({ project, projectDir: dir, sequenceId, ...(cutId && { cutId }), settings, signal: t.signal, onProgress: renderProgress(t, 'render') }));
    await publishExport(kit, t, record);
  },
});

/** The same project with another opening switched on. The body is untouched, so its finished chunks are reused. */
export function withOpening(project: Project, cut: Cut, variantId: string): Project {
  const seq = project.sequences[cut.sequenceId];
  const copy: Project = { ...project, sequences: { ...project.sequences, [seq.id]: structuredClone(seq) } };
  activateOpening(copy, seq.id, variantId);
  return copy;
}

export const openingTask = (kit: Kit): TaskSpec => ({
  lane: 'render', resumable: true,
  async run(t) {
    const { cutId, variantIds, quality } = t.input as { cutId: string; variantIds?: string[]; quality: Quality };
    const { exportKit } = await kit.services.use('exporter', 'exportKit');
    const { project, dir } = await kit.store.read(t.projectId);
    const cut = project.cuts.find((c) => c.id === cutId);
    if (!cut) throw notFound('That cut');
    const all = project.sequences[cut.sequenceId]?.openings?.variants ?? [];
    const variants = variantIds?.length ? all.filter((v) => variantIds.includes(v.id)) : all;
    if (!variants.length) throw new UserError('This cut has no alternative openings to render.', { retryable: false });
    t.stages(variants.map((v) => ({ id: v.id, label: `Rendering “${v.label}”` })));
    const openings = { ...((t.memo.openings as Record<string, string> | undefined) ?? {}) };
    const failures: string[] = [];
    for (const v of variants) {
      if (openings[v.id]) { t.update(v.id, { state: 'done' }); continue; }
      try {
        const record = await t.step(v.id, () => exportKit({ project: withOpening(project, cut, v.id), projectDir: dir, sequenceId: cut.sequenceId, cutId, settings: { ...DEFAULT_RENDER, quality }, signal: t.signal, onProgress: renderProgress(t, v.id) }));
        await publishExport(kit, t, { ...record, name: `${cut.name}, ${v.label}` });
        openings[v.id] = record.id;
        t.remember({ openings });
        t.result({ openings: { ...openings } });
      } catch (e) {
        if (t.signal.aborted) throw e;
        failures.push(`“${v.label}”: ${errorText(e, kit)}`);
      }
    }
    if (failures.length === variants.length) throw new UserError(`${plural(failures.length, 'opening')} could not be rendered. ${failures[0]}`);
    for (const f of failures) t.warn(f);
  },
});
