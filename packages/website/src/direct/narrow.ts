/**
 * Cuts about choosing until something is left. The taps are the rhythm, the count is the score, and everything leads to the
 * last tap. How that is covered depends on the destination: quick cuts and a finger you follow, one unbroken camera move,
 * numbered steps, or two results next to each other.
 */
import type { CaptureClip, Rect, Vec3 } from '@cut/core';
import { readingSec, unionRect, type CutBuilder, type OpeningSpec, type ViewKey } from '@cut/director';
import { restUntil, stepTime } from '../story/demo.ts';
import { called, narrowingOf, narrowingStories, resultLine, type Narrowing, type Shape } from '../story/shapes.ts';
import { Many, aOr, allOf, many, oneOf, say } from '../story/say.ts';
import { Framer, type Cam, type Framing } from './frame.ts';
import { beats, closingSec, counted, counter, evidenceOf, flourish, headline, leading, line, nextBeat, numbered, readable, signOff, tapSound, type Job, type Laid } from './job.ts';
import { headlineOf, typeIn, wholeRowAbove } from './look.ts';
import { held, playPins, rewind, tapBeats, type Pin } from './time.ts';
import type { Said } from './voice.ts';

interface Moment { t0: number; shown: number; rest: number }
interface Tap extends Moment { id: string; name: string; point: [number, number]; rect: Rect; left: number }
/** One film of the demonstration, measured. The other angle gets its own. */
interface Scene extends Narrowing {
  cam: Cam; f: Framer; taps: Tap[];
  /** Film seconds: just before the first choice, everything but the last one chosen, and the result at rest. */
  start: number; ready: number; done: number;
  off: Moment | null; on: Moment | null;
  /** Page rectangles: the choices with the things they rule out, the area that states the result, and the words of the answer. */
  board: Rect; stated: Rect | null; answer: Rect; answers: Rect[]; /** What the result area says a moment before the last choice. */ waiting: Rect | null;
  /** The page states the result and names what is left. Where it only counts, or answers in colour alone, our own type has to name it. */ tells: boolean;
  /** The answer with whole rows of the page above it. */ context: Rect;
  /** A one-line result is small on its own: the line together with the option it talks about, or with the options that are gone, when they fit one picture. */ pair: Rect | null;
}
const plain = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

async function readScene(j: Job, cam: Cam, f: Framer): Promise<Scene> {
  const s = j.shown!, n = narrowingOf(s)!, c = cam.capture, at = (id: string, sec: number) => j.b.anchorRect(c.id, id, sec);
  const taps = n.steps.map((st): Tap => {
    const t = stepTime(c, st.id), e = c.events.find((x) => x.stepId === st.id && x.point), own = c.anchors.find((a) => a.id.startsWith('control-') && a.label === st.name);
    const rect: Rect = e?.rect ?? (own ? at(own.id, t.t0) : null) ?? [0, 0, c.viewport.width, 40];
    return { id: st.id, name: st.name, t0: t.t0, shown: t.shown, rest: restUntil(c, st.id), rect, point: e?.point ?? [rect[0] + rect[2] / 2, rect[1] + rect[3] / 2], left: st.left! };
  });
  const again = (suffix: string): Moment | null => { const id = `${n.last.id}${suffix}`, t = stepTime(c, id); return c.events.some((e) => e.stepId === id) ? { t0: t.t0, shown: t.shown, rest: restUntil(c, id) } : null; };
  const done = taps.at(-1)!.rest, options = at('options', done), stated = at('result', done);
  const answers = c.anchors.filter((a) => /^answer(-\d+)?$/.test(a.id)).flatMap((a) => { const r = at(a.id, done); return r ? [r] : []; });
  const ready = taps.at(-2)!.rest, said = at('result', ready), waiting = said && (await typeIn(j.ctx.projectDir, c, ready, said));
  const board = unionRect([...taps.map((t) => t.rect), ...(options ? [options] : [])]), big = stated ? await headlineOf(j.ctx.projectDir, c, done, stated) : null, type = stated ? await typeIn(j.ctx.projectDir, c, done, stated) : null;
  // The line above or below the big one comes along when it fits; a wide paragraph does not.
  const words = big && type && type[2] <= big[2] * 1.6 && type[3] <= big[3] * 4 ? type : big;
  // Where the page answers in colour alone, the surviving options are the answer.
  const says = plain(n.last.said), tells = !!stated && (!n.left || !!j.shown!.facts.outcome.names.length && j.shown!.facts.outcome.names.every((x) => says.includes(plain(x))));
  const answer = words ?? (answers.length ? unionRect(answers) : stated ?? options ?? board);
  const room = f.roomFor(board), small = stated && answer[3] < room * 0.12, from = small && !answers.length ? await wholeRowAbove(j.ctx.projectDir, c, done, stated, 180) : 0;
  const both: Rect | null = !small ? null : answers.length ? unionRect([...answers, stated]) : [stated[0], from, stated[2], stated[1] + stated[3] - from];
  const top = await wholeRowAbove(j.ctx.projectDir, c, done, answer, 90), context: Rect = [answer[0], top, answer[2], answer[1] + answer[3] - top];
  return { ...n, cam, f, taps, tells, context, pair: both && both[3] + 10 < room ? both : null, start: Math.max(0, taps[0].t0 - 0.04), ready, done, off: again('-off'), on: again('-on'), board, stated, waiting, answers, answer };
}
/** The part of a wide row that names it, with the place the finger lands. */
const named = (t: Tap): Rect => (t.rect[2] <= 230 ? t.rect : [t.rect[0], t.rect[1], Math.min(t.rect[2], Math.max(150, t.point[0] - t.rect[0] + 34)), t.rect[3]]);
/** Choices with everything that stands in the same rows: a list gives the rows themselves, chips give the whole line of them. */
const rowsOf = (s: Scene, taps: Tap[]): Rect => { const r = unionRect(taps.map(named)); return unionRect(s.taps.map(named).filter((t) => t[1] < r[1] + r[3] - 4 && t[1] + t[3] > r[1] + 4)); };
/** Those rows close up, and wide enough that the result below them is not cut off mid-word when it nearly fits. */
function nearRows(s: Scene, taps: Tap[], like: Framing): Framing {
  return s.f.shared(withResult(s, rowsOf(s, taps)), { pad: 6, like });
}
function withResult(s: Scene, [x, y, w, h]: Rect): Rect {
  const below = s.waiting && s.waiting[1] > y ? s.waiting : null, x0 = Math.min(x, below?.[0] ?? x), x1 = Math.max(x + w, below ? below[0] + below[2] + 6 : 0);
  return x1 - x0 < 300 ? [x0, y, x1 - x0, h] : [x, y, w, h];
}
/** The lowest part of the board together with the stated result: where the whole outcome fits a phone-safe area. */
function outcomeArea(s: Scene, height: number): Rect {
  const all = s.stated ? unionRect([s.board, s.stated]) : s.board, bottom = all[1] + all[3], h = Math.min(all[3], height);
  if (!s.stated || s.stated[1] < s.board[1]) return [all[0], all[1], all[2], h];
  // Begin on a whole row instead of slicing one.
  const starts = [...s.taps.map((t) => t.rect[1]), ...s.answers.map((r) => r[1])].map((y) => y + 7).filter((y) => y >= bottom - h && y < s.stated![1]), top = starts.length ? Math.min(...starts) : bottom - h;
  return [all[0], top, all[2], bottom - top];
}
/** What was chosen and what came of it in one picture, below a clear area for words. */
const outcome = (s: Scene): Framing => s.f.shared(outcomeArea(s, s.f.roomFor(s.board)));
/** The payoff as large as it stays sharp. `like` keeps the picture area, for a camera that travels there. */
const onAnswer = (s: Scene, like?: Framing): Framing => (!s.pair || s.f.bleed ? s.f.close(s.answer, { pad: 22, panel: true }) : s.f.shared(s.pair, { pad: 5, like }));
const across = (s: Scene, t: Tap) => t.point[0] / s.cam.capture.viewport.width;

