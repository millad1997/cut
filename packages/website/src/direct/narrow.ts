/**
 * Cuts about choosing until something is left. The taps are the rhythm, the count is the score, and everything leads to the
 * last tap. How that is covered depends on the destination: quick cuts and a finger you follow, one unbroken camera move,
 * numbered steps, or two results next to each other. The answer lands late, and little comes after it.
 */
import type { CaptureClip, Rect, Vec3 } from '@cut/core';
import { readingSec, unionRect, type CutBuilder, type HighlightSpec, type OpeningSpec, type ViewKey } from '@cut/director';
import { restUntil, stepTime } from '../story/demo.ts';
import { called, narrowingOf, narrowingStories, resultLine, type Narrowing, type Shape } from '../story/shapes.ts';
import { Many, aOr, allOf, many, oneOf, say } from '../story/say.ts';
import { Framer, markColour, pointerColour, type Cam, type Framing } from './frame.ts';
import { band, beats, closingSec, counted, counter, credit, evidenceOf, flourish, handoffAt, headline, leading, line, nextBeat, numbered, readable, shoot, signOff, tapSound, type Job, type Laid } from './job.ts';
import { headlineOf, typeIn } from './look.ts';
import { arriving, held, LEAD, playPins, rewind, tapBeats, type Pin } from './time.ts';
import type { Said } from './voice.ts';

interface Moment { t0: number; shown: number; rest: number }
interface Tap extends Moment { id: string; name: string; point: [number, number]; rect: Rect; /** The part that says whose control this is: tick box and name. */ label: Rect; left: number }
/** One film of the demonstration, measured. The other angle gets its own. */
interface Scene extends Narrowing {
  cam: Cam; f: Framer; taps: Tap[];
  /** Film seconds: just before the first choice, everything but the last one chosen, and the result at rest. */
  start: number; ready: number; done: number;
  off: Moment | null;
  /** Page rectangles: the choices with the things they rule out, the area that states the result, and the words of the answer. */
  board: Rect; stated: Rect | null; answer: Rect;
  /** The options left at the end, each with everything that belongs to it: a whole column of a table, or one card. */ spots: Rect[];
  /** Where the options are offered: the headings of a table, or the cards themselves. */ offered: Rect | null;
  /** What the result area says a moment before the last choice. */ waiting: Rect | null;
  /** The page states the result and names what is left. Where it only counts, or answers in colour alone, our own type has to name it. */ tells: boolean;
  /** Height of the answer's own type. */ type: number;
}
const plain = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Moments of a film that framing asks about: every state it comes to rest in. */
export const restsOf = (c: Cam['capture'], ids: string[]): number[] => ids.map((id) => restUntil(c, id));

