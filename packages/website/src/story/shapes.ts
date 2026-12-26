/**
 * Story shapes any interactive product can yield. Each one checks that the demonstration really has what the story needs and
 * says why when it does not. Lines are written from counts, names and results read back from the film; the outcome decides them.
 */
import type { Evidence, StoryIdea } from '@cut/core';
import type { CountedSet, FactStep } from '../evidence.ts';
import { cap } from '../words.ts';
import { arePeople, mainSteps, trialsOf, type Shown, type Trial } from './demo.ts';
import { Many, aOr, allOf, bare, many, namesOf, oneOf, quoted, say, sentence, signOff } from './say.ts';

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
/** "One. Ramen." / "None." / "Two. Ramen and Paella." */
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

  const plan = people ? `When you're the one planning for ${who}.` : `When every ${oneOf(I, 'choice')} rules something out.`;
  out.push({ ...base, shape: 'predicament', archetype: 'recognition', title: `${Many(I.used, I, FALLBACK)}, ${left ? many(left, O) : `no ${one}`}`, hook: plan, firstFrame: `Every ${oneOf(I, 'choice')} next to all ${many(n.of, O)}, nothing chosen yet`,
    shareLine: people ? `This is us trying to agree on one ${one}` : `This is me trying to pick one ${one}`, whyWatch: `It is a familiar problem, and it stays open until the last tap. ${survives}`, beats: arc(plan), evidence: ids(s.setup, s.main, s.turn), bonus: people ? 0.06 : 0 });

  const dare = `${Many(I.used, I, FALLBACK)}. ${Many(n.of, O)}. Does one work?`;
  out.push({ ...base, shape: 'countdown', archetype: 'challenge', title: `${Many(n.of, O)}, ${who}`, hook: dare, firstFrame: `All ${many(n.of, O)} still open, with the count on screen`,
    shareLine: people ? `Our group would not make it past the second tap` : `Watch how fast ${all} disappear`, whyWatch: `The number of ${all} left changes as each ${oneOf(I, 'choice')} goes in. ${survives}`, beats: arc(dare).flatMap((b) => (b.role === 'attempt' ? [beat('count', undefined, '', `The count goes ${[n.of, ...n.steps.map((x) => x.left)].join(', ')}`), b] : [b])), evidence: ids(s.setup, s.main, s.turn), bonus: 0.04, ...(!I.sure || !O.sure ? { reject: 'The page does not say what is being counted, so a countdown would be vague.' } : {}) });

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
    shareLine: people ? `Now do this for our group` : `One switch makes all the difference`, whyWatch: `The same page twice, with one difference. You can compare the two at a glance.`,
    beats: [beat('hook', s.contrast, sides), beat('problem', s.contrast, `Without ${last}: ${back === null ? '' : many(back, O)}.`), beat('payoff', s.main, `With ${last}: ${left === 0 ? 'none' : many(left, O)}.`), beat('button', undefined, blame)],
    evidence: ids(s.contrast, s.main), ...(back === null || back === left ? { reject: `Taking ${last} out was not filmed or makes no difference.` } : {}) });

  const how = left === 0 ? `What to do when no ${one} works` : people ? `How to find ${aOr(one)} that works for ${who}` : `How to find ${aOr(one)} that meets ${who}`;
  out.push({ ...base, shape: 'howto', archetype: 'tutorial', title: how, hook: `${how}.`, firstFrame: `The question as a title over the open page`,
    shareLine: `Do this before you ask everyone`, whyWatch: `Three steps anyone can repeat with their own ${allOf(I, 'choices')}.`,
    beats: [beat('hook', s.setup, `${how}.`), beat('step', s.setup, `Tap each ${oneOf(I, 'choice')}.`), beat('step', s.turn ?? s.main, `Watch the ${all} drop out.`), beat('step', s.main, left === 0 ? 'Read the answer.' : `Read what's left.`), beat('payoff', s.main, left === 0 ? 'Here, not one is left.' : `Here, that's ${n.names ?? many(left, O)}.`), ...(left === 0 && back ? [beat('why', s.contrast, `Without ${last} there ${back === 1 ? 'is' : 'are'} ${say(back)}.`)] : []), beat('button', undefined, left === 0 ? sign : people ? 'Now try it with your own group.' : 'Now try it with your own list.')],
    evidence: ids(s.setup, s.main, s.turn, left === 0 ? s.contrast : null), bonus: 0.03 });
  return out;
}

