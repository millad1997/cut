/**
 * Directs one found story for one destination. Each destination gets its own order of shots, its own use of the original
 * sound, its own words on screen and its own ending; the facts and the chronology inside the body stay the same.
 */
import type { Anim, CutPlan, DirectOptions, StoryIdea, StudioContext } from '@cut/core';
import { join } from 'node:path';
import { synth } from '@cut/audio';
import { CutBuilder, cutScope, finishCut, fitText, guardLine, factsFrom, layoutFor, recipeFor, rightLimit, SAID, scaleStyle, type OpeningSpec, type Recipe, type TextSpot } from '@cut/director';
import { firstMove, resolveFile } from '@cut/media';
import { Cutter, STILL, type Framing, type Placed } from './cutter.ts';
import type { Line } from './lines.ts';
import { clock, materialOf, plain, reels, upper, type Reel } from './material.ts';
import { findStories, type Story } from './stories.ts';
import { PAUSE, type WayIn } from './ways-in.ts';
import { directArc, whyQuestion } from './direct-arc.ts';
import { directTries } from './direct-silent.ts';
import { directTalk } from './direct-talk.ts';

/** Part of the body: how long it takes, how much it matters, and how to lay it. */
export interface Scene { need: 1 | 2 | 3; sec: number; /** Shortest useful length, for passages that can be cut down. */ least?: number; lay(sec: number): void; name: string }
/** One way into the story, playable for any length between `min` and `max` seconds. */
export interface Opener { kind: 'problem' | 'result' | 'line'; label: string; hypothesis: string; min: number; max: number; build(c: Cutter, seconds: number): void }
export interface Directing { ctx: StudioContext; story: Story; idea: StoryIdea; recipe: Recipe; b: CutBuilder; c: Cutter; reel: Map<string, Reel>; warnings: string[]; facts: string[]; /** The longest length somebody asked for, when they did. */ asked?: number; /** How this cut ends, for its card. */ ending: string; /** The exact moment, in its recording, at which the part that matters starts to move. */ hit?: number; /** When hits land in the cut, seconds. */ hits?: number[] }