async function readScene(j: Job, cam: Cam, f: Framer): Promise<Scene> {
  const s = j.shown!, n = narrowingOf(s)!, c = cam.capture, dir = j.ctx.projectDir, at = (id: string, sec: number) => j.b.anchorRect(c.id, id, sec);
  const taps = n.steps.map((st): Tap => {
    const t = stepTime(c, st.id), e = c.events.find((x) => x.stepId === st.id && x.point), own = c.anchors.find((a) => a.id.startsWith('control-') && a.label === st.name);
    const rect: Rect = e?.rect ?? (own ? at(own.id, t.t0) : null) ?? [0, 0, c.viewport.width, 40];
    return { id: st.id, name: st.name, t0: t.t0, shown: t.shown, rest: restUntil(c, st.id), rect, label: labelIn(cam, rect), point: e?.point ?? [rect[0] + rect[2] / 2, rect[1] + rect[3] / 2], left: st.left! };
  });
  const offId = `${n.last.id}-off`, o = stepTime(c, offId), off = c.events.some((e) => e.stepId === offId) ? { t0: o.t0, shown: o.shown, rest: restUntil(c, offId) } : null;
  const done = taps.at(-1)!.rest, options = at('options', done), stated = at('result', done);
  const answers = c.anchors.filter((a) => /^answer(-\d+)?$/.test(a.id)).flatMap((a) => { const r = at(a.id, done); return r ? [r] : []; });
  const ready = taps.at(-2)!.rest, said = at('result', ready), waiting = said && (await typeIn(dir, c, ready, said));
  const board = unionRect([...taps.map((t) => t.rect), ...(options ? [options] : [])]), big = stated ? await headlineOf(dir, c, done, stated) : null, type = stated ? await typeIn(dir, c, done, stated) : null;
  // The line above or below the big one comes along when it fits; a wide paragraph does not.
  const words = big && type && type[2] <= big[2] * 1.6 && type[3] <= big[3] * 4 ? type : big;
  const says = plain(n.last.said), tells = !!stated && (!n.left || !!s.facts.outcome.names.length && s.facts.outcome.names.every((x) => says.includes(plain(x))));
  // Headings above rows that run underneath them: each surviving option is its whole column.
  const table = !!options && answers.every((r) => taps.every((t) => r[1] + r[3] <= t.rect[1] + 2 && r[0] >= t.rect[0] - 2 && r[0] + r[2] <= t.rect[0] + t.rect[2] + 2));
  const spots = answers.map((r): Rect => (table ? [r[0] - 1, r[1], r[2] + 2, board[1] + board[3] - r[1]] : r));
  const names = unionRect(taps.map((t) => t.label)), right = names[0] + names[2], offered: Rect | null = options && (table ? [right, options[1], options[0] + options[2] - right, options[3]] : options);
  return { ...n, cam, f, taps, tells, offered, type: big?.[3] ?? 0, spots, start: Math.max(0, taps[0].t0 - 0.04), ready, done, off, board, stated, waiting, answer: words ?? (spots.length ? unionRect(spots) : stated ?? options ?? board) };
}
/** Tick box and name at the start of a wide row; a small control is its own label. */
function labelIn(cam: Cam, r: Rect): Rect {
  if (r[2] <= 200) return r;
  const parts = cam.at(0).things.filter(({ rect: t }) => t[0] >= r[0] - 2 && t[0] + t[2] <= r[0] + r[2] + 2 && t[1] >= r[1] - 2 && t[1] + t[3] <= r[1] + r[3] + 2).sort((a, b) => a.rect[0] - b.rect[0]);
  let end = parts[0]?.rect[0] ?? r[0], named = false;
  for (const { rect: t, kind } of parts) { if (named && t[0] - end > 9 || t[0] - end > 26) break; end = Math.max(end, t[0] + t[2]); named ||= kind === 'type' && t[2] > 12; }
  return named ? [r[0], r[1], Math.max(40, end - r[0] + 6), r[3]] : r;
}
/** Choices with everything that stands in the same rows: a list gives the rows themselves, chips give the whole line of them. */
const rowsOf = (s: Scene, taps: Tap[]): Rect => { const own = (t: Tap): Rect => unionRect([t.label, [t.point[0] - 22, t.label[1], 44, t.label[3]]]), r = unionRect(taps.map(own)); return unionRect(s.taps.map(own).filter((t) => t[1] < r[1] + r[3] - 4 && t[1] + t[3] > r[1] + 4)); };
/** Those rows close up, together with what the page says about them so far when the two fit one picture. */
function near(s: Scene, taps: Tap[], o: { like?: Framing; low?: boolean } = {}): Framing {
  const r = rowsOf(s, taps), w = s.waiting, both = w && w[1] > r[1] ? unionRect([r, w]) : null;
  return s.f.shared(both && both[2] < 300 && both[3] < Math.min(260, s.f.roomFor(both, s.ready)) ? both : r, { sec: [s.ready, s.done], pad: 6, ...o });
}
/** The same for a camera that has to travel there: when it would hardly come closer, it stays where everything is in view. */
const closeOn = (s: Scene, taps: Tap[], wide: Framing): Framing => { const fr = near(s, taps, { like: wide }); return fr.view[2] > wide.view[2] * 0.8 ? wide : fr; };
/** The lowest part of the board together with the stated result: where the whole outcome fits a phone-safe area. */
function outcomeArea(s: Scene, sec: number): Rect {
  const height = s.f.roomFor(s.board, sec), all = s.stated ? unionRect([s.board, s.stated]) : s.board, bottom = all[1] + all[3], h = Math.min(all[3], height);
  if (!s.stated || s.stated[1] < s.board[1]) return [all[0], all[1], all[2], h];
  // Begin on a whole row instead of slicing one.
  const starts = [...s.taps.map((t) => t.rect[1]), ...s.spots.map((r) => r[1])].filter((y) => y >= bottom - h && y < s.stated![1]), top = starts.length ? Math.min(...starts) : bottom - h;
  return [all[0], top, all[2], bottom - top];
}
/** What was chosen and what came of it in one picture, below a clear area for words. */
const outcome = (s: Scene, sec = s.done, like?: Framing): Framing => s.f.shared(outcomeArea(s, sec), { sec, like });
/** The payoff as large as it stays sharp: the stated answer, or the options that survived when the page only counts them. */
function onAnswer(s: Scene, like?: Framing): Framing {
  // A result set in small type is stronger next to the option it is about.
  const both = s.tells && s.stated && s.spots.length ? unionRect([...s.spots, s.stated]) : null;
  if (both && s.type < 24 && both[3] < s.f.roomFor(both, s.done)) return s.f.shared(both, { sec: s.done, pad: 8, like });
  if (!s.tells && s.spots.length) return s.f.shared(unionRect(s.spots), { sec: s.done, pad: 8, like, low: true });
  return s.answer[2] > s.cam.at(s.done).width * 0.72 || like ? s.f.shared(s.answer, { sec: s.done, pad: 14, like, low: true }) : s.f.close(s.answer, { sec: s.done, ...(s.stated && { panel: s.stated }) });
}
/** Type this small on the canvas is said again in ours. */
const LEGIBLE = 84;
const speaks = (s: Scene, fr: Framing): boolean => s.tells && (s.type * s.f.b.width) / fr.view[2] >= LEGIBLE * s.f.b.layout.k;
const across = (s: Scene, t: Tap) => t.point[0] / s.cam.capture.viewport.width;
/** The control that is being changed, marked at the moment it changes, when the finger lands somewhere else in its row. */
const touched = (j: Job, s: Scene, t: Tap, at: number, zero: number): HighlightSpec[] => (t.label === t.rect || (t.point[0] >= t.label[0] && t.point[0] <= t.label[0] + t.label[2]) ? [] : [{ rect: t.label, style: 'box', color: markColour(s.cam.at(t.t0), t.label, j.recipe.look), from: at - zero, to: at - zero + 0.42, pad: 1 }]);

// ───────────────────────────── lines ─────────────────────────────

/** Splits "One. Harbour." so the count lands on the change and the names on the close-up. */
const parts = (payoff: string): [string, string] => { const m = /^([\p{L}\d-]+[.])\s+(.+)$/su.exec(payoff); return m ? [m[1], m[2]] : [payoff, '']; };
type OpeningId = 'how' | 'dare' | 'plan' | 'answer' | 'last' | 'everyone' | 'count';
/** Three ways in. The first one carries the idea's own line. */
const openingsFor = (shape: Shape, short: boolean): OpeningId[] => (short || shape === 'lastone' || shape === 'sides' ? ['last', 'everyone', 'answer'] : shape === 'outcome' ? ['answer', 'dare', 'plan'] : shape === 'predicament' ? ['dare', 'plan', 'answer'] : shape === 'howto' ? ['how', 'answer', 'plan'] : ['count', 'answer', 'plan']);
const lineId = (id: OpeningId, i: number) => (i ? `o:${id}` : 'o:own');

