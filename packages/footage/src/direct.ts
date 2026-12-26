/**
 * Directs one found story for one destination. Each destination gets its own order of shots, its own use of the original
 * sound, its own words on screen and its own ending; the facts and the chronology inside the body stay the same.
 */
import type { CutPlan, DirectOptions, StoryIdea, StudioContext } from '@cut/core';
import { CutBuilder, cutScope, finishCut, guardLine, factsFrom, recipeFor, type OpeningSpec, type Recipe } from '@cut/director';
import { Cutter, type Framing, type Placed } from './cutter.ts';
import type { Line } from './lines.ts';
import { clock, materialOf, plain, reels, upper, type Reel } from './material.ts';
import { faceAt } from './people.ts';
import { personFor } from './reframe.ts';
import { findStories, punch, type Beat, type Story } from './stories.ts';
import { directTries } from './direct-silent.ts';

/** Part of the body: how long it takes, how much it matters, and how to lay it. */
export interface Scene { need: 1 | 2 | 3; sec: number; /** Shortest useful length, for passages that can be cut down. */ least?: number; lay(sec: number): void; name: string }
/** One way into the story, playable for any length between `min` and `max` seconds. */
export interface Opener { kind: 'problem' | 'result' | 'line'; label: string; hypothesis: string; min: number; max: number; build(c: Cutter, seconds: number): void }
export interface Directing { ctx: StudioContext; story: Story; idea: StoryIdea; recipe: Recipe; b: CutBuilder; c: Cutter; reel: Map<string, Reel>; warnings: string[]; facts: string[] }

export async function direct(ctx: StudioContext, idea: StoryIdea, o: DirectOptions): Promise<CutPlan> {
  const material = await materialOf(ctx), found = findStories(material), story = storyFor(idea, found.stories);
  if (!story) throw new Error('The part of the recording this idea rests on has changed or was removed. Look for stories again, then make this cut.');
  const evidence = Object.fromEntries(found.evidence.map((e) => [e.id, e])), missing = found.evidence.filter((e) => !ctx.project.evidence[e.id]);
  const known: StudioContext = { ...ctx, project: { ...ctx.project, evidence: { ...evidence, ...ctx.project.evidence } } };
  const base = recipeFor(o.destination, idea, known, o), recipe = soundFor(base, story);
  // The brief's upper limit is the limit; the recipe's shorter range is what each platform aims for.
  const scope = cutScope(known, idea, `${o.destination}${o.look ?? ''}${o.size ? `${o.size.width}x${o.size.height}` : ''}`, o.variation ?? 0), b = new CutBuilder({ project: known.project, recipe, name: `${idea.title}`, scope, size: o.size });
  const reel = new Map(reels(material).map((r) => [r.asset.id, r])), c = new Cutter(b, recipe, reel, known.project.brief.cleanup);
  const used = idea.evidence.map((id) => known.project.evidence[id]).filter((e) => !!e), d: Directing = { ctx: known, story, idea, recipe, b, c, reel, warnings: [], facts: factsFrom(used) };
  const voices = [...new Set(story.beats.flatMap((x) => x.lines.flatMap((l) => (l.speaker ? [l.speaker] : []))))];
  if (voices.length > 1) c.lead = voices.sort((p, q) => talkTime(story, q) - talkTime(story, p))[0];
  const openings = story.shape === 'arc' ? directArc(d) : story.shape === 'tries' ? directTries(d) : directExchange(d);
  for (const w of new Set(story.beats.flatMap((x) => x.lines.flatMap((l) => l.unsure.map((u) => `Check the word “${u}” at ${clock(l.t0)}: it was not heard clearly.`))))) d.warnings.push(w);
  if (story.inserts.length && usesInsert(b, story)) d.warnings.push(`The closer view comes from “${reel.get(story.inserts[0].assetId)!.asset.name}”. CUT matched it by colour and file order, so check that it shows the same thing.`);
  c.recordRemoved();
  const payoff = b.promise?.paidAtFrame ?? 0;
  const plan = await finishCut(known, { idea, recipe, builder: b, openings, evidence: missing.filter((e) => idea.evidence.includes(e.id) || story.beats.some((x) => x.evidenceId === e.id)), covers: [{ at: 0.4, label: 'Opening' }, { at: b.sec(payoff) + 0.5, label: 'Payoff' }], warnings: d.warnings });
  return plan;
}
const talkTime = (s: Story, v: string) => s.beats.flatMap((b) => b.lines).filter((l) => l.speaker === v).reduce((n, l) => n + l.t1 - l.t0, 0);
const usesInsert = (b: CutBuilder, s: Story) => b.build().sequence.tracks.some((t) => t.clips.some((x) => x.kind === 'video' && s.inserts.some((i) => i.assetId === x.assetId)));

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

