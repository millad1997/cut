/** Matches research to story ideas, and explains a cut. A trend is used only where the story already supports it. */
import type { Cut, ResearchSnapshot, StoryIdea, Trend } from '@cut/core';
import { formatIdOf, isFormatTrend } from './analyze.ts';
import { evergreenFor, EVERGREEN } from './evergreen.ts';
import { formatById } from './formats.ts';
import { sayDay } from './text.ts';

export interface IdeaFit { ideaId: string; /** 0..1 */ fit: number; trendId: string | null; evergreenId: string; choice: string; because: string; url: string | null }
export interface IdeasResult {
  fits: IdeaFit[];
  /** The idea to cut without any trend, as the comparison for this batch. */
  comparison: { ideaId: string; evergreenId: string; why: string } | null;
  /** With decisions and reasons updated. A frozen snapshot comes back unchanged. */
  snapshot: ResearchSnapshot;
}
const USE = 0.5;

function fitOf(t: Trend, idea: StoryIdea): number {
  const f = formatById(formatIdOf(t));
  if (!f || t.id.endsWith('-paid')) return 0;
  // Without support in the source, no story shape can rescue a trend.
  return t.fit < 0.3 ? t.fit * 0.5 : (f.archetypes[idea.archetype] ?? 0.1) * (0.4 + 0.6 * t.fit);
}

export function applyToIdeas(snapshot: ResearchSnapshot, ideas: StoryIdea[]): IdeasResult {
  const formats = snapshot.trends.filter(isFormatTrend), usable = ideas.filter((i) => i.status !== 'rejected');
  const fits = usable.map((idea): IdeaFit => {
    const eg = evergreenFor(idea.archetype), ranked = formats.map((t) => ({ t, fit: fitOf(t, idea) })).sort((a, b) => b.fit - a.fit || b.t.quality - a.t.quality || a.t.id.localeCompare(b.t.id)), top = ranked[0], fit = Math.round((top?.fit ?? 0) * 100) / 100;
    if (!top || top.fit < USE) return { ideaId: idea.id, fit, trendId: null, evergreenId: eg.id, choice: 'No trend. The story leads.', because: top ? `The closest trend, “${top.t.name}”, does not suit this story. ${eg.principle}` : eg.principle, url: eg.url };
    const f = formatById(formatIdOf(top.t))!, ob = snapshot.observations.find((o) => top.t.observationIds.includes(o.id) && o.url);
    return { ideaId: idea.id, fit, trendId: top.t.id, evergreenId: eg.id, choice: idea.studio === 'website' ? f.website : idea.studio === 'footage' ? f.footage : `${f.footage} ${f.website}`, because: `“${top.t.name}”: ${f.idea} ${top.t.fitWhy}`, url: ob?.url ?? null };
  });
  const by = new Map(usable.map((i) => [i.id, i])), plain = [...fits].sort((a, b) => a.fit - b.fit || by.get(b.ideaId)!.score.total - by.get(a.ideaId)!.score.total)[0];
  const comparison = plain ? { ideaId: plain.ideaId, evergreenId: plain.evergreenId, why: `“${by.get(plain.ideaId)!.title}” leans on trends the least, so it is the fair comparison. ${EVERGREEN.find((e) => e.id === plain.evergreenId)!.principle}` } : null;
  if (snapshot.frozen || !usable.length) return { fits, comparison, snapshot };

  const used = new Set(fits.flatMap((f) => (f.trendId && f.ideaId !== comparison?.ideaId ? [f.trendId] : [])));
  const trends = snapshot.trends.map((t): Trend => (used.has(t.id) ? { ...t, decision: 'applied', choice: fits.find((f) => f.trendId === t.id)!.choice } : t.decision === 'applied' ? { ...t, decision: 'considered', choice: 'An option that none of these ideas needed.' } : t));
  if (trends.length && !trends.some((t) => t.decision === 'rejected')) {
    const left = trends.filter((t) => t.decision !== 'applied').sort((a, b) => a.fit - b.fit)[0];
    if (left) { left.decision = 'rejected'; left.choice = 'Not used. The story is better without it.'; }
  }
  const why = [...new Map(fits.filter((f) => f.trendId && used.has(f.trendId) && f.ideaId !== comparison?.ideaId).map((f) => [f.trendId, { choice: f.choice, because: f.because, trendId: f.trendId! }])).values(), ...(comparison ? [{ choice: 'Keep one cut free of trends, as the comparison.', because: comparison.why, evergreenId: comparison.evergreenId }] : [])];
  return { fits, comparison, snapshot: { ...snapshot, trends, why } };
}

