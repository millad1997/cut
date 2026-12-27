/**
 * Cuts one joined story for one destination. The voice is laid first and decides every time; the page is retimed to it and
 * goes on top; the person runs underneath from the first word to the last.
 */
import type { CutPlan, DirectOptions, Evidence, StoryIdea, StudioContext } from '@cut/core';
import { CutBuilder, cutScope, factsFrom, finishCut, readingSec, recipeFor, type OpeningSpec, type Recipe } from '@cut/director';
import { bondsOf, evidenceOfSpeech, matchesOf } from './bond.ts';
import { byline, closing, music, name, SIGN_SEC, subtitleFile, verdicts } from './labels.ts';
import { outOfStep, pressesIn } from './measure.ts';
import { openingsFor } from './openings.ts';
import { evenly, Film, onWords, type Act } from './page.ts';
import { answerWord, BEAT, bodyOf, coverFor, standing, switchesOf, warningsOf, type Item, type Switch } from './script.ts';
import { pages, shade, type Job } from './shots.ts';
import { bare, type Speech } from './speech.ts';
import { stageFor, type Kind } from './stage.ts';
import { ideaId, ideasOf, outcomeOf, shapeOf, SHAPES, type Shape } from './stories.ts';
import { Talk, type Heard, type Shot } from './talk.ts';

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
  const capture = wide && bond.shown.second && !bond.shown.second.viewport.mobile ? bond.shown.second : bond.shown.film, film = await Film.read(ctx, b, recipe, bond.shown, capture), stage = stageFor(b, recipe, { rect: film.whole, page: capture.viewport.width }, shape === 'react');
  const used = idea.evidence.map((id) => known.project.evidence[id]).filter((e): e is Evidence => !!e), most = special?.[1], ours = ideasOf(p, bond).ideas.find((i) => i.id === idea.id)?.hook;
  const j: Job = { ctx: known, idea, shape, bond, recipe, b, stage, film, facts: [...factsFrom(used), bond.site], warnings: [], own: idea.hook.trim() && ours !== undefined && idea.hook.trim() !== ours ? idea.hook.trim() : null, length: most !== undefined && most <= 8 ? 'loop' : special && special[0] >= 35 ? 'long' : 'normal', removed: [], unseen: new Map(), ev };

  const openings = openingsFor(j), limit = most ?? Math.max(recipe.targetSec[1], range[1] === 30 ? 0 : range[1]);
  const items = standing(fit(j, bodyOf(bond, shape, recipe, j.length), limit - openings.handoff), openings.last), said = [...openings.used, ...items.map((x) => x.speech)];
  j.warnings.push(...warningsOf(bond, said, shape === 'show' || shape === 'test' || j.length === 'long'));
  b.openingUntil(openings.handoff);
  const laid = lay(j, b, items, openings.handoff), { until: total, ending, promise } = laid;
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
  const main = plan.sequences[0], captures = known.project.captures, presses = pressesIn(main, captures);
  plan.cut.warnings.push(...outOfStep([...presses, ...plan.sequences.slice(1).flatMap((x) => pressesIn(x, captures))]));
  if (!findable(plan.sequences, bond.site)) plan.cut.warnings.push(`“${bond.site}” is never seen or heard in this cut, so nobody can look it up. Add the name to a line of text.`);
  const why = (axis: Recipe['reasons'][number]['axis']) => recipe.reasons.filter((r) => r.axis === axis).map((r) => `${r.choice}. ${r.because}`).join(' '), shown = presses.filter((x) => laid.words.has(x.stepId)), late = shown.map((x) => (x.seen - b.frame(laid.words.get(x.stepId)!.at)) / 30), one = shown.at(-1), answered = one?.answered != null ? (one.answered - one.seen) / 30 : null;
  plan.cut.direction = {
    voice: recipe.voice, opening: `${openings.specs[0].label}. ${openings.specs[0].hypothesis}`, ending,
    shots: `${laid.shots} The person runs underneath the page for the whole cut, so every cut point can be moved.`,
    sound: `The recording leads.${one ? ` “${laid.words.get(one.stepId)!.word}” is pressed ${late.at(-1)! < 0.05 ? 'as the word is said' : `${late.at(-1)!.toFixed(1)} seconds after the word is said`}${answered === null ? '' : answered < 0.35 ? ', and the page answers at once' : `, and the page answers ${answered.toFixed(1)} seconds later`}.` : ''} ${why('sound')}`,
    text: 'Every sentence after the opening has subtitles, clear of the page, of the face and of the app’s buttons.',
  };
  return plan;
}
/** Whether the product's name can be read for a second, or is heard, somewhere in the body. Openings are swapped, so they do not count. */
function findable(all: CutPlan['sequences'], site: string): boolean {
  const has = (t: string) => t.toLowerCase().includes(site.toLowerCase());
  return all[0].tracks.flatMap((t) => t.clips).some((c) => (c.kind === 'text' && c.duration >= 30 && has(c.text)) || (c.kind === 'caption' && has(c.text)));
}
/** Music leaves room for a voice; where a real pause is the point there is none. */
function soundFor(r: Recipe, shape: Shape): Recipe {
  if (!r.bed || shape !== 'react') return r;
  return { ...r, bed: null, reasons: [...r.reasons.filter((x) => x.axis !== 'sound'), { axis: 'sound', choice: 'Original sound only', because: 'The wait before the answer is real, so no music fills it.' }] };
}
/** Drops what matters least until it fits. What the story needs is never cut. */
function fit(j: Job, items: Item[], budget: number): Item[] {
  const t = new Talk(j.b, j.bond, j.recipe, j.stage, j.ctx.project.brief.cleanup), sec = (x: Item) => t.measure(x.speech, x.say) + (x.wait ?? 0);
  let list = items;
  for (const need of [3, 2] as const) while (list.reduce((s, x) => s + sec(x), 0) > budget + 0.8) { const out = list.filter((x) => x.need === need).sort((a, b) => sec(b) - sec(a))[0]; if (!out) break; list = list.filter((x) => x !== out); }
  return list;
}

