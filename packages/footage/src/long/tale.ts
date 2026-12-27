/**
 * One story told from several recordings: how it began, what happened, how it ended. The recordings are put in the order in
 * which they were made, the words they share show what the story is about, and passages are chosen by the work they do in it.
 * Nothing is moved to where it did not happen: a later sentence is never placed before an earlier one.
 */
import { framesToSec, clipEnd, hashString, shiftLocalTimes, type CutPlan, type Destination, type Evidence, type StoryIdea, type StudioContext, type VideoClip } from '@cut/core';
import { CutBuilder, cutScope, finishCut, recipeFor } from '@cut/director';
import { sameSetup } from '@cut/media';
import { Cutter, STILL, type Framing } from '../cutter.ts';
import { finishSound, type Directing } from '../direct.ts';
import { norm, overlap, type Line } from '../lines.ts';
import { clock, evidence, materialOf, plain, type Material, type Reel } from '../material.ts';
import { punch, type Story } from '../stories.ts';
import { housekeeping } from './chapters.ts';
import { readAll } from './scenes.ts';
import { chronological, dayOf, recordedAt, sameDay, type Recorded } from './when.ts';

export type TaleRole = 'beginning' | 'development' | 'turn' | 'end';
export interface Block { id: string; reel: Reel; order: number; lines: Line[]; sec: number; begins: number; trouble: number; turns: number; ends: number; thread: number; worth: number }
export interface Told { block: Block; role: TaleRole; why: string }
export interface Tale { told: Told[]; reels: Reel[]; silent: Reel[]; because: string; thread: string[]; seconds: number; notes: string[] }
export interface TaleOptions { targetSec: [number, number]; size?: { width: number; height: number }; destination?: Destination; assetIds?: string[]; topic?: string; variation?: number; look?: string }

