import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { createProject, makeSequence, makeTrack, type Asset, type Project } from '@cut/core';
import { openZip } from '../src/unzip.ts';
import { readCutPackage, writeCutPackage, writeZip } from '../src/index.ts';
import { video } from './builders.ts';

const AREA = fileURLToPath(new URL('../../../.cut-test/export/', import.meta.url));
let dir: string, n = 0;
beforeAll(async () => { await mkdir(AREA, { recursive: true }); dir = await mkdtemp(join(AREA, 'open-')); });
const fresh = async () => { const d = join(dir, `out-${n++}`); await mkdir(d); return d; };

const asset = (id: string, file: Asset['file'], extra: Partial<Asset> = {}): Asset => ({ id, kind: 'image', name: id, origin: 'import', file, derived: {}, offline: false, rights: { provenance: 'test', allowed: {} } as Asset['rights'], tags: [], testAsset: true, meta: {}, ...extra });
/** A project with one picture of its own and one recording that lives elsewhere. */
function sample(): Project {
  const p = createProject('Boat repair'), s = makeSequence({ name: 'Cut', width: 1080, height: 1920, duration: 60, tracks: [makeTrack('visual', 'Main', [video('ast_own', 0, 30, 1080, 1920)]), makeTrack('visual', 'Over', [video('ast_far', 0, 30, 1080, 1920)])] });
  p.sequences[s.id] = s;
  p.assets.ast_own = asset('ast_own', { path: 'media/uploads/own.png', scope: 'project', hash: 'h1' });
  p.assets.ast_far = asset('ast_far', { path: '/Users/someone/Private client/hull.mov', scope: 'original', hash: 'h2' }, { kind: 'video', derived: { proxy: 'derived/ast_far/proxy.mp4' } });
  p.settings = { research: 'on' };
  return p;
}
/** A package with whatever project data and files somebody might put in it. */
async function forged(change: (p: any) => void, files: Record<string, string> = {}): Promise<string> {
  const p = JSON.parse(JSON.stringify(sample())), file = join(dir, `forged-${n++}.cut`);
  change(p);
  await writeZip(file, [{ name: 'project.cut', data: JSON.stringify(p) }, { name: 'media/uploads/own.png', data: 'PIXELS' }, ...Object.entries(files).map(([name, data]) => ({ name, data }))]);
  return file;
}

