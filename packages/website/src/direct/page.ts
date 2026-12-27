/**
 * Cuts from a page with nothing to operate. A line the page sets large is read there; a line it sets small is quoted in our own
 * type, next to something else from the site: its picture, or the heading the line answers to. The page's own words come last, as
 * the source. A voice, where there is one, tells all of it.
 */
import type { CutPlan, DirectOptions, Rect, StoryIdea, StudioContext } from '@cut/core';
import { CutBuilder, cutScope, finishCut, readingSec, unionRect, type HighlightSpec, type OpeningSpec, type Recipe, type ViewKey } from '@cut/director';
import { blocksOf, type Block } from '../story/pages.ts';
import { headlineOn, shapeOf, siteName } from '../story/propose.ts';
import { postNotes } from '../story/shapes.ts';
import { bare } from '../story/say.ts';
import { described, withSubtitles } from './direct.ts';
import { Cam, Framer, markColour, type Framing } from './frame.ts';
import { reviewed } from './review.ts';
import { breath, closingSec, flourish, ground, handoffAt, headline, lengthOf, nextBeat, numbered, readable, shoot, signOff, type Job } from './job.ts';
import { inkLines, pictureOn, typeIn } from './look.ts';
import { held } from './time.ts';
import { Voice, type Said } from './voice.ts';

