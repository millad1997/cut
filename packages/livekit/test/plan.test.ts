import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { planCheckpoints } from '@cut/server/pipelines/live.ts';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { capture, clip, film, project } from './helpers.ts';

let dir = '';
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), 'cut-live-')); });
afterAll(() => rm(dir, { recursive: true, force: true }));
const marker = (id: string, frame: number, data = {}) => ({ id, frame, label: `At ${frame}`, kind: 'checkpoint' as const, data });

it('suggests a checkpoint when there is none', async () => {
  expect(await planCheckpoints(project([film([clip()])]), dir, 'seq_a', undefined)).toMatchObject([{ frame: 62, label: 'Your turn: Two' }]);
});
it('uses the ones on the timeline, with what was chosen for them', async () => {
  const p = project([film([clip()], { markers: [marker('m2', 60, { chosen: ['instructions'], instructions: 'Mine.', resume: { when: 'button' } }), marker('m1', 20)] })]);
  expect(await planCheckpoints(p, dir, 'seq_a', undefined)).toMatchObject([{ id: 'm1', frame: 20 }, { id: 'm2', frame: 60, data: { instructions: 'Mine.', resume: { when: 'state' } } }]);
});
it('keeps one checkpoint per moment', async () => {
  const p = project([film([clip()], { markers: [marker('m1', 60)] })]);
  expect(await planCheckpoints(p, dir, 'seq_a', [{ frame: 60, label: 'New name' }])).toMatchObject([{ id: 'm1', frame: 60, label: 'New name' }]);
  const moved = await planCheckpoints(p, dir, 'seq_a', [{ id: 'm1', frame: 40 }, { frame: 60 }]);
  expect(moved).toMatchObject([{ id: 'm1', frame: 40 }, { frame: 60 }]);
  expect(moved[1].id).not.toBe('m1');
});
it('says so when nobody uses a page in the film', async () => {
  await expect(planCheckpoints(project([film([clip()])], [capture({ script: [], events: [] })]), dir, 'seq_a', undefined)).rejects.toThrow(/no moment to suggest/);
  await expect(planCheckpoints(project([film([clip()])]), dir, 'seq_a', [{ id: 'gone' }])).rejects.toThrow(/was not found/);
});