// ───────────────────────────── lines ─────────────────────────────

/** Splits "One. Harbour." so the count lands on the change and the names on the close-up. */
const parts = (payoff: string): [string, string] => { const m = /^([\p{L}\d-]+[.])\s+(.+)$/su.exec(payoff); return m ? [m[1], m[2]] : [payoff, '']; };
type OpeningId = 'how' | 'dare' | 'plan' | 'answer' | 'last' | 'everyone';
/** Three ways in. The first one carries the idea's own line. */
const openingsFor = (shape: Shape, short: boolean): OpeningId[] => (short || shape === 'lastone' || shape === 'sides' ? ['last', 'everyone', 'answer'] : shape === 'outcome' ? ['answer', 'dare', 'plan'] : shape === 'predicament' ? ['plan', 'dare', 'answer'] : shape === 'howto' ? ['how', 'answer', 'plan'] : ['dare', 'answer', 'plan']);
const lineId = (id: OpeningId, i: number) => (i ? `o:${id}` : 'o:own');

export function narrowLines(j: Pick<Job, 'idea' | 'shown' | 'shape' | 'length'>): Said[] {
  const n = narrowingOf(j.shown!)!, { idea, length } = j, who = many(n.inputs.used, n.inputs, ['choice', 'choices']), last = called(n.last.name, n.people), one = oneOf(n.options), back = j.shown!.facts.contrast?.left;
  const others = n.steps.slice(0, -1).map((s) => s.name), listed = n.people && others.length <= 6 && others.every((x) => !/\s/.test(x)), teach = j.shape === 'howto', [count, names] = parts(teach ? resultLine(n) : line(idea, 'payoff')), short = length === 'loop';
  const openings: Record<OpeningId, string> = {
    how: idea.hook,
    dare: `${Many(n.inputs.used, n.inputs, ['choice', 'choices'])}. ${Many(n.of, n.options)}. Does one work?`,
    plan: n.people ? `When you're the one planning for ${who}.` : 'When every choice rules something out.',
    answer: short ? `${n.left ? Many(n.left, n.options) : `No ${one}`} left.` : n.left === 0 ? `${Many(n.of, n.options)}. Not one works.` : n.left === 1 ? `The only ${one} that works for ${who}.` : `${Many(n.of, n.options)}. Only ${say(n.left)} work for ${who}.`,
    last: short ? `Then ${last}.` : `${Many(n.prev, n.options)} left. Then ${last}.`,
    everyone: n.people ? `Every group has ${aOr(n.last.name)}.` : 'It is always the last condition.',
  };
  // A long cut also compares and teaches, in the words those stories would use on their own.
  const kin = (shape: Shape) => narrowingStories(j.shown!).find((d) => d.shape === shape)?.beats ?? [], own = beats(idea, 'step'), steps = own.length ? own : length === 'long' ? kin('howto').filter((b) => b.role === 'step') : [];
  return [
    ...(teach ? [] : [{ id: 'run', text: listed ? `${others.join(', ')}.` : '' }, { id: 'left', text: j.shape === 'outcome' ? '' : line(idea, 'attempt') }, { id: 'turn', text: line(idea, 'turn') || `Then ${last}.` }]),
    { id: 'count', text: count }, { id: 'names', text: names }, { id: 'lesson', text: teach ? line(idea, 'payoff') : '' },
    { id: 'why', text: line(idea, 'why') || (length === 'long' && back !== undefined ? `Take ${last} out, and there ${back === 1 ? 'is' : 'are'} ${say(back)}.` : '') }, { id: 'button', text: line(idea, 'button') },
    { id: 'without', text: line(idea, 'problem') || (length === 'long' ? kin('sides').find((b) => b.role === 'problem')?.line ?? '' : '') }, { id: 'with', text: `With ${last}: ${n.left === 0 ? 'none' : many(n.left, n.options)}.` },
    ...steps.map((b, i) => ({ id: `step${i + 1}`, text: b.line })), ...openingsFor(j.shape, short).map((id, i) => ({ id: lineId(id, i), text: i || (short && id === 'last') ? openings[id] : idea.hook })),
  ].filter((l) => l.text.trim());
}

