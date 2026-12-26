/**
 * Cuts one joined story for one destination. The voice is laid first and decides every time; the page is retimed to it and
 * goes on top; the person runs underneath from the first word to the last.
 */
import type { CaptureClip, CutPlan, DirectOptions, Evidence, Rect, Sequence, StoryIdea, StudioContext, TextAnim, TextStyle } from '@cut/core';
import { coveredBy, CutBuilder, cutScope, finishCut, guardLine, factsFrom, measureText, moveSize, readingSec, recipeFor, rightLimit, scaleStyle, type CameraStop, type OpeningSpec, type Recipe, type SourceSpan, type TextSpot } from '@cut/director';
import { plain } from '@cut/footage/material.ts';
import { bondsOf, evidenceOfSpeech, matchesOf, type Bond } from './bond.ts';
import { askedOn } from '@cut/website/story/propose.ts';
import { evenly, Film, onWords, slice, tapSounds, type Act, type Scene, type Tap } from './page.ts';
import { answerWord, BEAT, bodyOf, coverFor, switchesOf, warningsOf, type Item, type Length, type Switch } from './script.ts';
import { stageFor, type Kind, type Stage } from './stage.ts';
import { bare, type Speech } from './speech.ts';
import { ideaId, outcomeOf, quote, shapeOf, SHAPES, type Shape } from './stories.ts';
import { Talk, type Heard, type Shot } from './talk.ts';

const STILL: TextAnim = { type: 'none', frames: 0, stagger: 0, by: 'block' };
interface Job { ctx: StudioContext; idea: StoryIdea; shape: Shape; bond: Bond; recipe: Recipe; b: CutBuilder; stage: Stage; film: Film; facts: string[]; warnings: string[]; length: Length; removed: Talk['removed']; /** Words on screen as headlines, per timeline. */ unseen: Map<CutBuilder, Talk>; ev(s: Speech): Evidence }

