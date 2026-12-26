/** Shared by the integration tests and by hand: a project made from a folder of clips, the way the server would make it. */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createProject, type Project } from '@cut/core';
import { buildDerived, importAsset } from '@cut/media';

export const ROOT = resolve(import.meta.dirname, '../../..');
export const OUT = join(ROOT, '.cut-test/footage-studio');
export const FOOTAGE = join(ROOT, '.cut-test/footage');

export async function openBench(name: string, folder = join(FOOTAGE, name)): Promise<{ project: Project; dir: string; save(p: Project): void }> {
  const dir = join(OUT, name), file = join(dir, 'project.json');
  mkdirSync(dir, { recursive: true });
  const save = (p: Project) => writeFileSync(file, JSON.stringify(p));
  if (existsSync(file)) return { project: JSON.parse(readFileSync(file, 'utf8')), dir, save };
  const project = createProject(name, {}, `prj_${name}`);
  let n = 0;
  for (const f of readdirSync(folder).filter((x) => /\.(mp4|mov|webm|wav|m4a)$/i.test(x)).sort()) {
    const a = { ...(await importAsset(join(folder, f))), id: `ast_${name}${++n}` };
    a.derived = await buildDerived(a, dir, {});
    project.assets[a.id] = a;
  }
  save(project);
  return { project, dir, save };
}
