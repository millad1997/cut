/**
 * Lines up what is said with what the product was filmed doing. Every match says which words it rests on; a sentence that
 * only nearly fits is left alone, and one that says something else than the film shows is reported and never shown over it.
 */
import type { Evidence } from '@cut/core';
import type { FactStep } from '@cut/website';
import { mainSteps, trialsOf, type Shown } from '@cut/website/story/demo.ts';
import type { Line } from '@cut/footage';
import { bare, corrected, kindOf, numberOf, readSpeech, type Speech } from './speech.ts';

export type MomentKind =
  /** The page before anything is done, with what can be counted on it. */
  | 'start'
  /** Choosing one thing after another. */ | 'run'
  /** The options that go while that happens. */ | 'drop'
  /** The one step that settles it. */ | 'last'
  /** One thing entered or changed. */ | 'act'
  /** What the page answers. */ | 'answer';
export interface Moment { id: string; kind: MomentKind; /** Order on film. */ rank: number; steps: FactStep[]; /** What the page says or how many are left afterwards. */ left?: number; said: string; evidence: Evidence; /** In words, for the reason. */ what: string }
export interface Match { speech: Speech; moment: Moment; score: number; reasons: string[]; /** Index of the word in the sentence that names it: the product acts on this word. */ cue: number }
export type Trouble =
  | { kind: 'contradicts'; speech: Speech; moment: Moment; said: string; shown: string }
  /** Points at something the film does not have. */
  | { kind: 'unshown'; speech: Speech; why: string }
  /** `joined` is the sentence with the mistake cut out. Without it the sentence can only be used whole, correction and all. */
  | { kind: 'corrected'; speech: Speech; wrong: string; right: string; joined: Speech | null; why?: 'close' | 'bare' };

/** Below this a sentence is not put together with a picture. */
export const ENOUGH = 0.55;
const ACTS: Record<string, RegExp> = {
  tap: /^(?:tap|tapped|taps|tapping|click|clicks|clicked|press|pick|picks|choose|chooses|select|selects|selected|add|adds|added|adding|check|tick|toggle|hit|switch)$/,
  type: /^(?:type|types|typed|typing|enter|enters|put|write|fill|give|change|changed|set|make|raise|lower)$/, select: /^(?:choose|pick|select|set|switch|change|changed)$/, slide: /^(?:slide|drag|move|set|turn)$/, press: /^(?:press|hit|push)$/, hover: /^(?:point|hover)$/,
};
const DROPS = /^(?:drops?|dropped|disappears?|vanish(?:es)?|goes|falls?|gone|narrows?|shrinks?|fewer|out|away|crossed|removes?|rules|dims?|fades?)$/, DROP_VERB = /^(?:drops?|disappears?|vanish(?:es)?|falls?|gone|narrows?|shrinks?|removes?|dims?|fades?)$/;
const STATE = /^(?:left|remain|remains|remaining|only|works?|working|survives?|available|matches|fits|none|nothing)$/;
const RESULT = /^(?:answer|result|says?|shows?|gives?|tells?|turns|comes|equals?|costs?|works?|cheaper|better|same|difference)$/;

