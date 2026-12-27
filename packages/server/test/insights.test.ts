import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { InsightsState } from '@cut/insights';
import { insertPlans } from '../src/pipelines/make.ts';
import { fakeExporter, harness, plan, quiet, type Harness } from './helpers.ts';

let h: Harness, pid = '', cutId = '';
const state = async () => (await h.call<InsightsState>('GET', '/api/insights')).body;
const project = async (name: string, brand: string) => {
  const id = (await h.call('POST', '/api/projects', { name })).body.project.id as string, made = plan('idea', 'tiktok', `${name} cut`);
  await h.server.app.store.change(id, 'Seed', (d) => { insertPlans(d, [made]); d.brand.name = brand; }, { origin: 'system' });
  return { id, cutId: made.cut.id, sequenceId: made.cut.sequenceId };
};
/** A four-second graph with a sharp fall around the second second. */
const graph = `seconds,Still watching (%)\n${Array.from({ length: 17 }, (_, i) => `${i / 4},${i < 8 ? 100 - i : i < 10 ? 92 - (i - 7) * 18 : 56 - (i - 9)}`).join('\n')}`;

beforeAll(async () => { h = await harness({ services: { ...quiet, exporter: fakeExporter() } }); ({ id: pid, cutId } = await project('One', 'Acme')); });
afterAll(() => h.dispose());

describe('posts and their numbers', () => {
  let post = '';
  it('keeps the edit that was posted, even after the cut changes', async () => {
    post = (await h.call('POST', '/api/insights/posts', { platform: 'tiktok', title: 'Hello', uploadedAt: '2026-12-01T10:00:00.000Z', uploadedPrecision: 'time' })).body.id;
    const attached = await h.call('POST', `/api/insights/posts/${post}/attach`, { projectId: pid, cutId });
    expect(attached.body).toMatchObject({ projectId: pid, cutId, brand: 'Acme', durationSec: 4, creative: { openingLabel: 'First', kept: { kind: 'version' } } });
    expect((await h.call('GET', `/api/insights/posts/${post}/posted`)).body.current).toBe(true);
    const seq = attached.body.creative.sequenceId;
    await h.server.app.store.change(pid, 'Shorten', (d) => { d.sequences[seq].tracks[0].clips.find((c) => c.kind === 'text')!.name = 'renamed'; }, { origin: 'user' });
    expect((await h.call('GET', `/api/insights/posts/${post}/posted`)).body.current, 'a name is not something viewers see').toBe(true);
    await h.server.app.store.change(pid, 'Reword', (d) => { const c = d.sequences[seq].tracks[0].clips.find((x) => x.kind === 'text')!; if (c.kind === 'text') c.text = 'other words'; }, { origin: 'user' });
    const kept = (await h.call('GET', `/api/insights/posts/${post}/posted`)).body;
    expect(kept.current).toBe(false);
    expect(JSON.stringify(kept.project.sequences[seq])).not.toContain('other words');
  });
  it('reads the numbers again on the server, and never turns a missing one into zero', async () => {
    const body = { text: 'Views 1,200\nReach 1,000\nShares -', name: 'Pasted text', defaults: { platform: 'tiktok', postId: post, takenAt: '2026-12-08T10:30' } };
    expect((await h.call('POST', '/api/insights/import', body)).body).toMatchObject({ readingsAdded: 1 });
    expect((await h.call('POST', '/api/insights/import', body)).body).toMatchObject({ readingsAdded: 0, alreadyImported: true });
    const r = (await state()).records.find((x) => x.post.id === post)!;
    expect(r.snapshots[0].metrics.find((m) => m.name === 'shares')!.value).toBeNull();
    expect((await h.call('POST', '/api/insights/import', { text: 'nothing here', name: 'x' })).status).toBe(422);
  });
  it('refuses an average as a graph, and keeps a real one', async () => {
    const no = await h.call('POST', `/api/insights/posts/${post}/curve`, { text: 'Average watch time\n7.4', name: 'a.csv' });
    expect(no).toMatchObject({ status: 422, body: { code: 'aggregate-only' } });
    expect((await h.call('POST', `/api/insights/posts/${post}/curve`, { text: graph, name: 'g.csv', views: 900 })).body.curve).toMatchObject({ durationSec: 4, views: 900 });
  });
  it('makes one alternate of what was posted, as one undoable change, with its prediction written down first', async () => {
    const before = (await h.project(pid)).project, r = (await state()).records.find((x) => x.post.id === post)!;
    const made = await h.call('POST', `/api/projects/${pid}/insights/alternate`, { cutId, kind: 'swap-opening', postId: post, curveId: r.curves[0].id });
    expect(made.status).toBe(200);
    expect(made.body.verified.framesCompared).toBe(90);
    const after = await h.project(pid), alt = after.project.cuts.at(-1)!;
    expect(after).toMatchObject({ undoLabel: 'Make alternate “Other opening”' });
    expect(alt.derivedFrom?.cutId).toBe(cutId);
    expect(after.project.sequences[before.cuts[0].sequenceId]).toEqual(before.sequences[before.cuts[0].sequenceId]);
    expect(JSON.stringify(after.project.sequences[alt.sequenceId])).not.toContain('other words');
    expect((await state()).outcomes).toMatchObject([{ result: 'pending', cutId: alt.id, postIds: [post], prediction: { metric: 'retention' } }]);
    const job = await h.finish((await h.call('POST', `/api/projects/${pid}/insights/versions`, { cutIds: [cutId, alt.id] })).body);
    expect(job).toMatchObject({ kind: 'insight', state: 'done' });
    expect((job.result!.exports as string[]).length).toBe(2);
    await h.call('POST', `/api/projects/${pid}/undo`);
    expect((await h.project(pid)).project.cuts).toHaveLength(1);
    expect((await state()).outcomes, 'an undone alternate is not waiting for anything').toEqual([]);
  });
  it('explains a change that cannot be made', async () => {
    const no = await h.call('POST', `/api/projects/${pid}/insights/alternate`, { cutId, kind: 'payoff-forward' });
    expect(no).toMatchObject({ status: 409 });
    expect(no.body.error).toMatch(/measured drop/);
  });
});