/** "Feb 6–7 and Feb 13–14" is said without the second month. */
const once = (line: string, names: string[]): string => { const head = names[0]?.split(' ')[0]; return names.length > 1 && head && names.every((n) => n.split(' ').length === 2 && n.startsWith(`${head} `)) ? names.slice(1).reduce((s, n) => s.replace(new RegExp(`(?<=[, ])${n}`), n.slice(head.length + 1)), line) : line; };
export function narrowLines(j: Pick<Job, 'idea' | 'shown' | 'shape' | 'length'>): Said[] {
  const n = narrowingOf(j.shown!)!, { idea, length } = j, last = called(n.last.name, n.people), one = oneOf(n.options), back = j.shown!.facts.contrast?.left, stories = narrowingStories(j.shown!), hookOf = (shape: Shape) => stories.find((d) => d.shape === shape)?.hook ?? idea.hook;
  const others = n.steps.slice(0, -1).map((s) => s.name), listed = n.people && others.length <= 6 && others.every((x) => !/\s/.test(x)), teach = j.shape === 'howto', [count, names] = parts(teach ? resultLine(n) : line(idea, 'payoff')), short = length === 'loop';
  const openings: Record<OpeningId, string> = {
    how: idea.hook, count: hookOf('countdown'), dare: hookOf('predicament'),
    plan: n.people ? `When ${many(n.inputs.used, n.inputs, ['choice', 'choices'])} need ${aOr(one)}.` : 'When every choice rules something out.',
    answer: n.left === 0 ? `No ${one} works.` : n.left === 1 ? `The only ${one} left.` : `Only ${many(n.left, n.options)} left.`,
    last: short ? `Then ${last}.` : `${Many(n.prev, n.options)} left. Then ${last}.`,
    everyone: n.people ? `Every group has ${aOr(n.last.name)}.` : 'It is always the last condition.',
  };
  // A long cut also compares and teaches, in the words those stories would use on their own.
  const kin = (shape: Shape) => stories.find((d) => d.shape === shape)?.beats ?? [], own = beats(idea, 'step'), steps = own.length ? own : length === 'long' ? kin('howto').filter((b) => b.role === 'step') : [];
  return [
    // Every name is a recording of its own: cut out of one sentence, they would run into each other.
    ...(teach || !listed ? [] : others.map((text, i) => ({ id: `name${i}`, text: `${text}.` }))),
    ...(teach ? [] : [{ id: 'left', text: j.shape === 'outcome' ? '' : line(idea, 'attempt') }, { id: 'turn', text: line(idea, 'turn') || `Then ${last}.` }]),
    ...(teach ? [] : [{ id: 'count', text: count }, { id: 'names', text: names, aloud: once(names, j.shown!.facts.outcome.names) }]),
    { id: 'why', text: line(idea, 'why') || (length === 'long' && back !== undefined ? `Take ${last} out, and there ${back === 1 ? 'is' : 'are'} ${say(back)}.` : '') }, { id: 'button', text: line(idea, 'button') },
    { id: 'without', text: line(idea, 'problem') || (length === 'long' ? kin('sides').find((b) => b.role === 'problem')?.line ?? '' : '') }, { id: 'with', text: `With ${last}: ${n.left === 0 ? 'none' : many(n.left, n.options)}.` },
    ...steps.map((b, i) => ({ id: `step${i + 1}`, text: b.line })), ...openingsFor(j.shape, short).map((id, i) => ({ id: lineId(id, i), text: i || (short && id === 'last') ? openings[id] : idea.hook })),
  ].filter((l) => l.text.trim());
}

// ───────────────────────────── the body ─────────────────────────────

/** The picture on which every opening ends and the body begins. */
interface Start { framing: Framing; /** Film second. */ at: number; /** The finger is already on its way when the opening ends. */ coming: boolean; /** The cut ends on this picture, so its first frame may not differ from it. */ still?: boolean; /** Draws that picture from one second of an opening to another. */ hold?(b: CutBuilder, from: number, to: number): void; /** The outcome in the same arrangement, for openings that show it. */ result?(b: CutBuilder, from: number, to: number): void }

export async function directNarrow(j: Job): Promise<Laid> {
  const s = await readScene(j, j.cam, j.f), other = j.second ? await readScene(j, j.second, new Framer(j.b, j.recipe, j.second)) : null, { b, voice, shape } = j;
  const wide = s.f.shared(s.board, { sec: [s.done, s.start] });
  s.f.settle(wide); other?.f.settle(wide);
  s.taps.slice(0, -1).forEach((t, i) => counted(j, `After ${s.taps.slice(0, i + 1).map((x) => x.name).join(', ')}, ${t.left} ${t.left === 1 ? `${oneOf(s.options)} is` : `${allOf(s.options)} are`} left.`, s.cam.capture.id, t.t0, t.rest));
  counted(j, `${s.taps.length - 1} of ${s.taps.length} ${allOf(s.inputs, 'choices')} are in, one to go.`, s.cam.capture.id, s.ready - 0.1, s.taps.at(-1)!.t0);
  const who = `all ${many(s.inputs.used, s.inputs, ['choice', 'choices'])}`;
  counted(j, s.left ? `${Many(s.left, s.options)} ${s.left === 1 ? 'works' : 'work'} for ${who}${s.names ? `: ${s.names}` : ''}.` : `None of ${many(s.of, s.options)} works for ${who}.`, s.cam.capture.id, s.taps.at(-1)!.t0, s.done, true);

  const loop = j.length === 'loop', long = j.length === 'long', take = loop || (j.recipe.destination === 'reels' && !long && shape !== 'sides' && shape !== 'howto'), late = loop || shape === 'lastone' || shape === 'sides';
  const ids = openingsFor(shape, loop), needs = ids.map((id, i) => Math.max(voice.spoken ? voice.sec(lineId(id, i)) + 0.05 : 0, readable(j, voice.text(lineId(id, i)), true)) + (id === 'answer' ? backFor(s, late) + LEAD : 0));
  const handoff = handoffAt(j, Math.max(loop ? 1.2 : 1.7, ...needs));
  const loops = loop || (take && ids[0] !== 'answer' && !!s.off && voice.has('why')), start: Start = shape === 'sides' && !loop ? sidesStart(j, s) : { framing: take && late ? closeOn(s, s.taps.slice(-1), wide) : wide, at: take && late ? s.taps.at(-1)!.t0 - 0.04 : late ? s.ready : s.start, coming: take || !late, still: loops };
  b.openingUntil(handoff);
  if (take) oneTake(j, s, start.framing, wide, handoff, late);
  else {
    // The last picture shown decides what the closing shot may show: a film cannot jump back to a state it has just undone.
    let at = handoff, state = s.done;
    if (shape === 'howto') at = steps(j, s, wide, at);
    else if (shape === 'sides') at = sideBySide(j, s, at, true);
    else at = shape === 'lastone' ? turn(j, s, other, wide, at) : race(j, s, other, wide, at);
    if (voice.has('why') && s.off) { at = taken(j, s, wide, at); state = s.off.rest; }
    if (long) {
      if (shape !== 'sides' && s.off && voice.has('without')) { at = sideBySide(j, s, at, false); state = s.done; }
      if (shape !== 'howto' && voice.has('step1')) { at = steps(j, s, wide, at); state = s.done; }
    }
    closing(j, s, at, state);
  }
  const n = s.taps.length, second = other && !take && j.recipe.destination === 'shorts' && shape !== 'howto' && shape !== 'sides';
  const order = leading(j, ids, { result: ['answer'], reveal: ['plan', 'answer'], question: ['dare', 'how'], challenge: ['dare', 'last'], recognition: ['plan', 'everyone'] });
  return {
    handoff, openings: order.map((id) => opening(j, s, wide, start, id, lineId(id, ids.indexOf(id)))),
    shots: loop ? `One tap in a single shot: close on it, back for what it changes, then taken back.` : take ? `One unbroken camera move${late ? '' : ` that stays with the finger through ${n} choices`}, back on the last tap and in on the answer.` : shape === 'howto' ? `Two numbered steps filmed as they happen, the third is the answer as large as it stays sharp.` : shape === 'sides' ? `Two results next to each other. The second one changes live.` : `${late ? 'Starts one tap before the end' : `${n - 1} taps on the beat with a running count`}, the last one close up${second ? ' from the desktop angle' : ''}, then the whole board and the answer.`,
    sound: `${voice.has('name0') && voice.spoken ? 'Each name is said on its own tap. ' : ''}The taps climb in pitch, the last one drops, and the music holds its breath just before it.`,
    text: shape === 'howto' ? 'The steps are the headlines. Nothing covers the page.' : 'Words sit in their own area, and a count shows what is left after every tap. Nothing covers the page.',
    loops,
    ending: take && s.off && (loop || voice.has('why')) ? 'The last tap is taken back, which is the first picture again, so a replay runs on.' : `“${voice.text('button')}” over the outcome the viewer saw last, with the name under it.`,
  };
}
/** What stands next to the running count. Nothing is called left in a film where nothing is. */
const leftLabel = (s: Scene, n: number) => (s.left === 0 ? `of ${s.of} ${allOf(s.options)}` : `${n === 1 ? oneOf(s.options) : allOf(s.options)} left`);