const BEGIN = /\b(?:my name is|i am here|yesterday|today|day one|first day|it (?:all )?(?:starts|started|began)|the plan|(?:i|we) (?:want|wanted|decided|would like) to|(?:i|we)(?:'m| am|'re| are) going to|(?:i|we) bought|once upon|so this is|the idea)\b/;
/** Who is telling it, which nobody can work out later. */
const WHO = /\b(?:my name is|i(?:'m| am) called|i(?:'m| am) (?:a|an|the) \w+|call me)\b/;
const TROUBLE = /\b(?:rotten|broken|broke|wrong|not nice|bad news|problem|worst|afraid|fell|on the floor|collapsed|leak\w*|stuck|lost|crazy|(?:did|does|do|could|can|would|will|was|is) not|didn't|doesn't|couldn't|can't|cannot|won't|nobody|too (?:late|small|big|deep|expensive)|did not plan|gave up|give up|selling it)\b/;
const TURN = /\b(?:then|but|so i|finally|suddenly|instead|turned out|the solution|tried|helped|in two days|started|and now|we finished|she said|he said)\b/;
const END = /\b(?:in the end|finally|at last|has been open|is open|finished|we did it|it works|looking back|i(?:'ve| have) learned|i learned|people ask me|the hardest part|if you have|if i could|now we|today is the|was afraid|years later|still)\b/;
const ASIDE = /\b(?:by the way|not so important|does not matter|never mind|anyway)\b/;

function blocksOf(r: Reel, order: number): Block[] {
  const lines = r.lines.filter((l) => !l.off), out: Line[][] = [], talks = new Set(lines.map((l) => l.speaker)).size > 1;
  let cur: Line[] = [];
  const len = () => (cur.length ? cur[cur.length - 1].t1 - cur[0].t0 : 0), flush = () => { if (cur.length) out.push(cur); cur = []; }, unit = new Map(r.units.flatMap((u) => u.lines.map((l) => [l.id, u.id] as const)));
  for (const l of lines) {
    const p = cur.at(-1);
    // An answer stays with its question; otherwise a pause, a new subject or enough said begins a new block.
    const holds = p && (p.tags.has('question') || (talks && l.speaker !== p.speaker && l.gap < 1.2));
    if (p && !holds && (l.gap >= 1.15 || (talks && unit.get(l.id) !== unit.get(p.id)) || len() > 20 || (len() > 9 && overlap(l.stems, new Set(cur.flatMap((x) => [...x.stems]))) === 0 && l.gap > 0.5))) flush();
    cur.push(l);
  }
  flush();
  const rate = (own: Line[], re: RegExp, tags: Parameters<Line['tags']['has']>[0][]) => Math.min(1, own.reduce((n, l) => n + (re.test(norm(l.text)) ? 0.45 : 0) + (tags.some((t) => l.tags.has(t)) ? 0.25 : 0), 0));
  /** "Hello. Is it on? Yes, it is on." is said to the camera, not to the people who watch. */
  const chat = (l: Line) => housekeeping(l) || /\b(?:is it (?:on|recording|running)|it is (?:on|recording|running)|can you (?:see|hear) me|testing)\b/.test(norm(l.text)) || (l.tags.has('greeting') && l.w1 - l.w0 <= 3) || /^(?:okay|so|right|well|hello|hi)[.!]?$/.test(norm(l.text));
  return out.flatMap((all) => { const a = all.findIndex((l) => !chat(l)), z = all.findLastIndex((l) => !chat(l)); return a < 0 ? [] : [all.slice(a, z + 1)]; }).map((own): Block => {
    const last = own[own.length - 1], first = own[0], best = Math.max(...own.map(punch)), aside = own.some((l) => ASIDE.test(norm(l.text))) ? 0.45 : 0, poor = own.every(housekeeping) || own.reduce((n, l) => n + l.w1 - l.w0, 0) < 6 ? 0.6 : 0;
    return { id: `${r.asset.id}:${first.index}`, reel: r, order, lines: own, sec: last.t1 - first.t0, begins: rate(own, BEGIN, ['intro']), trouble: rate(own, TROUBLE, ['problem', 'failure']), turns: rate(own, TURN, ['success', 'attempt', 'correction', 'cause', 'result']), ends: rate(own, END, ['success']) * 0.7 + Math.min(0.3, last.after * 0.12) + Math.max(0, punch(last)) * 0.2, thread: 0, worth: best * 0.6 + Math.min(0.3, own.reduce((n, l) => n + l.stems.size, 0) * 0.02) - aside - poor - own.reduce((n, l) => n + l.unsure.length, 0) * 0.05 };
  });
}

export function planTale(m: Material, o: TaleOptions, when: Record<string, Recorded>): Tale {
  const wanted = o.assetIds?.length ? new Set(o.assetIds) : null, all = [...readAll(m).reels.values()].filter((r) => !wanted || wanted.has(r.asset.id)), { list, because } = chronological(all, when), spoken = list.filter((r) => r.lines.some((l) => !l.off)), silent = list.filter((r) => !spoken.includes(r) && r.asset.video), [lo, hi] = o.targetSec, notes: string[] = [];
  if (!spoken.length) throw new Error('Nobody speaks in these recordings, so there is no story to put in order from their words. Clips without speech can be made into short cuts instead.');
  const blocks = spoken.flatMap((r, i) => blocksOf(r, i));
  // What the recordings have in common is what the story is about.
  const seen = new Map<string, Set<number>>(); for (const b of blocks) for (const l of b.lines) for (const w of l.stems) { const s = seen.get(w) ?? new Set(); s.add(b.order); seen.set(w, s); }
  const asked = o.topic ? new Set(norm(o.topic).split(/\W+/).filter((w) => w.length > 2)) : null, thread = new Map([...seen].filter(([w, s]) => (spoken.length > 1 ? s.size > 1 : true) || [...(asked ?? [])].some((t) => w.startsWith(t.slice(0, 5)))).map(([w, s]) => [w, (s.size / spoken.length) * ([...(asked ?? [])].some((t) => w.startsWith(t.slice(0, 5))) ? 3 : 1)]));
  const most = Math.max(...blocks.map((b) => (b.thread = [...new Set(b.lines.flatMap((l) => [...l.stems]))].reduce((n, w) => n + (thread.get(w) ?? 0), 0))), 1e-6);
  for (const b of blocks) b.thread /= most;
  const value = (b: Block) => b.worth + b.thread * 0.45, told = new Map<string, Told>(), seconds = () => [...told.values()].reduce((n, t) => n + t.block.sec, 0) + Math.max(0, told.size - 1) * 0.3, room = (b: Block, cap = hi) => seconds() + b.sec <= cap;
  const take = (b: Block | undefined, role: TaleRole, why: string) => { if (b && !told.has(b.id)) told.set(b.id, { block: b, role, why }); }, of = (i: number) => blocks.filter((b) => b.order === i), top = (l: Block[], f: (b: Block) => number) => [...l].sort((a, b) => f(b) - f(a))[0], n = spoken.length;

  /** The best run of whole sentences of a block that fits into a share of the piece. A question is never left without its answer. */
  const tight = (b: Block | undefined, most: number, f: (l: Line, i: number, n: number) => number): Block | undefined => {
    if (!b || b.sec <= most) return b;
    let best: Line[] = [], score = -Infinity;
    b.lines.forEach((first, i) => { for (let j = i; j < b.lines.length && b.lines[j].t1 - first.t0 <= most; j++) { const own = b.lines.slice(i, j + 1), v = own.reduce((s, l) => s + f(l, b.lines.indexOf(l), b.lines.length), 0) + own.length * 0.12 - (/^(?:(?:and|but|so|then) )?(?:it|that|this|he|she|they)\b/.test(norm(first.text)) ? 1.1 : 0) - (own[own.length - 1].tags.has('question') ? 1 : 0) - (i && b.lines[i - 1].tags.has('question') ? 1 : 0); if (v > score) { score = v; best = own; } } });
    return best.length ? { ...b, lines: best, sec: best[best.length - 1].t1 - best[0].t0 } : b;
  };
  const opening = of(0).slice(0, 4), start = opening.find((b) => WHO.test(norm(b.lines.map((l) => l.text).join(' ')))) ?? top(of(0), (b) => b.begins * 1.1 + value(b) - of(0).indexOf(b) * 0.12), later = blocks.filter((b) => (n > 1 ? b.order === n - 1 : of(0).indexOf(b) > of(0).indexOf(start)));
  const first = tight(start, hi * 0.24, (l) => punch(l) + (BEGIN.test(norm(l.text)) ? 0.5 : 0))!;
  take(first, 'beginning', 'Says who this is and how it began.');
  const goal = of(0).find((b) => b !== start && of(0).indexOf(b) > of(0).indexOf(start) && /\b(?:plan|want to|going to|goal|idea)\b/.test(norm(b.lines.map((l) => l.text).join(' '))));
  const aimed = tight(goal, hi * 0.16, (l) => punch(l) + (BEGIN.test(norm(l.text)) ? 0.6 : 0));
  if (aimed && room(aimed, hi * 0.42)) take(aimed, 'beginning', 'Says what is supposed to happen.');
  const finish = top(later, (b) => b.ends * 1.2 + value(b) + (later.indexOf(b) / Math.max(1, later.length)) * 0.35);
  const close = tight(finish, hi * 0.26, (l, i, n) => punch(l) + (END.test(norm(l.text)) ? 0.4 : 0) + (i / n) * 0.2);
  if (close) take(close, 'end', 'Says how it came out.'); else notes.push('The recordings do not say how this ended, so the piece stops at the last thing that is told.');
  // Every recording in between gets its say: what went wrong first, and what was done about it.
  const middle = Array.from({ length: Math.max(0, n - 2) }, (_, i) => i + 1), share = (hi - seconds()) / Math.max(1, middle.length);
  for (const i of middle) {
    const own = of(i), bad = top(own, (b) => b.trouble + value(b) * 0.9 - (b.trouble > 0.2 ? b.turns * 0.45 : 0));
    if (!bad || value(bad) < 0.25) { notes.push(`“${spoken[i].asset.name}” adds nothing to this story, so it is not used.`); continue; }
    // In a short piece every recording gets an equal part of what is left.
    const told1 = tight(bad, Math.max(6, share * 0.52), (l) => punch(l) + (TROUBLE.test(norm(l.text)) ? 0.5 : 0))!;
    if (!room(told1)) continue;
    take(told1, bad.trouble > 0.2 ? 'development' : 'turn', bad.trouble > 0.2 ? 'Something goes wrong.' : 'Something changes.');
    const fix = top(own.filter((b) => own.indexOf(b) > own.indexOf(bad)), (b) => b.turns + value(b) * 0.8 + (own.indexOf(b) === own.indexOf(bad) + 1 ? 0.25 : 0));
    const done = tight(fix, Math.max(6, share * 0.56), (l) => punch(l) + (TURN.test(norm(l.text)) ? 0.5 : 0));
    if (done && fix && value(fix) > 0.42 && done.sec >= 2.5) {
      if (room(done)) take(done, 'turn', 'What was done about it.');
      // A problem that is told and never solved is worse than one that is left out.
      else if (bad.trouble > 0.2 && middle.length > 1) { told.delete(told1.id); notes.push(`What went wrong in “${spoken[i].asset.name}” is left out, because there is no room to say how it was solved.`); }
    }
  }
  // Then the best of the rest, close to what is already told, until the length is right.
  const aim = lo + (hi - lo) * 0.62, near = (b: Block) => [...told.values()].some((t) => t.block.order === b.order && Math.abs(of(b.order).indexOf(t.block) - of(b.order).indexOf(b)) === 1), words = (b: Block) => new Set(b.lines.flatMap((l) => [...l.stems]));
  for (let guard = 0; guard < 200 && seconds() < aim; guard++) {
    const next = top(blocks.filter((b) => !told.has(b.id) && value(b) > 0.42 && b.sec >= 2.5 && room(b) && !(b.order === n - 1 && finish && b.lines[0].t0 > finish.lines[0].t0 && b.ends < 0.35)), (b) => value(b) + (near(b) ? 0.15 : 0) - Math.max(0, ...[...told.values()].map((t) => overlap(words(b), words(t.block)) / Math.max(3, words(b).size))) * 0.5);
    if (!next) break;
    const e = finish && (next.order > finish.order || (next.order === finish.order && next.lines[0].t0 > finish.lines[0].t0));
    take(next, next.order === 0 && next.lines[0].t0 < start.lines[0].t0 + 40 ? 'beginning' : e ? 'end' : next.trouble > next.turns ? 'development' : 'turn', e ? 'Looks back at it.' : next.trouble > next.turns ? 'Adds what stood in the way.' : 'Adds what moved it forward.');
  }
  // Too long still: the least telling sentences at the edge of a block go first, never the beginning or the end.
  for (let guard = 0; guard < 60 && seconds() > hi; guard++) {
    const t = [...told.values()].filter((x) => x.block.lines.length > 2).sort((a, b) => b.block.sec - a.block.sec)[0];
    if (!t) { const out = [...told.values()].filter((x) => x.role !== 'beginning' && x.role !== 'end').sort((a, b) => value(a.block) - value(b.block))[0]; if (!out) break; told.delete(out.block.id); continue; }
    const l = [...t.block.lines], a = l[0], z = l[l.length - 1]; if (t.role !== 'end' && punch(z) <= punch(a)) l.pop(); else l.shift();
    t.block = { ...t.block, lines: l, sec: l[l.length - 1].t1 - l[0].t0 };
  }
  const order = [...told.values()].sort((a, b) => a.block.order - b.block.order || a.block.lines[0].t0 - b.block.lines[0].t0), total = seconds();
  // Whatever comes last is the end, whatever it was chosen for.
  if (order.length > 1) { order[order.length - 1].role = 'end'; order[0].role = 'beginning'; }
  if (total < lo * 0.92) notes.push(`These recordings hold about ${Math.round(total)} seconds that belong to this story. You asked for ${Math.round(lo)}, and CUT did not fill the rest with other talk.`);
  return { told: order, reels: spoken, silent, because, thread: [...thread].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([w]) => w), seconds: total, notes };
}

export interface TalePlan extends CutPlan { idea: StoryIdea; tale: Tale }
export async function directTale(ctx: StudioContext, o: TaleOptions): Promise<TalePlan> {
  ctx.onProgress({ stage: 'plan', label: 'Putting the recordings in order', progress: 0.1 });
  const m = await materialOf(ctx), when: Record<string, Recorded> = {};
  for (const a of Object.values(m.assets)) if (a.origin === 'import' && a.kind !== 'image') when[a.id] = await recordedAt(a, ctx.projectDir);
  const tale = planTale(m, o, when), { told } = tale, dest = o.destination ?? 'web', size = o.size ?? { width: 1920, height: 1080 }, found: Evidence[] = [], keep = (e: Evidence) => { if (!found.some((x) => x.id === e.id)) found.push(e); return e.id; };
  ctx.onProgress({ stage: 'plan', label: 'Laying out the story', progress: 0.45 });
  const ids = told.map(({ block: b, role }) => keep(evidence(b.reel.asset, { kind: 'speech', claim: `${b.reel.asset.name}, ${clock(b.lines[0].t0)}: “${b.lines.map((l) => l.text).join(' ')}”`, basis: 'quoted', roles: role === 'beginning' ? ['setup', 'hook'] : role === 'end' ? ['payoff'] : role === 'turn' ? ['turn'] : ['problem'], t0: b.lines[0].t0, t1: b.lines[b.lines.length - 1].t1, quote: b.lines.map((l) => l.text).join(' '), strength: Math.max(0.3, Math.min(1, b.worth + b.thread * 0.3)) })));
  const dated = new Map<string, string>(); for (const r of [...tale.reels, ...tale.silent]) { const w = when[r.asset.id]; if (w.basis !== 'file') dated.set(r.asset.id, keep(evidence(r.asset, { kind: 'visual', claim: `“${r.asset.name}” was recorded on ${dayOf(w.ms)} ${new Date(w.ms).getUTCFullYear()}, according to ${w.basis === 'camera' ? 'the camera' : 'its file name'}.`, basis: 'observed', roles: ['context'], t0: 0, t1: 1, strength: 0.6 }))); }
  const lead = [...told[0].block.lines].filter((l) => l.text.length <= 84 && !housekeeping(l)).sort((a, b) => punch(b) - punch(a))[0] ?? told[0].block.lines[0], last = told[told.length - 1], paid = [...last.block.lines].sort((a, b) => punch(b) - punch(a))[0], key = `tale:${told.map((t) => t.block.id).join('|')}`;
  const idea: StoryIdea = {
    id: `idea_${hashString(key).slice(0, 8)}`, studio: 'footage', title: plain(lead.text).replace(/^(?:And|But|So|My name is [^,]+,(?: and)?) /u, '').replace(/^\p{Ll}/u, (c) => c.toUpperCase()), archetype: 'anecdote', hook: `“${lead.text}”`, firstFrame: 'The person who tells it, at the start', viewer: 'People who want to see how it turned out', payoff: plain(paid.text), shareLine: `“${paid.text}”`, whyWatch: 'It follows one undertaking from the first day to the last',
    sourceNote: `${tale.reels.length} recordings${tale.because ? `. ${tale.because}` : ''}`, evidence: ids, beats: told.map((t, i) => ({ role: t.role, evidenceId: ids[i], line: t.block.lines.map((l) => l.text).join(' '), note: t.why })), score: { total: 0.8, parts: {} }, evergreen: true, status: 'selected', writer: 'rules',
  };
  const facts = { ...Object.fromEntries(found.map((e) => [e.id, e])), ...ctx.project.evidence }, known: StudioContext = { ...ctx, project: { ...ctx.project, evidence: facts } }, look = o.look ?? (ctx.project.brief.look !== 'auto' ? ctx.project.brief.look : 'documentary');
  const base = recipeFor(dest, idea, known, { look, targetSec: o.targetSec, size, destination: dest }), recipe = { ...base, pace: o.targetSec[1] > 100 ? 'calm' as const : base.pace, shotSec: Math.max(base.shotSec, 4.5), captionPreset: 'subtitle' as const, look: { ...base.look, motion: { ...base.look.motion, cut: null, accent: { type: 'dissolve' as const, frames: 14 } } } };
  const b = new CutBuilder({ project: known.project, recipe, name: idea.title, scope: cutScope(known, idea, `tale${size.width}x${size.height}${Math.round(o.targetSec[1])}`, o.variation ?? 0), size }), byId = readAll(m).reels, c = new Cutter(b, recipe, byId, ctx.project.brief.cleanup), talk = new Map<string, number>();
  for (const t of told) for (const l of t.block.lines) if (l.speaker) talk.set(`${t.block.reel.asset.id}/${l.speaker}`, (talk.get(`${t.block.reel.asset.id}/${l.speaker}`) ?? 0) + l.t1 - l.t0);

  // ── laying it out ──
  let before: Told | null = null, day: number | null = null, shown = 0, shot: VideoClip | undefined;
  const joins: { prev: VideoClip; next: VideoClip }[] = [], tall = size.height > size.width, middle = told.length > 3;
  for (const [i, t] of told.entries()) {
    const { block: k } = t, r = k.reel, id = r.asset.id, w = when[id], prev = before?.block, runs = prev && prev.reel === r && k.lines[0].index === prev.lines[prev.lines.length - 1].index + 1, moved = prev && prev.reel !== r;
    // Work without words that was filmed between two passages belongs between them.
    if (moved && middle) for (const s of tale.silent) if (shown < 3 && when[s.asset.id].ms > when[prev.reel.asset.id].ms && when[s.asset.id].ms < w.ms) { const from = liveliest(s), len = Math.min(o.targetSec[1] > 100 ? 4.2 : 2.8, s.analysis.durationSec - from - 0.1); if (len > 1.2) { const h = c.hear(s.asset.id, from, from + len, tall ? { type: 'one', subject: { type: 'action' } } : { type: 'wide' }, { beat: 'What happened meanwhile', evidenceId: dated.get(s.asset.id), gain: 0, fadeIn: 0.3, fadeOut: 0.4, transition: 'accent' }); shown++; shot = h.pictures.at(-1); if (dated.has(s.asset.id)) dateLabel(b, dayOf(when[s.asset.id].ms), h.from + 0.25, h.to); day = when[s.asset.id].ms; } }
    const close = before?.block.reel.analysis.vision && r.analysis.vision && moved ? sameSetup(before.block.reel.analysis.vision, r.analysis.vision) : 0, later = moved && day !== null && !sameDay(day, w.ms), end = k.lines[k.lines.length - 1];
    const who = new Set(k.lines.map((l) => l.speaker)).size, framing = (p: { speaker?: string }): Framing => (tall || who > 1 ? { type: 'one', subject: { type: 'person', speaker: p.speaker } } : { type: 'one', subject: { type: 'person', speaker: p.speaker }, zoom: undefined });
    const at = b.now, laid = c.talk(k.lines, {
      beat: t.role === 'beginning' ? 'Beginning' : t.role === 'end' ? 'End' : t.role === 'turn' ? 'What was done' : 'What went wrong', evidenceId: ids[i], head: runs ? Math.min(0.5, k.lines[0].gap / 2) : 0.22, tail: i === told.length - 1 ? Math.min(1.6, Math.max(0.4, end.after - 0.15)) : Math.min(runs ? 0.3 : 0.7, Math.max(0.16, end.after - 0.2)), framing, keepPauses: k.lines.slice(1).filter((l) => l.gap > 0.5 && punch(l) > 0.6).map((l) => l.t0 - 0.05),
      // Time has passed, so the pictures melt into each other. On the same day, or from the same spot, a plain cut is honest and calmer.
      transition: moved && (later || close < 0.5) ? 'accent' : null,
    });
    if (shot && !runs && laid.pictures[0]) joins.push({ prev: shot, next: laid.pictures[0] });
    shot = laid.pictures.at(-1);
    if (dated.has(id) && (day === null || !sameDay(day, w.ms)) && tale.reels.length > 1) dateLabel(b, dayOf(w.ms), at + (i ? 0.3 : 0.4), Math.min(laid.to, at + 3.6));
    b.mark('beat', t.role === 'beginning' ? 'Beginning' : t.role === 'end' ? 'End' : 'Development', at, { why: t.why });
    if (i === told.length - 1) { const f = laid.pieces.find((p) => p.piece.words.some((x) => Math.abs(x.t0 - paid.t0) < 0.02)); b.payoff({ at: f ? Math.min(laid.to - 0.2, f.at + Math.max(0, paid.t0 - f.piece.from)) : at + 0.2, text: plain(paid.text), evidenceId: ids[i] }); }
    before = t; day = w.ms;
  }
  leadWithSound(b, joins);
  c.subtitles();
  const story: Story = { key, shape: 'exchange', archetype: 'anecdote', assetIds: [...new Set(told.map((t) => t.block.reel.asset.id))], title: idea.title, premise: lead.text, suspects: [], inserts: [], payoffId: ids[ids.length - 1], strength: 0.8, beats: told.map(({ block: k, role }, i) => ({ role: role === 'beginning' ? 'setup' : role === 'end' ? 'payoff' : role === 'turn' ? 'turn' : 'problem', kind: 'say', assetId: k.reel.asset.id, t0: k.lines[0].t0, t1: k.lines[k.lines.length - 1].t1, lines: k.lines, evidenceId: ids[i], need: 1 })) };
  const d: Directing = { ctx: known, story, idea, recipe, b, c, reel: byId, warnings: [], facts: [], ending: '' };
  finishSound(d, told[0].block.reel.asset.id);
  c.recordRemoved();
  ctx.onProgress({ stage: 'plan', label: 'Checking it', progress: 0.85 });
  const plan = await finishCut(known, { idea, recipe, builder: b, evidence: found, covers: [{ at: 1, label: 'Beginning' }, { at: b.sec(b.promise?.paidAtFrame ?? 0) + 0.4, label: 'End' }], name: idea.title, warnings: [...tale.notes, ...(tale.because.includes('Check') ? [tale.because] : [])] });
  const main = plan.sequences[0], shots = new Set(main.tracks.flatMap((t) => t.clips.filter((x) => x.kind === 'video').map((x) => x.start))).size;
  // The same recordings can become a short and a long piece, so each says how long it is.
  const long = framesToSec(plan.sequences[0].duration, plan.sequences[0].fps), named = `${idea.title} (${long < 100 ? `${Math.round(long)} s` : `${Math.round(long / 6) / 10} min`})`; plan.cut.name = named; plan.sequences[0].name = named;
  plan.cut.direction = { ...plan.cut.direction, text: `Complete subtitles${dated.size ? ', and the date wherever a new day begins' : ''}.`, opening: `Begins with “${lead.text}”`, shots: `${shots} shots from ${new Set(told.map((t) => t.block.reel.asset.id)).size + shown} recordings. ${tale.because}`, sound: `${plan.cut.direction.sound} The next voice is heard a moment before its picture.`, ending: `Ends on “${last.block.lines[last.block.lines.length - 1].text}”` };
  return { ...plan, idea, tale };
}

function dateLabel(b: CutBuilder, text: string, at: number, to: number): void {
  const l = b.layout, k = l.k;
  if (to - at > 1) b.label(text, { at, to, style: { size: 50 }, animIn: { type: 'fade', frames: 8, stagger: 0, by: 'block' }, animOut: STILL, spot: { x: l.safe[0] + 24 * k, y: l.safe[1] + 24 * k, anchor: [0, 0], align: 'left', maxWidth: 700 * k, maxHeight: 110 * k, maxLines: 1 } });
}
/** The next recording is heard first and seen a third of a second later: the picture edit moves, the sound stays. */
function leadWithSound(b: CutBuilder, joins: { prev: VideoClip; next: VideoClip }[]): void {
  const n = b.frame(0.3);
  for (const { prev, next } of joins) {
    const blend = next.in?.frames ?? 0, len = b.asset(prev.assetId).video?.durationSec;
    if (clipEnd(prev) !== next.start + blend || prev.timeMap || next.timeMap || next.duration < n * 3 + blend || !len || prev.sourceIn + b.sec(prev.duration + n) * prev.speed > len) continue;
    prev.duration += n; next.start += n; next.duration -= n; next.sourceIn += b.sec(n) * next.speed; shiftLocalTimes(next, -n);
  }
}
/** Where most happens in a clip without talk. */
function liveliest(r: Reel): number { const m = [...r.analysis.motion].sort((a, b) => b.strength - a.strength)[0]; return m ? Math.max(0, Math.min(r.analysis.durationSec - 3, m.peak - 1)) : Math.max(0, r.analysis.durationSec / 2 - 2); }
