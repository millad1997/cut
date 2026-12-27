/**
 * Cuts about asking a page something. Three stories, each filmed from a different part of the demonstration: one change and what
 * it does, a question held open until the last value goes in, and the way from the inputs to the answer. Each can be cut
 * together from separate shots or walked through by one camera.
 */
import type { Rect } from '@cut/core';
import { unionRect, type CutBuilder, type HighlightSpec, type OpeningSpec, type SourceSpan, type ViewKey } from '@cut/director';
import type { FactStep } from '../evidence.ts';
import { restUntil, stepTime, trialsOf, type Shown, type Trial } from '../story/demo.ts';
import { MONEY, answerLine, askLine, askParts, boxOf, tellingOf, type Asked, type Shape, type Telling } from '../story/shapes.ts';
import { Many, sentence } from '../story/say.ts';
import { Cam, pointerColour, type Framing } from './frame.ts';
import { closingSec, counted, evidenceOf, flourish, handoffAt, headline, leading, line, nextBeat, numbered, readable, shoot, signOff, type Job, type Laid } from './job.ts';
import { captionAbove, headlineOf, typeIn } from './look.ts';
import { arriving, held, LEAD, playPins, rewind, type Pin } from './time.ts';
import type { Said } from './voice.ts';

/** One line on screen with the fields it is about. */
interface Ask { id: string; steps: FactStep[]; area: Rect }
interface Round {
  trial: Trial; asks: Ask[];
  /** Film seconds: at rest before anything is done, the first sign of the new result, its final form, and how long it stays. */
  start: number; first: number; lands: number; rest: number;
  /** Page rectangles: the area results appear in, and what of it a viewer has to see. */
  result: Rect; answer: Rect;
  /** Two amounts drawn as bars or cards, for marking them. */ amounts: Rect[];
}

// ───────────────────────────── lines ─────────────────────────────

type OpeningId = 'ask' | 'answer' | 'guess' | 'flip' | 'claim';
const OWN: Record<Telling, OpeningId> = { change: 'claim', reveal: 'guess', steps: 'ask' };
/** The page gives a different answer at the end than it did at first, so no opening may present the last one as the answer. */
const turned = (s: Shown): boolean => { const t = trialsOf(s.facts), a = answerLine(t[0], s), z = answerLine(t.at(-1)!, s); return !!a && !!z && a !== z; };
const telling = (j: Pick<Job, 'shown' | 'shape' | 'length'>): Telling => (j.length === 'loop' ? 'steps' : tellingOf(j.shape, trialsOf(j.shown!.facts).length));
const openingsFor = (t: Telling, shape: Shape): OpeningId[] => (t === 'change' ? ['claim', 'ask', 'flip'] : t === 'reveal' ? ['guess', 'ask', 'answer'] : shape === 'outcome' ? ['answer', 'ask', 'guess'] : [OWN[t], 'answer', 'guess']);
const lineId = (id: OpeningId, i: number) => (i ? `o:${id}` : 'o:own');
/** Which rounds a telling uses. A long cut goes on to the change, and then to other demonstrations on the same site. */
const roundsOf = (j: Pick<Job, 'shown' | 'shape' | 'length'>): number[] => { const n = trialsOf(j.shown!.facts).length, t = telling(j); return j.length === 'loop' ? [n - 1] : t === 'change' ? [n - 1] : j.length === 'long' && n > 1 ? [0, n - 1] : [0]; };