export async function direct(ctx: StudioContext, idea: StoryIdea, o: DirectOptions): Promise<CutPlan> {
  const { project: p } = ctx, range = p.brief.targetSec, own = o.targetSec, special = own && (own[0] !== range[0] || own[1] !== range[1]) ? own : undefined, shape = shapeOf(idea);
  ctx.onProgress({ stage: 'direct', label: 'Matching the voice with the film', progress: 0.1 });
  const { bonds } = await bondsOf(ctx), bond = bonds.find((x) => SHAPES.some((s) => ideaId(p, x, s) === idea.id)) ?? null;
  if (!bond || !bond.matches.length) throw new Error('The sentence or the demonstration this idea rests on has changed or was removed. Look for stories again, then make this cut.');
  const extra = new Map<string, Evidence>(), ev = (s: Speech) => { const e = evidenceOfSpeech(p, bond, s); if (!p.evidence[e.id]) extra.set(e.id, e); return e; };
  for (const s of bond.speech) ev(s);
  const known: StudioContext = { ...ctx, project: { ...p, evidence: { ...p.evidence, ...Object.fromEntries(extra) } } };
  const recipe = soundFor(recipeFor(o.destination, idea, known, { ...o, targetSec: special }), shape), size = o.size ?? { width: 1080, height: 1920 }, wide = size.width > size.height * 1.15;
  const b = new CutBuilder({ project: known.project, recipe, name: idea.title, scope: cutScope(known, idea, `${o.destination}${o.look ?? ''}${o.size ? `${size.width}x${size.height}` : ''}`, o.variation ?? 0), size: o.size });
  const capture = wide && bond.shown.second && !bond.shown.second.viewport.mobile ? bond.shown.second : bond.shown.film, stage = stageFor(b, recipe, shape === 'react'), film = await Film.read(ctx, b, bond.shown, capture);
  const used = idea.evidence.map((id) => known.project.evidence[id]).filter((e): e is Evidence => !!e), most = special?.[1];
  const j: Job = { ctx: known, idea, shape, bond, recipe, b, stage, film, facts: [...factsFrom(used), bond.site], warnings: warningsOf(bond), length: most !== undefined && most <= 8 ? 'loop' : special && special[0] >= 35 ? 'long' : 'normal', removed: [], unseen: new Map(), ev };

  const openings = openingsFor(j), limit = most ?? Math.max(recipe.targetSec[1], range[1] === 30 ? 0 : range[1]);
  const items = fit(j, bodyOf(bond, shape, recipe, j.length), limit - openings.handoff);
  b.openingUntil(openings.handoff);
  const { until: total, ending, promise } = lay(j, b, items, openings.handoff);
  b.payoff(promise);
  const evidence = [...extra.values()].filter((e) => idea.evidence.includes(e.id) || items.some((x) => ev(x.speech).id === e.id) || openings.used.some((s) => ev(s).id === e.id));
  if (special && total > special[1] + 1.5) j.warnings.push(`You asked for ${Math.round(special[1])} seconds. This story needs about ${Math.round(total)} to keep its setup and its result.`);
  if (special && total < special[0] - 1.5) j.warnings.push(`The recording and the film carry about ${Math.round(total)} seconds together. CUT did not stretch them to ${Math.round(special[0])}.`);
  if (!bond.reel.asset.video) j.warnings.push('This recording has no picture, so the page stays on screen the whole time.');
  for (const s of new Set([...items.map((x) => x.speech), ...openings.used])) for (const u of s.line.unsure) if (!/^(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)$/i.test(u)) j.warnings.push(`Check the word “${u}” in “${s.text}”: it was not heard clearly.`);
  for (const r of j.removed.filter((x, i, a) => a.findIndex((y) => y.from === x.from && y.to === x.to) === i)) b.mark('note', `Taken out: ${r.text ? `“${r.text}”` : r.why.toLowerCase()}`, 0, { removed: r });

  const built: CutBuilder[] = [b], specs = openings.specs.map((s): OpeningSpec => ({ ...s, build: (q, sec) => { built.push(q); s.build(q, sec); } }));
  const plan = await finishCut(known, { idea, recipe, builder: b, openings: specs, evidence, warnings: j.warnings, covers: [{ at: 0, label: 'First frame' }, { at: promise.at + 0.4, label: 'The result' }, ...(items.at(-1)?.role === 'punch' ? [{ at: Math.max(0, total - 1.4), label: 'Last line' }] : [])] });
  plan.sequences.forEach((s, i) => { name(s); subtitleFile(built[i], j.unseen.get(built[i]), s); });
  plan.cut.warnings = plan.cut.warnings.filter((w) => !/no subtitles/.test(w));
  const why = (axis: Recipe['reasons'][number]['axis']) => recipe.reasons.filter((r) => r.axis === axis).map((r) => `${r.choice}. ${r.because}`).join(' '), main = plan.sequences[0], pages = main.tracks.flatMap((t) => t.clips).filter((c) => c.kind === 'capture').length;
  plan.cut.direction = {
    voice: recipe.voice, opening: `${openings.specs[0].label}. ${openings.specs[0].hypothesis}`, ending,
    shots: `${described(j, items, pages)} The person runs underneath the page for the whole cut, so every cut point can be moved. ${why('look')}`,
    sound: `The recording leads. Each tap lands on the word that names it and stays under the voice. ${why('sound')}`, text: `Subtitles from the recording, moved out of the way of whatever is being shown. ${why('captions')}`,
  };
  return plan;
}
/** Music leaves room for a voice; where a real pause is the point there is none. */
function soundFor(r: Recipe, shape: Shape): Recipe {
  if (!r.bed || shape !== 'react') return r;
  return { ...r, bed: null, reasons: [...r.reasons.filter((x) => x.axis !== 'sound'), { axis: 'sound', choice: 'Original sound only', because: 'The wait before the answer is real, so no music fills it.' }] };
}
const described = (j: Job, items: Item[], pages: number): string => {
  const c = coverFor(j.shape, j.recipe, j.stage.wide);
  return `${c.joined ? 'One continuous move over the page' : `${pages} ${pages === 1 ? 'shot' : 'shots'} of the page`}${j.stage.tile && c.run === 'both' ? (j.stage.bleed ? ', with the person small below it' : ', with the person small beside the words') : ''}${items.at(-1)?.role === 'punch' ? ', then back to the face for the last line, with its pause kept' : ''}.`;
};
/** Drops what matters least until it fits. What the story needs is never cut. */
function fit(j: Job, items: Item[], budget: number): Item[] {
  const t = new Talk(j.b, j.bond, j.recipe, j.stage, j.ctx.project.brief.cleanup), sec = (x: Item) => t.measure(x.speech, x.say) + (x.wait ?? 0);
  let list = items;
  for (const need of [3, 2] as const) while (list.reduce((s, x) => s + sec(x), 0) > budget + 0.8) { const out = list.filter((x) => x.need === need).sort((a, b) => sec(b) - sec(a))[0]; if (!out) break; list = list.filter((x) => x !== out); }
  return list;
}

// ───────────────────────────── the body ─────────────────────────────