/** Every choice from the first, then the last one on its own. */
function race(j: Job, s: Scene, other: Scene | null, wide: Framing, handoff: number): number {
  const { b, voice } = j, before = s.taps.slice(0, -1), prev = before.at(-1)!, listed = voice.spoken && voice.has('name0');
  // Spoken names need a full beat each, or more where a name is long; without them the taps can go faster.
  const at = [handoff], gaps = tapBeats(before.length, listed ? before.length : Math.max(2.5, before.length * (j.recipe.pace === 'quick' ? 0.6 : 0.75)));
  gaps.forEach((g, i) => at.push(Math.max(at.at(-1)! + g * j.beat, listed ? nextBeat(j, at.at(-1)! + voice.sec(`name${i}`) + 0.06, 0.5) : 0)));
  const nameEnd = listed ? at.at(-1)! + voice.sec(`name${before.length - 1}`) + 0.1 : 0, runEnd = Math.max(nameEnd, at.at(-1)! + Math.max(0.45, prev.shown - prev.t0 + 0.3)), leftAt = runEnd - 0.02;
  const leftEnd = voice.has('left') ? (voice.spoken ? voice.say(b, 'left', leftAt) : leftAt + 0.7) : leftAt + 0.2, turnFrom = nextBeat(j, leftEnd + 0.1, 0.5);
  const run = shoot(j, b, s.cam, wide, { at: handoff, beat: 'The choices', evidenceId: evidenceOf(j.idea, 'attempt'), highlights: before.flatMap((t, i) => touched(j, s, t, at[i], handoff)), spans: playPins(s.cam.capture, [...before.map((t, i): Pin => ({ src: t.t0, at: at[i] })), { src: prev.rest, at: turnFrom }]) });
  before.forEach((t, i) => { tapSound(j, b, at[i], i, { x: across(s, t) }); if (listed) voice.say(b, `name${i}`, at[i] + 0.05); });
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
  const { b, voice } = j, last = s.taps.at(-1)!, quick = j.recipe.pace === 'quick', saidAt = from + 0.08;
  const tap = nextBeat(j, Math.max(voice.spoken ? saidAt + voice.sec('turn') + 0.06 : from + readable(j, voice.text('turn')) - 0.15, from + 0.7), 0.5), press = tap + 0.13;
  // The finger is seen landing, from the second angle when there is one; then the cut goes wide on the change it causes.
  const side = other && j.recipe.destination === 'shorts' ? other : s, tn = side.taps.at(-1)!, clear = side.f.bleed && !side.f.wide, close = near(side, [tn], { low: true });
  shoot(j, b, side.cam, close, { at: from, drift: 0.02, highlights: clear ? touched(j, side, tn, tap, from) : [{ rect: tn.rect, style: 'spotlight', from: 0, pad: 5 }], beat: 'The last one', evidenceId: evidenceOf(j.idea, 'turn'), spans: playPins(side.cam.capture, [{ src: tn.t0 - Math.max(0.05, (tn.t0 - side.ready) * 0.5), at: from }, { src: tn.t0, at: tap }, { src: tn.t0 + 0.1, at: press }]) });
  b.beat('The last one', from);
  voice.say(b, 'turn', saidAt);
  headline(j, b, voice.text('turn'), close, { at: from, to: press, lines: 2, ...(clear ? { v: 1 as const, size: 1.1 } : {}) });
  tapSound(j, b, tap, s.taps.length - 1, { last: true, x: across(side, tn) });

  // The count only changes once the page has reacted, and it has to be readable from then on.
  const reacts = Math.max(0, last.shown - last.t0 - 0.1), closeAt = nextBeat(j, press + Math.max(quick ? 0.85 : 1.1, reacts + readingSec(leftLabel(s, s.left)) + 0.1), 0.5);
  const all = shoot(j, b, s.cam, wide, { at: press, drift: 0.02, beat: 'What changes', evidenceId: evidenceOf(j.idea, 'payoff'), spans: playPins(s.cam.capture, [{ src: last.t0 + 0.1, at: press }, { src: s.done, at: closeAt }], true) });
  const shown = b.timeOf(all, last.shown) ?? press + 0.05;
  counter(j, b, [{ at: shown, n: s.left }], closeAt, leftLabel(s, s.left), wide);
  verdict(j, s, shown);
  voice.say(b, 'count', shown + 0.1);
  const target = onAnswer(s), told = speaks(s, target), next = nextBeat(j, closeAt + Math.max(voice.spoken ? voice.sec('names') + 0.3 : 0, told ? 1.2 : readable(j, voice.text('names')) + 0.15, 1.2), 0.5);
  theAnswer(j, s, target, closeAt, next);
  return { tap, next };
}
/** How the result sounds: a small lift when something is left, a flat no when nothing is. */
const verdict = (j: Job, s: Scene, at: number) => (s.left ? j.b.accent('reveal', at) : j.b.sfx('error', { at, gain: -2 }));
/** What is left, close up. Where the page only counts, our type names it and each one lights up as it is named. */
function theAnswer(j: Job, s: Scene, fr: Framing, at: number, to: number, cut: 'accent' | null = flourish(j, true)): void {
  const { b, voice } = j, told = speaks(s, fr) || !voice.has('names');
  shoot(j, b, s.cam, fr, { at, spans: held(s.done, at, to), drift: 0.025, finger: false, beat: 'The answer', evidenceId: evidenceOf(j.idea, 'payoff'), transition: cut, highlights: told || s.tells ? [] : lit(j, s, fr, 'names', 0.14, to - at) });
  paidAt(j, at + 0.1);
  if (voice.spoken) voice.say(b, 'names', at + 0.14);
  if (!told) headline(j, b, voice.text('names'), fr, { at, to, ...(fr.box && s.f.bleed ? { v: 1 as const } : {}) });
}
/** A frame around each surviving option from the moment its name is said, or one after another in a silent cut. */
function lit(j: Job, s: Scene, fr: Framing, id: string, saidAt: number, to: number): HighlightSpec[] {
  const top = s.f.visible(fr)[1] + 3, names = j.shown!.facts.outcome.names, words = j.voice.words(id), color = markColour(s.cam.at(s.done), s.spots[0] ?? s.answer, j.recipe.look);
  let from = 0;
  return s.spots.map(([x, y, w, h], i) => {
    const rect: Rect = [x, Math.max(y, top), w, y + h - Math.max(y, top)], [head, next] = (names[i] ?? '').split(/\s+/).map((t) => plain(t).slice(0, 3)), said = (t?: string) => (words && t ? words.findIndex((q, n) => n >= from && plain(q.text).startsWith(t)) : -1), k = said(head) >= 0 ? said(head) : said(next?.replace(/\D.*$/, ''));
    if (k >= 0) from = k + 1;
    return { rect, style: 'box' as const, color, pad: 2, from: saidAt + (k >= 0 ? words![k].t0 : i * 0.45), to };
  });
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
  const { b, voice } = j, off = s.off!, last = s.taps.at(-1)!, tap = nextBeat(j, at + 0.3, 0.5), to = nextBeat(j, Math.max(tap + 1, at + 0.25 + Math.max(voice.spoken ? voice.sec('why') : 0, readable(j, voice.text('why')))), 0.5);
  shoot(j, b, s.cam, wide, { at, beat: 'Without it', evidenceId: evidenceOf(j.idea, 'why') ?? j.shown!.contrast?.id, highlights: touched(j, s, last, tap, at), spans: playPins(s.cam.capture, [{ src: off.t0 - 0.2, at }, { src: off.t0, at: tap }, { src: off.rest, at: to }], true) });
  tapSound(j, b, tap, 0, { x: across(s, last) });
  voice.say(b, 'why', at + 0.12);
  headline(j, b, voice.text('why'), wide, { at: at + 0.05, to });
  b.beat('Without it', at);
  return to;
}
/** The outcome as the viewer saw it last, one line, and the name. */
function closing(j: Job, s: Scene, at: number, state: number): void {
  const { b, voice } = j, fin = outcome(s, state), need = closingSec(j);
  shoot(j, b, s.cam, fin, { at, spans: held(state, at, at + need), finger: false, beat: 'Last line', evidenceId: evidenceOf(j.idea, 'payoff') });
  b.beat('Last line', at);
  voice.say(b, 'button', at + 0.12);
  signOff(j, at, b.endOnBar(0.7), fin);
}