const OPPOSITES: [RegExp, RegExp][] = [[/^(?:big|bigger|large|larger)$/, /^(?:small|smaller|little)$/], [/^more$/, /^(?:less|fewer)$/], [/^cheaper$/, /^(?:pricier|dearer|expensive)$/], [/^yes$/, /^no$/], [/^(?:faster|quicker)$/, /^slower$/], [/^higher$/, /^lower$/], [/^(?:open|on)$/, /^(?:closed|off)$/]];
/** The words of an answer that carry it. */
const contentOf = (t: string): string[] => [...new Set((t.toLowerCase().match(/[\p{L}]{3,}/gu) ?? []).filter((w) => !/^(?:the|and|for|with|that|this|are|was|you|your|all|its|has|have|but|not|one)$/.test(w)))];
const has = (s: Speech, re: RegExp) => s.tokens.findIndex((w) => re.test(bare(w)));
/** A control's name as it would be said: every word of it, in order. Short everyday words do not count as a name. */
function nameAt(s: Speech, name: string): number {
  const want = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => w.toLowerCase());
  if (!want.length || (want.length === 1 && want[0].length < 3)) return -1;
  const said = s.tokens.map((w) => bare(w).replace(/'s$/, ''));
  return said.findIndex((_, i) => want.every((w, k) => said[i + k] === w) && (/^\p{Lu}/u.test(s.tokens[i]) || want.length > 1 || want[0].length > 4));
}

export function momentsOf(shown: Shown): Moment[] {
  const f = shown.facts, steps = mainSteps(f), out: Moment[] = [], first = shown.setup ?? shown.main;
  const add = (kind: MomentKind, rank: number, own: FactStep[], evidence: Evidence, what: string, o: { left?: number; said?: string } = {}) => out.push({ id: `${f.demoId}:${kind}${rank}`, kind, rank, steps: own, evidence, what, left: o.left, said: o.said ?? own.at(-1)?.said ?? '' });
  add('start', 0, [], first, 'the page before anything is chosen', { left: f.options?.count, said: f.outcome.before });
  if (shown.narrows) {
    const run = steps.slice(0, -1), last = steps.at(-1)!;
    add('run', 1, run, shown.main, 'one choice after another being tapped');
    add('drop', 1, run, shown.main, 'the options going out as each choice is tapped');
    add('last', 2, [last], shown.turn ?? shown.main, `“${last.name}” being tapped`);
    add('answer', 3, [last], shown.main, last.left === 0 ? 'the page finding nothing' : 'what is left at the end', { left: last.left });
    return out;
  }
  trialsOf(f).forEach((t, i, all) => {
    const e = i === all.length - 1 ? shown.main : shown.trials[i] ?? shown.main;
    add('act', i * 2 + 1, t.steps, e, t.steps.map((x) => `“${x.name}”${x.value ? ` set to ${x.value}` : ''}`).join(', '));
    add('answer', i * 2 + 2, [t.last], e, `the page answering “${t.head ?? t.said.slice(0, 60)}”`, { left: t.left, said: t.head ?? t.said });
  });
  return out;
}

/** How well one sentence names one moment, and whether it says the same thing. */
export function compare(s: Speech, m: Moment, shown: Shown): { score: number; reasons: string[]; cue: number; differs?: { said: string; shown: string } } {
  const f = shown.facts, reasons: string[] = [], I = f.inputs, O = f.options;
  let score = 0, cue = -1;
  const give = (n: number, why: string, at = -1) => { score += n; reasons.push(why); if (cue < 0 && at >= 0) cue = at; };
  const kin = (set: typeof O) => (set ? kindOf(set.one || set.label) : ''), mentions = (set: typeof O) => (set ? s.tokens.findIndex((w) => { const k = kindOf(bare(w)); return k === kin(set) && bare(w).length > 2 && numberOf(w) === null; }) : -1);
  const quote = (i: number) => `“${bare(s.tokens[i])}”`, optionAt = mentions(O), inputAt = mentions(I), of = (set: typeof O) => s.counts.filter((c) => c.kind !== null && c.kind === kin(set));
  const verbs = [...new Set(m.steps.map((x) => x.action))].map((a) => ACTS[a] ?? ACTS.tap), verbAt = verbs.map((re) => has(s, re)).find((i) => i >= 0) ?? -1, stateAt = has(s, STATE);
  let differs: { said: string; shown: string } | undefined;

  if (m.kind === 'start') {
    const exists = /\b(?:there (?:is|are)|has|have|here|you get|shows?|got)\b/i.test(s.tokens.join(' ')) && stateAt < 0;
    for (const [set, n] of [[O, O?.count], [I, I?.count]] as const) for (const c of of(set)) {
      if (!set || n === undefined) continue;
      if (c.value === n) give(0.5, `says ${n} ${set.many || 'options'}, and the page has ${n}`, c.at); else if (exists && s.tense !== 'past') { give(0.35, `counts the ${set.many || 'options'}`, c.at); differs = { said: `${c.value} ${set.many || 'options'}`, shown: `${n}` }; }
    }
    if (score && exists) give(0.2, 'describes what is there');
  } else if (m.kind === 'run') {
    if (verbAt >= 0) give(0.35, `says ${quote(verbAt)}`, verbAt);
    if (inputAt >= 0) give(0.3, `names the ${I?.many || 'choices'}`, inputAt); else { const n = m.steps.map((x) => nameAt(s, x.name)).filter((i) => i >= 0); if (n.length) give(0.3, `names ${quote(n[0])}`, n[0]); }
  } else if (m.kind === 'drop') {
    const at = has(s, DROP_VERB), any = at >= 0 ? at : has(s, DROPS);
    if (any >= 0) give(at >= 0 ? 0.4 : 0.2, `says ${quote(any)}`, any);
    if (optionAt >= 0) give(0.3, `names the ${O?.many || 'options'}`, any >= 0 ? any : optionAt);
  } else if (m.kind === 'last') {
    const at = nameAt(s, m.steps[0].name);
    if (at >= 0) give(0.45, `names “${m.steps[0].name}”`, at);
    if (at >= 0 && verbAt >= 0) give(0.25, `says ${quote(verbAt)}`);
  } else if (m.kind === 'act') {
    for (const st of m.steps) {
      const at = nameAt(s, st.name.replace(/\s*\([^)]*\)/, '')), v = st.value ? s.tokens.findIndex((w) => bare(w) === st.value!.toLowerCase() || (numberOf(w) !== null && numberOf(w) === Number(st.value))) : -1;
      if (at >= 0) give(0.35, `names “${st.name}”`, at);
      if (v >= 0) give(0.3, `says “${st.value}”`, v);
      if (at >= 0 || v >= 0) break;
    }
    if (score && verbAt >= 0) give(0.2, `says ${quote(verbAt)}`, verbAt);
  } else if (O && m.left !== undefined) {
    const about = of(O), all = I && of(I).some((c) => c.value === I.used), none = has(s, /^(?:none|nothing|zero)$/), names = f.outcome.names.map((n) => nameAt(s, n)).filter((i) => i >= 0);
    if (names.length && m.left) give(0.4, `names ${quote(names[0])}`, names[0]);
    if (none >= 0) { give(0.4, `says ${quote(none)}`, none); if (m.left) differs = { said: 'none', shown: `${m.left}` }; }
    if (stateAt >= 0 && (about.length || optionAt >= 0)) give(0.25, `says ${quote(stateAt)}`);
    for (const c of about) { if (c.value === m.left) give(0.4, `says ${bare(s.tokens[c.at])} ${O.one || 'option'}${m.left === 1 ? '' : 's'}, and the page has ${m.left} left`, c.at); else if (stateAt >= 0) { give(0.3, `says how many ${O.many || 'options'} are left`, c.at); differs = { said: `${c.value} left`, shown: m.left === 0 ? 'none left' : `${m.left} left` }; } }
    if (score && all) give(0.15, `says ${I!.used === I!.count ? 'all ' : ''}${I!.used} ${I!.many || 'choices'}, as many as were tapped`);
  } else {
    const nums = (m.said.match(/\d+(?:\.\d+)?/g) ?? []).map(Number), at = s.tokens.findIndex((w) => { const n = numberOf(w); return n !== null && n > 1 && nums.includes(n); });
    if (at >= 0) give(0.4, `says ${quote(at)}, which is on the page`, at);
    const head = contentOf(m.said), said = s.tokens.map(bare), same = said.findIndex((w) => head.includes(w)), share = head.length ? head.filter((w) => said.includes(w)).length / head.length : 0;
    if (same >= 0) give(Math.round((0.12 + 0.4 * share) * 100) / 100, `says ${head.filter((w) => said.includes(w)).map((w) => `“${w}”`).join(' and ')}, as the page does`, same);
    if (score) { const r = has(s, RESULT); if (r >= 0) give(0.2, `says ${quote(r)}`); }
    // The same words around the opposite one: "the small pack is cheaper" where the page says the big one is.
    const turned = OPPOSITES.find(([a, b]) => [[a, b], [b, a]].some(([mine, theirs]) => said.some((w) => mine.test(w)) && head.some((w) => theirs.test(w)) && !head.some((w) => mine.test(w)) && !said.some((w) => theirs.test(w))));
    if (score && turned) { give(0.15, 'says the opposite'); differs = { said: s.text.replace(/[.!?]+$/, ''), shown: `“${m.said.replace(/[.!?]+$/, '')}”` }; }
  }
  if (score && s.points && m.kind !== 'answer') give(0.15, 'points at the screen');
  // What happened to somebody last year is a story, not a description of the page.
  if (score && s.tense === 'past') { score -= 0.45; reasons.push('but it tells what happened before'); }
  return { score: Math.round(Math.max(0, Math.min(1, score)) * 100) / 100, reasons, cue: Math.max(0, cue), ...(differs && { differs }) };
}