function lay(j: Job, b: CutBuilder, items: Item[], from: number): { until: number; ending: string; promise: { at: number; text: string; evidenceId: string } } {
  const { bond, recipe, stage, film, ctx } = j, cover = coverFor(j.shape, recipe, stage.wide), talk = new Talk(b, bond, recipe, stage, ctx.project.brief.cleanup, from, j.removed), noTile = !stage.tile || !bond.reel.asset.video;
  j.unseen.set(b, talk);
  const heard: Heard[] = [];
  items.forEach((x, i) => { heard.push(talk.say(x.speech, { ...x.say, fresh: i === 0 && !bond.roles.problem.length, beat: BEAT[x.role], evidenceId: j.ev(x.speech).id })); b.beat(BEAT[x.role], heard[i].from, j.ev(x.speech).id); if (x.wait) talk.wait(x.wait); });
  const kindOf = (k: Kind): Kind => (!bond.reel.asset.video ? 'page' : noTile && k === 'both' ? 'page' : k);
  const { acts, landed } = actsOf(j, items, heard), edges = talk.edges, sw = switchesOf(bond, items, heard, cover, from).map((s) => ({ ...s, kind: kindOf(s.kind), at: edges.find((e) => Math.abs(e - s.at) < 0.1) ?? s.at }));
  // Nobody states the result, or it was left out: the page is given time to say it itself.
  if (landed && !bond.matches.some((m) => m.moment.kind === 'answer' && items.some((x) => x.speech === m.speech))) { const at = landed.at + Math.max(0.5, film.last.shown - film.last.t0 + 0.45), next = sw.findIndex((s) => s.at > at); sw.splice(next < 0 ? sw.length : next, 0, { at, kind: kindOf(cover.answer), scene: 'answer', item: items.findIndex((x) => x.role === 'turn') }); }
  // Where the control and its answer do not fit one picture, the cut to the answer comes as it changes.
  for (const { taps } of acts) {
    const { tap, at } = taps[taps.length - 1], k = sw.findLastIndex((s) => s.at <= at), s = sw[k], when = at + Math.max(0.35, tap.shown - tap.t0 + 0.12);
    if (s && s.kind !== 'face' && s.scene !== 'answer' && tap.answer && !film.shows(s.kind === 'both' ? stage.shared : stage.page, tap) && (sw[k + 1]?.at ?? talk.now) - when > 0.5) sw.splice(k + 1, 0, { ...s, at: when, scene: 'answer' });
  }
  if (sw[0]?.at > from + 0.01 || !sw.length) sw.unshift({ at: from, kind: kindOf('face'), scene: kindOf('face') === 'page' ? 'start' : null, item: 0 });
  const onPage = sw.at(-1)!.kind !== 'face', until = b.sec(b.frame(talk.now + (onPage ? 0.7 : 0)));

  const shots: Shot[] = [];
  sw.forEach((s, i) => { const to = sw[i + 1]?.at ?? until, last = shots.at(-1); if (to - s.at < 0.02) return; if (last?.kind === s.kind) last.to = to; else shots.push({ from: s.at, to, kind: s.kind }); });
  const near = closeUps(items, heard, shots);
  talk.person(shots, until, near);
  const clips = pages(j, b, sw, acts, from, until, cover.joined, 'detail');
  if (j.shape === 'test') verdicts(j, b, clips, heard, items, acts);
  talk.subtitles(shots);

  // Who is talking is said once, where the look has a place for it.
  const tile = shots.find((s) => s.kind === 'both' && s.to - s.from > 1.2), face = shots.find((s) => s.kind === 'face' && s.to - s.from > 1.2);
  const last = items.at(-1)!, punch = last.role === 'punch' ? heard.at(-1)! : null, where = stage.bleed ? face : tile;
  byline(j, b, where && punch && where.to > punch.from - 0.3 ? { ...where, to: punch.from - 0.3 } : where);
  if (onPage) credit(j, b, Math.max(heard.at(-1)!.said + 0.15, until - 1.6), until);
  music(j, b, from, until, punch);
  b.endAt(until);
  const named = sw.find((x) => x.scene === 'answer'), paid = named ? named.at + 0.1 : landed ? landed.at + film.last.shown - film.last.t0 + 0.1 : heard.find((h, i) => items[i].role === 'proof')?.first ?? from;
  return { until, ending: punch ? `Ends on “${punch.speech.text}” to camera, with the pause before it and the silence after it.` : onPage ? 'Holds the result on the page, with the name under it.' : 'Ends on the person, with the silence after the last word.', promise: { at: Math.min(paid, until - 0.7), text: j.idea.payoff, evidenceId: bond.shown.main.id } };
}
/** Two shots of the same face in a row need a clear change of size, and the line that matters is seen from nearer. */
function closeUps(items: Item[], heard: Heard[], shots: Shot[]): (t: number) => number {
  let size = 1, prev = false;
  const marks = heard.map((h, i) => { const mid = (h.from + h.to) / 2, face = shots.some((s) => s.kind === 'face' && s.from <= mid && s.to > mid); size = items[i].role === 'punch' ? 0.74 : face && prev ? (size > 0.9 ? 0.84 : 1) : 1; prev = face; return { from: h.from - h.lead - 0.01, size }; });
  return (t) => marks.findLast((m) => m.from <= t)?.size ?? 1;
}

