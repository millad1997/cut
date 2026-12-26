import { DEFAULT_RENDER, openProject, sourcesInUse, type CutPlan, type Destination, type MakeRequest, type Platform, type Project, type StoryIdea } from '@cut/core';
import { UserError } from '../errors.ts';
import type { StageSpec, TaskContext, TaskSpec } from '../jobs.ts';
import { finishInLook } from './reference.ts';
import { errorText, linkResearch, plural, proposeIdeas, publishExport, refreshResearch, renderProgress, studioContext, studioFor, type Kit, type StudioId } from './shared.ts';

export interface Pick { ideaId: string; destination: Platform; why: string }
const PLATFORM_NAMES: Record<Destination, string> = { tiktok: 'TikTok', reels: 'Reel', shorts: 'Short', web: 'Web', other: 'Other' };

/**
 * Settles which idea goes where. An explicit choice is followed exactly; otherwise the studios' picks fill one slot per
 * platform, and the strongest unused ideas fill whatever is left. Stories that use both sources come first, because that is
 * why somebody put them together. After that the website and the footage take turns: neither is there to be left out.
 */
export function choosePicks(o: { request: MakeRequest; ideas: StoryIdea[]; suggested: { ideaId: string; destination: Destination; why: string }[] }): Pick[] {
  const { request: r, ideas, suggested } = o;
  const platforms = [...new Set(r.platforms)];
  const usable = ideas.filter((i) => i.status !== 'rejected');
  const byScore = [...usable].sort((a, b) => b.score.total - a.score.total);
  const everyPair = (ids: string[]) => ids.flatMap((ideaId) => platforms.map((destination) => ({ ideaId, destination, why: 'You asked for this one.' })));

  const known = (ids: string[]) => { if (ids.some((id) => !ideas.some((i) => i.id === id))) throw new UserError('One of the chosen ideas is no longer in the project.', { hint: 'Choose again from the current list.', retryable: false }); };
  if (r.pairs?.length) {
    known(r.pairs.map((p) => p.ideaId));
    return r.pairs.filter((p, i, all) => all.findIndex((q) => q.ideaId === p.ideaId && q.platform === p.platform) === i).map((p) => ({ ideaId: p.ideaId, destination: p.platform, why: 'You asked for this one.' }));
  }
  if (r.ideaIds?.length) {
    const ids = [...new Set(r.ideaIds)];
    known(ids);
    if (r.matrix) return everyPair(ids);
    return Array.from({ length: Math.max(ids.length, platforms.length) }, (_, i) => ({ ideaId: ids[i % ids.length], destination: platforms[i % platforms.length], why: 'You asked for this one.' }));
  }

  const left = suggested.filter((s) => usable.some((i) => i.id === s.ideaId));
  const picks: Pick[] = [];
  const want = r.matrix ? 3 : (r.count ?? platforms.length);
  const taken = (id: string) => picks.some((p) => p.ideaId === id);
  const about = (id: string) => usable.find((i) => i.id === id)!;
  /** Lower goes first. */
  const turn = (id: string) => { const { studio } = about(id); return studio === 'combined' ? -1 : picks.filter((p) => about(p.ideaId).studio === studio).length; };
  /** A studio's own order holds among its suggestions, so only the first of each takes part. */
  const fairest = <T extends { ideaId: string }>(list: T[]): T | undefined => list.filter((x, n) => list.findIndex((y) => about(y.ideaId).studio === about(x.ideaId).studio) === n).sort((a, b) => turn(a.ideaId) - turn(b.ideaId) || about(b.ideaId).score.total - about(a.ideaId).score.total)[0];
  const slots: (Pick | null)[] = Array.from({ length: want }, (_, i) => {
    const s = fairest(left.filter((x) => x.destination === platforms[i % platforms.length] && !taken(x.ideaId)));
    if (!s) return null;
    left.splice(left.indexOf(s), 1);
    const pick = { ideaId: s.ideaId, destination: platforms[i % platforms.length], why: s.why };
    picks.push(pick);
    return pick;
  });
  slots.forEach((s, i) => {
    if (s) return;
    const next = fairest(left.filter((x) => !taken(x.ideaId))) ?? fairest(byScore.filter((x) => !taken(x.id)).map((x) => ({ ideaId: x.id, why: 'The strongest idea not used yet.' })));
    if (!next) return;
    const pick = { ideaId: next.ideaId, destination: platforms[i % platforms.length], why: next.why };
    picks.push(pick);
    slots[i] = pick;
  });
  const chosen = slots.filter((s): s is Pick => s !== null);
  return r.matrix ? everyPair(chosen.map((p) => p.ideaId)) : chosen;
}

/**
 * Adds finished directions to a project draft. `made` is the project they were directed on: a shot or file that has left the project
 * since, for example because the site was read again, is put back, because the new cut shows it.
 */