describe('opening a .cut file', () => {
  it('gives back the edit and the media that was in it', async () => {
    const p = sample(), projectDir = await fresh(), outFile = join(dir, 'boat.cut');
    await mkdir(join(projectDir, 'media/uploads'), { recursive: true });
    const pixels = Buffer.from(Array.from({ length: 300_000 }, (_, i) => (i * 7919) % 251));
    await writeFile(join(projectDir, 'media/uploads/own.png'), pixels);
    await writeCutPackage({ project: p, projectDir, sequenceId: Object.keys(p.sequences)[0], outFile });
    const outDir = await fresh(), r = await readCutPackage({ file: outFile, outDir });
    expect(r.project.sequences).toEqual(p.sequences);
    expect(await readFile(join(outDir, 'media/uploads/own.png'))).toEqual(pixels);
    // The recording has to be linked on this computer; nothing about the other one's folders came along.
    expect(r.originals).toEqual(['ast_far']);
    expect(r.project.assets.ast_far).toMatchObject({ offline: true, derived: {}, file: { path: 'hull.mov', hash: 'h2' } });
    expect(JSON.stringify(r.project)).not.toContain('Private client');
    expect(r.project.settings).toEqual({});
  });

  it('names a dropped recording and its quieter copy without including them, because they hold more than the cut shows', async () => {
    const p = sample(), projectDir = await fresh(), outFile = join(dir, 'dropped.cut');
    await mkdir(join(projectDir, 'media/uploads'), { recursive: true });
    await writeFile(join(projectDir, 'media/uploads/own.png'), 'PIXELS');
    Object.assign(p.assets.ast_far, { file: { path: 'media/uploads/hull.mov', scope: 'project', hash: 'h2' }, derived: { audio: 'derived/ast_far/audio.wav', audioClean: 'derived/ast_far/clean.wav' } });
    await writeCutPackage({ project: p, projectDir, sequenceId: Object.keys(p.sequences)[0], outFile });
    const zip = await openZip(outFile);
    try { expect([...zip.items.keys()].sort()).toEqual(['media/uploads/own.png', 'project.cut']); } finally { await zip.close(); }
    const r = await readCutPackage({ file: outFile, outDir: await fresh() });
    expect(r.project.assets.ast_far).toMatchObject({ offline: true, derived: {}, file: { scope: 'original', path: 'hull.mov', hash: 'h2' } });
  });

  it('takes a path to a file on this computer for a name only', async () => {
    const r = await readCutPackage({ file: await forged((p) => { p.assets.ast_far.file.path = '/etc/passwd'; }), outDir: await fresh() });
    expect(r.project.assets.ast_far).toMatchObject({ offline: true, file: { path: 'passwd' } });
  });

  it.each([
    ['../outside.png'], ['media/../../outside.png'], ['/tmp/outside.png'], ['media\\..\\outside.png'], ['project.cut'], ['journal.jsonl'], ['versions/ver_a.cut'], ['live/liv_a/index.html'], ['exports/x.mp4'], ['media/./x.png'], ['media//x.png'],
  ])('refuses to put a file at %s', async (path) => {
    const outDir = await fresh(), file = await forged((p) => { p.assets.ast_own.file.path = path; }, path === 'project.cut' ? {} : { [path]: 'X' });
    await expect(readCutPackage({ file, outDir })).rejects.toThrow(/cannot be opened/);
    expect(await readdir(outDir)).toEqual([]);
  });

  it('leaves out files the project does not name', async () => {
    const outDir = await fresh();
    await readCutPackage({ file: await forged(() => {}, { 'media/extra.sh': 'X', '../evil': 'X', 'journal.jsonl': 'X' }), outDir });
    expect(await readdir(outDir, { recursive: true })).toEqual(['media', 'media/uploads', 'media/uploads/own.png']);
  });

  it('refuses names that would become folders elsewhere', async () => {
    const file = await forged((p) => { p.assets['../../x'] = { ...p.assets.ast_own, id: '../../x' }; });
    await expect(readCutPackage({ file, outDir: await fresh() })).rejects.toThrow(/name inside it is not allowed/);
  });

  it('says what is wrong with other files', async () => {
    const text = join(dir, 'notes.cut'), zip = join(dir, 'pictures.cut'), whole = await forged(() => {}), cut = join(dir, 'half.cut'), flipped = join(dir, 'flipped.cut');
    await writeFile(text, 'Hello'); await writeZip(zip, [{ name: 'a.txt', data: 'A' }]);
    const bytes = await readFile(whole);
    await writeFile(cut, bytes.subarray(0, bytes.length / 2));
    const wrong = Buffer.from(bytes); wrong[wrong.indexOf('media/uploads/own.png') + 'media/uploads/own.png'.length + 3] ^= 0xff;
    await writeFile(flipped, wrong);
    await expect(readCutPackage({ file: text, outDir: await fresh() })).rejects.toThrow(/damaged or is not a CUT project/);
    await expect(readCutPackage({ file: zip, outDir: await fresh() })).rejects.toThrow('This is not a CUT project file.');
    await expect(readCutPackage({ file: cut, outDir: await fresh() })).rejects.toThrow(/damaged or is not a CUT project/);
    await expect(readCutPackage({ file: flipped, outDir: await fresh() })).rejects.toThrow(/damaged or is not a CUT project/);
    await expect(readCutPackage({ file: await forged((p) => { p.schemaVersion = 999; }), outDir: await fresh() })).rejects.toThrow(/newer version of CUT/);
    await expect(readCutPackage({ file: whole, outDir: await fresh(), room: 2 })).rejects.toThrow(/free disk space/);
  });

  it('never writes more than an entry says it holds', async () => {
    const file = join(dir, 'bomb.zip');
    await writeZip(file, [{ name: 'a', data: 'A'.repeat(5_000_000) }]);
    const b = await readFile(file), at = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    b.writeUInt32LE(10, at + 24);
    await writeFile(file, b);
    const zip = await openZip(file);
    try { await expect(zip.extract('a', join(dir, 'bomb.out'))).rejects.toThrow(/damaged/); expect((await readFile(join(dir, 'bomb.out'))).length).toBeLessThan(200_000); } finally { await zip.close(); }
  });
});
