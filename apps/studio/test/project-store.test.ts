import { applyChange, createProject, LockedError, type PatchRequest, type Project, type ProjectPayload, type ServerEvent } from '@cut/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiFailure } from '../src/api.ts';
import { connectEvents } from '../src/state/events.ts';
import { useProject } from '../src/state/project.ts';
import { useUi } from '../src/state/ui.ts';

/** A tiny server with the same revision rule as the real one. */
const server = { project: createProject('start', {}, 'p1') as Project, rev: 0, down: false, log: [] as string[] };
const stream = { onmessage: null as ((m: { data: string }) => void) | null, close() {} };
const tell = (e: ServerEvent) => stream.onmessage?.({ data: JSON.stringify(e) });
const payload = (): ProjectPayload => ({ project: server.project, rev: server.rev, canUndo: server.rev > 0, canRedo: false });
Object.assign(api, {
  events: () => stream,
  project: async () => { if (server.down) throw new ApiFailure(0, 'down'); return payload(); },
  patch: async (_: string, r: PatchRequest) => {
    await new Promise((f) => setTimeout(f, 2));
    if (server.down) throw new ApiFailure(0, 'down');
    if (r.baseRev !== server.rev) throw new ApiFailure(409, 'changed');
    server.project = applyChange(server.project, JSON.parse(JSON.stringify(r.patches)));
    server.log.push(r.label);
    const rev = ++server.rev;
    tell({ type: 'project', projectId: 'p1', rev, origin: 'user' }); // the server echoes to every tab, before answering
    return { rev };
  },
});
connectEvents();
const store = () => useProject.getState();
const saved = () => vi.waitFor(() => expect(store().saving).toBe('saved'), { timeout: 6000 });
let n = 0;
beforeEach(async () => {
  Object.assign(server, { project: createProject('start', {}, `p1`), rev: 0, down: false, log: [] });
  useUi.setState({ toasts: [] });
  await store().load(`other${n++}`).catch(() => {}); // drops everything held for p1
  await store().load('p1');
});

describe('project store', () => {
  it('shows edits at once and saves them in order', async () => {
    expect(store().edit('One', (d) => { d.name = 'one'; })).toBe(true);
    expect(store().edit('Two', (d) => { d.name += ' two'; })).toBe(true);
    expect(store().payload!.project.name).toBe('one two');
    expect(store()).toMatchObject({ saving: 'saving', payload: { canUndo: true, undoLabel: 'Two', rev: 2 } });
    await saved();
    expect(server.log).toEqual(['One', 'Two']);
    expect(server.project.name).toBe('one two');
    expect(store().payload!.rev).toBe(2);
  });

  it('replays unsaved edits on top of somebody else’s change', async () => {
    store().edit('Rename', (d) => { d.name = 'mine'; });
    server.project = { ...server.project, seed: 42 };
    server.rev = 1;
    await saved();
    expect(server.project).toMatchObject({ name: 'mine', seed: 42 });
    expect(store().payload).toMatchObject({ rev: 2, project: { name: 'mine', seed: 42 } });
  });

  it('picks up changes announced while nothing is being saved', async () => {
    server.project = { ...server.project, name: 'from a job' };
    server.rev = 1;
    tell({ type: 'project', projectId: 'p1', rev: 1, origin: 'director' });
    await vi.waitFor(() => expect(store().payload!.project.name).toBe('from a job'));
  });

  it('keeps edits while the server is away and sends them when it is back', async () => {
    server.down = true;
    store().edit('Rename', (d) => { d.name = 'offline'; });
    await vi.waitFor(() => expect(store().saving).toBe('offline'));
    store().edit('Seed', (d) => { d.seed = 7; });
    expect(store().payload!.project).toMatchObject({ name: 'offline', seed: 7 });
    server.down = false;
    await saved();
    expect(server.project).toMatchObject({ name: 'offline', seed: 7 });
  });

  it('refuses a locked edit with its reason and changes nothing', () => {
    const before = store().payload!.project;
    expect(store().edit('Trim', (d) => { d.name = 'half done'; throw new LockedError('“Hook”'); })).toBe(false);
    expect(store().payload!.project).toBe(before);
    expect(useUi.getState().toasts.at(-1)).toMatchObject({ tone: 'warn', message: expect.stringContaining('“Hook” is locked') });
  });

  it('drops an edit the server will never accept, and says so', async () => {
    const patch = vi.spyOn(api, 'patch').mockRejectedValueOnce(new ApiFailure(423, 'This part is locked.'));
    store().edit('Rename', (d) => { d.name = 'refused'; });
    await saved();
    patch.mockRestore();
    expect(store().payload!.project.name).toBe('start');
    expect(useUi.getState().toasts.at(-1)!.message).toBe('“Rename” was not saved. This part is locked.');
  });
});
