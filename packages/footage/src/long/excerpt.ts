/**
 * Short cuts from approved selects. The passage a person approved, with its nudged ends, is the story; the footage studio
 * directs it like any other. Every excerpt keeps the source seconds it came from and a link to the master, and can be made
 * again while the parts somebody approved stay exactly as they are.
 */
import {
  captionClips, clipEnd, CUE_PRESETS, framesToSec, type Cut, type CutPlan, type Destination, type Evidence, type Project, type Sequence, type StoryIdea, type StudioContext, type TextClip, type TimedWord, type Vec4, type VideoClip,
} from '@cut/core';
import { direct } from '../direct.ts';
import type { Line } from '../lines.ts';
import { evidence, type Reel } from '../material.ts';
import { voiceOf } from '../people.ts';
import { frame, personFor } from '../reframe.ts';
import { punch, type Beat, type Story } from '../stories.ts';
import { ideasFrom } from '../studio.ts';
import { readFor, type Reading } from './scenes.ts';
import { compareExcerpt, EXCERPT_PARTS, frameNear, keptParts, longform, masterFor, PART_NAME, pictureIn, sameMusic, sourceSpan, toEvent, type ExcerptPart, type Select } from './model.ts';

const within = (l: Pick<Line, 't0' | 't1'>, t0: number, t1: number) => (l.t0 + l.t1) / 2 >= t0 && (l.t0 + l.t1) / 2 <= t1;
/** The approved passage as a story: beats that were found stay what they are, sentences somebody added are kept for certain. */
export function storyOf(s: Pick<Select, 'key' | 'assetId' | 't0' | 't1' | 'own'>, reel: Reel, all: Story[]): { story: Story; evidence: Evidence[] } {
  const own = all.filter((x) => x.assetIds[0] === s.assetId), base = own.find((x) => x.key === s.key.split(/[~+]/)[0]) ?? own.map((x) => ({ x, n: x.beats.flatMap((b) => b.lines).filter((l) => within(l, s.t0, s.t1)).length })).sort((a, b) => b.n - a.n)[0]?.x;
  const lines = reel.lines.filter((l) => (!l.off || (s.own && (l.off.kind === 'asked' || l.off.kind === 'excluded'))) && within(l, s.t0, s.t1)), extra: Evidence[] = [];
  if (!lines.length) throw new Error('Nothing is said between the ends of this select. Move them apart, or choose another passage.');
  const known = base?.beats.flatMap((b) => b.lines.map((l) => l.id)) ?? [];
  // Untouched: the story exactly as it was found.
  if (base && known.length === lines.length && lines.every((l) => known.includes(l.id)) && base.beats.every((b) => b.t0 >= s.t0 - 0.5 && b.t1 <= s.t1 + 1.5)) return { story: { ...base, key: s.key }, evidence: [] };
  const beats: Beat[] = [], from = own.flatMap((x) => x.beats.map((b) => ({ b, base: x === base }))), used = new Set<string>();
  for (const { b, base: main } of from) {
    const kept = b.lines.filter((l) => !used.has(l.id) && lines.some((x) => x.id === l.id));
    if (!kept.length) continue;
    for (const l of kept) used.add(l.id);
    beats.push({ ...b, role: main ? b.role : b.role === 'setup' ? 'context' : b.role === 'payoff' || b.role === 'button' ? 'turn' : b.role, lines: kept, t0: kept[0].t0, t1: kept[kept.length - 1].t1, need: main ? b.need : 1 });
  }
  for (const l of lines) if (!used.has(l.id)) beats.push({ role: 'turn', kind: 'say', assetId: s.assetId, t0: l.t0, t1: l.t1, lines: [l], evidenceId: '', need: 1 });
  beats.sort((a, b) => a.t0 - b.t0);
  for (const b of beats) {
    if (b.evidenceId && b.lines.length === (from.find((x) => x.b.evidenceId === b.evidenceId)?.b.lines.length ?? -1)) continue;
    const quote = b.lines.map((l) => l.text).join(' '), e = evidence(reel.asset, { kind: 'speech', claim: `Somebody says: “${quote}”`, basis: 'quoted', roles: b.role === 'payoff' ? ['payoff'] : b.role === 'setup' ? ['setup'] : ['context'], t0: b.t0, t1: b.t1, quote, strength: 0.6 });
    b.evidenceId = e.id; extra.push(e);
  }
  const first = beats[0], asks = first.lines.some((l) => l.tags.has('question'));
  // What opens the passage is its question; a question further on is part of the telling.
  beats.forEach((b, i) => { if (b.role === 'setup' && beats.slice(0, i).some((x) => x.role !== 'setup')) b.role = 'attempt'; });
  if (asks && beats.length > 1) first.role = 'setup'; else if (beats.length === 1 || beats.every((b) => b.role === 'setup')) beats[beats.length - 1].role = 'payoff';
  const rest = beats.filter((b) => b.role !== 'setup'), paid = rest.find((b) => b.role === 'payoff') ?? rest[rest.length - 1], texts = lines.map((l) => l.text), strongest = [...lines].sort((a, b) => punch(b) - punch(a))[0];
  const shape: Story['shape'] = 'exchange', keep = base?.shape === 'exchange';
  return { story: { key: s.key, shape, archetype: keep ? base!.archetype : 'moment', assetIds: [s.assetId], title: keep ? base!.title : strongest.text.replace(/[.!?]$/, ''), beats, premise: base && texts.includes(base.premise) && base.beats[0].t0 <= lines[0].t0 + 0.1 ? base.premise : (lines.find((l) => l.tags.has('question') && l.t0 - lines[0].t0 < 10) ?? lines[0]).text, suspects: [], inserts: base?.inserts ?? [], payoffId: paid.evidenceId, strength: base?.strength ?? 0.6, ...(base?.who && { who: base.who }) }, evidence: extra };
}

