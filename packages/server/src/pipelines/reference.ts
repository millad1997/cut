/** Learning a look from reference videos, and putting it on a cut. */
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_RENDER, newId, type CutPlan, type Project, type Quality } from '@cut/core';
import type { LearnedLook, Measurement } from '@cut/reference';
import { notFound, UserError } from '../errors.ts';
import type { TaskContext, TaskSpec } from '../jobs.ts';
import { errorText, publishExport, renderProgress, type Kit } from './shared.ts';

/** Loaded when first needed, like the other packages. */
export const reference = (): Promise<typeof import('@cut/reference')> => import('@cut/reference');

export interface LearnInput { paths: string[]; label?: string; /** Folder with copies made only for this job. */ temp?: string }
export interface StyleInput { cutId: string; lookId: string; /** An earlier styled copy that makes room for this one. */ replace?: string; quality: Quality }

/** A saved look, worked out again from its own numbers so an edited project file cannot smuggle anything else in. */
export async function savedLook(p: Project, id: string): Promise<LearnedLook> {
  const { learnedOf, resolveLook } = await reference(), raw = p.looks[id] as { label?: unknown } | undefined, learned = learnedOf(raw);
  if (!raw) throw notFound('That look');
  if (!learned) throw new UserError('That look was not learned from a reference, or it is damaged.', { status: 422, retryable: false });
  return resolveLook({ id, label: typeof raw.label === 'string' ? raw.label.slice(0, 80) : 'Learned look', learned });
}
/** “My look”, then “My look 2”: two looks with one name cannot be told apart in a list. */
export function freeLabel(p: Project, want: string): string { const used = new Set(Object.values(p.looks).map((l) => (l as { label?: string }).label)); for (let i = 1; ; i++) { const s = i === 1 ? want : `${want} ${i}`; if (!used.has(s)) return s; } }

const STAGE: Record<string, string> = { picture: 'Watching shots, movement and colour', words: 'Measuring the words on screen', framing: 'Seeing how people are framed', sound: 'Listening to the sound' };
const SHARE: Record<string, number> = { picture: 0.35, words: 0.35, framing: 0.2, sound: 0.1 };

export const referenceTask = (kit: Kit): TaskSpec => ({
  lane: 'analysis', resumable: false,
  async run(t) {
    const input = t.input as unknown as LearnInput, n = input.paths.length, name = (i: number) => (n > 1 ? `reference ${i + 1}` : 'your reference');
    t.stages([...input.paths.map((_, i) => ({ id: `ref${i}`, label: `Measuring ${name(i)}`, weight: 6 })), { id: 'look', label: 'Building the look', weight: 1 }]);
    try {
      const { measureReference, learnLook } = await reference(), done = (t.memo.measured as Measurement[] | undefined) ?? [], failures: string[] = [];
      for (const [i, file] of input.paths.entries()) {
        const id = `ref${i}`;
        if (done[i]) { t.update(id, { state: 'done' }); continue; }
        const parts: Record<string, number> = {};
        try {
          done[i] = await t.step(id, () => measureReference(file, { workDir: join(kit.store.root, '..', 'incoming', 'sound'), signal: t.signal, onProgress: (p) => { parts[p.stage] = Math.max(parts[p.stage] ?? 0, p.progress); t.update(id, { state: 'running', progress: Object.entries(SHARE).reduce((a, [k, w]) => a + w * (parts[k] ?? 0), 0), ...(p.stage !== 'sound' && { detail: STAGE[p.stage] }) }); } }));
          t.remember({ measured: done });
        } catch (e) { if (t.signal.aborted) throw e; failures.push(`${name(i).replace(/^./, (c) => c.toUpperCase())}: ${errorText(e, kit)}`); }
      }
      const good = done.filter((m) => !!m);
      if (!good.length) throw new UserError(failures[0] ?? 'Nothing could be measured.', { retryable: false });
      for (const f of failures) t.warn(f);
      const lookId = await t.step('look', async () => {
        const id = newId('look');
        await kit.store.change(t.projectId, 'Learn a look from references', (d) => { d.looks[id] = learnLook({ references: good, id, label: freeLabel(d, input.label?.trim().slice(0, 80) || 'My look') }) as unknown; }, { origin: 'user' });
        return id;
      });
      t.result({ lookId, measured: good.length });
    } finally {
      // Copies made for this job go as soon as it is over. After a restart it can still continue, so then they stay for a while.
      if (input.temp && (t.signal.reason as { why?: string } | undefined)?.why !== 'shutdown') await rm(input.temp, { recursive: true, force: true });
    }
  },
});

