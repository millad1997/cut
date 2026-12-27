/**
 * Stories from recordings nobody speaks in. Only what can be measured is claimed: the order of the clips, that two of them
 * begin the same way in the same place, which part of the picture was changed between them, how far the movement gets, and
 * whether something moves in one that stayed still in the other. What the things are is left to the person watching.
 */
import { basename, dirname } from 'node:path';
import type { Evidence } from '@cut/core';
import { activity, background, changes, energyIn, movers, pathOf, sameSetup, union, type Box, type VisionScan } from '@cut/media';
import { evidence, upper, type Reel } from './material.ts';
import type { Beat, Insert, Story } from './stories.ts';
import { shortest, yoursAsEvidence, type Yours } from './yours.ts';

type Keep = (e: Evidence) => string;
const side = ([x, y, w, h]: Box): string => { const cx = x + w / 2, cy = y + h / 2, a = cy < 0.36 ? 'top' : cy > 0.64 ? 'lower' : '', b = cx < 0.36 ? 'left' : cx > 0.64 ? 'right' : ''; return a && b ? `the ${a} ${b}` : a ? `the ${a === 'lower' ? 'lower part' : 'top'}` : b ? `the ${b} side` : 'the middle'; };
const start = (r: Reel) => r.analysis.motion[0]?.from ?? 0, end = (r: Reel) => r.analysis.motion.at(-1)?.to ?? r.analysis.durationSec;
const ORDINAL = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth'];

/** 0..1: whether two recordings begin with the same movement in the same place. */
export function sameStart(a: VisionScan, ta: number, b: VisionScan, tb: number): number {
  if (a.cols !== b.cols || a.rows !== b.rows) return 0;
  const x = activity(a, ta, ta + 1.6), y = activity(b, tb, tb + 1.6);
  let xy = 0, xx = 0, yy = 0;
  for (let i = 0; i < x.length; i++) { const u = Math.sqrt(x[i]), v = Math.sqrt(y[i]); xy += u * v; xx += u * u; yy += v * v; }
  return xx && yy ? xy / Math.sqrt(xx * yy) : 0;
}
/** The liveliest moment after the shared beginning, and where it is. */
export function climax(r: Reel, after: number): { t: number; from: number; to: number; box: Box } | null {
  const s = r.analysis.vision!, e = energyIn(s), k = s.perSecond;
  let best = -1;
  for (let i = Math.ceil(after * k); i < e.length; i++) { const v = (e[i - 1] ?? 0) + e[i] * 2 + (e[i + 1] ?? 0); if (best < 0 || v > (e[best - 1] ?? 0) + e[best] * 2 + (e[best + 1] ?? 0)) best = i; }
  if (best < 0 || e[best] < 8) return null;
  const t = best / k, box = movers(activity(s, t - 0.2, t + 0.6), s, 0.15)[0]?.box;
  if (!box) return null;
  // It begins where this part of the picture first comes alive.
  const own = energyIn(s, box), top = Math.max(...own);
  let from = best;
  while (from > 0 && own[from - 1] > top * 0.12) from--;
  let to = best;
  while (to < own.length - 1 && Math.max(...own.slice(to, to + 3)) > top * 0.1) to++;
  return { t, from: from / k, to: (to + 1) / k, box };
}