// ───────────────────────────── the body ─────────────────────────────

/** The picture on which every opening ends and the body begins. */
interface Start { framing: Framing; /** Film second. */ at: number; /** Draws that picture from one second of an opening to another, with an optional move into it. */ hold?(b: CutBuilder, from: number, to: number): void; /** The outcome in the same arrangement, for openings that show it. */ result?(b: CutBuilder, from: number, to: number): void }

export async function directNarrow(j: Job): Promise<Laid> {
  const s = await readScene(j, j.cam, j.f), other = j.second ? await readScene(j, j.second, new Framer(j.b, j.recipe, j.second)) : null, { b, voice, shape } = j;
  const wide = s.f.shared(s.board);
  s.f.settle(wide); other?.f.settle(wide);
  s.taps.slice(0, -1).forEach((t, i) => counted(j, `After ${s.taps.slice(0, i + 1).map((x) => x.name).join(', ')}, ${t.left} ${t.left === 1 ? `${oneOf(s.options)} is` : `${allOf(s.options)} are`} left.`, s.cam.capture.id, t.t0, t.rest));
  counted(j, `${s.taps.length - 1} of ${s.taps.length} ${allOf(s.inputs, 'choices')} are in, one to go.`, s.cam.capture.id, s.ready - 0.1, s.taps.at(-1)!.t0);
  const who = `all ${many(s.inputs.used, s.inputs, ['choice', 'choices'])}`;
  counted(j, s.left ? `${Many(s.left, s.options)} ${s.left === 1 ? 'works' : 'work'} for ${who}${s.names ? `: ${s.names}` : ''}.` : `None of ${many(s.of, s.options)} works for ${who}.`, s.cam.capture.id, s.taps.at(-1)!.t0, s.done, true);

  const loop = j.length === 'loop', long = j.length === 'long', take = loop || (j.recipe.destination === 'reels' && !long && shape !== 'sides' && shape !== 'howto'), late = loop || shape === 'lastone' || shape === 'sides';
  const ids = openingsFor(shape, loop), needs = ids.map((id, i) => Math.max(voice.spoken ? voice.sec(lineId(id, i)) + 0.07 : 0, readable(j, voice.text(lineId(id, i)), true)));
  const handoff = nextBeat(j, Math.max(loop ? 1.2 : 1.7, ...needs), loop || j.beat > 0.8 ? 0.5 : 1);
  const start: Start = shape === 'sides' && !loop ? sidesStart(j, s, handoff) : { framing: take ? nearRows(s, late ? s.taps.slice(-1) : s.taps.slice(0, 2), wide) : wide, at: late ? s.ready : s.start };
  b.openingUntil(handoff);
  if (take) oneTake(j, s, start.framing, wide, handoff, late);
  else {
    let at = handoff;
    if (shape === 'howto') at = steps(j, s, wide, at);
    else if (shape === 'sides') at = sideBySide(j, s, at, true);
    else at = shape === 'lastone' ? turn(j, s, other, wide, at) : race(j, s, other, wide, at);
    if (voice.has('why') && s.off) at = taken(j, s, wide, at);
    if (long) {
      if (shape !== 'sides' && s.off && voice.has('without')) at = sideBySide(j, s, at, false);
      if (shape !== 'howto' && voice.has('step1')) at = steps(j, s, wide, at);
    }
    closing(j, s, at);
  }
  const n = s.taps.length, second = other && !take && j.recipe.destination === 'shorts' && shape !== 'howto' && shape !== 'sides';
  const order = leading(j, ids, { result: ['answer'], reveal: ['answer'], question: ['dare', 'how'], challenge: ['dare', 'last'], recognition: ['plan', 'everyone'] });
  return {
    handoff, openings: order.map((id) => opening(j, s, wide, start, id, lineId(id, ids.indexOf(id)))),
    shots: loop ? `One tap in a single shot: close on it, back for what it changes, then taken back.` : take ? `One unbroken camera move${late ? '' : ` that walks down the ${n} choices with the finger`}, pulls back on the last tap and pushes in on the answer.` : shape === 'howto' ? `Three numbered steps, each with its own crop, then the answer as large as it stays sharp.` : shape === 'sides' ? `Two results next to each other. The second one changes live.` : `${late ? 'Starts one tap before the end' : `${n - 1} taps on the beat with a running count`}, the last one close up${second ? ' from the desktop angle' : ''}, then the whole board and the answer full screen.`,
    sound: `The taps climb in pitch, the last one drops, and the music holds its breath just before it.`,
    text: shape === 'howto' ? 'The steps are the headlines. Nothing covers the page.' : 'Words sit in their own area, and a count shows what is left after every tap. Nothing covers the page.',
    loops: loop || (take && !!s.off && voice.has('why')),
    ending: take && s.off && (loop || voice.has('why')) ? 'The last tap is taken back, which is the first picture again, so a replay runs on.' : `“${voice.text('button')}” over the whole outcome, with the name under it.`,
  };
}
const shotOf = (s: Scene) => ({ matte: s.f.foot, sounds: false, transition: null }) as const;
/** What stands next to the running count. Nothing is called left in a film where nothing is. */
const leftLabel = (s: Scene, n: number) => (s.left === 0 ? `of ${s.of} ${allOf(s.options)}` : `${n === 1 ? oneOf(s.options) : allOf(s.options)} left`);