/** Makes the styled copy, then makes sure there is something to play for both sides. */
export const styleTask = (kit: Kit): TaskSpec => ({
  lane: 'render', resumable: true,
  async run(t) {
    const input = t.input as unknown as StyleInput;
    t.stages([{ id: 'look', label: 'Looking at your material', weight: 2 }, { id: 'style', label: 'Styling a copy' }, { id: 'original', label: 'Making the original playable', weight: 5 }, { id: 'styled', label: 'Making the styled copy playable', weight: 5 }]);
    let styledId = t.memo.styled as string | undefined;
    if (!styledId) {
      const { applyLook, addStyled, gatherFacts } = await reference(), { project, dir } = await kit.store.read(t.projectId), look = await savedLook(project, input.lookId), cut = project.cuts.find((c) => c.id === input.cutId), on = (g: 'colour' | 'framing') => look.learned.mix[g].on && look.learned.targets[g] !== null;
      if (!cut) throw notFound('That cut');
      const facts = await t.step('look', () => gatherFacts(project, dir, cut, { colour: on('colour'), faces: on('framing') || look.learned.mix.rhythm.on, signal: t.signal, onProgress: (p) => t.update('look', { state: 'running', progress: p }) }));
      for (const p of facts.problems) t.warn(p);
      styledId = await t.step('style', async () => {
        let id = '';
        await kit.store.change(t.projectId, `Style “${cut.name}” as ${look.label}`, (d) => { const s = applyLook(JSON.parse(JSON.stringify(d)) as Project, cut.id, look, { facts }); id = s.cut.id; addStyled(d, s, cut.id, look.id, input.replace); }, { origin: 'user' });
        return id;
      });
      t.remember({ styled: styledId });
    } else { t.update('look', { state: 'done' }); t.update('style', { state: 'done' }); }
    t.result({ cutId: input.cutId, styledCutId: styledId });
    await playable(kit, t, 'original', input.cutId, input.quality);
    await playable(kit, t, 'styled', styledId, input.quality);
  },
});
/** Renders a cut unless a file already shows it exactly as it is now. */
async function playable(kit: Kit, t: TaskContext, stage: string, cutId: string, quality: Quality): Promise<void> {
  const { project, dir } = await kit.store.read(t.projectId), cut = project.cuts.find((c) => c.id === cutId);
  if (!cut) return t.skip(stage, 'This cut was removed in the meantime');
  const { exportKit } = await kit.services.use('exporter', 'exportKit'), { contentHash } = await import('@cut/export'), now = contentHash(project, cut.sequenceId);
  if ((await kit.exports.list(dir)).some((r) => r.sequenceId === cut.sequenceId && r.contentHash === now && r.settings.container === 'mp4' && !r.settings.range && r.settings.captions !== 'only')) return t.skip(stage, 'There is an up-to-date file already');
  await publishExport(kit, t, await t.step(stage, () => exportKit({ project, projectDir: dir, sequenceId: cut.sequenceId, cutId, settings: { ...DEFAULT_RENDER, quality }, signal: t.signal, onProgress: renderProgress(t, stage) })));
}

/** For new cuts: when the brief asks for a learned look, adds what only the finished shots can tell. Never stops a cut from being made. */
export async function finishInLook(kit: Kit, t: TaskContext, project: Project, dir: string, plan: CutPlan): Promise<CutPlan> {
  const raw = project.looks[plan.cut.look];
  if (!raw) return plan;
  try {
    const { finishPlan, gatherFacts, learnedOf } = await reference();
    if (!learnedOf(raw)) return plan;
    const look = await savedLook(project, plan.cut.look), whole: Project = { ...project, assets: { ...project.assets, ...Object.fromEntries(plan.assets.map((a) => [a.id, a])) }, sequences: { ...project.sequences, ...Object.fromEntries(plan.sequences.map((s) => [s.id, s])) } };
    const facts = await gatherFacts(whole, dir, plan.cut, { colour: look.learned.mix.colour.on, faces: look.learned.mix.framing.on || look.learned.mix.rhythm.on, signal: t.signal }), made = structuredClone(plan), notes = finishPlan(project, made, look, facts);
    if (notes.length) made.cut.direction.shots = [made.cut.direction.shots, ...notes.map((x) => x.text)].filter(Boolean).join(' ');
    return made;
  } catch (e) { if (t.signal.aborted) throw e; t.warn(`“${plan.cut.name}” follows the look’s general settings only: ${errorText(e, kit)}`); return plan; }
}
