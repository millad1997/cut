import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { collectDeps, ResearchSnapshot, type Cut, type Deps, type ExportRecord, type Progress, type Project, type StoryIdea, type Studio, type StudioContext, type Writer } from '@cut/core';
import type { Prefs } from '../db.ts';
import { describeError, UserError } from '../errors.ts';
import type { EventHub } from '../events.ts';
import type { ExportShelf } from '../exports.ts';
import { readJson, writeAtomic } from '../files.ts';
import type { TaskContext } from '../jobs.ts';
import type { RenderProgress, Services } from '../services.ts';
import { patient } from '../patience.ts';
import type { ProjectStore } from '../store.ts';

/** What every pipeline works with. */
export interface Kit { store: ProjectStore; services: Services; events: EventHub; exports: ExportShelf; prefs: Prefs; log(message: string, error?: unknown): void }
export type StudioId = Studio['id'];

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
/** What went wrong, as a sentence for a job that carries on without the part that failed. Nothing else would write down a fault nobody foresaw. */
export const errorText = (e: unknown, kit: Pick<Kit, 'log'>): string => {
  const d = describeError(e);
  if (d.unexpected) kit.log('Part of a job failed.', e);
  return d.hint ? `${d.message} ${d.hint}` : d.message;
};

// ── research ──

/** Research sends topic terms to public sites, so it runs only after the user turned it on and never for confidential projects. */
export function researchOn(p: Project): boolean { return p.settings.research === 'on' && !p.brief.confidential; }
export async function loadResearch(dir: string, p: Project): Promise<ResearchSnapshot | null> {
  if (!p.research) return null;
  const raw = await readJson(join(dir, 'research.json')).catch(() => null);
  const r = ResearchSnapshot.safeParse(raw);
  return r.success ? r.data : null;
}
export async function saveResearch(kit: Kit, projectId: string, snapshot: ResearchSnapshot): Promise<void> {
  const { dir, project } = await kit.store.read(projectId);
  const old = await loadResearch(dir, project);
  if (old && old.id !== snapshot.id) {
    await mkdir(join(dir, 'research'), { recursive: true });
    await writeAtomic(join(dir, 'research', `${old.retrievedAt.replace(/[^0-9T-]/g, '')}-${old.id}.json`), JSON.stringify(old, null, 1));
  }
  await writeAtomic(join(dir, 'research.json'), JSON.stringify(snapshot, null, 1));
  await kit.store.change(projectId, 'Update research', (d) => { d.research = { file: 'research.json', frozen: snapshot.frozen, mode: snapshot.mode, retrievedAt: snapshot.retrievedAt }; }, { origin: 'system', undoable: false });
}
/** Decides which trend, if any, suits which idea, and records why. Without research there is nothing to record. */
export async function linkResearch(kit: Kit, t: TaskContext): Promise<void> {
  const { project, dir } = await kit.store.read(t.projectId);
  const known = project.brief.confidential ? null : await loadResearch(dir, project);
  if (!known || !project.ideas.length) return;
  try {
    const { applyToIdeas } = await kit.services.use('research', 'applyToIdeas');
    const r = applyToIdeas(known, project.ideas);
    if (!known.frozen) await saveResearch(kit, t.projectId, r.snapshot);
    await kit.store.change(t.projectId, 'Match ideas with research', (d) => {
      for (const f of r.fits) {
        const idea = d.ideas.find((i) => i.id === f.ideaId);
        if (!idea || idea.trendId || !f.trendId || f.ideaId === r.comparison?.ideaId) continue;
        idea.trendId = f.trendId;
        idea.evergreen = false;
      }
    }, { origin: 'system', undoable: false });
  } catch (e) { t.warn(`The ideas could not be compared with the research: ${errorText(e, kit)}`); }
}

const FRESH_MS = 12 * 3600_000;
/**
 * Runs research when it is on and due, and says whether it did. A failure never stops the edit: the caller continues with what it had.
 * `asked` is false where work goes on by itself after a source was added. The topic was guessed a moment ago and nobody has seen the
 * words that would be sent, so that waits until somebody presses a button on the page that shows them.
 */
export async function refreshResearch(kit: Kit, t: TaskContext, stage: string, asked: boolean): Promise<boolean> {
  const { dir, project } = await kit.store.read(t.projectId), not = (why: string) => { t.skip(stage, why); return false; };
  if (project.brief.confidential) return not('Off for confidential projects');
  if (!researchOn(project)) return not('Research is off');
  if (!asked) return not('Waits until you make cuts, so that you see first which words are sent');
  const known = await loadResearch(dir, project);
  if (known?.frozen) return not(`Frozen on ${known.retrievedAt.slice(0, 10)}`);
  if (known && Date.now() - Date.parse(known.retrievedAt) < FRESH_MS) return not('Checked earlier today');
  try {
    await t.step(stage, async (onProgress) => {
      const { runResearch } = await kit.services.use('research', 'runResearch');
      await saveResearch(kit, t.projectId, await runResearch({ project, projectDir: dir, signal: t.signal, onProgress }));
    });
    return true;
  } catch (e) {
    if (t.signal.aborted) throw e;
    t.warn(`Research did not finish, so ${known ? `the snapshot from ${known.retrievedAt.slice(0, 10)}` : 'evergreen storytelling'} is used: ${errorText(e, kit)}`);
    return false;
  }
}

// ── what a cut rests on ──