export interface Alignment { shown: Shown; moments: Moment[]; matches: Match[]; /** The best sentence that was not good enough. */ nearest: Match | null; troubles: Trouble[]; /** Usable sentences, in the order they were said, with corrections applied. */ speech: Speech[]; strength: number }

/** Finds the reading of the recording that follows the film: later sentences belong to later moments. */
export function align(lines: Line[], words: Parameters<typeof readSpeech>[1], shown: Shown): Alignment {
  const moments = momentsOf(shown), troubles: Trouble[] = [], out = new Set<Speech>();
  const speech = lines.filter((l) => !l.off).flatMap((l): Speech[] => {
    const s = readSpeech(l, words);
    if (!s.correction) return [s];
    const { speech: joined, why } = corrected(s), c = s.correction, name = (n: typeof c.right) => `${n.value}${n.noun ? ` ${n.noun}` : ''}`;
    troubles.push({ kind: 'corrected', speech: s, wrong: name(c.wrong), right: name(c.right), joined, ...(why && { why }) });
    return [joined ?? s];
  });
  const all = speech.flatMap((s) => moments.map((m) => ({ s, m, ...compare(s, m, shown) })));
  for (const x of all) if (x.differs && x.score >= ENOUGH) {
    // A sentence may be about an earlier stage: two left, before the last choice.
    if (all.some((y) => y.s === x.s && !y.differs && (y.score >= x.score || (y.m.kind === 'answer' && y.score >= ENOUGH)))) continue;
    const stage = x.m.kind === 'answer' && moments.some((m) => m.kind === 'run' && m.steps.some((st) => `${st.left} left` === x.differs!.said)) && !/\ball\b/i.test(x.s.text);
    if (stage) continue;
    out.add(x.s);
    if (!troubles.some((t) => t.speech === x.s && t.kind !== 'corrected')) troubles.push({ kind: 'contradicts', speech: x.s, moment: x.m, said: x.differs.said, shown: x.differs.shown });
  }
  // Whatever is said after an outcome is about that outcome: "We booked it that night. Sam still has not replied." After a page
  // that found nothing both would be about something that never happened, although only the first of them says so.
  const settled = troubles.find((t) => t.kind === 'contradicts' && t.moment.kind === 'answer');
  if (settled) for (let i = speech.findIndex((s) => s.line.index > settled.speech.line.index); i >= 0 && i < speech.length; i++) {
    const s = speech[i];
    if (s.line.gap > 6 || s.line.tags.has('farewell')) break;
    if (out.has(s) || all.some((x) => x.s === s && !x.differs && x.score >= ENOUGH)) continue;
    out.add(s); troubles.push({ kind: 'unshown', speech: s, why: 'It follows from a result the page no longer shows.' });
  }
  const usable = all.filter((x) => !out.has(x.s) && !x.differs), good = usable.filter((x) => x.score >= ENOUGH);
  const matches = chain(good.map((x): Match => ({ speech: x.s, moment: x.m, score: x.score, reasons: x.reasons, cue: x.cue })));
  // Right about an earlier answer, but the film has moved on: "it is still cheaper" after the page changed its mind.
  for (const s of speech) {
    const before = matches.filter((m) => m.speech.line.index < s.line.index).at(-1), old = all.find((x) => x.s === s && x.m.kind === 'answer' && !x.differs && x.score >= ENOUGH), now = before && all.find((x) => x.s === s && x.m.kind === 'answer' && x.differs && x.score >= ENOUGH && x.m.rank >= before.moment.rank);
    if (out.has(s) || matches.some((m) => m.speech === s) || !old || !now || old.m.rank >= before.moment.rank) continue;
    out.add(s); troubles.push({ kind: 'contradicts', speech: s, moment: now.m, said: now.differs!.said, shown: now.differs!.shown });
  }
  // Somebody who says "watch what happens when I add Tom" to a page without a Tom is talking about something else.
  if (matches.some((m) => m.moment.kind !== 'start')) for (const s of speech) {
    if (out.has(s) || matches.some((m) => m.speech === s) || !s.points || s.tense === 'past') continue;
    const verb = has(s, ACTS.tap), named = verb >= 0 ? s.tokens.slice(verb + 1).find((w, i, r) => /^\p{Lu}\p{L}+/u.test(w) && !/[.!?]$/.test(r[i - 1] ?? '')) : undefined;
    if (named && !shown.facts.inputs?.names.some((n) => n.toLowerCase().startsWith(bare(named)))) { out.add(s); troubles.push({ kind: 'unshown', speech: s, why: `The film has no “${named.replace(/[.,!?]+$/, '')}”.` }); }
  }
  const miss = usable.filter((x) => x.score > 0 && x.score < ENOUGH).sort((a, b) => b.score - a.score)[0];
  // The page itself has to be talked about, not only counted: a shared number is a coincidence.
  const acts = matches.filter((m) => m.moment.kind !== 'start'), strength = acts.length ? Math.round(Math.min(1, acts.reduce((n, m) => n + m.score, 0) / 3 + (matches.length - acts.length) * 0.1) * 100) / 100 : 0;
  return { shown, moments, matches: strength ? matches : [], nearest: miss ? { speech: miss.s, moment: miss.m, score: miss.score, reasons: miss.reasons, cue: miss.cue } : null, troubles, speech: speech.filter((s) => !out.has(s)), strength };
}