/** One unbroken camera move: on the finger, back for the consequence, in on the answer, and home to the first picture. */
function oneTake(j: Job, s: Scene, first: Framing, wide: Framing, handoff: number, late: boolean): void {
  const { b, voice } = j, c = s.cam.capture, loop = j.length === 'loop', last = s.taps.at(-1)!, move = Math.min(0.65, j.recipe.look.motion.camera);
  const pins: Pin[] = late ? [] : [{ src: s.start, at: handoff }], keys: ViewKey[] = [{ t: 0, view: first.view }], at: number[] = [], ease = j.recipe.look.motion.ease;
  const rel = (sec: number) => sec - handoff, go = (from: number, view: Vec3, to = from + move) => { if (keys.at(-1)!.view.some((v, i) => Math.abs(v - view[i]) > 0.5)) keys.push({ t: rel(from), view: keys.at(-1)!.view, ease }, { t: rel(to), view }); };
  let t = handoff;
  const before = late ? [] : s.taps.slice(0, -1);
  if (before.length) {
    const gaps = tapBeats(before.length, Math.max(2, before.length * 0.5));
    before.forEach((x, i) => { at.push(t); pins.push({ src: x.t0, at: t }); t += (gaps[i] ?? 0) * j.beat; });
  }
  const said = Math.max(0.55, readable(j, voice.text('turn'))), tap = late ? handoff : nextBeat(j, at.at(-1)! + 0.45 + said, 0.5);
  if (before.length) { pins.push({ src: s.ready, at: tap - 0.5 }); go(tap - said, closeOn(s, [last], wide).view, tap - said + Math.min(move, said - 0.1)); }
  pins.push({ src: last.t0, at: tap });
  // A loop has no time for the close-up: the change itself, seen whole, is the answer.
  const target = loop ? wide : onAnswer(s, first), told = speaks(s, target), back = tap + 0.12, inAt = loop ? back : nextBeat(j, back + move + 0.6, 0.5), arrive = inAt + move, undo = s.off && (loop || voice.has('why')) ? s.off : null;
  const names = voice.has('names') && !told ? readable(j, voice.text('names')) : 0, words = loop ? arrive : inAt + move * 0.6;
  // The name of the product shares the answer with it, long enough to be read and well before the loop closes.
  const hold = nextBeat(j, Math.max(arrive + (loop ? 1.1 : 1.15), words + names + (loop ? 0 : readable(j, voice.text('button')))), 0.5);
  go(back, wide.view); if (!loop) go(inAt, target.view);
  let end = hold + (undo ? 0 : loop ? 0 : 0.35);
  const offAt = undo ? (loop ? hold : nextBeat(j, hold + move + 0.15, 0.5)) : null;
  if (undo && offAt !== null) {
    // The same tap taken back brings the first picture back, so the cut can start again.
    end = Math.max(offAt + (loop ? 1.2 : 1), loop ? 0 : hold + readable(j, voice.text('why')) + 0.5);
    pins.push({ src: s.done, at: offAt - 0.4 }, { src: undo.t0, at: offAt }, { src: undo.rest, at: end });
    go(loop ? end - move - 0.03 : hold, first.view);
  } else pins.push({ src: s.done, at: hold }, { src: s.done, at: end });
  const shot = shoot(j, b, s.cam, first, { at: handoff, keys, beat: 'One take', evidenceId: evidenceOf(j.idea, 'payoff'), highlights: [...before.flatMap((x, i) => touched(j, s, x, at[i], handoff)), ...touched(j, s, last, tap, handoff), ...(offAt === null ? [] : touched(j, s, last, offAt, handoff)), ...(names && !s.tells ? lit(j, s, target, 'names', rel(words) + 0.2, rel(hold)) : [])], spans: playPins(c, pins, true) });
  const shown = b.timeOf(shot, last.shown) ?? tap + 0.13;
  before.forEach((x, i) => tapSound(j, b, at[i], i, { x: across(s, x) }));
  tapSound(j, b, tap, 9, { last: true, x: across(s, last) });
  verdict(j, s, shown);
  if (before.length) { counter(j, b, countdown(j, s, shot, before, at, handoff), tap - said, leftLabel(s, 2), first); headline(j, b, voice.text('turn'), first, { at: tap - said, to: shown, lines: 2 }); }
  const undone = loop && offAt !== null && s.off ? b.timeOf(shot, s.off.shown) ?? offAt + 0.13 : words;
  counter(j, b, [{ at: shown, n: s.left }], loop && offAt === null ? end : undone, leftLabel(s, s.left), first);
  if (loop && offAt !== null) counter(j, b, [{ at: undone, n: s.prev }], end, leftLabel(s, s.prev), first, true);
  paidAt(j, loop ? shown + 0.05 : arrive - 0.05);
  j.quiet.push({ from: Math.max(0.2, tap - (loop ? 0.7 : 1.1)), to: tap });
  if (loop) { if (offAt !== null) tapSound(j, b, offAt, 0, { x: across(s, last) }); else washBack(j, s, first); b.endOnBar(0.4); return; }
  // The product's name stands under these two lines, so they leave it room.
  const above: Framing = { ...first, words: [first.words[0], first.words[1], first.words[2], first.words[3] - 78 * b.layout.k] };
  if (names) headline(j, b, voice.text('names'), above, { at: words, to: words + names, lines: 2 });
  if (offAt === null) { const stop = b.endOnBar(0.8); headline(j, b, voice.text('button'), above, { at: words + names, to: stop, lines: 1 }); credit(j, b, words, stop, first); return; }
  const closed = b.endOnBar(0.35);
  headline(j, b, voice.text('button'), above, { at: words + names, to: hold, lines: 1 });
  credit(j, b, words, hold, first);
  tapSound(j, b, offAt, 0, { x: across(s, last) });
  // The first line returns with the first picture: the last frame is the first one.
  headline(j, b, voice.text('why'), first, { at: hold, to: closed - 0.4 });
  headline(j, b, voice.text('o:own'), first, { at: closed - 0.4, to: closed, on: true });
  b.beat('Taken back', offAt);
}
/** Runs the film back to the first picture when there is no tap that undoes the last one. */
function washBack(j: Job, s: Scene, first: Framing): void { shoot(j, j.b, s.cam, first, { at: j.b.now, spans: rewind([s.done, s.ready], 0.3), finger: false, beat: 'Back to the start' }); }