/** `given` is a story picked and trimmed by hand; without it, the one this idea rests on is looked up. */
export async function direct(ctx: StudioContext, idea: StoryIdea, options: DirectOptions, given?: Story): Promise<CutPlan> {
  // The brief's own range, handed on, is not a request for this cut: the recipe then chooses a part of it that suits the destination.
  const range = ctx.project.brief.targetSec, own = options.targetSec, special = own && (own[0] !== range[0] || own[1] !== range[1]) ? own : undefined, o = { ...options, targetSec: special };
  const asked = special?.[1] ?? (range[0] !== 12 || range[1] !== 30 ? range[1] : undefined);
  const material = await materialOf(ctx), found = findStories(material), story = given ?? longer(storyFor(idea, found.stories), found.stories, o.targetSec?.[0] ?? range[0]);
  if (!story) throw new Error('The part of the recording this idea rests on has changed or was removed. Look for stories again, then make this cut.');
  const evidence = Object.fromEntries(found.evidence.map((e) => [e.id, e])), missing = found.evidence.filter((e) => !ctx.project.evidence[e.id]);
  const known: StudioContext = { ...ctx, project: { ...ctx.project, evidence: { ...evidence, ...ctx.project.evidence } } };
  const recipe = soundFor(lookFor(recipeFor(o.destination, idea, known, o), known, idea, story, o), story);
  // The brief's upper limit is the limit; the recipe's shorter range is what each platform aims for.
  const scope = cutScope(known, idea, `${o.destination}${o.look ?? ''}${o.size ? `${o.size.width}x${o.size.height}` : ''}`, o.variation ?? 0), b = new CutBuilder({ project: known.project, recipe, name: `${idea.title}`, scope, size: o.size });
  const reel = new Map(reels(material).map((r) => [r.asset.id, r])), c = new Cutter(b, recipe, reel, known.project.brief.cleanup);
  const used = idea.evidence.map((id) => known.project.evidence[id]).filter((e) => !!e), d: Directing = { ctx: known, story, idea, recipe, b, c, reel, warnings: [], facts: factsFrom(used), asked, ending: 'Holds on the last picture.' };
  const voices = [...new Set(story.beats.flatMap((x) => x.lines.flatMap((l) => (l.speaker ? [l.speaker] : []))))];
  if (voices.length > 1) c.lead = voices.sort((p, q) => talkTime(story, q) - talkTime(story, p))[0];
  c.bare = story.assetIds.every((id) => !reel.get(id)?.asset.video);
  const moved = story.shape === 'tries' ? story.beats.find((x) => x.role === 'payoff' && x.box) : undefined, clip = moved && known.project.assets[moved.assetId];
  if (moved && clip) d.hit = (await firstMove(clip.derived.proxy ? join(ctx.projectDir, clip.derived.proxy) : resolveFile(clip.file, ctx.projectDir), moved.box!, moved.t0 - 0.6, moved.t0 + 1, { signal: ctx.signal }).catch(() => null)) ?? undefined;
  const openings = story.shape === 'arc' ? directArc(d) : story.shape === 'tries' ? directTries(d) : directTalk(d);
  const doubtful = story.beats.flatMap((x) => x.lines.flatMap((l) => (c.used.has(l.id) ? (reel.get(l.assetId)?.transcript?.words ?? []).slice(l.w0, l.w1).filter((w) => (w.conf ?? 1) < 0.9 && !w.flags?.includes('edited') && !reel.get(l.assetId)?.analysis.doubts?.some((x) => Math.abs(x.t0 - w.t0) < 0.06) && /\p{L}{4,}|\d/u.test(w.text)) : [])));
  // Words that were put right by a second listen, and words only the owner can fill in, come first: they are on screen.
  for (const x of c.open.values()) d.warnings.push(`This cut needs a word from you. At ${clock(x.t)} CUT heard something like “${x.heard}” and could not make ${x.name ? 'the name' : 'it'} out, so the subtitle says [${x.name ? 'name' : 'unclear'}]. Type the right word in the transcript, then make the cut again.`);
  for (const id of story.assetIds) for (const x of reel.get(id)?.analysis.doubts ?? []) if (x.wrote && story.beats.some((y) => y.lines.some((l) => c.used.has(l.id) && l.assetId === id && x.t0 >= l.t0 - 0.05 && x.t0 < l.t1))) d.warnings.push(`At ${clock(x.t0)} CUT heard “${x.heard}”, which is not a word, and wrote “${x.wrote}” because it sounds almost the same. Listen to it once.`);
  if (doubtful.length) d.warnings.push(`Listen to ${doubtful.length === 1 ? 'this word' : 'these words'} once. ${doubtful.length === 1 ? 'It was' : 'They were'} heard less clearly than the rest: ${doubtful.slice(0, 6).map((w) => `“${plain(w.text).replace(/[,;:]$/, '')}” at ${clock(w.t0)}`).join(', ')}.`);
  if (story.assetIds.some((id) => !reel.get(id)?.asset.video)) d.warnings.push('This recording has no picture, so the words are shown on a plain background. Add a photo or a clip to put behind them.');
  for (const x of story.beats) for (const u of reel.get(x.assetId)?.analysis.unusable ?? []) if (Math.min(u.t1, x.t1) - Math.max(u.t0, x.t0) > 0.2 && !d.warnings.some((w) => w.startsWith(u.why))) d.warnings.push(`${u.why} (${clock(u.t0)} in “${reel.get(x.assetId)!.asset.name}”)`);
  const shows = story.inserts.filter((i) => i.says && b.build().sequence.tracks.some((t) => t.clips.some((x) => x.kind === 'video' && x.assetId === i.assetId)));
  if (shows.length) d.warnings.push(`${shows.map((i) => `“${reel.get(i.assetId)!.asset.name}” is shown at “${i.says!.word}”`).join(', ')}. CUT matched the ${shows.length === 1 ? 'name' : 'names'}, not the picture, so check that ${shows.length === 1 ? 'it fits' : 'they fit'}.`);
  if (story.inserts.length && !story.inserts[0].says && usesInsert(b, story)) d.warnings.push(`The closer view comes from “${reel.get(story.inserts[0].assetId)!.asset.name}”. CUT matched it by colour and file order, so check that it shows the same thing.`);
  // Sentences of this story that are not in the cut, and the restarts around it, are listed with the pauses that were shortened.
  for (const x of story.beats) if (x.role !== 'setup' || story.shape === 'arc') for (const l of x.lines) if (!c.used.has(l.id)) c.removed.push({ assetId: l.assetId, from: l.t0, to: l.t1, why: x.skip ?? 'Left out to keep the cut short', text: l.text });
  for (const r of reel.values()) for (const l of r.lines) if (l.off && (l.off.kind === 'abandoned' || l.off.kind === 'take') && story.assetIds.includes(l.assetId)) c.removed.push({ assetId: l.assetId, from: l.t0, to: l.t1, why: l.off.why, text: l.text });
  c.recordRemoved();
  const payoff = b.promise?.paidAtFrame ?? 0;
  // The caption adds something to the video. Only for a before and after is the ending itself worth writing down.
  const plan = await finishCut(known, { idea: idea.archetype === 'comparison' && story.shape === 'arc' ? idea : { ...idea, payoff: '' }, recipe, builder: b, openings, evidence: missing.filter((e) => idea.evidence.includes(e.id) || story.beats.some((x) => x.evidenceId === e.id)), covers: [{ at: 0.4, label: 'Opening' }, { at: b.sec(payoff) + 0.5, label: 'Payoff' }], warnings: d.warnings });
  // The plain ground was chosen on purpose and is explained above.
  if (c.bare) plan.cut.warnings = plan.cut.warnings.filter((w) => !/screen is empty|Only the background is showing/.test(w));
  // What somebody with the same fault would type. The recording itself supplies the thing and what it does.
  const ask = story.shape === 'arc' ? whyQuestion(story.premise) : null, typed = ask && /^Why was (?:this|that|the|my|our) (.+?) (\p{L}+ing)\?$/u.exec(ask);
  if (typed && !plan.cut.post.searchPhrases.length) plan.cut.post.searchPhrases = [{ phrase: `why is my ${typed[1]} ${typed[2]}`, why: 'The question somebody with this fault would type, in the words of the recording. How often it is searched is not known.' }];
  plan.cut.direction = { ...plan.cut.direction, ...described(d, plan) };
  return plan;
}
/** What was really done, for the card: read from the finished timeline, not from the plan. */
function described({ recipe, story, reel, ending }: Directing, plan: CutPlan): Pick<CutPlan['cut']['direction'], 'opening' | 'shots' | 'ending'> {
  const main = plan.sequences[0], open = main.openings?.variants[0], pictures = main.tracks.filter((t) => t.kind === 'visual').flatMap((t) => t.clips).filter((x) => x.kind === 'video'), starts = new Set(pictures.map((x) => x.start)), sec = main.duration / (main.fps.num / main.fps.den);
  const near = story.inserts.filter((i) => pictures.some((x) => x.kind === 'video' && x.assetId === i.assetId)).map((i) => reel.get(i.assetId)!.asset.name), pairs = pictures.some((x) => pictures.some((y) => y !== x && y.start === x.start));
  return {
    opening: open ? `${open.label}. ${open.hypothesis}` : 'Starts straight away.',
    shots: `${starts.size} shots in ${Math.round(sec)} seconds, in the ${recipe.look.label} look. ${recipe.reasons.filter((x) => x.axis === 'pace').map((x) => `${x.choice}. ${x.because}`).join(' ')}${pairs ? ' Two pictures share the frame where both matter.' : ''}${near.length ? ` “${near.join('”, “')}” shows the detail up close.` : ''}`,
    ending,
  };
}
export const talkTime = (s: Story, v: string) => s.beats.flatMap((b) => b.lines).filter((l) => l.speaker === v).reduce((n, l) => n + l.t1 - l.t0, 0);
const usesInsert = (b: CutBuilder, s: Story) => b.build().sequence.tracks.some((t) => t.clips.some((x) => x.kind === 'video' && s.inserts.some((i) => i.assetId === x.assetId)));

