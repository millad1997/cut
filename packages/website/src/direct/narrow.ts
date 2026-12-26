/**
 * Cuts about choosing until something is left. The taps are the rhythm, the count is the score, and everything leads to the
 * last tap. `race` follows the choices from the first one, `turn` starts one tap before the end, `sides` compares, `steps` teaches.
 */
import type { Rect } from '@cut/core';
import { readingSec, unionRect, type CutBuilder, type OpeningSpec } from '@cut/director';
import { restUntil, stepTime } from '../story/demo.ts';
import { called, narrowingOf, type Narrowing } from '../story/shapes.ts';
import { Many, allOf, many, say, sentence } from '../story/say.ts';
import type { Framing } from './frame.ts';
import { breath, counted, counter, credit, evidenceOf, headline, line, nextBeat, tapSound, type Job, type Laid } from './job.ts';
import { headlineOf } from './look.ts';
import { playPins, rewind, tapBeats, type Pin } from './time.ts';
import type { Said } from './voice.ts';

interface Scene extends Narrowing {
  /** Film seconds of every choice. */
  taps: { id: string; name: string; t0: number; shown: number; rest: number; point: [number, number]; rect: Rect; left: number }[];
  start: number; done: number;
  off: { t0: number; shown: number; rest: number } | null; on: { t0: number; shown: number; rest: number } | null;
  board: Rect; options: Rect | null; result: Rect | null; answer: Rect;
}

const rectOf = (j: Job, id: string, sec: number): Rect | null => j.b.anchorRect(j.cam.capture.id, id, sec);
export async function readScene(j: Job): Promise<Scene> {
  const s = j.shown!, n = narrowingOf(s)!, c = j.cam.capture;
  const taps = n.steps.map((st) => {
    const t = stepTime(c, st.id), e = c.events.find((x) => x.stepId === st.id && x.point), own = c.anchors.find((a) => a.id.startsWith('control-') && a.label === st.name);
    const rect = e?.rect ?? (own ? rectOf(j, own.id, t.t0) : null) ?? [0, 0, c.viewport.width, 40];
    return { id: st.id, name: st.name, t0: t.t0, shown: t.shown, rest: restUntil(c, st.id), rect: rect as Rect, point: (e?.point ?? [rect[0] + rect[2] / 2, rect[1] + rect[3] / 2]) as [number, number], left: st.left! };
  });
  const again = (suffix: string) => { const id = `${n.last.id}${suffix}`; if (!c.events.some((e) => e.stepId === id)) return null; const t = stepTime(c, id); return { t0: t.t0, shown: t.shown, rest: restUntil(c, id) }; };
  const done = taps.at(-1)!.rest, options = rectOf(j, 'options', done), result = rectOf(j, 'result', done);
  const answers = c.anchors.filter((a) => /^answer(-\d+)?$/.test(a.id)).flatMap((a) => rectOf(j, a.id, done) ?? []);
  const board = unionRect([...taps.map((t) => t.rect), ...(options ? [options] : [])]);
  const words = result ? await headlineOf(j.ctx.projectDir, c, done, result) : null;
  // Where the page answers in colour alone, the surviving options are the answer.
  const answer = words ?? (answers.length ? unionRect(answers) : result ?? options ?? board);
  return { ...n, taps, start: Math.max(0, taps[0].t0 - 0.04), done, off: again('-off'), on: again('-on'), board, options, result, answer };
}

/** The part of a wide row that names it, with the place the finger lands. */
function named(t: Scene['taps'][number]): Rect {
  if (t.rect[2] <= 230) return t.rect;
  return [t.rect[0], t.rect[1], Math.min(t.rect[2], Math.max(150, t.point[0] - t.rect[0] + 34)), t.rect[3]];
}

// ───────────────────────────── lines ─────────────────────────────

