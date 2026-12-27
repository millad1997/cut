/**
 * Finds complete stories. A story is a list of beats that point into the recordings, in the order they happened. Everything
 * that carries its meaning comes along: the question an answer needs, the wrong guess a correction refers to, the pause
 * before the last line. What the speaker asked to leave out is reported and never used.
 */
import { brollFor } from './broll.ts';
import type { Archetype, Evidence } from '@cut/core';
import { activity, movers, type VisionScan } from '@cut/media';
import { norm, overlap, type Line, type Unit } from './lines.ts';
import { evidence, plain, reels, type Material, type Reel } from './material.ts';
import type { Passage } from './listen.ts';
import { silentStories } from './silent.ts';
import { readYours, type Yours } from './yours.ts';
import type { Action } from './types.ts';

export type BeatRole = 'problem' | 'attempt' | 'failure' | 'correction' | 'turn' | 'setup' | 'payoff' | 'reaction' | 'button' | 'context';
export interface Beat {
  role: BeatRole;
  /** say: spoken lines. hear: a passage of sound that carries the story. do: work seen, with its own sound. see: silent picture. */
  kind: 'say' | 'hear' | 'do' | 'see';
  assetId: string; t0: number; t1: number;
  lines: Line[];
  evidenceId: string;
  /** 1 the story fails without it, 2 better with it, 3 only if there is room. */
  need: 1 | 2 | 3;
  /** Which try this belongs to, counted from 1. */
  attempt?: number;
  /** Where in the picture it happens. */
  box?: [number, number, number, number];
  /** Clicks and knocks in source seconds. */
  hits?: number[];
  note?: string;
  /** Known, and left out on purpose: why. It is listed with everything else that was taken out. */
  skip?: string;
}
export interface Insert { assetId: string; /** Before anything moves in it, while it moves, and after. */ still: [number, number] | null; change: [number, number]; after: [number, number] | null; evidenceId: string; /** Where in this clip it happens. */ box?: [number, number, number, number]; of: { assetId: string; t0: number; t1: number }; /** For a clip that illustrates a word: which one, and when the recording says it. */ says?: { word: string; t: number } }
export interface Story {
  /** What the owner said these silent clips show. */
  yours?: Yours; /** The premise in CUT's own measured words, for when the owner's cannot be used. */ measured?: string;
  /** Stable for the same file and place. */
  key: string;
  shape: 'arc' | 'exchange' | 'tries';
  archetype: Archetype;
  assetIds: string[];
  title: string;
  beats: Beat[];
  /** The line on screen that opens the subject: a question, a claim, a problem. Verbatim. */
  premise: string;
  /** What was blamed on the way, and what it turned out to be: "the washer", "this rubber ring". */
  suspects: { text: string; attempt: number; right: boolean }[];
  inserts: Insert[];
  payoffId: string;
  strength: number;
  /** Set when it should not be offered. */
  weak?: string;
  /** Further evidence the story rests on that is not a beat of its own. */
  extra?: string[];
  /** What the viewer should know first, from the recording: "Repairs boats…". */
  who?: string;
}
export interface Found { stories: Story[]; evidence: Evidence[]; /** Passages that were set aside, with the reason. */ aside: { assetId: string; t0: number; t1: number; quote: string; why: string }[] }