export function answerLines(j: Pick<Job, 'idea' | 'shown' | 'shape' | 'more' | 'length'>, asked: Asked | null): Said[] {
  const s = j.shown!, all = trialsOf(s.facts), out: Said[] = [], o = s.facts.options, t = telling(j), own = (role: string) => line(j.idea, role), used = roundsOf(j);
  const aloud = (text: string, steps: FactStep[]) => (steps.some((x) => MONEY.test(x.name)) ? text.replace(/\b(\d{1,3})\.(\d{2})\b/g, '$1 $2') : text);
  for (const i of used) {
    const parts = askParts(all[i], i, s.facts.steps), whole = askLine(all[i], i, s.facts.steps), mine = own(t === 'change' && i === used[0] ? 'turn' : 'attempt');
    if (i === used[0] && mine && mine !== whole) out.push({ id: `ask${i}:0`, text: mine, aloud: aloud(mine, all[i].steps) }); else parts.forEach((p, m) => out.push({ id: `ask${i}:${m}`, text: p.text, aloud: aloud(p.text, p.steps) }));
    out.push({ id: `answer${i}`, text: (i === used[0] && own('payoff')) || answerLine(all[i], s) || '' });
  }
  j.more.forEach((m, c) => { const x = trialsOf(m.facts)[0]; askParts(x, 0, m.facts.steps).forEach((p, k) => out.push({ id: `more${c}:${k}`, text: p.text, aloud: aloud(p.text, p.steps) })); out.push({ id: `more${c}`, text: answerLine(x, m) ?? '' }); });
  const first = answerLine(all[0], s), end = answerLine(all.at(-1)!, s);
  const openings: Record<OpeningId, string> = {
    ask: asked?.text ?? (o ? `${Many(o.count, o)}. How many fit?` : 'What does this do?'), claim: j.idea.hook, flip: 'Same page, different answers.',
    answer: j.length === 'loop' ? end ?? 'Watch this.' : first && first.length < 34 ? first : 'It works it out.', guess: 'Guess before the page answers.',
  };
  openingsFor(t, j.shape).forEach((id, i) => out.push({ id: lineId(id, i), text: i ? sentence(openings[id]) : j.idea.hook }));
  out.push({ id: 'button', text: own('button') }, { id: 'pause', text: 'Your guess?' });
  return out.filter((l) => l.text.trim());
}

// ───────────────────────────── the scene ─────────────────────────────

/** Film seconds at which this demonstration is at rest: what framing has to know the look of. */
export const answerMoments = (s: Shown, c = s.film): number[] => s.facts.steps.flatMap((x) => { const t = stepTime(c, x.id); return [Math.max(0, t.t0 - 0.06), restUntil(c, x.id)]; });

async function readRound(j: Job, shown: Shown, cam: Job['cam'], index: number): Promise<Round> {
  const c = cam.capture, dir = j.ctx.projectDir, all = trialsOf(shown.facts), t = all[index], at = (id: string, sec: number) => j.b.anchorRect(c.id, id, sec);
  const resultAt = (sec: number): Rect => at('result', sec) ?? at('options', sec) ?? [0, 0, c.viewport.width, c.viewport.height * 0.6];
  /** A field is shown with its caption, and with the heading of its box when it has one. */
  const field = async (st: FactStep): Promise<Rect> => {
    const r = c.events.find((x) => x.stepId === st.id && x.rect)?.rect ?? c.anchors.find((a) => a.label === st.name)?.track.at(-1)?.rect ?? resultAt(0), above = await captionAbove(dir, c, 0, r), own = above ? unionRect([r, above]) : r;
    const heading = above && boxOf(st, shown.facts.steps) ? await captionAbove(dir, c, 0, own, 40) : null;
    return heading ? unionRect([own, heading]) : own;
  };
  const changes = c.events.filter((e) => e.stepId === t.last.id && e.type === 'change'), base = stepTime(c, t.last.id), rest = restUntil(c, t.last.id), area = resultAt(rest), start = index ? restUntil(c, all[index - 1].last.id) : Math.max(0, stepTime(c, t.steps[0].id).t0 - 0.06);
  const asks: Ask[] = [];
  for (const [m, p] of askParts(t, index, shown.facts.steps).entries()) { const rects: Rect[] = []; for (const st of p.steps) rects.push(await field(st)); asks.push({ id: `ask${index}:${m}`, steps: p.steps, area: unionRect(rects) }); }
  const big = await headlineOf(dir, c, rest, area), type = await typeIn(dir, c, rest, area), words = big && type && type[2] <= big[2] * 1.7 && type[3] <= big[3] * 4 ? type : big ?? area;
  // Bars are the proof: a verdict is shown with all of them, to their ends.
  const inside = cam.at(rest).things.filter(({ rect: r }) => r[0] >= area[0] - 3 && r[1] >= area[1] - 3 && r[0] + r[2] <= area[0] + area[2] + 3 && r[1] + r[3] <= area[1] + area[3] + 3), bars = inside.filter((x) => x.kind === 'shape' && x.rect[3] >= 10 && x.rect[2] / x.rect[3] > 3 && x.rect[3] < 60).map((x) => x.rect);
  return { trial: t, asks, start, first: changes[0]?.t ?? base.shown, lands: changes.at(-1)?.t ?? base.shown, rest, result: area, answer: bars.length > 1 ? unionRect([words, ...inside.map((x) => x.rect)]) : words, amounts: bars.length === 2 ? bars : [] };
}