/** Every choice from the first, then the last one on its own. */
function race(j: Job, s: Scene, other: Scene | null, wide: Framing, handoff: number): number {
  const { b, voice } = j, before = s.taps.slice(0, -1), prev = before.at(-1)!, listed = !!voice.words('run');
  // Spoken names need a full beat each; without them the taps can go faster.
  const at = [handoff];
  for (const g of tapBeats(before.length, listed ? before.length : Math.max(2.5, before.length * (j.recipe.pace === 'quick' ? 0.6 : 0.75)))) at.push(at.at(-1)! + g * j.beat);
  const runEnd = at.at(-1)! + Math.max(0.45, prev.shown - prev.t0 + 0.3), leftAt = runEnd - 0.05;
  const leftEnd = voice.has('left') ? (voice.spoken ? voice.say(b, 'left', leftAt) : leftAt + 0.8) : leftAt + 0.3, turnFrom = nextBeat(j, leftEnd + 0.12, 0.5);
  const run = b.captureClip(s.cam.capture.id, { ...shotOf(s), at: handoff, box: wide.box, view: wide.view, beat: 'The choices', evidenceId: evidenceOf(j.idea, 'attempt'), spans: playPins(s.cam.capture, [...before.map((t, i): Pin => ({ src: t.t0, at: at[i] })), { src: prev.rest, at: turnFrom }]) });
  before.forEach((t, i) => { tapSound(j, b, at[i], i, { x: across(s, t) }); if (listed) voice.sayWord(b, 'run', i, at[i] + 0.06); });
  counter(j, b, countdown(j, s, run, before, at, handoff), turnFrom, leftLabel(s, 2), wide);
  b.beat('The choices', handoff);
  const paid = turnAndAnswer(j, s, other, wide, turnFrom);
  j.quiet.push({ from: leftAt, to: paid.tap });
  return paid.next;
}
/** Values for the running count: the full number first, then one entry each time it really changes. */
function countdown(j: Job, s: Scene, clip: CaptureClip, taps: Tap[], at: number[], from: number): { at: number; n: number }[] {
  const all = [{ at: from, n: s.of }, ...taps.map((t, i) => ({ at: j.b.timeOf(clip, t.shown) ?? at[i] + 0.13, n: t.left }))];
  return all.filter((v, i) => !i || v.n !== all[i - 1].n);
}
/** One tap decides it; then the same tap is taken back, so anyone can see it was that one. */
function turn(j: Job, s: Scene, other: Scene | null, wide: Framing, handoff: number): number {
  const paid = turnAndAnswer(j, s, other, wide, handoff);
  j.quiet.push({ from: Math.max(0.2, handoff - 0.6), to: paid.tap });
  return paid.next;
}

/** The deciding tap close up, its consequence across the whole board, then the answer as large as it gets. */
function turnAndAnswer(j: Job, s: Scene, other: Scene | null, wide: Framing, from: number): { tap: number; next: number } {
  const { b, voice } = j, last = s.taps.at(-1)!, quick = j.recipe.pace === 'quick', saidAt = from + 0.1;
  const tap = nextBeat(j, Math.max(voice.spoken ? saidAt + voice.sec('turn') + 0.08 : from + readable(j, voice.text('turn')) - 0.1, from + 0.8)), press = tap + 0.13;
  // The finger is seen landing, from the second angle when there is one; then the cut goes wide on the change it causes.
  const near = other && j.recipe.destination === 'shorts' ? other : s, tn = near.taps.at(-1)!, clear = near.f.bleed && !near.f.wide, close = near.f.wide ? near.f.shared(named(tn), { pad: 60 }) : clear ? near.f.shared(withResult(near, rowsOf(near, [tn])[2] < 260 ? rowsOf(near, [tn]) : named(tn)), { pad: 6, low: true }) : near.f.close(named(tn), { pad: 34 });
  b.captureClip(near.cam.capture.id, { ...shotOf(near), at: from, box: close.box, view: close.view, drift: 0.05, ...(clear ? {} : { highlights: [{ rect: tn.rect, style: 'spotlight' as const, from: 0, pad: 5 }] }), beat: 'The last one', evidenceId: evidenceOf(j.idea, 'turn'), spans: playPins(near.cam.capture, [{ src: tn.t0 - Math.max(0.05, (tn.t0 - near.ready) * 0.5), at: from }, { src: tn.t0, at: tap }, { src: tn.t0 + 0.1, at: press }]) });
  b.beat('The last one', from);
  voice.say(b, 'turn', saidAt);
  headline(j, b, voice.text('turn'), close, { at: from, to: press, lines: 2, ...(clear ? { v: 1 as const, size: 1.1 } : {}) });
  tapSound(j, b, tap, s.taps.length - 1, { last: true, x: across(near, tn) });

  // The count only changes once the page has reacted, and it has to be readable from then on.
  const reacts = Math.max(0, last.shown - last.t0 - 0.1), closeAt = nextBeat(j, press + Math.max(quick ? 0.95 : 1.25, reacts + readingSec(leftLabel(s, s.left)) + 0.15)), id = s.cam.capture.id;
  const all = b.captureClip(id, { ...shotOf(s), at: press, box: wide.box, view: wide.view, drift: 0.03, beat: 'What changes', evidenceId: evidenceOf(j.idea, 'payoff'), spans: playPins(s.cam.capture, [{ src: last.t0 + 0.1, at: press }, { src: s.done, at: closeAt }], true) });
  const shown = b.timeOf(all, last.shown) ?? press + 0.05;
  counter(j, b, [{ at: shown, n: s.left }], closeAt, leftLabel(s, s.left), wide);
  verdict(j, s, shown);
  voice.say(b, 'count', shown + 0.12);
  const next = nextBeat(j, closeAt + Math.max(voice.spoken ? voice.sec('names') + 0.4 : 0, s.tells ? 0 : readable(j, voice.text('names')) + 0.3, 1.5), 0.5);
  theAnswer(j, s, closeAt, next);
  return { tap, next };
}
/** How the result sounds: a small lift when something is left, a flat no when nothing is. */
const verdict = (j: Job, s: Scene, at: number) => (s.left ? j.b.accent('reveal', at) : j.b.sfx('error', { at, gain: -2 }));
/** The answer in the page's own type, as large as it stays sharp. The page already shows it, so saying it is enough. */
function theAnswer(j: Job, s: Scene, at: number, to: number, cut: 'accent' | null = flourish(j, true), said = 'names'): Framing {
  const { b, voice } = j, spelled = !s.tells && said === 'names' && voice.has('names'), target = !s.stated ? s.f.shared(s.context, { pad: 5 }) : spelled ? s.f.shared(s.stated, { pad: 8, low: true }) : onAnswer(s);
  b.captureClip(s.cam.capture.id, { ...shotOf(s), at, spans: held(s.done, at, to), box: target.box, view: target.view, drift: 0.035, pointer: { style: 'none' }, beat: 'The answer', evidenceId: evidenceOf(j.idea, 'payoff'), transition: cut });
  paidAt(j, at + 0.1);
  if (voice.spoken) voice.say(b, said, at + 0.14);
  // Some pages answer in colour alone, or only with a number. Then what is left has to be spelled out.
  if (spelled) headline(j, b, voice.text('names'), target, { at, to });
  return target;
}
function paidAt(j: Job, at: number): void {
  // In a long cut the answer comes back in later chapters. The promise is kept the first time.
  if (j.b.promise) return;
  j.b.payoff({ at, text: j.idea.payoff, evidenceId: evidenceOf(j.idea, 'payoff') });
  j.b.beat('The answer', at);
  j.covers.push({ at: at + 0.4, label: 'The answer' });
}

