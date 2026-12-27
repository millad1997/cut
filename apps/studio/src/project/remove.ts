import { sourcesInUse, type Project } from '@cut/core';
import { hostOf, plural } from '../lib/format.ts';

/** The cuts a source is seen or heard in, and the timelines that belong to none, such as campaign stills. Openings that are not switched on count too. */
function usedBy(p: Project, uses: (d: ReturnType<typeof sourcesInUse>) => boolean): string[] {
  const names = new Set<string>(), inside = (id: string, seen = new Set<string>()): Set<string> => {
    const s = p.sequences[id];
    if (!s || seen.has(id)) return seen;
    seen.add(id);
    for (const v of s.openings?.variants ?? []) inside(v.sequenceId, seen);
    for (const t of s.tracks) for (const c of t.clips) { if (c.kind === 'sequence') inside(c.sequenceId, seen); if (c.kind === 'scene3d') for (const x of c.planes) if (x.source.type === 'sequence') inside(x.source.sequenceId, seen); }
    return seen;
  };
  const cuts = p.cuts.map((c) => ({ name: c.name, parts: inside(c.sequenceId) }));
  for (const s of Object.values(p.sequences)) {
    if (!uses(sourcesInUse([s]))) continue;
    const mine = cuts.filter((c) => c.parts.has(s.id));
    if (mine.length) for (const c of mine) names.add(c.name); else names.add(s.name);
  }
  return [...names];
}
const refusal = (where: string[]): string | null => (where.length ? `It is used in ${where.length === 1 ? `“${where[0]}”` : plural(where.length, 'timeline')}, so it stays.` : null);

/** Why a source has to stay, or null when it can go. */
export const whyKeepAsset = (p: Project, assetId: string): string | null => refusal(usedBy(p, (d) => d.assets.has(assetId)));
const capturesOf = (p: Project, url: string) => Object.values(p.captures).filter((c) => hostOf(c.url) === hostOf(url)).map((c) => c.id);
export function whyKeepSite(p: Project, url: string): string | null { const ids = capturesOf(p, url); return refusal(usedBy(p, (d) => ids.some((id) => d.captures.has(id)))); }

/** Evidence without its source proves nothing, and neither does an idea that rests on it. */
function dropEvidence(d: Project, gone: (s: Project['evidence'][string]['source']) => boolean): void {
  for (const e of Object.values(d.evidence)) if (gone(e.source)) delete d.evidence[e.id];
  d.ideas = d.ideas.filter((i) => i.status === 'made' || !i.evidence.length || i.evidence.some((id) => d.evidence[id]));
}
export function removeAsset(d: Project, assetId: string): void {
  const transcript = d.assets[assetId]?.transcriptId;
  delete d.assets[assetId];
  if (transcript) delete d.transcripts[transcript];
  dropEvidence(d, (s) => s.assetId === assetId);
}
export function removeSite(d: Project, url: string): void {
  const ids = capturesOf(d, url);
  d.sites = d.sites.filter((s) => s.url !== url);
  for (const id of ids) delete d.captures[id];
  dropEvidence(d, (s) => (!!s.captureId && ids.includes(s.captureId)) || (!!s.url && hostOf(s.url) === hostOf(url)));
}