/** Which taps belong to which sentence, and on which word each of them lands. */
function actsOf(j: Job, items: Item[], heard: Heard[]): { acts: Act[]; landed: { at: number } | null } {
  const { bond, film } = j, acts: Act[] = [], tapFor = (id: string) => film.taps.find((t) => t.id === id)!;
  heard.forEach((h, i) => {
    const s = items[i].speech, ms = matchesOf(bond, s), run = ms.filter((m) => m.moment.kind === 'run' || m.moment.kind === 'drop'), step = ms.find((m) => m.moment.kind === 'last' || m.moment.kind === 'act'), answer = ms.find((m) => m.moment.kind === 'answer'), t = (k: number) => h.at(k) ?? { t0: h.first, t1: h.said };
    if (run.length) {
      const taps = run[0].moment.steps.map((x) => tapFor(x.id)), cue = Math.min(...run.map((m) => m.cue)), drop = run.find((m) => m.moment.kind === 'drop'), stop = drop ? drop.cue : s.tokens.length - 1;
      const words = s.tokens.flatMap((w, k) => (k >= cue && k <= stop && h.at(k) ? [{ t0: t(k).t0 + 0.05, weight: SMALL.test(bare(w)) ? 0 : 1 }] : [])), at = onWords(words, taps.length) ?? evenly(taps.length, t(cue).t0 + 0.05, Math.max(t(cue).t0 + (taps.length - 1) * 0.28, t(stop).t0 + 0.05));
      acts.push({ from: Math.max(h.from - 0.08, t(cue).t0 - 0.5), taps: taps.map((tap, k) => ({ tap, at: at[k] })) });
    }
    if (step) {
      const taps = step.moment.steps.map((x) => tapFor(x.id)), at = t(step.cue).t0 + 0.12, first = Math.max(h.from, acts.at(-1)?.taps.at(-1)?.at ?? h.from) + 0.25, after = s.tokens.flatMap((w, k) => (k >= step.cue && h.at(k) ? [{ t0: t(k).t0 + 0.08, weight: SMALL.test(bare(w)) ? 0 : 1 }] : [])), times = taps.length > 1 ? onWords(after, taps.length, 0.35) ?? evenly(taps.length, Math.min(first, at), Math.max(h.said - 0.3, first + (taps.length - 1) * 0.3)) : [at], next = items[i + 1] && matchesOf(bond, items[i + 1].speech).find((m) => m.moment.kind === 'answer');
      acts.push({ from: h.from - 0.1, taps: taps.map((tap, k) => ({ tap, at: times[k] })), ...(next && heard[i + 1] ? { by: (heard[i + 1].at(answerWord(items[i + 1].speech, next.cue))?.t0 ?? heard[i + 1].first) - 0.05 } : {}) });
    } else if (answer && answer.moment.steps[0] && !acts.some((a) => a.taps.some((x) => x.tap.id === answer.moment.steps[0].id))) {
      // The deciding step was never announced. It still has to happen before its result is named.
      const tap = tapFor(answer.moment.steps[0].id), word = t(answerWord(s, answer.cue)).t0, before = acts.at(-1)?.taps.at(-1)?.at ?? h.from - 1;
      acts.push({ from: Math.max(before + 0.15, word - 1), taps: [{ tap, at: Math.max(before + 0.3, word - (tap.shown - tap.t0) - 0.2) }] });
    }
  });
  const last = acts.at(-1)?.taps.at(-1);
  return { acts, landed: last && last.tap === film.last ? { at: last.at } : null };
}
const SMALL = /^(?:a|an|the|to|of|and|or|that|who|are|is|it|in|on|for|just|you|i|we|with|then|so|now)$/;