export interface ExcerptPlan extends CutPlan { idea: StoryIdea }
export async function directSelect(ctx: StudioContext, s: Select, o: { destination: Destination; targetSec: [number, number]; variation: number; look?: string }, reading?: Reading): Promise<ExcerptPlan> {
  const r = reading ?? (await readFor(ctx)), reel = r.reels.get(s.assetId);
  if (!reel?.transcript) throw new Error('The recording this select came from is no longer in the project, or has no transcript.');
  const { story, evidence: added } = storyOf(s, reel, r.stories), facts = { ...r.evidence, ...ctx.project.evidence, ...Object.fromEntries(added.map((e) => [e.id, e])) };
  const idea: StoryIdea = { ...ideasFrom(story, facts)[0], status: 'selected' };
  delete idea.rejectedReason;
  const project: Project = { ...ctx.project, evidence: facts };
  const plan = await direct({ ...ctx, project }, idea, { destination: o.destination, targetSec: o.targetSec, variation: o.variation, ...(o.look && { look: o.look }) }, story);
  const need = new Set([...idea.evidence, ...story.beats.map((b) => b.evidenceId)]);
  plan.evidence = [...need].map((id) => facts[id]).filter((e) => e && !ctx.project.evidence[e.id]);
  const closer = throughAngles(ctx.project, r, s.assetId, plan.sequences);
  if (closer.length) plan.cut.direction = { ...plan.cut.direction, shots: `${plan.cut.direction.shots} ${closer.map((a) => `“${a}”`).join(' and ')} ${closer.length === 1 ? 'gives' : 'give'} the nearer view, in step with the sound.` };
  linkToSource(ctx.project, plan.sequences[0], s);
  return { ...plan, idea };
}
/** When another camera at the same event was closer to whoever is in a shot, the shot is taken from that camera at the same moment. Returns the cameras that were used. */
export function throughAngles(p: Project, r: Reading, assetId: string, sequences: Sequence[]): string[] {
  const g = Object.values(longform(p).groups).find((x) => x.soundId === assetId), own = r.reels.get(assetId), used = new Set<string>();
  if (!g || !own) return [];
  const sound = g.angles.find((a) => a.assetId === assetId);
  for (const seq of sequences) for (const t of seq.tracks) for (const c of t.clips) {
    if (c.kind !== 'video' || c.assetId !== assetId || c.timeMap || !sound) continue;
    const sec = framesToSec(c.duration, seq.fps) * c.speed, mid = c.sourceIn + sec / 2, now = (Array.isArray(c.crop) ? c.crop : c.crop && 'keys' in c.crop ? c.crop.keys[0].v : [0, 0, 1, 1]) as Vec4, at = now[0] + now[2] / 2;
    const near = (x: (typeof own.analysis.people)[number]) => Math.abs(centre(x, mid) - at), who = own.analysis.people.filter((x) => voiceOf(x, mid) && near(x) < now[2] / 2).sort((x, y) => near(x) - near(y))[0], talks = talker(own, c.sourceIn, c.sourceIn + sec);
    // Whoever talks and is not in this camera's picture at all is shown by a camera that has them.
    const away = talks !== undefined && sound.shows[talks] === undefined, voice = away ? talks : who && voiceOf(who, mid);
    // Two people in one frame stay in the frame that was composed for both.
    if (!voice || (!away && own.analysis.people.filter((x) => near(x) < now[2] / 2 - 0.02).length > 1)) continue;
    const best = g.angles.filter((x) => x.assetId !== assetId && (away || !x.wide) && (x.shows[voice] ?? 0) > (sound.shows[voice] ?? 0) * 1.25).sort((x, y) => Number(x.wide) - Number(y.wide) || y.shows[voice] - x.shows[voice])[0], reel = best && r.reels.get(best.assetId), size = best && p.assets[best.assetId]?.video;
    if (!best || !reel || !size) continue;
    const from = pictureIn(p, best, toEvent(sound, c.sourceIn), c.duration, seq.fps), to = from + sec * best.rate;
    if (from < 0.05 || to > size.durationSec - 0.05) continue;
    const shot = frame(reel.analysis, size, { type: 'person', ...(best.wide && { speaker: reel.analysis.people.some((x) => voiceOf(x, from) === voice) ? voice : undefined }) }, from, to, { aspect: c.box[0] / c.box[1], zoom: now[3] > 0.9 ? 1 : 0.88 });
    Object.assign(c, { assetId: best.assetId, sourceIn: from, speed: c.speed * best.rate, angle: best.assetId, crop: keyed(shot.crop, seq, c.speed) });
    used.add(best.label);
  }
  return [...used];
}
/** Who does most of the talking in a stretch, when it is clearly one person. */
function talker(r: Reel, t0: number, t1: number): string | undefined {
  const sec = new Map<string, number>(); for (const l of r.lines) { const n = Math.min(l.t1, t1) - Math.max(l.t0, t0); if (l.speaker && n > 0) sec.set(l.speaker, (sec.get(l.speaker) ?? 0) + n); }
  const [first, second] = [...sec].sort((a, b) => b[1] - a[1]);
  return first && first[1] >= 0.6 && first[1] > (second?.[1] ?? 0) * 2 ? first[0] : undefined;
}
const keyed = (crop: ReturnType<typeof frame>['crop'], seq: Sequence, speed: number): VideoClip['crop'] => (typeof crop[0] === 'object' ? { keys: (crop as { t: number; crop: Vec4 }[]).map((k) => ({ f: Math.round((k.t * seq.fps.num) / seq.fps.den / speed), v: k.crop })) } : (crop as Vec4));
/** Writes where an excerpt came from into it, and links it to the master of that recording. */
export function linkToSource(p: Project, seq: Sequence, s: Pick<Select, 'id' | 'assetId' | 't0' | 't1'>): void {
  const m = masterFor(p, s.assetId);
  seq.markers = [...seq.markers.filter((x) => !x.data?.excerpt), { id: `mk_from_${seq.id}`, frame: 0, label: `From ${p.assets[s.assetId]?.name ?? 'the recording'}`, kind: 'note', data: { excerpt: { assetId: s.assetId, t0: s.t0, t1: s.t1, selectId: s.id } } }];
  if (!m) return;
  const g = m.info.groupId ? longform(p).groups[m.info.groupId] : undefined, a = g?.angles.find((x) => x.assetId === s.assetId), z = g?.angles.find((x) => x.assetId === m.info.assetId), move = (t: number) => (a && z ? ((t - a.offset) / a.rate) * z.rate + z.offset : t), from = frameNear(m.sequence, m.info, move(s.t0));
  seq.parent = { sequenceId: m.sequence.id, from, to: Math.max(from + 1, frameNear(m.sequence, m.info, move(s.t1))) };
}