/** For a longer piece: more of the same conversation, in the order it happened, each part with the question that led to it. */
export function longer(s: Story | null, all: Story[], least: number): Story | null {
  const length = (x: Story) => x.beats.reduce((n, b) => n + b.t1 - b.t0, 0);
  if (!s || s.shape !== 'exchange' || length(s) >= least * 0.9) return s;
  const own = [s], rest = all.filter((x) => x !== s && x.shape === 'exchange' && !x.weak && x.assetIds[0] === s.assetIds[0]);
  while (rest.length && own.reduce((n, x) => n + length(x), 0) < least) own.push(rest.shift()!);
  if (own.length === 1) return s;
  const others = own.slice(1).sort((a, b) => a.beats[0].t0 - b.beats[0].t0);
  return { ...s, beats: [...s.beats, ...others.flatMap((x) => x.beats.map((b) => (b.role === 'setup' ? { ...b, role: 'context' as const, need: 1 as const } : b.evidenceId === x.payoffId ? { ...b, role: 'turn' as const } : b)))] };
}
export function storyFor(idea: Pick<StoryIdea, 'evidence' | 'beats'>, stories: Story[]): Story | null {
  const has = new Set([...idea.evidence, ...idea.beats.flatMap((b) => (b.evidenceId ? [b.evidenceId] : []))]);
  const ranked = stories.map((s) => ({ s, n: s.beats.filter((b) => has.has(b.evidenceId)).length + (has.has(s.payoffId) ? 2 : 0) })).sort((a, b) => b.n - a.n);
  return ranked[0]?.n ? ranked[0].s : null;
}
/** When the sound itself is the proof, nothing is played under it. Talk keeps its music only where the look and the mood allow. */
function soundFor(r: Recipe, s: Story): Recipe {
  const heard = s.beats.some((b) => b.kind === 'hear'), tender = s.archetype === 'anecdote' || s.archetype === 'disagreement' || s.archetype === 'reaction';
  if (!r.bed || s.shape === 'tries' || (!heard && !(tender && r.destination !== 'reels'))) return r;
  return { ...r, bed: null, reasons: [...r.reasons.filter((x) => x.axis !== 'sound'), { axis: 'sound', choice: 'Original sound only', because: heard ? 'The difference has to be heard, so no music covers it.' : 'The pauses belong to this story, so no music fills them.' }] };
}

