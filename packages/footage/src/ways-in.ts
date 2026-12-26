/**
 * Ways into a story that is told in words. The body has to start on a sentence that makes sense after every opening, so the
 * place where the body begins and the openings are chosen together. Each opening is made of real sentences, says itself what
 * the body refers to, and lasts as long as the others without freezing anybody or inventing a pause.
 */
import type { Word } from '@cut/core';
import { readingSec } from '@cut/director';
import { norm, overlap, partOf, type Line } from './lines.ts';
import { raises, type Beat, type Story } from './stories.ts';
import { commonness, letters } from './words.ts';

export interface WayIn {
  /** A sentence from later on, or part of one, heard before the story starts. */
  tease: Line | null;
  /** A sentence from later on that is read, not heard, while somebody else speaks. */
  written?: Line;
  /** What sets the story up. The last of these leads into the body. */
  lines: Line[];
  kind: 'problem' | 'result' | 'line';
  label: string; hypothesis: string;
  /** Shortest and longest time it can fill with what was really recorded. */
  min: number; max: number;
  /** Seconds that longer pauses between its sentences would add, exactly as they were recorded. */
  loose: number;
  /** Seconds of it that the body plays again. */
  again: number;
  value: number;
}
export interface Entry { /** Index of the first line of the body. */ from: number; seconds: number; /** The first one is what CUT would post. */ ways: WayIn[] }
export interface WaysOptions {
  lines: Line[]; asked: Line[]; premise: Line; paid: Beat; archetype: Story['archetype'];
  /** Seconds these sentences take, said one after another with little around them. */
  measure(l: Line[], pauses?: boolean): number;
  /** Words of the recording, for quoting part of a sentence. */
  words: Word[];
  /** Two people: the silence after a line can be spent on whoever heard it. */
  listener: boolean;
  /** How good a sentence is as the first thing anybody hears. */
  worth(l: Line): number;
  /** Sentences the story cannot do without. */
  needed(l: Line): boolean;
}

