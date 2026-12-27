/** research.json in the project folder, with a dated copy of every version in research/. */
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ResearchSnapshot } from '@cut/core';
import { writeAtomic } from './http.ts';

const stampOf = (s: ResearchSnapshot): string => s.retrievedAt.replace(/\.\d+Z$/, 'Z').replace(/:/g, '');
export async function saveSnapshot(projectDir: string, snapshot: ResearchSnapshot): Promise<{ file: string; copy: string }> {
  const data = JSON.stringify(ResearchSnapshot.parse(snapshot), null, 1), copy = join('research', `${stampOf(snapshot)}-${snapshot.id.replace(/[^\w-]/g, '')}.json`);
  await mkdir(join(projectDir, 'research'), { recursive: true });
  await writeAtomic(join(projectDir, copy), data);
  await writeAtomic(join(projectDir, 'research.json'), data);
  return { file: 'research.json', copy };
}
/** Returns null when there is none. Damaged files are reported instead of being replaced silently. */
export async function loadSnapshot(projectDir: string, file = 'research.json'): Promise<ResearchSnapshot | null> {
  if (!/^(research\.json|research[\\/][\w-]+\.json)$/.test(file)) throw new Error('That is not a research file of this project.');
  let raw: string;
  try { raw = await readFile(join(projectDir, file), 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
  let data: unknown; try { data = JSON.parse(raw); } catch { throw new Error(`${file} is damaged and could not be read.`); }
  const r = ResearchSnapshot.safeParse(data);
  if (!r.success) throw new Error(`${file} is damaged at ${r.error.issues[0].path.join('.') || 'its start'}.`);
  return r.data;
}
/** Older versions, newest first. */
export async function listSnapshots(projectDir: string): Promise<string[]> { return (await readdir(join(projectDir, 'research')).catch(() => [])).filter((f) => f.endsWith('.json')).sort().reverse().map((f) => `research/${f}`); }
export const freeze = (s: ResearchSnapshot): ResearchSnapshot => ({ ...s, frozen: true });
export const unfreeze = (s: ResearchSnapshot): ResearchSnapshot => ({ ...s, frozen: false });
