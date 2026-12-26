/**
 * Cuts about asking a page something: put values in, watch the answer, change one thing, watch it again. The same beats are shot
 * as quick cuts between hand and result, or as one camera that walks from the field to the answer and back.
 */
import type { Capture, Rect, Vec3 } from '@cut/core';
import { unionRect, type CutBuilder, type OpeningSpec } from '@cut/director';
import type { FactStep } from '../evidence.ts';
import { restUntil, stepTime, trialsOf, type Shown, type Trial } from '../story/demo.ts';
import { answerLine, askLine, askParts, boxOf, type Asked, type Shape } from '../story/shapes.ts';
import { Many, sentence } from '../story/say.ts';
import type { Framing } from './frame.ts';
import { closingSec, counted, evidenceOf, flourish, headline, leading, line, nextBeat, numbered, readable, signOff, type Job, type Laid } from './job.ts';
import { captionAbove, headlineOf, typeIn, wholeRowAbove } from './look.ts';
import { held, playPins, rewind, type Pin } from './time.ts';
import type { Said } from './voice.ts';

/** One line on screen with the fields it is about. */
interface Ask { id: string; steps: FactStep[]; area: Rect }
interface Round {
  trial: Trial; asks: Ask[]; film: Capture;
  /** Film seconds: the state before anything is done, the first sign of the new result, its final form, and how long it stays. */
  start: number; first: number; lands: number; rest: number;
  /** Page rectangles: the area results appear in, and the words of this one. */
  result: Rect; answer: Rect;
}

// ───────────────────────────── lines ─────────────────────────────

type OpeningId = 'ask' | 'answer' | 'guess' | 'flip';
const OWN: Partial<Record<Shape, OpeningId>> = { question: 'ask', howto: 'ask', found: 'ask', guess: 'guess', flip: 'flip', outcome: 'answer' };
/** The page gives a different answer at the end than it did at first, so no opening may present the last one as the answer. */
const turned = (s: Shown): boolean => { const t = trialsOf(s.facts), a = answerLine(t[0], s), z = answerLine(t.at(-1)!, s); return !!a && !!z && a !== z; };
const openingsFor = (j: Pick<Job, 'shown' | 'shape' | 'length'>): OpeningId[] => { const rounds = trialsOf(j.shown!.facts).length, own = j.shape === 'outcome' && turned(j.shown!) ? (j.length === 'loop' ? 'ask' : 'flip') : OWN[j.shape] ?? 'ask'; return [own, ...(['answer', 'guess', 'ask', 'flip'] as const).filter((x) => x !== own && (x !== 'flip' || rounds > 1))].slice(0, 3); };
const lineId = (id: OpeningId, i: number) => (i ? `o:${id}` : 'o:own');
/** Every demonstration of the cut with its answers in order. A six-second loop has room for one. */
const chapters = (j: Pick<Job, 'shown' | 'more' | 'length'>): { shown: Shown; trials: Trial[]; skip: number }[] => [j.shown!, ...j.more].map((shown) => { const trials = trialsOf(shown.facts), skip = j.length === 'loop' ? trials.length - 1 : 0; return { shown, trials: trials.slice(skip), skip }; });

export function answerLines(j: Pick<Job, 'idea' | 'shown' | 'shape' | 'more' | 'length'>, asked: Asked | null): Said[] {
  const s = j.shown!, all = trialsOf(s.facts), out: Said[] = [], o = s.facts.options, end = answerLine(all.at(-1)!, s);
  // Lines edited on the idea win; the order of its beats is the order of the rounds.
  const own = j.idea.beats.filter((b) => /^(attempt|turn)$/.test(b.role) && b.line && b.line !== 'Here is what went in.'), told = j.idea.beats.filter((b) => /^(proof|payoff)$/.test(b.role));
  let n = 0;
  for (const [c, ch] of chapters(j).entries()) for (const [k, t] of ch.trials.entries()) {
    const i = k + ch.skip, steps = ch.shown.facts.steps, whole = askLine(t, i, steps), mine = c ? undefined : own[i]?.line;
    if (mine && mine !== whole) out.push({ id: `ask${n}:0`, text: mine }); else askParts(t, i, steps).forEach((p, m) => out.push({ id: `ask${n}:${m}`, text: p.text }));
    out.push({ id: `answer${n++}`, text: (!c && told[i]?.line) || answerLine(t, ch.shown) || '' });
  }
  const openings: Record<OpeningId, string> = {
    ask: asked?.text ?? (o ? `${Many(o.count, o)}. How many fit?` : 'What does this do?'), answer: j.length === 'loop' ? end ?? 'Watch this.' : `${end ?? 'It works it out.'} ${turned(s) ? "It didn't start that way." : 'Here is what went in.'}`,
    guess: asked?.asks && j.length !== 'loop' ? `${sentence(asked.text)} Guess first.` : 'Guess before the page answers.', flip: 'Same page, different answers.',
  };
  openingsFor(j).forEach((id, i) => out.push({ id: lineId(id, i), text: i ? sentence(openings[id]) : j.idea.hook }));
  out.push({ id: 'button', text: line(j.idea, 'button') }, { id: 'pause', text: 'Your guess?' });
  return out.filter((l) => l.text.trim());
}