const LEANS = /^(?:so|and|but|then|because|or|he|she|they|it|it's|its|that|that's|this|those|these|him|her|them|which|who)\b/, POINTS = /^(?:he|she|they|it|it's|that|that's|this|those|these|him|her|them)\b/;
/** Whether a sentence only makes sense after another one. A plain "and" in front does no harm; "and they" does. */
export const leans = (l: Line): boolean => { const s = norm(l.text).replace(/^(?:and|but) /, ''); return (LEANS.test(s) || /^(?:okay|ok|well|alright|right|yes|no),? /.test(s)) && !/^(?:that is why|that's why)/.test(s); };

/** Silence that really follows or precedes a line and can be spent, without making anybody wait. */
const room = (l: Line, side: 'gap' | 'after', most: number): number => Math.max(0, Math.min(most, l[side] - 0.14));
/** Real silence that may stand between a line from later on and the start of the story, seconds. */
export const PAUSE = { after: 0.45, before: 0.44 };
const chosen = <T>(list: T[]): T[][] => list.reduce<T[][]>((all, x) => [...all, ...all.map((s) => [...s, x])], [[]]).filter((s) => s.length);

export function waysIn(o: WaysOptions): Entry | null {
  const { lines, asked, premise } = o, taught = o.archetype === 'tutorial', comic = o.archetype === 'anecdote' || o.archetype === 'funny', question = asked.some((l) => l.tags.has('question')), firstAnswer = lines[asked.length];
  /** The opening CUT would post loses nothing; only the request for advice may go, and an earlier way of putting the same claim. */
  const whole = (w: WayIn, lead: Line[]): boolean => lead.every((l) => w.lines.includes(l) || (taught && asked.includes(l)) || (o.archetype === 'disagreement' && asked.includes(l) && w.lines.some((x) => asked.includes(x) && overlap(x.stems, l.stems) > 0)));
  const cache = new Map<string, number>(), measure = (l: Line[], pauses = false) => { const k = `${pauses}${l.map((x) => `${x.w0}-${x.w1}`).join()}`; let v = cache.get(k); if (v === undefined) cache.set(k, (v = o.measure(l, pauses))); return v; };
  const debug: { from: number; sec: number; score: number; t: string }[] = [];
  let best: (Entry & { score: number }) | null = null;
  for (let from = 1; from <= Math.min(4, lines.length - 2); from++) {
    const lead = lines.slice(0, from), next = lines[from];
    if (lead[lead.length - 1].t1 - lead[0].t0 > 11 || next.tags.has('reaction')) continue;
    // A disagreement needs the claim right before it; advice can do without the request for it, but not without its first sentence.
    if (asked.length && from < asked.length) continue;
    if (taught && asked.length && from <= asked.length) continue;
    const setups = chosen(lead).filter((s) => {
      const last = s[s.length - 1];
      // Whatever the body no longer says has to be in here, unless the body says it again right away. A lesson may lose its reason.
      if (lead.some((l) => !s.includes(l) && !asked.includes(l) && (taught ? l === firstAnswer : o.needed(l) && ![...l.stems].every((x) => next.stems.has(x))))) return false;
      if (taught && asked.length ? !s.includes(firstAnswer) : question ? !s.includes(premise) : asked.length ? !s.some((l) => asked.includes(l) && l.stems.size > 1) : !s.includes(lines[0])) return false;
      // What a sentence points back to has to be said just before it.
      if (s.some((l, i) => i > 0 && POINTS.test(norm(l.text)) && s[i - 1].index !== l.index - 1)) return false;
      if (POINTS.test(norm(next.text)) && last !== lead[from - 1] && !(asked.length && asked.includes(last) && last.stems.size > 1)) return false;
      if (s[0] !== firstAnswer && POINTS.test(norm(s[0].text))) return false;
      return measure(s) <= 7;
    });
    const later = lines.slice(from + 1), shy = new Set<Line>([...(taught ? [] : lines.slice(-1)), ...(comic ? o.paid.lines : []), ...(question && !taught ? [...o.paid.lines, firstAnswer] : [])]);
    const teases = later.filter((l) => !shy.has(l) && !l.unsure.length).flatMap((l) => parts(l, o.words).map((t) => ({ t, whole: l }))).filter(({ t, whole }) => !leans(t) && !raises(whole) && o.worth(t) > 0.15);
    const ways: WayIn[] = setups.flatMap((s) => {
      const last = s[s.length - 1], base = measure(s), loose = s.length > 1 ? Math.min(0.9, Math.max(0, measure(s, true) - base)) : 0, tail = room(last, 'after', o.listener ? 0.9 : 0.4), first = s[0];
      const about = first === firstAnswer && taught ? { kind: 'problem' as const, label: 'The advice first', hypothesis: 'Hearing what goes wrong before anybody asks should earn more saves than the request does.' }
        : first.tags.has('question') ? { kind: 'problem' as const, label: 'The question first', hypothesis: 'Hearing the question asked should help people decide quickly that this is for them.' }
          : o.archetype === 'disagreement' ? { kind: 'problem' as const, label: 'The claim first', hypothesis: 'Hearing the claim before anybody disagrees with it should make people stay for the reason.' }
            : { kind: 'problem' as const, label: 'The beginning first', hypothesis: 'Starting where the story starts should be easier to follow than starting on its best line.' };
      const plain: WayIn = { tease: null, lines: s, ...about, min: base, max: base + tail + loose, loose, again: 0, value: o.worth(first) + (taught ? (first === firstAnswer ? 0.8 : 0) : s.includes(lines[0]) ? 0.12 : 0) + specific(first) - hurried(first, measure([first])) };
      // The question in sound, the best answer in writing, and the face of whoever has to answer.
      const read = o.listener && asked.includes(first) ? [next, ...later].filter((l) => !shy.has(l) && l.speaker !== first.speaker && !l.unsure.length && !raises(l)).flatMap((l) => [l, ...parts(l, o.words)]).filter((l) => l.text.length <= 70 && !leans(l) && readingSec(l.text) * 0.85 <= measure([first]) + 0.4).sort((p, q) => o.worth(q) - vague(q) - o.worth(p) + vague(p))[0] : undefined;
      const shown: WayIn[] = read && whole(plain, lead) ? [{ ...plain, written: read, kind: 'line', label: 'The strongest line, written', hypothesis: 'Reading the best line while the question is asked should hold people who watch without sound.', value: o.worth(read) + specific(read) - vague(read) - 0.1 }] : [];
      // One person: the detail before the sentence it belongs to. What "it" is comes right after.
      const twist: WayIn[] = asked.length ? [] : lead.slice(1).filter((l) => !s.includes(l) && s.length === 1 && lead.length === 2).map((l) => { const sec = measure([l]); return { tease: l, lines: s, kind: 'line', label: 'The detail first', hypothesis: 'A detail nobody can place yet should make people wait for the sentence that explains it.', min: sec + base, max: sec + base + tail + room(l, 'after', PAUSE.after) + room(first, 'gap', PAUSE.before), loose: 0, again: 0, value: o.worth(l) - hurried(l, sec) }; });
      return [plain, ...shown, ...twist, ...teases.map(({ t, whole }): WayIn => {
        const sec = measure([t]), end = o.paid.lines.some((l) => l.index === whole.index) || whole === lines[lines.length - 1];
        return {
          tease: t, lines: s, kind: end ? 'result' : 'line', label: end ? 'The ending first' : t.speaker === last.speaker || !t.speaker ? 'The strongest line first' : 'The other voice first',
          hypothesis: end ? 'Opening on where it ends up should make people want to know how it got there.' : 'The most surprising sentence should earn more sends than the beginning does.',
          min: sec + base, max: sec + base + tail + room(t, 'after', PAUSE.after) + room(first, 'gap', PAUSE.before), loose: 0, again: sec, value: o.worth(t) + specific(t) - Math.max(0, sec - 1.5) * 0.12 - hurried(t, sec) - vague(t),
        };
      })];
    });
    for (let f = 54; f <= 210; f++) {
      const sec = f / 30;
      const fit = ways.filter((w) => w.min <= sec + 0.01 && w.max >= sec - 0.001).sort((a, b) => b.value - a.value), main = fit.find((w) => !w.tease && !w.written && whole(w, lead));
      if (!main) continue;
      const picked = [main], said = new Set([norm(firstWords(main))]);
      for (const w of fit) if (picked.length < 3 && !said.has(norm(firstWords(w))) && !picked.some((p) => (p.tease ?? p.written) && (w.tease ?? w.written) && (p.tease ?? p.written)!.index === (w.tease ?? w.written)!.index)) { picked.push(w); said.add(norm(firstWords(w))); }
      const score = main.value * 1.6 + picked.slice(1).reduce((n, w) => n + 0.55 + w.value, 0) - (sec > 4.2 ? (sec - 4.2) * 0.22 : sec < 2.6 ? (2.6 - sec) * 0.4 : 0) - (from - asked.length > 1 ? 0.1 * (from - asked.length - 1) : 0);
      debug.push({ from, sec, score, t: picked.map((w) => `${w.value.toFixed(2)} ${firstWords(w)}`).join(' | ') });
      if (!best || score > best.score) best = { from, seconds: sec, ways: picked, score };
    }
  }
  if (best) best.ways = best.ways.map((w, i, all) => (all.findIndex((x) => x.label === w.label) < i ? { ...w, label: 'Another strong line first', hypothesis: 'A different sentence reaches different people. If this one keeps more of them, more stories should start this way.' } : w));
  if (process.env.WAYS) console.log(debug.sort((p, q) => q.score - p.score).slice(0, 6).map((x) => `${x.from} ${x.sec.toFixed(1)} ${x.score.toFixed(2)} ${x.t}`).join('\n'));
  return best;
}
/** Said faster than it can be read, a line loses the people who watch without sound. */
const hurried = (l: Line, sec: number): number => Math.max(0, readingSec(l.text) * 0.85 - sec) * 0.35;
/** "People guard those things" before anybody has said which things. */
const vague = (l: Line): number => (/\b(?:it|that|this|those|these|them|him|her|there)\b/.test(norm(l.text)) ? 0.18 : 0);
const firstWords = (w: WayIn): string => (w.written ?? w.tease ?? w.lines[0]).text;
/** A first sentence that names a thing says what the video is about. "People get things wrong" could be about anything. */
export const specific = (l: Line): number => Math.min(0.3, l.text.split(' ').filter((w) => letters(w).length > 3 && !/\d/.test(w) && (commonness(w) ?? 9) >= 4).length * 0.12);

/** The sentence, and the parts of it that are complete thoughts on their own and can be lifted out cleanly. */
export function parts(l: Line, words: Word[]): Line[] {
  const out: Line[] = l.t1 - l.t0 <= 3.4 && l.w1 - l.w0 >= 3 ? [l] : [];
  for (let i = l.w0 + 1; i < l.w1; i++) {
    if (!/[,;:]["”’)]?$/.test(words[i - 1].text) || words[i].t0 - words[i - 1].t1 < 0.05) continue;
    const p = partOf(l, words, i, l.w1);
    if (p.w1 - p.w0 >= 4 && p.t1 - p.t0 >= 0.8 && p.t1 - p.t0 <= 3.2) out.push(p);
  }
  return out;
}