/**
 * Looks were drawn for screens as well as for people. Footage as wide as the film fills it, a page gives its picture most of the
 * height, because faces carry a recording, and a lesson for Shorts takes the look with numbered steps, so that the Reel and
 * the Short of one conversation never look like the same template. A look the user chose is only given a taller picture.
 */
function lookFor(r: Recipe, ctx: StudioContext, idea: StoryIdea, s: Story, o: DirectOptions): Recipe {
  const across = (w = 0, h = 1) => w > h * 1.3, wide = across(r.layout.width, r.layout.height), chosen = o.look ?? ctx.project.brief.look, free = !chosen || chosen === 'auto', take = o.variation ?? 0;
  const other = (look: string, because: string): Recipe => { const x = recipeFor(o.destination, idea, ctx, { ...o, look }); return { ...x, reasons: x.reasons.map((y) => (y.axis === 'look' ? { ...y, because } : y)) }; };
  let out = r;
  if (free && wide && r.look.framing.layout !== 'bleed' && s.assetIds.every((id) => { const v = ctx.project.assets[id]?.video; return across(v?.width, v?.height); })) out = other(take % 2 ? 'creator' : 'documentary', 'The footage is as wide as the film, so it fills the frame.');
  else if (free && !wide && o.destination === 'shorts' && s.archetype === 'tutorial' && r.look.framing.layout === 'page') out = other('fast-tutorial', 'Each piece of advice gets a number and stays up long enough to be used.');
  // The Short of a lesson has the numbered look, so its TikTok starts with the filmed one and offers the numbered one as another take.
  else if (free && !wide && o.destination === 'tiktok' && s.archetype === 'tutorial' && (r.look.id === 'fast-tutorial' || r.look.id === 'creator')) out = other(r.look.id === 'creator' ? 'fast-tutorial' : 'creator', r.look.id === 'creator' ? 'Numbered steps, as another take on the same lesson.' : 'It looks filmed by a person, which suits advice between two people.');
  if (wide || out.look.framing.layout !== 'page') return out;
  const [, top, , high] = out.layout.safe, look = { ...out.look, framing: { ...out.look.framing, split: Math.min(0.61, (top + high) / out.layout.height - 0.165) } };
  return { ...out, look, layout: layoutFor(look, o.destination, o.size, out.hookPlacement) };
}

