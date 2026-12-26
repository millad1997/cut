/** Ranks story ideas on what their evidence can carry, and makes sure the ones shown are different stories. */
import type { Evidence, StoryIdea } from '@cut/core';
import { factsFrom, guardLine, stem } from './facts.ts';
import { styleProblems } from './style.ts';

export interface IdeaScore { total: number; parts: Record<string, number>; /** Why the idea should not be offered, if it should not. */ reject?: string }
type Lookup = Evidence[] | Record<string, Evidence>;
const find = (e: Lookup, id: string) => (Array.isArray(e) ? e.find((x) => x.id === id) : e[id]);

export function scoreIdea(idea: StoryIdea, evidence: Lookup): IdeaScore {
  const used = [...new Set([...idea.evidence, ...idea.beats.flatMap((b) => (b.evidenceId ? [b.evidenceId] : []))])].map((id) => find(evidence, id)).filter((e): e is Evidence => !!e);
  const missing = idea.evidence.filter((id) => !find(evidence, id));
  const mean = (n: number[]) => (n.length ? n.reduce((a, b) => a + b, 0) / n.length : 0);
  const pays = used.filter((e) => e.roles.some((r) => r === 'payoff' || r === 'proof' || r === 'reaction'));
  const payBeat = idea.beats.some((b) => /payoff|proof|reveal|result|reaction|punch/i.test(b.role) && b.evidenceId && find(evidence, b.evidenceId));
  const basis = mean(used.map((e) => (e.basis === 'observed' ? 1 : e.basis === 'quoted' ? 0.85 : 0.25)));
  const h = idea.hook.trim(), words = h.split(/\s+/).length;
  const guard = guardLine(h, factsFrom(used));
  const parts = {
    evidence: mean(used.map((e) => e.strength)) * basis,
    payoff: pays.length || payBeat ? Math.max(0.6, ...pays.map((e) => e.strength)) : 0,
    hook: Math.max(0, (words >= 3 && words <= 14 ? 0.6 : 0.3) + (/\d|\b(two|three|four|five|six|seven|eight|nine|ten)\b/i.test(h) ? 0.15 : 0) + (/\b(you|your|we|our|i|my)\b/i.test(h) ? 0.15 : 0) + (/\?|"|“/.test(h) ? 0.1 : 0) - styleProblems(h).length * 0.3),
    arc: Math.min(1, new Set(idea.beats.map((b) => b.role)).size / 4),
    seen: used.some((e) => ['interaction', 'state', 'visual', 'action', 'comparison', 'reaction'].includes(e.kind)) ? 1 : used.some((e) => e.kind === 'speech' || e.kind === 'sound') ? 0.75 : 0.2,
    share: idea.shareLine.trim().length >= 12 ? 0.8 : 0.2,
  };
  const weight = { evidence: 0.27, payoff: 0.25, hook: 0.18, arc: 0.1, seen: 0.12, share: 0.08 };
  const total = Object.entries(parts).reduce((s, [k, v]) => s + Math.min(1, v) * weight[k as keyof typeof weight], 0);
  const reject = !used.length ? 'Nothing in the source backs this up.'
    : missing.length ? 'Part of the evidence for this idea is no longer in the project.'
      : used.every((e) => e.basis === 'attributed') ? 'It rests only on claims the source makes about itself.'
        : !pays.length && !payBeat ? 'The source has no moment that pays off the promise.'
          : !guard.ok ? guard.problems[0] : undefined;
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return { total: r2(reject ? total * 0.5 : total), parts: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, r2(Math.min(1, v))])), ...(reject && { reject }) };
}

const bag = (s: string) => new Set((s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).map(stem));
const jaccard = <T>(a: Set<T>, b: Set<T>) => { if (!a.size && !b.size) return 1; let n = 0; for (const x of a) if (b.has(x)) n++; return n / (a.size + b.size - n); };
/** 0 (unrelated) to 1 (the same story). */
export function ideaSimilarity(a: StoryIdea, b: StoryIdea): number {
  const shape = a.archetype === b.archetype ? 1 : 0;
  const proof = jaccard(new Set(a.evidence), new Set(b.evidence));
  const words = Math.max(jaccard(bag(a.hook), bag(b.hook)), jaccard(bag(a.title), bag(b.title)) * 0.9);
  const order = JSON.stringify(a.beats.map((x) => x.evidenceId ?? x.role)) === JSON.stringify(b.beats.map((x) => x.evidenceId ?? x.role)) ? 1 : 0;
  return shape * 0.25 + proof * 0.35 + words * 0.25 + order * 0.15;
}

/**
 * Best first, with weak and repeated ideas marked `rejected` and a reason, never silently dropped. An honest variation
 * (`variationOf`) may use the same evidence, but it still needs its own shape and its own words.
 */
export function dedupeIdeas(ideas: StoryIdea[], o: { max?: number; evidence?: Lookup; minScore?: number } = {}): StoryIdea[] {
  const scored = ideas.map((i) => {
    if (!o.evidence) return { idea: i, reject: i.status === 'rejected' ? i.rejectedReason : undefined };
    const s = scoreIdea(i, o.evidence);
    return { idea: { ...i, score: { total: s.total, parts: s.parts } }, reject: i.status === 'rejected' ? i.rejectedReason : s.reject ?? (s.total < (o.minScore ?? 0.42) ? 'The source is too thin here for a clip that stands alone.' : undefined) };
  }).sort((a, b) => b.idea.score.total - a.idea.score.total);
  const kept: StoryIdea[] = [], out: StoryIdea[] = [];
  for (const { idea, reject } of scored) {
    const twin = kept.find((k) => (idea.variationOf || k.variationOf ? sameTelling(idea, k) : ideaSimilarity(idea, k) >= 0.62 || sameTelling(idea, k)));
    const why = reject ?? (twin ? `Too close to “${twin.title}”.` : kept.length >= (o.max ?? 6) ? 'Stronger ideas filled the list.' : undefined);
    if (why) out.push({ ...idea, status: 'rejected', rejectedReason: why }); else kept.push(idea.status === 'rejected' ? { ...idea, status: 'proposed' } : idea);
  }
  return [...kept, ...out];
}
/** Same archetype with the same proof, or nearly the same hook: another edit of one idea, whatever it is called. */
const sameTelling = (a: StoryIdea, b: StoryIdea) => jaccard(bag(a.hook), bag(b.hook)) >= 0.7 || (a.archetype === b.archetype && jaccard(new Set(a.evidence), new Set(b.evidence)) >= 0.8);