// ───────────────────────────── the scene ─────────────────────────────

async function readRounds(j: Job): Promise<Round[]> {
  const out: Round[] = [], dir = j.ctx.projectDir;
  for (const [ci, { shown: s, trials, skip }] of chapters(j).entries()) {
    const c = ci ? s.film : j.cam.capture, at = (id: string, sec: number) => j.b.anchorRect(c.id, id, sec);
    const resultAt = (sec: number): Rect => at('result', sec) ?? at('options', sec) ?? [0, 0, c.viewport.width, c.viewport.height * 0.6];
    /** A field is shown with its caption when it has one. */
    const field = async (st: FactStep): Promise<Rect> => {
      const r = c.events.find((x) => x.stepId === st.id && x.rect)?.rect ?? c.anchors.find((a) => a.label === st.name)?.track.at(-1)?.rect ?? resultAt(0), above = await captionAbove(dir, c, 0, r), own = above ? unionRect([r, above]) : r;
      const heading = above && boxOf(st, s.facts.steps) ? await captionAbove(dir, c, 0, own, 40) : null;
      return heading ? unionRect([own, heading]) : own;
    };
    let start = Math.max(0, stepTime(c, trials[0].steps[0].id).t0 - 0.06);
    for (const [k, t] of trials.entries()) {
      const changes = c.events.filter((e) => e.stepId === t.last.id && e.type === 'change'), base = stepTime(c, t.last.id), rest = restUntil(c, t.last.id), area = resultAt(rest);
      const big = await headlineOf(dir, c, rest, area), type = await typeIn(dir, c, rest, area), asks: Ask[] = [];
      for (const [m, p] of askParts(t, k + skip, s.facts.steps).entries()) { const rects: Rect[] = []; for (const st of p.steps) rects.push(await field(st)); asks.push({ id: `ask${out.length}:${m}`, steps: p.steps, area: unionRect(rects) }); }
      out.push({ trial: t, asks, film: c, start, first: changes[0]?.t ?? base.shown, lands: changes.at(-1)?.t ?? base.shown, rest, result: area, answer: big && type && type[2] <= big[2] * 1.7 && type[3] <= big[3] * 4 ? type : big ?? area });
      start = rest;
    }
  }
  return out;
}

// ───────────────────────────── the body ─────────────────────────────

interface Segment { kind: 'ask' | 'answer'; round: Round; index: number; from: number; to: number; pins: Pin[]; framing: Framing; text: string; evidenceId?: string; spoken?: string; pause?: { from: number; to: number } }