/** Splits "One. Feb 6–7." so the count lands on the change and the names on the close-up. */
const parts = (payoff: string): [string, string] => { const m = /^([\p{L}\d-]+[.])\s+(.+)$/su.exec(payoff); return m ? [m[1], m[2]] : [payoff, '']; };
export function narrowLines(j: Pick<Job, 'idea' | 'shown' | 'shape' | 'recipe'>): Said[] {
  const n = narrowingOf(j.shown!)!, { idea } = j, [count, names] = parts(line(idea, 'payoff')), who = many(n.inputs.used, n.inputs, ['choice', 'choices']);
  const run = n.people && n.steps.length <= 7 && n.steps.slice(0, -1).every((s) => !/\s/.test(s.name)) ? `${n.steps.slice(0, -1).map((s) => s.name).join(', ')}.` : '';
  const last = called(n.last.name, n.people);
  return [
    { id: 'run', text: run }, { id: 'left', text: line(idea, 'attempt') && j.shape !== 'outcome' ? line(idea, 'attempt') : `${sentence(say(n.prev))}`.replace(/\.$/, ' left.') }, { id: 'turn', text: line(idea, 'turn') || `Then ${last}.` },
    { id: 'count', text: count }, { id: 'names', text: names }, { id: 'why', text: line(idea, 'why') }, { id: 'button', text: line(idea, 'button') },
    { id: 'without', text: line(idea, 'problem') }, ...idea.beats.filter((b) => b.role === 'step').map((b, i) => ({ id: `step${i + 1}`, text: b.line })),
    // Openings.
    { id: 'o:own', text: idea.hook }, { id: 'o:dare', text: `${Many(n.inputs.used, n.inputs, ['choice', 'choices'])}. ${Many(n.of, n.options)}. Does even one work?` },
    { id: 'o:plan', text: n.people ? `When you're the one planning for ${who}.` : `When every choice rules something out.` },
    { id: 'o:answer', text: n.left === 0 ? `Not one of ${many(n.of, n.options)} works for ${who}.` : n.left === 1 ? `The only ${n.options.sure ? n.options.one : 'option'} that works for ${who}.` : `Only ${say(n.left)} of ${many(n.of, n.options)} work for ${who}.` },
    { id: 'o:last', text: `${Many(n.prev, n.options)} left. Then ${last}.` }, { id: 'o:everyone', text: n.people ? `Every group has ${/^[aeiou]/i.test(n.last.name) ? 'an' : 'a'} ${n.last.name}.` : `It is always the last condition.` },
  ].filter((l) => l.text.trim());
}
type OpeningId = 'dare' | 'plan' | 'answer' | 'last' | 'everyone';
/** Three ways in. The first one is the idea's own. */
export function openingsFor(shape: Job['shape'], n: Narrowing): [OpeningId, OpeningId, OpeningId] {
  if (shape === 'lastone' || shape === 'sides') return ['last', 'everyone', 'answer'];
  if (shape === 'outcome') return ['answer', 'dare', 'plan'];
  if (shape === 'countdown') return ['dare', 'answer', 'plan'];
  return ['plan', 'dare', 'answer'];
}
export const spokenOpenings = (shape: Job['shape'], n: Narrowing): string[] => openingsFor(shape, n).map((x, i) => (i ? `o:${x}` : 'o:own'));

// ───────────────────────────── the body ─────────────────────────────

export async function directNarrow(j: Job): Promise<Laid> {
  const s = await readScene(j), { b, f, voice } = j, wide = f.shared(s.board);
  if (wide.box) f.pageSplit = wide.box[3];
  s.taps.slice(0, -1).forEach((t, i) => counted(j, `After ${s.taps.slice(0, i + 1).map((x) => x.name).join(', ')}, ${t.left} ${t.left === 1 ? s.options.one || 'option' : allOf(s.optionsSet)} are left.`, j.cam.capture.id, t.t0, t.rest));
  const ids = openingsFor(j.shape, s), needs = ids.map((id, i) => Math.max(voice.sec(i ? `o:${id}` : 'o:own') + 0.3, readingSec(voice.text(i ? `o:${id}` : 'o:own')) * 0.86));
  const handoff = nextBeat(j, Math.max(2, ...needs));
  b.openingUntil(handoff);
  const late = j.shape === 'lastone' || j.shape === 'sides';
  if (late) turnBody(j, s, wide, handoff); else raceBody(j, s, wide, handoff);
  return { handoff, openings: ids.map((id, i) => opening(j, s, wide, id, i ? `o:${id}` : 'o:own', late)) };
}