/** Drops what matters least, then shortens passages, until the body fits. Never touches a scene the story needs. */
export function fit(scenes: Scene[], budget: number): Scene[] {
  let list = [...scenes];
  const total = () => list.reduce((s, x) => s + x.sec, 0);
  for (const need of [3, 2] as const) while (total() > budget) { const out = list.filter((x) => x.need === need).sort((a, b) => b.sec - a.sec)[0]; if (!out) break; list = list.filter((x) => x !== out); }
  const over = total() - budget, slack = list.reduce((s, x) => s + (x.least !== undefined ? Math.max(0, x.sec - x.least) : 0), 0);
  return over > 0 && slack > 0 ? list.map((x) => (x.least !== undefined ? { ...x, sec: x.sec - Math.max(0, x.sec - x.least) * Math.min(1, over / slack) } : x)) : list;
}
/** The recipe's range is the aim; a story that needs a little more may take it, up to the brief's own limit. */
export const budgetFor = (d: Directing): number => { const [, hi] = d.recipe.targetSec, most = Math.max(hi, d.ctx.project.brief.targetSec[1]); return hi + (most - hi) * 0.7; };
/** The length that the most openings can fill exactly, near three seconds. */
export function commonLength(openers: Opener[], aim = 3): number {
  let best = aim, score = -Infinity;
  for (let s = 1.8; s <= 4.6; s += 1 / 30) { const v = openers.reduce((n, o) => n + (s >= o.min - 0.01 && s <= o.max + 0.45 ? 1 : 0) - (s > o.max ? 0.05 : 0), 0) - Math.abs(s - aim) * 0.12; if (v > score) { score = v; best = s; } }
  return Math.round(best * 30) / 30;
}
export const asSpecs = (c: Cutter, openers: Opener[]): OpeningSpec[] => openers.map((o) => ({ label: o.label, hypothesis: o.hypothesis, build: (b, s) => { const own = c.on(b); own.lead = c.lead; o.build(own, s); own.subtitles(); } }));

