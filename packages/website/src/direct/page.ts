/**
 * Cuts from a page with nothing to operate. The camera reads: it settles on one line at a time, large enough for a phone, marks it
 * as the eye goes along, and gives it the time it takes to read. Our own words only point; the page does the talking.
 */
import type { CutPlan, DirectOptions, Rect, StoryIdea, StudioContext, Vec3 } from '@cut/core';
import { CutBuilder, cutScope, finishCut, readingSec, unionRect, type HighlightSpec, type OpeningSpec, type Recipe } from '@cut/director';
import { blocksOf, type Block } from '../story/pages.ts';
import { shapeOf, siteName } from '../story/propose.ts';
import { bare } from '../story/say.ts';
import { described, withSubtitles } from './direct.ts';
import { Framer, type Framing } from './frame.ts';
import { breath, closingSec, flourish, headline, kicker, lengthOf, nextBeat, numbered, readable, signOff, type Job } from './job.ts';
import { inkLines, pageColour } from './look.ts';
import { held } from './time.ts';
import { Voice, type Said } from './voice.ts';

interface Panel {
  rect: Rect; lines: Rect[]; text: string; role: string; evidenceId?: string;
  /** What our type shows next to it, one after another: a few words of ours, or the line itself, sentence by sentence, when the page sets it too small for a phone. */
  words: { text: string; sec: number }[]; framing: Framing;
}
/** Seconds at the end of an opening for coming back to the first picture. */
const APART = 0.55;
/** Page type smaller than this on a 1080-wide canvas is repeated in our own. */
const LEGIBLE = 84;
const same = (a: string, b: string) => { const k = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''); return !!a && !!b && (k(a) === k(b) || k(b).includes(k(a)) && k(a).length > 12); };