export function silentStories(list: Reel[], keep: Keep, spoken: boolean, yours: Yours | null = null): Story[] {
  const found = silent(list, keep, spoken);
  return yours ? found.map((s) => named(s, yours, list, keep)) : found;
}
/** The same story with the owner's words for it: their question or sentence opens it, their name for it is its title. What was measured stays as it was. */
function named(s: Story, y: Yours, list: Reel[], keep: Keep): Story {
  const id = keep(yoursAsEvidence(list.find((r) => r.asset.id === s.assetIds[0])!.asset, y)), title = shortest(60, y.what, y.goal), premise = shortest(64, y.asks, y.goal, y.what);
  return { ...s, yours: y, measured: s.premise, extra: [...(s.extra ?? []), id], ...(title && { title: title.replace(/\.$/, '') }), ...(premise && { premise }) };
}
function silent(list: Reel[], keep: Keep, spoken: boolean): Story[] {
  const usable = list.filter((r) => r.analysis.vision && r.analysis.motion.length && !(spoken && r.analysis.closeup));
  if (!usable.length || (spoken && usable.length < 2)) return [];
  const out: Story[] = [], groups: Reel[][] = [];
  for (const r of usable) { const g = groups.find((x) => sameSetup(x[0].analysis.vision!, r.analysis.vision!) >= 0.75); if (g) g.push(r); else groups.push([r]); }
  for (const g of groups) { const s = tries(g, usable, keep); if (s) out.push(s); }
  if (!out.length) out.push(usable.length === 1 ? oneTake(usable[0], keep) : sequence(usable, keep));
  return out;
}

function see(r: Reel, role: Beat['role'], t0: number, t1: number, claim: string, need: Beat['need'], keep: Keep, more: Partial<Beat> & { kind2?: Evidence['kind']; roles?: Evidence['roles']; strength?: number; context?: Evidence['context']; data?: Evidence['data'] } = {}): Beat {
  const { kind2, roles, strength, context, data, ...rest } = more;
  const id = keep(evidence(r.asset, { kind: kind2 ?? 'visual', claim, basis: 'observed', roles: roles ?? (role === 'payoff' ? ['payoff', 'proof'] : role === 'button' ? ['button'] : [role as Evidence['roles'][number]]), t0, t1, strength: strength ?? 0.7, context, data }));
  return { role, kind: 'see', assetId: r.asset.id, t0, t1, lines: [], evidenceId: id, need, ...rest };
}