/** The deciding tap taken back, on film, so anyone can see it was that one. */
function taken(j: Job, s: Scene, wide: Framing, at: number): number {
  const { b, voice } = j, off = s.off!, tap = nextBeat(j, at + 0.3, 0.5), to = nextBeat(j, Math.max(tap + 1.3, at + 0.3 + Math.max(voice.spoken ? voice.sec('why') : 0, readable(j, voice.text('why')))));
  b.captureClip(s.cam.capture.id, { ...shotOf(s), at, box: wide.box, view: wide.view, beat: 'Without it', evidenceId: evidenceOf(j.idea, 'why') ?? j.shown!.contrast?.id, spans: playPins(s.cam.capture, [{ src: off.t0 - 0.2, at }, { src: off.t0, at: tap }, { src: off.rest, at: to }], true) });
  tapSound(j, b, tap, 0, { x: across(s, s.taps.at(-1)!) });
  voice.say(b, 'why', at + 0.12);
  headline(j, b, voice.text('why'), wide, { at: at + 0.05, to });
  b.beat('Without it', at);
  return to;
}
/** The whole outcome in the safe part of the frame, one last line, and the name. */
function closing(j: Job, s: Scene, at: number): void {
  const { b, voice } = j, fin = outcome(s), need = closingSec(j);
  b.captureClip(s.cam.capture.id, { ...shotOf(s), at, spans: held(s.done, at, at + need), box: fin.box, view: fin.view, pointer: { style: 'none' }, beat: 'Last line', evidenceId: evidenceOf(j.idea, 'payoff') });
  b.beat('Last line', at);
  voice.say(b, 'button', at + 0.12);
  signOff(j, at, b.endOnBar(1), fin);
}