/** How much closer a held answer comes while it is up. */
const SLOW = 0.015;
/** Where a step's hand movements land when it begins at `at`: one key after another at one pace, then the finished value. */
const KEY = 0.1;
function enter(j: Job, film: Job['cam'], st: FactStep, at: number): { pins: Pin[]; end: number } {
  const c = film.capture, keys = c.events.filter((e) => e.stepId === st.id && e.type === 'type').map((e) => e.t), t = stepTime(c, st.id), change = c.events.filter((e) => e.stepId === st.id && e.type === 'change').at(-1)?.t ?? t.shown;
  if (!keys.length) { const run = Math.min(1, Math.max(0.15, change - t.t0)); return { pins: [{ src: t.t0, at }, { src: change + 0.02, at: at + run }], end: at + run }; }
  const from = at + 0.22, end = from + keys.length * KEY;
  return { pins: [{ src: t.t0, at }, { src: Math.max(t.t0, keys[0] - 0.02), at: from }, { src: Math.min(t.t1, keys.at(-1)! + 0.1), at: end }], end };
}
const ordered = (pins: Pin[]): Pin[] => pins.filter((p, i) => !i || (p.at > pins[i - 1].at + 1e-6 && p.src >= pins[i - 1].src - 1e-6));

// ───────────────────────────── the body ─────────────────────────────

interface Shot {
  kind: 'ask' | 'answer'; from: number; to: number; pins: Pin[]; /** What the lower part of the picture shows meanwhile. */ under?: SourceSpan[];
  framing: Framing; text: string; numbered?: number; beat: string; evidenceId?: string; marks?: HighlightSpec[]; pause?: { from: number; to: number };
}

