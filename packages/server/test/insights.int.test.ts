/** The same routes with the real renderer: a video that was made, the editable copy beside it, and the sound people heard. */
import { newId, type SynthClip } from '@cut/core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { insertPlans } from '../src/pipelines/make.ts';
import { harness, plan, quiet, type Harness } from './helpers.ts';

let h: Harness, pid = '', cutId = '', sequenceId = '';
beforeAll(async () => {
  h = await harness({ services: quiet });
  pid = (await h.call('POST', '/api/projects', { name: 'Real' })).body.project.id;
  const made = plan('idea', 'tiktok', 'Real cut'), main = made.sequences[0];
  const tone: SynthClip = { id: newId('clip'), kind: 'synth', name: 'impact', start: 60, duration: 20, locked: false, enabled: true, gain: 0, pan: 0, fadeIn: 0, fadeOut: 0, bus: 'sfx', fx: [], generator: 'impact', params: {}, seed: 1 };
  main.tracks.push({ id: newId('trk'), kind: 'audio', name: 'Effects', locked: false, hidden: false, muted: false, solo: false, height: 44, burnIn: true, clips: [tone] });
  await h.server.app.store.change(pid, 'Seed', (d) => insertPlans(d, [made]), { origin: 'system' });
  ({ id: cutId, sequenceId } = made.cut);
});
afterAll(() => h.dispose());

it('finds the posted edit again inside the package saved with its video', async () => {
  const job = await h.finish((await h.call('POST', `/api/projects/${pid}/render`, { sequenceId, cutId, settings: { quality: 'draft', scale: 0.25 } })).body);
  expect(job.error).toBeUndefined();
  const post = (await h.call('POST', '/api/insights/posts', { platform: 'tiktok', title: 'Posted' })).body.id;
  const attached = await h.call('POST', `/api/insights/posts/${post}/attach`, { projectId: pid, cutId, posted: { from: 'export', id: (job.result!.exports as string[])[0] } });
  expect(attached.body.creative.kept.kind).toBe('export');
  const before = await h.call('GET', `/api/insights/posts/${post}/still?f=60&w=108`);
  expect(before.headers['content-type']).toBe('image/jpeg');
  await h.server.app.store.change(pid, 'Reword', (d) => { const c = d.sequences[sequenceId].tracks[0].clips.find((x) => x.kind === 'text')!; if (c.kind === 'text') c.text = 'Something else entirely'; }, { origin: 'user' });
  const now = await h.call('GET', `/api/projects/${pid}/still?seq=${sequenceId}&f=60&w=108`), after = await h.call('GET', `/api/insights/posts/${post}/still?f=60&w=108`);
  expect(after.raw.equals(before.raw), 'still shows what was posted').toBe(true);
  expect(now.raw.equals(before.raw)).toBe(false);
});
it('measures the finished mix, loud where something is heard and silent where nothing is', async () => {
  const l = (await h.call('GET', `/api/projects/${pid}/insights/levels?seq=${sequenceId}`)).body as { stepSec: number; lufs: number[]; overall: number };
  expect(l.lufs.length).toBeGreaterThan(30);
  expect(l.lufs[5]).toBe(-70);
  expect(Math.max(...l.lufs.slice(18, 26))).toBeGreaterThan(-40);
});
it('renders both versions in one job, ready to play side by side', async () => {
  const made = (await h.call('POST', `/api/projects/${pid}/insights/alternate`, { cutId, kind: 'swap-opening' })).body;
  const job = await h.finish((await h.call('POST', `/api/projects/${pid}/insights/versions`, { cutIds: [cutId, made.cut.id] })).body);
  expect(job.state).toBe('done');
  const files = (await h.call('GET', `/api/projects/${pid}/exports`)).body as { cutId: string; qa: { status: string }[]; width: number }[];
  for (const id of [cutId, made.cut.id]) expect(files.find((f) => f.cutId === id && f.width === 1080)?.qa.filter((q) => q.status === 'fail')).toEqual([]);
});
