import { createHash } from 'node:crypto';
import { open, stat } from 'node:fs/promises';
import { basename, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { newId, type Asset, type FileRef } from '@cut/core';
import { MediaError } from './errors.ts';
import { probe } from './probe.ts';

const EDGE = 4 * 1024 * 1024;

/** sha256 over the size and the first and last 4 MiB: quick on huge files, and different for any real edit. */
export async function fingerprintFile(file: string): Promise<string> {
  const f = await open(file, 'r').catch(() => { throw new MediaError(`${file} could not be opened.`, { hint: 'It may have been moved, or CUT may not be allowed to read it.' }); });
  try {
    const { size } = await f.stat();
    const hash = createHash('sha256').update(String(size));
    const chunk = Buffer.alloc(Math.min(size, EDGE));
    const feed = async (at: number, length: number) => {
      let done = 0;
      while (done < length) {
        const { bytesRead } = await f.read(chunk, done, length - done, at + done);
        if (!bytesRead) break;
        done += bytesRead;
      }
      hash.update(chunk.subarray(0, done));
    };
    await feed(0, chunk.length);
    if (size > EDGE) await feed(Math.max(EDGE, size - EDGE), Math.min(EDGE, size - EDGE));
    return hash.digest('hex');
  } finally { await f.close(); }
}

/** True when the original at this path is no longer the file the project was made from. Looks inside only when size or date differ. */
export async function wasReplaced(ref: FileRef): Promise<boolean> {
  if (ref.scope !== 'original' || !ref.hash) return false;
  const s = await stat(ref.path).catch(() => null);
  return !!s && (s.size !== ref.size || s.mtimeMs !== ref.mtimeMs) && (await fingerprintFile(ref.path)) !== ref.hash;
}
export const REPLACED = { hint: 'Open the project page and choose to use the new version, or point CUT to the old file.' };

export function resolveFile(ref: FileRef, projectDir: string): string {
  if (ref.scope === 'original') {
    if (!isAbsolute(ref.path)) throw new MediaError(`The project refers to “${ref.path}” without a full path.`, { hint: 'Relink this file.' });
    return ref.path;
  }
  return inProject(projectDir, ref.path);
}
/** Project files are data: a path that climbs out of the project folder is refused. */
export function inProject(projectDir: string, path: string): string {
  const root = resolve(projectDir), full = resolve(root, path);
  if (full !== root && !full.startsWith(root + sep)) throw new MediaError(`The project refers to a file outside its own folder: ${path}`);
  return full;
}

export interface ImportOptions {
  origin?: Asset['origin'];
  name?: string;
  /** Set for files CUT made inside the project folder; they are then stored by relative path so the folder can move. */
  projectDir?: string;
  rights?: Asset['rights'];
  signal?: AbortSignal;
}
/** Describes a file as an asset. Reads it, never copies or changes it. */
export async function importAsset(file: string, o: ImportOptions = {}): Promise<Asset> {
  const full = resolve(file);
  const p = await probe(full, { signal: o.signal });
  const [info, hash] = await Promise.all([stat(full), fingerprintFile(full)]);
  const owned = o.projectDir && full.startsWith(resolve(o.projectDir) + sep);
  const origin = o.origin ?? 'import';
  return {
    id: newId('ast'), kind: p.kind, name: o.name ?? basename(full, extname(full)), origin,
    file: { path: owned ? relative(resolve(o.projectDir!), full).split(sep).join('/') : full, scope: owned ? 'project' : 'original', size: info.size, mtimeMs: info.mtimeMs, hash },
    ...(p.video && { video: p.video }), ...(p.audio && { audio: p.audio }), ...(p.image && { image: p.image }),
    derived: {}, offline: false, tags: [], testAsset: p.testAsset ?? false,
    rights: o.rights ?? { provenance: origin === 'import' ? `Added by you from ${full}` : `Made by CUT (${origin})`, allowed: {} },
    meta: p.problems.length ? { problems: p.problems } : {},
  };
}
