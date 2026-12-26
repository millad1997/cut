import { stat } from 'node:fs/promises';

import { collectDeps, FORMAT, type Project } from '@cut/core';
import { inProject, MediaError } from '@cut/media';
import { writeZip, type ZipEntry } from './zip.ts';

/**
 * The part of a project one cut needs, complete in itself: its sequences and openings, the idea and evidence behind it,
 * and only the media it uses. Everything else stays private to the project.
 */
export function projectForCut(p: Project, sequenceId: string): Project {
  const sequences = new Set<string>(), assets = new Set<string>(), captures = new Set<string>();
  const include = (id: string) => {
    if (sequences.has(id) || !p.sequences[id]) return;
    const d = collectDeps(p, id);
    d.assets.forEach((a) => assets.add(a)); d.captures.forEach((c) => captures.add(c));
    for (const s of d.sequences) if (!sequences.has(s)) { sequences.add(s); p.sequences[s]?.openings?.variants.forEach((v) => include(v.sequenceId)); }
  };
  include(sequenceId);
  // Clips that are switched off are not rendered, but the package must still open without gaps.
  for (const id of [...sequences]) for (const t of p.sequences[id].tracks) for (const c of t.clips) {
    if ('assetId' in c) assets.add(c.assetId);
    if (c.kind === 'capture') captures.add(c.captureId);
    if (c.kind === 'sequence') include(c.sequenceId);
  }
  if (p.brand.logoAssetId) assets.add(p.brand.logoAssetId);

  const cuts = p.cuts.filter((c) => sequences.has(c.sequenceId)), ideas = p.ideas.filter((i) => cuts.some((c) => c.ideaId === i.id));
  const evidence = new Set<string>(ideas.flatMap((i) => i.evidence).concat(cuts.flatMap((c) => c.promise?.evidenceId ?? [])));
  for (const id of sequences) for (const t of p.sequences[id].tracks) for (const c of t.clips) if (c.evidenceId) evidence.add(c.evidenceId);
  const pick = <T>(r: Record<string, T>, ids: Iterable<string>) => Object.fromEntries([...ids].filter((i) => r[i]).map((i) => [i, r[i]]));
  const kept = pick(p.assets, assets);
  return {
    ...p, format: FORMAT, cuts, ideas, evidence: pick(p.evidence, evidence), captures: pick(p.captures, captures),
    sequences: Object.fromEntries([...sequences].map((id) => { const { parent, ...s } = p.sequences[id]; return [id, parent && sequences.has(parent.sequenceId) ? { ...s, parent } : s]; })),
    // Working copies are rebuilt on opening, except cleaned-up sound, which belongs to the edit.
    assets: Object.fromEntries(Object.entries(kept).map(([id, a]) => [id, { ...a, derived: a.derived.audioClean ? { audioClean: a.derived.audioClean } : {} }])),
    transcripts: Object.fromEntries(Object.entries(p.transcripts).filter(([, t]) => assets.has(t.assetId))),
    sites: captures.size ? p.sites.map(({ modelFile: _m, ...s }) => s) : [],
    comments: p.comments.filter((c) => sequences.has(c.sequenceId)),
  };
}

/** Writes an editable `.cut` package: the project, the media CUT made for it, and the research it used. Originals are referenced, not included. */
export async function writeCutPackage(o: { project: Project; projectDir: string; sequenceId: string; outFile: string; signal?: AbortSignal }): Promise<{ files: number; originals: string[] }> {
  const p = projectForCut(o.project, o.sequenceId), names = new Set<string>();
  for (const a of Object.values(p.assets)) { if (a.file.scope === 'project') names.add(a.file.path); if (a.derived.audioClean) names.add(a.derived.audioClean); }
  for (const c of Object.values(p.captures)) { c.frames.forEach((f) => names.add(f.file)); c.layers.forEach((l) => names.add(l.file)); }
  if (p.research && await stat(inProject(o.projectDir, p.research.file)).catch(() => null)) names.add(p.research.file);
  else delete (p as { research?: unknown }).research;
  const entries: ZipEntry[] = [{ name: 'project.cut', data: JSON.stringify(p) }];
  for (const name of [...names].sort()) {
    const file = inProject(o.projectDir, name);
    if (!(await stat(file).catch(() => null))) throw new MediaError(`The project package needs ${name}, which is missing from the project folder.`);
    entries.push({ name: name.split('\\').join('/'), file });
  }
  await writeZip(o.outFile, entries, o.signal);
  return { files: entries.length, originals: Object.values(p.assets).filter((a) => a.file.scope === 'original').map((a) => a.file.path) };
}
