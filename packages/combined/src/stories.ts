/**
 * What a recording and a product can tell together. Every shape says which sentences and which filmed moments it needs, and
 * why it does not work when they are missing. Words come from counts, names and quotations; the filmed outcome decides them.
 */
import type { Evidence, Project, StoryIdea } from '@cut/core';
import { hashJson } from '@cut/core';
import { clock, plain, upper } from '@cut/footage/material.ts';
import { arePeople, trialsOf } from '@cut/website/story/demo.ts';
import { Many, allOf, aOr, many, oneOf, say } from '@cut/website/story/say.ts';
import { askedOn } from '@cut/website/story/propose.ts';
import { narrowingOf } from '@cut/website/story/shapes.ts';
import { evidenceOfSpeech, keyOf, matchesOf, troublesOf, type Bond } from './bond.ts';
import { bare, kindOf, type Speech } from './speech.ts';

export type Shape = 'answer' | 'show' | 'test' | 'punch' | 'react' | 'product' | 'person';
export const SHAPES: Shape[] = ['answer', 'show', 'test', 'punch', 'react', 'product', 'person'];
const PREFIX = 'mix';
/** The shape is part of the id, so an idea can be directed again after its words were edited. */
export const shapeOf = (idea: Pick<StoryIdea, 'id'>): Shape => (new RegExp(`^${PREFIX}_([a-z]+)_`).exec(idea.id)?.[1] as Shape | undefined) ?? 'answer';
export const ideaId = (p: Project, b: Bond, shape: Shape): string => `${PREFIX}_${shape}_${hashJson([p.id, shape, keyOf(b)]).replace(/[^a-z0-9]/gi, '').slice(0, 8)}`;
export const quote = (s: string): string => `“${s.replace(/[“”"]/g, '').trim()}”`;

/** "So now you just tap the friends who are coming, and every…" → "You just tap the friends who are coming." */
export function clause(s: Speech): string {
  const words = [...s.tokens];
  while (words.length > 3 && LEADS.test(bare(words[0]))) words.shift();
  const stop = words.findIndex((w, i) => i >= 3 && /[,;:]$/.test(w)), own = stop > 0 && words.length > 9 ? words.slice(0, stop + 1) : words;
  return `${upper(own.join(' ').replace(/[,;:.!?]+$/, ''))}${/\?$/.test(own.at(-1)!) ? '?' : '.'}`;
}
export const LEADS = /^(?:so|now|and|but|then|okay|ok|well|right|anyway|also)$/;

/** What a sentence that names nothing is about, short enough to stand above it: "Six friends, one weekend." Null when that cannot be said in a few words. */
export function contextOf(b: Bond, s: Speech): string | null {
  const before = b.speech.find((x) => x.line.index === s.line.index - 1), n = narrowingOf(b.shown);
  if (!before) return null;
  const kinds = new Set([...before.tokens.map((w) => kindOf(bare(w))), ...before.counts.flatMap((c) => (c.kind ? [c.kind] : []))]);
  if (n?.inputs.sure && n.options.sure && kinds.has(kindOf(n.options.one)) && (n.people || kinds.has(kindOf(n.inputs.one)))) return `${Many(n.inputs.used, n.inputs)}, one ${oneOf(n.options)}.`;
  return !before.leans && before.text.length <= 34 ? before.text : null;
}

