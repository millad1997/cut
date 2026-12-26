/**
 * Story shapes any interactive product can yield. Each one checks that the demonstration really has what the story needs and
 * says why when it does not. Lines are written from counts, names and results read back from the film; the outcome decides them.
 */
import type { Evidence, StoryIdea } from '@cut/core';
import type { CountedSet, FactStep } from '../evidence.ts';
import { cap } from '../words.ts';
import { arePeople, mainSteps, trialsOf, type Shown, type Trial } from './demo.ts';
import { Many, aOr, allOf, bare, many, namesOf, oneOf, quoted, say, sentence, signOff, useOf } from './say.ts';

/** What an idea is, independent of the site: this is what the director lays out. */
export type Shape = 'predicament' | 'countdown' | 'lastone' | 'outcome' | 'sides' | 'howto' | 'question' | 'guess' | 'flip' | 'found' | 'rule' | 'callback' | 'whole' | 'claim';
export type Beat = StoryIdea['beats'][number];
export interface Draft extends Pick<StoryIdea, 'title' | 'archetype' | 'hook' | 'firstFrame' | 'viewer' | 'payoff' | 'shareLine' | 'whyWatch' | 'beats' | 'evidence'> {
  shape: Shape; key: string;
  /** Why this shape does not hold up here. Drafts with a reason come back as rejected ideas. */
  reject?: string;
  /** Added to the score: how much this shape gains from exactly these facts. */
  bonus?: number;
}
/** What the page asks about itself, or the problem it names. */
export interface Asked { text: string; evidence: Evidence; asks: boolean }

