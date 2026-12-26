/**
 * Cuts about choosing until something is left. The taps are the rhythm, the count is the score, and everything leads to the
 * last tap. A race follows the choices from the first one; a turn starts one tap before the end and takes it back again.
 */
import type { CaptureClip, Rect, Vec3 } from '@cut/core';
import { readingSec, unionRect, type CutBuilder, type OpeningSpec } from '@cut/director';
import { restUntil, stepTime } from '../story/demo.ts';
import { called, narrowingOf, type Narrowing, type Shape } from '../story/shapes.ts';
import { Many, allOf, many, oneOf, say } from '../story/say.ts';
import type { Framing } from './frame.ts';
import { breath, counted, counter, credit, endOf, evidenceOf, headline, line, nextBeat, tapSound, type Job, type Laid } from './job.ts';
import { headlineOf } from './look.ts';
import { playPins, rewind, tapBeats, type Pin } from './time.ts';
import type { Said } from './voice.ts';

interface Tap { id: string; name: string; t0: number; shown: number; rest: number; point: [number, number]; rect: Rect; left: number }
interface Scene extends Narrowing {
  taps: Tap[];
  /** Film seconds: just before the first choice, and with the result at rest. */
  start: number; done: number;
  off: Pick<Tap, 't0' | 'shown' | 'rest'> | null; on: Pick<Tap, 't0' | 'shown' | 'rest'> | null;
  /** Page rectangles: the choices with the things they rule out, the area that states the result, and the words of the answer itself. */
  board: Rect; stated: Rect | null; answer: Rect;
}

async function readScene(j: Job): Promise<Scene> {
  const s = j.shown!, n = narrowingOf(s)!, c = j.cam.capture, at = (id: string, sec: number) => j.b.anchorRect(c.id, id, sec);
  const taps = n.steps.map((st): Tap => {
    const t = stepTime(c, st.id), e = c.events.find((x) => x.stepId === st.id && x.point), own = c.anchors.find((a) => a.id.startsWith('control-') && a.label === st.name);
    const rect: Rect = e?.rect ?? (own ? at(own.id, t.t0) : null) ?? [0, 0, c.viewport.width, 40];
    return { id: st.id, name: st.name, t0: t.t0, shown: t.shown, rest: restUntil(c, st.id), rect, point: e?.point ?? [rect[0] + rect[2] / 2, rect[1] + rect[3] / 2], left: st.left! };
  });
  const again = (suffix: string) => { const id = `${n.last.id}${suffix}`, t = stepTime(c, id); return c.events.some((e) => e.stepId === id) ? { t0: t.t0, shown: t.shown, rest: restUntil(c, id) } : null; };
  const done = taps.at(-1)!.rest, options = at('options', done), stated = at('result', done);
  const answers = c.anchors.filter((a) => /^answer(-\d+)?$/.test(a.id)).flatMap((a) => { const r = at(a.id, done); return r ? [r] : []; });
  const board = unionRect([...taps.map((t) => t.rect), ...(options ? [options] : [])]), words = stated ? await headlineOf(j.ctx.projectDir, c, done, stated) : null;
  // Where the page answers in colour alone, the surviving options are the answer.
  return { ...n, taps, start: Math.max(0, taps[0].t0 - 0.04), done, off: again('-off'), on: again('-on'), board, stated, answer: words ?? (answers.length ? unionRect(answers) : stated ?? options ?? board) };
}
/** The part of a wide row that names it, with the place the finger lands. */
const named = (t: Tap): Rect => (t.rect[2] <= 230 ? t.rect : [t.rect[0], t.rect[1], Math.min(t.rect[2], Math.max(150, t.point[0] - t.rect[0] + 34)), t.rect[3]]);

// ───────────────────────────── lines ─────────────────────────────