/** Three numbered steps anyone can repeat. The last one is the answer itself. */
function steps(j: Job, s: Scene, wide: Framing, handoff: number): number {
  const { b, voice } = j, c = s.cam.capture, before = s.taps.slice(0, -1), split = Math.max(1, Math.ceil(before.length / 3)), g = j.beat * [0.5, 1, 2].reduce((x, y) => (Math.abs(y * j.beat - 0.5) < Math.abs(x * j.beat - 0.5) ? y : x));
  const need = (id: string, least: number) => Math.max(least, voice.spoken ? voice.sec(id) + 0.35 : 0, readable(j, voice.text(id)));
  const step = (n: number, at: number, to: number, fr: Framing) => { numbered(j, b, n, voice.text(`step${n}`), at, to, fr); voice.say(b, `step${n}`, at + 0.12); b.beat(`Step ${n}`, at); if (n > 1) b.accent('move', at); };
  // Step one: the first choices, close enough to read the names. The finger is on its way when the opening ends.
  const rows = rowsOf(s, s.taps.slice(0, 3)), head = s.offered && s.offered[1] < rows[1] && rows[1] - s.offered[1] < 60 ? s.offered[1] : rows[1], one = s.f.shared([rows[0], head, rows[2], rows[1] + rows[3] - head], { sec: [s.start, before[split - 1].rest], pad: 6, like: wide }), at1 = Array.from({ length: split }, (_, i) => handoff + (j.b.opening?.duration === b.frame(handoff) ? 0 : 0.45) + i * g), end1 = nextBeat(j, Math.max(at1.at(-1)! + 0.6, handoff + need('step1', 1.4)), 0.5);
  shoot(j, b, s.cam, one, { at: handoff, beat: 'Step 1', evidenceId: evidenceOf(j.idea, 'step'), highlights: before.slice(0, split).flatMap((t, i) => touched(j, s, t, at1[i], handoff)), spans: playPins(c, [{ src: Math.min(s.start, before[0].t0 - 0.4), at: handoff }, ...before.slice(0, split).map((t, i): Pin => ({ src: t.t0, at: at1[i] })), { src: before[split - 1].rest, at: end1 }].filter((p, i, all) => !i || p.at > all[i - 1].at - 1e-6)) });
  step(1, handoff, end1, one);
  // Step two: the rest at a steady pace, with the whole board and the last one included.
  const rest = s.taps.slice(split), at2 = rest.map((_, i) => nextBeat(j, end1 + 0.4, 0.5) + i * g), end2 = nextBeat(j, Math.max(at2.at(-1)! + 1.1, end1 + need('step2', 1.6)), 0.5);
  const two = shoot(j, b, s.cam, wide, { at: end1, transition: 'cut', beat: 'Step 2', evidenceId: evidenceOf(j.idea, 'turn') ?? evidenceOf(j.idea, 'payoff'), highlights: rest.flatMap((t, i) => touched(j, s, t, at2[i], end1)), spans: playPins(c, [{ src: before[split - 1].rest, at: end1 }, ...rest.map((t, i): Pin => ({ src: t.t0, at: at2[i] })), { src: s.done, at: end2 }], true) });
  step(2, end1, end2, wide);
  [...at1, ...at2].forEach((t, i) => tapSound(j, b, t, i, { last: i === s.taps.length - 1, x: across(s, s.taps[i]) }));
  verdict(j, s, b.timeOf(two, s.taps.at(-1)!.shown) ?? at2.at(-1)! + 0.13);
  // Step three is one shot: what to read, and what it says here.
  const area = onAnswer(s), end3 = nextBeat(j, end2 + need('step3', 1.5), 0.5);
  shoot(j, b, s.cam, area, { at: end2, spans: held(s.done, end2, end3), drift: 0.025, finger: false, transition: flourish(j, true), beat: 'Step 3', evidenceId: evidenceOf(j.idea, 'payoff'), highlights: s.tells ? [] : lit(j, s, area, 'step3', 0.12, end3 - end2) });
  step(3, end2, end3, area);
  paidAt(j, end2 + 0.1);
  return end3;
}

