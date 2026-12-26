/**
 * Cuts about asking a page something: put values in, watch the answer, change one thing, watch it again. The same beats are shot
 * as quick cuts between hand and result, or as one camera that walks from the field to the answer and back.
 */
import type { Rect, Vec3 } from '@cut/core';
import { readingSec, unionRect, type CutBuilder, type OpeningSpec } from '@cut/director';
import type { FactStep } from '../evidence.ts';
import { restUntil, stepTime, trialsOf, type Shown, type Trial } from '../story/demo.ts';
import { answerLine, askLine, askParts, type Asked, type Shape } from '../story/shapes.ts';
import { Many, say, sentence } from '../story/say.ts';
import type { Framing } from './frame.ts';
import { breath, counted, credit, evidenceOf, flourish, headline, line, nextBeat, readable, type Job, type Laid } from './job.ts';
import { headlineOf, typeIn } from './look.ts';
import { held, playPins, rewind, type Pin } from './time.ts';
import type { Said } from './voice.ts';

/** One line on screen with the fields it is about. */
interface Ask { id: string; steps: FactStep[] }
interface Round { trial: Trial; asks: Ask[]; /** Film seconds: the first sign of the new result, its final form, and how long it stays. */ first: number; lands: number; rest: number; answer: Rect }

// ───────────────────────────── lines ─────────────────────────────

type OpeningId = 'ask' | 'answer' | 'guess' | 'flip';
const OWN: Partial<Record<Shape, OpeningId>> = { question: 'ask', howto: 'ask', found: 'ask', guess: 'guess', flip: 'flip', outcome: 'answer' };
const openingsFor = (shape: Shape, rounds: number): OpeningId[] => { const own = OWN[shape] ?? 'ask'; return [own, ...(['answer', 'guess', 'ask', 'flip'] as const).filter((x) => x !== own && (x !== 'flip' || rounds > 1))].slice(0, 3); };
const lineId = (id: OpeningId, i: number) => (i ? `o:${id}` : 'o:own');

export function answerLines(j: Pick<Job, 'idea' | 'shown' | 'shape'>, asked: Asked | null): Said[] {
  const s = j.shown!, trials = trialsOf(s.facts), steps = s.facts.steps, out: Said[] = [], o = s.facts.options, last = trials.at(-1)!, end = answerLine(last, s);
  // Lines edited on the idea win; the order of its beats is the order of the rounds.
  const own = j.idea.beats.filter((b) => /^(attempt|turn)$/.test(b.role) && b.line && b.line !== 'Here is what went in.'), told = j.idea.beats.filter((b) => /^(proof|payoff)$/.test(b.role));
  trials.forEach((t, i) => {
    const pieces = askParts(t, i, steps), whole = askLine(t, i, steps), mine = own[i]?.line;
    if (mine && mine !== whole) out.push({ id: `ask${i}:0`, text: mine }); else pieces.forEach((p, k) => out.push({ id: `ask${i}:${k}`, text: p.text }));
    out.push({ id: `answer${i}`, text: told[i]?.line || answerLine(t, s) || '' });
  });
  const openings: Record<OpeningId, string> = {
    ask: asked?.text ?? (o ? `${Many(o.count, o)}. How many fit?` : trials.length > 1 ? `One page, ${say(new Set(trials.map((t) => t.said)).size)} answers.` : 'What does this do?'),
    answer: `${end ?? 'It works it out.'} Here is what went in.`, guess: 'Guess before the page answers.', flip: 'Change one thing, and the answer changes.',
  };
  openingsFor(j.shape, trials.length).forEach((id, i) => out.push({ id: lineId(id, i), text: i ? sentence(openings[id]) : j.idea.hook }));
  out.push({ id: 'button', text: line(j.idea, 'button') }, { id: 'pause', text: 'Your guess?' });
  return out.filter((l) => l.text.trim());
}

// ───────────────────────────── the scene ─────────────────────────────

const fieldOf = (s: Shown, st: FactStep): Rect => { const e = s.film.events.find((x) => x.stepId === st.id && x.rect); return e?.rect ?? s.film.anchors.find((a) => a.label === st.name)?.track.at(-1)?.rect ?? [0, 0, s.film.viewport.width, 60]; };
/** A field with the caption that usually sits above or beside it. */
const withCaption = (r: Rect): Rect => [r[0], Math.max(0, r[1] - 26), r[2], r[3] + 26];