export function evidenceOf(p: Project, cut: Cut): Set<string> {
  const used = new Set(p.ideas.find((i) => i.id === cut.ideaId)?.evidence ?? []);
  if (cut.promise?.evidenceId) used.add(cut.promise.evidenceId);
  for (const id of depsOf(p, cut).sequences) for (const t of p.sequences[id]?.tracks ?? []) for (const c of t.clips) if (c.evidenceId) used.add(c.evidenceId);
  return used;
}
export function depsOf(p: Project, cut: Cut): Deps {
  const out: Deps = { assets: new Set(), captures: new Set(), sequences: new Set() };
  // Every opening counts, not only the one that is switched on.
  for (const id of [cut.sequenceId, ...(p.sequences[cut.sequenceId]?.openings?.variants.map((v) => v.sequenceId) ?? [])]) {
    if (!p.sequences[id]) continue;
    const d = collectDeps(p, id);
    for (const k of ['assets', 'captures', 'sequences'] as const) for (const x of d[k]) out[k].add(x);
  }
  return out;
}

// ── studios ──

/** One allowance per job, however many times its steps ask for a writer. */
const waits = new WeakMap<TaskContext, Writer>();
export const studioContext = async (kit: Kit, t: TaskContext, onProgress: Progress): Promise<StudioContext> => {
  const { project, dir } = await kit.store.read(t.projectId);
  const [writer, narrator, research] = await Promise.all([kit.services.writer(project), kit.services.narrator(), loadResearch(dir, project)]);
  if (writer && !waits.has(t)) waits.set(t, patient(writer));
  return { project, projectDir: dir, writer: writer && waits.get(t)!, narrator: narrator && (narrator.local || !project.brief.confidential) ? narrator : null, research: project.brief.confidential ? null : research, mayChange: kit.store.demos.grant(t.projectId), signal: t.signal, onProgress };
};
export async function studioFor(kit: Kit, id: StudioId): Promise<Studio> { return (await kit.services.use(id, 'studio')).studio; }

/** Which studios have something to work with. */
export function studiosOf(p: Project): StudioId[] {
  const evidence = Object.values(p.evidence);
  const website = p.sites.length > 0 || Object.keys(p.captures).length > 0;
  const footage = evidence.some((e) => e.studio === 'footage') || Object.values(p.assets).some((a) => a.origin === 'import' && a.kind === 'video');
  return [...(website && footage ? (['combined'] as const) : []), ...(website ? (['website'] as const) : []), ...(footage ? (['footage'] as const) : [])];
}

/** Asks each studio for ideas and stores them. Ideas the user picked, or that already became a cut, are kept. */
export async function proposeIdeas(kit: Kit, t: TaskContext, stage: string, only?: StudioId[]): Promise<StoryIdea[]> {
  return t.step(stage, async (onProgress) => {
    const { project } = await kit.store.read(t.projectId);
    const studios = studiosOf(project).filter((s) => !only || only.includes(s));
    if (!studios.length) throw new UserError('There is nothing to make a story from yet.', { hint: 'Add a website address or some footage first.', retryable: false });
    const found: StoryIdea[] = [], answered = new Set<StudioId>();
    let failure: unknown;
    for (const id of studios) {
      try {
        const studio = await studioFor(kit, id);
        found.push(...await studio.propose(await studioContext(kit, t, onProgress)));
        answered.add(id);
      } catch (e) {
        if (t.signal.aborted || studios.length === 1) throw e;
        failure = e;
        t.warn(`${id === 'combined' ? 'Ideas that combine the website with the footage' : `Ideas from the ${id}`} are missing: ${errorText(e, kit)}`);
      }
    }
    if (!answered.size) throw failure;
    await kit.store.change(t.projectId, 'New story ideas', (d) => {
      const inUse = new Set(d.cuts.map((c) => c.ideaId));
      const kept = d.ideas.filter((i) => !answered.has(i.studio) || i.status === 'selected' || i.status === 'made' || inUse.has(i.id));
      d.ideas = [...kept, ...found.filter((f) => !kept.some((k) => k.id === f.id))];
    }, { origin: 'system', undoable: false });
    await linkResearch(kit, t);
    const usable = found.filter((i) => i.status !== 'rejected');
    if (!usable.length) t.warn(found[0]?.rejectedReason ? `No idea was strong enough. ${found[0].rejectedReason}` : 'No idea was strong enough to suggest.');
    t.result({ ideas: usable.length, rejected: found.length - usable.length });
    return usable;
  });
}

// ── rendering ──

/**
 * Turns the exporter's frame counts into a job stage. After the picture is drawn it still writes a version without music,
 * covers and notes, and checks the file; that is the last tenth, and the bar never moves back while it happens.
 */
export function renderProgress(t: TaskContext, stage: string): (p: RenderProgress) => void {
  let drawn = false;
  return (p) => {
    const progress = drawn || p.total <= 1 ? undefined : (0.9 * p.frame) / p.total;
    if (p.total > 1 && p.frame >= p.total) drawn = true;
    t.update(stage, { state: 'running', ...(progress !== undefined && { progress }), detail: p.fps > 0 && p.frame < p.total ? `${p.stage}, ${p.fps.toFixed(p.fps < 10 ? 1 : 0)} frames a second` : p.stage });
  };
}

export async function publishExport(kit: Kit, t: TaskContext, record: ExportRecord): Promise<void> {
  const { dir } = await kit.store.read(t.projectId);
  await kit.exports.add(dir, record);
  kit.events.emit({ type: 'export', projectId: t.projectId, export: record });
  const exports = [...((t.memo.exports as string[] | undefined) ?? []), record.id];
  t.remember({ exports });
  t.result({ exports });
}