export async function directAnswers(j: Job): Promise<Laid> {
  const { b, f, voice } = j, rounds = await readRounds(j), take = j.recipe.destination === 'reels' && j.length !== 'long' || j.length === 'loop', start = rounds[0].start;
  // The rounds of the idea itself; in a long cut others follow.
  const main = rounds.filter((r) => r.film === rounds[0].film), lastR = main.at(-1)!, opener = rounds[0], fields = unionRect(opener.asks.map((a) => a.area)), everything = unionRect([fields, opener.result]);
  const first = f.shared(opener.asks.length > 1 ? fields : everything[3] < f.roomFor(everything) ? everything : opener.asks[0].area);
  f.settle(first);
  for (const s of [j.shown!, ...j.more]) for (const st of s.facts.steps) if (st.action === 'type' && st.value) counted(j, `${st.value} was typed into ${st.name}.`, s.film.id, st.t0, st.t1);

  const ids = openingsFor(j), needs = ids.map((id, i) => Math.max(voice.spoken ? voice.sec(lineId(id, i)) + 0.07 : 0, readable(j, voice.text(lineId(id, i)), true)));
  const handoff = nextBeat(j, Math.max(j.length === 'loop' ? 1.2 : 1.8, ...needs), j.length === 'loop' || j.beat > 0.8 ? 0.5 : 1);
  b.openingUntil(handoff);

  // Lay the rounds out in time first; how they are filmed comes after.
  const segs: Segment[] = [];
  let at = handoff;
  for (const [i, r] of rounds.entries()) {
    const c = r.film, t0 = (st: FactStep) => stepTime(c, st.id).t0, end = r === lastR;
    for (const [k, a] of r.asks.entries()) {
      const lastAsk = k === r.asks.length - 1, said = i > 0 && voice.spoken, text = voice.text(a.id), from = at;
      const act = a.steps.length * (a.steps[0].action === 'type' ? 0.55 : 0.5) + 0.3, need = Math.max(act, said ? voice.sec(a.id) + 0.15 : 0, f.bleed || !lastAsk ? readable(j, text) : 0);
      const pins: Pin[] = [{ src: Math.max(r.start, t0(a.steps[0]) - 0.05), at: from }];
      let to = nextBeat(j, from + need, 0.5), pause: Segment['pause'];
      if (lastAsk && i === 0 && j.shape === 'guess') {
        // Everything is in but the answer: stop there, and give a few beats to guess.
        const stop = nextBeat(j, from + (a.steps.length - 1) * 0.55 + 0.5, 0.5);
        to = nextBeat(j, Math.max(stop + 1.4, from + readable(j, `${text} ${voice.text('pause')}`)));
        pins.push(...a.steps.map((st, n): Pin => ({ src: t0(st), at: from + 0.22 + n * 0.55 })), { src: r.first - 0.04, at: stop }, { src: r.first - 0.04, at: to - 0.08 });
        pause = { from: stop, to };
      } else pins.push(...a.steps.map((st, n): Pin => ({ src: t0(st), at: from + 0.22 + (n * (need - 0.3)) / a.steps.length })));
      const both = unionRect([a.area, r.result]), framing = i === 0 && r.asks.length === 1 ? first : both[3] < 230 || f.wide ? f.shared(both, { like: first }) : f.shared(a.area, { pad: 16, like: first });
      if (lastAsk && !pause && r.trial.last.action === 'type' && r.lands - r.first > 0.04) {
        // A page that answers with every keystroke answers a half-typed number too. Nobody asked that: with the result in the
        // picture the shot stops before it, and otherwise the typing is seen to its end.
        const box = framing.box ?? b.layout.picture, seen = r.result[1] < framing.view[1] + (framing.view[2] * box[3]) / box[2] / 2 - 4;
        pins.push(seen ? { src: Math.max(pins.at(-1)!.src, r.first - 0.04), at: to - 1 / 30 } : { src: r.lands + 0.02, at: to - 0.24 });
      }
      const until = lastAsk ? r.lands : t0(r.asks[k + 1].steps[0]) - 0.05;
      pins.push({ src: Math.max(until, pins.at(-1)!.src), at: to });
      segs.push({ kind: 'ask', round: r, index: i, from, to, pins, framing, text, pause, spoken: said ? a.id : undefined, evidenceId: evidenceOf(j.idea, i ? 'turn' : 'attempt') });
      at = to;
    }
    const said = `answer${i}`, to = nextBeat(j, at + Math.max(end ? (j.length === 'loop' ? 1.5 : 1.9) : 1.35, voice.spoken ? voice.sec(said) + 0.4 : 0), 0.5);
    segs.push({ kind: 'answer', round: r, index: i, from: at, to, pins: [{ src: r.lands, at }, { src: Math.max(r.lands + 0.02, r.rest), at: to }], framing: f.close(r.answer, { pad: 22, panel: true }), text: voice.text(said), spoken: voice.spoken ? said : undefined, evidenceId: (end ? evidenceOf(j.idea, 'payoff') : evidenceOf(j.idea, 'proof')) ?? evidenceOf(j.idea, 'payoff') });
    at = to;
  }

  const look = { matte: f.foot } as const, bodyEnd = at, film = opener.film, named = (g: Segment) => (g.kind === 'ask' ? (g.index ? 'The change' : 'What goes in') : g.round === lastR ? 'The answer' : 'An answer');
  if (take) {
    const keys: { t: number; view: Vec3 }[] = [{ t: 0, view: first.view }], move = Math.min(0.7, j.recipe.look.motion.camera), pins: Pin[] = [];
    segs.forEach((g, i) => {
      const go = Math.max(0, g.from - handoff - (g.kind === 'answer' ? move * 0.35 : 0));
      if (i) keys.push({ t: Math.max(keys.at(-1)!.t, go), view: keys.at(-1)!.view }, { t: go + move, view: g.framing.view });
      g.pins.forEach((p) => { if (!pins.length || p.at > pins.at(-1)!.at + 1e-6) pins.push({ src: Math.max(p.src, pins.at(-1)?.src ?? 0), at: p.at }); });
    });
    b.captureClip(film.id, { ...look, at: handoff, box: first.box, viewKeys: keys.map((k) => ({ ...k, ease: j.recipe.look.motion.ease })), transition: null, beat: 'One take', evidenceId: evidenceOf(j.idea, 'payoff'), spans: playPins(film, pins) });
  } else for (const g of segs) b.captureClip(g.round.film.id, { ...look, at: g.from, box: g.framing.box, view: g.framing.view, drift: g.kind === 'answer' ? 0.035 : 0.02, transition: g.kind === 'answer' && g.round === lastR ? flourish(j, true) : null, ...(g.kind === 'answer' ? { pointer: { style: 'none' as const } } : {}), beat: named(g), evidenceId: g.evidenceId, spans: playPins(g.round.film, g.pins, g.kind === 'answer') });

  segs.forEach((g, i) => {
    b.beat(named(g), g.from);
    if (g.kind === 'ask') {
      // The question stays up while its answer appears: that is how the two are connected. A close-up that fills the frame has no room for it.
      const next = segs[i + 1], until = next?.kind === 'answer' && (take || !f.bleed) ? next.to : g.to, words = g.pause ? `${g.text} ${voice.text('pause')}` : g.text;
      if (j.shape === 'howto') numbered(j, b, 1 + segs.slice(0, i).filter((x) => x.kind === 'ask').length, g.text, g.from, until, g.framing); else headline(j, b, words, g.framing, { at: g.from, to: until });
      if (g.pause) for (let t = g.pause.from; t < g.pause.to - 0.05; t += j.beat) b.sfx('tick', { at: t, gain: 4 });
      if (g.spoken) voice.say(b, g.spoken, g.from + 0.08);
      return;
    }
    if (g.round === lastR) { b.payoff({ at: g.from + 0.08 + (take ? 0.25 : 0), text: j.idea.payoff, evidenceId: evidenceOf(j.idea, 'payoff') }); b.accent('reveal', g.from); j.covers.push({ at: g.from + 0.5, label: 'The answer' }); } else b.sfx('pop', { at: g.from, gain: 1 });
    if (g.spoken) voice.say(b, g.spoken, g.from + 0.16);
  });
  const turn = segs.find((g) => g.kind === 'answer' && g.round === lastR)!, pauses = segs.flatMap((g) => (g.pause ? [g.pause] : []));
  j.quiet.push(...(pauses.length ? pauses : [{ from: Math.max(handoff, turn.from - 0.7), to: turn.from }]));

  // A loop runs straight back to its first picture.
  const wash = take ? 0.4 : 0, back = () => { b.captureClip(film.id, { ...look, at: b.now, spans: rewind([lastR.rest, ...main.slice(0, -1).map((r) => r.rest).reverse(), start], wash), box: first.box, view: f.outset(first), sounds: false, pointer: { style: 'none' }, transition: null, beat: 'Back to the start' }); b.sfx('whoosh', { at: b.now - wash * 0.5, dur: 0.5, gain: -7 }); };
  if (j.length === 'loop') back();
  else {
    // The whole outcome once more, with what was asked, and one last line.
    const area = unionRect([lastR.asks.at(-1)!.area, lastR.answer]), shown = area[3] < f.roomFor(area) ? area : lastR.answer, top = await wholeRowAbove(j.ctx.projectDir, film, lastR.rest, shown, 34), fin = take ? turn.framing : f.shared([shown[0], top, shown[2], shown[1] + shown[3] - top], { pad: 6 }), need = closingSec(j);
    b.captureClip(film.id, { ...look, at: bodyEnd, spans: held(lastR.rest, bodyEnd, bodyEnd + need), box: take ? first.box : fin.box, view: fin.view, sounds: false, pointer: { style: 'none' }, transition: null, beat: 'Last line', evidenceId: evidenceOf(j.idea, 'payoff') });
    b.beat('Last line', bodyEnd);
    voice.say(b, 'button', bodyEnd + 0.12);
    if (wash) back();
    signOff(j, bodyEnd, b.endOnBar(take ? 0.5 : 1) - wash, fin);
  }
  const order = leading(j, ids, { result: ['answer'], reveal: ['flip', 'answer'], question: ['ask'], challenge: ['guess'], recognition: ['ask'] }), n = main.length;
  return {
    handoff, openings: order.map((id) => opening(j, main, first, start, id, lineId(id, ids.indexOf(id)))),
    shots: take ? 'One camera that walks from the field to the answer and back.' : `Cuts between what goes in and what comes out, ${n > 1 ? `${n} times with one change each` : 'once'}. Every answer fills the frame.`,
    sound: pauses.length ? 'Real keystrokes, then three beats of ticking while the viewer guesses.' : 'Real keystrokes and taps, with the music down just before the last answer.',
    text: 'What goes in is spelled out next to the field. The answer is left to the page itself.',
    loops: take,
    ending: take ? 'The page runs back to its empty state, which is the first picture again.' : `“${voice.text('button')}” with the question and its answer in one picture.`,
  };
}