// ───────────────────────────── the body ─────────────────────────────

interface Body { until: number; ending: string; /** What was really laid out, for the card. */ shots: string; promise: { at: number; text: string; evidenceId: string }; /** The word a step was put on, and when that word is heard. */ words: Map<string, { word: string; at: number }> }
function lay(j: Job, b: CutBuilder, items: Item[], from: number): Body {
  const { bond, recipe, stage, film, ctx } = j, cover = coverFor(j.shape, recipe, stage.wide), talk = new Talk(b, bond, recipe, stage, ctx.project.brief.cleanup, from, j.removed), noTile = !stage.tile || !bond.reel.asset.video;
  j.unseen.set(b, talk);
  const heard: Heard[] = [];
  items.forEach((x, i) => { heard.push(talk.say(x.speech, { ...x.say, fresh: i === 0 && !bond.roles.problem.length, beat: BEAT[x.role], evidenceId: j.ev(x.speech).id })); b.beat(BEAT[x.role], heard[i].from, j.ev(x.speech).id); if (x.wait) talk.wait(x.wait); });
  const kindOf = (k: Kind): Kind => (!bond.reel.asset.video ? 'page' : noTile && k === 'both' ? 'page' : k);
  const { acts, landed, words } = actsOf(j, items, heard), edges = talk.edges, sw = switchesOf(bond, items, heard, cover, from).map((s) => ({ ...s, kind: kindOf(s.kind), at: edges.find((e) => Math.abs(e - s.at) < 0.1) ?? s.at }));
  // Nobody states the result, or it was left out: the page is given time to say it itself.
  const unsaid = !!landed && !bond.matches.some((m) => m.moment.kind === 'answer' && items.some((x) => x.speech === m.speech));
  if (landed && unsaid) { const at = landed.at + Math.max(0.5, film.last.shown - film.last.t0 + 0.45), next = sw.findIndex((s) => s.at > at); sw.splice(next < 0 ? sw.length : next, 0, { at, kind: kindOf(cover.answer), scene: 'answer', item: items.findIndex((x) => x.role === 'turn') }); }
  // Where the control and its answer do not fit one picture, the cut to the answer comes as it changes.
  for (const { taps } of acts) {
    const { tap, at } = taps[taps.length - 1], k = sw.findLastIndex((s) => s.at <= at), s = sw[k], when = at + Math.max(0.35, tap.shown - tap.t0 + 0.12);
    if (s && s.kind !== 'face' && s.scene !== 'answer' && tap.answer && !film.shows(s.kind === 'both' ? stage.shared : stage.page, tap) && (sw[k + 1]?.at ?? talk.now) - when > 0.5) sw.splice(k + 1, 0, { ...s, at: when, scene: 'answer' });
  }
  if (sw[0]?.at > from + 0.01 || !sw.length) sw.unshift({ at: from, kind: kindOf('face'), scene: kindOf('face') === 'page' ? 'start' : null, item: 0 });
  const onPage = sw.at(-1)!.kind !== 'face', last = items.at(-1)!, punch = last.role === 'punch' ? heard.at(-1)! : null, silent = punch ? punch.from : Infinity;
  // The name is said once, by whoever is talking, or it is the last thing on screen. Without either there is nothing to look up.
  const kept = shotsOf(sw, talk.now), known = byline(j, b, kept, silent) >= 1 || named(items, bond.site), ends = heard.at(-1)!.said, shown = landed ? landed.at + film.last.shown - film.last.t0 : from, own = landed && unsaid ? outcomeOf(bond).short : null, read = own ? readingSec(own) * 0.86 + 0.25 : 0, told = Math.max(shown + 0.35, ends + 0.12);
  const until = b.sec(b.frame(Math.max(onPage ? ends + 0.6 : talk.now, own ? told + read + (known ? 0.5 : SIGN_SEC) : 0, known ? 0 : ends + 0.12 + SIGN_SEC))), shots = shotsOf(sw, until);
  talk.person(shots, until, closeUps(items, heard, shots));
  for (const x of shots) if (x.kind === 'face') shade(j, b, x.from, x.to);
  const clips = pages(j, b, sw, acts, from, until, cover.joined, 'detail');
  if (j.shape === 'test') verdicts(j, b, clips, heard, items, acts);
  const subtitles = talk.subtitles(shots), quiet = subtitles.at(-1);
  // The last subtitle leaves with its last word, and what the page answered or the name takes its place.
  const at = own ? told : Math.max(ends + 0.12, until - 2.2), kind = shots.at(-1)!.kind;
  if ((own || !known) && quiet && quiet.start + quiet.duration > b.frame(at)) quiet.duration = Math.max(1, b.frame(at) - quiet.start);
  if (own) closing(j, b, own, at, known ? until : at + read, kind);
  if (!known) closing(j, b, bond.site, own ? at + read : at, until, kind);
  music(j, b, from, until, punch);
  b.endAt(until);
  const answered = sw.find((x) => x.scene === 'answer'), paid = answered ? answered.at + 0.1 : landed ? landed.at + film.last.shown - film.last.t0 + 0.1 : heard.find((_, i) => items[i].role === 'proof')?.first ?? from, before = heard.at(-2), pause = punch ? punch.first - (before?.said ?? from) : 0;
  const total = (kind: Kind) => Math.round(shots.filter((x) => x.kind === kind).reduce((n, x) => n + x.to - x.from, 0)), up = total('both') + total('page'), cams = clips.length;
  return {
    until, words, promise: { at: Math.min(paid, until - 0.7), text: j.idea.payoff, evidenceId: bond.shown.main.id },
    shots: `The page is up for ${up} of ${Math.round(until - from)} seconds after the opening, in ${cams === 1 ? 'one shot' : `${cams} shots`}${total('both') && stage.tile ? `, with the person ${stage.tile.where}` : ''}.${total('face') ? ` The person has the frame for ${total('face')} ${total('face') === 1 ? 'second' : 'seconds'}${punch ? ', the last line included' : ''}.` : ''}`,
    ending: punch ? `Ends on “${punch.speech.text}” to camera, after ${pause.toFixed(1)} seconds of silence${pause >= punch.speech.line.gap - 0.25 ? ', as long as in the recording' : `; the recording has ${punch.speech.line.gap.toFixed(1)}`}.${known ? '' : ' The product’s name comes last.'}` : onPage ? `Holds the result on the page for ${(until - Math.max(paid, landed ? landed.at : paid)).toFixed(1)} seconds${known ? '' : ' and closes on the product’s name'}.` : 'Ends on the person, with the silence after the last word.',
  };
}
/** What is on screen from when to when, with neighbours of one kind run together. */
function shotsOf(sw: Switch[], until: number): Shot[] {
  const out: Shot[] = [];
  sw.forEach((s, i) => { const to = sw[i + 1]?.at ?? until, last = out.at(-1); if (to - s.at < 0.02) return; if (last?.kind === s.kind) last.to = to; else out.push({ from: s.at, to, kind: s.kind }); });
  return out;
}
const named = (items: Item[], site: string): boolean => items.some((x) => x.speech.text.toLowerCase().includes(site.toLowerCase()));
/** Two shots of the same face in a row need a clear change of size, and the line that matters is seen from nearer. */
function closeUps(items: Item[], heard: Heard[], shots: Shot[]): (t: number) => number {
  let size = 1, prev = false;
  const marks = heard.map((h, i) => { const mid = (h.from + h.to) / 2, face = shots.some((s) => s.kind === 'face' && s.from <= mid && s.to > mid); size = items[i].role === 'punch' ? 0.74 : face && prev ? (size > 0.9 ? 0.84 : 1) : 1; prev = face; return { from: h.from - h.lead - 0.01, size }; });
  return (t) => marks.findLast((m) => m.from <= t)?.size ?? 1;
}

