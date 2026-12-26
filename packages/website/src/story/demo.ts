/** Reads a project's evidence back into demonstrations: what was operated, what came of it, and which films show it. */
import type { Capture, Evidence, Project, StoryIdea } from '@cut/core';
import type { CountedSet, DemoFacts, FactStep } from '../evidence.ts';

/** One filmed demonstration with everything a story may say about it. */
export interface Shown {
  facts: DemoFacts;
  /** The film the evidence points at, and the same actions filmed at the other size when there is one. */
  film: Capture; second: Capture | null;
  setup?: Evidence; main: Evidence; turn?: Evidence; contrast?: Evidence;
  /** Results on the way to the last one. */
  trials: Evidence[];
  /** Choosing one thing after another leaves fewer and fewer options, and CUT could count them. */
  narrows: boolean;
}
/** The steps of the story itself, without the deciding step being taken back and repeated afterwards. */
export const mainSteps = (f: DemoFacts): FactStep[] => f.steps.filter((s) => !/-(off|on)$/.test(s.id));

const isFacts = (d: Evidence['data']): d is Evidence['data'] & DemoFacts => typeof d.demoId === 'string' && Array.isArray(d.steps) && !!d.outcome;
const actions = (c: Capture) => [...new Set(c.events.flatMap((e) => (e.stepId && e.type !== 'change' && e.type !== 'settle' && e.type !== 'scroll' && !/-(off|on)$/.test(e.stepId) ? [e.stepId] : [])))].join();
const pageOf = (url: string) => url.replace(/[?#].*$/, '');

export function shownIn(p: Pick<Project, 'evidence' | 'captures'>, only?: string[]): Shown[] {
  const groups = new Map<string, Evidence[]>();
  for (const e of Object.values(p.evidence)) {
    if (e.studio !== 'website' || !isFacts(e.data) || !e.source.captureId || !p.captures[e.source.captureId]) continue;
    const key = `${e.source.captureId}|${e.data.demoId}`;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const out: Shown[] = [];
  for (const list of groups.values()) {
    if (only && !list.some((e) => only.includes(e.id))) continue;
    const role = (r: Evidence['roles'][number]) => list.find((e) => e.roles.includes(r));
    const main = role('payoff');
    if (!main) continue;
    const facts = main.data as unknown as DemoFacts, film = p.captures[main.source.captureId!], did = actions(film), steps = mainSteps(facts);
    out.push({
      facts, film, second: Object.values(p.captures).find((c) => c.id !== film.id && c.viewport.mobile !== film.viewport.mobile && pageOf(c.url) === pageOf(film.url) && did && actions(c) === did) ?? null,
      setup: role('setup'), main, turn: role('turn'), contrast: list.find((e) => e.kind === 'comparison'), trials: list.filter((e) => e.roles.includes('attempt')),
      narrows: facts.kind === 'toggles' && !!facts.inputs && !!facts.options && facts.outcome.consistent && steps.length > 1 && steps.every((s) => s.left !== undefined),
    });
  }
  return out.sort((a, b) => b.main.strength - a.main.strength);
}
/** The demonstration an idea rests on, or null for a story told from the page itself. */
export const shownFor = (p: Project, idea: StoryIdea): Shown | null => shownIn(p, idea.evidence).sort((a, b) => count(b, idea) - count(a, idea))[0] ?? null;
const count = (s: Shown, idea: StoryIdea) => [s.setup, s.main, s.turn, s.contrast, ...s.trials].filter((e) => e && idea.evidence.includes(e.id)).length;

// ───────────────────────────── results ─────────────────────────────

/** Actions that together gave one result: four fields filled in, or one switch flipped. */
export interface Trial { steps: FactStep[]; last: FactStep; /** The answer in a few words, when it can be told apart from the text around it. */ head: string | null; said: string; left?: number }

/** Splits a run into the moments at which the page answered. Steps that changed nothing yet belong to the answer after them. */
export function trialsOf(f: DemoFacts): Trial[] {
  const out: Trial[] = [];
  let steps: FactStep[] = [], before = f.outcome.before;
  for (const s of mainSteps(f)) {
    steps.push(s);
    if (s.said === before && s.left === undefined) continue;
    out.push({ steps, last: s, said: s.said, left: s.left, head: headOf(s.said, f) });
    before = s.said; steps = [];
  }
  if (steps.length && out.length) out[out.length - 1].steps.push(...steps);
  return out;
}
/** "220 °C 425 °F in a regular oven" answers "220 °C": the page repeats what was typed, and what comes before it is the answer. */
export function headOf(said: string, f: DemoFacts): string | null {
  const s = said.replace(/\s+/g, ' ').trim();
  if (!s) return null;
  const sentence = /^(.{3,64}?[.!?])(?:\s|$)/.exec(s)?.[1];
  // A full stop inside a number does not end a sentence.
  if (sentence && sentence.split(' ').length > 2) return sentence.replace(/\.$/, '');
  for (const st of mainSteps(f)) if (st.action === 'type' && st.value) { const at = s.indexOf(st.value); if (at >= 2) return s.slice(0, at).replace(/[\s,;:·|(–-]+$/, '') || null; }
  return s.length <= 34 ? s.replace(/[.]$/, '') : null;
}

// ───────────────────────────── when things happen on film ─────────────────────────────

/** Seconds in a capture at which a step begins, first shows on the page, and has come to rest. The same step has other times in the other film. */
export function stepTime(c: Capture, stepId: string): { t0: number; shown: number; t1: number } {
  const own = c.events.filter((e) => e.stepId === stepId), first = own.find((e) => e.type !== 'change' && e.type !== 'settle');
  const t0 = first?.t ?? own[0]?.t ?? 0, rest = own.find((e) => e.type === 'settle')?.t ?? own.at(-1)?.t ?? t0;
  const change = own.filter((e) => e.type === 'change');
  return { t0, shown: change[0]?.t ?? c.frames.find((x) => x.t > t0 + 0.01)?.t ?? t0, t1: Math.max(rest, t0) };
}
/** The last moment at which this step's outcome is on screen, just before the next action begins. */
export function restUntil(c: Capture, stepId: string): number {
  const end = stepTime(c, stepId).t1, next = c.events.find((e) => e.t > end - 1e-6 && e.stepId !== stepId && e.type !== 'settle' && e.type !== 'change' && e.type !== 'scroll');
  return Math.max(end, Math.min(c.durationSec, (next?.t ?? c.durationSec + 0.1) - 0.1));
}

/** Whether the inputs are people, so a line may talk about them as people. */
const PEOPLE = /^(friend|guest|person|people|player|member|teammate|kid|child|student|colleague|coworker|attendee|participant|roommate|flatmate|housemate|traveller|traveler|parent|sibling|cousin|neighbour|neighbor|volunteer|speaker|host|employee|staff|partner|family|bandmate|singer|parents|user|customer|client|passenger|patient|candidate|driver|teacher|coach|musician|dancer|actor)$/;
export const arePeople = (s: CountedSet | null): boolean => !!s && s.sure && PEOPLE.test(s.one) && s.names.every((n) => /^\p{Lu}[\p{L}'’.-]*(?: \p{Lu}[\p{L}'’.-]*)?$/u.test(n));