/** Splits "One. Feb 6–7." so the count lands on the change and the names on the close-up. */
const parts = (payoff: string): [string, string] => { const m = /^([\p{L}\d-]+[.])\s+(.+)$/su.exec(payoff); return m ? [m[1], m[2]] : [payoff, '']; };
type OpeningId = 'dare' | 'plan' | 'answer' | 'last' | 'everyone';
/** Three ways in. The first one carries the idea's own line. */
const openingsFor = (shape: Shape): OpeningId[] => (shape === 'lastone' || shape === 'sides' ? ['last', 'everyone', 'answer'] : shape === 'outcome' ? ['answer', 'dare', 'plan'] : shape === 'predicament' ? ['plan', 'dare', 'answer'] : ['dare', 'answer', 'plan']);
const lineId = (id: OpeningId, i: number) => (i ? `o:${id}` : 'o:own');

export function narrowLines(j: Pick<Job, 'idea' | 'shown' | 'shape'>): Said[] {
  const n = narrowingOf(j.shown!)!, { idea } = j, [count, names] = parts(line(idea, 'payoff')), who = many(n.inputs.used, n.inputs, ['choice', 'choices']), last = called(n.last.name, n.people), one = oneOf(n.options);
  const others = n.steps.slice(0, -1).map((s) => s.name), listed = n.people && others.length <= 6 && others.every((x) => !/\s/.test(x));
  const openings: Record<OpeningId, string> = {
    dare: `${Many(n.inputs.used, n.inputs, ['choice', 'choices'])}. ${Many(n.of, n.options)}. Does even one work?`,
    plan: n.people ? `When you're the one planning for ${who}.` : 'When every choice rules something out.',
    answer: n.left === 0 ? `Not one of ${many(n.of, n.options)} works for ${who}.` : n.left === 1 ? `The only ${one} that works for ${who}.` : `Only ${say(n.left)} of ${many(n.of, n.options)} work for ${who}.`,
    last: `${Many(n.prev, n.options)} left. Then ${last}.`,
    everyone: n.people ? `Every group has ${/^[aeiou]/i.test(n.last.name) ? 'an' : 'a'} ${n.last.name}.` : 'It is always the last condition.',
  };
  return [
    { id: 'run', text: listed ? `${others.join(', ')}.` : '' }, { id: 'left', text: j.shape === 'outcome' ? '' : line(idea, 'attempt') }, { id: 'turn', text: line(idea, 'turn') || `Then ${last}.` },
    { id: 'count', text: count }, { id: 'names', text: names }, { id: 'why', text: line(idea, 'why') }, { id: 'button', text: line(idea, 'button') }, { id: 'without', text: line(idea, 'problem') },
    ...idea.beats.filter((b) => b.role === 'step').map((b, i) => ({ id: `step${i + 1}`, text: b.line })),
    ...openingsFor(j.shape).map((id, i) => ({ id: lineId(id, i), text: i ? openings[id] : idea.hook })),
  ].filter((l) => l.text.trim());
}

// ───────────────────────────── the body ─────────────────────────────

export async function directNarrow(j: Job): Promise<Laid> {
  const s = await readScene(j), { b, f, voice } = j, wide = f.shared(s.board), c = j.cam.capture, late = j.shape === 'lastone' || j.shape === 'sides';
  if (wide.box) f.pageSplit = wide.box[1] + wide.box[3];
  s.taps.slice(0, -1).forEach((t, i) => counted(j, `After ${s.taps.slice(0, i + 1).map((x) => x.name).join(', ')}, ${t.left} ${t.left === 1 ? `${oneOf(s.options)} is` : `${allOf(s.options)} are`} left.`, c.id, t.t0, t.rest));
  const ids = openingsFor(j.shape), needs = ids.map((id, i) => Math.max(voice.spoken ? voice.sec(lineId(id, i)) + 0.3 : 0, readingSec(voice.text(lineId(id, i))) * 0.85));
  const handoff = nextBeat(j, Math.max(1.9, ...needs));
  b.openingUntil(handoff);
  if (late) turnBody(j, s, wide, handoff); else raceBody(j, s, wide, handoff);
  return { handoff, openings: ids.map((id, i) => opening(j, s, wide, id, lineId(id, i), late)) };
}

