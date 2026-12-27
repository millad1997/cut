/** Everything the story finder and the director work from, gathered once: lines, subjects, sounds and pictures per recording, in shooting order. */
import { hashString, type Asset, type Brief, type Evidence, type Project, type StudioContext, type Transcript } from '@cut/core';
import { hostOf, mendTurns, readLines, readUnits, type Line, type Unit } from './lines.ts';
import { loadAnalyses } from './shelf.ts';
import type { FootageAnalysis } from './types.ts';

export interface Material { assets: Record<string, Asset>; transcripts: Record<string, Transcript>; analyses: Record<string, FootageAnalysis>; brief: Pick<Brief, 'exclude' | 'topic' | 'cleanup' | 'shows'> }
export interface Reel { asset: Asset; analysis: FootageAnalysis; transcript: Transcript | null; lines: Line[]; units: Unit[]; host?: string }

const number = (s: string): [string, number] | null => { const m = /^(.*?)(\d+)\D*$/.exec(s); return m ? [m[1], Number(m[2])] : null; };
/** How many files later `b` was recorded, when both names count up the same way; null when names do not tell. */
export function byName(a: string, b: string): number | null { const x = number(a), y = number(b); return x && y && x[0] === y[0] ? y[1] - x[1] : null; }

export function reels(m: Material): Reel[] {
  const list = Object.values(m.assets).filter((a) => m.analyses[a.id] && a.kind !== 'image' && a.origin === 'import');
  return list.sort((a, b) => byName(b.name, a.name) ?? a.name.localeCompare(b.name, undefined, { numeric: true })).map((asset) => {
    const raw = asset.transcriptId ? m.transcripts[asset.transcriptId] ?? null : null, transcript = raw && { ...raw, words: mendTurns(raw.words) };
    const lines = raw ? readLines(raw, m.brief.exclude) : [];
    return { asset, analysis: m.analyses[asset.id], transcript, lines, units: readUnits(lines), host: hostOf(lines) };
  });
}
export async function materialOf(ctx: Pick<StudioContext, 'project' | 'projectDir'>): Promise<Material> {
  const p: Project = ctx.project;
  return { assets: p.assets, transcripts: p.transcripts, analyses: await loadAnalyses(p, ctx.projectDir), brief: p.brief };
}

/** Same place in the same file, same id: evidence survives a new analysis, and a corrected word does not orphan an idea. */
export const evidenceId = (a: Asset, kind: string, t0: number): string => `ev_${hashString(`${a.file.hash ?? a.id}|${kind}|${t0.toFixed(1)}`).slice(0, 10)}`;
export function evidence(a: Asset, o: Pick<Evidence, 'kind' | 'claim' | 'basis' | 'roles' | 'strength'> & { t0: number; t1: number; quote?: string; context?: Evidence['context']; data?: Evidence['data'] }): Evidence {
  return { id: evidenceId(a, o.kind, o.t0), studio: 'footage', kind: o.kind, roles: o.roles, claim: o.claim, basis: o.basis, source: { assetId: a.id, t0: Math.round(o.t0 * 100) / 100, t1: Math.round(o.t1 * 100) / 100, ...(o.quote && { quote: o.quote }) }, strength: Math.round(o.strength * 100) / 100, context: o.context ?? [], data: o.data ?? {} };
}
export const clock = (t: number): string => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
export const plain = (s: string): string => s.replace(/[.!?…]+["”’)]?$/, '').trim();
export const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