/** One unbroken camera move: close on the finger, back for the consequence, in on the answer, and home to the first picture. */
function oneTake(j: Job, s: Scene, first: Framing, wide: Framing, handoff: number, late: boolean): void {
  const { b, voice } = j, c = s.cam.capture, loop = j.length === 'loop', last = s.taps.at(-1)!, box = first.box, move = Math.min(0.75, j.recipe.look.motion.camera);
  const pins: Pin[] = [{ src: late ? s.ready : s.start, at: handoff }], keys: { t: number; view: Vec3 }[] = [{ t: 0, view: first.view }], at: number[] = [];
  const rel = (sec: number) => sec - handoff, go = (from: number, to: number, view: Vec3) => { keys.push({ t: rel(from), view: keys.at(-1)!.view }, { t: rel(to), view }); };
  let t = handoff;
  const before = late ? [] : s.taps.slice(0, -1);
  if (before.length) {
    t = nextBeat(j, handoff + 0.25, 0.5);
    const gaps = tapBeats(before.length, Math.max(2, before.length * 0.5));
    before.forEach((x, i) => { at.push(t); pins.push({ src: x.t0, at: t }); t += (gaps[i] ?? 0) * j.beat; });
    // The camera walks down with the finger.
    const near = nearRows(s, [last], wide);
    go(at[0], at.at(-1)! + 0.2, near.view);
  }
  const said = Math.max(0.55, readable(j, voice.text('turn')));
  const tap = late ? nextBeat(j, handoff + 0.35, 0.5) : nextBeat(j, at.at(-1)! + 0.55 + said);
  if (before.length) pins.push({ src: s.ready, at: tap - 0.5 });
  pins.push({ src: last.t0, at: tap });
  // A loop has no time for the close-up: the change itself, seen whole, is the answer.
  const target = loop ? wide : onAnswer(s, first), back = tap + 0.12, inAt = loop ? back : nextBeat(j, back + move + 0.9, 0.5), arrive = inAt + move, undo = s.off && (loop || voice.has('why')) ? s.off : null;
  const hold = nextBeat(j, arrive + (loop ? 1.1 : undo ? 1.5 : 1.9) + (s.tells ? 0 : readable(j, voice.text('names'))), 0.5);
  if (!loop) go(back, back + move, wide.view);
  go(inAt, arrive, target.view);
  const offAt = undo ? (loop ? hold : nextBeat(j, hold + move * 0.9 + 0.35, 0.5)) : null, end = offAt === null ? hold : Math.max(offAt + (loop ? 1.2 : 1.7), loop ? 0 : hold + move * 0.5 + readable(j, voice.text('why')) + 0.05);
  if (undo && offAt !== null) {
    // The same tap taken back brings the first picture back, so the cut can start again.
    if (offAt > hold) { pins.push({ src: s.done, at: hold }); go(hold, hold + move, wide.view); } else pins.push({ src: s.done, at: hold - 0.1 });
    pins.push({ src: undo.t0, at: offAt }, { src: undo.rest, at: end });
    go(end - move - 0.03, end - 0.03, s.f.outset(first));
  } else pins.push({ src: s.done, at: hold });
  const shot = b.captureClip(c.id, { ...shotOf(s), at: handoff, box, viewKeys: keys.map((k) => ({ ...k, ease: j.recipe.look.motion.ease })), beat: 'One take', evidenceId: evidenceOf(j.idea, 'payoff'), spans: playPins(c, pins) });
  const shown = b.timeOf(shot, last.shown) ?? tap + 0.13;
  before.forEach((x, i) => tapSound(j, b, at[i], i, { x: across(s, x) }));
  tapSound(j, b, tap, 9, { last: true, x: across(s, last) });
  verdict(j, s, shown);
  if (before.length) { counter(j, b, countdown(j, s, shot, before, at, handoff), tap - said, leftLabel(s, 2), first); headline(j, b, voice.text('turn'), first, { at: tap - said, to: shown, lines: 2 }); }
  const words = loop ? end : inAt + move * 0.6;
  const undone = loop && offAt !== null && s.off ? b.timeOf(shot, s.off.shown) ?? offAt + 0.13 : words;
  counter(j, b, [{ at: shown, n: s.left }], undone, leftLabel(s, s.left), first);
  if (undone < words) counter(j, b, [{ at: undone, n: s.prev }], words, leftLabel(s, s.prev), first);
  paidAt(j, loop ? shown + 0.05 : arrive - 0.05);
  if (loop) { if (offAt !== null) tapSound(j, b, offAt, 0, { x: across(s, last) }); else washBack(j, s, first); j.quiet.push({ from: Math.max(0.2, tap - 0.7), to: tap }); b.endOnBar(0.4); return; }
  const spelled = !s.tells && voice.has('names') ? words + readable(j, voice.text('names')) : words;
  if (spelled > words) headline(j, b, voice.text('names'), first, { at: words, to: spelled, lines: 2 });
  headline(j, b, voice.text('button'), first, { at: spelled, to: offAt === null ? hold + 3 : hold + move * 0.5, lines: 2 });
  if (offAt !== null) { tapSound(j, b, offAt, 0, { x: across(s, last) }); headline(j, b, voice.text('why'), first, { at: hold + move * 0.5, to: end - 0.02 }); b.beat('Taken back', offAt); }
  j.quiet.push({ from: Math.max(0.2, tap - 1.2), to: tap });
  b.endOnBar(offAt === null ? 1.4 : 0.9);
}
/** Runs the film back to the first picture when there is no tap that undoes the last one. */
function washBack(j: Job, s: Scene, first: Framing): void {
  j.b.captureClip(s.cam.capture.id, { ...shotOf(s), spans: rewind([s.done, s.ready], 0.3), box: first.box, view: s.f.outset(first), pointer: { style: 'none' }, beat: 'Back to the start' });
}

/** Three numbered steps anyone can repeat, each with its own shot. */
function steps(j: Job, s: Scene, wide: Framing, handoff: number): number {
  const { b, voice } = j, c = s.cam.capture, before = s.taps.slice(0, -1), split = Math.max(1, Math.ceil(before.length / 3)), g = j.beat * [0.5, 1, 2].reduce((x, y) => (Math.abs(y * j.beat - 0.55) < Math.abs(x * j.beat - 0.55) ? y : x));
  const need = (id: string, least: number) => Math.max(least, voice.spoken ? voice.sec(id) + 0.45 : 0, readable(j, voice.text(id)));
  const step = (n: number, at: number, to: number, fr: Framing) => { numbered(j, b, n, voice.text(`step${n}`), at, to, fr); voice.say(b, `step${n}`, at + 0.15); b.beat(`Step ${n}`, at); if (n > 1) b.accent('move', at); };
  // Step one: the first choices, close enough to read the names.
  const one = s.f.shared(rowsOf(s, s.taps.slice(0, 3)), { pad: 6, like: wide }), at1 = Array.from({ length: split }, (_, i) => nextBeat(j, handoff + 0.45) + i * g), end1 = nextBeat(j, Math.max(at1.at(-1)! + 0.75, handoff + need('step1', 1.4)));
  b.captureClip(c.id, { ...shotOf(s), at: handoff, box: one.box, view: one.view, beat: 'Step 1', evidenceId: evidenceOf(j.idea, 'step'), spans: playPins(c, [{ src: s.start, at: handoff }, ...before.slice(0, split).map((t, i): Pin => ({ src: t.t0, at: at1[i] })), { src: before[split - 1].rest, at: end1 }]) });
  step(1, handoff, end1, one);
  // Step two: the rest at a steady pace, with the whole board and the last one included.
  const rest = s.taps.slice(split), at2 = rest.map((_, i) => nextBeat(j, end1 + 0.5) + i * g), end2 = nextBeat(j, Math.max(at2.at(-1)! + 1.15, end1 + need('step2', 1.6)));
  const two = b.captureClip(c.id, { ...shotOf(s), at: end1, box: wide.box, view: wide.view, transition: 'cut', beat: 'Step 2', evidenceId: evidenceOf(j.idea, 'turn') ?? evidenceOf(j.idea, 'payoff'), spans: playPins(c, [{ src: before[split - 1].rest, at: end1 }, ...rest.map((t, i): Pin => ({ src: t.t0, at: at2[i] })), { src: s.done, at: end2 }], true) });
  step(2, end1, end2, wide);
  [...at1, ...at2].forEach((t, i) => tapSound(j, b, t, i, { last: i === s.taps.length - 1, x: across(s, s.taps[i]) }));
  const shown = b.timeOf(two, s.taps.at(-1)!.shown) ?? at2.at(-1)! + 0.13;
  verdict(j, s, shown);
  // Step three: read the outcome, then hear it.
  const area = outcome(s), end3 = nextBeat(j, end2 + need('step3', 1.3));
  b.captureClip(c.id, { ...shotOf(s), at: end2, spans: held(s.done, end2, end3), box: area.box, view: area.view, pointer: { style: 'none' }, transition: 'cut', beat: 'Step 3', evidenceId: evidenceOf(j.idea, 'payoff') });
  step(3, end2, end3, area);
  if (!voice.has('lesson')) return end3;
  const next = nextBeat(j, end3 + Math.max(1.7, voice.spoken ? voice.sec('lesson') + 0.4 : 0, readable(j, voice.text('lesson')) + 0.2)), target = theAnswer(j, s, end3, next, undefined, 'lesson');
  headline(j, b, voice.text('lesson'), target, { at: end3, to: next });
  return next;
}