/** Drops what matters least, then shortens passages, until the body fits. What the story needs is only touched when somebody asked for a very short piece. */
export function fit(scenes: Scene[], aim: number, most = aim): Scene[] {
  let list = [...scenes];
  // A story that is longer than the aim whatever is dropped keeps the small things that make it alive, such as somebody's "No."
  const must = scenes.reduce((s, x) => s + (x.need === 1 ? x.least ?? x.sec : 0), 0), budget = must > aim ? Math.max(aim, Math.min(most, must * 1.07 + 0.8)) : aim;
  const total = () => list.reduce((s, x) => s + x.sec, 0), slack = () => list.reduce((s, x) => s + (x.least !== undefined ? Math.max(0, x.sec - x.least) : 0), 0);
  for (const need of [3, 2] as const) while (total() > budget) { const out = list.filter((x) => x.need === need).sort((a, b) => b.sec - a.sec)[0]; if (!out) break; list = list.filter((x) => x !== out); }
  const over = total() - budget, give = slack();
  return over > 0 && give > 0 ? list.map((x) => (x.least !== undefined ? { ...x, sec: x.sec - Math.max(0, x.sec - x.least) * Math.min(1, over / give) } : x)) : list;
}
/** Says so when a story cannot be told in the time that was asked for, instead of cutting its meaning out. */
export function overLength(d: Directing): void { const [, hi] = d.recipe.targetSec, most = Math.max(hi, d.asked ?? 0), now = d.c.now; if (d.asked !== undefined && now > most + 1.5) d.warnings.push(`You asked for ${Math.round(most)} seconds. This story needs about ${Math.round(now)} to keep its setup and its payoff.`); }
/** The recipe's range is the aim; a story that needs a little more may take it, up to the brief's own limit. */
export const budgetFor = (d: Directing): number => { const [, hi] = d.recipe.targetSec, most = Math.max(hi, d.asked ?? d.ctx.project.brief.targetSec[1]); return hi + (most - hi) * (d.recipe.destination === 'reels' ? 0.3 : 0.7); };
export const mostFor = (d: Directing): number => Math.max(d.recipe.targetSec[1], d.asked ?? d.ctx.project.brief.targetSec[1]);
/** Rounding to whole frames. Nobody who was recorded is ever frozen to reach a common length. */
const HOLD = 0.05;
/** The length that the most openings can fill exactly, near three seconds. */
export function commonLength(openers: Opener[], aim = 3): number {
  let best = aim, score = -Infinity;
  for (let s = 1.4; s <= 5.6; s += 1 / 30) { const v = openers.reduce((n, o) => n + (s >= o.min - 0.01 && s <= o.max + HOLD ? 1 : 0) - (s > o.max ? 0.05 + (s - o.max) * 0.5 : 0), 0) - Math.abs(s - aim) * (s < aim ? 0.3 : 0.12); if (v > score) { score = v; best = s; } }
  return Math.round(best * 30) / 30;
}
/**
 * The ways in that fit before the handoff. A line that takes longer is no way in: cutting it short would change what was said, and
 * insisting on it would cost the whole cut.
 */
export const inTime = (openers: Opener[], handoff: number): Opener[] => { const fits = openers.filter((o) => o.min <= handoff + 0.01); return fits.length ? fits : openers; };
export const asSpecs = (c: Cutter, openers: Opener[]): OpeningSpec[] => openers.map((o) => ({ label: o.label, hypothesis: o.hypothesis, build: (b, s) => { const own = c.on(b); own.lead = c.lead; o.build(own, s); own.subtitles(); } }));

/** The shortest and longest time real sentences can fill, with the silence that was recorded around them. */
export function spoken(d: Directing, lines: Line[], o: { kind?: Opener['kind']; label: string; hypothesis: string; listener?: boolean }): WayIn {
  const last = lines[lines.length - 1], min = d.c.measure(lines, HEAR);
  return { tease: null, lines, kind: o.kind ?? 'line', label: o.label, hypothesis: o.hypothesis, min, max: min + spare(last, 'after', o.listener ? 0.9 : 0.4), loose: 0, again: 0, value: 0 };
}
/** The pauses between sentences, as places in the recording. */
export const between = (l: Line[]): number[] => l.slice(1).map((x) => x.t0 - 0.05);
/** A sentence starts at once: nobody waits for the first word. */
export const HEAR = { head: 0.05, tail: 0.1 };
const spare = (l: Line, side: 'gap' | 'after', most: number): number => Math.max(0, Math.min(most, l[side] - 0.14));
/**
 * An opening made of real sentences. Each one is also the headline while it is being said, so with the sound off every opening
 * reads differently, and the words on screen are never someone else's sentence. Time left over is real silence after the lines.
 */