// ───────────────────────────── making one again ─────────────────────────────

export interface Regenerated { sequences: Sequence[]; /** Opening timelines that are no longer used. */ gone: string[]; cut: Cut; evidence: Evidence[]; idea: StoryIdea; kept: ExcerptPart[]; changed: string[] }
/**
 * A new version of one excerpt under the same id. Approved parts are carried over untouched. When the edit points are among
 * them, the timeline itself stays and the rest is laid onto it again; otherwise the passage is edited anew.
 */
export async function regenerate(ctx: StudioContext, cutId: string, s: Select, o: { targetSec: [number, number]; variation: number; look?: string }): Promise<Regenerated> {
  const p = ctx.project, cut = p.cuts.find((c) => c.id === cutId), old = cut && p.sequences[cut.sequenceId];
  if (!cut || !old) throw new Error('That cut is no longer in the project.');
  const kept = keptParts(old), r = await readFor(ctx), fresh = await directSelect(ctx, s, { destination: cut.destination, ...o }, r), next = fresh.sequences[0];
  /** What is really different, read from the two timelines and not from the plan. */
  const differs = (now: Sequence[]): string[] => {
    const q: Project = { ...p, sequences: { ...p.sequences, ...Object.fromEntries(now.map((x) => [x.id, x])) } }, c = compareExcerpt(p, q, old.id), words = (y: Project) => JSON.stringify([y.sequences[old.id], ...(y.sequences[old.id].openings?.variants ?? []).map((v) => y.sequences[v.sequenceId])].flatMap((x) => x?.tracks.flatMap((t) => t.clips.flatMap((k) => (k.kind === 'text' ? [[k.text, k.style, k.start, k.duration]] : []))) ?? []));
    const real = [...EXCERPT_PARTS.filter((k) => c[k] === 'changed' && !(k === 'music' && kept.includes('music') && sameMusic(old, q.sequences[old.id]))).map((k) => PART_NAME[k].toLowerCase()), ...(words(p) !== words(q) ? ['words on screen'] : [])];
    // Another look is only a difference when something can be seen of it.
    return real.length && fresh.cut.look !== cut.look ? [...real, 'look'] : real;
  };
  if (!kept.includes('trims')) {
    const main: Sequence = { ...next, id: old.id, name: old.name, locks: [] };
    if (kept.includes('music')) keepMusic(old, main);
    const locks = old.locks.filter((l) => l.what.every((w) => w === 'music'));
    // The same music under a cut of another length: the approval is written down again for the new timeline.
    main.locks = locks.map((l) => ({ ...l, id: `lock_music_${old.id}_${o.variation}`, to: Math.min(l.to, main.duration), trackIds: main.tracks.filter((t) => t.clips.some((c) => 'bus' in c && c.bus === 'music')).map((t) => t.id) }));
    linkToSource(p, main, s);
    const now = [main, ...fresh.sequences.slice(1)];
    return { sequences: now, gone: (old.openings?.variants ?? []).map((v) => v.sequenceId), cut: { ...fresh.cut, id: cut.id, sequenceId: old.id, name: cut.name, createdAt: cut.createdAt, approved: false }, evidence: fresh.evidence ?? [], idea: fresh.idea, kept, changed: differs(now) };
  }

  // ── on the approved edit points ──
  const all = [old, ...(old.openings?.variants ?? []).map((v) => p.sequences[v.sequenceId]).filter((x) => !!x)], from = [next, ...fresh.sequences.slice(1)];
  const sequences = all.map((x): Sequence => {
    const seq = structuredClone(x), model = seq.role === 'opening' ? from[1] ?? next : next;
    if (!kept.includes('captions')) restyleCaptions(seq, next);
    if (!kept.includes('framing')) reframeShots(seq, p, r, o.variation);
    if (!kept.includes('music') && seq.id === old.id) freshMusic(seq, next);
    restyleWords(seq, model, next);
    return seq;
  });
  linkToSource(p, sequences[0], s);
  const changed = differs(sequences);
  return { sequences, gone: [], cut: { ...cut, ...(changed.length && { look: fresh.cut.look, approved: false }) }, evidence: fresh.evidence ?? [], idea: fresh.idea, kept, changed };
}

