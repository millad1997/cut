/** Leave to change a site travels from the project to the browser, and the reason to give it travels back. */
import { afterEach, expect, test } from 'vitest';
import type { Job } from '@cut/core';
import { capture, fakeStudio, harness, quiet, type Harness } from './helpers.ts';

let h: Harness | undefined;
afterEach(async () => { await h?.dispose(); h = undefined; });
const DEMO = 'http://localhost:5173', stopped = { sentence: '“Add” did not work, probably because CUT only reads sites and refused POST /api; if localhost:5173 is only a demo, mark it as one CUT may change and read it again.', origin: DEMO, canAllow: true };

test('the marked origins reach both ways of opening a site, and what was refused comes back with the job', async () => {
  const seen: unknown[] = [];
  const site = { url: `${DEMO}/`, title: 'List', productName: 'List', description: '', promise: '', audience: '', problem: '', colors: [], fonts: [], interactive: true, pages: [], claims: [], capturedAt: '2026-01-01T00:00:00Z' };
  h = await harness({ services: { ...quiet,
    website: {
      studio: fakeStudio('website', []),
      analyzeSite: async (o: { mayChange?: unknown }) => { seen.push(o.mayChange); return { site, captures: [capture('c1', `${DEMO}/`)], evidence: [], notes: [stopped.sentence], stopped }; },
      recapture: async (o: { mayChange?: unknown }) => { seen.push(o.mayChange); return { captures: [], changes: [{ captureId: 'c1', status: 'failed', detail: `${stopped.sentence} The earlier shot was kept.` }], evidence: [], withdrawn: [], notes: [stopped.sentence], stopped }; },
    },
  } as never });
  const { id } = (await h.call('POST', '/api/projects', { name: 'Demo' })).body.project;
  const run = async (path: string, body: object): Promise<Job> => h!.finish((await h!.call('POST', `/api/projects/${id}/${path}`, body)).body);
  const read = await run('site', { url: DEMO });
  expect(read.result).toMatchObject({ stopped, warnings: expect.arrayContaining([stopped.sentence]) });
  expect(seen).toEqual([[]]);

  const { rev } = await h.project(id);
  await h.call('POST', `/api/projects/${id}/patch`, { baseRev: rev, label: 'Mark', patches: [{ op: 'add', path: ['settings', 'demoSites'], value: [DEMO, 7] }], inverse: [{ op: 'remove', path: ['settings', 'demoSites'] }] });
  await run('site', { url: DEMO });
  const again = await run('recapture', {});
  expect(seen.slice(1), 'and nothing but addresses').toEqual([[DEMO], [DEMO]]);
  expect(again.result!.warnings, 'said once').toEqual([stopped.sentence]);
  expect(again.result).toMatchObject({ stopped });
});