export function wayOpener(d: Directing, w: WayIn, o: { framing?: (c: Cutter, l: Line, i: number) => Framing | undefined; /** Whoever is talking last. The silence after it is then spent on the face of whoever heard it. */ listener?: string } = {}): Opener {
  return {
    kind: w.kind, label: w.label, hypothesis: w.hypothesis, min: w.min, max: w.max,
    build: (c, s) => {
      const last = w.lines[w.lines.length - 1], first = w.lines[0];
      let extra = Math.max(0, s - w.min);
      const take = (most: number) => { const n = Math.min(extra, most); extra -= n; return n; }, tail = take(spare(last, 'after', o.listener ? 0.9 : 0.4)), pause = w.tease ? take(spare(w.tease, 'after', PAUSE.after)) : 0, breath = w.tease ? take(spare(first, 'gap', PAUSE.before)) : 0, apart = extra > 0.04 && w.loose > 0;
      if (w.written && c.recipe.look.framing.layout !== 'bleed') c.onPicture = true;
      const all = [...(w.tease ? [w.tease] : []), ...w.lines], big = all.filter((l, i) => headed(c, all, i) && !(w.written && !i)), laid: Placed[] = [], say = (lines: Line[], at: number, from: number, more: Partial<Parameters<Cutter['talk']>[1]>) => { const f = lines.map((l, i) => o.framing?.(c, l, from + i)); laid.push(c.talk(lines, { at, reactions: false, unsaid: big, ...(f.some(Boolean) && { framing: (p) => f[Math.max(0, lines.findLastIndex((l) => l.t0 <= (p.words[0]?.t0 ?? p.from) + 0.02))] ?? { type: 'one', subject: { type: 'person', speaker: p.speaker } } }), ...more })); };
      if (w.tease) say([w.tease], 0, 0, { head: HEAR.head, tail: HEAR.tail + pause });
      const at = laid.at(-1)?.to ?? 0, quiet = HEAR.tail + tail - 0.1 - (apart ? tail : 0);
      // Whatever is still missing is the pause that was really made between two sentences; the silence at the end gives way to it.
      const end = apart ? Math.max(HEAR.tail, s - c.measure(w.lines, { head: HEAR.head, tail: 0, keepPauses: between(w.lines) })) : HEAR.tail + tail;
      say(w.lines, at, w.tease ? 1 : 0, { head: HEAR.head + breath, tail: end, ...(apart && { keepPauses: between(w.lines) }), ...(o.listener && quiet >= 0.6 && { close: { sec: quiet, framing: { type: 'one', subject: { type: 'person', not: o.listener }, full: true } } }) });
      const to = laid[laid.length - 1].to;
      if (to > s) c.b.endAt(s); else c.holdTo(to, s);
      headlines(c, d, all, laid, s, w.written);
    },
  };
}
const asks = (l?: Line): boolean => !!l && (l.tags.has('question') || l.tags.has('ask'));
/** Short sentences are headlines. On a full picture a question stays up while it is answered, and the answer is a subtitle like any other line. */
const headed = (c: Cutter, all: Line[], i: number): boolean => all[i].text.length <= 76 && !(c.recipe.look.framing.layout === 'bleed' && i > 0 && asks(all[i - 1]) && all[i - 1].speaker !== all[i].speaker);
/** Each headline stays from the moment its sentence starts until the next one; a question stays while it is answered. */
function headlines(c: Cutter, d: Directing, all: Line[], laid: Placed[], end: number, written?: Line): void {
  const pieces = laid.flatMap((p) => p.pieces), at = all.map((l) => { const p = pieces.find((x) => l.t0 >= x.piece.from - 0.02 && l.t0 < x.piece.to); return p ? p.at + l.t0 - p.piece.from : 0; });
  all.forEach((l, i) => {
    if (!headed(c, all, i)) return;
    const next = all.findIndex((_, k) => k > i && headed(c, all, k));
    hookOn(c, d, written && !i ? quote(written.text) : asks(l) ? l.text : quote(l.text), next < 0 ? end : at[next] - 0.04, { at: i ? at[i] - 0.04 : 0, still: i > 0, said: !written || i > 0 });
  });
}
/** Text for the first seconds. A line that goes beyond the evidence is not shown. */
export function hookOn(c: Cutter, d: Directing, text: string, to: number, o: { emphasis?: string; at?: number; over?: Framing; /** No entrance: it follows another headline. */ still?: boolean; /** It is being said right now. */ said?: boolean; /** Most height it may take, at 1080 wide. */ room?: number; /** Nobody speaks, so there are no subtitles to leave room for. */ alone?: boolean } = {}): void {
  const g = guardLine(text, d.facts);
  if (!g.ok) { d.warnings.push(`The opening text “${text}” was left out: ${g.problems[0]}`); return; }
  // Over two stacked pictures the words sit on the seam, where they cover neither face nor thing.
  const l = c.b.layout, [px, py, pw, ph] = l.picture, seam = ((o.over?.type === 'stack' && !o.over.beside) || c.stacked(o.at ?? 0, to)) && l.hook.y >= py && l.hook.y < py + ph * 0.9 && l.hook.x >= px, y = Math.round(py + ph * 0.48), room = 2 * Math.min(rightLimit(c.b.destination, c.b.width, c.b.height, y - 130 * l.k, y + 130 * l.k, 60 * l.k) - c.b.width / 2, pw * 0.42);
  const off = seam ? {} : clearSpot(c, text, o.at ?? 0, to, !!o.said || !!o.alone);
  // It leaves with the cut: fading it out first would only take reading time away.
  const clip = c.b.hook(text, { at: o.at ?? 0, to, ...off, ...(o.still && { animIn: STILL }), ...(o.said && !('minSize' in off) && { minSize: 56 }), ...(o.room && { spot: { maxHeight: o.room * c.b.layout.k }, minSize: 56 }), animOut: STILL, ...(seam && { spot: { x: px + pw / 2, y, anchor: [0.5, 0.5], align: 'center', maxWidth: Math.round(room), maxHeight: Math.round(ph * (text.length > 48 ? 0.21 : 0.15)), maxLines: text.length > 48 ? 4 : 3 }, style: { align: 'center' as const, size: 84 }, minSize: 56 }), ...(o.emphasis && text.includes(o.emphasis) && { emphasis: o.emphasis }) });
  if (o.said) clip.name = SAID + clip.name;
}
/**
 * Where a headline hides least: its usual place, a little smaller above a head, below the chin, or at the top. The usual place
 * wins when it is free. `free` means no subtitles run at the same time, so it may use their room.
 */