/** Every shot of the page. Each one shows the same running film, so they agree with one another at every cut. */
function pages(j: Job, b: CutBuilder, sw: Switch[], acts: Act[], from: number, until: number, joined: boolean, role: 'picture' | 'detail', titled = false): CaptureClip[] {
  const out: CaptureClip[] = [], { film, stage, recipe, bond } = j, first = acts[0]?.taps[0]?.tap, before = first && film.taps.indexOf(first) > 0 && !sw.some((s) => s.scene === 'start') ? film.taps[film.taps.indexOf(first) - 1].rest : !first && sw[0]?.scene === 'answer' ? film.done : film.start;
  const run = film.run(acts, from, until, before), place = (k: Kind) => (titled ? stage.titled : k === 'both' ? stage.shared : stage.page), taps = acts.flatMap((a) => a.taps);
  const up = sw.map((s, i) => ({ ...s, to: sw[i + 1]?.at ?? until })).filter((s) => s.kind !== 'face' && s.scene && s.to - s.at > 0.03);
  for (let i = 0; i < up.length;) {
    const s = up[i], pl = place(s.kind), group = [s], views = (x: (typeof up)[number], start: number): CameraStop[] => {
      if (x.scene === 'follow') return film.follow(pl, taps.filter((t) => t.at >= x.at - 0.05 && t.at < x.to), start).map((v, k) => (k || x.at - start < 0.02 ? v : { ...v, at: x.at - start + 0.2 }));
      const view = film.view(x.scene!, pl, taps.filter((t) => t.at < x.to - 0.05).at(-1)?.tap ?? film.last), late = x.at - start;
      // The first picture of a cut is already moving: it lands in the first half second and then holds still enough to read.
      if (titled) return [{ view: [view[0], view[1], Math.min(film.c.viewport.width, view[2] * 1.16)], at: 0, hold: 0 }, { view, at: 0.62, hold: 0.5 }];
      return [{ view, at: late > 0.02 ? late + 0.22 : 0, hold: 0.5 }];
    };
    while (up[i + group.length] && up[i + group.length].kind === s.kind && Math.abs(up[i + group.length].at - group.at(-1)!.to) < 0.02 && (joined || moveSize(views(group.at(-1)!, s.at).at(-1)!.view, views(up[i + group.length], s.at)[0].view) < 0.45)) group.push(up[i + group.length]);
    const to = group.at(-1)!.to, stops = group.flatMap((x) => views(x, s.at)), at = b.sec(b.frame(s.at)), end = b.sec(b.frame(to)), main = group.some((x) => x.scene === 'answer') || group.some((x) => x.scene === 'last') ? bond.shown.main : group.some((x) => x.scene === 'start') ? bond.shown.setup ?? bond.shown.main : bond.shown.main;
    const count = group.find((x) => x.scene === 'start' && film.options && (!titled || j.shape === 'test')), spans: SourceSpan[] = slice(run, at - from, end - from);
    const clip = b.captureClip(film.c.id, {
      at, role, transition: null, sounds: false, spans, view: stops, drift: titled ? 0.04 : 0.022, matte: film.ground ?? undefined, name: NAME[group.at(-1)!.scene!], beat: NAME[group[0].scene!], evidenceId: main.id,
      ...(pl.own ? {} : { box: pl.box, radius: 0 }), pointer: { ...(group.every((x) => x.scene === 'answer' || x.scene === 'start') ? { style: 'none' as const } : {}) },
      highlights: count ? [{ rect: film.options!, style: 'box', pad: 4, from: count.at - s.at + 0.1, to: count.to - s.at }] : [],
    });
    out.push(clip);
    kinds.set(clip, s.kind);
    tapSounds(b, recipe, clip, film, taps);
    if (taps.some((t) => t.tap === film.last && t.at >= at - 0.05 && t.at < end - 0.1)) { const t = taps.find((x) => x.tap === film.last)!.at + film.last.shown - film.last.t0, accent = outcomeOf(bond).none ? b.sfx('error', { at: t, gain: -10 }) : b.accent('reveal', t); if (accent && !outcomeOf(bond).none && typeof accent.gain === 'number') accent.gain -= 8; }
    if (role === 'detail' && !pl.own === false && stage.tile && s.kind === 'both') mount(j, b, at, end);
    i += group.length;
  }
  return out;
}
/** Which arrangement a shot of the page was made for. */
const kinds = new WeakMap<CaptureClip, Kind>();
const NAME: Record<Scene, string> = { start: 'What is there', follow: 'The choices', last: 'The deciding step', answer: 'The result' };
/** The look puts a shadow and a border behind the picture area on its own, but only while the main track fills it. */
function mount(j: Job, b: CutBuilder, at: number, to: number): void {
  const f = j.recipe.look.framing, k = b.layout.k, [x, y, w, h] = b.layout.picture, edge = (f.border?.width ?? 0) * k;
  if (f.layout === 'bleed' || (!f.shadow && !f.border)) return;
  b.add('mount', { kind: 'shape', name: 'Frame', shape: 'rect', at, dur: to - at, box: [w + edge * 2, h + edge * 2], transform: { x: x + w / 2, y: y + h / 2, rotation: f.rotate }, radius: f.radius * k + edge * 0.3, fill: f.border?.color ?? j.recipe.look.palette.panel, effects: f.shadow ? [{ id: b.id('fx'), type: 'drop-shadow', enabled: true, params: { color: f.shadow.color, opacity: f.shadow.opacity, blur: f.shadow.blur * k, y: f.shadow.y * k, x: 0 } }] : [] });
}

// ───────────────────────────── words around the picture ─────────────────────────────