export function findStories(m: Material): Found {
  const all = reels(m), ev = new Map<string, Evidence>(), stories: Story[] = [], aside: Found['aside'] = [];
  const keep = (e: Evidence) => { const old = ev.get(e.id); ev.set(e.id, old ? { ...e, roles: [...new Set([...old.roles, ...e.roles])], strength: Math.max(old.strength, e.strength) } : e); return e.id; };
  for (const r of all) {
    for (const u of r.units) {
      const off = u.lines.filter((l) => l.off?.kind === 'asked' || l.off?.kind === 'excluded');
      if (off.length) aside.push({ assetId: r.asset.id, t0: off[0].t0, t1: off[off.length - 1].t1, quote: off.map((l) => l.text).join(' '), why: off[0].off!.why });
      const lines = u.lines.filter((l) => !l.off);
      if (!lines.length) continue;
      if (u.speakers.length > 1) { const x = exchange(r, u, lines, keep); if (x) stories.push(x); } else stories.push(...alone(r, lines, keep, all));
    }
  }
  for (const s of stories) if (s.shape === 'exchange') s.inserts = brollFor(all.find((r) => r.asset.id === s.assetIds[0])!, s.beats, all, keep);
  stories.push(...silentStories(all.filter((r) => !r.lines.some((l) => !l.off)), keep, stories.length > 0, readYours(m.brief.shows)));
  // Not part of a story yet, but worth finding again: text in the picture, sudden changes in the background, reactions.
  for (const r of all) {
    for (const [i, x] of r.analysis.text.entries()) if (x.confidence >= 0.8 && r.analysis.text.findIndex((y) => y.text === x.text) === i) keep(evidence(r.asset, { kind: 'visual', claim: `Text in the picture reads “${x.text}”.`, basis: 'observed', roles: ['context'], t0: x.t, t1: x.t + 0.5, strength: x.confidence * 0.6, data: { text: x.text, box: x.box } }));
    for (const j of r.analysis.sound?.jumps ?? []) keep(evidence(r.asset, { kind: 'sound', claim: `The background suddenly becomes ${j.db > 0 ? 'louder' : 'quieter'} and stays that way.`, basis: 'observed', roles: ['turn'], t0: j.t, t1: j.t + 1, strength: Math.min(0.8, 0.4 + Math.abs(j.db) / 60), data: { changeDb: j.db } }));
  }
  for (const r of all) for (const e of r.analysis.sound?.events ?? []) if (['laughter', 'applause', 'cheering', 'gasp'].includes(e.label)) keep(evidence(r.asset, { kind: 'reaction', claim: `${e.label.charAt(0).toUpperCase()}${e.label.slice(1)} is heard.`, basis: 'observed', roles: ['reaction'], t0: e.t0, t1: e.t1, strength: e.score }));
  return { stories: stories.sort((a, b) => b.strength - a.strength), evidence: [...ev.values()], aside };
}

type Keep = (e: Evidence) => string;
const ROLE: Record<BeatRole, Evidence['roles']> = { problem: ['problem', 'hook'], attempt: ['attempt'], failure: ['failure'], correction: ['correction', 'turn'], turn: ['turn'], setup: ['setup'], payoff: ['payoff', 'proof'], reaction: ['reaction'], button: ['button', 'payoff'], context: ['context'] };
const contextOf = (lines: Line[]): Evidence['context'] => lines.map((l) => ({ assetId: l.assetId, t0: l.t0, t1: l.t1, quote: l.text }));

function say(r: Reel, role: BeatRole, lines: Line[], need: Beat['need'], keep: Keep, more: Partial<Beat> & { context?: Line[]; strength?: number; /** It gives away what was wrong. */ answers?: boolean } = {}): Beat {
  const quote = lines.map((l) => l.text).join(' '), people = new Set(r.lines.map((l) => l.speaker)).size, who = people > 1 ? (lines[0].speaker === r.host ? 'The interviewer' : 'The guest') : 'The speaker', { context, strength, answers, ...rest } = more;
  const id = keep(evidence(r.asset, {
    kind: role === 'reaction' ? 'reaction' : 'speech', claim: role === 'reaction' ? `${who} reacts: “${quote}”` : `${who} ${lines[0].tags.has('question') ? 'asks' : 'says'}: “${quote}”`, basis: 'quoted', roles: ROLE[role],
    t0: lines[0].t0, t1: lines[lines.length - 1].t1, quote, strength: (strength ?? 0.75) - Math.min(0.2, lines.reduce((n, l) => n + l.unsure.length, 0) * 0.06), context: contextOf(context ?? []),
    data: { ...(answers && { answers }), ...(lines[0].speaker && { voice: lines[0].speaker }), ...(lines.some((l) => l.unsure.length) && { checkWords: lines.flatMap((l) => l.unsure) }) },
  }));
  return { role, kind: 'say', assetId: r.asset.id, t0: lines[0].t0, t1: lines[lines.length - 1].t1, lines, evidenceId: id, need, ...rest };
}

/** One person: tries that lead somewhere, and what is said before and after them. */
function alone(r: Reel, lines: Line[], keep: Keep, all: Reel[]): Story[] {
  const one = arc(r, lines, keep, all);
  if (!one) return monologues(r, lines, keep);
  const from = one.beats[0].t0, to = one.beats[one.beats.length - 1].t1, rest = [lines.filter((l) => l.t1 <= from), lines.filter((l) => l.t0 >= to)];
  return [one, ...rest.flatMap((l) => (l.length > 1 && l[l.length - 1].t1 - l[0].t0 >= 20 ? alone(r, l, keep, all) : []))];
}

