import { join } from 'node:path';
import { DEFAULT_RENDER, type ExportRecord, type Project } from '@cut/core';
import type { CheckpointChoices, CheckpointData, PlannedCheckpoint } from '@cut/livekit';
import { notFound, UserError } from '../errors.ts';
import { readJson } from '../files.ts';
import type { TaskSpec } from '../jobs.ts';
import { plural, publishExport, renderProgress, type Kit } from './shared.ts';

/** Loaded when first needed, like the other packages: a server that never makes a live version should not carry a browser. */
export const livekit = (): Promise<typeof import('@cut/livekit')> => import('@cut/livekit');

export type CheckpointRequest = CheckpointChoices & { /** An existing checkpoint on the timeline. */ id?: string; frame?: number; label?: string; clipId?: string };
export interface LiveInput { sequenceId: string; exportId?: string; checkpoints?: CheckpointRequest[]; publicDemo?: string; ownPorts: number[]; playerDir: string }

type Marker = Project['sequences'][string]['markers'][number];
/** The choices a person made earlier. Everything else about a checkpoint is worked out again, because the edit may have moved. */
const choicesOf = (m: Marker): CheckpointChoices => {
  const d = (m.data ?? {}) as Partial<CheckpointData>;
  return { ...(d.instructions && { instructions: d.instructions }), ...(d.resume && { resume: d.resume }), ...(d.fallback && { fallback: d.fallback }), ...(d.url && { url: d.url }), ...(d.mine && { mine: true }), ...(d.allowFraming && { allowFraming: true }) };
};
/** Cookie notices that were cleared while filming, kept with the shot. */
async function preludeOf(dir: string, captureId: string): Promise<{ target: { selector: string }; label: string }[]> {
  const shot = await readJson<{ plan?: { prelude?: { target: { selector: string }; label: string }[] } }>(join(dir, 'captures', captureId, 'shot.json')).catch(() => null);
  return shot?.plan?.prelude ?? [];
}

/** Turns a request, the checkpoints already on the timeline, or CUT's own suggestion into checkpoints that can be built. */
export async function planCheckpoints(p: Project, dir: string, sequenceId: string, asked: CheckpointRequest[] | undefined): Promise<PlannedCheckpoint[]> {
  const kit = await livekit(), seq = p.sequences[sequenceId], existing = seq.markers.filter((m) => m.kind === 'checkpoint');
  const wanted: CheckpointRequest[] = asked?.length ? asked
    : existing.length ? existing.map((m) => ({ id: m.id }))
    : kit.suggestCheckpoints(p, sequenceId).slice(0, 1).map((s) => ({ frame: s.frame, label: s.label, clipId: s.data.clipId }));
  if (!wanted.length) throw new UserError('This film never shows somebody using a page, so CUT has no moment to suggest.', { status: 409, hint: 'Add a checkpoint yourself at a moment that shows your website.', retryable: false });
  const out: PlannedCheckpoint[] = [];
  for (const [i, w] of wanted.entries()) {
    const { id, frame, label, ...choices } = w, marker = id ? existing.find((m) => m.id === id) : undefined;
    if (id && !marker && frame === undefined) throw notFound('One of those checkpoints');
    const f = frame ?? marker!.frame, o = { ...(marker && choicesOf(marker)), ...choices };
    const first = kit.describeCheckpoint(p, sequenceId, f, o);
    const prelude = await preludeOf(dir, first.captureId), data = prelude.length ? kit.describeCheckpoint(p, sequenceId, f, { ...o, prelude }) : first;
    out.push({ id: marker?.id ?? id ?? `cp_${sequenceId.slice(-6)}_${f}_${i}`, frame: f, label: label?.trim() || marker?.label || `Your turn at ${Math.round((f * seq.fps.den) / seq.fps.num)} s`, data });
  }
  return out.sort((a, b) => a.frame - b.frame);
}