function byline(j: Job, b: CutBuilder, s: Shot | undefined): void {
  const who = j.bond.roles.who, at = j.stage.byline, look = j.recipe.look, k = b.layout.k;
  if (!who || !at || !s || !guardLine(who, [...j.facts, ...j.bond.speech.slice(0, 6).map((x) => x.text), who.split(',')[0]]).ok) return;
  const from = s.from + 0.25, to = Math.min(s.to, s.from + (j.stage.bleed ? 3 : 60)), lines = j.stage.bleed ? who : who.replace(', who ', ' ');
  if (to - from < readingSec(who) * 0.86 + 0.6) return;
  b.text(lines, { at: from, to, role: 'label', style: { ...look.type.label, size: Math.max(38, look.type.label.size * 0.9), align: 'left' }, spot: { x: Math.round(at.x), y: Math.round(at.y), anchor: [0, 1], align: 'left', maxWidth: Math.round(at.maxWidth), maxHeight: Math.round(150 * k), maxLines: 2 }, animIn: look.motion.labelIn, animOut: look.motion.labelOut });
}
/** The product's name while its answer is held. */
function credit(j: Job, b: CutBuilder, at: number, to: number): void {
  const { bond, stage, recipe } = j, look = recipe.look;
  if (to - at < readingSec(bond.site) * 0.8 || stage.byline && !stage.bleed) return;
  b.label(bond.site, { at, to, role: 'credit', style: { size: Math.max(46, look.type.label.size) }, animOut: STILL });
}
/** Quiet under the voice, and gone before the last dry line, which gets the room to itself. */
function music(j: Job, b: CutBuilder, from: number, until: number, punch: Heard | null): void {
  if (!j.recipe.bed) return;
  const base = (j.recipe.look.sound.bedGain ?? -3) - 5, bed = b.bed({ gain: base });
  if (!bed || !punch) return;
  const f = (t: number) => b.frame(t), stop = Math.max(from + 0.5, punch.from - 0.35);
  bed.gain = { keys: [{ f: 0, v: base, ease: 'linear' }, { f: f(stop - 0.5), v: base, ease: 'linear' }, { f: f(stop), v: base - 34, ease: 'linear' }, { f: f(until), v: base - 34 }] };
}
/** What was said, held against the page: a small label once the page has settled it, beside the answer and never on it. */
function verdicts(j: Job, b: CutBuilder, clips: CaptureClip[], heard: Heard[], items: Item[], acts: Act[]): void {
  const { film, bond } = j, f = bond.shown.facts;
  heard.forEach((h, i) => {
    const ms = matchesOf(bond, items[i].speech), drop = ms.find((m) => m.moment.kind === 'drop'), end = ms.find((m) => m.moment.kind === 'answer'), tap = drop && acts.flatMap((a) => a.taps).filter((t) => t.at < h.to).at(-1);
    if (drop && tap && f.options && tap.tap.left !== undefined) stamp(j, b, clips, tap.at + tap.tap.shown - tap.tap.t0 + 0.3, h.to + 1.1, acts);
    if (end) stamp(j, b, clips, Math.max(h.first + 0.2, Math.min((h.at(end.cue)?.t1 ?? h.first) + 0.3, h.said - 0.9)), h.said + 0.1, acts);
  });
}
function stamp(j: Job, b: CutBuilder, clips: CaptureClip[], at: number, until: number, acts: Act[] = []): void {
  const clip = clips.find((c) => c.start <= b.frame(at) && c.start + c.duration > b.frame(at) + 20), { film, recipe } = j, k = b.layout.k, text = 'Checked';
  if (!clip) return;
  const to = Math.min(until, b.sec(clip.start + clip.duration)), top = (clip.transform.y as number) - clip.box[1] / 2, left = (clip.transform.x as number) - clip.box[0] / 2;
  // The camera may still be moving, so the place is where the answer will come to rest.
  const said = acts.flatMap((a) => a.taps).filter((t) => t.at <= at).at(-1)?.tap.answer ?? film.last.answer, panel = b.locate(clip, said?.area ?? film.answer, to - 0.05), type = b.locate(clip, said?.type ?? film.headline, to - 0.05), ink = (said?.ink ?? []).map((r) => b.locate(clip, r, to - 0.05)), style = recipe.look.type.callout, m = measureText(text, scaleStyle(style, k), 1e6), w = m.width + 2 * (style.box?.padX ?? 0) * k, h = m.height + 2 * (style.box?.padY ?? 0) * k;
  const foot = Math.min(panel[1] + panel[3], top + clip.box[1]), right = Math.min(panel[0] + panel[2], left + clip.box[0], rightLimit(b.destination, b.width, b.height, panel[1], foot, 40 * k)) - 26 * k, clear = (x: number, y: number) => [type, ...ink].every((r) => x > r[0] + r[2] + 12 * k || x + w < r[0] - 12 * k || y > r[1] + r[3] + 6 * k || y + h < r[1] - 6 * k);
  if (to - at < 0.8) return;
  const spot = [{ x: right - w, y: type[1] + type[3] / 2 - h / 2 }, { x: right - w, y: foot - 22 * k - h }, { x: type[0], y: Math.max(panel[1] + panel[3], ...ink.map((r) => r[1] + r[3])) + 22 * k }].find((s) => clear(s.x, s.y) && s.y > panel[1] && s.y + h < top + clip.box[1] && !coveredBy([s.x, s.y, w, h], b.destination, b.width, b.height));
  // No blank corner on the page: the label goes to the person, or to where the look keeps its labels.
  const { stage } = j, t = stage.tile?.box, l = b.layout.label, cap = recipe.look.type.caption, words = (stage.words.page.y ?? l.y + 4 * h) - cap.size * cap.lineHeight * k, side = t && (t[2] >= b.width * 0.9 ? { x: rightLimit(b.destination, b.width, b.height, t[1] + 28 * k, t[1] + 28 * k + h, 40 * k) - 26 * k - w, y: t[1] + 28 * k } : { x: Math.min(t[0] + t[2] - w * 0.86, b.width - w - 30 * k), y: t[1] + t[3] - h * 0.62 });
  const place = spot ?? (kinds.get(clip) === 'both' && side ? side : { x: l.x - l.anchor[0] * w, y: stage.bleed || stage.wide ? l.y : Math.max(b.layout.safe[1], Math.min(l.y, words - h - 14 * k)) });
  if (!coveredBy([place.x, place.y, w, h], b.destination, b.width, b.height)) b.text(text, { at, to, role: 'callout', style, spot: { x: Math.round(place.x), y: Math.round(place.y), anchor: [0, 0], align: 'left', maxWidth: Math.ceil(w) + 8, maxHeight: 200 * k, maxLines: 1 }, animIn: recipe.look.motion.labelIn, animOut: STILL });
}
/** Tracks are called what they hold. */
function name(s: Sequence): void { for (const t of s.tracks) if (t.kind === 'visual' && t.clips.length) { if (/^Picture/.test(t.name) && t.clips.every((c) => c.kind === 'video' || c.kind === 'sequence') && t.clips.some((c) => c.kind === 'video')) t.name = 'Person'; else if (/^(?:Picture|Detail)/.test(t.name) && t.clips.every((c) => c.kind === 'capture')) t.name = 'Page'; } }
/** Lines that are set as headlines are not drawn twice, but the subtitle files still need them. */
function subtitleFile(b: CutBuilder, talk: Talk | undefined, s: Sequence): void {
  if (!talk?.unseen.length) return;
  const w = talk.unseen, start = b.frame(w[0].t0), end = Math.min(s.duration, b.frame(w[w.length - 1].t1) + 6);
  s.tracks.push({ id: b.id('trk'), kind: 'caption', name: 'Subtitle file only', locked: false, hidden: false, muted: false, solo: false, height: 44, lang: 'en', burnIn: false, clips: [{ id: b.id('cap'), kind: 'caption', name: '', start, duration: Math.max(1, end - start), locked: false, enabled: true, text: w.map((x) => x.text).join(' '), words: w.map((x) => ({ text: x.text, f0: b.frame(x.t0) - start, f1: Math.max(b.frame(x.t0) - start + 1, b.frame(x.t1) - start) })) }] });
}