// ───────────────────────────── something is tried until it works ─────────────────────────────

const passageClaim = (p: Passage) => (p.hum > 12 ? `A steady electrical hum, on ${p.humHz} Hz and its multiples, is heard under the sound.` : 'A passage of sound without speech is heard.');
/** Followed by nothing but the matter at hand, "Listen" and "same volume" announce sound that must be heard. */
function arc(r: Reel, lines: Line[], keep: Keep, all: Reel[]): Story | null {
  const has = (l: Line, ...t: Parameters<Line['tags']['has']>[0][]) => t.some((x) => l.tags.has(x));
  const failed = lines.findIndex((l, i) => i > 0 && has(l, 'failure')), corrected = lines.findIndex((l) => l.not !== undefined || (has(l, 'correction') && !has(l, 'number')));
  if (failed < 0 && corrected < 0) return null;
  const s = r.analysis.sound, passages = s?.passages ?? [], actions = r.analysis.actions;
  /** The measured difference: the same passage heard again, with its steady noise gone. */
  const inside = (k: number) => passages[k].t0 > lines[0].t0 - 5 && passages[k].t1 < lines[lines.length - 1].t1 + 20;
  const better = (s?.pairs ?? []).filter((p) => inside(p.a) && inside(p.b) && (p.steady <= -5 || p.hum <= -12) && Math.abs(p.level) <= 6).sort((a, b) => b.b - a.b || a.a - b.a)[0];
  const pivot = Math.max(failed, corrected), after = better ? passages[better.b] : null;
  // In a long recording an early complaint and a late "finally" are usually not about the same thing.
  const first = lines.findIndex((l) => lines[pivot].t0 - l.t0 < (after ? 120 : 45) && has(l, 'problem', 'hypothesis', 'attempt', 'failure'));
  const winAt = lines.findIndex((l, i) => i > pivot && has(l, 'success', 'reaction') && (!after || l.t0 >= after.t0 - 0.2));
  if (first < 0 || (winAt < 0 && !after) || (after ? after.t1 : lines[winAt].t1) - lines[pivot].t0 > (after ? 300 : 60)) return null;

  const beats: Beat[] = [], suspects: Story['suspects'] = [];
  const tell = (role: BeatRole, own: Line[], need: Beat['need'], k: Keep, more: Parameters<typeof say>[5] = {}) => say(r, role, own, need, k, { ...more, answers: role === 'turn' || role === 'correction' || role === 'button' });
  let attempt = 0, turned = false, i = first;
  /** Sound and work between two lines, as beats of their own. */
  const between = (a: number, b: number) => {
    const spots: { t: number; add(): void }[] = [];
    passages.forEach((p, k) => {
      if (p.t0 < a - 0.3 || p.t0 >= b - 0.2) return;
      spots.push({ t: p.t0, add: () => {
        const won = better?.b === k, again = !won && beats.some((x) => x.kind === 'hear'), earlier = better && passages[better.a];
        const claim = won ? `The same passage plays again at ${Math.abs(better.level) < 1.5 ? 'the same level' : 'a similar level'}, and the ${better.hum <= -12 ? 'electrical hum' : 'steady noise'} is gone. There is no ${better.hum <= -12 ? 'hum' : 'noise'} under it.` : `${passageClaim(p)}${again ? ' It sounds the same as before.' : ''}`;
        const id = keep(evidence(r.asset, { kind: won ? 'comparison' : 'sound', claim, basis: 'observed', roles: won ? ['payoff', 'proof'] : again ? ['failure'] : ['problem', 'hook'], t0: p.t0, t1: p.t1, strength: won ? 0.95 : 0.85, context: won && earlier ? [{ assetId: r.asset.id, t0: earlier.t0, t1: earlier.t1 }] : [], data: won ? { compared: { alike: better.same, noiseDb: better.steady, humDb: better.hum, levelDb: better.level } } : {} }));
        beats.push({ role: won ? 'payoff' : again ? 'failure' : 'problem', kind: 'hear', assetId: r.asset.id, t0: p.t0, t1: p.t1, lines: [], evidenceId: id, need: 1, attempt: turned ? undefined : attempt || undefined, ...(moverIn(r, p.t0, p.t1) && { box: moverIn(r, p.t0, p.t1)! }) });
      } });
    });
    for (const x of actions) if (x.t0 >= a - 0.6 && x.t0 < b - 0.2 && !passages.some((p) => Math.min(p.t1, x.t1) - Math.max(p.t0, x.t0) > 0.4)) spots.push({ t: x.t0, add: () => beats.push(work(r, x, turned ? 'turn' : 'attempt', turned ? 1 : 3, keep, turned ? undefined : attempt || undefined)) });
    spots.sort((p, q) => p.t - q.t).forEach((x) => x.add());
  };
  for (; i < lines.length; i++) {
    const l = lines[i], prev = beats.findLast((b) => b.kind === 'say'), won = beats.some((b) => b.role === 'payoff');
    if (won && (l.t0 - (lines[i - 1]?.t1 ?? l.t0) > 9 || l.t0 - beats.find((b) => b.role === 'payoff')!.t1 > 20)) break;
    const join = (role: BeatRole) => prev?.role === role && beats.at(-1) === prev && l.gap < 0.9;
    let beat: Beat | null = null;
    if (won || (!after && i >= winAt)) {
      const reacted = beats.some((b) => b.role === 'reaction');
      if (!reacted && has(l, 'success', 'reaction')) beat = tell(after ? 'reaction' : 'payoff', [l], 1, keep, { strength: 0.9 });
      else if (join('button')) { prev!.lines.push(l); prev!.t1 = l.t1; prev!.evidenceId = tell('button', prev!.lines, 1, keep, { strength: 0.85 }).evidenceId; } else if (reacted || !after) beat = tell('button', [l], has(l, 'number', 'cause', 'contrast') || lines[i + 1]?.tags.has('cause') ? 1 : 2, keep, { strength: 0.85 });
    } else if (l.not !== undefined || (has(l, 'correction') && !has(l, 'number'))) {
      turned = true;
      beat = tell('correction', [l], 1, keep, { context: prev ? prev.lines : [], strength: 0.85 });
      if (join('correction')) { prev!.lines.push(l); beat = null; }
    } else if (turned && has(l, 'test')) beat = tell('setup', [l], 2, keep);
    else if (turned) { if (l.is) suspects.push({ text: l.is, attempt: attempt + 1, right: true }); if (join('turn') && !l.is) prev!.lines.push(l); else beat = tell('turn', [l], 1, keep, { strength: 0.85 }); } else if (has(l, 'hypothesis') || (has(l, 'attempt') && !has(l, 'failure'))) {
      attempt++;
      if (l.is) suspects.push({ text: l.is, attempt, right: false });
      beat = tell('attempt', [l], attempt === 1 ? 1 : 2, keep, { attempt });
    } else if (has(l, 'failure', 'test') && attempt) beat = tell('failure', [l], has(l, 'problem', 'failure') && !has(l, 'test') ? 1 : 2, keep, { attempt });
    else if (has(l, 'listen')) beat = tell('problem', [l], 3, keep);
    else beat = tell('problem', [l], beats.length ? 2 : 1, keep, { strength: 0.8 });
    if (beat) beats.push(beat);
    // A beat that grew is described again, with everything that is in it.
    const grown = beats.findLast((b) => b.kind === 'say');
    if (grown && grown.lines.length > 1) { grown.t1 = grown.lines[grown.lines.length - 1].t1; grown.evidenceId = tell(grown.role, grown.lines, grown.need, keep, { strength: 0.85, context: grown.role === 'correction' ? beats[beats.indexOf(grown) - 1]?.lines ?? [] : [] }).evidenceId; }
    between(l.t1, lines[i + 1]?.t0 ?? r.analysis.durationSec);
  }
  const paid = beats.find((b) => b.role === 'payoff');
  if (!paid) return null;
  const button = beats.findLast((b) => b.role === 'button'), problem = beats.find((b) => b.role === 'problem' && b.kind === 'say')?.lines[0], reaction = beats.find((b) => b.role === 'reaction');
  const title = button && button.lines.map((l) => l.text).join(' ').length <= 72 ? plain(button.lines.map((l) => l.text).join(' ')) : plain((suspects.findLast((x) => x.right)?.text ?? problem?.text ?? lines[first].text));
  return {
    key: evidenceKey(r, 'arc', lines[first].t0), shape: 'arc', archetype: 'attempt-outcome', assetIds: [r.asset.id], title, beats, premise: problem?.text ?? lines[first].text, suspects, inserts: insertsFor(r, beats, all, keep), payoffId: paid.evidenceId,
    strength: Math.min(1, 0.55 + (after ? 0.2 : 0) + (reaction ? 0.1 : 0) + (button ? 0.08 : 0) + (corrected >= 0 ? 0.07 : 0)),
  };
}
const evidenceKey = (r: Reel, shape: string, t: number) => `${shape}:${r.asset.file.hash?.slice(0, 12) ?? r.asset.id}:${Math.round(t)}`;
/** The part of the picture that moves most while a passage plays: a screen, a cone, an instrument. */
function moverIn(r: Reel, a: number, b: number): Beat['box'] { const x = r.analysis.vision; return x ? movingBox(x, a, b) ?? undefined : undefined; }
function work(r: Reel, x: Action, role: BeatRole, need: Beat['need'], keep: Keep, attempt?: number): Beat {
  const where = x.box[0] + x.box[2] / 2 < 0.4 ? 'left' : x.box[0] + x.box[2] / 2 > 0.6 ? 'right' : 'middle';
  const id = keep(evidence(r.asset, { kind: 'action', claim: `Something is worked on in the ${where} of the picture${x.hits.length > 2 ? ', with a run of clicks' : x.hits.length ? ', with a click' : ''}.`, basis: 'observed', roles: ROLE[role], t0: x.t0, t1: x.t1, strength: 0.7, data: { box: x.box, ...(role === 'turn' && { subject: true }) } }));
  return { role, kind: 'do', assetId: r.asset.id, t0: x.t0, t1: x.t1, lines: [], evidenceId: id, need, box: x.box, hits: x.hits, attempt };
}
/** Clips that look like a nearer view of work in this story. */
function insertsFor(r: Reel, beats: Beat[], all: Reel[], keep: Keep): Insert[] {
  return all.flatMap((c): Insert[] => {
    const near = c.analysis.closeup;
    if (!near || near.of !== r.asset.id || !beats.some((b) => b.kind === 'do' && Math.min(b.t1, near.t1) - Math.max(b.t0, near.t0) > 0.3)) return [];
    const moves = c.analysis.motion, a = moves[0]?.from ?? 0, b = moves.at(-1)?.to ?? c.analysis.durationSec, box = c.analysis.vision ? movingBox(c.analysis.vision, a, b) ?? undefined : undefined;
    const id = keep(evidence(c.asset, { kind: 'visual', claim: `“${c.asset.name}” looks like a nearer view of the same work. This match is a guess.`, basis: 'observed', roles: ['turn'], t0: a, t1: b, strength: Math.min(0.8, 0.4 + near.score * 0.5), context: [{ assetId: r.asset.id, t0: near.t0, t1: near.t1 }], data: { why: near.why, ...(box && { box, subject: true }) } }));
    return [{ assetId: c.asset.id, still: a > 0.8 ? [0.1, a - 0.05] : null, change: [a, b], after: c.analysis.durationSec - b > 0.6 ? [b, c.analysis.durationSec - 0.05] : null, evidenceId: id, ...(box && { box }), of: { assetId: r.asset.id, t0: near.t0, t1: near.t1 } }];
  });
}