const beds = (s: Sequence) => s.tracks.flatMap((t) => t.clips.filter((c) => (c.kind === 'synth' || c.kind === 'audio') && c.bus === 'music'));
/** The approved music under a new edit: the same clips, longer or shorter at their end only. */
function keepMusic(old: Sequence, main: Sequence): void {
  const mine = structuredClone(beds(old)), track = old.tracks.find((t) => t.clips.some((c) => 'bus' in c && c.bus === 'music'));
  for (const t of main.tracks) t.clips = t.clips.filter((c) => !((c.kind === 'synth' || c.kind === 'audio') && c.bus === 'music'));
  main.tracks = main.tracks.filter((t) => t.clips.length);
  if (!mine.length || !track) return;
  for (const c of mine) if (clipEnd(c) > main.duration) c.duration = main.duration - c.start;
  const last = mine[mine.length - 1];
  if (last.kind === 'synth' && clipEnd(last) < main.duration) last.duration = main.duration - last.start;
  main.tracks.push({ ...structuredClone(track), clips: mine.filter((c) => c.duration > 0) });
}
function freshMusic(seq: Sequence, next: Sequence): void {
  const had = seq.tracks.findIndex((t) => t.clips.some((c) => 'bus' in c && c.bus === 'music')), mine = structuredClone(beds(next)).map((c) => ({ ...c, duration: Math.min(c.duration, seq.duration - c.start) })).filter((c) => c.duration > 0);
  for (const c of mine) if (c.kind === 'synth' && c === mine[mine.length - 1]) c.duration = seq.duration - c.start;
  for (const t of seq.tracks) t.clips = t.clips.filter((c) => !((c.kind === 'synth' || c.kind === 'audio') && c.bus === 'music'));
  const track = next.tracks.find((t) => t.clips.some((c) => 'bus' in c && c.bus === 'music'));
  if (track && mine.length) { const t = { ...structuredClone(track), clips: mine }; if (had >= 0) seq.tracks[had] = { ...t, id: seq.tracks[had].id }; else seq.tracks.push(t); } else if (had >= 0) seq.tracks.splice(had, 1);
}
/** The same words at the same moments, grouped and styled the way the new direction does it. Corrected wording stays corrected. */
function restyleCaptions(seq: Sequence, next: Sequence): void {
  const model = next.tracks.find((t) => t.kind === 'caption'), mine = model?.clips.flatMap((c) => (c.kind === 'caption' ? [c] : [])) ?? [];
  if (!model || !mine.length) return;
  const usual = mine.map((c) => c.words.length).sort((a, b) => a - b)[mine.length >> 1] || 6, preset = usual <= 3 ? CUE_PRESETS.punchy : usual <= 8 ? CUE_PRESETS.standard : CUE_PRESETS.subtitle, sample = mine[mine.length >> 1];
  for (const t of seq.tracks) {
    if (t.kind !== 'caption') continue;
    const words = t.clips.flatMap((c): TimedWord[] => { if (c.kind !== 'caption' || !c.words.length) return []; const text = c.text.split(/\s+/).filter(Boolean), same = text.length === c.words.length; return c.words.map((w, i) => ({ t0: framesToSec(c.start + w.f0, seq.fps), t1: framesToSec(c.start + w.f1, seq.fps), text: same ? text[i] : w.text, speaker: c.speaker })); });
    if (!words.length) continue;
    const silent = t.clips.filter((c) => c.kind === 'caption' && !c.words.length);
    Object.assign(t, { captionStyle: model.captionStyle, captionY: model.captionY, captionMaxWidth: model.captionMaxWidth });
    t.clips = [...captionClips(words, seq.fps, preset).map((c) => ({ ...c, ...(sample.style && { style: sample.style }), ...(sample.y !== undefined && { y: sample.y }) })), ...silent].sort((a, b) => a.start - b.start);
    for (let i = 0; i + 1 < t.clips.length; i++) if (clipEnd(t.clips[i]) > t.clips[i + 1].start) t.clips[i].duration = Math.max(1, t.clips[i + 1].start - t.clips[i].start);
  }
}
/** Every shot shows the same seconds in the same place, framed again: closer where it was wide, wider where it was close. */
function reframeShots(seq: Sequence, p: Project, r: Reading, variation: number): void {
  let n = variation;
  for (const t of seq.tracks) for (const c of t.clips) {
    if (c.kind !== 'video' || c.timeMap) continue;
    const reel = r.reels.get(c.assetId), v = p.assets[c.assetId]?.video;
    if (!reel || !v || !reel.analysis.people.length) continue;
    const sec = framesToSec(c.duration, seq.fps) * c.speed, mid = c.sourceIn + sec / 2, aspect = c.box[0] / c.box[1], now = (Array.isArray(c.crop) ? c.crop : c.crop && 'keys' in c.crop ? c.crop.keys[0].v : null) as Vec4 | null, high = now ? now[3] : 1;
    // Whoever is in the middle of the frame now stays the subject.
    const at = now ? now[0] + now[2] / 2 : 0.5, who = reel.analysis.people.filter((x) => personFor(reel.analysis, { type: 'person', speaker: voiceOf(x, mid) }, mid) === x).sort((a, b) => Math.abs(centre(a, mid) - at) - Math.abs(centre(b, mid) - at))[0];
    if (!who || (now && Math.abs(centre(who, mid) - at) > now[2] / 2)) continue;
    const zoom = high > 0.9 ? 0.8 : n % 2 ? 1 : 0.92, shot = frame(reel.analysis, v, { type: 'person', speaker: voiceOf(who, mid) }, c.sourceIn, c.sourceIn + sec, { aspect, zoom });
    n++;
    c.crop = keyed(shot.crop, seq, c.speed);
  }
}
const centre = (x: Reading['material']['analyses'][string]['people'][number], t: number) => { const k = x.path.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a)); return k.box[0] + k.box[2] / 2; };
/** Headlines and labels keep their words and their time, and take the type of the new direction. */
function restyleWords(seq: Sequence, model: Sequence, main: Sequence): void {
  const texts = [model, main].flatMap((x) => x.tracks.flatMap((t) => t.clips.filter((c): c is TextClip => c.kind === 'text')));
  for (const t of seq.tracks) for (const c of t.clips) {
    if (c.kind !== 'text') continue;
    const like = texts.find((x) => x.role === c.role && x.text.replace(/\s+/g, ' ') === c.text.replace(/\s+/g, ' ')) ?? texts.find((x) => x.role === c.role);
    if (!like) continue;
    c.style = { ...like.style, size: Math.min(like.style.size, c.style.size * 1.15), align: c.style.align }; c.spans = [];
    if (like.animIn && c.animIn) c.animIn = like.animIn;
  }
}
export const describeKept = (kept: ExcerptPart[]): string => (kept.length ? `Kept: ${kept.map((k) => PART_NAME[k].toLowerCase()).join(', ')}.` : 'Nothing was approved, so all of it was made again.');
export { sourceSpan };