async function readRounds(j: Job): Promise<{ rounds: Round[]; result: Rect; start: number }> {
  const s = j.shown!, c = s.film, trials = trialsOf(s.facts), dir = j.ctx.projectDir;
  const resultAt = (sec: number): Rect => j.b.anchorRect(c.id, 'result', sec) ?? j.b.anchorRect(c.id, 'options', sec) ?? [0, 0, c.viewport.width, c.viewport.height * 0.6];
  const rounds: Round[] = [];
  for (const [i, t] of trials.entries()) {
    const own = c.events.filter((e) => e.stepId === t.last.id), changes = own.filter((e) => e.type === 'change'), base = stepTime(c, t.last.id), rest = restUntil(c, t.last.id), area = resultAt(rest);
    const big = await headlineOf(dir, c, rest, area), type = await typeIn(dir, c, rest, area);
    rounds.push({ trial: t, asks: askParts(t, i, s.facts.steps).map((p, k) => ({ id: `ask${i}:${k}`, steps: p.steps })), first: changes[0]?.t ?? base.shown, lands: changes.at(-1)?.t ?? base.shown, rest, answer: big && type && type[2] <= big[2] * 1.7 && type[3] <= big[3] * 4 ? type : big ?? area });
  }
  return { rounds, result: resultAt(c.durationSec), start: Math.max(0, stepTime(c, trials[0].steps[0].id).t0 - 0.06) };
}

// ───────────────────────────── the body ─────────────────────────────

interface Segment { kind: 'ask' | 'answer'; round: number; from: number; to: number; pins: Pin[]; framing: Framing; text: string; evidenceId?: string; spoken?: string }

