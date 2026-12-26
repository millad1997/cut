import { copyFile, mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { makeSequence, makeTrack, type Job, type ProjectPayload } from '@cut/core';
import { harness, tempHome, type Harness } from './helpers.ts';

let h: Harness, there: Harness, films: string, base: string;
beforeAll(async () => {
  [h, there, films] = [await harness(), await harness(), await tempHome()];
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=30:d=2', '-f', 'lavfi', '-i', 'sine=440:d=2', '-pix_fmt', 'yuv420p', '-shortest', join(films, 'hull.mp4')]);
  base = await there.server.listen();
}, 60_000);
afterAll(async () => { await h.dispose(); await there.dispose(); await rm(films, { recursive: true, force: true }); });

/** A one-shot cut from a recording, exported, as the bytes of its `.cut` file. */
async function exported(): Promise<Buffer> {
  const { project: { id } } = (await h.call<ProjectPayload>('POST', '/api/projects', { name: 'Boat repair' })).body;
  const path = join(films, 'hull.mp4');
  expect((await h.finish((await h.call<Job>('POST', `/api/projects/${id}/media`, { paths: [path] })).body)).state).toBe('done');
  const [a] = Object.values((await h.project(id)).project.assets);
  await h.server.app.store.change(id, 'Cut', (d) => {
    const s = makeSequence({ name: 'Hull', width: 1080, height: 1920, duration: 30, tracks: [makeTrack('visual', 'Main', [{ id: 'clp_one', kind: 'video', name: 'Hull', start: 0, duration: 30, locked: false, enabled: true, blend: 'normal', effects: [], assetId: a.id, sourceIn: 0.5, speed: 1, fit: 'cover', box: [1080, 1920], reverse: false, transform: { x: 540, y: 960, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 } } as never])] });
    d.sequences[s.id] = s;
  }, { origin: 'user' });
  const { project } = await h.project(id), { writeCutPackage } = await import('@cut/export'), out = join(films, 'hull.cut');
  await writeCutPackage({ project, projectDir: h.server.app.store.dir(id), sequenceId: Object.keys(project.sequences)[0], outFile: out });
  return readFile(out);
}
const open = async (where: string, bytes: Buffer, name = 'hull.cut') => {
  const form = new FormData();
  form.append('files', new Blob([new Uint8Array(bytes)]), name);
  const r = await fetch(`${where}/api/projects/open`, { method: 'POST', body: form });
  return { status: r.status, body: await r.json() as ProjectPayload & { missing: string[]; error?: string } };
};

it('opens an exported cut on another computer, says what is missing, and plays it once the recording is linked', async () => {
  const bytes = await exported(), r = await open(base, bytes);
  expect(r.status).toBe(200);
  const { project, missing } = r.body, [a] = Object.values(project.assets);
  expect(project.name).toBe('Boat repair');
  expect(missing).toEqual([a.id]);
  expect(a).toMatchObject({ offline: true, file: { path: 'hull.mp4' } });
  // The same recording, in another place on the other computer.
  const elsewhere = join(films, 'elsewhere');
  await mkdir(elsewhere, { recursive: true });
  await copyFile(join(films, 'hull.mp4'), join(elsewhere, 'renamed.mp4'));
  expect((await there.call('POST', `/api/projects/${project.id}/assets/${a.id}/relink`, { path: join(elsewhere, 'renamed.mp4') })).status).toBe(200);
  await Promise.all((await there.call<Job[]>('GET', `/api/jobs?project=${project.id}`)).body.map((j) => there.finish(j)));
  const now = Object.values((await there.project(project.id)).project.assets)[0];
  expect(now.offline).toBe(false);
  expect(now.derived.proxy).toBeTruthy();
  const still = await there.call('GET', `/api/projects/${project.id}/still?seq=${Object.keys(project.sequences)[0]}&f=3&w=270`);
  expect(still.status).toBe(200);
  expect(still.raw.length).toBeGreaterThan(2000);
  // Where another project here already uses the recording, it is found without asking.
  const again = await open(base, bytes);
  expect(again.body.missing).toEqual([]);
  expect(again.body.project.id).not.toBe(project.id);
  expect(Object.values(again.body.project.assets)[0]).toMatchObject({ offline: false, file: { path: join(elsewhere, 'renamed.mp4') } });
}, 120_000);

it('gives the opened project its own copy of a recording that was dropped into another project', async () => {
  const form = new FormData(), { project: { id } } = (await there.call<ProjectPayload>('POST', '/api/projects', { name: 'Dropped' })).body;
  form.append('files', new Blob([new Uint8Array(await readFile(join(films, 'hull.mp4')))]), 'hull.mp4');
  await there.finish(await (await fetch(`${base}/api/projects/${id}/media`, { method: 'POST', body: form })).json() as Job);
  for (const p of (await there.call<{ id: string }[]>('GET', '/api/projects')).body) if (p.id !== id) await there.call('DELETE', `/api/projects/${p.id}`);
  const r = await open(base, await exported()), [a] = Object.values(r.body.project.assets);
  expect(r.body.missing).toEqual([]);
  expect(a).toMatchObject({ offline: false, file: { scope: 'project' } });
  await there.call('DELETE', `/api/projects/${id}`);
  expect((await stat(join(there.home, 'projects', r.body.project.id, a.file.path))).size).toBeGreaterThan(1000);
}, 120_000);

it('leaves nothing behind when a file cannot be opened', async () => {
  const before = await readdir(join(there.home, 'projects')), r = await open(base, Buffer.from('no project'), 'notes.cut');
  expect(r.status).toBeGreaterThanOrEqual(400);
  expect(r.body.error).toMatch(/damaged or is not a CUT project/);
  expect(await readdir(join(there.home, 'projects'))).toEqual(before);
  expect((await readdir(there.home)).filter((n) => n.startsWith('.received'))).toEqual([]);
  expect((await stat(there.home)).isDirectory()).toBe(true);
});