// ───────────────────────────── two results at once ─────────────────────────────

interface Halves { boxes: [Rect, Rect]; view: Vec3; words: Framing; film(b: CutBuilder, half: 0 | 1, o: { at: number; spans: ReturnType<typeof held>; finger?: boolean; beat?: string; evidenceId?: string }): CaptureClip; label(b: CutBuilder, half: 0 | 1, text: string, at: number, to: number): void }
/** Each half has a strip of its own above it for its name, so nothing stands on the result that is being compared. */
function halves(j: Job, s: Scene): Halves {
  const { b } = j, words = s.f.shared(s.stated ? unionRect([s.board, s.stated]) : s.board, { sec: s.done }), full: Rect = words.box ?? b.layout.picture, k = b.layout.k, top = Math.max(full[1], b.layout.safe[1]), region: Rect = [full[0], top, full[2], full[1] + full[3] - top], gap = Math.round(16 * k), strip = Math.round(96 * k), floor = Math.min(region[1] + region[3], s.f.wide ? b.height : b.layout.safe[1] + b.layout.safe[3] + 24 * k);
  const side = b.width > b.height, w = side ? (region[2] - gap) / 2 : region[2], h = side ? region[3] - strip : (floor - region[1] - gap) / 2 - strip, y = region[1] + strip;
  const boxes: [Rect, Rect] = [[region[0], y, w, h], side ? [region[0] + w + gap, y, w, h] : [region[0], y + h + gap + strip, w, h]].map((r) => r.map(Math.round)) as [Rect, Rect];
  // The tap with its result when both fit, or else the result alone: that is what the two differ in.
  const page = s.cam.at(s.done).width, last = s.taps.at(-1)!.rect, result = s.stated ?? unionRect([s.answer, ...s.spots]), whole = unionRect([last, result]), focus = (whole[3] + 14) * (w / h) <= page ? whole : result;
  const width = Math.min(page, Math.max(focus[2] + 14, (focus[3] + 14) * (w / h)));
  const view: Vec3 = [Math.min(page - width / 2, Math.max(width / 2, focus[0] + focus[2] / 2)), focus[1] + focus[3] / 2, width];
  return {
    boxes, view, words,
    film: (q, half, o) => { band(j, q, o.at, o.at + 0.1, words.ground); return q.captureClip(s.cam.capture.id, { at: o.at, spans: o.spans, role: half ? 'detail' : 'picture', box: boxes[half], view, matte: words.matte, sounds: false, transition: null, pointer: o.finger ? { color: pointerColour(words.matte, j.recipe.look) } : { style: 'none' }, beat: o.beat, evidenceId: o.evidenceId }); },
    label: (q, half, text, at, to) => {
      const r = boxes[half], x = Math.round(Math.max(r[0], s.f.wide ? r[0] + 28 * k : words.words[0]));
      q.text(text, { at, to, role: 'label', style: { ...j.recipe.look.type.callout }, spot: { x, y: Math.round(r[1] - strip / 2), anchor: [0, 0.5], align: 'left', maxWidth: r[2] - (x - r[0]) - 28 * k, maxHeight: strip, maxLines: 1 }, animIn: at > 0 ? j.recipe.look.motion.labelIn : undefined });
    },
  };
}
const withLabel = (s: Scene, on: boolean) => `${on ? 'With' : 'Without'} ${called(s.last.name, s.people)}`;
/** Both halves show the same picture: everything chosen but the last one. */
function sidesStart(j: Job, s: Scene): Start {
  const h = halves(j, s);
  const both = (lower: number) => (b: CutBuilder, from: number, to: number) => { for (const i of [0, 1] as const) h.film(b, i, { at: from, spans: held(i ? lower : s.ready, from, to) }); if (lower === s.done) { h.label(b, 0, withLabel(s, false), from, to); h.label(b, 1, withLabel(s, true), from, to); } };
  return { framing: { ...h.words, box: undefined, view: h.view }, at: s.ready, coming: false, hold: both(s.ready), result: both(s.done) };
}
/** `answer` shows the result once more on its own, for cuts that are about the comparison. */
function sideBySide(j: Job, s: Scene, handoff: number, answer: boolean): number {
  const { b, voice } = j, c = s.cam.capture, h = halves(j, s), last = s.taps.at(-1)!;
  const saidWithout = handoff + 0.1, tap = nextBeat(j, Math.max(handoff + 1.2, voice.spoken ? saidWithout + voice.sec('without') + 0.2 : 0, handoff + readable(j, voice.text('without')))), closeAt = nextBeat(j, tap + Math.max(2, voice.spoken ? voice.sec('with') + 0.6 : 0), 0.5);
  h.film(b, 0, { at: handoff, spans: held(s.ready, handoff, closeAt), beat: 'Without', evidenceId: evidenceOf(j.idea, 'problem') });
  const live = h.film(b, 1, { at: handoff, finger: true, beat: 'With', evidenceId: evidenceOf(j.idea, 'payoff'), spans: playPins(c, [{ src: s.ready, at: handoff }, { src: last.t0, at: tap }, { src: s.done, at: closeAt }], true) });
  const shown = b.timeOf(live, last.shown) ?? tap + 0.13;
  h.label(b, 0, withLabel(s, false), handoff, closeAt); h.label(b, 1, withLabel(s, true), tap, closeAt);
  tapSound(j, b, tap, 9, { last: true, x: across(s, last) });
  verdict(j, s, shown);
  voice.say(b, 'without', saidWithout); headline(j, b, voice.text('without'), h.words, { at: handoff, to: tap });
  voice.say(b, 'with', shown + 0.1); headline(j, b, voice.text('with'), h.words, { at: tap, to: closeAt });
  b.beat('Side by side', handoff);
  j.quiet.push({ from: Math.max(0.2, tap - 1), to: tap });
  if (!answer) return closeAt;
  const next = nextBeat(j, closeAt + 1.4, 0.5);
  theAnswer(j, s, onAnswer(s), closeAt, next, null);
  return next;
}

// ───────────────────────────── openings ─────────────────────────────