export async function directAnswers(j: Job): Promise<Laid> {
  const s = j.shown!, { b, f, voice } = j, { rounds, result, start } = await readRounds(j), take = j.recipe.destination === 'reels', c = s.film;
  const fields = (a: Ask) => unionRect(a.steps.map((st) => withCaption(fieldOf(s, st)))), everything = unionRect([...rounds[0].asks.map(fields), result]);
  const first = f.shared(rounds[0].asks.length > 1 ? unionRect(rounds[0].asks.map(fields)) : everything[3] < f.roomFor(everything) ? everything : fields(rounds[0].asks[0]));
  f.settle(first);
  for (const st of s.facts.steps) if (st.action === 'type' && st.value) counted(j, `${st.value} was typed into ${st.name}.`, c.id, st.t0, st.t1);
  if (rounds.length > 1) counted(j, `The page gave ${rounds.length} answers, ${new Set(rounds.map((r) => r.trial.said)).size} of them different.`, c.id, start, rounds.at(-1)!.rest);

  const ids = openingsFor(j.shape, rounds.length), needs = ids.map((id, i) => Math.max(voice.spoken ? voice.sec(lineId(id, i)) + 0.14 : 0, readingSec(voice.text(lineId(id, i))) * 0.86));
  const handoff = nextBeat(j, Math.max(1.8, ...needs));
  b.openingUntil(handoff);

  // Lay the rounds out in time first; how they are filmed comes after.
  const segs: Segment[] = [], guessing = j.shape === 'guess', pauses: { from: number; to: number }[] = [];
  let at = handoff;
  rounds.forEach((r, i) => {
    r.asks.forEach((a, k) => {
      const lastAsk = k === r.asks.length - 1, said = i > 0 && voice.spoken, text = voice.text(a.id);
      const act = a.steps.length * (a.steps[0].action === 'type' ? 0.55 : 0.5) + 0.3, need = Math.max(act, said ? voice.sec(a.id) + 0.15 : 0, f.bleed || !lastAsk ? readable(j, text) : 0);
      const from = at, pins: Pin[] = [], stepAt = (n: number) => from + 0.22 + (n * (need - 0.3)) / a.steps.length;
      const firstT = stepTime(c, a.steps[0].id).t0;
      pins.push({ src: Math.max(start, firstT - 0.05), at: from }, ...a.steps.map((st, n): Pin => ({ src: stepTime(c, st.id).t0, at: stepAt(n) })));
      let to = nextBeat(j, from + need, 0.5);
      if (lastAsk && guessing && i === 0) {
        // Everything is in but the answer: stop there, and give three beats to guess.
        const stop = nextBeat(j, from + (a.steps.length - 1) * 0.55 + 0.5, 0.5), go = nextBeat(j, Math.max(stop + 1.4, from + readable(j, `${text} ${voice.text('pause')}`)));
        pins.splice(1, pins.length, ...a.steps.map((st, n): Pin => ({ src: stepTime(c, st.id).t0, at: from + 0.22 + n * 0.55 })), { src: r.first - 0.04, at: stop }, { src: r.first - 0.04, at: go - 0.08 });
        pauses.push({ from: stop, to: go });
        to = go;
      }
      pins.push({ src: lastAsk ? r.lands : stepTime(c, r.asks[k + 1].steps[0].id).t0 - 0.05, at: to });
      const area = fields(a), both = unionRect([area, result]);
      const framing = i === 0 && r.asks.length === 1 ? first : both[3] < 230 ? f.shared(both, { like: first }) : f.shared(area, { pad: 16, like: first });
      segs.push({ kind: 'ask', round: i, from, to, pins, framing, text, spoken: said ? a.id : undefined, evidenceId: evidenceOf(j.idea, i ? 'turn' : 'attempt') });
      at = to;
    });
    const end = i === rounds.length - 1, said = `answer${i}`, to = nextBeat(j, at + Math.max(end ? 1.9 : 1.35, voice.spoken ? voice.sec(said) + 0.4 : 0), 0.5);
    segs.push({ kind: 'answer', round: i, from: at, to, pins: [{ src: r.lands, at }, { src: Math.max(r.lands + 0.02, r.rest), at: to }], framing: f.close(r.answer, { pad: 22 }), text: voice.text(said), spoken: voice.spoken ? said : undefined, evidenceId: evidenceOf(j.idea, end ? 'payoff' : 'proof') ?? evidenceOf(j.idea, 'payoff') });
    at = to;
  });

  const look = { matte: f.ground } as const, bodyEnd = at;
  if (take) {
    const keys: { t: number; view: Vec3 }[] = [{ t: 0, view: first.view }], move = Math.min(0.7, j.recipe.look.motion.camera), pins: Pin[] = [];
    segs.forEach((g, i) => {
      const goal = g.kind === 'answer' ? g.framing.view : g.framing.view, go = Math.max(0, g.from - handoff - (g.kind === 'answer' ? move * 0.35 : 0));
      if (i) keys.push({ t: Math.max(keys.at(-1)!.t, go), view: keys.at(-1)!.view }, { t: go + move, view: goal });
      g.pins.forEach((p) => { if (!pins.length || p.at > pins.at(-1)!.at + 1e-6) pins.push({ src: Math.max(p.src, pins.at(-1)?.src ?? 0), at: p.at }); });
    });
    b.captureClip(c.id, { ...look, at: handoff, box: first.box, viewKeys: keys.map((k) => ({ ...k, ease: j.recipe.look.motion.ease })), transition: null, beat: 'One take', evidenceId: evidenceOf(j.idea, 'payoff'), spans: playPins(c, pins) });
  } else for (const g of segs) b.captureClip(c.id, { ...look, at: g.from, box: g.framing.box, view: g.framing.view, drift: g.kind === 'answer' ? 0.035 : 0.02, transition: g.kind === 'answer' && g.round === rounds.length - 1 ? flourish(j, true) : null, ...(g.kind === 'answer' ? { pointer: { style: 'none' as const } } : {}), beat: g.kind === 'ask' ? (g.round ? 'The change' : 'What goes in') : 'The answer', evidenceId: g.evidenceId, spans: playPins(c, g.pins) });

  const teach = j.shape === 'howto';
  segs.forEach((g, i) => {
    const late = take && g.kind === 'answer' ? 0.25 : 0;
    b.beat(g.kind === 'ask' ? (g.round ? 'The change' : 'What goes in') : g.round === rounds.length - 1 ? 'The answer' : 'An answer', g.from);
    if (g.kind === 'ask') {
      // The question stays up while its answer appears: that is how the two are connected. A close-up that fills the frame has no room for it.
      const pause = pauses.find((p) => p.from >= g.from && p.to <= g.to), next = segs[i + 1], until = next?.kind === 'answer' && (take || !f.bleed) ? next.to : g.to;
      const words = pause ? `${g.text} ${voice.text('pause')}` : g.text;
      if (teach) b.step(1 + segs.slice(0, i).filter((x) => x.kind === 'ask').length, g.text.replace(/\.$/, ''), { at: g.from, to: until, spot: f.spot(g.framing.words) }); else headline(j, b, words, g.framing, { at: g.from, to: until });
      if (pause) for (let t = pause.from; t < pause.to - 0.05; t += j.beat) b.sfx('tick', { at: t, gain: 4 });
      if (g.spoken) voice.say(b, g.spoken, g.from + 0.08, { silent: true });
    } else {
      if (g.round === rounds.length - 1) { b.payoff({ at: g.from + 0.08 + late, text: j.idea.payoff, evidenceId: evidenceOf(j.idea, 'payoff') }); b.accent('reveal', g.from); j.covers.push({ at: g.from + 0.5, label: 'The answer' }); } else b.sfx('pop', { at: g.from, gain: 1 });
      if (g.spoken) voice.say(b, g.spoken, g.from + 0.16, { silent: true });
    }
  });

  // The whole outcome once more, with what was asked, and one last line.
  const lastR = rounds.at(-1)!, area = unionRect([fields(lastR.asks.at(-1)!), lastR.answer]), fin = take ? segs.at(-1)!.framing : f.shared(area[3] < f.roomFor(area) ? area : lastR.answer, { pad: 16 });
  const need = Math.max(voice.spoken ? voice.sec('button') : 0, readable(j, voice.text('button'))) + 0.6;
  b.captureClip(c.id, { ...look, at: bodyEnd, spans: held(lastR.rest, bodyEnd, bodyEnd + need), box: take ? first.box : fin.box, view: fin.view, sounds: false, pointer: { style: 'none' }, transition: null, beat: 'Last line', evidenceId: evidenceOf(j.idea, 'payoff') });
  b.beat('Last line', bodyEnd);
  voice.say(b, 'button', bodyEnd + 0.12, { silent: true });
  const wash = take ? 0.4 : 0;
  if (wash) { b.captureClip(c.id, { ...look, at: b.now, spans: rewind([lastR.rest, ...rounds.slice(0, -1).map((r) => r.rest).reverse(), start], wash), box: first.box, view: first.view, sounds: false, pointer: { style: 'none' }, transition: null, beat: 'Back to the start' }); b.sfx('whoosh', { at: b.now - wash * 0.5, dur: 0.5, gain: -7 }); }
  const end = b.endOnBar(take ? 0.5 : 1.3), room: Framing = { ...fin, words: [fin.words[0], fin.words[1], fin.words[2], fin.words[3] - 84 * b.layout.k] };
  headline(j, b, voice.text('button'), room, { at: bodyEnd + 0.05, to: end - wash, lines: 2, v: 0, stay: true });
  credit(j, b, bodyEnd + 0.4, end - wash, fin);
  breath(j, pauses.length ? pauses : [{ from: Math.max(handoff, segs.at(-1)!.from - 0.7), to: segs.at(-1)!.from }]);
  return { handoff, openings: ids.map((id, i) => opening(j, rounds, first, start, id, lineId(id, i))) };
}

