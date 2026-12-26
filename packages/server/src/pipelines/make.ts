import { DEFAULT_RENDER, openProject, type CutPlan, type Destination, type MakeRequest, type Platform, type Project, type StoryIdea } from '@cut/core';
import { UserError } from '../errors.ts';
import type { StageSpec, TaskContext, TaskSpec } from '../jobs.ts';
import { errorText, plural, proposeIdeas, publishExport, refreshResearch, renderProgress, studioContext, studioFor, type Kit, type StudioId } from './shared.ts';

export interface Pick { ideaId: string; destination: Platform; why: string }
const PLATFORM_NAMES: Record<Destination, string> = { tiktok: 'TikTok', reels: 'Reel', shorts: 'Short', web: 'Web', other: 'Other' };

/**
 * Settles which idea goes where. An explicit choice is followed exactly; otherwise the studios' picks fill one slot per
 * platform, and the strongest unused ideas fill whatever is left.
 */
export function choosePicks(o: { request: MakeRequest; ideas: StoryIdea[]; suggested: { ideaId: string; destination: Destination; why: string }[] }): Pick[] {
  const { request: r, ideas, suggested } = o;
  const platforms = [...new Set(r.platforms)];
  const usable = ideas.filter((i) => i.status !== 'rejected');
  const byScore = [...usable].sort((a, b) => b.score.total - a.score.total);
  const everyPair = (ids: string[]) => ids.flatMap((ideaId) => platforms.map((destination) => ({ ideaId, destination, why: 'You asked for this one.' })));

  if (r.ideaIds?.length) {
    const ids = [...new Set(r.ideaIds)];
    const unknown = ids.filter((id) => !ideas.some((i) => i.id === id));
    if (unknown.length) throw new UserError('One of the chosen ideas is no longer in the project.', { hint: 'Choose again from the current list.', retryable: false });
    if (r.matrix) return everyPair(ids);
    return Array.from({ length: Math.max(ids.length, platforms.length) }, (_, i) => ({ ideaId: ids[i % ids.length], destination: platforms[i % platforms.length], why: 'You asked for this one.' }));
  }

  const left = suggested.filter((s) => usable.some((i) => i.id === s.ideaId));
  const picks: Pick[] = [];
  const want = r.matrix ? 3 : (r.count ?? platforms.length);
  const taken = (id: string) => picks.some((p) => p.ideaId === id);
  const slots: (Pick | null)[] = Array.from({ length: want }, (_, i) => {
    const at = left.findIndex((s) => s.destination === platforms[i % platforms.length] && !taken(s.ideaId));
    if (at < 0) return null;
    const [s] = left.splice(at, 1);
    const pick = { ideaId: s.ideaId, destination: platforms[i % platforms.length], why: s.why };
    picks.push(pick);
    return pick;
  });
  slots.forEach((s, i) => {
    if (s) return;
    const next = left.find((x) => !taken(x.ideaId)) ?? byScore.filter((x) => !taken(x.id)).map((x) => ({ ideaId: x.id, why: 'The strongest idea not used yet.' }))[0];
    if (!next) return;
    const pick = { ideaId: next.ideaId, destination: platforms[i % platforms.length], why: next.why };
    picks.push(pick);
    slots[i] = pick;
  });
  const chosen = slots.filter((s): s is Pick => s !== null);
  return r.matrix ? everyPair(chosen.map((p) => p.ideaId)) : chosen;
}

/** Adds finished directions to a project draft. */
export function insertPlans(d: Project, plans: CutPlan[]): void {
  for (const p of plans) {
    for (const a of p.assets) d.assets[a.id] ??= a;
    for (const e of p.evidence ?? []) d.evidence[e.id] ??= e;
    for (const s of p.sequences) {
      if (d.sequences[s.id]) throw new Error(`“${p.cut.name}” reuses the id of an existing sequence.`);
      d.sequences[s.id] = s;
    }
    d.cuts.push(p.cut);
    const idea = d.ideas.find((i) => i.id === p.cut.ideaId);
    if (idea) idea.status = 'made';
  }
}

export const makeTask = (kit: Kit): TaskSpec => ({
  lane: 'render', resumable: true,
  async run(t) {
    const request = t.input as unknown as MakeRequest;
    await renderCuts(kit, t, request, t.memo.cutIds ? await stagesLeft(kit, t) : await direct(kit, t, request));
  },
});
interface Work { cutId: string; stage: string }