/** A spoken line stretched into the silence around it, so that it fills an opening exactly. */
export function lineOpener(d: Directing, lines: Line[], o: { kind?: Opener['kind']; label: string; hypothesis: string; framing?: (c: Cutter) => Framing | undefined; hook?: string; under?: (c: Cutter, s: number) => void }): Opener {
  const first = lines[0], last = lines[lines.length - 1], base = d.c.measure(lines, { head: 0.08, tail: 0.14 }), before = Math.min(0.7, Math.max(0, first.gap - 0.12)), after = Math.min(1.1, Math.max(0, last.after - 0.2));
  return {
    kind: o.kind ?? 'line', label: o.label, hypothesis: o.hypothesis, min: base, max: base + before + after,
    build: (c, s) => {
      const extra = Math.max(0, s - base), tail = Math.min(after, extra * 0.75), head = Math.min(before, extra - tail), f = o.framing?.(c);
      const t = c.talk(lines, { head: 0.08 + head, tail: 0.14 + tail, reactions: false, ...(f && { framing: () => f }) });
      // Rounding to frames can leave a frame or two; the last picture is held for those.
      if (t.to > s) c.b.endAt(s);
      if (o.hook) hookOn(c, d, o.hook, s);
      o.under?.(c, s);
    },
  };
}
/** Text for the first seconds. A line that goes beyond the evidence is not shown. */
export function hookOn(c: Cutter, d: Directing, text: string, to: number, o: { emphasis?: string; at?: number; over?: Framing } = {}): void {
  const g = guardLine(text, d.facts);
  if (!g.ok) { d.warnings.push(`The opening text “${text}” was left out: ${g.problems[0]}`); return; }
  // Over two stacked pictures the words sit on the seam, where they cover neither face nor thing.
  const l = c.b.layout, [px, py, pw, ph] = l.picture, seam = o.over?.type === 'stack' && l.hook.y >= py;
  c.b.hook(text, { at: o.at ?? 0, to, ...(d.recipe.destination === 'shorts' && { animOut: STILL }), ...(seam && { spot: { x: px + pw / 2, y: Math.round(py + ph * 0.48), anchor: [0.5, 0.5], align: 'center', maxWidth: Math.round(pw * 0.8), maxHeight: Math.round(ph * 0.15), maxLines: 2 }, style: { align: 'center' as const, size: Math.min(l.k * 84, 84) }, minSize: 60 }), ...(o.emphasis && text.includes(o.emphasis) && { emphasis: o.emphasis }) });
}
export const quote = (s: string): string => `“${s.replace(/[“”"]/g, '').trim()}”`;
const numberIn = (s: string): string | undefined => /[$€£]?\d[\d,.]*\d|[$€£]?\d/.exec(s)?.[0];

// ───────────────────────────── something is tried until it works ─────────────────────────────