function tries(group: Reel[], all: Reel[], keep: Keep): Story | null {
  // The largest set of clips that begin alike.
  let set: Reel[] = [];
  for (const a of group) { const own = group.filter((b) => b === a || sameStart(a.analysis.vision!, start(a), b.analysis.vision!, start(b)) >= 0.72); if (own.length > set.length) set = own; }
  if (set.length < 2) return null;
  const lastTry = set[set.length - 1], prevTry = set[set.length - 2], order = (r: Reel) => all.indexOf(r), firstTry = set[0];
  const L = lastTry.analysis.vision!, P = prevTry.analysis.vision!, top = climax(lastTry, start(lastTry) + 1.6);
  if (!top) return null;
  const still = energyIn(P, top.box).reduce((a, b) => a + b, 0) / Math.max(1, energyIn(L, top.box).reduce((a, b) => a + b, 0)), fresh = still < 0.12;
  const moved = changes(L, background(P, start(prevTry) + 1.6), background(L, start(lastTry) + 1.6)).filter((m) => m.share > 0.15), spot = moved.length ? union(moved.map((m) => m.box)) : null;
  const between = group.filter((r) => order(r) > order(prevTry) && order(r) < order(lastTry) && !set.includes(r)), before = group.filter((r) => order(r) < order(firstTry));

  // One object that is moved leaves two marks: where it was and where it is. More than that, or several adjustments on film, is not "one thing".
  const single = between.length <= 1 && moved.length <= 2;

  const beats: Beat[] = [];
  for (const r of before) { const m = [...r.analysis.motion].sort((a, b) => b.strength - a.strength)[0]; beats.push(see(r, 'setup', m.from, Math.min(m.to + 0.3, r.analysis.durationSec), 'The setup is put together before the first try.', 2, keep, { kind2: 'action', box: m.box })); }
  set.forEach((r, i) => {
    const from = Math.max(0, start(r) - 0.3), last = i === set.length - 1, stop = last ? top.from : Math.min(end(r) + 0.4, r.analysis.durationSec), path = pathOf(r.analysis.vision!, Math.floor((start(r) + 1.6) * L.perSecond), Math.floor(end(r) * L.perSecond)), stopAt = path.at(-1) ?? [0.5, 0.5];
    const word = ORDINAL[i] ?? `Try ${i + 1}`;
    beats.push(see(r, i ? 'turn' : 'attempt', from, stop, i ? `Try ${i + 1}, the ${word.toLowerCase()}, has the same start in the same place.` : `Try ${i + 1}, the first.${last ? '' : ` The movement stopped in ${side([stopAt[0] - 0.02, stopAt[1] - 0.02, 0.04, 0.04])}. It stops here.`}`, 1, keep, { attempt: i + 1, roles: i ? ['turn', 'attempt'] : ['attempt', 'hook'], data: { stops: stopAt.map((x) => Math.round(x * 100) / 100) } }));
    if (r === prevTry) for (const c of between) {
      const m = [...c.analysis.motion].sort((a, b) => b.strength - a.strength)[0];
      beats.push(see(c, 'correction', Math.max(0, m.from - 0.1), Math.min(m.to + 0.2, c.analysis.durationSec), spot ? `Between the two tries, something in ${side(spot)} of the picture is moved. ${single ? 'No other part of the setup looks different.' : 'Other parts of the setup look different too.'}` : 'Something is adjusted between the two tries.', 1, keep, { kind2: 'action', roles: ['correction', 'turn'], box: spot ?? m.box, strength: 0.8 }));
    }
  });
  const claim = fresh ? `This time something in ${side(top.box)} moves that stayed still in the try before. Try ${set.length - 1} never got here.` : `The liveliest moment of the last try is in ${side(top.box)}.`;
  const paid = see(lastTry, 'payoff', top.from, Math.min(lastTry.analysis.durationSec, Math.max(top.to, top.from + 1.6)), claim, 1, keep, { kind2: 'comparison', box: top.box, strength: fresh ? 0.92 : 0.6, attempt: set.length, context: [{ assetId: prevTry.asset.id, t0: start(prevTry), t1: end(prevTry) }], data: { stillBefore: fresh } });
  beats.push(paid);
  const inserts: Insert[] = all.filter((r) => !group.includes(r) && r.analysis.closeup && set.some((x) => x.asset.id === r.analysis.closeup!.of)).map((r) => {
    const near = r.analysis.closeup!, a = start(r), b = end(r);
    return { assetId: r.asset.id, still: a > 0.8 ? [0.1, a] : null, change: [a, b] as [number, number], after: null, evidenceId: keep(evidence(r.asset, { kind: 'visual', claim: `“${r.asset.name}” looks like a nearer view of the same thing. This match is a guess.`, basis: 'observed', roles: ['turn'], t0: 0, t1: b, strength: 0.6, data: { why: near.why } })), of: { assetId: near.of, t0: near.t0, t1: near.t1 } };
  });
  const topic = folderName(group), count = set.length === 2 ? 'Two' : set.length === 3 ? 'Three' : String(set.length);
  const frameId = keep(evidence(firstTry.asset, { kind: 'visual', claim: `${count} tries are filmed in the same place and begin with the same movement.${spot || between.length ? single ? ' One thing is changed between them.' : ' More than one thing is changed between them.' : ''}`, basis: 'observed', roles: ['context', 'hook'], t0: 0, t1: firstTry.analysis.durationSec, strength: 0.75, context: set.slice(1).map((r) => ({ assetId: r.asset.id, t0: 0, t1: r.analysis.durationSec })) }));
  return {
    extra: [frameId], key: `tries:${firstTry.asset.file.hash?.slice(0, 12) ?? firstTry.asset.id}`, shape: 'tries', archetype: 'attempt-outcome', assetIds: [...new Set(beats.map((b) => b.assetId))], title: `${topic ? `${topic}: ${ORDINAL[0].toLowerCase()}` : ORDINAL[0]} try, ${between.length ? single ? 'one change, ' : 'changes, ' : ''}${(ORDINAL[set.length - 1] ?? 'last').toLowerCase()} try`,
    beats, premise: `${count} tries.${between.length || spot ? single ? ' One thing changed.' : ' Then something changed.' : ''}`, suspects: [], inserts, payoffId: paid.evidenceId, strength: Math.min(1, 0.55 + (fresh ? 0.2 : 0) + (between.length ? 0.1 : 0) + (spot ? 0.05 : 0)),
    weak: fresh || spot ? undefined : 'The tries look the same from start to finish, so there is no outcome to show.',
  };
}