const X = (j: Job, t: Tap) => t.point[0] / j.cam.capture.viewport.width;

/** Every choice from the first, then the last one on its own. */
function raceBody(j: Job, s: Scene, wide: Framing, handoff: number): void {
  const { b, voice } = j, id = j.cam.capture.id, before = s.taps.slice(0, -1), last = s.taps.at(-1)!, prev = before.at(-1)!, named_ = voice.spoken && !!voice.words('run');
  const calm = j.recipe.pace !== 'quick';
  // The run. Spoken names need a full beat each; without them the taps can go twice as fast.
  const gaps = tapBeats(before.length, named_ ? before.length : Math.max(2.5, before.length * (calm ? 0.75 : 0.6))), at = [handoff];
  for (const g of gaps) at.push(at.at(-1)! + g * j.beat);
  const runEnd = at.at(-1)! + Math.max(0.45, prev.shown - prev.t0 + 0.3);
  const leftAt = runEnd - 0.05, leftEnd = voice.has('left') ? voice.spoken ? voice.say(b, 'left', leftAt, { silent: true }) : leftAt + 0.9 : leftAt + 0.35;
  const turnFrom = nextBeat(j, leftEnd + 0.12, 0.5);
  const run = b.captureClip(id, {
    at: handoff, box: wide.box, view: wide.view, matte: j.f.ground, sounds: false, beat: 'The choices', evidenceId: evidenceOf(j.idea, 'attempt'), transition: null,
    spans: playPins(j.cam.capture, [...before.map((t, i): Pin => ({ src: t.t0, at: at[i] - handoff })), { src: prev.rest, at: turnFrom - handoff }]),
  });
  before.forEach((t, i) => { tapSound(j, b, at[i], i, { x: X(j, t) }); if (named_) voice.sayWord(b, 'run', i, Math.max(0, at[i] - 0.06)); });
  const label = `${allOf(s.options)} left`;
  counter(j, b, [{ at: handoff, n: s.of }, ...before.map((t, i) => ({ at: b.timeOf(run, t.shown) ?? at[i] + 0.13, n: t.left })).filter((v, i, a) => v.n !== (i ? a[i - 1].n : s.of))], turnFrom, label, wide);
  b.beat('The choices', handoff);
  const paid = turnAndAnswer(j, s, wide, turnFrom);
  breath(j, [{ from: leftAt, to: paid.tap }]);
  ending(j, s, wide, paid.next);
}