function clearSpot(c: Cutter, text: string, from: number, to: number, free: boolean): { spot?: Partial<TextSpot>; minSize?: number } {
  const { hook: h, caption, k, safe } = c.b.layout, { hook, caption: cap } = c.recipe.look.type, style = { ...scaleStyle(hook, k), align: h.align }, padY = style.box?.padY ?? 0, min = 62 * k, air = 16 * k, left = h.x - h.maxWidth * h.anchor[0];
  if (h.anchor[1] === 0.5 || c.recipe.look.framing.layout !== 'bleed') return {};
  const heads = c.faces(from, to).map(([, y, , d]) => [y - d * 0.32, y + d * 1.13]), floor = free ? safe[1] + safe[3] : caption.y - cap.size * cap.lineHeight * k, top = safe[1] + 44 * k;
  /** The headline set from `y` down, in lines short enough for the app's buttons at that height. */
  const set = (y: number, room: number): { spot: Partial<TextSpot>; cost: number } | null => {
    if (room < min) return null;
    const wide = h.align === 'center' ? Math.round(2 * Math.min(rightLimit(c.b.destination, c.b.width, c.b.height, y, y + room, 60 * k) - h.x, h.x - 48 * k)) : h.maxWidth, m = fitText(text, style, { maxWidth: wide, maxHeight: room, maxLines: free ? 5 : h.maxLines, min });
    return m.ok ? { spot: { y: Math.round(y), anchor: [h.anchor[0], 0], maxWidth: wide, maxHeight: Math.round(room), ...(free && { maxLines: 5 }) }, cost: c.hides([h.align === 'center' ? h.x - m.width / 2 : left, y - padY, m.width, m.height + 2 * padY], from, to) + (1 - m.style.size / style.size) * 0.25 } : null;
  };
  const usual = fitText(text, style, { maxWidth: h.maxWidth, maxHeight: h.maxHeight, maxLines: free ? 5 : h.maxLines, min: 56 * k }), y0 = h.anchor[1] === 0 ? h.y : h.y - usual.height, here = c.hides([h.align === 'center' ? h.x - usual.width / 2 : left, y0 - padY, usual.width, usual.height + 2 * padY], from, to);
  if (usual.ok && here < 0.04) return free ? { spot: { maxLines: 5 }, minSize: 56 } : {};
  const head = Math.min(...heads.map((x) => x[0])), chin = Math.max(...heads.map((x) => x[1]));
  const middle = heads.length ? [] : [0.42, 0.56, 0.7, 0.82].map((at) => set(safe[1] + safe[3] * at, Math.min(h.maxHeight, floor - safe[1] - safe[3] * at)));
  const options = [set(top, h.maxHeight), ...middle, ...(heads.length ? [set(top, head - top - air - padY), set(chin + air + padY, Math.min(h.maxHeight, floor - chin - 2 * air - 2 * padY))] : [])].filter((x) => !!x).sort((x, y) => x.cost - y.cost);
  return options[0] && options[0].cost < here - 0.03 ? { spot: options[0].spot, minSize: 62 } : {};
}
export const quote = (s: string): string => `“${s.replace(/[“”"]/g, '').trim()}”`;
export const numberIn = (s: string): string | undefined => /[$€£]?\d[\d,.]*\d|[$€£]?\d/.exec(s)?.[0];