export const MODE_TEXT: Record<ResearchSnapshot['mode'], string> = {
  live: 'Read from public sources in this check, covering the last seven days.', mixed: 'Part of this is from the last seven days. The rest is older or added by you, and is marked with its date.',
  cached: 'Older, dated material. Nothing here describes this week.', manual: 'Only what you added. No public source was read.', evergreen: 'No trend data. The cuts follow lasting storytelling principles.',
};
export interface WhyPanel {
  mode: ResearchSnapshot['mode']; modeText: string; checkedOn: string; frozen: boolean;
  choices: { choice: string; because: string; url: string | null; basis: 'trend' | 'evergreen' }[];
  examples: { title: string; url: string | null; creator: string | null; publishedAt: string | null; retrievedAt: string; basis: 'inspected' | 'reported'; sponsorship: 'organic' | 'paid' | 'unknown'; limitations: string[] }[];
  trend: { name: string; direction: Trend['direction']; growth: number | null; popularity: string | null; quality: number; fit: number; creators: number | null } | null;
  rejected: { name: string; why: string; url: string | null } | null;
  evergreen: { principle: string; basis: string; url: string | null };
  sources: { name: string; url: string | null; status: string; note: string; covers: string | null; retrievedAt: string | null }[];
  limitations: string[];
}
/** The "Why this cut?" panel. For a cut, pass its idea as well when it is at hand; without it only the snapshot's own reasons are used. */
export function whyThisCut(snapshot: ResearchSnapshot, target: Cut | StoryIdea, idea?: StoryIdea): WhyPanel {
  const story = 'archetype' in target ? target : idea, dest = 'destination' in target ? target.destination : null;
  const fit = story ? applyToIdeas({ ...snapshot, frozen: true }, [story]).fits[0] : undefined;
  const trend = snapshot.trends.find((t) => t.id === (story?.trendId ?? fit?.trendId)) ?? (story ? undefined : snapshot.trends.find((t) => t.decision === 'applied' && (!dest || t.platforms.includes(dest))));
  const seen = trend ? snapshot.observations.filter((o) => trend.observationIds.includes(o.id)) : [], link = (t: Trend) => snapshot.observations.find((o) => t.observationIds.includes(o.id) && o.url)?.url ?? null;
  const eg = story ? evergreenFor(story.archetype) : snapshot.evergreen.find((e) => e.id === snapshot.why.find((w) => w.evergreenId)?.evergreenId) ?? EVERGREEN[0];
  const turned = snapshot.trends.filter((t) => t.decision === 'rejected' && t.id !== trend?.id).sort((a, b) => Number(isFormatTrend(b)) - Number(isFormatTrend(a)) || a.fit - b.fit)[0];
  const used = trend ? new Set(seen.map((o) => o.sourceId)) : new Set<string>();
  return {
    mode: snapshot.mode, modeText: MODE_TEXT[snapshot.mode], checkedOn: sayDay(snapshot.retrievedAt), frozen: snapshot.frozen,
    choices: [...(trend ? [{ choice: fit?.trendId === trend.id ? fit.choice : trend.choice, because: `${trend.idea} ${trend.fitWhy}`, url: link(trend), basis: 'trend' as const }] : []), { choice: trend ? 'Compare it with an opening that ignores the trend.' : 'No trend was used. The story leads.', because: eg.principle, url: eg.url, basis: 'evergreen' as const }],
    examples: seen.map((o) => ({ title: o.title, url: o.url, creator: o.creator, publishedAt: o.publishedAt, retrievedAt: o.retrievedAt, basis: o.basis, sponsorship: o.sponsorship, limitations: o.limitations })),
    trend: trend ? { name: trend.name, direction: trend.direction, growth: trend.growth, popularity: trend.popularity, quality: trend.quality, fit: trend.fit, creators: trend.creators } : null,
    rejected: turned ? { name: turned.name, why: turned.fitWhy, url: link(turned) } : null, evergreen: { principle: eg.principle, basis: eg.basis, url: eg.url },
    sources: snapshot.sources.filter((s) => (used.size ? used.has(s.id) : s.status !== 'manual')).map(({ name, url, status, note, covers, retrievedAt }) => ({ name, url, status, note, covers, retrievedAt })),
    limitations: [...new Set([...seen.flatMap((o) => o.limitations), ...snapshot.limitations])],
  };
}
