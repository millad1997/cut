/** The real footage studio without its models: its notes have to reach the person, because a recording nobody listened to is not a silent one. */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Job } from '@cut/core';
import { afterAll, expect, test } from 'vitest';
import { flashBeep } from '../../media/test/testmedia.ts';
import { harness, type Harness } from './helpers.ts';

process.env.CUT_MODELS = mkdtempSync(join(tmpdir(), 'cut-no-models-'));
process.env.CUT_WRITER = 'none';
let h: Harness;
afterAll(() => h.dispose());

test('without the speech models a recording is marked as not listened to, and can be listened to later', async () => {
  h = await harness();
  const { id } = (await h.call('POST', '/api/projects', { name: 'P' })).body.project, run = async (url: string, body: object) => h.finish((await h.call('POST', `/api/projects/${id}${url}`, body)).body as Job);
  const said = (j: Job) => (j.result?.warnings as string[] | undefined ?? []).filter((w) => /Nothing was transcribed: .* is not installed yet\..*Listen again/.test(w));
  const first = await run('/media', { paths: [await flashBeep()] });
  expect(said(first)).toHaveLength(1);
  const [a] = Object.values((await h.project(id)).project.assets);
  expect(a.meta).toMatchObject({ unheard: true, skipped: expect.arrayContaining([expect.stringContaining('Nothing was transcribed')]) });
  expect(said(await run(`/assets/${a.id}/listen`, {}))).toHaveLength(1);
});
