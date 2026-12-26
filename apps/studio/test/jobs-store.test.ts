import type { Job } from '@cut/core';
import { beforeEach, expect, it } from 'vitest';
import { api } from '../src/api.ts';
import { connectEvents, useConnection } from '../src/state/events.ts';
import { useJobs, waitForJob } from '../src/state/jobs.ts';

const stream = { onopen: null as (() => void) | null, onmessage: null as ((m: { data: string }) => void) | null, close() {} };
let listed: Job[] = [];
Object.assign(api, { events: () => stream, jobs: async () => listed });
connectEvents();
const job = (state: Job['state'], id = 'j'): Job => ({ id, kind: 'model', title: '', state, progress: null, stages: [], createdAt: '', input: {}, resumable: true });
const tell = (j: Job) => stream.onmessage?.({ data: JSON.stringify({ type: 'job', job: j }) });
beforeEach(() => { useJobs.setState({ jobs: {} }); useConnection.setState({ state: 'live' }); });

it('a job that ended before its own answer arrived stays ended', async () => {
  tell(job('queued')); tell(job('running')); tell(job('failed'));
  useJobs.getState().put(job('queued')); // the answer to the request that started it, a moment late
  expect(useJobs.getState().jobs.j.state).toBe('failed');
  expect((await waitForJob('j')).state).toBe('failed');
});
it('a list that was drawn up earlier does not bring it back either, but still adds what is new', async () => {
  tell(job('done'));
  listed = [job('running'), job('running', 'other')];
  await useJobs.getState().load();
  expect([useJobs.getState().jobs.j.state, useJobs.getState().jobs.other.state]).toEqual(['done', 'running']);
});
it('a retry is followed through the stream, and answers count while the stream is down', () => {
  tell(job('failed')); tell(job('queued'));
  expect(useJobs.getState().jobs.j.state).toBe('queued');
  useConnection.setState({ state: 'offline' });
  useJobs.getState().put(job('cancelled'));
  expect(useJobs.getState().jobs.j.state).toBe('cancelled');
});