async function direct(kit: Kit, t: TaskContext, request: MakeRequest): Promise<Work[]> {
  const first: StageSpec[] = [
    { id: 'research', label: 'Checking what is moving in this topic', weight: 1 },
    { id: 'ideas', label: 'Choosing stories', weight: 1 },
  ];
  t.stages(first);
  // Research runs while the sources are being read again and the writer warms up. Directing waits for it, because it changes the edits.
  const research = refreshResearch(kit, t, 'research');
  research.catch(() => undefined);
  void kit.services.writer();

  const wanted = request.matrix ? 3 : (request.count ?? request.platforms.length);
  let { project } = await kit.store.read(t.projectId);
  if (!request.ideaIds?.length && !project.ideas.some((i) => i.status !== 'rejected')) await proposeIdeas(kit, t, 'ideas');
  await research;
  const picks = await t.step('ideas', async (onProgress) => {
    ({ project } = await kit.store.read(t.projectId));
    let usable = project.ideas.filter((i) => i.status !== 'rejected');
    // Making cuts a second time should bring something new while there are ideas left.
    const unused = usable.filter((i) => i.status !== 'made');
    if (unused.length >= wanted) usable = unused;
    const suggested: Pick[] = [];
    if (!request.ideaIds?.length) {
      const ctx = await studioContext(kit, t, onProgress);
      ctx.project = { ...ctx.project, brief: { ...ctx.project.brief, platforms: request.platforms } };
      for (const id of [...new Set(usable.map((i) => i.studio))] as StudioId[]) suggested.push(...(await studioFor(kit, id)).pick(ctx, usable.filter((i) => i.studio === id)) as Pick[]);
    }
    const list = choosePicks({ request, ideas: request.ideaIds?.length ? project.ideas : usable, suggested });
    if (!list.length) throw new UserError('None of the ideas is strong enough to make a cut from.', { hint: 'Add more material, or choose an idea yourself.', retryable: false });
    return list;
  });
  if (!request.ideaIds?.length && !request.matrix && picks.length < wanted) t.warn(`Only ${plural(picks.length, 'idea')} ${picks.length === 1 ? 'was' : 'were'} strong enough, so CUT made ${plural(picks.length, 'cut')} instead of ${wanted}.`);

  const ideaOf = (p: Pick) => project.ideas.find((i) => i.id === p.ideaId)!;
  const label = (p: Pick) => `${PLATFORM_NAMES[p.destination]}: ${ideaOf(p).title}`;
  t.title(`Making ${plural(picks.length, 'cut')}`);
  t.stages([...first, ...picks.map((p, i) => ({ id: `direct${i}`, label: `Directing ${label(p)}`, weight: 2 })), ...picks.map((p, i) => ({ id: `render${i}`, label: `Rendering ${label(p)}`, weight: 5 }))]);

  const plans: CutPlan[] = [], failures: string[] = [];
  const kept: { pick: Pick; cutId: string; stage: string }[] = [];
  for (const [i, pick] of picks.entries()) {
    try {
      const plan = await t.step(`direct${i}`, async (onProgress) => {
        const ctx = await studioContext(kit, t, onProgress), idea = ideaOf(pick);
        const earlier = [...ctx.project.cuts, ...plans.map((p) => p.cut)].filter((c) => c.ideaId === idea.id && c.destination === pick.destination).length;
        const made = await (await studioFor(kit, idea.studio)).direct(ctx, idea, { destination: pick.destination, variation: earlier, targetSec: ctx.project.brief.targetSec, ...(ctx.project.brief.look !== 'auto' && { look: ctx.project.brief.look }) });
        // Checked on its own, so one faulty direction cannot spoil the others.
        const trial = structuredClone(ctx.project);
        insertPlans(trial, [...plans, made]);
        openProject(JSON.parse(JSON.stringify(trial)));
        return made;
      });
      plans.push(plan);
      kept.push({ pick, cutId: plan.cut.id, stage: `render${i}` });
    } catch (e) {
      if (t.signal.aborted) throw e;
      failures.push(`${label(pick)}: ${errorText(e)}`);
      t.skip(`render${i}`, 'It could not be directed');
    }
  }
  if (!plans.length) throw new UserError(picks.length === 1 ? failures[0] : `None of the ${picks.length} cuts could be made. ${failures[0]}`);
  for (const f of failures) t.warn(f);

  await kit.store.addVersion(t.projectId, `Before making ${plural(plans.length, 'cut')}`, true);
  await kit.store.change(t.projectId, `Make ${plural(plans.length, 'cut')}`, (d) => insertPlans(d, plans), { origin: 'director' });
  const cutIds = kept.map((k) => k.cutId);
  t.remember({ cutIds });
  t.result({ cutIds, picks: kept.map((k) => ({ ...k.pick, cutId: k.cutId })) });
  return kept;
}

/** Continuing after a pause or a restart: directing is finished and in the project, so only rendering is listed. */
async function stagesLeft(kit: Kit, t: TaskContext): Promise<Work[]> {
  const { project } = await kit.store.read(t.projectId);
  const work = (t.memo.cutIds as string[]).map((cutId) => ({ cutId, stage: `render:${cutId}`, label: `Rendering ${project.cuts.find((c) => c.id === cutId)?.name ?? 'a removed cut'}` }));
  t.stages(work.map((w) => ({ id: w.stage, label: w.label })));
  return work;
}

/** Renders one after another, so the first finished draft can be played while the rest are still being made. */
async function renderCuts(kit: Kit, t: TaskContext, request: MakeRequest, work: Work[]): Promise<void> {
  const { exportKit } = await kit.services.use('exporter', 'exportKit');
  const rendered = new Set((t.memo.rendered as string[] | undefined) ?? []);
  const failures: string[] = [];
  for (const { cutId, stage } of work) {
    if (rendered.has(cutId)) { t.update(stage, { state: 'done' }); continue; }
    // The current project, so edits made while earlier cuts were rendering are in the file.
    const { project, dir } = await kit.store.read(t.projectId);
    const cut = project.cuts.find((c) => c.id === cutId);
    if (!cut) { t.skip(stage, 'This cut was removed in the meantime'); continue; }
    try {
      const record = await t.step(stage, () => exportKit({ project, projectDir: dir, sequenceId: cut.sequenceId, cutId, settings: { ...DEFAULT_RENDER, quality: request.quality }, signal: t.signal, onProgress: renderProgress(t, stage) }));
      await publishExport(kit, t, record);
      rendered.add(cutId);
      t.remember({ rendered: [...rendered] });
    } catch (e) {
      if (t.signal.aborted) throw e;
      failures.push(`${cut.name}: ${errorText(e)}`);
    }
  }
  if (failures.length && !rendered.size) throw new UserError(`The ${work.length === 1 ? 'cut is' : 'cuts are'} in the project and can be edited, but rendering failed. ${failures[0]}`);
  for (const f of failures) t.warn(`Rendering failed. ${f}`);
}