export async function directPage(ctx: StudioContext, idea: StoryIdea, base: Recipe, o: DirectOptions): Promise<CutPlan> {
  const { project: p } = ctx, dir = ctx.projectDir, all = blocksOf(p), used = idea.beats.filter((b) => b.evidenceId), find = (id?: string) => all.find((b) => b.e.id === id);
  const list = p.evidence[used[0]?.evidenceId ?? ''], opener = find(used[0]?.evidenceId), capture = opener?.capture ?? p.captures[list?.source.captureId ?? ''];
  if (!capture) throw new Error('The page this idea was told from is no longer in the project. Read the site again, then choose an idea.');
  const items = opener ? undefined : (list?.data.itemRects as Rect[] | undefined), names = (list?.data.set as { names?: string[] } | undefined)?.names ?? [];
  const recipe = base, first: Rect = opener?.rect ?? unionRect(items!), site = siteName(p);

  const b = new CutBuilder({ project: p, recipe, name: idea.title, scope: cutScope(ctx, idea, o.destination, o.variation), size: o.size });
  const cam = { capture, ground: await pageColour(dir, capture, 0, Math.max(2, first[1] - 6)), foot: await pageColour(dir, capture, 0, capture.viewport.height - 6) }, f = new Framer(b, recipe, cam), button = idea.beats.find((x) => x.role === 'button')?.line || `${site}.`;
  // Only our own remarks are spoken. The page is quoted on screen, where people read it for themselves.
  const said: Said[] = [{ id: 'hook', text: idea.hook }, { id: 'button', text: button }], voice = await Voice.record(ctx, said, recipe.voice === 'narration', 1);
  const beat = b.useBeat(), j: Job = { ctx, idea, shape: shapeOf(idea) ?? 'rule', o, recipe, b, cam, second: null, f, voice, shown: null, site, length: lengthOf(o.targetSec), more: [], quiet: [], bare: [], beat: beat ? 60 / beat.bpm : 0.6, evidence: [], covers: [] };
  voice.attach(b);

  // The crop above a line may not cut into the line before it.
  const airAbove = (r: Rect): number => Math.min(14, Math.max(3, r[1] - Math.max(0, ...capture.anchors.flatMap((a) => { const q = a.track[0]?.rect; return q && q[1] + q[3] <= r[1] + 2 ? [q[1] + q[3]] : []; })) - 1));
  const shared = f.shared(first, { pad: airAbove(first) }), take = recipe.destination === 'reels';
  f.settle(shared);
  /** A line or two under a quote of it. Cuts may move the split for that; one travelling camera keeps the picture where it is. */
  const short = (rect: Rect): boolean => !take && f.bleed && !f.wide && !items && rect[3] < 70;
  /** The line itself is the main thing then, so it is set larger and stands right on top of the original. */
  const big = (rect: Rect, text: string) => (short(rect) && text.startsWith('“') ? { v: 1 as const, size: 1.25 } : {});
  /** With words of ours the two share the frame; without, a full-bleed look gives the line all of it. */
  const frame = (rect: Rect, words: string): Framing => (words || !f.bleed ? f.shared(rect, { pad: airAbove(rect), ...(short(rect) ? { low: true } : { like: shared }) }) : f.close(rect, { pad: 16 }));
  const panel = async (rect: Rect, text: string, own: string, role: string, evidenceId?: string, label = ''): Promise<Panel> => {
    const lines = (await inkLines(dir, capture, 0, [rect[0] - 4, rect[1] - 4, rect[2] + 8, rect[3] + 8])).filter((l) => l.fill > 0.06 && l.fill < 0.62 && l.rect[3] > 5).map((l) => l.rect);
    const near = f.close(rect, { pad: 16 }), size = (Math.max(0, ...lines.map((l) => l[3])) * b.width) / near.view[2], small = size / b.layout.k < LEGIBLE;
    const quote = small && role !== 'hook' ? (text.match(/[^.!?]+[.!?]*["”’]?\s*/g) ?? [text]).map((x, i) => `“${!i && label ? `${label}: ` : ''}${x.trim().replace(/^["“”]+|["“”]+$/g, '')}”`) : [];
    // The hook is said in our type unless the page already says the same thing large.
    const shown = items ? [] : quote.length ? quote : own && (small || !same(own, text)) ? [own] : [];
    return { rect, lines, text, words: shown.map((t) => ({ text: t, sec: Math.max(1.05, readable(j, t)) })), role, evidenceId, framing: frame(rect, shown[0] ?? (items ? 'step' : '')) };
  };
  const whole = (x: Block): Rect => (x.labelRect ? unionRect([x.rect, x.labelRect]) : x.rect);
  const panels: Panel[] = [];
  if (items) for (const [i, r] of items.slice(0, 5).entries()) panels.push(await panel(r, `${names[i]}`, '', i === Math.min(5, items.length) - 1 ? 'payoff' : 'step', list.id));
  else for (const x of used) { const block = find(x.evidenceId); if (block?.capture.id === capture.id) panels.push(await panel(whole(block), block.text, x.role === 'hook' ? idea.hook : x.line, x.role, x.evidenceId, block.label)); }
  if (!panels.length) throw new Error('None of the lines this idea quotes are on the page any more. Read the site again.');
  const open: Panel = items ? { ...panels[0], rect: first, words: [{ text: idea.hook, sec: 0 }], framing: frame(first, idea.hook) } : panels.shift()!, hookWords = open.words[0]?.text ?? '', asks = /^guess\b/i.test(idea.hook);

  // The opening that starts on the line itself: quoted when it is short enough, and never the words the body begins with.
  const paid = panels.find((x) => x.role === 'payoff') ?? panels[0], quote = panels.length > 1 ? paid.words[0] : paid.words.length > 1 ? paid.words.at(-1) : undefined, brief = !!quote && readable(j, quote.text, true) + APART < 3.2, teaser = brief ? quote!.text : 'This is on their website.';
  const handoff = nextBeat(j, Math.max(2, readable(j, idea.hook, true), readable(j, teaser, true) + APART, voice.spoken ? voice.sec('hook') + 0.1 : 0), j.beat > 0.8 ? 0.5 : 1);
  b.openingUntil(handoff);
  const move = Math.min(0.8, recipe.look.motion.camera), color = recipe.look.palette.accent, shot = { matte: f.foot, sounds: false, pointer: { style: 'none' as const } };
  let at = handoff;
  // A question gets a moment to be answered in the head before the page answers it.
  if (asks) { const go = nextBeat(j, at + Math.max(readable(j, idea.hook), j.beat * 2)); b.captureClip(capture.id, { ...shot, at, spans: held(0, at, go), box: open.framing.box, view: open.framing.view, transition: null, beat: 'A guess', evidenceId: open.evidenceId }); if (hookWords) headline(j, b, hookWords, open.framing, { at, to: go, on: true }); for (let t = at; t < go - 0.05; t += j.beat) b.sfx('tick', { at: t, gain: 4 }); at = go; }
  const began = at, times = panels.map((x) => { const from = at, read = items ? readable(j, x.text) : x.words.length ? x.words.reduce((n, w) => n + w.sec, 0) : readingSec(x.text) * 0.85, to = nextBeat(j, from + Math.max(1.5, read + (x.role === 'payoff' ? 0.6 : 0.1)) + (take ? move * 0.6 : 0)); at = to; return { from, to, read }; });
  /** When each piece of our type is up, so the marks on the page can keep step with it. */
  const cues = (x: Panel, from: number, to: number) => { const spare = Math.max(0, to - from - x.words.reduce((n, w) => n + w.sec, 0)); let t = from; return x.words.map((w, n) => { const start = t; t = n === x.words.length - 1 ? to : t + w.sec + (spare * 0.3) / x.words.length; return { text: w.text, at: start, to: t }; }); };
  /** A mark under each sentence as it comes up; rows of a list are lit instead. */
  const marks = (x: Panel, from: number, to: number, zero: number): HighlightSpec[] => {
    if (items || (x.lines.length < 2 && x.text.length < 60)) return [{ rect: x.rect, style: 'spotlight', from: from + 0.2 - zero, to: to - zero, pad: 5 }];
    const said = cues(x, from, to), parts = said.length > 1 ? said : [{ text: x.text, at: from, to }], chars = parts.reduce((n, q) => n + q.text.length, 0), long = x.lines.reduce((n, l) => n + l[2], 0);
    let done = 0;
    return parts.flatMap((q) => {
      // Letters are close enough to equally wide to find a sentence inside its lines.
      const a = (done / chars) * long, z = ((done += q.text.length) / chars) * long; let at = 0;
      return x.lines.slice(0, 7).flatMap((l): HighlightSpec[] => { const p = Math.max(a, at) - at, r = Math.min(z, at + l[2]) - at, start = q.at + 0.15 + (Math.max(0, at + p - a) / Math.max(1, z - a)) * Math.min(1.6, (q.to - q.at) * 0.6); at += l[2]; return r - p > 6 ? [{ rect: [l[0] + p, l[1], r - p - 2, l[3]], style: 'underline', color, from: start - zero, to: to - zero, pad: 1 }] : []; });
    });
  };
  if (take) {
    const keys: { t: number; view: Vec3 }[] = [{ t: 0, view: open.framing.view }], ease = recipe.look.motion.ease;
    panels.forEach((x, i) => { const t = times[i].from - began; keys.push({ t, view: keys.at(-1)!.view }, { t: t + move, view: x.framing.view }); });
    b.captureClip(capture.id, { ...shot, at: began, spans: held(0, began, at), box: shared.box, viewKeys: keys.map((k) => ({ ...k, ease })), transition: null, beat: 'Reading the page', evidenceId: panels.at(-1)!.evidenceId, highlights: panels.flatMap((x, i) => marks(x, times[i].from + move * 0.5, times[i].to, began)) });
  } else panels.forEach((x, i) => {
    const { from, to } = times[i];
    b.captureClip(capture.id, { ...shot, at: from, spans: held(0, from, to), box: x.framing.box, viewKeys: [{ t: 0, view: f.approach(x.framing, 1.03), ease: 'linear' }, { t: to - from, view: x.framing.view }], transition: x.role === 'payoff' ? flourish(j, true) : i ? 'cut' : null, beat: x.role === 'payoff' ? 'The line' : 'Setting it up', evidenceId: x.evidenceId, highlights: marks(x, from, to, from) });
  });
  panels.forEach((x, i) => {
    const { from, to } = times[i], shift = take ? move * 0.5 : 0;
    b.beat(x.role === 'payoff' ? 'The line' : 'Setting it up', from);
    if (items) numbered(j, b, i + 1, bare(x.text), from + shift, Math.min(to + shift, at), shared);
    else cues(x, from + shift, to).forEach((c, n) => { headline(j, b, c.text, x.framing, { at: c.at, to: c.to, ...big(x.rect, c.text) }); if (n) b.sfx('tick', { at: c.at, gain: 2 }); });
    if (x.role === 'payoff') b.accent('reveal', from + shift); else b.sfx('tick', { at: from + shift, gain: 2 });
  });
  const k = Math.max(0, panels.findIndex((x) => x.role === 'payoff'));
  b.payoff({ at: times[k].from + (take ? move : 0.1), text: idea.payoff, evidenceId: panels[k].evidenceId });
  j.covers.push({ at: Math.min(times[k].to - 0.1, times[k].from + move + 0.3), label: 'The line' });

  // Where all this comes from.
  const home = all.find((x) => x.role === 'headline' && x.capture.id === capture.id), last = f.shared(home?.rect ?? first, { pad: 18, like: shared }), need = closingSec(j) + (take ? move * 0.5 : 0);
  b.captureClip(capture.id, { ...shot, at, spans: held(0, at, at + need), box: last.box, ...(take ? { viewKeys: [{ t: 0, view: panels.at(-1)!.framing.view, ease: recipe.look.motion.ease }, { t: move, view: last.view }] } : { view: last.view }), transition: null, beat: 'The source' });
  b.beat('The source', at);
  voice.say(b, 'button', at + 0.15);
  signOff({ ...j, site: same(button, site) ? '' : site }, at + (take ? move * 0.5 : 0), b.endOnBar(1), shared);
  j.quiet.push({ from: Math.max(handoff, times[k].from - 0.7), to: times[k].from });
  breath(j);

  const openings = openingsOf(j, { open, teaser, payoff: panels[k], home, shared, frame, big }), built: CutBuilder[] = [b];
  f.paint(b, b.now);
  b.room();
  const plan = await finishCut(ctx, { idea, recipe, builder: b, openings: openings.map((x) => ({ ...x, build: (q: CutBuilder, sec: number) => { built.push(q); x.build(q, sec); } })), covers: [{ at: 0, label: 'First frame' }, ...j.covers] });
  const quoted = panels.some((x) => x.words.some((w) => w.text.startsWith('“')));
  return withSubtitles(ctx, described(plan, recipe, openings[0], {
    shots: `${take ? 'One camera that glides' : 'Cuts'} from line to line of the real page, each one large enough to read and marked as it is read.`,
    text: quoted ? 'Lines the page sets small are quoted next to it, word for word and in quotation marks.' : 'The page does the talking. Our own words only point.',
    ending: `“${button}” over the headline the story started from.`,
  }), voice, built);
}

/** Three ways onto the page, all arriving at the same line. */
function openingsOf(j: Job, o: { open: Panel; teaser: string; payoff: Panel; home?: Block; shared: Framing; frame(r: Rect, words: string): Framing; big(r: Rect, text: string): { v?: 1; size?: number } }): OpeningSpec[] {
  const { f, cam: { capture } } = j, shot = { matte: f.foot, sounds: false, pointer: { style: 'none' as const }, transition: null }, ease = j.recipe.look.motion.ease, end = o.open.framing;
  const from = (rect: Rect, own: string, spoken: boolean) => (b: CutBuilder, sec: number) => {
    const near = o.frame(rect, own), still = near.view.every((v, i) => Math.abs(v - end.view[i]) < 4), apart = JSON.stringify(near.box) !== JSON.stringify(end.box), cut = b.sec(b.frame(sec - APART)), [x, y, w] = near.view;
    f.paint(b, sec);
    if (still) b.captureClip(capture.id, { ...shot, at: 0, spans: held(0, 0, sec), box: end.box, viewKeys: f.arrive(end, sec, 1.3), beat: 'Opening' });
    else if (apart) { b.captureClip(capture.id, { ...shot, at: 0, spans: held(0, 0, cut), box: near.box, viewKeys: f.arrive(near, cut, 1.3), beat: 'Opening' }); b.captureClip(capture.id, { ...shot, spans: held(0, cut, sec), box: end.box, view: end.view, beat: 'Opening' }); }
    else b.captureClip(capture.id, { ...shot, at: 0, spans: held(0, 0, sec), box: end.box, viewKeys: [...f.arrive(near, cut).slice(0, 2), { t: cut, view: [x, y, w * 0.98], ease }, { t: sec - 0.04, view: end.view }], beat: 'Opening' });
    if (own) headline(j, b, own, near, { at: 0, to: apart ? cut : sec, ...o.big(rect, own) }); else if (!f.bleed || near.box) kicker(j, b, 0, sec, o.shared);
    if (spoken) j.voice.say(b, 'hook', 0.05);
  };
  const { home, open, payoff } = o, top = home && !same(home.text, open.text) ? home : null;
  return [
    { label: 'The idea’s own line', hypothesis: 'The most specific line should hold more people than the name of the place.', build: from(open.rect, open.words[0]?.text ?? '', true) },
    { label: 'The line itself first', hypothesis: 'Showing the odd detail before any context should raise early watch time if curiosity is the draw.', build: from(payoff.rect, o.teaser, false) },
    top ? { label: 'The headline of the page', hypothesis: 'The site’s own headline should attract people who already have this need.', build: from(top.rect, '', false) }
      : { label: 'Who is speaking', hypothesis: 'Naming the place first should lose more viewers early, and keep the ones who would go.', build: from(open.rect, `${j.site}.`, false) },
  ];
}
