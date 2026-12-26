/**
 * Directs one found story for one destination. Each destination gets its own order of shots, its own use of the original
 * sound, its own words on screen and its own ending; the facts and the chronology inside the body stay the same.
 */
import type { CutPlan, DirectOptions, StoryIdea, StudioContext } from '@cut/core';
import { CutBuilder, cutScope, finishCut, fitText, guardLine, factsFrom, readingSec, recipeFor, rightLimit, scaleStyle, type OpeningSpec, type Recipe, type TextSpot } from '@cut/director';
import { Cutter, STILL, type Framing, type Placed } from './cutter.ts';
import type { Line } from './lines.ts';
import { clock, materialOf, plain, reels, upper, type Reel } from './material.ts';
import { faceAt } from './people.ts';
import { bodyOf, fits, personFor, type Subject } from './reframe.ts';
import { findStories, punch, type Beat, type Story } from './stories.ts';
import { directTries } from './direct-silent.ts';

/** Part of the body: how long it takes, how much it matters, and how to lay it. */
export interface Scene { need: 1 | 2 | 3; sec: number; /** Shortest useful length, for passages that can be cut down. */ least?: number; lay(sec: number): void; name: string }
/** One way into the story, playable for any length between `min` and `max` seconds. */
export interface Opener { kind: 'problem' | 'result' | 'line'; label: string; hypothesis: string; min: number; max: number; build(c: Cutter, seconds: number): void }
export interface Directing { ctx: StudioContext; story: Story; idea: StoryIdea; recipe: Recipe; b: CutBuilder; c: Cutter; reel: Map<string, Reel>; warnings: string[]; facts: string[]; /** The longest length somebody asked for, when they did. */ asked?: number; /** How this cut ends, for its card. */ ending: string }