/** The deciding tap close up, its consequence across the whole board, then the answer as large as it gets. */
function turnAndAnswer(j: Job, s: Scene, wide: Framing, from: number): { tap: number; next: number; close: CaptureClip } {
  const { b, f, voice } = j, id = j.cam.capture.id, c = j.cam.capture, last = s.taps.at(-1)!, prev = s.taps.at(-2)!, near = f.close(named(last), { pad: 34 });
  const lead = Math.max(0.1, last.t0 - prev.rest), saidAt = from + 0.12;
  const heard = voice.spoken ? saidAt + voice.sec('turn') + 0.1 : from + 0.95;
  const tap = nextBeat(j, Math.max(heard, from + 0.85));
  // The finger is seen landing, then the cut goes wide on the change it causes.
  const press = tap + 0.13;
  b.captureClip(id, { at: from, box: near.box, view: near.view, drift: 0.05, matte: j.f.ground, sounds: false, highlights: [{ rect: last.rect, style: 'spotlight', from: 0, pad: 5 }], beat: 'The last one', evidenceId: evidenceOf(j.idea, 'turn'), transition: null, spans: playPins(c, [{ src: last.t0 - lead * 0.5, at: 0 }, { src: last.t0, at: tap - from }, { src: last.t0 + 0.1, at: press - from }]) });
  b.beat('The last one', from);
  voice.say(b, 'turn', saidAt, { silent: true });
  headline(j, b, voice.text('turn'), near, { at: from, to: press, lines: 2 });
  tapSound(j, b, tap, s.taps.length - 1, { last: true, x: X(j, last) });
  const closeAt = nextBeat(j, press + (j.recipe.pace === 'quick' ? 0.95 : 1.25));
  const all = b.captureClip(id, { at: press, box: wide.box, view: wide.view, drift: 0.03, matte: j.f.ground, sounds: false, beat: 'What changes', evidenceId: evidenceOf(j.idea, 'payoff'), transition: null, spans: playPins(c, [{ src: last.t0 + 0.1, at: 0 }, { src: s.done, at: closeAt - press }]) });
  const shown = b.timeOf(all, last.shown) ?? press + 0.05;
  counter(j, b, [{ at: shown, n: s.left }], closeAt, s.left === 1 ? `${oneOf(s.options)} left` : `${allOf(s.options)} left`, wide);
  if (s.left) b.accent('reveal', shown); else b.sfx('error', { at: shown, gain: -3 });
  const countEnd = voice.say(b, 'count', shown + 0.12, { silent: true });
  // The answer.
  const target = f.close(s.answer, { pad: 22 }), at = Math.max(closeAt, voice.spoken ? countEnd - 0.05 : 0);
  const namesAt = at + 0.14, need = voice.has('names') ? (voice.spoken ? voice.sec('names') : 1.2) : 0.6;
  const next = nextBeat(j, namesAt + Math.max(need + 0.3, 1.5), 0.5);
  const close = b.captureClip(id, { at: closeAt, from: s.done - 0.05, to: s.done, dur: 0.1, hold: next - closeAt - 0.1, box: target.box, view: target.view, drift: 0.035, matte: j.f.ground, sounds: false, pointer: { style: 'none' }, beat: 'The answer', evidenceId: evidenceOf(j.idea, 'payoff'), transition: 'accent' });
  b.payoff({ at: closeAt + 0.1, text: j.idea.payoff, evidenceId: evidenceOf(j.idea, 'payoff') });
  b.beat('The answer', closeAt);
  j.covers.push({ at: closeAt + 0.5, label: 'The answer' });
  // The page already shows it at full size; saying it is enough.
  if (voice.spoken && voice.has('names')) voice.say(b, 'names', namesAt, { silent: true });
  return { tap, next, close };
}

/** Why it came out this way when the film shows it, then a last line over the answer. */
function ending(j: Job, s: Scene, wide: Framing, from: number): void {
  const { b, f, voice } = j, c = j.cam.capture, id = c.id;
  let at = from;
  if (voice.has('why') && s.off) {
    const why = Math.max(voice.sec('why') + 0.35, 1.6), to = nextBeat(j, at + why), tap = nextBeat(j, at + 0.3, 0.5);
    b.captureClip(id, { at, box: wide.box, view: wide.view, matte: j.f.ground, sounds: false, beat: 'Without it', evidenceId: evidenceOf(j.idea, 'why'), transition: null, spans: playPins(c, [{ src: s.off.t0 - 0.2, at: 0 }, { src: s.off.t0, at: tap - at }, { src: s.off.rest, at: to - at }]) });
    tapSound(j, b, tap, 0);
    voice.say(b, 'why', Math.min(tap + 0.1, at + 0.35), { y: wide.captionY, to: voice.spoken ? undefined : to });
    at = to;
  }
  const need = Math.max(voice.spoken ? voice.sec('button') : 0, readingSec(voice.text('button')) * 0.85) + 0.7;
  b.captureClip(id, { at, from: s.done - 0.05, to: s.done, dur: 0.1, hold: need, box: wide.box, view: wide.view, matte: f.ground, sounds: false, pointer: { style: 'none' }, beat: 'Last line', evidenceId: evidenceOf(j.idea, 'payoff'), transition: null });
  b.beat('Last line', at);
  voice.say(b, 'button', at + 0.12, { silent: true });
  const end = b.endOnBar(1.3);
  if (voice.has('button')) headline(j, b, voice.text('button'), wide, { at: at + 0.05, to: end, lines: 2, v: 0 });
  credit(j, b, at + 0.5, end, wide.words[1] + wide.words[3] - 50 * b.layout.k);
}

