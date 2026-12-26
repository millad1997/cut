/**
 * A long recording is often several conversations in a row: another guest, a second host, two parts joined together. Who asks
 * and who answers is settled for each of them on its own. Otherwise the questions of one host are taken for the answers of
 * another, and a request to leave something out would reach over everything that was said before it.
 */
import type { Evidence, StudioContext } from '@cut/core';
import type { Line, Unit } from '../lines.ts';
import { materialOf, reels, type Material, type Reel } from '../material.ts';
import { findStories, type Found, type Story } from '../stories.ts';

/** What the analysis says about a project, read once and used for everything that is decided afterwards. */
export interface Reading { material: Material; reels: Map<string, Reel>; stories: Story[]; evidence: Record<string, Evidence>; aside: Found['aside']; /** Seconds at which another conversation begins, per recording. */ scenes: Record<string, number[]> }

const AHEAD = 100, OFTEN = 3;
/** Indexes of the lines with which a new set of voices takes over. */
export function sceneStarts(lines: Line[]): number[] {
  const out: number[] = [];
  let from = 0;
  const count = (a: number, z: number) => { const n = new Map<string, number>(); for (let i = a; i < z; i++) if (lines[i].speaker) n.set(lines[i].speaker!, (n.get(lines[i].speaker!) ?? 0) + 1); return n; };
  for (let i = 1; i < lines.length; i++) {
    const v = lines[i].speaker, known = count(from, i);
    if (!v || (known.get(v) ?? 0) >= OFTEN) continue;
    let end = i; while (end < lines.length && lines[end].t0 < lines[i].t0 + AHEAD) end++;
    const next = count(i, end), gone = [...known].filter(([k, n]) => n >= OFTEN && k !== v && !next.get(k)).map(([k]) => k);
    if ((next.get(v) ?? 0) < OFTEN || !gone.length) continue;
    // Between the last word of who left and the first of who came, the longest silence is the seam; an introduction belongs to the new part.
    let last = i - 1; while (last > from && !gone.includes(lines[last].speaker ?? '')) last--;
    let seam = i; for (let k = last + 1; k <= i; k++) if (lines[k].gap > lines[seam].gap) seam = k;
    if (lines[seam].t0 - lines[from].t0 < 20) continue;
    out.push(seam); from = seam; i = Math.max(i, seam);
  }
  return out;
}

export function readAll(m: Material): Reading {
  const map = new Map<string, Reel>(), stories: Story[] = [], evidence: Record<string, Evidence> = {}, aside: Found['aside'] = [], scenes: Reading['scenes'] = {};
  const take = (f: Found) => { stories.push(...f.stories); for (const e of f.evidence) evidence[e.id] ??= e; aside.push(...f.aside); }, plain: Record<string, Material['assets'][string]> = {};
  for (const r of reels(m)) {
    const cuts = r.transcript ? sceneStarts(r.lines) : [], id = r.asset.id;
    if (!cuts.length) { map.set(id, r); plain[id] = r.asset; continue; }
    const starts = [0, ...cuts], lines: Line[] = [], units: Unit[] = [], raw = m.transcripts[r.asset.transcriptId!];
    scenes[id] = cuts.map((i) => r.lines[i].t0);
    starts.forEach((s, k) => {
      const w0 = r.lines[s].w0, w1 = starts[k + 1] === undefined ? raw.words.length : r.lines[starts[k + 1]].w0, part: Material = { ...m, assets: { [id]: r.asset }, transcripts: { [raw.id]: { ...raw, words: raw.words.slice(w0, w1) } } }, own = reels(part)[0], base = lines.length, found = findStories(part), byId = new Map<string, Line>();
      // Word and line numbers count from the start of the whole recording again.
      for (const l of own.lines) { const x: Line = { ...l, w0: l.w0 + w0, w1: l.w1 + w0, index: l.index + base }; lines.push(x); byId.set(x.id, x); }
      for (const u of own.units) units.push({ ...u, id: `${u.id}s${k}`, lines: u.lines.map((l) => byId.get(l.id)!) });
      take({ ...found, stories: found.stories.map((x) => ({ ...x, beats: x.beats.map((b) => ({ ...b, lines: b.lines.map((l) => byId.get(l.id) ?? l) })) })) });
    });
    lines.forEach((l, i) => { l.gap = i ? Math.max(0, l.t0 - lines[i - 1].t1) : l.t0; l.after = lines[i + 1] ? Math.max(0, lines[i + 1].t0 - l.t1) : 1; });
    map.set(id, { ...r, lines, units });
  }
  if (Object.keys(plain).length) take(findStories({ ...m, assets: plain }));
  return { material: m, reels: map, stories: stories.sort((a, b) => b.strength - a.strength), evidence, aside, scenes };
}
export const readFor = async (ctx: Pick<StudioContext, 'project' | 'projectDir'>): Promise<Reading> => readAll(await materialOf(ctx));