// ───────────────────────────── ways in ─────────────────────────────

interface Way { kind: 'person' | 'result' | 'line'; label: string; hypothesis: string; build(b: CutBuilder, sec: number): void }
function openingsFor(j: Job): { handoff: number; specs: Way[]; used: Speech[] } {
  const { b, bond, recipe, stage, film, shape } = j, { roles: r } = bond, page0 = askedOn(j.ctx.project), o = outcomeOf(bond, page0?.asks ? page0.text : null), gap = 0.2, own = (shape === 'test' && r.count) || null, P = r.problem, told = shape === 'answer' || shape === 'person';
  const measure = new Talk(b, bond, recipe, stage, j.ctx.project.brief.cleanup), whole = own ? bond.troubles.find((t) => t.kind === 'corrected' && t.usable && t.speech.line === own.line)?.speech ?? own : null;
  const spare = bond.speech.find((s) => !r.told.includes(s) && s !== r.count && !r.after.includes(s) && s.line.t1 - s.line.t0 < 4.5) ?? null, loop = j.length === 'loop' && r.turn ? r.turn : null;
  // The second sentence about the problem opens the body of a story told in order. In the others it is free to lead.
  const lead = loop ? [loop] : whole ? [whole] : P.length ? P.slice(0, 1) : spare ? [spare] : [], line = own ? own : !loop && !told && P.length === 2 ? P[1] : lead[0] ?? null;
  const say = (t: Talk, s: Speech, more: { tail?: number; shown?: boolean; whole?: boolean } = {}) => t.say(s, { tail: gap, fresh: true, whole: s === whole, beat: BEAT.problem, evidenceId: j.ev(s).id, ...more });
  const sec = lead.length ? lead.reduce((n, s) => n + measure.measure(s, { tail: gap, fresh: true, whole: s === whole }), 0) : 2.4, text = loop ? quote(loop.text) : [P.length ? quote(P[0].text) : o.short, j.idea.hook].sort((x, y) => y.length - x.length)[0], handoff = b.sec(b.frame(Math.min(5.6, Math.max(loop ? 1.6 : 2.2, sec, Math.min(sec + 0.45, readingSec(text) * 0.86 + 0.08)))));
  const talkOn = (q: CutBuilder, from = 0) => { const t = new Talk(q, bond, recipe, stage, j.ctx.project.brief.cleanup, from, j.removed); j.unseen.set(q, t); return t; };
  const page = (q: CutBuilder, sw: Switch[], acts: Act[], until: number, role: 'picture' | 'detail', titled = false) => {
    // Under a headline the page is laid lower, and its own colour carries on above it.
    if (titled && !stage.titled.own) q.add(role === 'detail' ? 'detail' : 'ground', { kind: 'texture', at: 0, dur: until, name: 'Page ground', texture: 'solid', colors: [(sw[0].scene === 'answer' ? film.over : film.sky) ?? film.ground ?? recipe.look.palette.ground], box: [q.width, stage.wide ? q.height : stage.titled.box[1]], transform: { x: q.width / 2, y: stage.wide ? q.height / 2 : stage.titled.box[1] / 2 } });
    return pages({ ...j, b: q }, q, sw, acts, 0, until, true, role, titled);
  };
  const used: Speech[] = [...lead], specs: Way[] = [], hasFace = !!bond.reel.asset.video, final = film.last;

  if (lead.length && hasFace) specs.push({ kind: 'person', label: whole ? 'The claim first' : 'The person first', hypothesis: whole ? 'A person getting a number wrong and putting it right should hold people until the page settles it.' : 'A face saying what went wrong should keep more people past two seconds than a page does.', build: (q, until) => {
    const t = talkOn(q), hook = loop ? null : j.idea.hook, same = (s: Speech) => !!hook && plain(hook).toLowerCase().includes(plain(s.text).toLowerCase()), heard = lead.map((s) => say(t, s, { shown: same(s) }));
    const count = whole && bond.matches.find((m) => m.moment.kind === 'start'), word = whole?.correction ? heard[0].at(whole.correction.to) : null, turn = count && word ? word.t0 - 0.1 : null;
    const shots: Shot[] = turn ? [{ from: 0, to: turn, kind: 'face' }, { from: turn, to: until, kind: stage.tile ? 'both' : 'page' }] : [{ from: 0, to: until, kind: 'face' }];
    t.person(shots, until);
    if (turn) { const clips = page(q, [{ at: turn, kind: shots[1].kind, scene: 'start', item: 0 }], [], until, 'detail'); stamp(j, q, clips, turn + 0.4, until); }
    t.subtitles(shots, hook ? shots[0] : undefined);
    if (hook) headline(j, q, hook, 0, Math.min(turn ?? until, until), t);
  } });

  specs.push({ kind: 'result', label: 'The result first', hypothesis: 'Seeing the answer on the page at once should raise average watch time if how it got there is the interesting part.', build: (q, until) => {
    page(q, [{ at: 0, kind: 'page', scene: 'answer', item: 0 }], loop ? [{ from: 0, taps: [{ tap: final, at: 0.35 }] }] : [], until, 'picture', true);
    headline(j, q, P.length && !loop ? quote(P[0].text) : o.short, 0, until);
    const tone = new Talk(q, bond, recipe, stage, 'light');
    if (!recipe.bed) tone.room(0, until);
  } });

  if (shape === 'product' && !loop && o.dare) specs.push({ kind: 'line', label: 'The question first', hypothesis: 'A question the page is about to answer should hold people who have never seen the speaker.', build: (q, until) => {
    page(q, [{ at: 0, kind: 'page', scene: 'start', item: 0 }], [], until, 'picture', true);
    headline(j, q, o.dare, 0, until);
    if (!recipe.bed) new Talk(q, bond, recipe, stage, 'light').room(0, until);
  } });
  else if (line) { used.push(line); specs.push({ kind: 'line', label: 'The line first', hypothesis: 'The strongest sentence, large enough to read without sound, should earn more sends than a face does.', build: (q, until) => {
    const t = talkOn(q);
    say(t, line, { shown: true });
    t.person([{ from: 0, to: until, kind: 'page' }], until);
    const clips = page(q, [{ at: 0, kind: 'page', scene: 'start', item: 0 }], [], until, hasFace ? 'detail' : 'picture', true);
    if (own) stamp(j, q, clips, 0.9, until);
    headline(j, q, own ? line.text : quote(line.text), 0, until);
  } }); }

  const lead0: Way['kind'] = loop ? 'person' : recipe.opening === 'question' || shape === 'product' ? 'line' : recipe.opening === 'result' || recipe.opening === 'reveal' ? 'result' : 'person';
  specs.sort((x, y) => Number(y.kind === lead0) - Number(x.kind === lead0));
  return { handoff, specs, used };
}
/** Text for the first seconds, in the place the look keeps for headlines. A line that goes beyond the evidence is not shown. */
function headline(j: Job, b: CutBuilder, text: string, at: number, to: number, /** Given when the person fills the picture: the words stay off the face. */ talk?: Talk): void {
  const g = guardLine(text, [...j.facts, ...j.bond.speech.map((s) => s.text)]), { stage } = j, l = b.layout, k = l.k;
  if (!g.ok) { j.warnings.push(`The opening text “${text}” was left out: ${g.problems[0]}`); return; }
  let spot: Partial<TextSpot> | undefined = talk ? undefined : stage.titled.words, style: Partial<TextStyle> = {};
  const face = talk && stage.bleed ? talk.faceOn(at + 0.2) : null;
  if (face) {
    // Between chin and subtitles when there is no clear space above the hair.
    const top = l.safe[1] + 24 * k, above = face.top - top - 16 * k, low = Math.round(face.chin + face.high * 0.3), caption = l.caption.y - 90 * k, wide = (y: number) => Math.round(2 * Math.min(rightLimit(b.destination, b.width, b.height, y, y + 260 * k, 60 * k) - b.width / 2, b.width / 2 - 60 * k)), left = l.hook.align === 'left';
    spot = above > 210 * k ? { y: Math.round(top), anchor: [l.hook.anchor[0], 0], maxHeight: Math.round(above), maxLines: 2 } : { x: left ? l.hook.x : Math.round(b.width / 2), y: Math.round(Math.min(low, caption - 210 * k)), anchor: [left ? 0 : 0.5, 0], maxWidth: wide(low), maxHeight: Math.round(Math.max(200 * k, caption - low)), maxLines: 3 };
    style = { size: Math.round(j.recipe.look.type.hook.size * 0.92) };
  }
  b.hook(text, { at, to, animOut: STILL, minSize: 56, ...(spot && { spot }), ...(style.size && { style }) });
}
export type { Tap };