interface Panel {
  id: string; rect: Rect; lines: Rect[]; text: string; role: string; evidenceId?: string;
  /** What our type shows, one after another. Empty when the page itself is large enough to read. */
  words: { text: string; sec: number }[]; framing: Framing; /** The picture is the line itself, so it may be marked. */ own: boolean;
}
/** Page type smaller than this on a 1080-wide canvas is repeated in our own. */
const LEGIBLE = 84;
const same = (a: string, b: string) => { const k = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''); return !!a && !!b && (k(a) === k(b) || k(b).includes(k(a)) && k(a).length > 12); };
const strip = (s: string) => s.trim().replace(/^["“”]+|["“”]+$/g, '');
/** Whole sentences, two short ones together. */
function pieces(text: string): string[] {
  const out: string[] = [];
  for (const s of (text.match(/[^.!?]+[.!?]*["”’]?\s*/g) ?? [text]).map((x) => x.trim()).filter(Boolean)) { const last = out.at(-1); if (last && last.length + s.length < 44) out[out.length - 1] = `${last} ${s}`; else out.push(s); }
  return out;
}
/** The part of a listed detail that sets something up: "Open: 10 pm to 4 am" out of a longer line. */
const opener = (s: string): string => { const at = s.indexOf(','); return s.length > 30 && at > 8 ? `${s.slice(0, at)}…` : s; };

export async function directPage(ctx: StudioContext, idea: StoryIdea, recipe: Recipe, o: DirectOptions): Promise<CutPlan> {
  const { project: p } = ctx, dir = ctx.projectDir, all = blocksOf(p), used = idea.beats.filter((b) => b.evidenceId), find = (id?: string) => all.find((b) => b.e.id === id);
  const list = p.evidence[used[0]?.evidenceId ?? ''], start = find(used[0]?.evidenceId), capture = start?.capture ?? p.captures[list?.source.captureId ?? ''];
  if (!capture) throw new Error('The page this idea was told from is no longer in the project. Read the site again, then choose an idea.');
  const items = start ? undefined : (list?.data.itemRects as Rect[] | undefined), names = (list?.data.set as { names?: string[] } | undefined)?.names ?? [], site = siteName(p);
  const b = new CutBuilder({ project: p, recipe, name: idea.title, scope: cutScope(ctx, idea, o.destination, o.variation), size: o.size });
  const cam = await Cam.of(dir, capture, []), f = new Framer(b, recipe, cam), button = idea.beats.find((x) => x.role === 'button')?.line || `${site}.`, take = recipe.destination === 'reels', at0 = { sec: 0 };

  // What there is to look at besides the lines themselves.
  const art = items ? null : await pictureOn(dir, capture), first: Rect = start?.rect ?? unionRect(items!), room = f.roomFor([0, 0, capture.viewport.width, 1], 0) + (f.bleed ? 100 : 0);
  /** A heading or a headline together with the picture under it, when one frame holds both. */
  const scene = (r: Rect): Rect => { const both = art && art[1] > r[1] ? unionRect([r, art]) : null; return both && both[3] < room ? both : r; };
  const beatsUsed = items ? [] : used.flatMap((x) => { const block = find(x.evidenceId); return block?.capture.id === capture.id ? [{ x, block }] : []; });
  const shared = f.shared(scene(first), at0);
  f.settle(shared);
  const size = async (rect: Rect) => { const lines = (await inkLines(dir, capture, 0, [rect[0] - 4, rect[1] - 4, rect[2] + 8, rect[3] + 8])).filter((l) => l.fill > 0.06 && l.fill < 0.62 && l.rect[3] > 5).map((l) => l.rect), near = f.close(rect, { ...at0, pad: 16, like: take ? shared : undefined }); return { lines, near, px: (Math.max(0, ...lines.map((l) => l[3])) * b.width) / near.view[2] / b.layout.k }; };
  const said: Said[] = [{ id: 'hook', text: idea.hook }], drafts: Omit<Panel, 'words'>[] = [], shown: string[][] = [];
  const count = Math.min(5, items?.length ?? 0), lined = items ? unionRect((await Promise.all(items.slice(0, 5).map((r) => typeIn(dir, capture, 0, [Math.max(0, r[0] - 26), r[1], r[2] + 26, r[3]])))).map((r, i) => r ?? items[i])) : null;
  const whole = lined && f.shared(lined, { ...at0, pad: 12, like: take ? shared : undefined, typeOnly: true }), fits = !!lined && lined[3] < f.roomFor(lined, 0);
  if (items) for (const [i, r] of items.slice(0, 5).entries()) {
    const { lines } = await size(r); drafts.push({ id: `line${i}`, rect: lines.length ? unionRect(lines) : r, lines, text: names[i], role: i === count - 1 ? 'payoff' : 'step', evidenceId: list.id, framing: fits ? whole! : f.shared([lined![0], r[1], lined![2], r[3]], { ...at0, pad: 12, like: take ? shared : undefined, least: whole!.view[2] }), own: true }); shown.push([names[i]]);
  } else for (const [i, { x, block }] of beatsUsed.entries()) {
    const rect = block.labelRect ? unionRect([block.rect, block.labelRect]) : block.rect, { lines, near, px } = await size(rect), hook = !i, small = px < LEGIBLE, text = strip(block.text), full = block.label ? `${block.label}: ${text}` : text;
    const quotes = hook || !small ? [] : (x.role === 'setup' ? [opener(full)] : pieces(full)).map((q) => `“${q}”`), own = hook && (small || !same(idea.hook, text)) ? [idea.hook] : quotes;
    // A quoted line is not shown twice at once: the picture, or the heading it answers to, stands next to it.
    const heading = all.find((h) => h.role === 'heading' && h.text === block.section && h.capture.id === capture.id), beside = quotes.length ? (art && !hook ? art : heading && i < beatsUsed.length ? heading.rect : null) : null;
    const framing = hook ? (own.length ? shared : scene(rect) === rect ? near : shared) : beside ? (beside === art ? f.shared(closer(art, drafts.length, beatsUsed.length), { ...at0, like: take ? shared : undefined, pad: 0, drawn: true }) : f.headed(beside, { ...at0, like: take ? shared : undefined })) : quotes.length ? f.shared(rect, { ...at0, like: take ? shared : undefined, low: true }) : near;
    drafts.push({ id: `line${i}`, rect, lines, text, role: x.role, evidenceId: x.evidenceId, framing, own: !beside }); shown.push(own);
  }
  if (!drafts.length) throw new Error('None of the lines this idea quotes are on the page any more. Read the site again.');
  // Steps are read off the page itself when it can be brought close enough. Then our type only counts them.
  const readableThere = !!items && (Math.max(0, ...drafts.map((x) => Math.max(0, ...x.lines.map((l) => l[3])))) * (whole!.box ?? b.layout.picture)[2]) / whole!.view[2] / b.layout.k >= 44;
  const hookWords = items ? idea.hook : shown[0][0] ?? '', lead = items ? null : drafts[0], body = items ? drafts : drafts.slice(1), bodyWords = items ? shown : shown.slice(1);
  body.forEach((x, i) => (bodyWords[i].length ? bodyWords[i] : [x.text]).forEach((t, n) => said.push({ id: `${x.id}:${n}`, text: strip(t).replace(/…$/, '.') })));
  said.push({ id: 'button', text: button });
  const voice = await Voice.record(ctx, said, recipe.voice === 'narration', 1.04), beat = b.useBeat();
  const j: Job = { ctx, idea, shape: shapeOf(idea) ?? 'rule', o, recipe, b, cam, second: null, f, voice, shown: null, site, length: lengthOf(o.targetSec), more: [], quiet: [], grounds: new Map(), beat: beat ? 60 / beat.bpm : 0.6, evidence: [], covers: [] };
  voice.attach(b);
  const timed = (x: Omit<Panel, 'words'>, texts: string[]): Panel => ({ ...x, words: texts.map((t, n) => ({ text: t, sec: Math.max(0.95, readable(j, t), voice.spoken ? voice.sec(`${x.id}:${n}`) + 0.18 : 0) })) });
  const panels = body.map((x, i) => timed(x, bodyWords[i])), asks = /^guess\b/i.test(idea.hook);

  // The opening that starts on the line itself: quoted when it is short enough, and never the words the body begins with.
  const paid = panels.find((x) => x.role === 'payoff') ?? panels[0], quote = panels.length > 1 ? paid.words[0] : paid.words.length > 1 ? paid.words.at(-1) : undefined, teaser = quote && readable(j, quote.text, true) < 2.3 ? quote.text : 'This is on their website.';
  const handoff = handoffAt(j, Math.max(1.8, hookWords ? readable(j, idea.hook, true) : 0, readable(j, teaser, true) + 0.5, voice.spoken ? voice.sec('hook') + 0.08 : readingSec(lead?.text ?? '') * 0.8));
  b.openingUntil(handoff);
  const move = Math.min(0.7, recipe.look.motion.camera), line = markColour(cam.at(0), drafts.at(-1)!.rect, recipe.look), openFraming = lead?.framing ?? shared;
  let at = handoff;
  // A question gets a moment to be answered in the head before the page answers it.
  if (asks) { const go = nextBeat(j, at + Math.max(readable(j, idea.hook) - 0.5, j.beat * 2)); shoot(j, b, cam, openFraming, { at, spans: held(0, at, go), keys: [{ t: 0, view: pushed(openFraming) }], finger: false, beat: 'A guess', evidenceId: lead?.evidenceId }); if (hookWords) headline(j, b, hookWords, openFraming, { at, to: go, on: true }); for (let t = at; t < go - 0.05; t += j.beat) b.sfx('tick', { at: t, gain: 4 }); at = go; }
  const began = at, times = panels.map((x) => { const from = at, read = x.words.length ? x.words.reduce((n, w) => n + w.sec, 0) : Math.max(readingSec(x.text) * 0.85, voice.spoken ? voice.sec(`${x.id}:0`) + 0.2 : 0), to = nextBeat(j, from + Math.max(1.3, read + (x.role === 'payoff' ? 0.35 : 0.05)) + (take && !fits ? move * 0.5 : 0), 0.5); at = to; return { from, to }; });
  /** When each piece of our type is up, so voice and marks can keep step with it. */
  const cues = (x: Panel, from: number, to: number) => { let t = from; return x.words.map((w, n) => { const start = t; t = n === x.words.length - 1 ? to : t + w.sec; return { text: w.text, at: start, to: t }; }); };
  /** A line under each sentence of the page as it is read; one stroke for a single line. */
  const marks = (x: Pick<Panel, 'rect' | 'lines' | 'text'>, from: number, to: number, zero: number): HighlightSpec[] => {
    if (x.lines.length < 2 && x.text.length < 60) return [{ rect: x.rect, style: 'underline', color: line, from: from + 0.2 - zero, to: to - zero, pad: 2 }];
    const long = x.lines.reduce((n, l) => n + l[2], 0), span = Math.min(1.4, (to - from) * 0.55);
    let done = 0;
    return x.lines.slice(0, 7).map((l): HighlightSpec => { const start = from + 0.15 + (done / long) * span; done += l[2]; return { rect: l, style: 'underline', color: line, from: start - zero, to: to - zero, pad: 1 }; });
  };
  if (take) {
    const ease = recipe.look.motion.ease, keys: ViewKey[] = [{ t: 0, view: pushed(openFraming) }];
    panels.forEach((x, i) => { const t = times[i].from - began; keys.push({ t, view: keys.at(-1)!.view, ease }, { t: t + move, view: x.framing.view, ease: 'linear' }, { t: times[i].to - began - 0.01, view: slow(x.framing) }); });
    shoot(j, b, cam, shared, { at: began, spans: held(0, began, at), keys, finger: false, beat: 'Reading the page', evidenceId: panels.at(-1)!.evidenceId, highlights: panels.flatMap((x, i) => (x.own ? marks(x, times[i].from + move * 0.5, times[i].to, began) : [])) });
  } else if (items && fits) shoot(j, b, cam, whole!, { at: began, spans: held(0, began, at), finger: false, beat: 'The steps', evidenceId: list.id, highlights: panels.flatMap((x, i) => marks(x, times[i].from, times[i].to, began)) });
  else panels.forEach((x, i) => {
    const { from, to } = times[i];
    shoot(j, b, cam, x.framing, { at: from, spans: held(0, from, to), drift: 0.03, finger: false, transition: x.role === 'payoff' ? flourish(j, true) : i ? 'cut' : null, beat: x.role === 'payoff' ? 'The line' : 'Setting it up', evidenceId: x.evidenceId, highlights: x.own ? marks(x, from, to, from) : [] });
  });
  panels.forEach((x, i) => {
    const { from, to } = times[i], shift = take ? move * 0.4 : 0;
    b.beat(x.role === 'payoff' ? 'The line' : 'Setting it up', from);
    if (items) numbered(j, b, i + 1, readableThere ? `of ${count}` : bare(x.text), from + shift, Math.min(to + shift, at), take ? shared : x.framing);
    else cues(x, from + shift, to).forEach((c, n) => { headline(j, b, c.text, take ? shared : x.framing, { at: c.at, to: c.to, ...(x.framing.box && f.bleed ? { v: x.framing.words[1] > x.framing.box[1] ? 0 as const : 1 as const, size: 1.15 } : {}) }); if (voice.spoken) voice.say(b, `${x.id}:${n}`, c.at + 0.1); if (n) b.sfx('tick', { at: c.at, gain: 2 }); });
    if (voice.spoken && (items || !x.words.length)) voice.say(b, `${x.id}:0`, from + 0.12);
    if (x.role === 'payoff') b.accent('reveal', from + shift); else b.sfx('tick', { at: from + shift, gain: 2 });
  });
  const k = Math.max(0, panels.findIndex((x) => x.role === 'payoff'));
  b.payoff({ at: Math.max(times[k].from + (take ? move : 0.1), cues(panels[k], times[k].from, times[k].to).at(-1)?.at ?? 0), text: idea.payoff, evidenceId: panels[k].evidenceId });
  j.covers.push({ at: Math.min(times[k].to - 0.1, times[k].from + move + 0.3), label: 'The line' });

  // Where it says so: the line itself on the page, marked. A line that was read there already gives way to the headline.
  const home = all.find((x) => x.role === 'headline' && x.capture.id === capture.id), proof = !items && !panels[k].own ? panels[k] : null, last = f.shared(proof ? proof.rect : scene(home?.rect ?? first), { ...at0, pad: proof ? 10 : 18, like: take ? shared : undefined, low: !!proof }), need = closingSec(j) + (take ? move * 0.5 : 0);
  shoot(j, b, cam, take ? shared : last, { at, spans: held(0, at, at + need), ...(take ? { keys: [{ t: 0, view: slow(panels.at(-1)!.framing), ease: recipe.look.motion.ease }, { t: move, view: last.view }] } : {}), finger: false, beat: 'The source', highlights: proof ? marks(proof, at + (take ? move : 0.1), at + need, at) : [] });
  b.beat('The source', at);
  voice.say(b, 'button', at + 0.15);
  signOff({ ...j, site: same(button, site) ? '' : site }, at + (take ? move * 0.5 : 0), b.endOnBar(0.8), take ? shared : last);
  j.quiet.push({ from: Math.max(handoff, times[k].from - 0.7), to: times[k].from });
  breath(j);

  const openings = openingsOf(j, { open: { rect: lead?.rect ?? first, own: hookWords, framing: openFraming, strokes: items ? drafts.map((x) => x.rect) : lead?.lines.slice(-1) ?? [] }, teaser, payoff: panels[k], home, shared, scene }), built: CutBuilder[] = [b];
  ground(j, b, b.now);
  b.room();
  const plan = await finishCut(ctx, { idea, recipe, builder: b, post: { productName: site, ...postNotes(null, headlineOn(p), shapeOf(idea) === 'howto' ? idea.title : undefined) }, covers: [{ at: 0, label: 'First frame' }, ...j.covers], openings: openings.map((x) => ({ ...x, build: (q: CutBuilder, sec: number) => { built.push(q); x.build(q, sec); ground(j, q, sec); } })) });
  const quoted = panels.some((x) => x.words.some((w) => w.text.startsWith('“')));
  return reviewed(ctx, withSubtitles(ctx, described(plan, recipe, openings[0], {
    shots: `${take ? 'One camera that glides' : 'Cuts'} ${items ? 'from step to step of the real page, each one marked as it is read' : art ? 'between the page and the picture on it' : 'between the page and its own words, set large'}.`,
    text: quoted ? 'Lines the page sets small are quoted word for word, in quotation marks, and shown on the page itself at the end.' : 'The page does the talking. Our own words only point.',
    ending: `“${button}” over ${proof ? 'the line where the page says it' : 'the headline the story started from'}.`,
  }), voice, built), { answered: times[k].to, loose: art ?? (lined && [0, lined[1] + lined[3], capture.viewport.width, capture.viewport.height]) });
}
/** Every opening closes in on its picture, and the body starts from there. */
const pushed = (fr: Framing): [number, number, number] => [fr.view[0], fr.view[1], fr.view[2] * 0.955];
/** Where a slow push into a framing has got to by its end. The lower edge stays put, so nothing new is cut there. */
const slow = (fr: Framing): [number, number, number] => [fr.view[0], fr.view[1], fr.view[2] * 0.985];
/** Another part of the same picture for each line: all of it first, then closer. */
function closer(r: Rect, n: number, of: number): Rect { const z = of > 2 && n > 1 ? 0.62 : 1; return [r[0] + (r[2] * (1 - z)) * 0.42, r[1], r[2] * z, r[3] * (z < 1 ? 0.8 : 1)]; }

/** Three ways onto the page, all arriving at the same picture. */
function openingsOf(j: Job, o: { open: { rect: Rect; own: string; framing: Framing; /** Lines of the page that get a stroke while the first line is read: the end of the headline, or each step of a list. */ strokes: Rect[] }; teaser: string; payoff: Panel; home?: Block; shared: Framing; scene(r: Rect): Rect }): OpeningSpec[] {
  const { f, cam } = j, end = o.open.framing, push = (fr: Framing, sec: number): ViewKey[] => [{ t: 0, view: fr.view, ease: 'linear' }, { t: sec, view: pushed(fr) }];
  const from = (fr: Framing, own: string, spoken: boolean, mark?: Panel) => (b: CutBuilder, sec: number) => {
    const here = fr === end, cut = here ? sec : b.sec(b.frame(sec - 0.5));
    shoot(j, b, cam, fr, { at: 0, spans: held(0, 0, cut), keys: here ? push(end, sec) : push(fr, cut), finger: false, beat: 'Opening', highlights: spoken && here ? o.open.strokes.map((rect, i) => ({ rect, style: 'underline' as const, color: markColour(cam.at(0), rect, j.recipe.look), from: 0.45 + i * 0.32, to: cut, pad: 1 })) : mark?.own ? [{ rect: mark.rect, style: 'underline' as const, color: markColour(cam.at(0), mark.rect, j.recipe.look), from: 0.3, to: cut, pad: 1 }] : [] });
    if (!here) shoot(j, b, cam, end, { at: cut, spans: held(0, cut, sec), keys: push(end, sec - cut), finger: false, beat: 'Opening' });
    if (own) headline(j, b, own, fr, { at: 0, to: here || JSON.stringify(fr.words) !== JSON.stringify(end.words) ? cut : sec });
    if (spoken) j.voice.say(b, 'hook', 0.05);
  };
  const { home, open, payoff } = o, top = home && !same(home.text, idea(j)) ? home : null, line = payoff.own ? f.shared(payoff.rect, { sec: 0, low: true, like: f.page ? o.shared : undefined }) : payoff.framing;
  return [
    { label: 'The idea’s own line', hypothesis: 'The most specific line should hold more people than the name of the place.', build: from(end, open.own, true) },
    { label: 'The line itself first', hypothesis: 'Showing the odd detail before any context should raise early watch time if curiosity is the draw.', build: from(line, o.teaser, false, payoff) },
    top && JSON.stringify(o.scene(top.rect)) !== JSON.stringify(open.rect) ? { label: 'The headline of the page', hypothesis: 'The site’s own headline should attract people who already have this need.', build: from(f.shared(o.scene(top.rect), { sec: 0, like: f.page ? o.shared : undefined }), `${j.site}.`, false) }
      : { label: 'Who is speaking', hypothesis: 'Naming the place first should lose more viewers early, and keep the ones who would go.', build: from(end, `${j.site}.`, false) },
  ];
}
const idea = (j: Job) => j.idea.hook;