// ───────────────────────────── openings ─────────────────────────────

const HYPOTHESIS: Record<OpeningId, [string, string]> = {
  ask: ['The question', 'People who have this question should stay for the answer longer than people who are shown a tool.'],
  answer: ['The answer first', 'Showing the result at once should raise early watch time if people care how it came about.'],
  guess: ['A guess first', 'Viewers who commit to a guess should stay to check it, which shows as a flatter curve up to the answer.'],
  flip: ['Two answers', 'Two different answers side by side should stop more people than one question on its own.'],
};
function opening(j: Job, rounds: Round[], first: Framing, start: number, id: OpeningId, said: string): OpeningSpec {
  const c = j.shown!.film, [label, hypothesis] = HYPOTHESIS[id], { f } = j, last = rounds.at(-1)!, off = { matte: f.ground, sounds: false, transition: null } as const;
  return {
    label, hypothesis,
    build: (b: CutBuilder, sec: number) => {
      f.paint(b, sec);
      const back = 0.36, cut = sec - back - 0.36, states = [last.rest, ...rounds.slice(0, -1).map((r) => r.rest).reverse(), start];
      const home = () => { b.captureClip(c.id, { ...off, at: cut, spans: rewind(states, back), box: first.box, view: first.view, pointer: { style: 'none' }, beat: 'Back to the start' }); b.captureClip(c.id, { ...off, spans: held(start, b.now, sec), box: first.box, view: first.view, beat: 'Before anything is typed' }); b.sfx('whoosh', { at: cut + back * 0.6, dur: 0.5, gain: -6 }); };
      if (id === 'answer') { const target = f.close(last.answer, { pad: 22 }); b.captureClip(c.id, { ...off, at: 0, spans: held(last.rest, 0, cut), box: target.box, view: target.view, drift: 0.05, pointer: { style: 'none' }, beat: 'The answer' }); home(); }
      else if (id === 'flip') {
        // Every answer in turn, on the beat: same place, same framing, different words.
        const target = f.close(unionRect(rounds.map((r) => r.answer)), { pad: 22 }), n = Math.max(rounds.length, Math.floor(cut / 0.7)), at = (k: number) => (k * cut) / n;
        for (let k = 0; k < n; k++) { b.captureClip(c.id, { ...off, at: at(k), spans: held(rounds[k % rounds.length].rest, at(k), at(k + 1)), box: target.box, view: target.view, pointer: { style: 'none' }, beat: 'One answer, then another' }); if (k) b.sfx('tick', { at: at(k), gain: 3 }); }
        home();
      } else { const [x, y, w] = first.view; b.captureClip(c.id, { ...off, at: 0, spans: held(start, 0, sec), box: first.box, viewKeys: [{ t: 0, view: [x, y, w * (id === 'guess' ? 1.07 : 1.04)], ease: 'linear' }, { t: sec, view: first.view }], beat: label }); }
      headline(j, b, j.voice.text(said), first, { at: 0, to: sec });
      j.voice.say(b, said, 0.05, { silent: true });
    },
  };
}