/** `given` is a story picked and trimmed by hand; without it, the one this idea rests on is looked up. */
export async function direct(ctx: StudioContext, idea: StoryIdea, options: DirectOptions, given?: Story): Promise<CutPlan> {
  // The brief's own range, handed on, is not a request for this cut: the recipe then chooses a part of it that suits the destination.
  const range = ctx.project.brief.targetSec, own = options.targetSec, special = own && (own[0] !== range[0] || own[1] !== range[1]) ? own : undefined, o = { ...options, targetSec: special };
  const asked = special?.[1] ?? (range[0] !== 12 || range[1] !== 30 ? range[1] : undefined);
  const material = await materialOf(ctx), found = findStories(material), story = given ?? longer(storyFor(idea, found.stories), found.stories, o.targetSec?.[0] ?? range[0]);
  if (!story) throw new Error('The part of the recording this idea rests on has changed or was removed. Look for stories again, then make this cut.');
  const evidence = Object.fromEntries(found.evidence.map((e) => [e.id, e])), missing = found.evidence.filter((e) => !ctx.project.evidence[e.id]);
  const known: StudioContext = { ...ctx, project: { ...ctx.project, evidence: { ...evidence, ...ctx.project.evidence } } };
  const recipe = soundFor(wideLook(recipeFor(o.destination, idea, known, o), known, idea, story, o), story);
  // The brief's upper limit is the limit; the recipe's shorter range is what each platform aims for.
  const scope = cutScope(known, idea, `${o.destination}${o.look ?? ''}${o.size ? `${o.size.width}x${o.size.height}` : ''}`, o.variation ?? 0), b = new CutBuilder({ project: known.project, recipe, name: `${idea.title}`, scope, size: o.size });
  const reel = new Map(reels(material).map((r) => [r.asset.id, r])), c = new Cutter(b, recipe, reel, known.project.brief.cleanup);
  const used = idea.evidence.map((id) => known.project.evidence[id]).filter((e) => !!e), d: Directing = { ctx: known, story, idea, recipe, b, c, reel, warnings: [], facts: factsFrom(used), asked, ending: 'Holds on the last picture.' };
  const voices = [...new Set(story.beats.flatMap((x) => x.lines.flatMap((l) => (l.speaker ? [l.speaker] : []))))];
  if (voices.length > 1) c.lead = voices.sort((p, q) => talkTime(story, q) - talkTime(story, p))[0];
  c.bare = story.assetIds.every((id) => !reel.get(id)?.asset.video);
  const openings = story.shape === 'arc' ? directArc(d) : story.shape === 'tries' ? directTries(d) : directExchange(d);
  const doubtful = story.beats.flatMap((x) => x.lines.flatMap((l) => (c.used.has(l.id) ? (reel.get(l.assetId)?.transcript?.words ?? []).slice(l.w0, l.w1).filter((w) => (w.conf ?? 1) < 0.9 && !w.flags?.includes('edited') && /\p{L}{4,}|\d/u.test(w.text)) : [])));
  if (doubtful.length) d.warnings.push(`Listen to ${doubtful.length === 1 ? 'this word' : 'these words'} once. ${doubtful.length === 1 ? 'It was' : 'They were'} heard less clearly than the rest: ${doubtful.slice(0, 6).map((w) => `“${plain(w.text).replace(/[,;:]$/, '')}” at ${clock(w.t0)}`).join(', ')}.`);
  if (story.assetIds.some((id) => !reel.get(id)?.asset.video)) d.warnings.push('This recording has no picture, so the words are shown on a plain background. Add a photo or a clip to put behind them.');
  for (const x of story.beats) for (const u of reel.get(x.assetId)?.analysis.unusable ?? []) if (Math.min(u.t1, x.t1) - Math.max(u.t0, x.t0) > 0.2 && !d.warnings.some((w) => w.startsWith(u.why))) d.warnings.push(`${u.why} (${clock(u.t0)} in “${reel.get(x.assetId)!.asset.name}”)`);
  if (story.inserts.length && usesInsert(b, story)) d.warnings.push(`The closer view comes from “${reel.get(story.inserts[0].assetId)!.asset.name}”. CUT matched it by colour and file order, so check that it shows the same thing.`);
  // Sentences of this story that are not in the cut, and the restarts around it, are listed with the pauses that were shortened.
  for (const x of story.beats) if (x.role !== 'setup' || story.shape === 'arc') for (const l of x.lines) if (!c.used.has(l.id)) c.removed.push({ assetId: l.assetId, from: l.t0, to: l.t1, why: 'Left out to keep the cut short', text: l.text });
  for (const r of reel.values()) for (const l of r.lines) if (l.off && (l.off.kind === 'abandoned' || l.off.kind === 'take') && story.assetIds.includes(l.assetId)) c.removed.push({ assetId: l.assetId, from: l.t0, to: l.t1, why: l.off.why, text: l.text });
  c.recordRemoved();
  const payoff = b.promise?.paidAtFrame ?? 0;
  const plan = await finishCut(known, { idea, recipe, builder: b, openings, evidence: missing.filter((e) => idea.evidence.includes(e.id) || story.beats.some((x) => x.evidenceId === e.id)), covers: [{ at: 0.4, label: 'Opening' }, { at: b.sec(payoff) + 0.5, label: 'Payoff' }], warnings: d.warnings });
  // The plain ground was chosen on purpose and is explained above.
  if (c.bare) plan.cut.warnings = plan.cut.warnings.filter((w) => !/The screen is empty|Only the background is showing/.test(w));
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
const talkTime = (s: Story, v: string) => s.beats.flatMap((b) => b.lines).filter((l) => l.speaker === v).reduce((n, l) => n + l.t1 - l.t0, 0);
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

/** Footage as wide as the film fills it. Looks that put words beside the picture would make it small for no reason. */
function wideLook(r: Recipe, ctx: StudioContext, idea: StoryIdea, s: Story, o: DirectOptions): Recipe {
  const across = (w = 0, h = 1) => w > h * 1.3, chosen = o.look ?? ctx.project.brief.look;
  if ((chosen && chosen !== 'auto') || !across(r.layout.width, r.layout.height) || r.look.framing.layout === 'bleed' || !s.assetIds.every((id) => { const v = ctx.project.assets[id]?.video; return across(v?.width, v?.height); })) return r;
  const wide = recipeFor(o.destination, idea, ctx, { ...o, look: (o.variation ?? 0) % 2 ? 'creator' : 'documentary' });
  return { ...wide, reasons: wide.reasons.map((x) => (x.axis === 'look' ? { ...x, because: 'The footage is as wide as the film, so it fills the frame.' } : x)) };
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
/** An opening may hold its last picture this long to reach the common length; anything more looks like a mistake. */
const HOLD = 0.49;
/** The length that the most openings can fill exactly, near three seconds. */
export function commonLength(openers: Opener[], aim = 3): number {
  let best = aim, score = -Infinity;
  for (let s = 1.8; s <= 4.6; s += 1 / 30) { const v = openers.reduce((n, o) => n + (s >= o.min - 0.01 && s <= o.max + HOLD ? 1 : 0) - (s > o.max ? 0.05 + (s - o.max) * 0.5 : 0), 0) - Math.abs(s - aim) * (s < aim ? 0.3 : 0.12); if (v > score) { score = v; best = s; } }
  return Math.round(best * 30) / 30;
}
export const asSpecs = (c: Cutter, openers: Opener[]): OpeningSpec[] => openers.map((o) => ({ label: o.label, hypothesis: o.hypothesis, build: (b, s) => { const own = c.on(b); own.lead = c.lead; o.build(own, s); own.subtitles(); } }));

/** A spoken line stretched into the silence around it, so that it fills an opening exactly. */
export function lineOpener(d: Directing, lines: Line[], o: { kind?: Opener['kind']; label: string; hypothesis: string; framing?: (c: Cutter) => Framing | undefined; hook?: string; /** The headline is what is being said, so it needs no subtitle. */ spoken?: boolean; /** Who is talking. The silence after the line is then spent on the face of whoever heard it. */ listener?: string }): Opener {
  const first = lines[0], last = lines[lines.length - 1], base = d.c.measure(lines, { head: 0.04, tail: 0.08 }), before = Math.min(0.7, Math.max(0, first.gap - 0.08)), after = Math.min(1.1, Math.max(0, last.after - 0.14));
  return {
    kind: o.kind ?? 'line', label: o.label, hypothesis: o.hypothesis, min: base, max: base + before + after,
    build: (c, s) => {
      const extra = Math.max(0, s - base), tail = Math.min(after, extra * 0.75), head = Math.min(before, extra - tail), f = o.framing?.(c);
      const quiet = tail - 0.12, watch = o.listener && f?.type !== 'stack' && quiet >= 0.6;
      const t = c.talk(lines, { head: 0.04 + head, tail: 0.08 + tail, reactions: false, captions: !o.spoken, ...(f && { framing: () => f }), ...(watch && { close: { sec: quiet, framing: { type: 'one', subject: { type: 'person', not: o.listener } } } }) });
      if (t.to > s) c.b.endAt(s); else c.holdTo(t.to, s);
      if (o.hook) hookOn(c, d, o.hook, s, { over: f });
    },
  };
}
/** Text for the first seconds. A line that goes beyond the evidence is not shown. */
export function hookOn(c: Cutter, d: Directing, text: string, to: number, o: { emphasis?: string; at?: number; over?: Framing } = {}): void {
  const g = guardLine(text, d.facts);
  if (!g.ok) { d.warnings.push(`The opening text “${text}” was left out: ${g.problems[0]}`); return; }
  // Over two stacked pictures the words sit on the seam, where they cover neither face nor thing.
  const l = c.b.layout, [px, py, pw, ph] = l.picture, seam = o.over?.type === 'stack' && !o.over.beside && l.hook.y >= py && l.hook.x >= px, y = Math.round(py + ph * 0.48), room = 2 * Math.min(rightLimit(c.b.destination, c.b.width, c.b.height, y - 130 * l.k, y + 130 * l.k, 60 * l.k) - c.b.width / 2, pw * 0.42);
  const off = seam ? {} : offFaces(c, text, o.at ?? 0, to);
  // It leaves with the cut: fading it out first would only take reading time away.
  c.b.hook(text, { at: o.at ?? 0, to, ...off, animOut: STILL, ...(seam && { spot: { x: px + pw / 2, y, anchor: [0.5, 0.5], align: 'center', maxWidth: Math.round(room), maxHeight: Math.round(ph * 0.15), maxLines: 3 }, style: { align: 'center' as const, size: 84 }, minSize: 60 }), ...(o.emphasis && text.includes(o.emphasis) && { emphasis: o.emphasis }) });
}
/** Moves a headline off the faces under it: a little smaller where it is, or else below the chin and above the subtitles. */
function offFaces(c: Cutter, text: string, from: number, to: number): { spot?: Partial<TextSpot>; minSize?: number } {
  const { hook: h, caption, k } = c.b.layout, { hook, caption: cap } = c.recipe.look.type, style = { ...scaleStyle(hook, k), align: h.align }, pad = 2 * (style.box?.padY ?? 0), x0 = h.x - h.maxWidth * h.anchor[0];
  const faces = c.faces(from, to).filter((r) => r[0] < x0 + h.maxWidth && r[0] + r[2] > x0);
  if (!faces.length || h.anchor[1] === 0.5) return {};
  const top = Math.min(...faces.map((r) => r[1])), chin = Math.max(...faces.map((r) => r[1] + r[3])), min = 62 * k, air = 16 * k, up = h.anchor[1] === 0;
  const fit = (room: number) => fitText(text, style, { maxWidth: h.maxWidth, maxHeight: room, maxLines: h.maxLines, min }), tall = fit(h.maxHeight).height + pad, y0 = up ? h.y : h.y - tall;
  if (y0 + tall < top || y0 > chin) return {};
  const here = up ? top - air - h.y - pad : h.y - chin - air - pad, below = caption.y - cap.size * cap.lineHeight * k - chin - 2 * air - pad;
  if (here > min && fit(here).ok) return { spot: { maxHeight: here }, minSize: 62 };
  return below > min && fit(below).ok ? { spot: { y: Math.round(chin + air), anchor: [h.anchor[0], 0], maxHeight: below }, minSize: 62 } : {};
}
export const quote = (s: string): string => `“${s.replace(/[“”"]/g, '').trim()}”`;
const numberIn = (s: string): string | undefined => /[$€£]?\d[\d,.]*\d|[$€£]?\d/.exec(s)?.[0];

// ───────────────────────────── something is tried until it works ─────────────────────────────

/** "This tap has been dripping since March" → "Why was this tap dripping?" Null when the sentence is built differently. */
export function whyQuestion(problem: string): string | null {
  const m = /^(?:so,? |okay,? )?((?:this|that|the|my|our) (?:[\p{L}'-]+ ){0,2}?[\p{L}'-]+) (?:has|have|had) been ([\p{L}]+ing)\b/iu.exec(problem) ?? /^(?:so,? |okay,? )?((?:this|that|the|my|our) (?:[\p{L}'-]+ ){0,2}?[\p{L}'-]+) (?:is|was|keeps|kept) ([\p{L}]+ing)\b/iu.exec(problem);
  if (m) return `Why was ${m[1].toLowerCase()} ${m[2].toLowerCase()}?`;
  const w = /^((?:this|that|the|my|our) (?:[\p{L}'-]+ ){0,2}?[\p{L}'-]+) (?:won't|doesn't|does not|didn't|will not) ([\p{L}]+)\b/iu.exec(problem);
  return w ? `Why won’t ${w[1].toLowerCase()} ${w[2].toLowerCase()}?` : null;
}

function directArc(d: Directing): OpeningSpec[] {
  const { story: s, b, c, recipe, reel } = d, r = reel.get(s.assetIds[0])!, dest = recipe.destination, beats = s.beats, say = (role: Beat['role']) => beats.filter((x) => x.role === role && x.kind === 'say');
  const heard = beats.filter((x) => x.kind === 'hear'), won = beats.find((x) => x.role === 'payoff')!, trouble = heard.find((x) => x !== won), insert = s.inserts[0], speaker = r.lines.find((l) => l.speaker)?.speaker;
  const thing = won.box ?? trouble?.box, button = say('button').at(-1), reaction = say('reaction')[0], problem = say('problem').find((x) => !x.lines[0].tags.has('listen')) ?? say('problem')[0], cause = say('turn')[0], ruled = say('correction')[0];
  const both = (from: number, to: number) => c.together(r.asset.id, from, to, thing, speaker);
  const caption = (text: string, at: number, to: number, f: Framing) => { if (guardLine(text, d.facts).ok) c.note(text, at, to, f.type === 'stack'); };
  c.onPicture = recipe.look.framing.layout !== 'bleed' && (dest === 'shorts' || (d.idea.archetype === 'demonstration' && s.suspects.length > 1));

  // The two passages are compared by ear, so they play equally loud. Nothing else is done to either of them.
  const loud = (x?: Beat) => r.analysis.sound?.passages.find((p) => x && Math.abs(p.t0 - x.t0) < 0.1)?.lufs, gap = (loud(trouble) ?? 0) - (loud(won) ?? 0), even = trouble && won.kind === 'hear' && Math.abs(gap) >= 1 ? Math.round(Math.max(-6, Math.min(6, gap)) * 10) / 10 : 0;

  // ── ways in ──
  const cost = button?.lines.find((l) => l.tags.has('number')), openers: Opener[] = [], q = whyQuestion(problem?.lines[0].text ?? '');
  const useful = usefulLine(d, [...(ruled ? [ruled] : []), ...(cause ? [cause] : []), ...say('attempt')]);
  if (trouble) openers.push({ kind: 'problem', label: 'The problem, heard first', hypothesis: 'Hearing what is wrong before any explanation should keep more people past two seconds than a spoken introduction.', min: 1.6, max: trouble.t1 - trouble.t0 - 0.1, build: (o, sec) => {
    const f = dest === 'reels' && thing ? { type: 'reveal', tight: thing, wide: { type: 'boxes', boxes: [thing, ...faceBox(r, trouble.t0)] } } as Framing : both(trouble.t0, trouble.t0 + sec);
    o.hear(r.asset.id, trouble.t0 + 0.02, trouble.t0 + 0.02 + sec, f, { beat: 'The problem', evidenceId: trouble.evidenceId });
    hookOn(o, d, dest === 'shorts' && q ? q : cost ? quote(cost.text) : quote(problem.lines[0].text), sec, { emphasis: cost && numberIn(cost.text), over: f });
  } });
  else if (problem) openers.push(lineOpener(d, problem.lines, { kind: 'problem', label: 'The problem first', hypothesis: 'Starting on the complaint itself should reach people who have the same one.', hook: q ?? undefined }));
  if (won.kind === 'hear') openers.push({ kind: 'result', label: 'The clean result first', hypothesis: 'Starting on the sound people want, with the answer already on screen, should raise average watch time if the how is the interesting part.', min: 1.6, max: won.t1 - won.t0 - 0.1, build: (o, sec) => {
    const from = Math.max(won.t0 + 0.02, won.t1 - 0.12 - sec), f = dest === 'reels' && thing ? { type: 'reveal', tight: thing, wide: { type: 'boxes', boxes: [thing, ...faceBox(r, from)] } } as Framing : both(from, from + sec);
    o.hear(r.asset.id, from, from + sec, f, { beat: 'The result', evidenceId: won.evidenceId, gain: even });
    const answer = button?.lines.find((l) => l.is) ?? cause?.lines[0];
    if (answer) hookOn(o, d, quote(answer.text), sec, { over: f });
  } });
  else openers.push(lineOpener(d, won.lines, { kind: 'result', label: 'The result first', hypothesis: 'Showing that it worked should raise watch time if the how is the interesting part.', hook: problem ? quote(problem.lines[0].text) : undefined }));
  if (useful) openers.push(lineOpener(d, useful, { label: 'The most useful line first', hypothesis: 'One complete, useful sentence should earn more saves than either sound.', hook: q ?? (problem ? quote(problem.lines[0].text) : undefined) }));

  // The first opening is the one this destination would post.
  const lead: Opener['kind'] = recipe.opening === 'question' ? 'line' : recipe.opening === 'result' || (recipe.opening === 'reveal' && dest === 'reels') ? 'result' : 'problem';
  // When the body itself starts with the two sounds back to back, a sentence leads in, so the same passage is not heard twice in a row.
  const start = dest === 'tiktok' && d.idea.archetype === 'comparison' && useful ? 'line' : lead;
  openers.sort((x, y) => Number(y.kind === start) - Number(x.kind === start));
  const handoff = commonLength(openers, dest === 'shorts' ? 3.2 : 2.8);
  b.openingUntil(handoff);

  // ── the body ──
  const scenes: Scene[] = [], add = (x: Scene) => scenes.push(x), tail = (x: Beat, most: number) => Math.min(most, Math.max(0.16, x.lines[x.lines.length - 1].after - 0.15));
  const laid = new Set<Beat>(), once = (x: Beat) => !laid.has(x) && !!laid.add(x);
  const talk = (x: Beat, o: Partial<Parameters<Cutter['talk']>[1]> & { need?: Beat['need']; after?: (p: Placed) => void } = {}) => { if (!once(x)) return; const { need, after: then, ...rest } = o; add({ name: x.role, need: need ?? (refuted(x) ? 1 : x.need), sec: c.measure(x.lines, rest), lay: () => { const p = c.talk(x.lines, { beat: BEAT[x.role], evidenceId: x.evidenceId, ...rest }); then?.(p); } }); };
  const listen = (x: Beat, sec: number, label: string, o: { need?: Beat['need']; note?: string; pay?: boolean; transition?: 'accent' } = {}) => once(x) && add({ name: 'hear', need: o.need ?? 1, sec: Math.min(sec, x.t1 - x.t0), least: Math.min(1.2, x.t1 - x.t0), lay: (n) => {
    const from = x.t0, f = both(from, from + n), h = c.hear(r.asset.id, from + 0.02, from + 0.02 + n, f, { beat: label, evidenceId: x.evidenceId, transition: o.transition, gain: x === won ? even : 0 });
    if (o.pay) b.payoff({ at: h.from + 0.15, text: 'The difference is heard', evidenceId: x.evidenceId });
    if (o.note) caption(o.note, h.from + 0.12, h.to - 0.05, f);
  } });
  /** A wrong guess has to be heard when it is taken back later. */
  const refuted = (x: Beat) => x.role === 'attempt' && x.lines.some((l) => l.is && beats.some((y) => y.lines.some((z) => z.not && sameThing(z.not, l.is!))));
  /** Hands at work under their own sound, from the nearer clip when there is one. */
  const work = (x: Beat, sec: number, need: Beat['need']) => {
    const from = x.hits?.length ? Math.max(x.t0, x.hits[0] - 0.25) : x.t0, n = Math.min(sec, x.t1 - from);
    const f: Framing = insert && x.role === 'turn' ? { type: 'insert', insert, part: 'change' } : { type: 'one', subject: { type: 'boxes', boxes: [x.box!, ...faceBox(r, from)] }, zoom: 0.9 };
    if (once(x)) add({ name: 'work', need, sec: n, least: Math.min(1, n), lay: (dur) => { c.hear(r.asset.id, from, from + dur, f, { beat: 'The fix', evidenceId: x.evidenceId }); } });
  };
  const covered = (x: Beat) => { // The loose part is shown while it is being named, once the speaker has been seen saying so.
    if (!insert?.still || !x.lines.length) return {};
    const len = c.measure(x.lines), from = Math.min(len * 0.32, 1.25);
    return { cover: { insert, part: 'still' as const, from, to: Math.min(len, from + Math.min(2.2, insert.still[1] - insert.still[0])) } };
  };
  const hum = trouble && r.analysis.sound!.passages.some((p) => Math.abs(p.t0 - trouble.t0) < 0.1 && p.hum > 12) ? '[electrical hum]' : trouble ? '[noise]' : '', clear = won.kind === 'hear' && hum ? (hum === '[noise]' ? '[same sound, no noise]' : '[same sound, no hum]') : '';

  // Words beside the picture: a question, a numbered suspect, "Before", the answer. Each stays until the next one.
  const board: { at: number; text: string; n?: number; still?: boolean }[] = [], roomy = recipe.look.framing.layout !== 'bleed';
  const sign = (text: string, o: { n?: number; still?: boolean } = {}) => board.push({ at: c.now, text, ...o });
  /** Runs `f` when the first of the scenes added since `k` begins, whichever of them were dropped by then. */
  const when = (k: number, f: () => void) => { let done = false; for (const x of scenes.slice(k)) { const lay = x.lay; x.lay = (n) => { if (!done) f(); done = true; lay(n); }; } };

  // ── parts of the story ──
  const right = s.suspects.find((x) => x.right), wrong = s.suspects.filter((x) => !x.right);
  const before = (sec: number) => { const k = scenes.length; if (trouble) listen(trouble, sec, 'Before', { note: hum }); else if (problem) talk(problem); if (trouble) when(k, () => sign('Before')); };
  const outcome = (sec: number, o: { test?: boolean; sign?: string; accent?: boolean } = {}) => {
    if (o.test !== false) { const k = scenes.length; for (const x of say('setup')) talk(x, { need: 2 }); if (o.sign) when(k, () => sign('')); }
    const k = scenes.length;
    if (won.kind === 'hear') listen(won, sec, o.sign ?? 'The result', { note: clear, pay: true, ...(o.accent && { transition: 'accent' as const }) }); else talk(won, { after: (p) => b.payoff({ at: p.from + 0.2, text: plain(won.lines[0].text), evidenceId: won.evidenceId }) });
    if (o.sign) when(k, () => sign(o.sign!));
  };
  const why = (sec: number, title?: string) => { const k = scenes.length; if (cause) talk(cause, covered(cause)); else if (ruled) talk(ruled); for (const x of beats) if (x.kind === 'do' && x.role === 'turn') work(x, sec, 1); if (title !== undefined) when(k, () => sign(title)); };
  const react = (hold: number, need: Beat['need'] = 1) => { if (reaction) { const k = scenes.length; talk(reaction, { need, tail: tail(reaction, hold) }); when(k, () => board.at(-1)?.text === 'After' && sign('')); } };
  const lastWord = () => { if (button) talk(button, { tail: tail(button, 1.2), keepPauses: button.lines.slice(1).map((l) => l.t0 - 0.05) }); };
  /** Ends on the answer in large type, long enough to read it twice. */
  const answer = () => { if (!button) return; const l = button.lines.filter((x) => x.is || x === button.lines[button.lines.length - 1]), line = l.find((x) => x.is) ?? l[l.length - 1]; add({ name: 'answer', need: 1, sec: c.measure(l, { tail: tail(button, 1.1) }), lay: () => { sign(`${plain(line.text)}.`); c.talk(l, { beat: 'The answer', evidenceId: button.evidenceId, tail: tail(button, 1.1), captions: l.length > 1 }); } }); };
  const ask = () => { if (q) board.push({ at: handoff, text: q, still: true }); };
  /** The tries as they happened, up to the outcome. */
  const tries = (o: { all: boolean }) => {
    const again = heard.filter((x) => x !== won).length > 1;
    for (const x of beats) {
      if (x === won || x.role === 'setup' || x.role === 'reaction' || x.role === 'button' || x.role === 'payoff' || x.lines[0]?.tags.has('listen') || (!o.all && (x.attempt ?? 1) > 1) || (!o.all && x === ruled && cause)) continue;
      if (x.kind === 'hear') { if (x !== trouble || !again) listen(x, 1.5, 'Still there', { note: hum }); } else if (x.kind === 'do') work(x, x.role === 'turn' ? 1.7 : 1.2, x.role === 'turn' ? 1 : 3); else talk(x, x === cause ? covered(x) : {});
    }
  };
  /** One suspect after another, each with a number and a verdict. `brief` keeps only the sentences that name them. */
  const suspects = (brief = false) => {
    const shown = new Set<Beat>();
    s.suspects.forEach((x, i) => {
      const k = scenes.length, own = x.right ? beats.filter((y) => (y === cause || (y.role === 'turn' && y.kind !== 'say')) && !shown.has(y)) : beats.filter((y) => y.attempt === x.attempt && y.kind !== 'do' && !shown.has(y) && (!brief || y.lines.some((l) => l.is === x.text)));
      for (const y of own) { shown.add(y); if (y.kind === 'hear') listen(y, 1.4, 'Still there', { note: hum }); else if (y.kind === 'do') work(y, 2, 1); else talk(y, y === cause ? covered(y) : {}); }
      // Why this one was ruled out belongs to its own number.
      if (!x.right && ruled && !shown.has(ruled) && ruled.lines.some((l) => l.not && sameThing(l.not, x.text))) { shown.add(ruled); talk(ruled); }
      when(k, () => sign(`${upper(x.text)}${x.right ? '.' : '?'}`, { n: i + 1 }));
    });
    if (ruled && !shown.has(ruled) && !brief) talk(ruled);
    if (cause && !shown.has(cause)) talk(cause, covered(cause));
  };

  // ── the order ── The idea decides what kind of telling this is; the destination decides how it starts, what it leaves out and how it ends.
  const telling = s.suspects.length >= 2 && (d.idea.archetype === 'demonstration' || d.idea.archetype === 'tutorial') ? 'steps' : won.kind === 'hear' && trouble && d.idea.archetype === 'comparison' ? 'sides' : reaction && d.idea.archetype === 'reaction' ? 'face' : 'order';
  // The subtitle says what it was; the headline only says where in the comparison we are.
  const named = right && roomy ? 'The cause' : undefined;
  const finish = () => {
    if (dest === 'reels') { react(0.9); d.ending = 'Holds the reaction after the last words.'; } else if (dest === 'shorts') { react(0.35, 2); answer(); d.ending = 'Ends on the answer in large type, long enough to read it twice.'; } else { react(0.5); lastWord(); d.ending = LAST_WORD; }
  };
  const tiny = (d.asked ?? Infinity) <= 12 && trouble && won.kind === 'hear';
  if (dest === 'shorts' && !tiny && roomy) ask();
  if (tiny) { before(1.6); outcome(2.2, { test: false, sign: 'After' }); if (d.asked! > 8) react(0.3); } else if (telling === 'steps') { if (problem && dest !== 'reels') talk(problem); suspects(dest === 'reels'); outcome(dest === 'reels' ? 3 : 2.6, { test: dest === 'shorts', accent: true }); finish(); } else if (telling === 'sides') {
    if (dest === 'tiktok') {
      before(2); outcome(2.4, { test: false, sign: 'After' }); react(0.4);
      if (wrong[0]) for (const x of beats) if (x.attempt === wrong[0].attempt && x.role === 'attempt' && x.kind === 'say') talk(x);
      why(1.7, ''); lastWord(); d.ending = LAST_WORD;
    } else { if (dest === 'shorts' && problem) talk(problem); before(2.4); why(2.4, named); outcome(3.1, { sign: 'After' }); finish(); }
  } else if (telling === 'face') {
    outcome(2.6, { test: dest === 'shorts' }); react(0.9);
    if (problem) talk(problem);
    if (dest === 'reels') { why(2.2, named); d.ending = 'Ends on the repair itself.'; } else { tries({ all: false }); if (dest === 'shorts') { answer(); d.ending = 'Ends on the answer in large type.'; } else { lastWord(); d.ending = LAST_WORD; } }
  } else { tries({ all: dest !== 'reels' }); outcome(2.5, { accent: true }); finish(); }

  const fitted = fit(scenes, budgetFor(d) - handoff, mostFor(d) - handoff);
  for (const x of fitted) x.lay(x.sec);
  overLength(d);
  board.forEach((x, i) => {
    const to = board[i + 1]?.at ?? c.now, from = Math.max(x.at, handoff);
    if (!x.text || to - from < 0.6 || !guardLine(x.text, d.facts).ok) return;
    if (x.n) b.step(x.n, x.text, { at: from, to });
    else if (roomy) b.hook(x.text, { at: from, to, ...(x.still && { animIn: STILL }), ...((x.still || i === board.length - 1) && { animOut: STILL }) });
    else if (x.text.length < 16) b.label(x.text, { at: from, to, spot: { x: b.layout.safe[0] + 28 * b.layout.k, y: b.layout.safe[1] + 28 * b.layout.k, anchor: [0, 0], align: 'left' } }); else b.hook(x.text, { at: from, to: Math.min(to, from + 3.2), animIn: STILL, animOut: STILL });
  });
  c.subtitles();
  finishSound(d, r.asset.id);
  return asSpecs(c, openers);
}
const LAST_WORD = 'Ends on the last line as it was said, with the silence after it.';
const BEAT: Record<Beat['role'], string> = { problem: 'The problem', attempt: 'A try', failure: 'Still there', correction: 'Changed mind', turn: 'The cause', setup: 'The test', payoff: 'The result', reaction: 'Reaction', button: 'Last line', context: 'Context' };
const sameThing = (a: string, b: string) => a.split(' ').at(-1) === b.split(' ').at(-1);
const faceBox = (r: Reel, t: number) => { const p = personFor(r.analysis, { type: 'person' }, t); return p ? [faceAt(p, t)] : []; };
/** A complete thought that helps even without the rest: what it was not, and what it was. */
function usefulLine(d: Directing, beats: Beat[]): Line[] | null {
  const lines = beats.flatMap((x) => x.lines).sort((a, b) => a.t0 - b.t0), options: { l: Line[]; v: number }[] = [];
  lines.forEach((l, i) => { for (const own of [[l], lines.slice(i, i + 2)]) {
    const next = own[own.length - 1], sec = next.t1 - l.t0;
    if (own.length === 2 && next.index !== l.index + 1) continue;
    if (sec < 1.4 || sec > 4.3 || own.reduce((n, x) => n + x.w1 - x.w0, 0) < 4) continue;
    options.push({ l: own, v: punch(l) + (own.some((x) => x.is && !x.tags.has('hypothesis')) ? 0.4 : 0) + (own.some((x) => x.not) ? 0.3 : 0) - (/^(?:no,? wait|so)\b/i.test(l.text) ? 0.3 : 0) - (next.t1 - next.t0 < 0.8 ? 0.2 : 0) });
  } });
  return options.sort((a, b) => b.v - a.v)[0]?.l ?? null;
}

// ───────────────────────────── two people talk, or one tells ─────────────────────────────

function directExchange(d: Directing): OpeningSpec[] {
  const { story: s, b, c, recipe, reel } = d, r = reel.get(s.assetIds[0])!, dest = recipe.destination, setup = s.beats.filter((x) => x.role === 'setup'), rest = s.beats.filter((x) => x.role !== 'setup');
  const asked = setup.flatMap((x) => x.lines), told = rest.flatMap((x) => x.lines), paid = s.beats.find((x) => x.evidenceId === s.payoffId) ?? rest[rest.length - 1], talkers = new Set(s.beats.flatMap((x) => x.lines.map((l) => l.speaker))).size;
  const premise = asked.find((l) => l.text === s.premise) ?? asked[asked.length - 1] ?? told[0], onScreen = premise.tags.has('question') ? premise.text : quote(premise.text);
  const host = asked[0]?.speaker, main = c.lead ?? told[0]?.speaker;
  /** Both people at once: side by side in a wide picture area, one above the other in a tall one. Whoever sits left in the room sits left here. */
  const pair = (from: number): Framing => {
    const one = (speaker?: string): Subject => ({ type: 'person', speaker }), p = personFor(r.analysis, { type: 'person', speaker: host }, from), g = personFor(r.analysis, { type: 'person', speaker: main }, from), beside = b.layout.picture[2] / b.layout.picture[3] > 0.95;
    if (!p || !g || p === g) return { type: 'one', subject: one(main) };
    const both = [bodyOf(faceAt(p, from)), bodyOf(faceAt(g, from))];
    if (fits(reelSize(r), b.layout.picture[2] / b.layout.picture[3], both, 0)) return { type: 'one', subject: { type: 'boxes', boxes: both }, zoom: 1 };
    const swap = beside && faceAt(p, from)[0] > faceAt(g, from)[0];
    return { type: 'stack', beside, top: one(swap ? main : host), bottom: one(swap ? host : main) };
  };

  // ── ways in ──
  const openers: Opener[] = [], ask = asked.length ? shortest(d, asked, premise) : null, comic = s.archetype === 'anecdote' || s.archetype === 'funny', length = (l: Line[]) => l[l.length - 1].t1 - l[0].t0;
  // The last line of a joke is never shown first. Its strongest line, with the listener's real answer, is.
  const ending = comic ? rest[rest.length - 1].lines : paid.lines, end = ending.filter((l) => length([l]) <= 4.4 && l.w1 - l.w0 >= 4).sort((x, y) => punch(y) - punch(x))[0];
  const standing = told.filter((l) => l.speaker === main && !rest[0].lines.includes(l) && !paid.lines.includes(l) && l !== end && (!comic || l.t0 < paid.t0) && length([l]) >= 1.2);
  const quotable = standing.flatMap((l) => {
    const next = told[told.indexOf(l) + 1], answered = next && next.speaker !== l.speaker && next.tags.has('reaction') && next.gap < 1;
    return [{ l: [l], v: punch(l) }, ...(answered ? [{ l: [l, next], v: punch(l) + 0.25 }] : [])];
  }).filter((x) => length(x.l) <= 4.3).sort((x, y) => y.v - x.v).map((x) => x.l);
  const objection = told.find((l) => l.tags.has('disagree')), aim = Math.max(3, readingSec(onScreen) + 0.5);
  if (ask) openers.push(lineOpener(d, ask, { kind: 'problem', ...(premise.tags.has('question') ? { label: 'The question first', hypothesis: 'Hearing the question asked should help people decide quickly that this is for them.' } : objection ? { label: 'The claim first', hypothesis: 'Hearing the claim before anybody disagrees with it should make people stay for the reason.' } : { label: 'The beginning first', hypothesis: 'Starting where the story starts should be easier to follow than starting on its best line.' }), framing: () => (talkers > 1 && (dest !== 'tiktok' || !objection) ? pair(ask[0].t0) : undefined), hook: onScreen, spoken: ask.length === 1, ...(talkers > 1 && { listener: host }) }));
  if (end) openers.push(lineOpener(d, [end], { kind: 'result', label: 'The ending first', hypothesis: 'Opening on where it ends up should make people want to know how it got there.', hook: onScreen }));
  const lineFrom = (l: Line[]) => lineOpener(d, l, { label: l.length > 1 ? 'The strongest line and the reaction' : 'The strongest line first', hypothesis: 'The most surprising complete sentence should earn more sends than the question does.', hook: onScreen });
  // The strongest line that can play for as long as the other openings do.
  const candidates = quotable.map(lineFrom), together = (x: Opener) => { const all = [...openers, x], n = commonLength(all, aim); return all.every((o) => n >= o.min - 0.02 && n <= o.max + HOLD); };
  if (candidates.length) openers.push(candidates.find(together) ?? candidates[0]);
  if (!openers.length) openers.push(lineOpener(d, [told[0]], { label: 'Straight in', hypothesis: 'Starting without an introduction should keep more people past two seconds.', hook: quote(told[0].text), spoken: true }));
  // Hearing the claim is what gives “I disagree with that” its meaning.
  const lead: Opener['kind'] = comic ? 'line' : objection && dest === 'tiktok' ? 'problem' : dest === 'reels' ? 'result' : dest === 'shorts' || recipe.opening === 'question' ? 'problem' : 'line';
  openers.sort((x, y) => Number(y.kind === lead) - Number(x.kind === lead));
  // An opening that cannot be made the common length is not offered.
  const handoff = commonLength(openers, aim), usable = openers.filter((o) => handoff >= o.min - 0.02 && handoff <= o.max + HOLD);
  if (usable.length < openers.length) d.warnings.push(`${openers.length - usable.length === 1 ? 'One opening was' : `${openers.length - usable.length} openings were`} left out, because the line would have been cut off.`);
  b.openingUntil(handoff);

  // ── the body ──
  const scenes: Scene[] = [], tail = (x: Beat, most: number) => Math.min(most, Math.max(0.16, x.lines[x.lines.length - 1].after - 0.15)), body = asked.length ? rest : s.beats;
  let step = 0, whoAt = handoff;
  const lesson = dest === 'shorts' && s.archetype === 'tutorial' && recipe.look.framing.layout !== 'bleed', marks: { at: number; text: string }[] = [];
  c.onPicture = lesson; c.large = !lesson && recipe.look.framing.layout === 'page' && b.height > b.width;
  const teach = (l: Line) => (dest === 'shorts' && s.archetype === 'tutorial' && l.tags.has('instruction') ? imperative(l.text) : null), same = (l: Line, t: string) => t.split(' ').length >= (l.w1 - l.w0) * 0.75;
  body.forEach((x, i) => {
    const last = i === body.length - 1, need: Beat['need'] = dest === 'reels' && x.need === 2 && x !== paid && !last ? 3 : x.need;
    // Silence that belongs to the telling: before the payoff, and before a turn after somebody asked.
    const wait = x === paid || last ? [x.lines[0].t0 - 0.05, ...x.lines.slice(1).map((l) => l.t0 - 0.05)] : [], end = last ? tail(x, dest === 'reels' ? 1.3 : 1) : x === paid || body[i + 1] === paid ? tail(x, 0.6) : tail(x, 0.24);
    const clash = talkers > 1 && dest === 'tiktok' && (x.role === 'correction' || x.role === 'reaction') && x.t1 - x.t0 < 3.6;
    scenes.push({ name: x.role, need, sec: c.measure(x.lines, { tail: end }), lay: () => {
      const taught = x.lines.filter((l) => { const t = teach(l); return (lesson && l === told[0]) || (t && same(l, t)); }), listener: Framing = { type: 'one', subject: { type: 'person', not: x.lines[x.lines.length - 1].speaker } }, reel = dest === 'reels' && talkers > 1;
      const p = c.talk(x.lines, {
        beat: BEAT[x.role], evidenceId: x.evidenceId, tail: end, keepPauses: wait, unsaid: taught,
        ...(clash && { framing: () => pair(x.t0) }), ...(reel && i === 0 && { first: pair(x.t0) }), ...(reel && last && end > 0.8 && { close: { sec: Math.min(1.1, end - 0.25), framing: listener } }),
      });
      if (i === 0) whoAt = p.pictures.length > 2 && dest === 'reels' ? b.sec(p.pictures[2].start) : handoff;
      if (x === paid) b.payoff({ at: p.from + 0.15, text: plain(paid.lines[paid.lines.length - 1].text), evidenceId: paid.evidenceId });
      for (const l of x.lines) { const text = teach(l), q = text ? p.pieces.find((y) => y.piece.words.some((w) => Math.abs(w.t0 - l.t0) < 0.02)) : null; if (text && q) { const from = q.at + Math.max(0, l.t0 - q.piece.from); if (lesson) marks.push({ at: from, text }); else b.step(++step, text, { at: from, to: Math.max(from + 2.6, q.at + Math.max(0, l.t1 - q.piece.from) + 0.3) }); } }
    } });
  });
  for (const x of fit(scenes, budgetFor(d) - handoff, mostFor(d) - handoff)) x.lay(x.sec);
  overLength(d);
  d.ending = lesson ? 'Holds the last piece of advice on screen.' : dest === 'reels' && talkers > 1 ? 'After the last line, stays on the listener for a moment.' : 'Ends on the last line, with the silence after it.';
if (lesson) {
    // The advice stays up until the next piece of it, so it can be read, tried and photographed.
    const lead = told[0], first = marks[0]?.at ?? c.now;
    if (first - handoff > 1.2) b.hook(lead.text, { at: handoff, to: first, animOut: STILL });
    // Two at a time, one under the other, so nothing that is still on screen has to move. Where there is no room for two, one by one.
    const { hook, safe, k } = b.layout, num = recipe.look.type.number, two = hook.maxHeight >= 390 * k, top = two ? hook.y - 24 * k : hook.y, room = Math.min(230 * k, safe[1] + safe[3] - top - (Math.min(num.size, 230) * Math.max(1, num.lineHeight) + 12) * k);
    marks.forEach((m, i) => {
      const second = two && i % 2 === 1, until = marks[two ? i - (i % 2) + 2 : i + 1]?.at ?? c.now, s = b.step(i + 1, m.text, { at: m.at, to: until, spot: { y: Math.round(top + (second ? room : 0)) } }), next = marks[i + 1];
      for (const t of [s.number, s.text]) { if (until === c.now) t.animOut = STILL; if (two && !second && next) t.transform.opacity = dimAt(b.frame(next.at) - t.start); }
    });
  }
  if (s.who && talkers > 1 && dest !== 'tiktok' && !lesson) {
    const who = plain(s.who), l = b.layout, [px, py, , ph] = l.picture, bleed = recipe.look.framing.layout === 'bleed', { panel, panelInk } = recipe.look.palette;
    const ok = guardLine(who, [...d.facts, s.who, ...r.lines.slice(0, 4).map((x) => x.text)]).ok, { look } = recipe;
    const style = { family: look.type.caption.family, weight: 600, size: 40, tracking: 0, color: panelInk, align: 'left' as const, box: { color: panel, padX: 20, padY: 12, radius: look.framing.radius ? 14 : 0, mode: 'line' as const } };
    const corner = { x: Math.max(px, l.safe[0]) + 24 * l.k, y: Math.round(Math.min(py + ph, l.safe[1] + l.safe[3]) - 40 * l.k), anchor: [0, 1] as [number, number], align: 'left' as const, maxWidth: 900 * l.k, maxHeight: 130 * l.k, maxLines: 1 };
    // With two people in the picture the label belongs under the face it describes.
    // It needs a shot of theirs that lasts long enough to read it, and leaves with them: over another face it would name the wrong person.
    const shots: [number, number][] = [], enough = readingSec(who) + 0.7;
    for (let t = whoAt; t < Math.min(c.now, whoAt + 14); t += 0.1) if (c.faceOf(main, r.asset.id, t + 0.05)) { const x = shots.at(-1); if (x && t - x[1] < 0.15) x[1] = t; else shots.push([t, t]); }
    const [from, until] = shots.find(([p, q]) => q - p >= enough) ?? shots.sort((x, y) => y[1] - y[0] - x[1] + x[0])[0] ?? [0, 0];
    const seen = c.faceOf(main, r.asset.id, from + 0.1), under = seen && !seen.alone && bleed ? { x: Math.round(Math.min(l.safe[0] + l.safe[2] - 330 * l.k, Math.max(l.safe[0] + 330 * l.k, seen.face[0] + seen.face[2] / 2))), y: Math.round(seen.face[1] + seen.face[3] + 70 * l.k), anchor: [0.5, 0] as [number, number], align: 'center' as const, maxWidth: 660 * l.k, maxHeight: 130 * l.k, maxLines: 2 } : {};
    if (ok && seen && until - from >= 1.6) b.label(who, { at: from + 0.15, to: Math.min(until, from + 3.6), style: bleed && seen && !seen.alone ? { ...style, align: 'center' as const, size: 34 } : style, spot: bleed ? under : corner });
  }
  c.subtitles();
  finishSound(d, r.asset.id);
  return asSpecs(c, usable);
}
/** Steps back when the next piece of advice arrives, without becoming hard to read. */
const dimAt = (f: number) => ({ keys: [{ f: 0, v: 1, ease: 'hold' as const }, { f, v: 1, ease: 'inOut' as const }, { f: f + 9, v: 0.62, ease: 'hold' as const }] });
const reelSize = (r: Reel) => ({ width: r.asset.video?.width ?? 16, height: r.asset.video?.height ?? 9 });
/** The question alone when it stands by itself, otherwise with the sentence before it. */
function shortest(d: Directing, asked: Line[], premise: Line): Line[] { const sec = d.c.measure([premise]); return sec >= 1.2 ? [premise] : asked.slice(-2); }
/** "Then wipe it, slowly, before you test the edge" → "Wipe it". */
export function imperative(s: string): string | null { const t = plain(s.replace(/^(?:so|then|now|first|next|and|okay|just),? /i, '').split(/[,;:]| before | until | so that | because /i)[0]); return t.split(' ').length >= 2 && t.length <= 44 ? upper(t) : null; }

/** Music only where the recipe left it in, quiet enough to stay behind a voice, and the room's own tone in any gap. */
export function finishSound(d: Directing, assetId: string | null): void {
  const { b, c, recipe } = d;
  if (recipe.bed) { b.bed({ gain: (recipe.look.sound.bedGain ?? -3) - (d.story.shape === 'tries' ? 0 : 5) }); const end = b.now; b.endOnBar(d.story.shape === 'tries' ? 1.6 : 0.5); c.holdTo(end, b.now); }
  if (assetId && !recipe.bed) c.fillRoom(gapsIn(b), assetId);
}
function gapsIn(b: CutBuilder): { from: number; to: number }[] {
  const { sequence: q } = b.build(), spans = q.tracks.filter((t) => t.kind === 'audio').flatMap((t) => t.clips.map((x) => [x.start, x.start + x.duration] as const)).sort((x, y) => x[0] - y[0]), out: { from: number; to: number }[] = [];
  let at = b.opening?.duration ?? 0;
  for (const [f, t] of [...spans, [q.duration, q.duration] as const]) { if (f - at > 3) out.push({ from: b.sec(at), to: b.sec(f) }); at = Math.max(at, t); }
  return out;
}
