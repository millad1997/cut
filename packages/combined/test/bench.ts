/** Shared by the integration tests and by hand: one project that holds a website and a recording, the way the server would make it. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createProject, type CutPlan, type Project, type StudioContext } from '@cut/core';
import { analyzeFootage } from '@cut/footage';
import { buildDerived, importAsset } from '@cut/media';
import { analyzeSite } from '@cut/website';

export const ROOT = resolve(import.meta.dirname, '../../..');
export const OUT = join(ROOT, '.cut-test/combined');
export const FOOTAGE = join(ROOT, '.cut-test/footage');

export interface Source { site: string; common?: 'one' | 'none' | 'several'; clips: string[] }
/** Films the site and studies the clips once; later calls open the saved project. */
export async function openBench(name: string, o: Source): Promise<{ project: Project; dir: string; save(p: Project): void }> {
  const dir = join(OUT, name), file = join(dir, 'project.json');
  mkdirSync(dir, { recursive: true });
  const save = (p: Project) => writeFileSync(file, JSON.stringify(p));
  if (existsSync(file)) return { project: JSON.parse(readFileSync(file, 'utf8')), dir, save };
  const project = createProject(name, {}, `prj_${name}`), signal = new AbortController().signal, { serve } = await import('../../../fixtures/serve.mjs');
  const server = await serve(o.site, { common: o.common ?? 'one' });
  try {
    const r = await analyzeSite({ url: server.url, projectDir: dir, signal, onProgress: () => {} });
    project.sites = [r.site];
    for (const c of r.captures) project.captures[c.id] = c;
    for (const e of r.evidence) project.evidence[e.id] = e;
  } finally { await server.close(); }
  for (const [i, f] of o.clips.entries()) {
    const a = { ...(await importAsset(f)), id: `ast_${name.replace(/\W/g, '')}${i + 1}` };
    a.derived = await buildDerived(a, dir, {});
    project.assets[a.id] = a;
  }
  const r = await analyzeFootage({ assets: Object.values(project.assets), project, projectDir: dir, signal, onProgress: () => {} });
  for (const t of r.transcripts) { project.transcripts[t.id] = t; project.assets[t.assetId].transcriptId = t.id; }
  for (const e of r.evidence) project.evidence[e.id] = e;
  save(project);
  return { project, dir, save };
}
export const context = (project: Project, projectDir: string): StudioContext => ({ project, projectDir, writer: null, narrator: null, research: null, signal: new AbortController().signal, onProgress: () => {} });
export const withPlans = (p: Project, plans: CutPlan[]): Project => ({
  ...p, cuts: plans.map((x) => x.cut), sequences: Object.fromEntries(plans.flatMap((x) => x.sequences).map((s) => [s.id, s])),
  assets: { ...p.assets, ...Object.fromEntries(plans.flatMap((x) => x.assets).map((a) => [a.id, a])) },
  evidence: { ...p.evidence, ...Object.fromEntries(plans.flatMap((x) => x.evidence ?? []).map((e) => [e.id, e])) },
});