// ───────────────────────────── sound under everything ─────────────────────────────

/** How far the music stays under a voice, and how long nobody has to speak before it may come up. */
const UNDER = 14, LULL = 2.2;
/** Music only where the recipe left it in, level under a whole passage of talk, and the room's own tone in any gap. */
export function finishSound(d: Directing, assetId: string | null): void {
  const { b, c, recipe } = d;
  if (recipe.bed && d.story.shape === 'tries') { b.bed({ gain: recipe.look.sound.bedGain ?? -3 }); b.endOnBar(0); } else if (recipe.bed) { b.endAt(b.now); b.bed({ gain: steady(d), level: true }); }
  if (assetId && !recipe.bed) c.fillRoom(gapsIn(b), assetId);
}
/** Gain of the bed: the same all through a passage of talk, pauses included, and a little higher only where nobody speaks for a while. */
function steady({ b, c, recipe, story }: Directing): Anim<number> {
  const bed = synth('bed', { style: recipe.bed!, ...(recipe.look.sound.bpm && { bpm: recipe.look.sound.bpm }) }, 1, 12), low = Math.round((voiceLevel(c, story) - UNDER - typical(windows(bed.channels[0], bed.sampleRate))) * 10) / 10, high = low + 5;
  const talk: [number, number][] = [];
  for (const [p, q] of [[0, b.sec(b.opening?.duration ?? 0)] as [number, number], ...c.spoken()].sort((x, y) => x[0] - y[0])) { const last = talk.at(-1); if (last && p - last[1] < LULL) last[1] = Math.max(last[1], q); else talk.push([p, q]); }
  const keys: { f: number; v: number; ease?: 'inOut' }[] = [{ f: 0, v: low, ease: 'inOut' }];
  talk.forEach(([, q], i) => { const next = talk[i + 1]?.[0] ?? b.now; if (next - q < LULL) return; keys.push({ f: b.frame(q + 0.5), v: low, ease: 'inOut' }, { f: b.frame(q + 1.3), v: high, ease: 'inOut' }); if (talk[i + 1]) keys.push({ f: b.frame(next - 0.9), v: high, ease: 'inOut' }, { f: b.frame(next - 0.15), v: low, ease: 'inOut' }); });
  return keys.length > 1 ? { keys } : low;
}
const windows = (x: Float32Array, rate: number): number[] => { const n = Math.round(rate / 10), out: number[] = []; for (let i = 0; i + n <= x.length; i += n) { let e = 0; for (let k = 0; k < n; k++) e += x[i + k] ** 2; out.push(10 * Math.log10(e / n + 1e-12)); } return out; };
const typical = (v: number[]): number => [...v].sort((a, b) => a - b)[Math.floor(v.length * 0.7)] ?? -20;
/** The usual level of whoever talks most, dBFS, after voices were evened out. */
export function voiceLevel(c: Cutter, s: Story): number {
  const r = c.reel(s.assetIds[0]), l = r.analysis.sound?.level ?? [], own = r.lines.flatMap((x) => { const out: number[] = []; for (let i = Math.ceil(x.t0 * 100); i < x.t1 * 100; i++) if (l[i] > (r.analysis.sound?.floor ?? -60) + 10) out.push(l[i]); return out; });
  return own.length ? typical(own) : -20;
}
function gapsIn(b: CutBuilder): { from: number; to: number }[] {
  const { sequence: q } = b.build(), spans = q.tracks.filter((t) => t.kind === 'audio').flatMap((t) => t.clips.map((x) => [x.start, x.start + x.duration] as const)).sort((x, y) => x[0] - y[0]), out: { from: number; to: number }[] = [];
  let at = b.opening?.duration ?? 0;
  for (const [f, t] of [...spans, [q.duration, q.duration] as const]) { if (f - at > 3) out.push({ from: b.sec(at), to: b.sec(f) }); at = Math.max(at, t); }
  return out;
}