export async function directAnswers(j: Job): Promise<Laid> {
  const { b, f, voice } = j, s = j.shown!, cam = j.cam, film = cam.capture, told = telling(j), used = roundsOf(j), loop = j.length === 'loop', take = loop || (j.recipe.destination === 'reels' && j.length !== 'long');
  const rounds = await Promise.all(used.map((i) => readRound(j, s, cam, i))), main = rounds[0], states = await Promise.all(trialsOf(s.facts).map((_, i) => readRound(j, s, cam, i)));
  for (const st of s.facts.steps) if (st.action === 'type' && st.value) counted(j, `${st.value} was typed into ${st.name}.`, film.id, st.t0, st.t1);

  // Which second of the film the body starts on, and how that is framed.
  const lastStep = main.trial.steps.at(-1)!, lastT0 = stepTime(film, lastStep.id).t0, fields = unionRect(main.asks.map((a) => a.area)), start = told === 'reveal' ? Math.max(0, lastT0 - 0.04) : told === 'change' ? Math.max(main.start, lastT0 - 0.04) : main.start;
  const cause = main.asks.at(-1)!.area, first = take ? f.shared(told === 'change' && f.roomFor(unionRect([cause, main.answer]), main.rest) >= unionRect([cause, main.answer])[3] ? unionRect([cause, main.answer]) : told === 'reveal' || main.asks.length > 1 ? fields : cause, { sec: start }) : told === 'change' ? withResult(j, main, cause) : f.shared(told === 'steps' ? main.asks[0].area : fields, { sec: start });
  f.settle(first);

  const ids = openingsFor(told, j.shape), needs = ids.map((id, i) => Math.max(voice.spoken ? voice.sec(lineId(id, i)) + 0.05 : 0, readable(j, voice.text(lineId(id, i)), true)) + (id === 'answer' || id === 'flip' ? 0.2 : 0));
  /** The last picture is the first one again, which only works when the cut opens on it. */
  const loops = loop || (take && told !== 'change' && ids[0] !== 'answer'), handoff = handoffAt(j, Math.max(loop ? 1.2 : 1.8, ...needs.map((n) => Math.min(n, 3.4))));
  b.openingUntil(handoff);

  // Lay the shots out in time first; how they are filmed comes after.
  const shots: Shot[] = [];
  let at = handoff;
  const inputs = (r: Round, index: number) => r.asks.forEach((a, k) => {
    const lastAsk = k === r.asks.length - 1, id = a.id, from = at, text = voice.text(id), coming = from === handoff, pins: Pin[] = [{ src: Math.max(r.start, stepTime(film, a.steps[0].id).t0 - 0.4), at: from }];
    let t = from + (coming ? 0 : 0.3), end = from;
    a.steps.forEach((st) => { const e = enter(j, cam, st, t); pins.push(...e.pins); end = e.end; t = e.end + 0.22; });
    const to = nextBeat(j, Math.max(end + 0.35, from + readable(j, text), voice.spoken ? from + 0.08 + voice.sec(id) + 0.12 : 0), 0.5);
    const plainFrame = take && k === 0 && index === used[0] ? first : f.shared(a.area, { sec: r.start, like: take ? first : undefined }), parted = !take && lastAsk ? f.parted(plainFrame, a.area, r.result, r.rest) : null;
    if (lastAsk && r.lands - r.first > 0.04 && !parted) {
      // The page answers half-typed values too. Nobody asked those: the finished value and its answer arrive together.
      const cut = pins.findIndex((p) => p.src > r.first - 0.05);
      if (cut > 0) { const when = Math.max(pins[cut - 1].at + 0.15, end); pins.splice(cut, Infinity, { src: pins[cut - 1].src, at: when }, { src: r.lands + 0.02, at: when + 1 / 30 }); }
    }
    pins.push({ src: Math.max(pins.at(-1)!.src, lastAsk ? r.lands + 0.02 : 0), at: to });
    shots.push({ kind: 'ask', from, to, pins: ordered(pins), framing: parted ?? plainFrame, ...(parted ? { under: held(r.start, from, to) } : {}), text, numbered: j.shape === 'howto' ? shots.filter((x) => x.kind === 'ask').length + 1 : undefined, beat: index ? 'The change' : 'What goes in', evidenceId: evidenceOf(j.idea, 'attempt') });
    if (voice.spoken) voice.say(b, id, from + 0.08);
    at = to;
  });
  /** The answer on its own. The words above it say what was asked, and the page finishes the sentence. */
  const verdict = (r: Round, index: number, words: string, least: number) => {
    const id = `answer${index}`, framing = close(j, r, take ? first : undefined), to = nextBeat(j, at + Math.max(least, voice.spoken ? voice.sec(id) + 0.35 : 0, readable(j, words) + (take ? 0.4 : 0)), 0.5);
    shots.push({ kind: 'answer', from: at, to, pins: [{ src: r.lands + 0.02, at }, { src: r.rest, at: to }], framing, text: words, beat: 'The answer', evidenceId: evidenceOf(j.idea, 'payoff') });
    if (voice.spoken) voice.say(b, id, at + 0.14);
    at = to;
  };
  const scope = turned(s) ? (main.trial.last.action === 'type' ? 'With these numbers:' : 'Set like this:') : voice.text(main.asks.at(-1)!.id);

  if (told === 'reveal') {
    // Everything is in but the last value. It waits, the viewer guesses, and value and answer land together.
    const tap = handoff, stop = nextBeat(j, tap + 0.3, 0.5), go = nextBeat(j, stop + Math.max(j.beat * 3, readable(j, voice.text('pause')))), keyed = film.events.find((e) => e.stepId === lastStep.id && e.type === 'type')?.t, wait = Math.max(lastT0, (keyed ?? main.first) - 0.03), move = Math.min(0.55, j.recipe.look.motion.camera), said = nextBeat(j, go + (take ? 0.7 : 0.45), 0.5);
    shots.push({ kind: 'ask', from: at, to: take ? go + 0.12 : said, pins: ordered([{ src: start, at }, { src: lastT0, at: tap + 0.02 }, { src: wait, at: stop }, { src: wait, at: go }, { src: main.lands + 0.02, at: go + 1 / 30 }, { src: main.lands + 0.03, at: take ? go + 0.12 : said }]), framing: first, text: voice.text('pause'), pause: { from: stop, to: go }, beat: 'A guess', evidenceId: evidenceOf(j.idea, 'attempt') });
    if (voice.spoken) voice.say(b, 'pause', at + 0.25);
    at = take ? go + 0.12 : said;
    verdict(main, used[0], scope, take ? move + 1.3 : 1.7);
  } else if (told === 'change') {
    const id = main.asks.at(-1)!.id, from = at, end = enter(j, cam, lastStep, from), land = nextBeat(j, Math.max(end.end + 0.12, voice.spoken ? from + 0.08 + voice.sec(id) - 0.35 : from + readable(j, voice.text(id)) - 0.5), 0.5), answerAt = Math.max(land + 0.1, from + 0.08 + voice.sec(id) + 0.1), to = nextBeat(j, Math.max(land + (take ? 0.8 : 1), voice.spoken ? answerAt + voice.sec(`answer${used[0]}`) + 0.12 : 0), 0.5), split = !!first.under, below = main.result[1] > cause[1];
    const typed = [...end.pins, { src: main.lands + 0.02, at: Math.max(end.end + 1 / 30, split ? end.end + 0.05 : land) }, { src: main.rest, at: to }], early = main.lands - main.first > 0.04 && !split;
    // Where the two cannot be parted, the finished value and its answer arrive on one beat.
    const hand = early ? [end.pins[0], { src: end.pins[1]?.src ?? lastT0, at: land }, { src: main.lands + 0.02, at: land + 1 / 30 }, { src: main.rest, at: to }] : typed, shown = [...held(main.start, from, land), ...playPins(film, [{ src: main.lands + 0.01, at: land }, { src: main.rest, at: to }], true)];
    shots.push({ kind: 'ask', from, to, pins: ordered(below || !split ? hand : [{ src: main.start, at: from }, { src: main.start, at: land }, { src: main.lands + 0.01, at: land + 1 / 30 }, { src: main.rest, at: to }]), ...(split ? { under: below ? shown : playPins(film, ordered(typed), true) } : {}), framing: first, text: voice.text(id), beat: 'The change', evidenceId: evidenceOf(j.idea, 'turn') });
    if (voice.spoken) { voice.say(b, id, from + 0.08); voice.say(b, `answer${used[0]}`, answerAt); }
    b.accent('reveal', land); j.quiet.push({ from: Math.max(from, land - 0.7), to: land });
    paid(j, land + 0.05);
    j.covers.push({ at: land + 0.4, label: 'The answer' });
    at = to;

  } else {
    rounds.forEach((r, i) => { inputs(r, used[i]); verdict(r, used[i], i ? voice.text(r.asks.at(-1)!.id) : scope, loop ? 1.5 : i === rounds.length - 1 ? 1.6 : 1.3); });
  }

  // One camera is still on the answer while the last line is read: there is no cut for it to end on.
  const line = at;
  if (take && !loop) { const r = rounds.at(-1)!, rest = { src: r.rest, at: at + closingSec(j) }, was = shots.at(-1)!; if (was.kind === 'answer') { was.to = at = rest.at; was.pins.push(rest); } else { shots.push({ kind: 'answer', from: at, to: rest.at, pins: [{ src: r.rest - 0.02, at }, rest], framing: close(j, r, first), text: '', beat: 'Last line' }); at = rest.at; } }
  const turnAt = shots.findLast((x) => x.kind === 'answer') ?? shots.at(-1)!, changed = told === 'change' && !take;
  if (take) {
    const keys: ViewKey[] = [{ t: 0, view: first.view }], move = Math.min(0.6, j.recipe.look.motion.camera), ease = j.recipe.look.motion.ease, pins: Pin[] = [];
    shots.forEach((g, i) => {
      if (i && g.framing.view.some((v, n) => Math.abs(v - keys.at(-1)!.view[n]) > 0.5)) { const go = g.from - handoff; keys.push({ t: Math.max(keys.at(-1)!.t, go), view: keys.at(-1)!.view, ease }, { t: go + move, view: g.framing.view }); }
      g.pins.forEach((p) => { if (!pins.length || p.at > pins.at(-1)!.at + 1e-6) pins.push({ src: Math.max(p.src, pins.at(-1)?.src ?? 0), at: p.at }); });
    });
    shoot(j, b, cam, first, { at: handoff, keys, beat: 'One take', evidenceId: evidenceOf(j.idea, 'payoff'), spans: playPins(film, pins, true) });
  } else for (const g of shots) shoot(j, b, cam, g.framing, { at: g.from, drift: g.kind === 'answer' ? SLOW : 0, transition: g === turnAt ? flourish(j, true) : null, finger: g.kind !== 'answer', beat: g.beat, evidenceId: g.evidenceId, spans: playPins(film, g.pins, g.kind === 'answer'), underSpans: g.under, highlights: [] });

  for (const [i, g] of shots.entries()) {
    b.beat(g.beat, g.from);
    if (g.text) {
      const words = take ? { ...g.framing, words: first.words } : g.framing;
      if (g.numbered) numbered(j, b, g.numbered, g.text, g.from, g.to, words); else headline(j, b, g.text, words, { at: g.from, to: take && !loop ? Math.min(g.to, line) : g.to, on: i > 0 && shots[i - 1].text === g.text, ...(g.kind === 'answer' && f.bleed && !f.wide && g.framing.box ? { v: 1 as const } : {}) });
    }
    if (g.pause) for (let t = g.pause.from; t < g.pause.to - 0.05; t += j.beat) b.sfx('tick', { at: t, gain: 4 });
    if (g.pause) j.quiet.push(g.pause);
    if (g.kind === 'answer' && g === turnAt && told !== 'change') { b.accent('reveal', g.pause?.to ?? g.from); paid(j, g.from + (take ? 0.3 : 0.08)); }
    else if (g.kind === 'answer' && g !== turnAt) b.sfx('pop', { at: g.from, gain: 1 });
  }
  if (told === 'steps') j.quiet.push({ from: Math.max(handoff, turnAt.from - 0.7), to: turnAt.from });
  if (told !== 'change') j.covers.push({ at: turnAt.from + (take ? 1 : 0.5), label: 'The answer' });

  // Other demonstrations on the same site, for long cuts: what goes in, and what comes out.
  for (const [c, m] of j.more.entries()) {
    const other = await moreCam(j, m), r = await readRound(j, m, other, 0), frame = f.shared(r.asks[0].area, { sec: 0 });
    r.asks.forEach((a, k) => { const from = b.now, pins: Pin[] = [{ src: Math.max(r.start, stepTime(m.film, a.steps[0].id).t0 - 0.35), at: from }]; let t = from + 0.35, end = t; a.steps.forEach((st) => { const e = enter(j, other, st, t); pins.push(...e.pins); end = e.end; t = e.end + 0.22; }); const id = `more${c}:${k}`, to = nextBeat(j, Math.max(end + 0.4, from + readable(j, voice.text(id)), voice.spoken ? from + voice.sec(id) + 0.2 : 0), 0.5); shoot(j, b, other, frame, { at: from, beat: 'Another question', spans: playPins(m.film, ordered([...pins, { src: Math.max(pins.at(-1)!.src, r.lands), at: to }])), evidenceId: m.main.id }); headline(j, b, voice.text(id), frame, { at: from, to }); if (voice.spoken) voice.say(b, id, from + 0.1); });
    const from = b.now, to = nextBeat(j, from + Math.max(1.6, voice.spoken ? voice.sec(`more${c}`) + 0.4 : 0), 0.5), fr = close(j, r);
    shoot(j, b, other, fr, { at: from, beat: 'Another answer', spans: held(r.rest, from, to), finger: false, drift: 0.02, evidenceId: m.main.id }); if (voice.spoken) voice.say(b, `more${c}`, from + 0.14); b.sfx('pop', { at: from, gain: 1 });
  }

  // A loop runs straight back to its first picture. Everything else ends on the answer and one line.
  const end = take && !loop ? line : b.now, wash = loops ? 0.4 : 0, back = () => { shoot(j, b, cam, first, { at: b.now, spans: rewind([main.rest, start], wash), finger: false, beat: 'Back to the start' }); b.sfx('whoosh', { at: b.now - wash * 0.5, dur: 0.5, gain: -7 }); };
  if (loop) { back(); b.endOnBar(0.4); }
  else {
    // The verdict stays where it is, still coming closer, while one line says what to take from it.
    const r = rounds.at(-1)!, need = closingSec(j), stay = changed ? close(j, r) : turnAt.framing, [x, y, w] = stay.view, low = f.bleed && !f.wide && !!stay.box, fin: Framing = take ? { ...stay, words: first.words } : stay, slow = changed ? 0 : SLOW, proof = !take && /\bper\b/.test(voice.text('button'));
    if (!take) shoot(j, b, cam, fin, { at: end, spans: held(r.rest, end, end + need), ...(fin.under ? {} : { keys: [{ t: 0, view: [x, y, w * (1 - slow)], ease: 'linear' }, { t: need, view: [x, y, w * (1 - slow - SLOW)] }] }), finger: false, beat: 'Last line', evidenceId: evidenceOf(j.idea, 'payoff'), highlights: proof ? main.amounts.map((rect, i) => ({ rect, style: 'box' as const, color: pointerColour(cam.ground, j.recipe.look), from: 0.3 + i * 0.4, pad: 3 })) : [] });
    b.beat('Last line', end);
    voice.say(b, 'button', end + 0.12);
    if (wash) back();
    const stop = b.endOnBar(take ? 0.5 : 0.7);
    signOff(j, end, stop - wash, fin, low);
    if (take && told === 'reveal' && !voice.spoken) headline(j, b, voice.text('o:own'), first, { at: stop - wash, to: stop, on: true });
  }
  const order = leading(j, ids, { result: ['answer', 'claim'], reveal: ['flip', 'answer'], question: ['ask'], challenge: ['guess'], recognition: ['ask'] });
  return {
    handoff, openings: order.map((id) => opening(j, states, main, first, start, id, lineId(id, ids.indexOf(id)), wash > 0)),
    shots: told === 'change' ? `${take ? 'One camera' : 'Two shots'}: the one thing that changes together with the answer it changes, then the answer close up.` : told === 'reveal' ? `${take ? 'One camera' : 'One shot'} on everything but the last value, held while the viewer guesses, then the answer.` : take ? 'One camera that walks from the fields to the answer and back.' : 'One shot for each thing that goes in, then the answer with the numbers behind it.',
    sound: told === 'reveal' ? 'The music stops for three beats of ticking while the viewer guesses.' : 'Real keystrokes and taps, with the music down just before the answer.',
    text: 'What goes in is spelled out next to the field. The verdict is left to the page itself.',
    loops,
    ending: wash ? 'The page runs back to its first picture, so a replay starts clean.' : `“${voice.text('button')}” over the last answer, with the name under it.`,
  };
}
const moreCam = (j: Job, m: Shown) => Cam.of(j.ctx.projectDir, m.film, answerMoments(m));
function paid(j: Job, at: number): void { if (!j.b.promise) j.b.payoff({ at, text: j.idea.payoff, evidenceId: evidenceOf(j.idea, 'payoff') }); }
/** The field that changes and the answer it changes, in one picture that can run in two times. */
function withResult(j: Job, r: Round, cause: Rect): Framing {
  const fr = j.f.joined(cause, r.answer, { sec: r.rest, pad: 8 }), [a, z] = cause[1] < r.answer[1] ? [cause, r.answer] : [r.answer, cause];
  return j.f.parted(fr, a, z, r.rest) ?? fr;
}
/** The answer as large as it stays sharp. One that needs the page's whole width keeps a clear area for words above it. */
const close = (j: Job, r: Round, like?: Framing): Framing => (like || r.answer[2] > j.cam.at(r.rest).width * 0.72 ? j.f.shared(r.answer, { sec: r.rest, pad: 14, like, low: true, centre: true }) : j.f.close(r.answer, { sec: r.rest, panel: r.result }));

