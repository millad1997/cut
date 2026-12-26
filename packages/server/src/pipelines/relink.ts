import { readdir, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';
import type { Asset, Project } from '@cut/core';
import { notFound, UserError } from '../errors.ts';
import { exists } from '../files.ts';
import type { Kit } from './shared.ts';

/** Marks imported files that are not where they used to be, or that another file has replaced, and clears the mark when they are back. */
export async function checkFiles(kit: Pick<Kit, 'store' | 'services'>, projectId: string): Promise<void> {
  const { project } = await kit.store.read(projectId);
  const found = new Map<string, { offline: boolean; changed: boolean }>();
  await Promise.all(Object.values(project.assets).map(async (a) => {
    if (a.file.scope !== 'original') return;
    const s = await stat(a.file.path).catch(() => null), { hash } = a.file;
    // Looking inside is quick, but not free; the same size and date are proof enough.
    const changed = !!s && !!hash && (s.size !== a.file.size || s.mtimeMs !== a.file.mtimeMs) && (await (await kit.services.use('media', 'fingerprintFile')).fingerprintFile(a.file.path)) !== hash;
    if (a.offline !== !s || !!a.changed !== changed) found.set(a.id, { offline: !s, changed });
  }));
  if (found.size) await kit.store.change(projectId, 'Check files', (d) => {
    for (const [id, { offline, changed }] of found) {
      const a = d.assets[id];
      if (!a || a.file.path !== project.assets[id].file.path) continue;
      a.offline = offline;
      if (changed) a.changed = true; else delete a.changed;
    }
  }, { origin: 'system', undoable: false });
}

/**
 * Points an asset at its file in a new place. The contents must match, because transcripts and edits refer to exact
 * moments in it; `accept` allows a different file of the same kind (a re-export, for instance) and rebuilds what CUT made from it.
 */
export async function relink(kit: Kit, projectId: string, assetId: string, path: string, accept: boolean): Promise<{ asset: Asset; alsoFound: string[]; rebuild: boolean }> {
  const { project } = await kit.store.read(projectId);
  const asset = project.assets[assetId];
  if (!asset) throw notFound('That file');
  if (!isAbsolute(path)) throw new UserError('CUT needs the full path of the file.');
  const s = await stat(path).catch(() => null);
  if (!s) throw new UserError(`There is no file at ${path}.`, { status: 404 });
  const { importAsset, fingerprintFile } = await kit.services.use('media', 'importAsset', 'fingerprintFile');
  const file = s.isDirectory() ? await findIn(path, asset) : path;
  const fresh = await importAsset(file, { name: asset.name });
  if (fresh.kind !== asset.kind) throw new UserError(`${basename(file)} is ${fresh.kind === 'audio' ? 'sound' : `${fresh.kind === 'image' ? 'an image' : 'a video'}`}, but “${asset.name}” is ${asset.kind === 'audio' ? 'sound' : asset.kind === 'image' ? 'an image' : 'a video'}.`);
  const same = !asset.file.hash || asset.file.hash === fresh.file.hash;
  if (!same && !accept) {
    const long = (a: Asset) => a.video?.durationSec ?? a.audio?.durationSec ?? 0;
    const shorter = long(fresh) < long(asset) - 0.05 ? ` It is also ${(long(asset) - long(fresh)).toFixed(1)} seconds shorter.` : '';
    throw new UserError(`${basename(file)} is not the same recording as “${asset.name}”.${shorter}`, { status: 409, hint: 'Edits may no longer line up. Choose the original file, or confirm that you want to use this one.', extra: { canAccept: true } });
  }

  // Files usually move together, so the others are looked for beside this one.
  const others = new Map<string, Asset['file']>();
  for (const a of Object.values(project.assets)) {
    if (a.id === assetId || a.file.scope !== 'original' || !a.file.hash || (await exists(a.file.path))) continue;
    const guess = join(dirname(file), basename(a.file.path));
    if ((await stat(guess).catch(() => null))?.isFile() && (await fingerprintFile(guess)) === a.file.hash) others.set(a.id, { ...a.file, path: guess });
  }
  const { project: next } = await kit.store.change(projectId, `Relink ${asset.name}`, (d: Project) => {
    const a = d.assets[assetId];
    a.file = fresh.file;
    a.offline = false;
    delete a.changed;
    if (!same) { a.video = fresh.video; a.audio = fresh.audio; a.image = fresh.image; a.derived = {}; }
    for (const [id, f] of others) { d.assets[id].file = f; d.assets[id].offline = false; }
  }, { origin: 'user' });
  return { asset: next.assets[assetId], alsoFound: [...others.keys()], rebuild: !same };
}
async function findIn(folder: string, asset: Asset): Promise<string> {
  const name = basename(asset.file.path);
  if ((await readdir(folder)).includes(name)) return join(folder, name);
  throw new UserError(`${name} is not in that folder.`, { status: 404, hint: 'Choose the file itself if it was renamed.' });
}