// ───────────────────────────── openings ─────────────────────────────

const HYPOTHESIS: Record<OpeningId, [string, string]> = {
  ask: ['The question', 'People who have this question should stay for the answer longer than people who are shown a tool.'],
  answer: ['The answer first', 'Showing the result at once should raise early watch time if people care how it came about.'],
  guess: ['A guess first', 'Viewers who commit to a guess should stay to check it, which shows as a flatter curve up to the answer.'],
  flip: ['Two answers', 'Two different answers side by side should stop more people than one question on its own.'],
};
function opening(j: Job, rounds: Round[], first: Framing, start: number, id: OpeningId, said: string): OpeningSpec {
  const c = rounds[0].film, [label, hypothesis] = HYPOTHESIS[id], { f } = j, last = rounds.at(-1)!, off = { matte: f.foot, sounds: false, transition: null } as const;
  return {
    label, hypothesis,
    build: (b: CutBuilder, sec: number) => {
      f.paint(b, sec);
      const back = 0.36, cut = sec - back - 0.36, states = [last.rest, ...rounds.slice(0, -1).map((r) => r.rest).reverse(), start];
      const home = () => { b.captureClip(c.id, { ...off, at: cut, spans: rewind(states, back), box: first.box, view: first.view, pointer: { style: 'none' }, beat: 'Back to the start' }); b.captureClip(c.id, { ...off, spans: held(start, b.now, sec), box: first.box, view: first.view, beat: 'Before anything is typed' }); b.sfx('whoosh', { at: cut + back * 0.6, dur: 0.5, gain: -6 }); };
      // Where words stand on the page's own ground, the answer is framed below them; close up they would cover it.
      const answers = (r: Rect): Framing => (f.bleed && !f.wide ? f.shared(r, { pad: 16 }) : f.close(r, { pad: 22, panel: true }));
      if (id === 'answer') { const target = answers(last.answer); b.captureClip(c.id, { ...off, at: 0, spans: held(last.rest, 0, cut), box: target.box, viewKeys: f.arrive(target, cut, 1.35), pointer: { style: 'none' }, beat: 'The answer' }); home(); }
      else if (id === 'flip') {
        // Every answer in turn, on the beat: same place, same framing, different words.
        const target = answers(unionRect(rounds.map((r) => r.answer))), n = j.shape === 'outcome' ? rounds.length : Math.max(rounds.length, Math.floor(cut / 0.7)), at = (k: number) => (k * cut) / n;
        for (let k = 0; k < n; k++) { b.captureClip(c.id, { ...off, at: at(k), spans: held(rounds[k % rounds.length].rest, at(k), at(k + 1)), box: target.box, ...(k ? { view: target.view } : { viewKeys: f.arrive(target, at(1)) }), pointer: { style: 'none' }, beat: 'One answer, then another' }); if (k) b.sfx('tick', { at: at(k), gain: 3 }); }
        home();
      } else b.captureClip(c.id, { ...off, at: 0, spans: held(start, 0, sec), box: first.box, viewKeys: f.arrive(first, sec), beat: label });
      headline(j, b, j.voice.text(said), first, { at: 0, to: sec });
      j.voice.say(b, said, 0.05);
    },
  };
}
