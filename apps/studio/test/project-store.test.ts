import { applyChange, createProject, LockedError, makeSequence, makeTrack, TextClip, type PatchRequest, type Project, type ProjectPayload, type ServerEvent } from '@cut/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiFailure } from '../src/api.ts';
import { connectEvents, useConnection } from '../src/state/events.ts';
import { useProject } from '../src/state/project.ts';
import { useUi } from '../src/state/ui.ts';

const shelf = new Map<string, string>();
vi.stubGlobal('localStorage', { get length() { return shelf.size; }, key: (i: number) => [...shelf.keys()][i] ?? null, getItem: (k: string) => shelf.get(k) ?? null, setItem: (k: string, v: string) => void shelf.set(k, v), removeItem: (k: string) => void shelf.delete(k) });

/** A tiny server with the same revision rule as the real one. */
const server = { project: createProject('start', {}, 'p1') as Project, rev: 0, down: false, /** Saves the next edit, but the answer never arrives. */ mute: false, log: [] as string[], known: new Set<string>() };
const stream = { onmessage: null as ((m: { data: string }) => void) | null, close() {} };
const tell = (e: ServerEvent) => stream.onmessage?.({ data: JSON.stringify(e) });
const payload = (): ProjectPayload => ({ project: server.project, rev: server.rev, canUndo: server.rev > 0, canRedo: false });
Object.assign(api, {
  events: () => stream,
  project: async (id: string) => { if (server.down) throw new ApiFailure(0, 'down'); return id === 'p1' ? payload() : { project: createProject('another', {}, id), rev: 0, canUndo: false, canRedo: false }; },
  patch: async (_: string, r: PatchRequest) => {
    await new Promise((f) => setTimeout(f, 2));
    if (server.down) throw new ApiFailure(0, 'down');
    if (r.id && server.known.has(r.id)) return { rev: server.rev, known: true as const };
    if (r.baseRev !== server.rev) throw new ApiFailure(409, 'changed');
    server.project = applyChange(server.project, JSON.parse(JSON.stringify(r.patches)));
    server.log.push(r.label);
    server.known.add(r.id!);
    const rev = ++server.rev;
    if (server.mute) { server.mute = false; throw new ApiFailure(0, 'down'); }
    tell({ type: 'project', projectId: 'p1', rev, origin: 'user' }); // the server echoes to every tab, before answering
    return { rev };
  },
});
connectEvents();
const store = () => useProject.getState();
const saved = () => vi.waitFor(() => expect(store().saving).toBe('saved'), { timeout: 6000 });
let n = 0;
beforeEach(async () => {
  Object.assign(server, { project: createProject('start', {}, `p1`), rev: 0, down: false, mute: false, log: [] });
  shelf.clear();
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

  it('catches up on what happened before the server could be heard for the first time', async () => {
    server.project = { ...server.project, name: 'changed right after loading' };
    server.rev = 1;
    useConnection.setState({ state: 'live' });
    await vi.waitFor(() => expect(store().payload!.project.name).toBe('changed right after loading'));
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

  // ── when the project moved on, or the answer got lost ──

  const clips = (...ids: string[]) => ids.map((id, i) => TextClip.parse({ kind: 'text', id, name: id, start: i * 100, duration: 100, text: id, maxWidth: 900, style: { family: 'Inter', size: 80 }, transform: { x: 0, y: 0 } }));
  const withTimeline = async (...ids: string[]) => {
    server.project = { ...server.project, sequences: { s: makeSequence({ id: 's', name: 's', width: 10, height: 10, duration: 400, tracks: [makeTrack('visual', 'V', clips(...ids), { id: 'V' })] }) } };
    server.rev++;
    await store().refresh();
  };
  const texts = (p: Project) => p.sequences.s.tracks[0].clips.map((c) => [c.id, (c as TextClip).text]);
  const say = (id: string, text: string) => (d: Project) => { const c = d.sequences.s.tracks[0].clips.find((x) => x.id === id) as TextClip | undefined; if (!c) throw new Error('That clip is gone.'); c.text = text; };
  /** What another tab does: the first clip goes, so every other one stands somewhere else. */
  const removeFirst = () => { server.project = applyChange(server.project, [{ op: 'replace', path: ['sequences', 's', 'tracks', 0, 'clips'], value: server.project.sequences.s.tracks[0].clips.slice(1) }]); server.rev++; };

  it('puts an edit on the clip it was made for, even when that one stands somewhere else by now', async () => {
    await withTimeline('a', 'b', 'c');
    store().edit('Reword', say('b', 'mine'));
    store().edit('Reword again', say('b', 'mine, twice'));
    removeFirst();
    await saved();
    expect(texts(server.project)).toEqual([['b', 'mine, twice'], ['c', 'c']]);
    expect(useUi.getState().toasts).toEqual([]);
  });
  it('drops an edit whose clip is gone, or that cannot be worked out again, and says so', async () => {
    await withTimeline('a', 'b', 'c');
    store().edit('Reword', say('a', 'mine'));
    store().edit('Suggestion', say('c', 'theirs'), 'chat', { fixed: true });
    removeFirst();
    await saved();
    expect(texts(server.project)).toEqual([['b', 'b'], ['c', 'c']]);
    expect(texts(store().payload!.project)).toEqual([['b', 'b'], ['c', 'c']]);
    expect(useUi.getState().toasts.at(-1)!.message).toContain('“Reword”, “Suggestion” no longer fits');
  });
  describe('an edit that moves clips along writes each of them again', () => {
    const row = (p: Project) => p.sequences.main.tracks[0].clips.map((c) => [c.id, c.start, c.duration]);
    /** Puts a clip in at the front, as a split does: the ones behind it move up one place each. */
    const insert = () => store().edit('Insert', (d) => { const { clips } = d.sequences.main.tracks[0]; clips.splice(0, 0, { ...JSON.parse(JSON.stringify(clips[0])), id: 'new', start: 0, duration: 5 }); });
    beforeEach(async () => {
      const clip = (id: string, start: number) => TextClip.parse({ id, name: id, start, duration: 30, kind: 'text', text: id, style: { family: 'Inter', size: 40 }, maxWidth: 400, transform: { x: 0, y: 0 } });
      server.project = { ...server.project, sequences: { main: makeSequence({ id: 'main', name: 'Main', width: 100, height: 100, duration: 200, tracks: [makeTrack('visual', 'V', [clip('a', 10), clip('b', 60), clip('c', 120)])] }) } };
      server.rev = 1;
      await store().refresh();
    });
    it('and does not bring back what was undone a moment before', async () => {
      store().edit('Trim', (d) => { d.sequences.main.tracks[0].clips[1].duration = 12; });
      await saved();
      const refused = vi.fn();
      Object.assign(api, { undo: async () => {
        server.project = { ...server.project, sequences: { main: { ...server.project.sequences.main, tracks: [{ ...server.project.sequences.main.tracks[0], clips: server.project.sequences.main.tracks[0].clips.map((c) => (c.id === 'b' ? { ...c, duration: 30 } : c)) }] } } };
        server.rev++;
        await new Promise((f) => setTimeout(f, 15)); // done at once, but the answer takes a while
        return payload();
      } });
      const patch = api.patch;
      Object.assign(api, { patch: async (...x: Parameters<typeof patch>) => { try { return await patch(...x); } catch (e) { refused(); throw e; } } });
      try {
        const undone = store().undo();
        await new Promise((f) => setTimeout(f, 5));
        insert(); // the answer to the undo is still on its way
        await undone; await saved();
      } finally { Object.assign(api, { patch }); }
      expect(row(server.project)).toEqual([['new', 0, 5], ['a', 10, 30], ['b', 60, 30], ['c', 120, 30]]);
      expect(row(store().payload!.project)).toEqual(row(server.project));
      expect(refused, 'it waits instead of being sent back').not.toHaveBeenCalled();
    });
    it('and hears of what somebody else changed while the undo was running', async () => {
      Object.assign(api, { undo: async () => {
        server.rev++;
        const answer = payload();
        server.project = { ...server.project, name: 'renamed by a job' };
        server.rev++;
        tell({ type: 'project', projectId: 'p1', rev: server.rev, origin: 'director' });
        await new Promise((f) => setTimeout(f, 10));
        return answer;
      } });
      await store().undo();
      await vi.waitFor(() => expect(store().payload!.project.name).toBe('renamed by a job'));
      expect(store().payload!.rev).toBe(server.rev);
    });
    it('and does not write over what somebody else changed meanwhile', async () => {
      insert();
      server.project = applyChange(server.project, [{ op: 'replace', path: ['sequences', 'main', 'tracks', 0, 'clips', 1, 'duration'], value: 44 }]);
      server.rev++;
      await saved();
      expect(row(server.project)).toEqual([['new', 0, 5], ['a', 10, 30], ['b', 60, 44], ['c', 120, 30]]);
    });
  });

  it('does not apply an edit twice when only the answer to it was lost', async () => {
    await withTimeline('a', 'b');
    server.mute = true;
    store().edit('Paste', (d) => { d.sequences.s.tracks[0].clips.push(...clips('new')); });
    await vi.waitFor(() => expect(store().saving).toBe('offline'));
    await new Promise((r) => setTimeout(r, 200)); // the server announced the change it saved; showing that as well would show it twice
    expect(texts(store().payload!.project).map(([id]) => id)).toEqual(['a', 'b', 'new']);
    store().edit('Reword', say('new', 'once'));
    await saved();
    expect(texts(server.project)).toEqual([['a', 'a'], ['b', 'b'], ['new', 'once']]);
    expect(server.log).toEqual(['Paste', 'Reword']);
  });

  it('keeps unsaved edits when another project is opened, and saves them when this one is opened again', async () => {
    server.down = true;
    store().edit('Rename', (d) => { d.name = 'ten minutes of work'; });
    await vi.waitFor(() => expect(store().saving).toBe('offline'));
    store().edit('Seed', (d) => { d.seed = 7; });
    await store().load('elsewhere').catch(() => {});
    expect(useUi.getState().toasts.at(-1)).toMatchObject({ message: '2 edits to “start” are not saved yet.', tone: 'warn' });
    server.down = false;
    await store().load('elsewhere');
    expect(store().payload!.project.name).toBe('another');
    await store().load('p1');
    expect(store().payload!.project).toMatchObject({ name: 'ten minutes of work', seed: 7 });
    await saved();
    expect(server.project).toMatchObject({ name: 'ten minutes of work', seed: 7 });
    expect([...shelf.keys()]).toEqual([]);
  });
  it('brings back edits of a tab that was closed, but none that the server already has', async () => {
    server.mute = true;
    store().edit('First', (d) => { d.brief.notes += 'one '; });
    await vi.waitFor(() => expect(store().saving).toBe('offline'));
    store().edit('Second', (d) => { d.brief.notes += 'two '; });
    const left = [...shelf.values()];
    expect(left).toHaveLength(1);
    await saved(); await store().load('elsewhere');
    // As if the page had gone away right then: the server has the first edit, the browser still both.
    server.project = { ...createProject('start', {}, 'p1'), brief: { ...server.project.brief, notes: 'one ' } }; server.rev = 1; server.known = new Set([JSON.parse(left[0])[0].id]);
    shelf.set('cut.unsaved.p1.tab_gone', left[0]);
    await store().load('p1');
    await saved();
    expect(server.project.brief.notes).toBe('one two ');
    expect(store().payload!.project.brief.notes).toBe('one two ');
    expect(shelf.size).toBe(0);
  });

  it('refuses what a lock forbids before showing it', async () => {
    await withTimeline('a', 'b');
    server.project = { ...server.project, sequences: { s: { ...server.project.sequences.s, locks: [{ id: 'k', from: 0, to: 100, trackIds: [], what: ['all'], reason: 'approved' }] } } }; server.rev++;
    await store().refresh();
    const before = store().payload!.project;
    expect(store().edit('Card', (d) => { d.sequences.s.tracks.push(makeTrack('visual', 'Card', clips('card'))); })).toBe(false);
    expect(store().payload!.project).toBe(before);
    expect(useUi.getState().toasts.at(-1)!.message).toContain('approved');
    expect(store().edit('Hide', (d) => { d.sequences.s.tracks[0].hidden = true; }, 'chat')).toBe(false);
    expect(store().edit('Reword', say('b', 'free'))).toBe(true);
    await saved();
  });
});