/** A single clip: the way in, the liveliest moment and how it settles, in one piece. */
function oneTake(r: Reel, keep: Keep): Story {
  const spans = r.analysis.motion, top = [...spans].sort((a, b) => b.strength - a.strength)[0], len = r.analysis.durationSec, a = Math.max(0, spans[0].from - 0.6), z = Math.min(len, spans.at(-1)!.to + 0.6), p0 = Math.max(a, top.peak - 1), p1 = Math.min(z, top.peak + 1.6);
  const beats: Beat[] = [];
  if (p0 - a > 0.8) beats.push(see(r, 'setup', a, p0, 'Movement begins.', 1, keep, { strength: 0.5 }));
  beats.push(see(r, 'payoff', p0, p1, `One take. The movement is liveliest in ${side(top.box)}.`, 1, keep, { box: top.box, strength: 0.6 }));
  if (z - p1 > 0.8) beats.push(see(r, 'button', p1, z, 'The movement settles.', 2, keep, { strength: 0.5 }));
  const topic = folderName([r]);
  return { key: `take:${r.asset.file.hash?.slice(0, 12) ?? r.asset.id}`, shape: 'tries', archetype: 'moment', assetIds: [r.asset.id], title: topic ? `${topic}, one take` : 'One take', beats, premise: 'One take.', suspects: [], inserts: [], payoffId: beats.find((b) => b.role === 'payoff')!.evidenceId, strength: 0.45, weak: z - a < 2.5 ? 'There is too little movement in this clip for a cut.' : undefined };
}
/** No repeated tries: the clips in the order they were filmed, each from where movement begins to just after its peak. */
function sequence(list: Reel[], keep: Keep): Story {
  const ranked = [...list].sort((a, b) => Math.max(...b.analysis.motion.map((m) => m.strength * m.box[2])) - Math.max(...a.analysis.motion.map((m) => m.strength * m.box[2]))), best = ranked[0];
  const beats = list.slice(0, 8).map((r, i) => { const m = [...r.analysis.motion].sort((a, b) => b.strength - a.strength)[0]; return see(r, r === best ? 'payoff' : i ? 'turn' : 'setup', Math.max(0, m.peak - 1.2), Math.min(r.analysis.durationSec, m.peak + 1.4), r === best ? `The liveliest movement in these clips is in ${side(m.box)} of “${r.asset.name}”.` : `Movement begins, peaks and ends in “${r.asset.name}”.`, r === best ? 1 : 2, keep, { box: m.box, strength: 0.45 }); });
  const topic = folderName(list);
  return { key: `clips:${list[0].asset.file.hash?.slice(0, 12) ?? list[0].asset.id}`, shape: 'tries', archetype: 'moment', assetIds: list.map((r) => r.asset.id), title: topic ? `${topic}, in the order it was filmed` : 'Clips in the order they were filmed', beats, premise: 'In the order it was filmed.', suspects: [], inserts: [], payoffId: beats.find((b) => b.role === 'payoff')!.evidenceId, strength: 0.42, weak: undefined };
}
/** The folder's name is the owner's own word for what this is. Camera and system folders say nothing. */
export function folderName(list: Reel[]): string {
  const dirs = new Set(list.map((r) => (r.asset.file.scope === 'original' ? dirname(r.asset.file.path) : '')));
  if (dirs.size !== 1) return '';
  const name = basename([...dirs][0]).replace(/[_-]+/g, ' ').trim();
  return name.length < 3 || name.length > 40 || /^(?:dcim|\d+.*|camera.*|downloads?|desktop|documents|movies|videos?|media|clips?|footage|untitled.*|new folder.*|import.*|upload.*|tmp|temp|files?|raw|export.*)$/i.test(name) ? '' : upper(name);
}