// ───────────────────────────── openings ─────────────────────────────

const HYPOTHESIS: Record<OpeningId, [string, string]> = {
  ask: ['The question', 'People who have this question should stay for the answer longer than people who are shown a tool.'],
  answer: ['The answer first', 'Showing the result at once should raise early watch time if people care how it came about.'],
  guess: ['A guess first', 'Viewers who commit to a guess should stay to check it, which shows as a flatter curve up to the answer.'],
  flip: ['Two answers', 'Two different answers in the same place should stop more people than one question on its own.'],
  claim: ['A claim with a catch', 'An answer that is about to be wrong should hold people until they see what changes it.'],
};
function opening(j: Job, states: Round[], main: Round, first: Framing, start: number, id: OpeningId, said: string, /** The cut ends on this picture, so it may not begin on another. */ wash: boolean): OpeningSpec {
  const c = j.cam.capture, [label, hypothesis] = HYPOTHESIS[id], { f, cam } = j, text = j.voice.text(said), color = pointerColour(first.matte, j.recipe.look), taps = start > stepTime(c, main.trial.last.id).t0 - 0.1 || start > 0.3;
  const home = (b: CutBuilder, from: number, to: number, keys?: ViewKey[], highlights?: HighlightSpec[]) => shoot(j, b, cam, first, { at: from, spans: taps ? arriving(c, start, from, to) : held(start, from, to), keys, highlights, ...(first.under ? { underSpans: held(start, from, to) } : {}), beat: label });
  /** Below the same area for words as the picture the body starts with, so the line can stay where it is. */
  const answer = (r: Round) => (f.bleed && !f.wide ? f.shared(r.answer, { sec: r.rest, pad: 14 }) : close(j, r, f.page ? first : undefined));
  return {
    label, hypothesis,
    build: (b: CutBuilder, sec: number) => {
      const lead = LEAD + 0.1, turns = states.filter((r, i) => !i || r.trial.said !== states[i - 1].trial.said);
      if (id === 'claim' || id === 'answer') {
        // The body of a change starts on this very answer; other stories run the film back to where nothing has been asked yet.
        const shown = id === 'claim' ? states.at(-2) ?? main : main, target = answer(shown), back = id === 'claim' ? 0 : 0.36, cut = b.sec(b.frame(sec - lead - back - (id === 'claim' ? 0.35 : 0)));
        shoot(j, b, cam, target, { at: 0, spans: held(shown.rest, 0, cut), keys: f.arrive(target, cut, shown.rest), finger: false, beat: label, highlights: shown.amounts.map((rect, i) => ({ rect, style: 'box' as const, color, from: 0.3 + i * 0.5, to: cut, pad: 3 })) });
        if (back) { shoot(j, b, cam, first, { at: cut, spans: rewind([shown.rest, start], back), finger: false, beat: 'Back to the start' }); b.sfx('whoosh', { at: cut + back * 0.6, dur: 0.5, gain: -6 }); }
        home(b, b.now, sec);
        headline(j, b, text, first, { at: 0, to: sec });
      } else if (id === 'flip') {
        // Every answer in turn, on the beat: same place, same framing, different words.
        const cut = b.sec(b.frame(sec - lead)), target = answer({ ...main, answer: unionRect(turns.map((r) => r.answer)) }), n = Math.max(turns.length, Math.min(4, Math.floor(cut / 0.55))), at = (k: number) => b.sec(b.frame((k * cut) / n));
        for (let k = 0; k < n; k++) { shoot(j, b, cam, target, { at: at(k), spans: held(turns[k % turns.length].rest, at(k), at(k + 1)), finger: false, beat: 'One answer, then another' }); if (k) b.sfx('tick', { at: at(k), gain: 3 }); }
        home(b, cut, sec);
        headline(j, b, text, first, { at: 0, to: sec });
      } else {
        const marks = main.asks;
        home(b, 0, sec, first.under || wash ? undefined : f.arrive(first, sec, start), marks.map((a, i) => ({ rect: a.area, style: 'box' as const, color, from: 0.25 + i * 0.75, to: Math.min(sec - 0.2, 1.05 + i * 0.75), pad: 5 })));
        headline(j, b, text, first, { at: 0, to: sec });
      }
      j.voice.say(b, said, 0.05);
    },
  };
}