/** One tap decides it; then the same tap is taken back, so anyone can see it was that one. */
function turnBody(j: Job, s: Scene, wide: Framing, handoff: number): void {
  const { b, voice } = j, paid = turnAndAnswer(j, s, wide, handoff);
  breath(j, [{ from: handoff - 0.2, to: paid.tap }]);
  void paid; void voice; void endOf; void b;
  ending(j, s, wide, paid.next);
}

// ───────────────────────────── openings ─────────────────────────────

const HYPOTHESIS: Record<OpeningId, [string, string]> = {
  dare: ['The odds', 'A visible constraint and an open question should keep more people past three seconds than the answer does.'],
  plan: ['The one who plans', 'Naming the person who always ends up planning should earn more sends than a picture of the problem.'],
  answer: ['The answer first', 'Showing the result at once should raise early watch time if people care how it came about.'],
  last: ['One tap before the end', 'Starting right before the turn should lose fewer viewers in the first two seconds than starting from the beginning.'],
  everyone: ['Everybody knows one', 'A line people can say about their own group should earn more sends than one about the page.'],
};
/** Every opening ends on the same picture: the board as the body picks it up, a moment before the next tap. */
function opening(j: Job, s: Scene, wide: Framing, id: OpeningId, said: string, late: boolean): OpeningSpec {
  const c = j.cam.capture, ready = late ? s.taps.at(-2)!.rest : s.start, [label, hypothesis] = HYPOTHESIS[id];
  return {
    label, hypothesis,
    build: (b, sec) => {
      j.f.paint(b, sec);
      const text = j.voice.text(said), base = { matte: j.f.ground, sounds: false, transition: null } as const;
      if (id === 'answer') {
        const target = j.f.close(s.answer, { pad: 22 }), back = Math.min(0.5, 0.09 * s.taps.length), cut = sec - back - 0.42;
        b.captureClip(c.id, { ...base, at: 0, from: s.done - 0.05, to: s.done, dur: 0.1, hold: cut - 0.1, box: target.box, view: target.view, drift: 0.05, pointer: { style: 'none' }, beat: 'The answer' });
        const states = late ? [s.done, ready] : [s.done, ...s.taps.slice(0, -1).map((t) => t.rest).reverse(), ready];
        b.captureClip(c.id, { ...base, spans: [...rewind(states, back), { from: ready, to: ready, dur: sec - cut - back }], box: wide.box, view: wide.view, beat: 'Back to the start' });
        b.sfx('whoosh', { at: cut + back * 0.6, dur: 0.5, gain: -6 });
        headline(j, b, text, wide, { at: 0, to: sec });
      } else {
        const tight = id === 'plan' || id === 'everyone', near = tight ? j.f.shared(id === 'everyone' ? named(s.taps.at(-1)!) : unionRect(s.taps.map(named)), { pad: 18 }) : wide, cut = sec - 0.55;
        const push: Vec3 = [near.view[0], near.view[1], near.view[2] * 0.955], eased = j.recipe.look.motion.ease;
        b.captureClip(c.id, { ...base, at: 0, from: ready, to: ready + 0.001, dur: 0.05, hold: sec - 0.05, box: wide.box, viewKeys: tight ? [{ t: 0, view: near.view, ease: 'linear' }, { t: cut, view: push, ease: eased }, { t: sec - 0.06, view: wide.view }] : [{ t: 0, view: [wide.view[0], wide.view[1], wide.view[2] * 1.05], ease: 'linear' }, { t: sec, view: wide.view }], beat: label });
        headline(j, b, text, wide, { at: 0, to: sec });
      }
      j.voice.say(b, said, 0.05, { silent: true });
    },
  };
}
export type { CutBuilder };