export function insertPlans(d: Project, plans: CutPlan[], made: Project = d): void {
  for (const p of plans) {
    for (const a of p.assets) d.assets[a.id] ??= a;
    for (const e of p.evidence ?? []) d.evidence[e.id] ??= e;
    for (const s of p.sequences) {
      if (d.sequences[s.id]) throw new Error(`“${p.cut.name}” reuses the id of an existing sequence.`);
      d.sequences[s.id] = s;
    }
    const used = sourcesInUse(p.sequences);
    if (p.cut.promise?.evidenceId) used.evidence.add(p.cut.promise.evidenceId);
    for (const id of used.assets) if (!d.assets[id] && made.assets[id]) d.assets[id] = made.assets[id];
    for (const id of used.captures) if (!d.captures[id] && made.captures[id]) d.captures[id] = made.captures[id];
    for (const id of used.evidence) if (!d.evidence[id] && made.evidence[id]) d.evidence[id] = made.evidence[id];
    d.cuts.push(p.cut);
    const idea = d.ideas.find((i) => i.id === p.cut.ideaId);
    if (idea) idea.status = 'made';
  }
}

export const makeTask = (kit: Kit): TaskSpec => ({
  lane: 'render', resumable: true,
  async run(t) {
    const request = t.input as unknown as MakeRequest;
    await produce(kit, t, request, t.memo.work ? workLeft(t) : await choose(kit, t, request));
  },
});
/** `cutId` is set once the direction is in the project, `rendered` once its file is finished; both survive a pause or a restart. */
interface Work { pick: Pick; name: string; cutId?: string; rendered?: boolean }
const directing = (w: Work) => `direct:${w.pick.destination}:${w.pick.ideaId}`;
const rendering = (w: Work) => `render:${w.pick.destination}:${w.pick.ideaId}`;
/** In the order things happen: each video starts rendering while the next one is being directed. */
const stagesOf = (work: Work[]): StageSpec[] => work.flatMap((w) => [
  ...(w.cutId ? [] : [{ id: directing(w), label: `Directing ${w.name}`, weight: 2 }]),
  ...(w.rendered ? [] : [{ id: rendering(w), label: `Rendering ${w.name}`, weight: 5 }]),
]);

/** Reads the topic, picks the stories, and lists the work: one direction and one render for each cut. */
async function choose(kit: Kit, t: TaskContext, request: MakeRequest): Promise<Work[]> {
  const first: StageSpec[] = [
    { id: 'research', label: 'Checking what is moving in this topic', weight: 1 },
    { id: 'ideas', label: 'Choosing stories', weight: 1 },
  ];
  t.stages(first);
  // Research runs while the sources are being read again and the writer warms up. Directing waits for it, because it changes the edits.
  const research = refreshResearch(kit, t, 'research', true);
  research.catch(() => undefined);
  void kit.services.writerSetUp();

  const wanted = request.matrix ? 3 : (request.count ?? request.platforms.length), asked = Boolean(request.ideaIds?.length || request.pairs?.length);
  let { project } = await kit.store.read(t.projectId);
  if (!asked && !project.ideas.some((i) => i.status !== 'rejected')) await proposeIdeas(kit, t, 'ideas');
  // Ideas that were there first have not been compared with research that was only done now.
  if (await research) await linkResearch(kit, t);
  const picks = await t.step('ideas', async (onProgress) => {
    ({ project } = await kit.store.read(t.projectId));
    let usable = project.ideas.filter((i) => i.status !== 'rejected');
    // Making cuts a second time should bring something new while there are ideas left.
    const unused = usable.filter((i) => i.status !== 'made');
    if (unused.length >= wanted) usable = unused;
    const suggested: Pick[] = [];
    if (!asked) {
      const ctx = await studioContext(kit, t, onProgress);
      ctx.project = { ...ctx.project, brief: { ...ctx.project.brief, platforms: request.platforms } };
      const studios = [...new Set(usable.map((i) => i.studio))] as StudioId[];
      for (const id of studios) suggested.push(...(await studioFor(kit, id)).pick(ctx, usable.filter((i) => i.studio === id)) as Pick[]);
    }
    const list = choosePicks({ request, ideas: asked ? project.ideas : usable, suggested });
    if (!list.length) throw new UserError('None of the ideas is strong enough to make a cut from.', { hint: 'Add more material, or choose an idea yourself.', retryable: false });
    return list;
  });
  if (!asked && !request.matrix && picks.length < wanted) t.warn(`Only ${plural(picks.length, 'idea')} ${picks.length === 1 ? 'was' : 'were'} strong enough, so CUT made ${plural(picks.length, 'cut')} instead of ${wanted}.`);

  t.title(`Making ${plural(picks.length, 'cut')}`);
  const work = picks.map((pick) => ({ pick, name: `${PLATFORM_NAMES[pick.destination]}: ${project.ideas.find((x) => x.id === pick.ideaId)!.title}` }));
  t.stages([...first, ...stagesOf(work)]);
  t.remember({ work });
  await kit.store.addVersion(t.projectId, `Before making ${plural(work.length, 'cut')}`, true);
  return work;
}