// ───────────────────────────── two people talk ─────────────────────────────

/** "Thirty wheels. No, sorry, thirteen." A slip of the tongue put right at once: true, but nobody's best line. */
export const slip = (l: Line): boolean => l.not === undefined && l.tags.has('correction') && l.tags.has('number');
const PRONOUN_START = /^(?:he|she|they|it|that|this|those|these|him|her|them)\b/;
/** How well a sentence stands on its own as a hook: concrete, short, with something at stake. */
export function punch(l: Line): number {
  const n = l.w1 - l.w0, s = norm(l.text);
  let v = 0.35 + (l.tags.has('number') ? 0.12 : 0) + (l.tags.has('superlative') ? 0.08 : 0) + (l.tags.has('negation') ? 0.08 : 0) + (l.tags.has('contrast') ? 0.12 : 0) + (l.tags.has('question') ? 0.1 : 0) + Math.min(0.2, l.stems.size * 0.045) + (/\b(?:i|my|we|you|your)\b/.test(s) ? 0.06 : 0);
  if (/\bnot\b.*\bbut\b|, not |\bwrong\b|\balready\b/.test(s)) v += 0.14;
  if (n < 4) v -= 0.25; if (n > 18) v -= 0.12;
  if (PRONOUN_START.test(s) && !/^(?:that is why|it is not|it's not)/.test(s)) v -= 0.18;
  if (/^(?:and|but|so|then|because)\b/.test(s)) v -= 0.08;
  return v - l.unsure.length * 0.15 - (slip(l) ? 0.5 : 0) - (l.tags.has('greeting') || l.tags.has('farewell') ? 0.4 : 0);
}
function exchange(r: Reel, u: Unit, all: Line[], keep: Keep): Story | null {
  const has = (l: Line, t: Parameters<Line['tags']['has']>[0]) => l.tags.has(t), host = r.host, open = all[0];
  const answers = all.filter((l) => l.speaker !== open.speaker), first = all.findIndex((l) => l.speaker !== open.speaker);
  if (!answers.length || first < 1) return null;
  const asked = all.slice(0, first), rest = all.slice(first), len = all[all.length - 1].t1 - open.t0;
  const disagree = rest.find((l) => has(l, 'disagree') && l.speaker !== open.speaker) ?? (!has(open, 'question') && /^no\b/.test(norm(rest[0].text)) ? rest[0] : undefined), steps = rest.filter((l) => has(l, 'instruction') && l.speaker !== host);
  const told = rest.filter((l) => l.speaker !== open.speaker), narrative = told.filter((l) => /\b(?:\w+ed|went|ran|sent|sold|threw|came|rang|said|had|was|were|did|got|took|made)\b/.test(norm(l.text)) && !has(l, 'instruction')).length / told.length;
  const shock = rest.filter((l) => l.speaker === open.speaker && (has(l, 'reaction') || has(l, 'question')) && l.w1 - l.w0 <= 5).length, turnabout = told.some((l) => /\b(?:wrong|already|turned out|suddenly|then the)\b/.test(norm(l.text)));
  const archetype: Archetype = disagree ? 'disagreement' : steps.length >= 2 || (steps.length && open.tags.has('ask')) ? 'tutorial' : narrative > 0.55 && shock >= 1 && turnabout ? 'anecdote' : 'question-answer';

  // The last line that closes the thought, and how quiet the room is around it.
  const button = [...rest].reverse().find((l) => l.w1 - l.w0 >= 4 && l.speaker !== host) ?? rest[rest.length - 1];
  const strongest = [...told].sort((a, b) => punch(b) - punch(a))[0];
  const payoff = archetype === 'anecdote' ? [...told].reverse().find((l) => has(l, 'contrast') && l !== button) ?? button : archetype === 'tutorial' ? steps[steps.length - 1] : button;
  // What happened, in order, is one chain: a missing link makes the ending meaningless. Only a long telling may lose some.
  const beats: Beat[] = [], chain = narrative > 0.5 && len <= 34;
  const push = (l: Line, role: BeatRole, need: Beat['need']) => { const prev = beats.at(-1); if (prev && prev.role === role && prev.need === need && prev.lines[0].speaker === l.speaker) { prev.lines.push(l); prev.t1 = l.t1; } else beats.push({ role, kind: 'say', assetId: r.asset.id, t0: l.t0, t1: l.t1, lines: [l], evidenceId: '', need }); };
  asked.forEach((l, i) => push(l, 'setup', i === asked.length - 1 || punch(l) > 0.6 ? 1 : 3));
  rest.forEach((l, i) => {
    if (l === payoff) push(l, 'payoff', 1);
    else if (l === button) push(l, 'button', 1);
    else if (l === disagree || has(l, 'correction')) push(l, 'correction', 1);
    else if (l.speaker === open.speaker) push(l, has(l, 'reaction') || has(l, 'agree') ? 'reaction' : 'attempt', has(l, 'reaction') || has(l, 'question') ? 2 : 3);
    // The first answer, instructions, and anything a later sentence points back to must stay.
    else push(l, 'turn', i === 0 || chain || has(l, 'instruction') || l === strongest || referredTo(l, rest[i + 1]) || asksAbout(rest[i + 1], l) ? 1 : 2);
  });
  for (const b of beats) b.evidenceId = say(r, b.role, b.lines, b.need, keep, { strength: 0.5 + Math.max(...b.lines.map(punch)) * 0.45, context: b.role === 'setup' ? [] : asked }).evidenceId;
  const paid = beats.find((b) => b.lines.includes(payoff))!, question = [...asked].sort((a, b) => punch(b) - punch(a))[0];
  const title = archetype === 'disagreement' || archetype === 'question-answer' ? plain(question.text) + (/\?$/.test(question.text) ? '?' : '') : plain((archetype === 'tutorial' ? told[0] : strongest).text);
  const substance = new Set(told.flatMap((l) => [...l.stems])).size, unsure = all.flatMap((l) => l.unsure).length;
  const strength = Math.min(1, 0.32 + Math.min(0.22, substance * 0.012) + punch(strongest) * 0.3 + (archetype === 'question-answer' ? 0 : 0.08) + (shock ? 0.05 : 0) + (told.some((l) => has(l, 'reason')) ? 0.05 : 0) - unsure * 0.04 - (len > 75 ? 0.1 : 0));
  const weak = asked.some((l) => has(l, 'greeting')) || all.every((l) => has(l, 'farewell') || has(l, 'instruction') || l.w1 - l.w0 < 4) ? 'This is the welcome or the goodbye, not a story.'
    : len < 9 || told.length < 2 || substance < 9 ? 'The answer is too short to stand alone.' : told.some((l) => has(l, 'correction') && has(l, 'number')) && told.length <= 4 ? 'This only settles a date. It is worth keeping for the long version.' : undefined;
  return { key: evidenceKey(r, 'exchange', open.t0), shape: 'exchange', archetype, assetIds: [r.asset.id], title, beats, premise: question.text, suspects: [], inserts: [], payoffId: paid.evidenceId, strength, weak, who: whoIs(r) };
}
/** "We had one boat" then "It sank": the next sentence leans on this one. */
const referredTo = (l: Line, next?: Line) => !!next && next.speaker === l.speaker && (PRONOUN_START.test(norm(next.text)) || /\b(?:it|them|that one)\b/.test(norm(next.text))) && overlap(l.stems, next.stems) === 0;
/** "And then?" means nothing without the sentence before it. */
const asksAbout = (q: Line | undefined, l: Line) => !!q && q.speaker !== l.speaker && q.tags.has('question') && q.stems.size <= 1;
/** How the recording itself describes the guest. Names are left to the owner: a misheard one on screen is worse than none. */
function whoIs(r: Reel): string | undefined {
  for (const l of r.lines) {
    const m = /\b(?:with|is|meet) ([\p{Lu}][\p{L}'-]+),? who ((?:runs|makes|builds|owns|teaches|writes|repairs|designs|works|grows|leads|started|founded|cooks|bakes|plays|studies)\b[^.!?]{4,60})/u.exec(l.text);
    if (!m || l.off) continue;
    // "She repairs forty clocks a week." "It is more like four." What the other person puts right is not repeated on screen.
    const reply = r.lines.slice(l.index + 1, l.index + 3).filter((x) => x.speaker !== l.speaker);
    return reply.some((x) => /\b(?:actually|no|not|well|more like|used to|smaller|bigger|wrong)\b/.test(norm(x.text))) ? undefined : m[2].charAt(0).toUpperCase() + m[2].slice(1);
  }
  return undefined;
}

// ───────────────────────────── one person tells or shows something ─────────────────────────────

/** "Watch what happens when I add this" promises the next sentence. */
const RAISES = /\b(?:(?:watch|look|guess|see) (?:what|this|how)|watch|listen|here(?:'s| is) (?:why|how|what|the)|the (?:reason|trick|problem|thing) is)\b/;
export const raises = (l?: Line): boolean => !!l && (l.tags.has('question') || RAISES.test(norm(l.text)));
const MOST = 55, LEAST = 14;
/** The parts of a long talk that can stand alone, best first, none sharing a sentence. A short talk is one part. */
function parts(lines: Line[]): [number, number][] {
  const len = lines[lines.length - 1].t1 - lines[0].t0;
  if (len <= MOST) return [[0, lines.length - 1]];
  const v = lines.map(punch), all: { a: number; b: number; v: number }[] = [];
  // A new subject shares no meaningful word with the sentence before it.
  const fresh = (i: number) => i === 0 || lines[i].gap > 1 || (lines[i].stems.size > 1 && overlap(lines[i].stems, lines[i - 1].stems) === 0 && !PRONOUN_START.test(norm(lines[i].text)));
  for (let a = 0; a < lines.length; a++) for (let b = a + 1, sum = v[a]; b < lines.length && lines[b].t1 - lines[a].t0 <= MOST; b++) {
    sum += v[b];
    if (lines[b].t1 - lines[a].t0 < LEAST || raises(lines[b])) continue;
    all.push({ a, b, v: v[a] + v[b] + sum / (b - a + 1) + (fresh(a) ? 0.2 : 0) + (b === lines.length - 1 || fresh(b + 1) ? 0.2 : 0) });
  }
  const out: typeof all = [], room = Math.min(12, Math.max(1, Math.round(len / 60)));
  for (const x of all.sort((p, q) => q.v - p.v)) { if (out.length === room || x.v < all[0].v * 0.6) break; if (out.every((y) => x.b < y.a || x.a > y.b)) out.push(x); }
  return out.map(({ a, b }) => [a, b]);
}
function monologues(r: Reel, all: Line[], keep: Keep): Story[] {
  // "Hi, I'm…" and "thanks for watching" say who is talking, not why to listen.
  const polite = (l: Line) => l.tags.has('greeting') || l.tags.has('farewell'), a0 = all.findIndex((l) => !polite(l)), z0 = all.findLastIndex((l) => !polite(l));
  if (a0 < 0) return [];
  const lines = all.slice(a0, z0 + 1);
  return parts(lines).flatMap(([a, b]) => monologue(r, lines.slice(a, b + 1), keep) ?? []);
}
function monologue(r: Reel, own: Line[], keep: Keep): Story | null {
  const words = new Set(own.flatMap((l) => [...l.stems])).size;
  if (words < 8) return null;
  const lead = own[0], last = own[own.length - 1], span = last.t1 - lead.t0, top = (l: Line[]) => [...l].sort((a, b) => punch(b) - punch(a))[0], strongest = top(own);
  // What it comes to is said in the second half, best of all right after a sentence that promised it; the last sentence closes it.
  const worth = (l: Line) => punch(l) + (raises(own[own.indexOf(l) - 1]) ? 0.25 : 0), paid = own.slice(Math.ceil(own.length / 2), -1).filter((l) => !raises(l) && !slip(l)).sort((a, b) => worth(b) - worth(a))[0] ?? last, chain = span <= 34;
  const beats = own.map((l, i) => {
    // Told in one breath, a story is a chain. A slip and what it corrects go together, and are the first to go.
    const slipped = slip(l) || (own[i + 1] && slip(own[i + 1]) && /^(?:no|sorry|wait)\b/.test(norm(own[i + 1].text)));
    const held = chain || l === lead || l === last || l === paid || l === strongest || l.tags.has('instruction') || l.tags.has('negation') || raises(l) || raises(own[i - 1]) || referredTo(l, own[i + 1]);
    const beat = say(r, l === lead ? 'setup' : l === paid ? 'payoff' : l === last ? 'button' : 'turn', [l], slipped ? 3 : held ? 1 : 2, keep, { strength: 0.5 + punch(l) * 0.45, context: own.slice(Math.max(0, i - 1), i) });
    if (slipped && l !== lead && !own.slice(i + 1, i + 3).some((n) => PRONOUN_START.test(norm(n.text)))) beat.skip = 'A slip of the tongue and its correction. Nothing after it depends on it.';
    return beat;
  });
  return { key: evidenceKey(r, 'talk', lead.t0), shape: 'exchange', archetype: own.filter((l) => l.tags.has('instruction')).length >= 2 ? 'tutorial' : 'moment', assetIds: [r.asset.id], title: plain(strongest.text), beats, premise: lead.text, suspects: [], inserts: [], payoffId: beats[own.indexOf(paid)].evidenceId, strength: Math.min(1, 0.35 + punch(strongest) * 0.3 + Math.min(0.2, words * 0.01)), weak: span < 6 || own.length < 2 ? 'There is not enough said here for a clip.' : undefined };
}

export function movingBox(v: VisionScan, a: number, b: number): Beat['box'] | null { return movers(activity(v, a, b), v, 0.12)[0]?.box ?? null; }
