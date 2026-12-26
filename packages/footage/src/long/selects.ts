/**
 * Selects from a long recording: passages that can stand alone, best first, with the reasons. Works on what the analysis
 * already found, so a new length, another topic to avoid or a swap never listens to the recording again.
 */
import { hashString, type Project } from '@cut/core';
import { norm, overlap, stems, type Line } from '../lines.ts';
import { clock, plain, type Reel } from '../material.ts';
import { punch, type Story } from '../stories.ts';
import { housekeeping, rarity, topWords } from './chapters.ts';
import type { Reading } from './scenes.ts';
import { inBefore, outAfter, STRONG, type LeftOut, type Select, type SelectList, type SelectRequest } from './model.ts';

/** Words that usually belong to a topic somebody asks to leave out. A help, not an understanding: the passages are shown so they can be checked. */
const TOPICS: Record<string, string> = {
  money: 'money salary salaries wage wages debt debts owe owes owed loan income euros dollars pounds earn earns earned rent bankrupt profit tax taxes price prices', health: 'health ill illness sick hospital operation surgery doctor doctors cancer disease diagnosis medication heart pregnant', family: 'husband wife ex divorce divorced marriage children daughter son brother sister mother father', divorce: 'divorce divorced separation ex-husband ex-wife',
  politics: 'politics political election elections party minister president vote voted voting government mayor', religion: 'religion religious church god mosque temple priest prayer', alcohol: 'alcohol drunk beer wine drinking hangover', drugs: 'drugs cocaine cannabis weed addicted addiction', death: 'death dead died dies funeral grave killed suicide', legal: 'lawsuit lawyer court sued police arrested contract',
};
export const topicWords = (topic: string): string[] => { const t = norm(topic), known = TOPICS[t] ?? TOPICS[t.replace(/s$/, '')]; return known ? [...new Set([t, ...known.split(' ')])] : [topic]; };
/** Whether a sentence touches a topic, and the word that gave it away. */
export function touches(l: Line, topic: string): string | null {
  const s = norm(l.text), words = topicWords(topic);
  if (words.length === 1) { const want = stems(topic); return s.includes(norm(topic)) || (want.size > 0 && overlap(want, l.stems) === want.size) ? topic : null; }
  return words.find((w) => new RegExp(`(?:^|[^\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'u').test(s)) ?? null;
}

const PRONOUN = /^(?:(?:and|but|so|then),? )?(?:he|she|they|it|that|this|those|these|him|her|them)\b/, BACK = /\b(?:as i said|like i said|earlier|before that|again|the same one|you (?:said|mentioned|told me))\b/;
interface Candidate { key: string; reel: Reel; story: Story; lines: Line[] }
const linesOf = (s: Story) => s.beats.flatMap((b) => b.lines).sort((a, b) => a.t0 - b.t0);

/** `story` ids and times come from the finder, so the cut that is made later rests on the same evidence. */
export function findSelects(read: Reading, request: SelectRequest, made: { assetId: string; t0: number; t1: number; cutId: string }[] = [], now = new Date().toISOString()): SelectList {
  const [lo, hi] = request.targetSec, wanted = new Set(request.assetIds), aside: LeftOut[] = [], pool: Candidate[] = [];
  const all = [...read.reels.values()].filter((r) => !wanted.size || wanted.has(r.asset.id));
  for (const a of read.aside) if (all.some((r) => r.asset.id === a.assetId)) aside.push({ ...a, kind: a.why.startsWith('The speaker') ? 'asked' : 'excluded' });
  const used = new Set<string>();
  for (const r of all) {
    const own = read.stories.filter((s) => s.assetIds[0] === r.asset.id && s.shape !== 'tries'), rare = rarity(r.lines.filter((l) => !l.off));
    const span = (s: Story) => s.beats[s.beats.length - 1].t1 - s.beats[0].t0;
    for (const s of [...own].sort((a, b) => Number(!!a.weak) - Number(!!b.weak) || span(b) - span(a))) {
      let lines = linesOf(s);
      if (!lines.length || used.has(s.key)) continue;
      if (!s.weak) lines = around(lines, own.filter((x) => x !== s && (x.weak || span(x) < lo * 0.62)), rare, hi, used);
      const topic = request.exclude.flatMap((t) => { const l = lines.find((x) => touches(x, t)); return l ? [{ t, l }] : []; })[0], blocked = request.avoid.find((v) => v.assetId === r.asset.id && v.t0 < lines[lines.length - 1].t1 && v.t1 > lines[0].t0);
      if (topic || blocked) { aside.push({ assetId: r.asset.id, t0: lines[0].t0, t1: lines[lines.length - 1].t1, quote: (topic?.l ?? lines[0]).text, why: topic ? `You asked to stay away from “${topic.t}”.` : 'You marked this part as not to be used.', kind: 'excluded' }); continue; }
      if (s.weak) { aside.push({ assetId: r.asset.id, t0: lines[0].t0, t1: lines[lines.length - 1].t1, quote: lines[0].text, why: s.weak, kind: 'thin' }); continue; }
      const len = lines[lines.length - 1].t1 - lines[0].t0;
      if (len <= hi * 1.3) pool.push({ key: lines.length === linesOf(s).length ? s.key : `${s.key}+`, reel: r, story: s, lines }); else pool.push(...windows(r, s, lines, lo, hi));
      if (len < lo * 0.8) { const more = joined(r, s, lines, own, lo, hi); if (more) pool.push(more); }
    }
  }
  const idf = new Map(all.map((r) => [r.asset.id, rarity(r.lines.filter((l) => !l.off))]));
  const rated = pool.map((c) => describe(c, request.targetSec, idf.get(c.reel.asset.id)!, made)).sort((a, b) => b.strength - a.strength || a.t0 - b.t0), items: Select[] = [], bench: Select[] = [];
  const free = (s: Select) => items.every((x) => (x.assetId !== s.assetId || Math.min(x.t1, s.t1) - Math.max(x.t0, s.t0) < 0.5) && !(s.about.filter((w) => x.about.includes(w)).length >= 4));
  // Only strong passages fill the list on their own; weaker ones wait on the bench and are offered with their weakness.
  for (const s of rated) (items.length < request.count && s.strength >= STRONG && free(s) ? items : bench).push(s);
  const strong = items.length;
  // Two versions of one passage are only useful while the other one is not in the list.
  const seen: Select[] = [], next = bench.filter((s) => { const twin = seen.some((x) => x.assetId === s.assetId && Math.min(x.t1, s.t1) - Math.max(x.t0, s.t0) > 0.7 * Math.min(x.t1 - x.t0, s.t1 - s.t0)); if (!twin) seen.push(s); return !twin; }).slice(0, 40);
  return { request, foundAt: now, items, bench: next, aside: aside.sort((a, b) => a.t0 - b.t0), strong, note: explain(request, strong, next, aside, all, items) };
}

/** "Who carries a piano up a mountain?" needs the exchange before it, in which the piano was found. Short exchanges next to a story that are about the same rare thing belong to it. */
function around(lines: Line[], near: Story[], idf: (w: string) => number, hi: number, used: Set<string>): Line[] {
  const small = near.filter((x) => !x.weak?.startsWith('This is the welcome')).map((x) => ({ x, l: linesOf(x) })).filter(({ x, l }) => l.length && !used.has(x.key) && !housekeeping(l[0]));
  const tied = (a: Line[], b: Line[]) => { const w = new Set(a.flatMap((l) => [...l.stems])); return [...new Set(b.flatMap((l) => [...l.stems]))].some((x) => w.has(x) && idf(x) > 1.6); }, long = (l: Line[]) => l[l.length - 1].t1 - l[0].t0, touch = (a: Line[], b: Line[]) => { const gap = b[0].t0 - a[a.length - 1].t1; return gap >= -0.1 && gap < 3; };
  // "You are joking" has no subject of its own; what surprised somebody was said just before.
  const leansBack = (l: Line[]) => l[0].tags.has('reaction') || PRONOUN.test(norm(l[0].text)) || l[0].stems.size <= 1;
  let out = lines;
  for (let step = 0; step < 3; step++) {
    const before = small.find(({ x, l }) => !used.has(x.key) && touch(l, out));
    if (!before || !(tied(before.l, out) || leansBack(out)) || long([...before.l, ...out]) > hi * 1.15) break;
    out = [...before.l, ...out]; used.add(before.x.key);
  }
  for (let step = 0; step < 2; step++) {
    const after = small.find(({ x, l }) => !used.has(x.key) && touch(out, l));
    if (!after || !(tied(out, after.l) || /^so\b/.test(norm(after.l[0].text))) || long([...out, ...after.l]) > hi * 1.15) break;
    out = [...out, ...after.l]; used.add(after.x.key);
  }
  return out;
}
/** A passage that runs longer than wanted: the best whole stretch of sentences inside it that opens and closes a thought. */
function windows(r: Reel, s: Story, lines: Line[], lo: number, hi: number): Candidate[] {
  const v = lines.map(punch), payoff = s.beats.find((b) => b.evidenceId === s.payoffId)?.lines.at(-1), options: { a: number; z: number; v: number }[] = [];
  for (let a = 0; a < lines.length; a++) {
    if (a && !(lines[a].tags.has('question') || (lines[a].gap > 0.8 && !PRONOUN.test(norm(lines[a].text))))) continue;
    if (/^(?:and|but|or)\b/.test(norm(lines[a].text)) || housekeeping(lines[a])) continue;
    for (let z = a + 1, sum = v[a]; z < lines.length && lines[z].t1 - lines[a].t0 <= hi * 1.15; z++) { sum += v[z]; if (lines[z].t1 - lines[a].t0 < lo * 0.85 || lines[z].tags.has('question')) continue; options.push({ a, z, v: v[a] * 0.8 + v[z] + sum / (z - a + 1) + (a === 0 ? 0.25 : 0) + (lines[z] === payoff ? 0.35 : 0) + Math.min(0.3, lines[z].after * 0.15) }); }
  }
  const out: Candidate[] = [];
  for (const x of options.sort((p, q) => q.v - p.v)) { if (out.length === 2) break; const own = lines.slice(x.a, x.z + 1); if (out.every((c) => c.lines[c.lines.length - 1].t1 <= own[0].t0 || c.lines[0].t0 >= own[own.length - 1].t1)) out.push({ key: `${s.key}~${Math.round(own[0].t0)}-${Math.round(own[own.length - 1].t1)}`, reel: r, story: s, lines: own }); }
  // When no part of it closes a thought in time, the whole is offered, and the cut is shortened when it is made.
  return out.length ? out : [{ key: s.key, reel: r, story: s, lines }];
}
/** A short exchange together with the one that follows it, when they are about the same thing. */
function joined(r: Reel, s: Story, lines: Line[], all: Story[], lo: number, hi: number): Candidate | null {
  const end = lines[lines.length - 1], next = all.filter((x) => x !== s && x.shape === 'exchange').map((x) => ({ x, l: x.beats.flatMap((b) => b.lines) })).filter(({ l }) => l.length && l[0].t0 >= end.t1 && l[0].t0 - end.t1 < 4).sort((a, b) => a.l[0].t0 - b.l[0].t0)[0];
  if (!next) return null;
  const words = (l: Line[]) => new Set(l.flatMap((x) => [...x.stems])), len = next.l[next.l.length - 1].t1 - lines[0].t0;
  return overlap(words(lines), words(next.l)) >= 2 && len >= lo * 0.8 && len <= hi * 1.2 ? { key: `${s.key}+${next.x.key.split(':').at(-1)}`, reel: r, story: s, lines: [...lines, ...next.l] } : null;
}

function describe(c: Candidate, [lo, hi]: [number, number], idf: (w: string) => number, made: { assetId: string; t0: number; t1: number; cutId: string }[]): Select {
  const { lines, reel: r, story: s } = c, first = lines[0], last = lines[lines.length - 1], words = r.transcript!.words, len = last.t1 - first.t0, s0 = norm(first.text);
  const t0 = inBefore(words, first.w0), t1 = outAfter(words, last.w1 - 1, r.asset.audio?.durationSec), why: string[] = [], cautions: string[] = [];
  const asks = lines.find((l) => l.tags.has('question') && l.t0 - first.t0 < 8), told = lines.filter((l) => l.speaker !== asks?.speaker || new Set(lines.map((x) => x.speaker)).size < 2), strongest = [...(told.length ? told : lines)].sort((a, b) => punch(b) - punch(a))[0];
  const paid = s.beats.find((b) => b.evidenceId === s.payoffId)?.lines.at(-1), pays = paid && lines.includes(paid) ? paid : [...lines].reverse().find((l) => l.w1 - l.w0 >= 4) ?? last;
  // ── opening ──
  const leans = PRONOUN.test(s0) && !asks, back = BACK.test(s0);
  let opens = 0.55 + punch(first) * 0.35;
  if (asks) { opens = 0.85; why.push(asks === first ? `It opens with a complete question: “${asks.text}”` : `The question comes within ${Math.max(1, Math.round(asks.t0 - first.t0))} seconds: “${asks.text}”`); } else if (!leans && first.w1 - first.w0 >= 5) why.push(`It opens with a full statement that needs no introduction: “${first.text}”`);
  if (leans) { opens -= 0.3; cautions.push(`The first sentence begins with “${first.text.split(' ')[0]}”, which points to something said earlier.`); } else if (back) { opens -= 0.12; cautions.push('The first sentence refers to something said before this passage.'); }
  if (housekeeping(first)) opens -= 0.3;
  // ── what happens in it ──
  const kind: Record<string, string> = { disagreement: 'Two people disagree and a reason is given.', anecdote: 'It is a complete story: something happens, it turns, and it ends.', tutorial: 'It gives steps somebody can follow.', 'attempt-outcome': 'Something is tried, and the outcome is in the passage.' };
  if (kind[s.archetype] && len >= 12) why.push(kind[s.archetype]);
  if (strongest !== pays && punch(strongest) > 0.7) why.push(`Its strongest line needs no context: “${strongest.text}”`);
  // ── ending ──
  const quiet = last.after, ends = /[.!…]["”’)]?$/.test(last.text) && !last.tags.has('question');
  const closing = Math.max(0, Math.min(1, 0.35 + punch(pays) * 0.4 + Math.min(0.25, quiet * 0.12) - (ends ? 0 : 0.3)));
  const quoted = (t: string) => `“${t}”`, after = quiet >= 0.9 && ends ? ` ${quiet.toFixed(1)} seconds of silence follow.` : '';
  if (pays !== last && pays.t0 - first.t0 > 4) why.push(`It comes to a point: ${quoted(pays.text)}`);
  if (ends) why.push(`It ends on a finished sentence: ${quoted(last.text)}${after}`); else cautions.push(last.tags.has('question') ? 'It ends on a question that is not answered here.' : 'The last sentence is not finished.');
  // ── sound and words ──
  const unsure = lines.flatMap((l) => l.unsure).filter((w) => stems(w).size > 0), bad = r.analysis.unusable.filter((u) => Math.min(u.t1, last.t1) - Math.max(u.t0, first.t0) > 0.2);
  if (unsure.length) cautions.push(`${unsure.length === 1 ? 'One word was' : `${unsure.length} words were`} heard less clearly: ${unsure.slice(0, 4).map((w) => `“${w}”`).join(', ')}.`);
  for (const b of bad.slice(0, 2)) cautions.push(`${b.why} (${clock(b.t0)})`);
  const reaction = r.analysis.sound?.events.find((e) => ['laughter', 'applause', 'cheering'].includes(e.label) && e.t0 > first.t0 && e.t0 < last.t1 + 1.5);
  if (reaction) why.push(`There is ${reaction.label} at ${clock(reaction.t0)}.`);
  const skipped = r.lines.filter((l) => l.t0 > first.t0 && l.t1 < last.t1 && l.off && (l.off.kind === 'asked' || l.off.kind === 'excluded'));
  if (skipped.length) cautions.push('Somebody asks to leave something out inside this passage. That part is not used.');
  for (const x of made) if (x.assetId === r.asset.id && Math.min(x.t1, t1) - Math.max(x.t0, t0) > (t1 - t0) * 0.4) { cautions.push('You already made a cut from this passage.'); break; }
  const fit = len < lo ? Math.max(0, 1 - ((lo - len) / lo) * 1.6) : len > hi ? Math.max(0, 1 - ((len - hi) / hi) * 1.1) : 1;
  if (len < lo * 0.85) cautions.push(`It runs ${Math.round(len)} seconds, shorter than the ${lo} you asked for.`); else if (len > hi * 1.15) cautions.push(`It runs ${Math.round(len)} seconds. CUT leaves out what matters least when it makes the cut.`);
  // Most complete exchanges score alike on every single point, so the scale is spread to tell them apart.
  const raw = 0.44 * s.strength + 0.16 * Math.min(1, opens) + 0.16 * closing + 0.16 * fit + 0.08 * Math.max(0, 1 - unsure.length * 0.12 - bad.length * 0.4) + (reaction ? 0.03 : 0), off = len < lo * 0.85 || leans || !ends;
  // What misses the length that was asked for, or hangs on something outside it, is never called strong.
  const strength = Math.max(0.05, Math.min(off ? STRONG - 0.04 : 1, (raw - 0.5) / 0.44));
  // A title names the subject: "Do you want to talk about that?" does not.
  const naming = lines.find((l) => l.tags.has('question') && l.t0 - first.t0 < 14 && stems(l.text).size >= 2 && l.w1 - l.w0 >= 4 && l.text.length <= 84), title = naming ? naming.text.replace(/^(?:So|And|Okay|But),? (\p{L})/u, (_, x: string) => x.toUpperCase()) : plain(strongest.text.length <= 80 ? strongest.text : s.title);
  return { id: `sel_${hashString(c.key).slice(0, 8)}`, key: c.key, assetId: r.asset.id, t0: r3(t0), t1: r3(t1), found: [r3(t0), r3(t1)], title, opens: first.text, pays: pays.text, why, cautions, strength: Math.round(strength * 100) / 100, status: 'proposed', about: topWords(lines, idf, 8), cutIds: [] };
}
const r3 = (x: number) => Math.round(x * 1000) / 1000;

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
/** Says plainly why there are fewer strong passages than asked for, and what would change that. */
function explain(q: SelectRequest, strong: number, bench: Select[], aside: LeftOut[], all: Reel[], items: Select[]): string[] {
  const talk = all.reduce((n, r) => n + r.lines.filter((l) => !l.off).reduce((s, l) => s + l.t1 - l.t0, 0), 0), out: string[] = [], thin = aside.filter((a) => a.kind === 'thin'), asked = aside.filter((a) => a.kind === 'asked'), excluded = aside.filter((a) => a.kind === 'excluded');
  if (!all.some((r) => r.lines.length)) return ['Nothing is said in these recordings, so there are no passages to choose from.'];
  const left = [asked.length ? `${many(asked.length, 'passage')} because somebody asked` : '', excluded.length ? `${many(excluded.length, 'passage')} because of what you excluded` : ''].filter(Boolean);
  if (strong >= q.count) { out.push(`${strong === q.count ? `All ${strong}` : strong} are strong enough to stand alone.${bench.filter((b) => b.strength >= STRONG).length ? ` ${many(bench.filter((b) => b.strength >= STRONG).length, 'more strong passage')} wait${bench.filter((b) => b.strength >= STRONG).length === 1 ? 's' : ''} below.` : ''}`); if (left.length) out.push(`Left out: ${left.join(' and ')}.`); return out; }
  out.push(`You asked for ${q.count}. ${strong === 0 ? 'None is' : strong === 1 ? 'One is' : `${strong} are`} strong enough in ${clock(talk)} of talk.`);
  const weak = bench.filter((b) => b.strength < STRONG), says = (re: RegExp) => weak.filter((b) => b.cautions.some((c) => re.test(c))).length, reasons = [
    says(/shorter than/) ? `${many(says(/shorter than/), 'passage runs', 'passages run')} shorter than ${q.targetSec[0]} seconds` : '', says(/points to something|refers to something/) ? `${many(says(/points to something|refers to something/), 'passage leans', 'passages lean')} on something said earlier` : '',
    says(/not answered|not finished/) ? `${many(says(/not answered|not finished/), 'passage stops', 'passages stop')} before the thought is finished` : '', thin.length ? `${many(thin.length, 'exchange is', 'exchanges are')} a greeting, a date or too short an answer` : '', says(/less clearly|overloaded|empty/) ? `${many(says(/less clearly|overloaded|empty/), 'passage has', 'passages have')} words or sound that are not clear` : '', bench.length - weak.length ? `${many(bench.length - weak.length, 'strong passage repeats', 'strong passages repeat')} one that is already in the list` : '',
  ].filter(Boolean);
  if (reasons.length) out.push(`What is missing: ${reasons.join('; ')}.`);
  if (left.length) out.push(`Left out: ${left.join(' and ')}.`);
  const shorter = weak.filter((b) => /shorter than/.test(b.cautions.join(' '))).length;
  out.push(shorter >= 2 ? `A shorter length, for example ${Math.max(10, Math.round(q.targetSec[0] * 0.6))} to ${q.targetSec[1]} seconds, would let more of them in.` : bench.length ? 'The next best are below with what holds them back. You can still add one.' : `A recording with more finished answers would give more. These hold ${items.length ? 'nothing else that is complete' : 'no complete passage of this length'}.`);
  return out;
}

/** Cuts that already exist, with the source seconds they use, for the overlap warnings. */
export function madeFrom(p: Project): { assetId: string; t0: number; t1: number; cutId: string }[] {
  // The full version holds every passage, so it says nothing about any of them.
  return p.cuts.filter((c) => p.sequences[c.sequenceId]?.role !== 'master').flatMap((cut) => { const s = p.sequences[cut.sequenceId], fps = s ? s.fps.num / s.fps.den : 30; return (s?.tracks ?? []).filter((t) => t.kind === 'audio').flatMap((t) => t.clips.flatMap((c) => (c.kind === 'audio' && c.bus === 'voice' ? [{ assetId: c.assetId, t0: c.sourceIn, t1: c.sourceIn + (c.duration / fps) * c.speed, cutId: cut.id }] : []))); }).filter((x) => x.t1 - x.t0 > 1);
}