/** After a pause or a restart: whatever is directed is already in the project, and whatever is rendered is already on disk. */
function workLeft(t: TaskContext): Work[] {
  const work = structuredClone(t.memo.work) as Work[];
  t.stages(stagesOf(work));
  return work;
}

async function produce(kit: Kit, t: TaskContext, request: MakeRequest, work: Work[]): Promise<void> {
  const { exportKit } = await kit.services.use('exporter', 'exportKit');
  const undirected: string[] = [], unrendered: string[] = [];
  const save = () => {
    t.remember({ work });
    const made = work.filter((w) => w.cutId);
    t.result({ cutIds: made.map((w) => w.cutId!), picks: made.map((w) => ({ ...w.pick, cutId: w.cutId })) });
  };

  const direct = (w: Work) => t.step(directing(w), async (onProgress) => {
    const ctx = await studioContext(kit, t, onProgress), idea = ctx.project.ideas.find((i) => i.id === w.pick.ideaId);
    if (!idea) throw new UserError('The idea was removed in the meantime.', { retryable: false });
    const { project } = ctx, { destination } = w.pick, studio = await studioFor(kit, idea.studio);
    // A take's ids follow from its number, so numbers are not used twice, even when a cut in between was removed.
    const key = `${idea.id}/${destination}`, takes = (p: Project) => (p.settings.takes ?? {}) as Record<string, number>;
    let variation = Math.max(takes(project)[key] ?? 0, project.cuts.filter((c) => c.ideaId === idea.id && c.destination === destination).length), raw: CutPlan;
    do raw = await studio.direct(ctx, idea, { destination, variation: variation++, targetSec: project.brief.targetSec, ...(project.brief.look !== 'auto' && { look: project.brief.look }) }); while (raw.sequences.some((s) => project.sequences[s.id]) && variation < 200);
    const plan = await finishInLook(kit, t, project, ctx.projectDir, raw);
    const insert = (d: Project) => { insertPlans(d, [plan], project); d.settings.takes = { ...takes(d), [key]: variation }; };
    // Tried on a copy first, so a faulty direction is refused before it reaches the project.
    const trial = structuredClone(project);
    insert(trial);
    openProject(JSON.parse(JSON.stringify(trial)));
    await kit.store.change(t.projectId, `Make ${w.name}`, insert, { origin: 'director' });
    w.cutId = plan.cut.id;
    save();
  });

  const render = async (w: Work) => {
    // The current project, so edits made while earlier cuts were rendering are in the file.
    const { project, dir } = await kit.store.read(t.projectId);
    const cut = project.cuts.find((c) => c.id === w.cutId);
    if (!cut) { t.skip(rendering(w), 'This cut was removed in the meantime'); return; }
    const record = await t.step(rendering(w), () => exportKit({ project, projectDir: dir, sequenceId: cut.sequenceId, cutId: cut.id, settings: { ...DEFAULT_RENDER, quality: request.quality }, signal: t.signal, onProgress: renderProgress(t, rendering(w)) }));
    await publishExport(kit, t, record);
    w.rendered = true;
    save();
  };

  let videos: Promise<void> = Promise.resolve();
  try {
    for (const w of work) {
      if (!w.cutId) try { await direct(w); } catch (e) {
        if (t.signal.aborted) throw e;
        undirected.push(`${w.name}: ${errorText(e, kit)}`);
        t.skip(rendering(w), 'It could not be directed');
        continue;
      }
      if (!w.rendered) videos = videos.then(() => render(w)).catch((e) => { if (t.signal.aborted) throw e; unrendered.push(`${w.name}: ${errorText(e, kit)}`); });
      videos.catch(() => undefined); // awaited below; this only stops Node from calling it unhandled meanwhile
    }
  } finally { await videos.catch(() => undefined); }
  await videos;

  const directed = work.filter((w) => w.cutId);
  if (!directed.length) throw new UserError(work.length === 1 ? undirected[0] : `None of the ${work.length} cuts could be made. ${undirected[0]}`);
  if (unrendered.length && !work.some((w) => w.rendered)) throw new UserError(`The ${directed.length === 1 ? 'cut is' : 'cuts are'} in the project and can be edited, but rendering failed. ${unrendered[0]}`);
  for (const f of undirected) t.warn(f);
  for (const f of unrendered) t.warn(`Rendering failed. ${f}`);
}