/** What goes with a post besides the film: a detail for the caption, and phrases people could search for, in the page's own words. */
export interface PostNotes { detail?: string; phrases: { phrase: string; why: string }[]; tags: string[] }
export function postNotes(s: Shown | null, headline: string | null, howTo?: string): PostNotes {
  const n = s && narrowingOf(s), unknown = 'How many people search for it was not measured.', low = (t: string) => bare(t).replace(/[?“”"]/g, '').trim().toLowerCase();
  const phrases = [...(headline && headline.split(' ').length <= 9 ? [{ phrase: low(headline), why: `The headline of the page. ${unknown}` }] : []), ...(n?.options.sure ? [{ phrase: `how to find ${aOr(n.options.one)} for ${n.inputs.sure ? n.inputs.many : 'a group'}`, why: `What the video shows, in the page's own words. ${unknown}` }] : howTo ? [{ phrase: low(howTo), why: `What the page explains. ${unknown}` }] : [])];
  return { phrases, tags: n ? [n.options, n.inputs].filter((x) => x.sure).map((x) => x.many) : [], ...(n && n.prev !== n.left ? { detail: `It came down to ${called(n.last.name, n.people)}` } : {}) };
}

const beat = (role: string, e: Evidence | undefined, line = '', note = ''): Beat => ({ role, ...(e ? { evidenceId: e.id } : {}), line, note });
const ids = (...e: (Evidence | undefined | null)[]) => [...new Set(e.filter((x): x is Evidence => !!x).map((x) => x.id))];
/** People are called by name; anything else is a label on the page and is quoted. */
export const called = (name: string, people: boolean): string => (people ? name : quoted(name));

// ───────────────────────────── choosing until something is left ─────────────────────────────

export interface Narrowing { inputs: CountedSet & { used: number }; options: CountedSet; steps: FactStep[]; last: FactStep; people: boolean; /** Options before the last choice, and after it. */ prev: number; left: number; of: number; names: string | null }
export function narrowingOf(s: Shown): Narrowing | null {
  const f = s.facts, steps = mainSteps(f), last = steps.at(-1);
  if (!s.narrows || !f.inputs || !f.options || !last) return null;
  return { inputs: f.inputs, options: f.options, steps, last, people: arePeople(f.inputs), prev: steps.at(-2)?.left ?? f.options.count, left: last.left!, of: f.options.count, names: namesOf(f.outcome.names) };
}
/** "One. Harbour." / "None." / "Two. Harbour and Old town." */
export const resultLine = (n: Narrowing): string => (n.left === 0 ? 'None.' : `${cap(say(n.left))}.${n.names ? ` ${sentence(n.names)}` : ''}`);
const FALLBACK: [string, string] = ['choice', 'choices'];

export function narrowingStories(s: Shown): Draft[] {
  const n = narrowingOf(s);
  if (!n) return [];
  const { inputs: I, options: O, people, left, prev } = n, who = many(I.used, I, FALLBACK), key = s.facts.demoId;
  const last = called(n.last.name, people), sign = signOff(left, O, people), one = oneOf(O), all = allOf(O);
  const turned = prev !== left, result = resultLine(n);
  const then = `Then ${last}.`, leftNow = `${cap(say(prev))} left.`;
  const viewer = people ? `The person who ends up organising ${all} for a group` : `Someone choosing between ${all} with more than one condition to meet`;
  const survives = left === 0 ? `Whether any ${one} survives, and the honest answer is no.` : `Whether any ${one} survives all ${who}.`;
  const paid = left === 0 ? `None of the ${say(n.of)} ${all} work for all ${who}` : left === 1 ? `One ${one} works for all ${who}${n.names ? `: ${n.names}` : ''}` : `${cap(say(left))} ${all} work for all ${who}${n.names ? `: ${n.names}` : ''}`;
  const arc = (hook: string, extra: Beat[] = []): Beat[] => [beat('hook', s.setup, hook), beat('attempt', s.main, leftNow, 'Every choice, one after another'), beat('turn', s.turn ?? s.main, then), beat('payoff', s.main, result), ...extra, beat('button', undefined, sign)];
  const base = { key, viewer, payoff: paid };
  const out: Draft[] = [];

  // Numerals read faster than words, and this line has to be over in two seconds.
  const counts = I.sure && O.sure, dare = `${I.used} ${I.used === 1 ? I.one : I.many}. ${n.of} ${n.of === 1 ? O.one : O.many}. Does one work?`, plan = counts ? dare : `When every ${oneOf(I, 'choice')} rules something out.`;
  out.push({ ...base, shape: 'predicament', archetype: 'recognition', title: `${Many(I.used, I, FALLBACK)}, ${left ? many(left, O) : `no ${one}`}`, hook: plan, firstFrame: `Every ${oneOf(I, 'choice')} next to all ${many(n.of, O)}, nothing chosen yet`,
    shareLine: people ? `This is us trying to agree on one ${one}` : `This is me trying to pick one ${one}`, whyWatch: `It is a familiar problem, and it stays open until the last tap. ${survives}`, beats: arc(plan), evidence: ids(s.setup, s.main, s.turn), bonus: people ? 0.06 : 0 });

  const watch = `${Many(n.of, O)}. Count what's left.`;
  out.push({ ...base, shape: 'countdown', archetype: 'challenge', title: `${Many(n.of, O)}, ${who}`, hook: watch, firstFrame: `All ${many(n.of, O)} still open, with the count on screen`,
    shareLine: `${cap(say(n.steps.length))} taps took ${many(n.of, O)} down to ${left ? say(left) : 'none'}`, whyWatch: `The number of ${all} left changes as each ${oneOf(I, 'choice')} goes in. ${survives}`, beats: arc(watch).flatMap((b) => (b.role === 'attempt' ? [beat('count', undefined, '', `The count goes ${[n.of, ...n.steps.map((x) => x.left)].join(', ')}`), b] : [b])), evidence: ids(s.setup, s.main, s.turn), bonus: 0.04, ...(!counts ? { reject: 'The page does not say what is being counted, so a countdown would be vague.' } : {}) });

  const twist = `${Many(prev, O)} left. ${then}`;
  const blame = !people ? (left === 0 ? 'That was one too many.' : sign) : left === 1 ? `So ${n.last.name} decides.` : left === 0 ? `Sorry, ${n.last.name}.` : `That one is on ${n.last.name}.`;
  const back = s.contrast && s.facts.contrast?.left !== undefined ? s.facts.contrast.left : null;
  out.push({ ...base, shape: 'lastone', archetype: people ? 'funny' : 'discovery', title: left === 0 ? `It was ${last}` : `Down to ${last}`, hook: twist, firstFrame: `Everything chosen except ${last}: ${many(prev, O)} still there`,
    shareLine: people ? `Every group has ${aOr(n.last.name)}` : `It is always the last condition`, whyWatch: `One tap changes the answer, and it is easy to see which one.`,
    beats: [beat('hook', s.turn, twist), beat('turn', s.turn, `${cap(say(n.steps.length - 1))} in, one to go.`), beat('payoff', s.main, result), ...(back !== null ? [beat('why', s.contrast, `Take ${last} out, and there ${back === 1 ? 'is' : 'are'} ${say(back)}.`)] : []), beat('button', undefined, blame)],
    evidence: ids(s.turn, s.main, s.contrast), bonus: people ? 0.1 : 0.03, ...(!turned || !s.turn ? { reject: `Choosing ${last} changes nothing, so there is no turn to build on.` } : {}) });

  const answer = left === 0 ? `${Many(n.of, O)}. Not one works.` : left === 1 ? `The only ${one} that works for ${who}.` : `${Many(n.of, O)}. Only ${say(left)} work for ${who}.`;
  out.push({ ...base, shape: 'outcome', archetype: left === 0 ? 'attempt-outcome' : 'outcome-first', title: left === 0 ? `No ${one} works` : left === 1 ? `The only ${one} left` : `${Many(left, O)} left`, hook: answer, firstFrame: left === 0 ? 'The empty result, full screen' : `The ${left === 1 ? `one ${one}` : `${say(left)} ${all}`} left at the end, full screen`,
    shareLine: left === 0 ? `At least now we know` : `Someone tell the group`, whyWatch: left === 0 ? `Tools rarely show the case where there is no answer. This one does.` : `The answer comes first, so the question becomes how it was found.`,
    beats: [beat('hook', s.main, answer), beat('attempt', s.main, 'Here is how it got there.'), beat('turn', s.turn ?? s.main, then), beat('payoff', s.main, result), ...(left === 0 && back ? [beat('why', s.contrast, `Without ${last} there ${back === 1 ? 'is' : 'are'} ${say(back)}.`)] : []), beat('button', undefined, left === 0 && people ? `So, who tells ${n.last.name}?` : sign)],
    evidence: ids(s.main, s.setup, s.turn, left === 0 ? s.contrast : null), bonus: left === 0 ? 0.08 : 0.02 });

  const sides = `With ${last}, or without?`;
  out.push({ ...base, shape: 'sides', archetype: 'comparison', title: `With and without ${last}`, hook: sides, firstFrame: `Both results next to each other`,
    shareLine: people ? `Ask ${last} first` : `One switch makes all the difference`, whyWatch: `The same page twice, with one difference. You can compare the two at a glance.`,
    beats: [beat('hook', s.contrast, sides), beat('problem', s.contrast, `Without ${last}: ${back === null ? '' : many(back, O)}.`), beat('payoff', s.main, `With ${last}: ${left === 0 ? 'none' : many(left, O)}.`), beat('button', undefined, blame)],
    evidence: ids(s.contrast, s.main), ...(back === null || back === left ? { reject: `Taking ${last} out was not filmed or makes no difference.` } : {}) });

  const how = left === 0 ? `What to do when no ${one} works` : people ? `How to find ${aOr(one)} for ${who}` : `How to find ${aOr(one)} that meets ${who}`, read = n.names ? `Read what's left: ${n.names}.` : `Read what's left: ${many(left, O)}.`;
  out.push({ ...base, shape: 'howto', archetype: 'tutorial', title: how, hook: `${how}.`, firstFrame: `The question as a title over the open page`,
    shareLine: `Do this before you ask everyone`, whyWatch: `Three steps, each shown as it happens, and the last one is the answer.`,
    beats: [beat('hook', s.setup, `${how}.`), beat('step', s.setup, `Tap each ${oneOf(I, 'choice')}.`), beat('step', s.turn ?? s.main, `Watch the ${all} drop out.`), beat('step', s.main, left === 0 ? 'Read the answer: none.' : read), beat('payoff', s.main, result), ...(left === 0 && back ? [beat('why', s.contrast, `Without ${last} there ${back === 1 ? 'is' : 'are'} ${say(back)}.`)] : []), beat('button', undefined, left === 1 ? `That's the ${one} to ${useOf(O)}.` : sign)],
    evidence: ids(s.setup, s.main, s.turn, left === 0 ? s.contrast : null), bonus: 0.03 });
  return out;
}

// ───────────────────────────── asking the page something ─────────────────────────────

const NUMERIC = /^[\d.,:%\s-]+$/;
/** Fields that hold an amount of money, whatever the currency. */
export const MONEY = /\b(price|cost|fee|rate|total|pay|rent|salary|tip|bill|fare)\b/i;
const num = (v?: string): number => Number((v ?? '').replace(/[^\d.-]/g, ''));
/** "Rate (Plan A)" is the rate of plan A when several fields share that box; "Distance (km)" just has a unit. */
function field(st: FactStep, all: FactStep[]): { label: string; box: string; unit: string } {
  const m = /^(.*?)\s*\(([^)]+)\)\s*$/.exec(st.name);
  if (!m) return { label: st.name.trim(), box: '', unit: '' };
  const same = all.filter((x) => x.id !== st.id && (x.name.endsWith(`(${m[2]})`) || x.name.startsWith(`${m[1]} (`)));
  return same.length ? { label: m[1], box: m[2], unit: '' } : { label: m[1], box: '', unit: m[2].length <= 6 ? m[2] : '' };
}
/** The box a field stands in: its heading belongs to the picture, or two fields with the same caption look alike. */
export const boxOf = (st: FactStep, all: FactStep[]): string => field(st, all).box;
const lower = (s: string) => (/^\p{Lu}[\p{Ll}]/u.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
/** The words of the option that was chosen; the stored value is often an internal code. */
const choice = (st: FactStep): string => /^Choos(?:e|ing) (.+) in .+$/.exec(st.label)?.[1] ?? st.value ?? st.name;
/** "250 grams", "temperature 425 °F". Inside a named box the bare value will do: the field's own caption is on screen. */
const valued = (st: FactStep, all: FactStep[]): string => { const f = field(st, all), v = st.value ?? ''; return f.unit ? `${lower(f.label)} ${v} ${f.unit}` : /^[a-z]{2,}[^su]s$/i.test(f.label) && NUMERIC.test(v) ? `${v} ${lower(f.label)}` : f.box ? v : `${lower(f.label)} ${v}`; };

/** What is being asked of the page, one line per box of fields: "Plan A: rate 12, 30 days." */
export function askParts(t: Trial, index: number, all: FactStep[]): { text: string; steps: FactStep[] }[] {
  const st = t.last, one = (text: string) => [{ text, steps: t.steps }];
  if (st.action === 'type' && !NUMERIC.test(st.value ?? '')) return one(`Type ${quoted(st.value ?? '')}.`);
  if (st.action === 'type' && index > 0 && t.steps.length === 1) {
    // Told as something that happens: "Now the small one goes up to 3.60."
    const f = field(st, all), was = all.slice(0, all.indexOf(st)).findLast((x) => x.name === st.name)?.value, kin = [...new Set(all.map((x) => field(x, all).box).filter(Boolean))], noun = kin.length > 1 && kin.every((k) => k.split(' ').length > 1 && k.split(' ').at(-1) === kin[0].split(' ').at(-1));
    const who = f.box ? (noun ? `the ${lower(f.box.split(' ').slice(0, -1).join(' '))} one` : lower(f.box)) : '', way = was === undefined || num(st.value) === num(was) ? '' : num(st.value) > num(was) ? 'goes up to' : 'drops to', about = MONEY.test(f.label) || !f.box ? '' : ` ${lower(f.label)}`;
    return one(who && way ? `Now ${who}${about ? `'s${about}` : ''} ${way} ${st.value}.` : `Now make it ${st.value}${f.unit ? ` ${f.unit}` : ''}.`);
  }
  if (st.action === 'type') {
    const boxes = new Map<string, FactStep[]>();
    for (const x of t.steps.filter((x) => x.action === 'type')) { const k = field(x, all).box; boxes.set(k, [...(boxes.get(k) ?? []), x]); }
    return [...boxes].map(([k, list]) => ({ text: sentence(`${k ? `${k}: ` : ''}${list.map((x) => valued(x, all)).join(', ')}`), steps: list }));
  }
  if (st.action === 'select') return one(`${index ? 'Now ' : 'Set it to '}${quoted(choice(st))}.`);
  if (st.action === 'slide') return one(index ? `Now ${valued(st, all)}.` : sentence(valued(st, all)));
  if (st.action === 'press') return one(`Press ${cap(st.value ?? '')}.`);
  if (st.action === 'hover') return one(`Point at ${quoted(st.name)}.`);
  return one(`Tap ${quoted(st.name)}${t.steps.length > 1 ? ` ${say(t.steps.length)} times` : ''}.`);
}
export const askLine = (t: Trial, index: number, all: FactStep[]): string => askParts(t, index, all).map((p) => p.text).join(' ');
/** What came back, in the page's own words where they are short enough. */
export function answerLine(t: Trial, s: Shown): string | null {
  const o = s.facts.options;
  if (t.left !== undefined && o) return t.left === 0 ? `None of the ${many(o.count, o)}.` : `${Many(t.left, o)}.`;
  return t.head ? sentence(t.head) : null;
}
const THING: Record<string, string> = { select: 'setting', slide: 'slider', tap: 'tap', press: 'key', hover: 'spot' };
const HIDDEN = new Set(['keyboard', 'hover']);
/** What someone changes, in the page's own words: "the plan A rate", "your city". Null when the page does not name it. */
function changed(st: FactStep, all: FactStep[], group: string): string | null {
  const f = field(st, all), name = st.action === 'tap' ? group : `${f.box ? `${lower(f.box)} ` : ''}${lower(f.label)}`;
  if (st.action === 'slide') return 'the slider';
  return name && name.length < 34 ? (/^(your|my|the|our)\b/i.test(name) ? lower(name) : `the ${lower(name)}`) : null;
}

/** How a story of this kind is told. One change and its effect, one question held open, or the way from the inputs to the answer. */
export type Telling = 'change' | 'reveal' | 'steps';
export const tellingOf = (shape: Shape, trials: number): Telling => (shape === 'guess' ? 'reveal' : (shape === 'flip' || shape === 'outcome') && trials > 1 ? 'change' : 'steps');
/** "0.96 / 100 g" and "1.12 / 100 g": two amounts by the same measure are what to compare. */
function measureIn(said: string): string | null {
  const all = [...said.matchAll(/(\d[\d.,]*)\s*(?:\/|per)\s*((?:\d+ ?)?\p{L}{1,8})\b/gu)], unit = all[0]?.[2];
  return unit && new Set(all.filter((m) => m[2] === unit).map((m) => m[1])).size > 1 ? unit : null;
}

/** "1.44 against 1.12 per 100 g": the two amounts behind a verdict, when the page puts them side by side. */
export function amountsIn(said: string): string | null {
  const unit = measureIn(said), all = unit ? [...said.matchAll(/(\d[\d.,]*)\s*(?:\/|per)\s*((?:\d+ ?)?\p{L}{1,8})\b/gu)].filter((m) => m[2] === unit).map((m) => m[1]) : [];
  return all.length === 2 ? `${all[0]} against ${all[1]} per ${unit}.` : null;
}

export function answerStories(s: Shown, asked: Asked | null): Draft[] {
  const f = s.facts, trials = trialsOf(f), steps = mainSteps(f), key = f.demoId;
  if (!trials.length || s.narrows) return [];
  const first = trials[0], last = trials.at(-1)!, heads = trials.map((t) => answerLine(t, s)), end = heads.at(-1), o = f.options;
  const differs = new Set(trials.map((t) => t.head ?? t.said)).size > 1;
  const thing = last.last.action === 'type' ? (NUMERIC.test(last.last.value ?? '') ? 'number' : 'word') : THING[last.last.action] ?? 'thing', what = changed(last.last, steps, f.inputs?.label ?? '');
  const runs = f.varies ? ' The result changes from run to run, so this shows one run.' : '';
  // Two different answers in one film: neither may stand for the whole. Sentences are set against each other, and the first one opens.
  const depends = differs && trials.length > 1 && !!heads[0] && !!end && heads[0] !== end, apart = what && what !== 'the slider' ? what.split(' ').at(-1)! : thing;
  const until = depends && / is\b/.test(heads[0]!) ? `${heads[0]} Until it isn't.` : depends && / are\b/.test(heads[0]!) ? `${heads[0]} Until they aren't.` : null;
  const says = (h: string | null | undefined) => !!h && / (?:is|are|was|were|has|have|costs?|needs?|takes?|works?) /.test(h);
  // An answer means nothing without what was asked: "12 guests: 1.2 kg rice". A whole sentence already says it.
  const askedFor = (t: Trial, i: number) => bare(askParts(t, i, steps).at(-1)!.text).replace(/^(?:Now make it|Now|Set it to|Tap|Type) /, '');
  const about = (t: Trial, i: number, h: string | null | undefined) => (!h ? 'The page answers on screen' : says(h) ? bare(h) : `${cap(askedFor(t, i))}: ${t.left !== undefined ? lower(bare(h)) : askedFor(t, i).includes('“') ? quoted(bare(h)) : bare(h)}`);
  const paid = until ? `${bare(heads[0]!)}, until ${/^(?:tap|key|spot)$/.test(apart) ? `the next ${apart}` : `the ${apart} changes`}` : about(last, trials.length - 1, end);
  // Told from its first answer only, a story says that this is one case.
  const here = depends && says(heads[0]) ? `Here, ${lower(heads[0]!)}` : heads[0] ? sentence(about(first, 0, heads[0])) : '', scoped = depends && says(heads[0]) ? `With these ${thing === 'number' ? 'numbers' : 'settings'}, ${lower(bare(heads[0]!))}` : about(first, 0, heads[0]);
  const early = trials.length > 1 ? s.trials[0] ?? s.main : s.main;
  const viewer = `Someone who has this question right now`, unit = measureIn(last.said), money = steps.map((x) => field(x, steps)).find((x) => MONEY.test(x.label)), box = money?.box.split(' ').at(-1);
  const close = unit && money ? `Check the ${lower(money.label)} per ${unit}${box ? `, not the ${lower(box)}` : ''}.` : !depends ? "That's the whole trick." : last.last.action === 'type' && last.steps.length === 1 ? `One ${apart} changed. So did the answer.` : `One ${thing}, two answers.`;
  const base = { key, viewer }, unread = end && heads[0] ? {} : { reject: 'The page answers with something CUT cannot put into words, so the clip would have no payoff to name.' };
  const small = f.kind === 'disclosure' ? { reject: `${quoted(f.title)} only opens a panel. That is not much of a story.` } : f.kind === 'stepper' ? { reject: `${quoted(f.title)} counts up by one. Nothing is at stake.` } : {};
  const last1 = field(last.last, steps), lastWith = last.last.action === 'type' && NUMERIC.test(last.last.value ?? '') && says(end) ? `With the ${lower(last1.box || last1.label)} at ${last.last.value}${last1.unit ? ` ${last1.unit}` : ''}, ${lower(bare(end!))}` : about(last, trials.length - 1, end);
  const out: Draft[] = [];
  /** The way from the inputs to the first answer, and what to take away from it. */
  const walk = (e: Evidence | undefined, hook: string): Beat[] => [beat('hook', e, hook), beat('attempt', early, askLine(first, 0, steps)), beat('payoff', early, here), beat('button', undefined, close)];
  /** From one answer to the next through a single change. */
  const change = (e: Evidence | undefined, hook: string): Beat[] => [beat('hook', e, hook), ...(trials.length > 1 ? [beat('setup', early, heads.at(-2) ?? '', 'The answer so far')] : [beat('attempt', early, askLine(first, 0, steps))]), ...(trials.length > 1 ? [beat('turn', s.main, askLine(last, trials.length - 1, steps))] : []), beat('payoff', s.main, end ?? ''), beat('button', undefined, close)];

  if (asked) out.push({ ...base, payoff: scoped, shape: 'question', archetype: asked.asks ? 'question-answer' : 'recognition', title: bare(asked.text), hook: sentence(asked.text), firstFrame: asked.asks ? 'The question over the empty page' : 'The problem over the empty page', shareLine: scoped, whyWatch: `${asked.asks ? 'It is a question with a real answer' : 'It names a problem in one line'}, and the page works it out in front of you.${runs}`,
    beats: walk(asked.evidence, sentence(asked.text)), evidence: ids(asked.evidence, s.setup, early, s.main), bonus: 0.08, ...unread, ...small });

  const boxes = [...new Set(first.steps.map((x) => field(x, steps).box).filter(Boolean))];
  const guess = o && first.left !== undefined ? `${Many(o.count, o)}. ${sentence(bare(askLine(first, 0, steps)))} How many are left?` : boxes.length === 2 ? `${cap(boxes[0])} or ${lower(boxes[1])}? Guess first.` : asked?.asks ? `${sentence(asked.text)} Guess first.` : 'Guess before the page answers.';
  out.push({ ...base, payoff: scoped, shape: 'guess', archetype: 'challenge', title: boxes.length === 2 ? `${cap(boxes[0])} or ${lower(boxes[1])}?` : asked?.asks ? `${bare(asked.text)} Guess first` : 'Guess first', hook: guess, firstFrame: 'Everything is filled in but the last value, and there is no answer yet', shareLine: `${askLine(first, 0, steps)} Guess before the page answers`, whyWatch: `You make a guess before you see the result, so you stay to check it.${runs}`,
    beats: [beat('hook', s.setup, guess), beat('attempt', early, askLine(first, 0, steps)), beat('payoff', early, here), beat('button', undefined, /\d/.test(heads[0] ?? '') || first.left !== undefined ? 'Were you close?' : 'Did you get it right?')], evidence: ids(s.setup, early, s.main), bonus: first.steps.length > 1 || o ? 0.09 : 0, ...unread, ...small, ...(HIDDEN.has(f.kind) ? { reject: 'There is nothing to guess: the page only shows a note.' } : {}) });

  const flip = what === 'the slider' ? 'Move the slider, and the answer moves.' : `Change ${what ?? 'one thing'}, and the answer changes.`;
  out.push({ ...base, payoff: paid, shape: 'flip', archetype: 'comparison', title: `New ${what === 'the slider' ? 'setting' : apart}, new answer`, hook: flip, firstFrame: 'One result after another from the same page, in the same place', shareLine: lastWith, whyWatch: `Everything stays the same except the ${thing}, so you can see exactly what it does.`,
    beats: change(s.contrast ?? s.main, flip), evidence: ids(s.contrast, s.main, ...s.trials), bonus: 0.05, ...unread, ...small, ...(!differs || trials.length < 2 ? { reject: 'Only one result was seen, so there is nothing to compare.' } : what === null ? { reject: 'The page does not name what is being changed.' } : {}) });

  if (end) out.push({ ...base, payoff: paid, shape: 'outcome', archetype: 'outcome-first', title: until ? bare(until).replace('. Until', ', until') : paid, hook: until ? until : o && last.left !== undefined ? `${bare(end)} out of ${say(o.count)}.` : sentence(paid), firstFrame: 'The answer, full screen', shareLine: lastWith, whyWatch: 'The answer comes first. The rest shows what it depends on.',
    beats: change(s.main, until ?? sentence(paid)), evidence: ids(s.main, s.setup, ...s.trials), bonus: until ? 0.12 : 0, ...small });

  if (asked || o) {
    const from = o && last.left !== undefined ? `From ${many(o.count, o)} to ${say(first.left ?? last.left)}` : '', hook = asked?.asks ? sentence(asked.text) : from ? `${from}. Here is how.` : sentence(asked!.text);
    out.push({ ...base, payoff: scoped, shape: 'howto', archetype: 'tutorial', title: asked?.asks ? `${bare(asked.text)} How to check` : from || `${bare(asked!.text.split(/(?<=[.!])\s+/).at(-1)!)}: how to check`, hook, firstFrame: 'The question as a title over the open page', shareLine: scoped, whyWatch: 'Every field that matters is shown being filled in, so it can be repeated.',
      beats: [...walk(asked?.evidence ?? s.setup, hook).slice(0, -1), beat('button', undefined, first.steps.every((x) => x.action === 'type') ? 'Now put in your own.' : close)], evidence: ids(asked?.evidence, s.setup, early, s.main), ...unread, ...small });
  }

  if (HIDDEN.has(f.kind)) out.push({ ...base, payoff: about(first, 0, heads[0]), shape: 'found', archetype: 'discovery', title: `The hidden ${thing}`, hook: f.kind === 'keyboard' ? `This page has a key for that: ${cap(steps[0].value ?? '')}.` : `Something appears when you point at ${quoted(steps[0].name)}.`, firstFrame: 'The page before anything is pressed', shareLine: 'Did you know it does this?', whyWatch: `It is easy to use the page for a long time and never see this.`,
    beats: [beat('hook', s.setup, askLine(first, 0, steps)), beat('attempt', early, askLine(first, 0, steps)), beat('payoff', early, here), beat('button', undefined, 'Now you know.')], evidence: ids(s.setup, early, s.main), ...unread });
  return out;
}