export interface Outcome { /** "One weekend works for all six friends: Feb 6–7". */ paid: string; /** Short enough for a headline. */ short: string; people: boolean; none: boolean; /** The deciding choice, when there is one. */ last: string | null; /** Asks the question the film answers. */ dare: string; /** The moment before it is decided. */ twist: string; viewer: string; share: string; /** What settles it: a tap, a number, a change. */ by: string }
export function outcomeOf(b: Bond, asked: string | null = null): Outcome {
  const n = narrowingOf(b.shown), f = b.shown.facts;
  if (n) {
    const { inputs: I, options: O, left, people } = n, who = many(I.used, I, ['choice', 'choices']), one = oneOf(O), all = allOf(O), last = people ? n.last.name : quote(n.last.name);
    return {
      paid: left === 0 ? `None of the ${say(n.of)} ${all} works for all ${who}` : `${Many(left, O)} ${left === 1 ? 'works' : 'work'} for all ${who}${n.names ? `: ${n.names}` : ''}`,
      short: left === 0 ? `No ${one} works.` : left === 1 ? `One ${one} left.` : `${Many(left, O)} left.`, people, none: left === 0, last,
      dare: `${Many(I.used, I, ['choice', 'choices'])}. ${Many(n.of, O)}. Does one work?`, twist: n.prev === left ? `Then ${last}.` : `${Many(n.prev, O)} left. Then ${last}.`,
      viewer: people ? `The person who ends up organising ${all} for a group` : `Someone choosing between ${all} with more than one condition to meet`, share: people ? `This is us trying to agree on one ${one}` : `This is me trying to pick one ${one}`, by: 'tap',
    };
  }
  const t = trialsOf(f), end = t.at(-1), head = plain(end?.head ?? '');
  return { paid: head ? `The page answers ${quote(head)}` : 'The page answers on screen', short: head ? upper(head) : 'The answer', people: false, none: false, last: end?.last.name ? quote(end.last.name) : null, dare: asked ?? (head ? 'What does the page say?' : ''), twist: '', viewer: 'Someone who has this question right now', share: asked ? 'Ever wondered about this?' : 'So that is the answer', by: end?.last.action === 'type' ? 'number' : end?.last.action === 'tap' ? 'tap' : 'change' };
}

/** Statements about the product that the film confirms, in words. */
export function checks(b: Bond): { speech: Speech; said: string; shown: string }[] {
  const f = b.shown.facts, out: { speech: Speech; said: string; shown: string }[] = [], O = f.options;
  if (b.roles.count && O) out.push({ speech: b.roles.count, said: `${say(O.count)} ${O.many || 'options'}`, shown: `${O.count} on the page` });
  const drop = b.matches.find((m) => m.moment.kind === 'drop');
  if (drop && O) out.push({ speech: drop.speech, said: `the ${O.many || 'options'} that do not work go`, shown: `from ${O.count} to ${f.steps.at(-1)?.left ?? f.outcome.left}` });
  for (const m of b.matches) if (m.moment.kind === 'answer') out.push({ speech: m.speech, said: plain(m.speech.text), shown: O && m.moment.left !== undefined ? f.outcome.said : m.moment.said });
  return out;
}

interface Draft extends Pick<StoryIdea, 'title' | 'archetype' | 'hook' | 'firstFrame' | 'viewer' | 'payoff' | 'shareLine' | 'whyWatch'> { shape: Shape; beats: { role: string; e?: Evidence | null; line?: string; note?: string }[]; bonus: number; reject?: string; variationOf?: Shape }

