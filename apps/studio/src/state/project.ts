/**
 * The open project. Edits show immediately, then go to the server one at a time and in order.
 *
 * `confirmed` is the last state the server agreed to; the visible project is always `confirmed` plus whatever is still
 * queued. When somebody else changes the project (a finished job, chat, another tab) the queue is replayed on top.
 */
import { applyChange, edit as makeChange, LockedError, type Change, type PatchRequest, type Project, type ProjectPayload } from '@cut/core';
import { create } from 'zustand';
import { api, ApiFailure } from '../api.ts';
import { onReconnect, onServerEvent } from './events.ts';
import { toast, toastError } from './ui.ts';

export interface ProjectState {
  payload: ProjectPayload | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  error?: string;
  saving: 'saved' | 'saving' | 'offline';
  load(id: string): Promise<void>;
  /** Applies at once and saves in the background. Returns false when the change was refused (for example, a locked clip). */
  edit(label: string, recipe: (draft: Project) => void, origin?: PatchRequest['origin']): boolean;
  undo(): Promise<void>;
  redo(): Promise<void>;
  refresh(): Promise<void>;
}

let confirmed: ProjectPayload | null = null;
type Waiting = Change & { origin?: PatchRequest['origin'] };
let queue: Waiting[] = [];
let sending: Promise<void> | null = null;
let retry: ReturnType<typeof setTimeout> | undefined;
/** Highest revision another party has announced. */
let announced = 0;

/** Shows `confirmed` with the queue on top. Queued edits that no longer fit are dropped and named. */
function show(extra: Partial<ProjectState> = {}): void {
  if (!confirmed) return;
  let project = confirmed.project;
  const kept: Waiting[] = [], lost: string[] = [];
  for (const c of queue) {
    try { project = applyChange(project, c.patches); kept.push(c); } catch { lost.push(c.label); }
  }
  queue = kept;
  if (lost.length) toast(`“${lost.join('”, “')}” no longer fits, because the project changed in the meantime.`, 'warn');
  const last = queue.at(-1);
  useProject.setState({
    payload: { ...confirmed, project, rev: confirmed.rev + queue.length, ...(last ? { canUndo: true, undoLabel: last.label, canRedo: false, redoLabel: undefined } : {}) },
    ...extra,
  });
}

function accept(p: ProjectPayload, extra: Partial<ProjectState> = {}): void {
  confirmed = p;
  announced = Math.max(announced, p.rev);
  show(extra);
}

/** Sends queued edits in order. One at a time, because each must be based on the revision before it. */
async function drain(): Promise<void> {
  clearTimeout(retry);
  while (queue.length && confirmed) {
    const c = queue[0], id = confirmed.project.id;
    try {
      const { rev } = await api.patch(id, { baseRev: confirmed.rev, label: c.label, patches: c.patches, inverse: c.inverse, origin: c.origin ?? 'user' });
      if (confirmed?.project.id !== id) return;
      queue.shift();
      confirmed = { ...confirmed, project: applyChange(confirmed.project, c.patches), rev, canUndo: true, undoLabel: c.label, canRedo: false, redoLabel: undefined };
    } catch (e) {
      if (confirmed?.project.id !== id) return;
      if (e instanceof ApiFailure && e.status === 409) { accept(await api.project(id)); continue; } // replayed on the newer revision, then sent again
      if (e instanceof ApiFailure && e.offline) {
        useProject.setState({ saving: 'offline' });
        retry = setTimeout(send, 2000);
        return;
      }
      queue.shift();
      toastError(e, `“${c.label}” was not saved.`);
      show();
    }
  }
  if (!confirmed) return;
  useProject.setState((s) => ({ saving: 'saved', payload: s.payload && confirmed ? { ...s.payload, rev: confirmed.rev } : s.payload }));
  if (announced > confirmed.rev) await useProject.getState().refresh();
}
function send(): Promise<void> {
  sending ??= drain()
    .catch((e) => { useProject.setState({ saving: 'offline' }); if (!(e instanceof ApiFailure && e.offline)) toastError(e); retry = setTimeout(send, 2000); })
    .finally(() => { sending = null; });
  return sending;
}

async function step(which: 'undo' | 'redo'): Promise<void> {
  await send();
  if (!confirmed || queue.length) { toast('Waiting for the last change to save first.', 'warn'); return; }
  const label = which === 'undo' ? confirmed.undoLabel : confirmed.redoLabel;
  if (which === 'undo' ? !confirmed.canUndo : !confirmed.canRedo) return;
  try {
    accept(await api[which](confirmed.project.id));
    if (label) toast(`${which === 'undo' ? 'Undid' : 'Redid'} ${label.charAt(0).toLowerCase()}${label.slice(1)}`, 'info', { ms: 1800 });
  } catch (e) { toastError(e, `Could not ${which}.`); }
}

export const useProject = create<ProjectState>((set, get) => ({
  payload: null, status: 'idle', saving: 'saved',

  async load(id) {
    if (confirmed?.project.id !== id) {
      if (confirmed && queue.length) await send();
      confirmed = null; queue = []; announced = 0;
      set({ payload: null, status: 'loading', error: undefined, saving: 'saved' });
    }
    try { accept(await api.project(id), { status: 'ready', error: undefined }); }
    catch (e) {
      if (get().payload?.project.id === id) return; // keep showing what is already open
      set({ status: 'error', error: e instanceof Error ? e.message : String(e) });
    }
  },

  edit(label, recipe, origin) {
    const cur = get().payload;
    if (!cur || !confirmed) return false;
    let change: Change;
    try { change = makeChange(cur.project, label, recipe).change; }
    catch (e) {
      if (e instanceof LockedError) toast(e.message, 'warn');
      else toastError(e, `Could not ${label.charAt(0).toLowerCase()}${label.slice(1)}.`);
      return false;
    }
    if (!change.patches.length) return true;
    queue.push({ ...change, origin });
    set({
      payload: { ...cur, project: applyChange(cur.project, change.patches), rev: cur.rev + 1, canUndo: true, undoLabel: label, canRedo: false, redoLabel: undefined },
      saving: get().saving === 'offline' ? 'offline' : 'saving',
    });
    void send();
    return true;
  },

  undo: () => step('undo'),
  redo: () => step('redo'),

  async refresh() {
    const id = confirmed?.project.id;
    if (!id) return;
    const p = await api.project(id);
    if (confirmed?.project.id === id && p.rev >= confirmed.rev) accept(p);
  },
}));

let settle: ReturnType<typeof setTimeout> | undefined;
const refreshSoon = () => {
  clearTimeout(settle);
  settle = setTimeout(() => { if (!sending) void useProject.getState().refresh().catch(() => {}); }, 120); // jobs often announce several changes at once
};
onServerEvent((e) => {
  if (e.type !== 'project' || e.projectId !== confirmed?.project.id) return;
  announced = Math.max(announced, e.rev);
  // While an edit is on its way this may be its own echo; drain() compares revisions when it finishes.
  if (!sending && e.rev > confirmed.rev) refreshSoon();
});
onReconnect(() => { if (queue.length) void send(); else refreshSoon(); });