/** The finished file to build on: the one asked for, the newest that still fits the timeline, or a new one. */
async function filmFor(kit: Kit, project: Project, dir: string, i: LiveInput): Promise<ExportRecord | null> {
  const { contentHash } = await import('@cut/export'), now = contentHash(project, i.sequenceId);
  const fits = (r: ExportRecord) => r.sequenceId === i.sequenceId && r.contentHash === now;
  if (i.exportId) {
    const r = await kit.exports.get(dir, i.exportId);
    if (r.sequenceId !== i.sequenceId) throw new UserError('That export belongs to another timeline.', { retryable: false });
    if (!fits(r)) throw new UserError('That export was made before the timeline changed, so its frames would not line up with the live page.', { status: 409, hint: 'Export again, or leave the choice to CUT.', retryable: false });
    return r;
  }
  return (await kit.exports.list(dir)).find((r) => fits(r) && r.settings.container === 'mp4' && !r.settings.range && r.settings.music === 'full' && r.settings.captions !== 'only') ?? null;
}

export const liveTask = (kit: Kit): TaskSpec => ({
  lane: 'render', resumable: true,
  async run(t) {
    const input = t.input as unknown as LiveInput, stages = { check: 'check', recording: 'check', player: 'player' } as const;
    t.stages([{ id: 'film', label: 'Finding the finished film', weight: 4 }, { id: 'check', label: 'Checking the live demo', weight: 3 }, { id: 'player', label: 'Putting the player together' }]);
    const { project, dir } = await kit.store.read(t.projectId), seq = project.sequences[input.sequenceId];
    if (!seq) throw new UserError('This timeline was removed before the live version was made.', { retryable: false });
    const checkpoints = await planCheckpoints(project, dir, input.sequenceId, input.checkpoints);
    const saved = await kit.store.change(t.projectId, `Place ${plural(checkpoints.length, 'live checkpoint')}`, (d) => {
      const s = d.sequences[input.sequenceId], ids = new Set(checkpoints.map((c) => c.id));
      s.markers = [...s.markers.filter((m) => !ids.has(m.id)), ...checkpoints.map((c) => ({ id: c.id, frame: c.frame, label: c.label, kind: 'checkpoint' as const, data: { ...c.data } }))].sort((a, b) => a.frame - b.frame);
    }, { origin: 'user' });

    const film = await t.step('film', async () => {
      const ready = await filmFor(kit, saved.project, dir, input);
      if (ready) { t.update('film', { label: 'Using the finished film', detail: ready.name }); return ready; }
      t.update('film', { label: 'Rendering the film' });
      const { exportKit } = await kit.services.use('exporter', 'exportKit'), cutId = saved.project.cuts.find((c) => c.sequenceId === input.sequenceId)?.id;
      // Subtitles stay out of the picture, so the player can switch them on and off and nothing covers the page at the swap.
      const record = await exportKit({ project: saved.project, projectDir: dir, sequenceId: input.sequenceId, ...(cutId && { cutId }), settings: { ...DEFAULT_RENDER, captions: 'none' }, signal: t.signal, onProgress: renderProgress(t, 'film') });
      await publishExport(kit, t, { ...record, name: `${record.name}, for CUT Live` });
      return record;
    });

    const { buildLive } = await livekit();
    let r: Awaited<ReturnType<typeof buildLive>> | undefined;
    await t.step('check', async () => {
      r = await buildLive({
        project: saved.project, projectDir: dir, record: film, checkpoints, playerDir: input.playerDir, ownPorts: input.ownPorts, ...(input.publicDemo && { publicDemo: input.publicDemo }), signal: t.signal,
        onProgress: (p) => t.update(stages[p.stage], { state: 'running', detail: p.label, progress: p.progress }),
      });
    });
    t.update('player', { state: 'done' });
    t.result({ liveId: r!.record.id, path: `/live/${r!.record.id}/`, folder: r!.record.folder, checkpoints: r!.record.checkpoints.map((c) => ({ id: c.id, label: c.label, match: c.match, whyNotLive: c.whyNotLive })) });
    for (const w of r!.record.warnings) t.warn(w);
  },
});
