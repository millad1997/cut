/** Read-only questions the project page asks about a project. No React and no network, so they are easy to test. */
import { framesToSec, type Asset, type Brief, type Cut, type ExportRecord, type Job, type JobStage, type Platform, type Project, type Sequence, type StoryIdea } from '@cut/core';
import { url } from '../api.ts';
import { contentHash, openingHash } from '../lib/content-hash.ts';
import { clock, languageName } from '../lib/format.ts';

export const PLATFORM_NAME: Record<Cut['destination'], string> = { tiktok: 'TikTok', reels: 'Reel', shorts: 'Short', web: 'Web film', other: 'Film' };
export const ALL_PLATFORMS: Platform[] = ['tiktok', 'reels', 'shorts'];

export const importedAssets = (p: Project): Asset[] => Object.values(p.assets).filter((a) => a.origin === 'import');
export const studios = (p: Project): { web: boolean; film: boolean } => ({ web: p.sites.length > 0, film: importedAssets(p).length > 0 });
/** Something CUT can direct from right now: a site it has opened, or a file it can read. */
export const isUsable = (p: Project): boolean => p.sites.length > 0 || importedAssets(p).some((a) => !a.offline);

/** Finding stories runs under the kind of the studio it reads, so only its input tells it apart. */
export const isIdeasJob = (j: Job): boolean => j.input.only === 'ideas';

export function assetFacts(a: Asset): string {
  const dur = a.video?.durationSec ?? a.audio?.durationSec;
  const size = a.video ?? a.image;
  return [dur !== undefined && clock(dur), size && `${Math.round(size.width)}×${Math.round(size.height)}`, a.kind === 'video' && !a.audio && 'no sound'].filter(Boolean).join(', ');
}

// ───────────── ideas ─────────────

/**
 * Ideas in the order to show them. A project with both sources has ideas from up to three studios, so they take turns,
 * each studio offering its strongest next, instead of one studio filling the first page.
 */
export function bestIdeas(ideas: StoryIdea[]): StoryIdea[] {
  const usable = ideas.filter((i) => i.status !== 'rejected').sort((a, b) => b.score.total - a.score.total);
  const lanes = (['combined', 'website', 'footage'] as const).map((s) => usable.filter((i) => i.studio === s)).filter((l) => l.length);
  const out: StoryIdea[] = [];
  for (let n = 0; out.length < usable.length; n++) for (const l of lanes) if (l[n]) out.push(l[n]);
  return out;
}
/** A real picture from the source for this idea, or null when its evidence is only heard or read. */
export function ideaPicture(p: Project, idea: StoryIdea, width: number): string | null {
  for (const id of idea.evidence) {
    const e = p.evidence[id];
    if (!e) continue;
    const { assetId, captureId, t0 = 0 } = e.source;
    const cap = captureId ? p.captures[captureId] : undefined;
    if (cap?.frames.length) return url.file(p.id, cap.frames.findLast((f) => f.t <= t0 + 0.001)?.file ?? cap.frames[0].file);
    const asset = assetId ? p.assets[assetId] : undefined;
    if (asset?.kind === 'video' && !asset.offline) return url.assetFrame(p.id, asset.id, t0, width);
  }
  return null;
}
/** Where the idea's main evidence sits in the source, as something to open. */
export function ideaSource(p: Project, idea: StoryIdea): { assetId: string; t0: number; t1?: number } | { href: string } | null {
  for (const id of idea.evidence) {
    const s = p.evidence[id]?.source;
    if (s?.assetId && p.assets[s.assetId]) return { assetId: s.assetId, t0: s.t0 ?? 0, t1: s.t1 };
    const page = s?.url ?? (s?.captureId ? p.captures[s.captureId]?.finalUrl : undefined);
    if (page && /^https?:/.test(page)) return { href: page };
  }
  return null;
}

// ───────────── brief ─────────────

export const GOALS: Record<Brief['goal'], string> = { reach: 'Reach new people', sends: 'Get sent to friends', saves: 'Get saved', visits: 'Profile visits', clicks: 'Clicks', conversions: 'Sign-ups or sales' };
export const VOICES: Record<Brief['voice'], string> = { auto: 'CUT decides', captions: 'Text only', narration: 'Narration', voiceover: 'My voiceover', source: 'Original voices' };
export const CLEANUPS: Record<Brief['cleanup'], string> = { none: 'Leave speech as it is', light: 'Remove fillers and false starts', tight: 'Also shorten pauses' };
export const LENGTHS: { label: string; value: [number, number] }[] = [
  { label: '6 s loop', value: [5, 7] }, { label: '12–30 s', value: [12, 30] }, { label: '30–45 s', value: [30, 45] }, { label: '45–90 s', value: [45, 90] },
];
const lengthLabel = ([a, b]: [number, number]): string => LENGTHS.find((l) => l.value[0] === a && l.value[1] === b)?.label ?? (a === b ? `${a} s` : `${a}–${b} s`);

/** “emma” and “say:Samantha” are what the project stores. */
export const narratorName = (id: string): string => { const n = id.replace(/^say:/, ''); return n.charAt(0).toUpperCase() + n.slice(1); };

export type ChipField = 'audience' | 'topic' | 'language' | 'market' | 'goal' | 'targetSec' | 'voice' | 'look';
export function chipValue(b: Brief, f: ChipField, lookLabel: (id: string) => string): string {
  switch (f) {
    case 'audience': return b.audience || 'Anyone who fits the story';
    case 'topic': return b.topic || 'Taken from the source';
    case 'language': return languageName(b.language);
    case 'market': return !b.market || b.market === 'broad' ? 'Broad' : b.market;
    case 'goal': return GOALS[b.goal];
    case 'targetSec': return lengthLabel(b.targetSec);
    case 'voice': return b.narrator && (b.voice === 'auto' || b.voice === 'narration') ? `${VOICES[b.voice]}, ${narratorName(b.narrator)}` : VOICES[b.voice];
    case 'look': return b.look === 'auto' ? 'CUT decides per cut' : lookLabel(b.look);
  }
}