export function ideasOf(p: Project, b: Bond): { ideas: StoryIdea[]; bonus: Map<string, number> } {
  const { roles: r, shown, site } = b, asks = askedOn(p), o = outcomeOf(b, asks?.asks ? asks.text : null), ev = (s: Speech | null | undefined) => (s ? evidenceOfSpeech(p, b, s) : null), said = (s: Speech) => (b.shown.narrows || s ? quote(s.text) : ''), first = r.problem[0], cost = r.problem.at(-1), about = cost?.leans ? contextOf(b, cost) : null, how = r.told[0], main = shown.main, start = shown.setup ?? shown.main;
  const wrong = troublesOf(b, 'contradicts')[0], checked = checks(b), name = r.who?.split(',')[0];
  const base = { viewer: o.viewer, payoff: o.paid, shareLine: o.share }, drafts: Draft[] = [];
  const told = r.told.map((s) => { const kinds = matchesOf(b, s).map((m) => m.moment.kind), last = s === r.proof || (s === r.turn && !r.proof); return { role: s === r.proof ? 'payoff' : s === r.turn ? 'turn' : 'attempt', e: ev(s), line: s.text, note: kinds.includes('answer') ? shown.main.claim : '', last }; });
  const pay = { role: 'payoff', e: main, line: o.short, note: main.claim }, close = r.punch ? [{ role: 'button', e: ev(r.punch), line: r.punch.text }] : [];
  const noProblem = 'The recording never says what the problem was, so there is nothing for the product to answer.';

  drafts.push({ ...base, shape: 'answer', archetype: 'founder', title: cost ? plain(cost.text) : 'The problem, then the answer', hook: first ? quote(r.problem.map((s) => s.text).join(' ')) : o.dare, firstFrame: 'The person who had the problem, already talking', whyWatch: 'Somebody who had the problem tells it, and the product works out the answer in front of you',
    beats: [...r.problem.map((s, i) => ({ role: i ? 'problem' : 'hook', e: ev(s), line: s.text })), ...told, pay, ...close], bonus: 0, ...(!first ? { reject: noProblem } : {}) });

  drafts.push({ ...base, shape: 'show', archetype: 'demonstration', title: `${site}, said and shown`, hook: cost && about ? `${about} ${said(cost)}` : how ? clause(how) : o.dare, firstFrame: 'The first sentence, with the page doing it', shareLine: 'Easier to show you than to explain', whyWatch: 'Every sentence is carried out on screen while it is being said',
    beats: [...(cost && about ? r.problem.map((s) => ({ role: 'hook', e: ev(s), line: s.text })) : []), ...(r.count && !r.count.correction ? [{ role: 'setup', e: ev(r.count), line: r.count.text, note: start.claim }] : []), ...told, pay], bonus: -0.03, ...(r.told.length < 2 ? { reject: `Only one sentence matches something ${site} was filmed doing.` } : {}) });

  drafts.push({ ...base, shape: 'test', archetype: 'challenge', title: 'Said on camera, checked on screen', hook: 'Said on camera. Then checked.', firstFrame: 'The claim, in the speaker’s own words', shareLine: 'Checking what people say about their own product', payoff: o.paid, whyWatch: `Each claim is held against the page: ${checked.map((c) => `${c.said}, ${c.shown}`).join('; ')}`,
    beats: [...checked.map((c, i) => ({ role: i ? 'proof' : 'attempt', e: ev(c.speech), line: c.speech.text, note: c.shown })), { ...pay }], bonus: -0.08 + checked.length * 0.02 - (wrong ? 0.15 : 0), ...(checked.length < 2 ? { reject: 'Fewer than two statements in the recording can be checked on the page.' } : {}) });

  // A name everybody will recognise somebody in. It stands by itself, unlike a line about how many are left.
  const dry = r.punch && r.punch.line.gap >= 0.45, one = o.people && o.last && r.punch?.text.includes(o.last) ? `Every group has ${aOr(o.last)}.` : null, gone = b.troubles.some((t) => t.kind === 'contradicts' && t.moment.kind === 'answer');
  drafts.push({ ...base, shape: 'punch', archetype: 'funny', title: r.punch ? plain(r.punch.text) : 'The last word', hook: one ?? (r.turn ? said(r.turn) : o.dare), firstFrame: o.last ? `The person, just before ${o.last} is chosen` : 'The person, mid-sentence', shareLine: r.punch ? said(r.punch) : o.share, whyWatch: `One ${o.by} settles it, and the last line is drier than the rest`,
    beats: [...(first ? [{ role: 'hook', e: ev(first), line: first.text }] : []), ...told.filter((x) => x.role !== 'attempt'), pay, ...close], bonus: -0.05 + (dry ? 0.04 : 0) + (one ? 0.06 : 0), ...(!r.punch ? { reject: gone ? `What was said after the result is about a result ${site} no longer shows, so there is no last line to return to.` : 'Nothing is said after the result, so there is no last line to return to.' } : !r.turn ? { reject: 'No sentence announces the deciding step, so the last line would come out of nowhere.' } : {}) });

  // The wait has to be in the recording: a reaction that was cut together is not a reaction.
  const wait = r.turn ? r.turn.line.after : 0, next = r.turn && r.proof && r.proof.line.index === r.turn.line.index + 1;
  drafts.push({ ...base, shape: 'react', archetype: 'reaction', title: r.proof ? plain(r.proof.text) : 'The reaction', hook: !o.twist && r.proof ? said(r.proof) : r.turn ? said(r.turn) : o.twist, firstFrame: 'The result, before anyone has said it', shareLine: o.people ? `Someone tell the group` : 'That pause before the answer', whyWatch: `The ${wait.toFixed(1)} seconds before the answer are left in, with the page and the face side by side`,
    beats: [{ role: 'hook', e: main, line: o.short }, ...told.filter((x) => x.role !== 'attempt'), { ...pay, role: 'reaction', e: ev(r.proof) ?? main }], bonus: -0.06 + Math.min(0.06, wait * 0.03), ...(wrong && wrong.moment.kind === 'answer' ? { reject: `The reaction is to another result: the recording says ${quote(wrong.speech.text)} ${site} now shows ${wrong.shown}.` } : !next || wait < 0.7 ? { reject: 'The recording does not wait for the result, so there is no reaction to show.' } : {}) });

  drafts.push({ ...base, shape: 'product', archetype: 'outcome-first', title: o.none ? `${site} says no` : o.short.replace(/\.$/, ''), hook: o.none ? o.short : o.dare, firstFrame: 'The page itself, filling the frame', shareLine: o.none ? 'At least now we know' : 'The answer is on the screen the whole time', whyWatch: 'The page carries it. The voice only says what the picture cannot',
    beats: [{ role: 'hook', e: asks && o.dare === asks.text ? asks.evidence : start, line: o.dare }, ...told, pay, ...close], bonus: -0.09 });

  drafts.push({ ...base, shape: 'person', archetype: 'anecdote', title: name && r.who!.includes(',') && first ? `Why ${name} ${r.who!.split(', who ')[1]}` : first ? plain(first.text) : 'In their own words', hook: first ? said(first) : how ? said(how) : '', firstFrame: 'One person, talking to you', shareLine: r.punch ? said(r.punch) : o.share, whyWatch: 'One person tells it from start to finish, and the screen appears only as proof',
    beats: [...r.problem.map((s, i) => ({ role: i ? 'problem' : 'hook', e: ev(s), line: s.text })), ...told, ...r.after.slice(0, -1).map((s) => ({ role: 'reaction', e: ev(s), line: s.text })), { ...pay }, ...close], bonus: -0.06, ...(!first ? { reject: noProblem } : r.told.length + r.problem.length + r.after.length < 4 ? { reject: 'Too little is said for the person to carry it alone.' } : {}) });

  const bonus = new Map<string, number>(), clip = b.reel.asset.name;
  const ideas = drafts.map((d): StoryIdea => {
    const { shape, beats, bonus: lift, reject, variationOf, ...rest } = d, id = ideaId(p, b, shape), ids = [...new Set([...beats.map((x) => x.e?.id), main.id, shown.turn && shape !== 'test' ? shown.turn.id : undefined].filter((x): x is string => !!x && !!p.evidence[x]))], span = [...r.problem, ...r.told, ...r.after];
    bonus.set(id, lift - (1 - b.strength) * 0.15);
    return {
      ...rest, id, studio: 'combined', evidence: ids, beats: beats.map((x) => ({ role: x.role, ...(x.e && p.evidence[x.e.id] ? { evidenceId: x.e.id } : {}), line: x.line ?? '', note: x.note ?? '' })),
      sourceNote: span.length ? `“${clip}”, ${clock(Math.min(...span.map((s) => s.line.t0)))} to ${clock(Math.max(...span.map((s) => s.line.t1)))}, with “${shown.film.name}” on ${site}. ${main.claim}` : `“${clip}” with ${site}.`,
      score: { total: 0, parts: {} }, evergreen: true, status: reject ? 'rejected' : 'proposed', ...(reject ? { rejectedReason: reject } : {}), ...(variationOf ? { variationOf: ideaId(p, b, variationOf) } : {}), writer: 'rules',
    };
  });
  return { ideas, bonus };
}