// ───────────────────────────── two results at once ─────────────────────────────

interface Halves { boxes: [Rect, Rect]; view: Vec3; words: Framing; label(b: CutBuilder, half: 0 | 1, text: string, at: number, to: number): void }
/** Each half has a strip of its own above it for its name, so nothing stands on the result that is being compared. */
function halves(j: Job, s: Scene): Halves {
  const { b } = j, words = s.f.shared(s.stated ? unionRect([s.board, s.stated]) : s.board), full: Rect = words.box ?? b.layout.picture, k = b.layout.k, top = Math.max(full[1], b.layout.safe[1]), region: Rect = [full[0], top, full[2], full[1] + full[3] - top], gap = Math.round(16 * k), strip = Math.round(96 * k), floor = Math.min(region[1] + region[3], s.f.wide ? b.height : b.layout.safe[1] + b.layout.safe[3] + 24 * k);
  const side = b.width > b.height, w = side ? (region[2] - gap) / 2 : region[2], h = side ? region[3] - strip : (floor - region[1] - gap) / 2 - strip, y = region[1] + strip;
  const boxes: [Rect, Rect] = [[region[0], y, w, h], side ? [region[0] + w + gap, y, w, h] : [region[0], y + h + gap + strip, w, h]].map((r) => r.map(Math.round)) as [Rect, Rect];
  // The tap with its result when both fit, or else the result alone: that is what the two differ in.
  const page = s.cam.capture.viewport, last = s.taps.at(-1)!.rect, result = s.stated ?? s.context, whole = unionRect([last, result]), focus = (whole[3] + 14) * (w / h) <= page.width ? whole : result;
  const width = Math.min(page.width, Math.max(focus[2] + 14, (focus[3] + 14) * (w / h)));
  const view: Vec3 = [Math.min(page.width - width / 2, Math.max(width / 2, focus[0] + focus[2] / 2)), focus[1] + focus[3] / 2, width];
  return {
    boxes, view, words,
    label: (q, half, text, at, to) => {
      const r = boxes[half], x = Math.round(Math.max(r[0], s.f.wide ? r[0] + 28 * k : words.words[0]));
      q.text(text, { at, to, role: 'label', style: { ...j.recipe.look.type.callout }, spot: { x, y: Math.round(r[1] - strip / 2), anchor: [0, 0.5], align: 'left', maxWidth: r[2] - (x - r[0]) - 28 * k, maxHeight: strip, maxLines: 1 }, animIn: at > 0 ? j.recipe.look.motion.labelIn : undefined });
    },
  };
}
const withLabel = (s: Scene, on: boolean) => `${on ? 'With' : 'Without'} ${called(s.last.name, s.people)}`;
/** Both halves show the same picture: everything chosen but the last one. */
function sidesStart(j: Job, s: Scene, handoff: number): Start {
  const h = halves(j, s);
  const both = (lower: number) => (b: CutBuilder, from: number, to: number) => { for (const [i, box] of h.boxes.entries()) b.captureClip(s.cam.capture.id, { ...shotOf(s), role: i ? 'detail' : 'picture', at: from, spans: held(i ? lower : s.ready, from, to), box, view: h.view, pointer: { style: 'none' } }); if (lower === s.done) { h.label(b, 0, withLabel(s, false), from, to); h.label(b, 1, withLabel(s, true), from, to); } };
  j.bare.push({ from: 0, to: handoff });
  return { framing: { ...h.words, box: undefined, view: h.view }, at: s.ready, hold: both(s.ready), result: both(s.done) };
}
/** `answer` shows the result once more on its own, for cuts that are about the comparison. */
function sideBySide(j: Job, s: Scene, handoff: number, answer: boolean): number {
  const { b, voice } = j, c = s.cam.capture, h = halves(j, s), last = s.taps.at(-1)!;
  const saidWithout = handoff + 0.1, tap = nextBeat(j, Math.max(handoff + 1.2, voice.spoken ? saidWithout + voice.sec('without') + 0.25 : 0, handoff + readable(j, voice.text('without')))), closeAt = nextBeat(j, tap + Math.max(2.2, voice.spoken ? voice.sec('with') + 0.7 : 0));
  b.captureClip(c.id, { ...shotOf(s), at: handoff, spans: held(s.ready, handoff, closeAt), box: h.boxes[0], view: h.view, pointer: { style: 'none' }, beat: 'Without', evidenceId: evidenceOf(j.idea, 'problem') });
  const live = b.captureClip(c.id, { ...shotOf(s), role: 'detail', at: handoff, box: h.boxes[1], view: h.view, beat: 'With', evidenceId: evidenceOf(j.idea, 'payoff'), spans: playPins(c, [{ src: s.ready, at: handoff }, { src: last.t0, at: tap }, { src: s.done, at: closeAt }], true) });
  const shown = b.timeOf(live, last.shown) ?? tap + 0.13;
  h.label(b, 0, withLabel(s, false), handoff, closeAt); h.label(b, 1, withLabel(s, true), tap, closeAt);
  tapSound(j, b, tap, 9, { last: true, x: across(s, last) });
  verdict(j, s, shown);
  voice.say(b, 'without', saidWithout); headline(j, b, voice.text('without'), h.words, { at: handoff, to: tap });
  voice.say(b, 'with', shown + 0.1); headline(j, b, voice.text('with'), h.words, { at: tap, to: closeAt });
  b.beat('Side by side', handoff);
  j.quiet.push({ from: Math.max(0.2, tap - 1), to: tap });
  j.bare.push({ from: handoff, to: closeAt });
  if (!answer) return closeAt;
  const next = nextBeat(j, closeAt + 1.6, 0.5);
  theAnswer(j, s, closeAt, next, null);
  return next;
}

