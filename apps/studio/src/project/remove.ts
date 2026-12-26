import { collectDeps, type Project } from '@cut/core';
import { hostOf, plural } from '../lib/format.ts';

const usedBy = (p: Project, uses: (d: ReturnType<typeof collectDeps>) => boolean): string[] => p.cuts.filter((c) => p.sequences[c.sequenceId] && uses(collectDeps(p, c.sequenceId))).map((c) => c.name);
const refusal = (cuts: string[]): string | null => (cuts.length ? `It is used in ${cuts.length === 1 ? `“${cuts[0]}”` : plural(cuts.length, 'cut')}, so it stays.` : null);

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