// ───────────── results ─────────────

export interface Result {
  cut: Cut; sequence: Sequence; idea?: StoryIdea;
  /** The file to play: one that matches the cut as it stands, or else the newest older one. */
  file?: ExportRecord;
  /** Why `file` differs from the cut: another opening was chosen, or something was edited. */
  stale?: 'opening' | 'edited';
  /** Every file made from this cut, newest first. */
  files: ExportRecord[];
  /** An up-to-date file for each opening. */
  openings: Record<string, ExportRecord | undefined>;
}
const watchable = (e: ExportRecord) => ['mp4', 'webm', 'mov'].includes(e.settings.container) && !e.settings.range && e.settings.captions !== 'only';

/** Matches files to cuts by content, so a file is only called current when it shows exactly what the project says now. */
export function results(p: Project, exports: ExportRecord[]): Result[] {
  return p.cuts.flatMap((cut): Result[] => {
    const sequence = p.sequences[cut.sequenceId];
    if (!sequence) return [];
    const files = exports.filter((e) => e.cutId === cut.id || e.sequenceId === cut.sequenceId);
    const playable = files.filter((e) => e.sequenceId === cut.sequenceId && watchable(e));
    const variants = sequence.openings?.variants ?? [];
    const openings = Object.fromEntries(variants.map((v) => { const h = openingHash(p, cut.sequenceId, v.id); return [v.id, playable.find((e) => e.contentHash === h)]; }));
    const now = contentHash(p, cut.sequenceId);
    const current = playable.find((e) => e.contentHash === now);
    const known = new Set(Object.values(openings).map((e) => e?.id));
    const file = current ?? playable[0];
    return [{ cut, sequence, idea: p.ideas.find((i) => i.id === cut.ideaId), file, ...(file && !current && { stale: known.has(file.id) ? 'opening' as const : 'edited' as const }), files, openings }];
  });
}

/** How far a running job is with one particular cut, or null when this cut is not part of it. */
export function progressOf(cut: Cut, jobs: Job[]): { label: string; value: number | null } | null {
  for (const j of jobs) {
    if (j.kind === 'render' && (j.input.cutId === cut.id || j.input.sequenceId === cut.sequenceId)) return { label: j.state === 'queued' ? 'Waiting its turn' : j.state === 'paused' ? 'Paused' : 'Making the video', value: j.progress };
    const ids = (j.kind === 'make' || j.kind === 'film') && Array.isArray(j.result?.cutIds) ? (j.result.cutIds as string[]) : [];
    const at = ids.indexOf(cut.id);
    if (at < 0) continue;
    const s = j.kind === 'film' ? j.stages.find((x) => x.id === 'render') : makeStage(j.stages, cut, at);
    if (!s || s.state === 'done' || s.state === 'failed' || s.state === 'skipped') continue;
    return { label: j.state === 'paused' ? 'Paused' : s.state === 'running' ? 'Making the video' : 'Next in line', value: s.state === 'running' ? (s.progress ?? null) : 0 };
  }
  return null;
}
/** A make job names its render stages after the platform and the idea, other jobs after the cut or by number; pieces that could not be directed have no cut. */
function makeStage(stages: JobStage[], cut: Cut, at: number): JobStage | undefined {
  return stages.find((s) => s.id === `render:${cut.id}` || s.id === `render:${cut.destination}:${cut.ideaId}`) ?? stages.filter((s) => /^render\d+$/.test(s.id) && s.detail !== 'It could not be directed')[at];
}

export const cutSeconds = (s: Sequence): number => framesToSec(s.duration, s.fps);
const RANK: Record<Cut['destination'], number> = { tiktok: 0, reels: 1, shorts: 2, web: 3, other: 4 };
/**
 * Results grouped by the run that made them. Newest batch first, so a new take never hides below old ones. Inside a batch, one row per idea with the platforms in a
 * fixed order. The job that made a cut says which batch it belongs to. Finished jobs are forgotten after a while; then
 * the order in the project decides, with a long pause or a repeated pair starting a new batch.
 */
export function batchResults(list: Result[], jobs: Job[] = []): Result[][] {
  const madeBy = new Map(jobs.flatMap((j) => (Array.isArray(j.result?.cutIds) ? (j.result.cutIds as string[]).map((id) => [id, j.id] as const) : [])));
  const batches: Result[][] = [];
  for (const r of list) {
    const now = batches.at(-1), last = now?.at(-1);
    const same = last && madeBy.get(last.cut.id) === madeBy.get(r.cut.id) && Date.parse(r.cut.createdAt) - Date.parse(last.cut.createdAt) < 10 * 60_000 && !now!.some((x) => x.cut.ideaId === r.cut.ideaId && x.cut.destination === r.cut.destination);
    if (same) now!.push(r); else batches.push([r]);
  }
  return batches.reverse().map((b) => {
    const ideas = [...new Set(b.map((r) => r.cut.ideaId))];
    const matrix = b.length > ideas.length;
    return [...b].sort((x, y) => (matrix ? ideas.indexOf(x.cut.ideaId) - ideas.indexOf(y.cut.ideaId) : 0) || RANK[x.cut.destination] - RANK[y.cut.destination]);
  });
}