describe('the playbook', () => {
  it('asks before a lesson is used for another brand, whatever the page does', async () => {
    const other = await project('Two', 'Brisk');
    const note = (await h.call('POST', '/api/insights/notes', { text: 'Start with the answer.', kind: 'swap-opening', scope: 'brand', projectId: pid, brand: 'Acme' })).body;
    const ask = await h.call('POST', `/api/projects/${other.id}/insights/alternate`, { cutId: other.cutId, kind: 'swap-opening', noteId: note.id });
    expect(ask).toMatchObject({ status: 409, body: { consent: note.id } });
    expect(ask.body.error).toMatch(/Brisk is a different brand/);
    await h.call('POST', `/api/insights/notes/${note.id}/consent`, { projectId: other.id, brand: 'Brisk' });
    expect((await h.call('POST', `/api/projects/${other.id}/insights/alternate`, { cutId: other.cutId, kind: 'swap-opening', noteId: note.id })).status).toBe(200);
  });
  it('gives the user everything back, and erases only when asked plainly', async () => {
    const copy = await h.call('GET', '/api/insights/export');
    expect(copy.headers['content-disposition']).toMatch(/cut-playbook-\d{4}/);
    expect((await h.call('POST', '/api/insights/reset', {})).status).toBe(400);
    expect((await h.call('POST', '/api/insights/reset', { confirm: 'erase' })).status).toBe(200);
    expect((await state()).records).toEqual([]);
    expect((await h.call('POST', '/api/insights/restore', { format: 'something else' })).status).toBe(422);
    expect((await h.call('POST', '/api/insights/restore', copy.body)).status).toBe(200);
    expect((await state()).records).toHaveLength(1);
  });
  it('stays readable when the project is gone', async () => {
    await h.call('DELETE', `/api/projects/${pid}`);
    const s = await state(), id = s.records[0].post.id;
    expect(s.links[id].gone).toMatch(/deleted/);
    expect((await h.call('GET', `/api/insights/posts/${id}/posted`)).status).toBe(404);
  });
});