// ───────────────────────────── openings ─────────────────────────────

const HYPOTHESIS: Record<OpeningId, [string, string]> = {
  how: ['The how-to', 'Saying what will be learned should bring people who search for it, and more of them should save it.'],
  dare: ['The odds', 'A visible constraint and an open question should keep more people past three seconds than the answer does.'],
  plan: ['The one who plans', 'Naming the person who always ends up planning should earn more sends than a picture of the problem.'],
  answer: ['The answer first', 'Showing the result at once should raise early watch time if people care how it came about.'],
  last: ['One tap before the end', 'Starting right before the turn should lose fewer viewers in the first two seconds than starting from the beginning.'],
  everyone: ['Everybody knows one', 'A line people can say about their own group should earn more sends than one about the page.'],
};
/** Every opening ends on the same picture: the one the body picks up, a moment before the next tap. */
function opening(j: Job, s: Scene, wide: Framing, start: Start, id: OpeningId, said: string): OpeningSpec {
  const c = s.cam.capture, [label, hypothesis] = HYPOTHESIS[id], { framing } = start, ease = j.recipe.look.motion.ease;
  return {
    label, hypothesis,
    build: (b, sec) => {
      const rewindFor = Math.min(0.5, 0.09 * s.taps.length);
      s.f.paint(b, sec, start.hold ? [{ from: id === 'answer' ? sec - 0.42 : 0, to: sec }] : []);
      const still = (from: number, to: number, viewKeys: ViewKey[]) => b.captureClip(c.id, { ...shotOf(s), at: from, spans: held(start.at, from, to), box: framing.box, viewKeys, beat: label });
      if (id === 'answer') {
        // Where words stand on the page's own ground, the outcome is framed below them; close up they would cover it.
        const target = s.f.bleed && !s.f.wide ? outcome(s) : onAnswer(s), late = start.at === s.ready, back = rewindFor, cut = sec - back - 0.42;
        b.captureClip(c.id, { ...shotOf(s), at: 0, spans: held(s.done, 0, cut), box: target.box, viewKeys: s.f.arrive(target, cut, 1.35), pointer: { style: 'none' }, beat: 'The answer' });
        const states = late ? [s.done, s.ready] : [s.done, ...s.taps.slice(0, -1).map((t) => t.rest).reverse(), s.start];
        b.captureClip(c.id, { ...shotOf(s), at: cut, spans: rewind(states, back), box: wide.box, view: wide.view, pointer: { style: 'none' }, beat: 'Back to the start' });
        if (start.hold) start.hold(b, b.now, sec); else still(b.now, sec, [{ t: 0, view: framing.view }]);
        b.sfx('whoosh', { at: cut + back * 0.6, dur: 0.5, gain: -6 });
      } else if (start.hold && start.result) { start.result(b, 0, sec - 0.5); start.hold(b, sec - 0.5, sec); }
      else {
        // From one name to all of them, or from the person in question to the board: the frame opens while the line is read.
        const rows = id === 'plan' ? s.taps : id === 'everyone' ? [s.taps.at(-1)!] : null, near = rows && (id === 'plan' ? s.f.shared(rowsOf(s, rows), { pad: 6, like: framing }) : nearRows(s, rows, framing)), cut = sec - 0.6;
        const tight = id === 'plan' ? s.f.shared(rowsOf(s, s.taps.slice(0, 1)), { pad: 6, like: framing }) : null, far = near && near.view.some((v, i) => Math.abs(v - framing.view[i]) > 6);
        still(0, sec, near && far ? [...(tight ? [{ t: 0, view: s.f.approach(tight, 0.8), ease: 'outCubic' as const }, { t: 0.7, view: s.f.approach(near, 1), ease: 'linear' as const }] : s.f.arrive(near, cut).slice(0, 2)), { t: cut, view: [near.view[0], near.view[1], near.view[2] * 0.97], ease }, { t: sec - 0.06, view: framing.view }] : s.f.arrive(framing, sec));
      }
      headline(j, b, j.voice.text(said), start.hold ? framing : wide, { at: 0, to: sec });
      j.voice.say(b, said, 0.05);
    },
  };
}