const HYPOTHESIS: Record<OpeningId, [string, string]> = {
  how: ['The how-to', 'Saying what will be learned should bring people who search for it, and more of them should save it.'],
  dare: ['The odds', 'A visible constraint and an open question should keep more people past three seconds than the answer does.'],
  count: ['The count', 'A number that is about to change should hold people until it stops changing.'],
  plan: ['The one who plans', 'Naming a situation people have been in should earn more sends than the numbers do.'],
  answer: ['The answer first', 'Showing the result at once should raise early watch time if people care how it came about.'],
  last: ['One tap before the end', 'Starting right before the turn should lose fewer viewers in the first two seconds than starting from the beginning.'],
  everyone: ['Everybody knows one', 'A line people can say about their own group should earn more sends than one about the page.'],
};
/** Seconds the film takes to run back from the answer: long enough to be seen as going back. */
const backFor = (s: Scene, late: boolean): number => (late ? 0.3 : Math.min(0.72, Math.max(0.63, 0.1 * (s.taps.length + 1))));
/** Every opening ends on the same picture: the one the body picks up, a moment before the next tap. */
function opening(j: Job, s: Scene, wide: Framing, start: Start, id: OpeningId, said: string): OpeningSpec {
  const [label, hypothesis] = HYPOTHESIS[id], { framing } = start, ease = j.recipe.look.motion.ease, late = start.at >= s.ready - 0.1, text = j.voice.text(said), lead = start.coming ? LEAD : 0;
  const spans = (from: number, to: number) => (start.coming ? arriving(s.cam.capture, start.at, from, to) : held(start.at, from, to));
  /** Marks what a word names while it is said, or one thing after another in a silent cut. */
  const named = (marks: { word: RegExp; rect: Rect }[], sec: number): HighlightSpec[] => {
    const words = j.voice.words(said), now = s.cam.at(start.at), [, top, , high] = s.f.visible(framing, true);
    // What lies outside the picture cannot be pointed at.
    marks = marks.filter(({ rect: r }) => r[1] >= top - 2 && r[1] + r[3] <= top + high + 2);
    return marks.map(({ word, rect }, i) => { const k = words?.findIndex((w) => word.test(w.text)) ?? -1, from = k >= 0 ? words![k].t0 : 0.2 + i * 0.75; return { rect, style: 'box' as const, color: markColour(now, rect, j.recipe.look), pad: 3, from: Math.max(0.1, from), to: Math.min(sec, from + 0.85) }; });
  };
  const noun = (w: string) => new RegExp(`^${w.split(' ').at(-1)}`, 'i'), people = unionRect(s.taps.map((t) => t.label)), things = s.offered;
  return {
    label, hypothesis,
    build: (b, sec) => {
      const still = (from: number, to: number, keys: ViewKey[], highlights?: HighlightSpec[]) => shoot(j, b, s.cam, framing, { at: from, spans: spans(from, to), keys, beat: label, highlights });
      if (id === 'answer' && !start.hold) {
        // Where words stand on the page's own ground, the outcome is framed below them; close up they would cover it.
        const target = s.f.bleed && !s.f.wide ? outcome(s) : onAnswer(s, s.f.page ? framing : undefined), back = backFor(s, late), cut = b.sec(b.frame(sec - back - lead));
        shoot(j, b, s.cam, target, { at: 0, spans: held(s.done, 0, cut), keys: s.f.arrive(target, cut, s.done), finger: false, beat: 'The answer', highlights: s.spots.length && s.left ? lit(j, s, target, said, 0.3, cut) : [{ rect: s.answer, style: 'box', color: markColour(s.cam.at(s.done), s.answer, j.recipe.look), from: 0.3, to: cut, pad: 4 }] });
        const states = late ? [s.done, s.ready] : [s.done, ...s.taps.slice(0, -1).map((t) => t.rest).reverse(), s.start], counts = late ? [s.left, s.prev] : [s.left, ...s.taps.slice(0, -1).map((t) => t.left).reverse(), s.of], home = late ? framing : wide;
        shoot(j, b, s.cam, home, { at: cut, spans: rewind(states, sec - lead - cut), finger: false, beat: 'Back to the start' });
        if (lead) still(b.now, sec, [{ t: 0, view: framing.view }]);
        b.sfx('whoosh', { at: cut + back * 0.6, dur: 0.6, gain: -6 });
        headline(j, b, text, target, { at: 0, to: late ? sec : cut });
        // The count runs back with the picture, so nobody takes the rewind for a glitch.
        const step = (sec - lead - cut) / states.length;
        if (!late) counter(j, b, counts.map((n, i) => ({ at: cut + i * step, n })).filter((v, i, all) => !i || v.n !== all[i - 1].n), sec, leftLabel(s, 2), home, true);
        j.voice.say(b, said, 0.05);
        return;
      }
      if (start.hold && start.result && id === 'answer') { start.result(b, 0, sec - 0.5); start.hold(b, sec - 0.5, sec); }
      else if (start.hold) start.hold(b, 0, sec);
      else if (id === 'plan') {
        // Close enough to see whose rows these are, then back until everything is in the picture.
        const tight = s.f.shared(things && things[1] < people[1] ? [people[0], things[1], people[2], people[1] + people[3] - things[1]] : people, { sec: s.start, pad: 8, like: framing, least: 236 }), far = tight.view[2] < framing.view[2] * 0.94;
        still(0, sec, far ? [{ t: 0, view: tight.view }, { t: Math.max(0.5, sec - lead - 0.95), view: [tight.view[0], tight.view[1], tight.view[2] * 0.985], ease }, { t: sec - lead - 0.1, view: framing.view }] : s.f.arrive(framing, sec, start.at), far ? undefined : named([{ word: noun(s.inputs.many), rect: people }], sec));
      } else {
        const last = s.taps.at(-1)!, own = { word: new RegExp(`^${plain(s.last.name).slice(0, 12)}`, 'i'), rect: last.label }, marks = id === 'last' ? [...(s.waiting ? [{ word: noun(s.options.one.replace(/y$/, '')), rect: s.waiting }] : []), own] : id === 'everyone' ? [{ word: /^group/i, rect: people }, own] : id === 'dare' || id === 'how' ? [{ word: noun(s.inputs.many), rect: people }, ...(things ? [{ word: noun(s.options.one.replace(/y$/, '')), rect: things }] : [])] : things ? [{ word: noun(s.options.one.replace(/y$/, '')), rect: things }] : [];
        still(0, sec, start.still ? [{ t: 0, view: framing.view }] : s.f.arrive(framing, sec, start.at), named(id === 'how' ? marks.reverse() : marks, sec));
      }
      headline(j, b, text, framing, { at: 0, to: sec });
      j.voice.say(b, said, 0.05);
    },
  };
}