/** Which taps belong to which sentence, and on which word each of them lands. */
function actsOf(j: Job, items: Item[], heard: Heard[]): Pick<Body, 'words'> & { acts: Act[]; landed: { at: number } | null } {
  const { bond, film } = j, acts: Act[] = [], words: Body['words'] = new Map(), tapFor = (id: string) => film.taps.find((t) => t.id === id)!;
  heard.forEach((h, i) => {
    const s = items[i].speech, ms = matchesOf(bond, s), run = ms.filter((m) => m.moment.kind === 'run' || m.moment.kind === 'drop'), step = ms.find((m) => m.moment.kind === 'last' || m.moment.kind === 'act'), answer = ms.find((m) => m.moment.kind === 'answer'), t = (k: number) => h.at(k) ?? { t0: h.first, t1: h.said };
    if (run.length) {
      const taps = run[0].moment.steps.map((x) => tapFor(x.id)), cue = Math.min(...run.map((m) => m.cue)), drop = run.find((m) => m.moment.kind === 'drop'), stop = drop ? drop.cue : s.tokens.length - 1;
      const words = s.tokens.flatMap((w, k) => (k >= cue && k <= stop && h.at(k) ? [{ t0: t(k).t0 + 0.05, weight: SMALL.test(bare(w)) ? 0 : 1 }] : [])), at = onWords(words, taps.length) ?? evenly(taps.length, t(cue).t0 + 0.05, Math.max(t(cue).t0 + (taps.length - 1) * 0.28, t(stop).t0 + 0.05));
      acts.push({ from: Math.max(h.from - 0.08, t(cue).t0 - 0.5), taps: taps.map((tap, k) => ({ tap, at: at[k] })) });
    }
    if (step) {
      const taps = step.moment.steps.map((x) => tapFor(x.id)), at = t(step.cue).t0 + 0.04, first = Math.max(h.from, acts.at(-1)?.taps.at(-1)?.at ?? h.from) + 0.25, after = s.tokens.flatMap((w, k) => (k >= step.cue && h.at(k) ? [{ t0: t(k).t0 + 0.08, weight: SMALL.test(bare(w)) ? 0 : 1 }] : [])), times = taps.length > 1 ? onWords(after, taps.length, 0.35) ?? evenly(taps.length, Math.min(first, at), Math.max(h.said - 0.3, first + (taps.length - 1) * 0.3)) : [at], next = items[i + 1] && matchesOf(bond, items[i + 1].speech).find((m) => m.moment.kind === 'answer');
      if (taps.length === 1) words.set(taps[0].id, { word: s.tokens[step.cue].replace(/[^\p{L}\p{N}]+$/u, ''), at: t(step.cue).t0 });
      acts.push({ from: h.from - 0.1, taps: taps.map((tap, k) => ({ tap, at: times[k], ...(taps.length === 1 && { said: t(step.cue).t1 }) })), ...(next && heard[i + 1] ? { by: (heard[i + 1].at(answerWord(items[i + 1].speech, next.cue))?.t0 ?? heard[i + 1].first) - 0.05 } : {}) });
    } else if (answer && answer.moment.steps[0] && !acts.some((a) => a.taps.some((x) => x.tap.id === answer.moment.steps[0].id))) {
      // The deciding step was never announced. It still has to happen before its result is named.
      const tap = tapFor(answer.moment.steps[0].id), word = t(answerWord(s, answer.cue)).t0, before = acts.at(-1)?.taps.at(-1)?.at ?? h.from - 1;
      acts.push({ from: Math.max(before + 0.15, word - 1), taps: [{ tap, at: Math.max(before + 0.3, word - (tap.shown - tap.t0) - 0.2) }] });
    }
  });
  const last = acts.at(-1)?.taps.at(-1);
  return { acts, words, landed: last && last.tap === film.last ? { at: last.at } : null };
}
const SMALL = /^(?:a|an|the|to|of|and|or|that|who|are|is|it|in|on|for|just|you|i|we|with|then|so|now)$/;