/** The best run of matches in which neither the recording nor the film goes back. Counting what is there may happen at any time. */
function chain(all: Match[]): Match[] {
  const still = all.filter((m) => m.moment.kind === 'start'), list = all.filter((m) => m.moment.kind !== 'start').sort((a, b) => a.speech.line.t0 - b.speech.line.t0 || a.moment.rank - b.moment.rank || a.cue - b.cue);
  const best = list.map((m) => ({ total: m.score, prev: -1 }));
  list.forEach((m, i) => { for (let j = 0; j < i; j++) { const p = list[j]; if (p.moment.id === m.moment.id || p.moment.rank > m.moment.rank || (p.speech === m.speech && p.moment.kind === m.moment.kind) || m.speech.line.t0 - p.speech.line.t1 > 40) continue; if (best[j].total + m.score > best[i].total) best[i] = { total: best[j].total + m.score, prev: j }; } });
  const out: Match[] = [];
  for (let i = best.reduce((a, b, k) => (b.total > (best[a]?.total ?? -1) ? k : a), 0); i >= 0 && list[i]; i = best[i].prev) if (!out.some((m) => m.moment.id === list[i].moment.id)) out.unshift(list[i]);
  const count = still.sort((a, b) => b.score - a.score)[0];
  return count ? [count, ...out].sort((a, b) => a.speech.line.t0 - b.speech.line.t0 || a.cue - b.cue) : out;
}