// ───────────────────────────── asking the page something ─────────────────────────────

const NUMERIC = /^[\d.,:%\s-]+$/;
/** "Price (Small pack)" is the price of the small pack when several fields share that box; "Temperature (°F)" just has a unit. */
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

/** What is being asked of the page, one line per box of fields: "Small pack: price 2.40, 250 grams." */
export function askParts(t: Trial, index: number, all: FactStep[]): { text: string; steps: FactStep[] }[] {
  const st = t.last, one = (text: string) => [{ text, steps: t.steps }];
  if (st.action === 'type' && !NUMERIC.test(st.value ?? '')) return one(`Type ${quoted(st.value ?? '')}.`);
  if (st.action === 'type' && index > 0 && t.steps.length === 1) { const f = field(st, all); return one(`Change the ${f.box ? `${lower(f.box)} ` : ''}${lower(f.label)} to ${st.value}${f.unit ? ` ${f.unit}` : ''}.`); }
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
/** What someone changes, in the page's own words: "the small pack price", "your oven". Null when the page does not name it. */
function changed(st: FactStep, all: FactStep[], group: string): string | null {
  const f = field(st, all), name = st.action === 'tap' ? group : `${f.box ? `${lower(f.box)} ` : ''}${lower(f.label)}`;
  if (st.action === 'slide') return 'the slider';
  return name && name.length < 34 ? (/^(your|my|the|our)\b/i.test(name) ? lower(name) : `the ${lower(name)}`) : null;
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
  // An answer means nothing without what was asked: "16 buns: 960 g flour". A whole sentence already says it.
  const asking = bare(askParts(last, trials.length - 1, steps).at(-1)!.text).replace(/^(?:Now|Set it to|Tap|Type) /, ''), says = !!end && / (?:is|are|was|were|has|have|costs?|needs?|takes?|works?) /.test(end);
  const paid = until ? `${bare(heads[0]!)}, until ${/^(?:tap|key|spot)$/.test(apart) ? `the next ${apart}` : `the ${apart} changes`}` : !end ? 'The page answers on screen' : says ? bare(end) : `${cap(asking)}: ${last.left !== undefined ? lower(bare(end)) : asking.includes('“') ? quoted(bare(end)) : bare(end)}`;
  const each: Beat[] = trials.flatMap((t, i) => { const e = i === trials.length - 1 ? s.main : s.trials[i] ?? s.main; return [beat(i ? 'turn' : 'attempt', e, askLine(t, i, steps)), beat(i === trials.length - 1 ? 'payoff' : 'proof', e, heads[i] ?? '')]; });
  const viewer = `Someone who has this question right now`, close = differs ? 'So it depends.' : "That's the whole trick.";
  const base = { key, viewer, payoff: paid }, unread = end ? {} : { reject: 'The page answers with something CUT cannot put into words, so the clip would have no payoff to name.' };
  const small = f.kind === 'disclosure' ? { reject: `${quoted(f.title)} only opens a panel. That is not much of a story.` } : f.kind === 'stepper' ? { reject: `${quoted(f.title)} counts up by one. Nothing is at stake.` } : {};
  const out: Draft[] = [];

  if (asked) out.push({ ...base, shape: 'question', archetype: asked.asks ? 'question-answer' : 'recognition', title: bare(asked.text), hook: sentence(asked.text), firstFrame: asked.asks ? 'The question over the empty page' : 'The problem over the empty page', shareLine: asked.asks ? 'Ever wondered about this?' : 'This is you', whyWatch: `${asked.asks ? 'It is a question with a real answer' : 'It names a problem in one line'}, and the page works it out in front of you.${runs}`,
    beats: [beat('hook', asked.evidence, sentence(asked.text)), ...each, beat('button', undefined, close)], evidence: ids(asked.evidence, s.setup, s.main, ...s.trials), bonus: 0.08, ...unread, ...small });

  const guess = o && first.left !== undefined ? `${Many(o.count, o)}. ${sentence(bare(askLine(first, 0, steps)))} How many are left?` : asked?.asks ? `${sentence(asked.text)} Guess first.` : 'Guess before the page answers.';
  out.push({ ...base, shape: 'guess', archetype: 'challenge', title: asked?.asks ? `${bare(asked.text)} Guess first` : 'Guess first', hook: guess, firstFrame: `${cap(bare(askLine(first, 0, steps)))}, and no answer yet`, shareLine: 'Guess first, then watch', whyWatch: `You make a guess before you see the result, so you stay to check it.${runs}`,
    beats: [beat('hook', s.setup, guess), ...each, beat('button', undefined, /\d/.test(end ?? '') || last.left !== undefined ? 'Were you close?' : 'Did you get it right?')], evidence: ids(asked?.asks ? asked.evidence : null, s.setup, s.main, ...s.trials), bonus: first.steps.length > 1 || o ? 0.05 : 0, ...unread, ...small, ...(HIDDEN.has(f.kind) ? { reject: 'There is nothing to guess: the page only shows a note.' } : {}) });

  const flip = what === 'the slider' ? 'Move the slider, and the answer moves.' : `Change ${what ?? 'one thing'}, and the answer changes.`;
  out.push({ ...base, shape: 'flip', archetype: 'comparison', title: `New ${what === 'the slider' ? 'setting' : apart}, new answer`, hook: flip, firstFrame: 'One result after another from the same page, in the same place', shareLine: 'Same page, different answer', whyWatch: `Everything stays the same except the ${thing}, so you can see exactly what it does.`,
    beats: [beat('hook', s.contrast ?? s.main, flip), ...each, beat('button', undefined, close)], evidence: ids(s.contrast, s.main, ...s.trials), bonus: 0.05, ...unread, ...small, ...(!differs || trials.length < 2 ? { reject: 'Only one result was seen, so there is nothing to compare.' } : what === null ? { reject: 'The page does not name what is being changed.' } : {}) });

  if (end) out.push({ ...base, shape: 'outcome', archetype: 'outcome-first', title: until ? bare(until).replace('. Until', ', until') : paid, hook: until ? until : o && last.left !== undefined ? `${bare(end)} out of ${say(o.count)}.` : sentence(paid), firstFrame: 'The answer, full screen', shareLine: until ? 'It really does depend' : 'For anyone who keeps looking this up', whyWatch: 'The answer comes first. The rest shows what it depends on.',
    beats: [beat('hook', s.main, until ?? end), beat('attempt', s.main, 'Here is what went in.'), ...each, beat('button', undefined, close)], evidence: ids(s.main, s.setup), ...small });

  if (asked || o) {
    const from = o && last.left !== undefined ? `From ${many(o.count, o)} to ${say(last.left)}` : '', hook = asked?.asks ? sentence(asked.text) : from ? `${from}. Here is how.` : sentence(asked!.text);
    out.push({ ...base, shape: 'howto', archetype: 'tutorial', title: asked?.asks ? `${bare(asked.text)} How to check` : from || `${bare(asked!.text.split(/(?<=[.!])\s+/).at(-1)!)}: how to check`, hook, firstFrame: 'The question as a title over the open page', shareLine: 'Saving you the maths', whyWatch: 'Every field that matters is shown being filled in, so it can be repeated.',
      beats: [beat('hook', asked?.evidence ?? s.setup, hook), ...each, beat('button', undefined, 'Now put in your own.')], evidence: ids(asked?.evidence, s.setup, s.main, ...s.trials), ...unread, ...small });
  }

  if (HIDDEN.has(f.kind)) out.push({ ...base, shape: 'found', archetype: 'discovery', title: `The hidden ${thing}`, hook: f.kind === 'keyboard' ? `This page has a key for that: ${cap(steps[0].value ?? '')}.` : `Something appears when you point at ${quoted(steps[0].name)}.`, firstFrame: 'The page before anything is pressed', shareLine: 'Did you know it does this?', whyWatch: `It is easy to use the page for a long time and never see this.`,
    beats: [beat('hook', s.setup, askLine(first, 0, steps)), ...each, beat('button', undefined, 'Now you know.')], evidence: ids(s.setup, s.main), ...unread });
  return out;
}