/** "This speaker has been humming for a week" → "Why was this speaker humming?" Null when the sentence is built differently. */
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
  const caption = (text: string, at: number, to: number, f: Framing) => { if (guardLine(text, d.facts).ok) { const p = c.onPicture ? c.pictureCaption(recipe.look) : null; b.captionLines([{ text, at, to }], p ? { y: p.y, style: p.style } : f.type === 'stack' ? { y: c.seam } : {}); } };
  /** Large words where the headline was, for as long as they are true. */
  const headline = (text: string, at: number, to: number, still = false) => { if (guardLine(text, d.facts).ok && to - at > 0.6) b.hook(text, { at, to, ...(still && { animIn: STILL, animOut: STILL }) }); };
  c.onPicture = dest === 'shorts' && recipe.look.framing.layout !== 'bleed';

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
    o.hear(r.asset.id, from, from + sec, f, { beat: 'The result', evidenceId: won.evidenceId });
    const answer = button?.lines.find((l) => l.is) ?? cause?.lines[0];
    if (answer) hookOn(o, d, quote(answer.text), sec, { over: f });
  } });
  else openers.push(lineOpener(d, won.lines, { kind: 'result', label: 'The result first', hypothesis: 'Showing that it worked should raise watch time if the how is the interesting part.', hook: problem ? quote(problem.lines[0].text) : undefined }));
  if (useful) openers.push(lineOpener(d, useful, { label: 'The most useful line first', hypothesis: 'One complete, useful sentence should earn more saves than either sound.', hook: q ?? (problem ? quote(problem.lines[0].text) : undefined) }));

  // The first opening is the one this destination would post.
  const lead: Opener['kind'] = recipe.opening === 'question' ? 'line' : recipe.opening === 'result' || (recipe.opening === 'reveal' && dest === 'reels') ? 'result' : 'problem';
  openers.sort((x, y) => Number(y.kind === lead) - Number(x.kind === lead));
  const handoff = commonLength(openers, dest === 'shorts' ? 3.2 : 2.8);
  b.openingUntil(handoff);

  // ── the body ──
  let after = () => {};
  const scenes: Scene[] = [], add = (x: Scene) => scenes.push(x), tail = (x: Beat, most: number) => Math.min(most, Math.max(0.16, x.lines[x.lines.length - 1].after - 0.15));
  const talk = (x: Beat, o: Partial<Parameters<Cutter['talk']>[1]> & { need?: Beat['need']; after?: (p: Placed) => void } = {}) => { const { need, after: then, ...rest } = o; add({ name: x.role, need: need ?? (refuted(x) ? 1 : x.need), sec: c.measure(x.lines, rest), lay: () => { const p = c.talk(x.lines, { beat: BEAT[x.role], evidenceId: x.evidenceId, ...rest }); then?.(p); } }); };
  const listen = (x: Beat, sec: number, label: string, o: { need?: Beat['need']; note?: string; pay?: boolean; transition?: 'accent' } = {}) => add({ name: 'hear', need: o.need ?? 1, sec: Math.min(sec, x.t1 - x.t0), least: Math.min(1.2, x.t1 - x.t0), lay: (n) => {
    const from = x.t0, f = both(from, from + n), h = c.hear(r.asset.id, from + 0.02, from + 0.02 + n, f, { beat: label, evidenceId: x.evidenceId, transition: o.transition });
    if (o.pay) b.payoff({ at: h.from + 0.15, text: 'The difference is heard', evidenceId: x.evidenceId });
    if (dest === 'reels' && recipe.look.framing.layout !== 'bleed') headline(label, h.from, h.to);
    if (o.note) caption(o.note, h.from + 0.12, h.to - 0.05, f);
  } });
  /** A wrong guess has to be heard when it is taken back later. */
  const refuted = (x: Beat) => x.role === 'attempt' && x.lines.some((l) => l.is && beats.some((y) => y.lines.some((z) => z.not && sameThing(z.not, l.is!))));
  /** Hands at work under their own sound, from the nearer clip when there is one. */
  const work = (x: Beat, sec: number, need: Beat['need']) => { const from = x.hits?.length ? Math.max(x.t0, x.hits[0] - 0.25) : x.t0, n = Math.min(sec, x.t1 - from); add({ name: 'work', need, sec: n, least: Math.min(1, n), lay: (dur) => { c.hear(r.asset.id, from, from + dur, insert && x.role === 'turn' ? { type: 'insert', insert, part: 'change' } : { type: 'one', subject: { type: 'boxes', boxes: [x.box!, ...faceBox(r, from)] }, zoom: 0.9 }, { beat: 'The fix', evidenceId: x.evidenceId }); } }); };
  const covered = (x: Beat) => { // The loose part is shown while it is being named, once the speaker has been seen saying so.
    if (!insert?.still || !x.lines.length) return {};
    const len = c.measure(x.lines), from = Math.min(len * 0.32, 1.25);
    return { cover: { insert, part: 'still' as const, from, to: Math.min(len, from + Math.min(2.2, insert.still[1] - insert.still[0])) } };
  };
  const hum = trouble && r.analysis.sound!.passages.some((p) => Math.abs(p.t0 - trouble.t0) < 0.1 && p.hum > 12) ? '[electrical hum]' : trouble ? '[noise]' : '', clear = won.kind === 'hear' && hum ? (hum === '[noise]' ? '[same sound, no noise]' : '[same sound, no hum]') : '';

  if (dest === 'reels') {
    // Before, the cause, the fix, after. The sound tells it, the words stay short.
    if (trouble) listen(trouble, 2.4, 'Before', { note: hum }); else if (problem) talk(problem);
    const right = s.suspects.find((x) => x.right), k = scenes.length;
    if (cause) talk(cause, covered(cause)); else if (ruled) talk(ruled);
    for (const x of beats) if (x.kind === 'do' && x.role === 'turn') work(x, 2.4, 1);
    if (right && recipe.look.framing.layout !== 'bleed') { const own = scenes.slice(k); let from = 0; own.forEach((x, i) => { const lay = x.lay; x.lay = (n) => { if (!i) from = c.now; lay(n); if (i === own.length - 1) headline(upper(right.text), from, c.now); }; }); }
    for (const x of say('setup')) talk(x, { need: 2 });
    if (won.kind === 'hear') listen(won, 3.1, 'After', { note: clear, pay: true }); else talk(won, { after: (p) => b.payoff({ at: p.from + 0.2, text: plain(won.lines[0].text), evidenceId: won.evidenceId }) });
    if (reaction) talk(reaction, { need: 1, tail: tail(reaction, 0.9) });
  } else if (dest === 'shorts') {
    // One suspect after another, each with a number and a verdict.
    const steps = s.suspects, shown = new Set<Beat>(), marks: { at: number; n: number; title: string }[] = [];
    let ended = 0;
    /** Runs something at the moment the next scene begins, whatever was dropped before it. */
    const tag = (k: number, f: () => void) => { for (const x of scenes.slice(k)) { const lay = x.lay; let first = true; x.lay = (n) => { if (first) f(); first = false; lay(n); }; } };
    if (problem) talk(problem);
    steps.forEach((x, i) => {
      const own = x.right ? beats.filter((y) => (y === cause || (y.role === 'turn' && y.kind !== 'say')) && !shown.has(y)) : beats.filter((y) => y.attempt === x.attempt && y.kind !== 'do' && !shown.has(y)), k = scenes.length;
      own.forEach((y) => { shown.add(y); if (y.kind === 'hear') listen(y, 1.4, 'Still there', { note: hum }); else if (y.kind === 'do') work(y, 2, 1); else talk(y, y === cause ? covered(y) : {}); });
      // Why this one was ruled out belongs to its own number.
      if (!x.right && ruled && !shown.has(ruled) && ruled.lines.some((l) => l.not && sameThing(l.not, x.text))) { shown.add(ruled); talk(ruled); }
      const title = `${upper(x.text)}${x.right ? '.' : '?'}`;
      let done = false;
      tag(k, () => { if (!done) marks.push({ at: c.now, n: i + 1, title }); done = true; });
    });
    if (ruled && !shown.has(ruled)) talk(ruled);
    if (cause && !shown.has(cause)) talk(cause, covered(cause));
    const k = scenes.length;
    for (const x of say('setup')) talk(x, { need: 2 });
    if (won.kind === 'hear') listen(won, 2.6, 'The result', { note: clear, pay: true, transition: 'accent' }); else talk(won, { after: (p) => b.payoff({ at: p.from + 0.2, text: plain(won.lines[0].text), evidenceId: won.evidenceId }) });
    if (reaction) talk(reaction, { need: 2, tail: tail(reaction, 0.35) });
    if (button) { const l = button.lines.filter((x) => x.is || x === button.lines[button.lines.length - 1]); add({ name: 'button', need: 1, sec: c.measure(l, { tail: tail(button, 1.1) }), lay: () => { ended = c.now; c.talk(l, { beat: 'The answer', evidenceId: button.evidenceId, tail: tail(button, 1.1), captions: false }); } }); }
    tag(k, () => { if (!ended) ended = c.now; });
    after = () => {
      // The question stays up until the first suspect, each suspect until the next, and the answer until the end.
      if (q && marks.length) headline(q, handoff, marks[0].at, true);
      marks.forEach((m, i) => { if (guardLine(m.title, d.facts).ok) b.step(m.n, m.title, { at: m.at, to: marks[i + 1]?.at ?? ended }); });
      const line = button?.lines.find((x) => x.is) ?? button?.lines.at(-1);
      if (line && ended) headline(plain(line.text) + '.', ended, c.now);
    };
  } else {
    // In the order it happened, quickly, wrong guesses included, down to the last line.
    const again = heard.filter((x) => x !== won).length > 1;
    for (const x of beats) {
      if (x.lines[0]?.tags.has('listen') && x.role === 'problem') continue;
      if (x.kind === 'hear') { if (x === won) listen(x, 2.5, 'The result', { note: clear, pay: true, transition: 'accent' }); else if (x !== trouble || !again) listen(x, 1.5, 'Still there', { note: hum }); } else if (x.kind === 'do') work(x, x.role === 'turn' ? 1.7 : 1.2, x.role === 'turn' ? 1 : 3);
      else if (x === won) talk(x, { after: (p) => b.payoff({ at: p.from + 0.2, text: plain(x.lines[0].text), evidenceId: x.evidenceId }) });
      else talk(x, x === cause ? covered(x) : x === reaction ? { tail: tail(x, 0.5) } : x === button ? { tail: tail(x, 1.2), keepPauses: x.lines.slice(1).map((l) => l.t0 - 0.05) } : {});
    }
  }
  for (const x of fit(scenes, budgetFor(d) - handoff)) x.lay(x.sec);
  after();
  c.subtitles();
  finishSound(d, r.asset.id);
  return asSpecs(c, openers);
}
const STILL = { type: 'none' as const, frames: 0, stagger: 0, by: 'block' as const };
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
  const pair = (from: number, to: number): Framing => { const p = personFor(r.analysis, { type: 'person', speaker: host }, from), g = personFor(r.analysis, { type: 'person', speaker: main }, from); return p && g && p !== g ? (recipe.look.framing.layout === 'page' ? { type: 'wide', box: [Math.min(faceAt(p, from)[0], faceAt(g, from)[0]), 0, Math.abs(faceAt(p, from)[0] - faceAt(g, from)[0]) + faceAt(g, to)[2], 1] } : { type: 'stack', top: { type: 'person', speaker: host }, bottom: { type: 'person', speaker: main } }) : { type: 'one', subject: { type: 'person', speaker: main } }; };

  // ── ways in ──
  const openers: Opener[] = [], ask = asked.length ? shortest(d, asked, premise) : null, quotable = [...told].filter((l) => l.speaker === main && !paid.lines.includes(l) && l.t1 - l.t0 >= 1.3 && l.t1 - l.t0 <= 4.3).sort((x, y) => punch(y) - punch(x))[0], end = paid.lines.filter((l) => l.t1 - l.t0 <= 4.4).sort((x, y) => punch(y) - punch(x))[0];
  if (ask) openers.push(lineOpener(d, ask, { kind: 'problem', label: premise.tags.has('question') ? 'The question first' : 'The claim first', hypothesis: 'Hearing the question asked should help people decide quickly that this is for them.', framing: () => (talkers > 1 && dest !== 'tiktok' ? pair(ask[0].t0, ask[ask.length - 1].t1) : undefined), hook: undefined }));
  if (end) openers.push(lineOpener(d, [end], { kind: 'result', label: 'The ending first', hypothesis: 'Opening on where it ends up should make people want to know how it got there.', hook: onScreen }));
  if (quotable) openers.push(lineOpener(d, [quotable], { label: 'The strongest line first', hypothesis: 'The most surprising complete sentence should earn more sends than the question does.', hook: onScreen }));
  if (!openers.length) openers.push(lineOpener(d, [told[0]], { label: 'Straight in', hypothesis: 'Starting without an introduction should keep more people past two seconds.' }));
  const lead: Opener['kind'] = dest === 'reels' ? 'result' : dest === 'shorts' || recipe.opening === 'question' ? 'problem' : 'line';
  openers.sort((x, y) => Number(y.kind === lead) - Number(x.kind === lead));
  // An opening that cannot be made the common length is not offered.
  const handoff = commonLength(openers, 3), usable = openers.filter((o) => handoff >= o.min - 0.02 && handoff <= o.max + 0.45);
  if (usable.length < openers.length) d.warnings.push(`${openers.length - usable.length === 1 ? 'One opening was' : `${openers.length - usable.length} openings were`} left out, because the line would have been cut off.`);
  b.openingUntil(handoff);

  // ── the body ──
  const scenes: Scene[] = [], tail = (x: Beat, most: number) => Math.min(most, Math.max(0.16, x.lines[x.lines.length - 1].after - 0.15)), body = asked.length ? rest : s.beats;
  let step = 0;
  body.forEach((x, i) => {
    const last = i === body.length - 1, prev = body[i - 1], need: Beat['need'] = dest === 'reels' && x.need === 2 && x !== paid && !last ? 3 : x.need;
    // Silence that belongs to the telling: before the payoff, and before a turn after somebody asked.
    const wait = x === paid || last ? [x.lines[0].t0 - 0.05, ...x.lines.slice(1).map((l) => l.t0 - 0.05)] : [], end = last ? tail(x, dest === 'reels' ? 1.3 : 1) : x === paid || body[i + 1] === paid ? tail(x, 0.6) : tail(x, 0.24);
    const clash = talkers > 1 && dest === 'tiktok' && (x.role === 'correction' || x.role === 'reaction') && x.t1 - x.t0 < 3.6;
    scenes.push({ name: x.role, need, sec: c.measure(x.lines, { tail: end }), lay: () => {
      const p = c.talk(x.lines, { beat: BEAT[x.role], evidenceId: x.evidenceId, tail: end, keepPauses: wait, ...(clash && { framing: () => pair(x.t0, x.t1) }), ...(dest === 'reels' && i === 0 && talkers > 1 && { framing: () => pair(x.t0, x.t1) }) });
      if (x === paid) b.payoff({ at: p.from + 0.15, text: plain(paid.lines[paid.lines.length - 1].text), evidenceId: paid.evidenceId });
      if (dest === 'shorts' && s.archetype === 'tutorial') for (const l of x.lines) if (l.tags.has('instruction')) { const t = p.pieces.find((q) => q.piece.words.some((w) => Math.abs(w.t0 - l.t0) < 0.02)); const text = imperative(l.text); if (t && text) b.step(++step, text, { at: t.at + Math.max(0, l.t0 - t.piece.from), to: Math.min(p.to, t.at + Math.max(0, l.t1 - t.piece.from) + 0.4) }); }
    } });
    void prev;
  });
  for (const x of fit(scenes, budgetFor(d) - handoff)) x.lay(x.sec);
  if (s.who && talkers > 1 && dest !== 'tiktok') { const who = plain(s.who); if (guardLine(who, [...d.facts, s.who, ...r.lines.slice(0, 4).map((l) => l.text)]).ok) b.label(who, { at: handoff + 0.3, to: handoff + 3.4 }); }
  c.subtitles();
  finishSound(d, r.asset.id);
  return asSpecs(c, usable);
}
/** The question alone when it stands by itself, otherwise with the sentence before it. */
function shortest(d: Directing, asked: Line[], premise: Line): Line[] { const sec = d.c.measure([premise]); return sec >= 1.2 ? [premise] : asked.slice(-2); }
/** "Then wait one hour, one full hour before you cut it" → "Wait one hour". */
export function imperative(s: string): string | null { const t = plain(s.replace(/^(?:so|then|now|first|next|and|okay|just),? /i, '').split(/[,;:]| before | until | so that | because /i)[0]); return t.split(' ').length >= 2 && t.length <= 44 ? upper(t) : null; }

/** Music only where the recipe left it in, quiet enough to stay behind a voice, and the room's own tone in any gap. */
export function finishSound(d: Directing, assetId: string | null): void {
  const { b, c, recipe } = d;
  if (recipe.bed) { b.bed({ gain: (recipe.look.sound.bedGain ?? -3) - (d.story.shape === 'tries' ? 0 : 5) }); b.endOnBar(d.story.shape === 'tries' ? 1.6 : 0.5); }
  if (assetId && !recipe.bed) c.fillRoom(gapsIn(b), assetId);
}
function gapsIn(b: CutBuilder): { from: number; to: number }[] {
  const { sequence: q } = b.build(), spans = q.tracks.filter((t) => t.kind === 'audio').flatMap((t) => t.clips.map((x) => [x.start, x.start + x.duration] as const)).sort((x, y) => x[0] - y[0]), out: { from: number; to: number }[] = [];
  let at = b.opening?.duration ?? 0;
  for (const [f, t] of [...spans, [q.duration, q.duration] as const]) { if (f - at > 3) out.push({ from: b.sec(at), to: b.sec(f) }); at = Math.max(at, t); }
  return out;
}
