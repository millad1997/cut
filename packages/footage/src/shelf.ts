/** Where analyses are kept on disk. Files that are damaged or from another version count as missing. */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Project } from '@cut/core';
import type { FootageAnalysis } from './types.ts';

const fileOf = (dir: string, id: string) => join(dir, 'derived', id, 'analysis.json');
export async function save(dir: string, a: FootageAnalysis): Promise<void> {
  const f = fileOf(dir, a.assetId), tmp = `${f}.part-${process.pid}`;
  await mkdir(join(dir, 'derived', a.assetId), { recursive: true });
  await writeFile(tmp, JSON.stringify(a));
  await rename(tmp, f);
}
export async function loadAnalysis(dir: string, id: string): Promise<FootageAnalysis | null> {
  try { const a = JSON.parse(await readFile(fileOf(dir, id), 'utf8')) as FootageAnalysis; return a?.version === 1 && a.done ? a : null; } catch { return null; }
}
export async function loadAnalyses(p: Project, dir: string): Promise<Record<string, FootageAnalysis>> {
  const out: Record<string, FootageAnalysis> = {};
  for (const id of Object.keys(p.assets)) { const a = await loadAnalysis(dir, id); if (a) out[id] = a; }
  return out;
}
