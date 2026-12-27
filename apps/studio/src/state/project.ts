/**
 * The open project. Edits show immediately, then go to the server one at a time and in order.
 *
 * `confirmed` is the last state the server agreed to; the visible project is always `confirmed` plus whatever is still
 * queued. When somebody else changes the project (a finished job, chat, another tab) the queue is replayed on top. Edits that
 * cannot be sent are also kept in the browser, so closing the tab or opening another project does not lose them.
 */
import { applyChange, assertLocksKept, edit as makeChange, LockedError, newId, stableStringify, type Change, type Patch, type PatchRequest, type Project, type ProjectPayload } from '@cut/core';
import { create } from 'zustand';
import { api, ApiFailure } from '../api.ts';
import { plural } from '../lib/format.ts';
import { onReconnect, onServerEvent, useConnection } from './events.ts';
import { toast, toastError } from './ui.ts';

export type Recipe = (draft: Project) => void;
export interface ProjectState {
  payload: ProjectPayload | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  error?: string;
  saving: 'saved' | 'saving' | 'offline';
  load(id: string): Promise<void>;
  /**
   * Applies at once and saves in the background. Returns false when the change was refused (for example, a locked clip).
   * If the project changes before the edit is saved, the recipe may run again on the newer project, so it has to look things up by
   * id. `fixed` is for one that cannot: such an edit is dropped, with a message, when it no longer fits.
   */
  edit(label: string, recipe: Recipe, origin?: PatchRequest['origin'], o?: { fixed?: boolean }): boolean;
  undo(): Promise<void>;
  redo(): Promise<void>;
  refresh(): Promise<void>;
}

let confirmed: ProjectPayload | null = null;
interface Waiting extends Change { id: string; origin: NonNullable<PatchRequest['origin']>; /** See `placesOf`. */ places: string; /** Missing for edits from an earlier visit. */ recipe?: Recipe }
let queue: Waiting[] = [];
let sending: Promise<void> | null = null;
let retry: ReturnType<typeof setTimeout> | undefined;
/** Highest revision another party has announced. */
let announced = 0;
/** The project asked for last. An answer about another one comes too late to be shown. */
let wanted = '';

/**
 * What an edit counts past and what it writes over. Patches address clips by position, so they only fit while the same things stand in the
 * same places. And putting one clip in moves the others along by writing each of them again as a whole: a copy from before an undo, or
 * from before somebody else's change, would quietly bring back what is gone. A single value may be written over; the last one counts.
 */
function placesOf(p: Project, patches: Patch[]): string {
  const seen = new Map<string, string>();
  for (const { path, op } of patches) {
    let at: unknown = p;
    path.forEach((key, i) => {
      if (Array.isArray(at)) seen.set(path.slice(0, i).join('/'), at.map((x) => (x as { id?: string } | null)?.id ?? '-').join(' '));
      at = (at as Record<string | number, unknown> | undefined)?.[key];
    });
    if (op !== 'add' && at !== null && typeof at === 'object') seen.set(`${path.join('/')}=`, stableStringify(at));
  }
  return [...seen].map((x) => x.join('=')).join('\n');
}
/** Works an edit out on a project. Throws when it is refused; whatever is locked is found here, before anything is shown. */
export function tryEdit(p: Project, label: string, recipe: Recipe, origin: PatchRequest['origin'] = 'user'): { project: Project; change: Change } {
  const r = makeChange(p, label, recipe);
  assertLocksKept(p, r.project, origin !== 'user');
  return r;
}
/** Puts a waiting edit on a newer project: unchanged if it still fits, otherwise worked out again. */
function replay(p: Project, c: Waiting): Project {
  if (placesOf(p, c.patches) !== c.places) {
    if (!c.recipe) throw new Error('Something else is there now.');
    const { change } = tryEdit(p, c.label, c.recipe, c.origin);
    Object.assign(c, change, { places: placesOf(p, change.patches) });
  }
  return applyChange(p, c.patches);
}

/** Shows `confirmed` with the queue on top. Queued edits that no longer fit are dropped and named. */
function show(extra: Partial<ProjectState> = {}): void {
  if (!confirmed) return;
  let project = confirmed.project;
  const kept: Waiting[] = [], lost: string[] = [];
  for (const c of queue) {
    try { project = replay(project, c); if (c.patches.length) kept.push(c); } catch { lost.push(c.label); }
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

// ── edits kept in the browser ──

const SHELF = 'cut.unsaved.', tab = newId('tab');
/** True while something of this tab lies on the shelf. */
let shelved = false;
/** Writes down what has not been saved, or clears it away once everything has. Returns false when the browser has no room for it. */
function shelve(): boolean {
  if (!confirmed) return true;
  const key = `${SHELF}${confirmed.project.id}.${tab}`;
  try {
    if (queue.length) localStorage.setItem(key, JSON.stringify(queue.map(({ recipe: _, ...c }) => c))); else localStorage.removeItem(key);
    shelved = queue.length > 0;
    return true;
  } catch { return !queue.length; }
}
/** Edits of this project from an earlier visit. The server knows the ones it already has, so none is applied twice. */
function unshelve(id: string): { edits: Waiting[]; clear(): void } {
  const edits: Waiting[] = [], keys: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i)!; if (k.startsWith(`${SHELF}${id}.`)) keys.push(k); }
    for (const k of keys) edits.push(...(JSON.parse(localStorage.getItem(k)!) as Waiting[]));
  } catch { /* no storage here, or it is damaged: there is nothing to bring back */ }
  return { edits, clear: () => { for (const k of keys) if (!k.endsWith(`.${tab}`)) localStorage.removeItem(k); } };
}
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => { shelve(); });
  // They would be saved at the next visit, but until then the project is not what the person last saw.
  window.addEventListener('beforeunload', (e) => { shelve(); if (queue.length && useProject.getState().saving === 'offline') e.preventDefault(); });
}

// ── saving ──

function wait(): void {
  useProject.setState({ saving: 'offline' });
  shelve();
  clearTimeout(retry);
  retry = setTimeout(send, 2000);
}
/** Sends queued edits in order. One at a time, because each must be based on the revision before it. */
async function drain(): Promise<void> {
  clearTimeout(retry);
  while (confirmed && (queue.length || announced > confirmed.rev)) {
    const c = queue[0], id = confirmed.project.id;
    if (!c) {
      const p = await api.project(id);
      if (confirmed?.project.id !== id) return;
      announced = p.rev;
      accept(p);
      continue;
    }
    try {
      const { rev, known } = await api.patch(id, { id: c.id, baseRev: confirmed.rev, label: c.label, patches: c.patches, inverse: c.inverse, origin: c.origin });
      // It had arrived before, only the answer was lost. What the project looks like by now is for the server to say.
      const now = known && await api.project(id);
      if (confirmed?.project.id !== id) return;
      queue.shift();
      if (now) accept(now);
      else confirmed = { ...confirmed, project: applyChange(confirmed.project, c.patches), rev, canUndo: true, undoLabel: c.label, canRedo: false, redoLabel: undefined };
    } catch (e) {
      if (confirmed?.project.id !== id) return;
      if (e instanceof ApiFailure && e.status === 409) { const p = await api.project(id); if (confirmed?.project.id !== id) return; accept(p); continue; } // replayed on the newer revision, then sent again
      if (e instanceof ApiFailure && e.offline) { wait(); return; }
      queue.shift();
      toastError(e, `“${c.label}” was not saved.`);
      show();
    }
    if (shelved) shelve();
  }
  if (!confirmed) return;
  useProject.setState((s) => ({ saving: 'saved', payload: s.payload && confirmed ? { ...s.payload, rev: confirmed.rev } : s.payload }));
}
function send(): Promise<void> {
  sending ??= drain()
    .catch((e) => { if (!(e instanceof ApiFailure && e.offline)) toastError(e); wait(); })
    .finally(() => { sending = null; });
  return sending;
}

async function step(which: 'undo' | 'redo'): Promise<void> {
  await send();
  if (!confirmed || queue.length) { toast('Waiting for the last change to save first.', 'warn'); return; }
  const label = which === 'undo' ? confirmed.undoLabel : confirmed.redoLabel;
  if (which === 'undo' ? !confirmed.canUndo : !confirmed.canRedo) return;
  const { id } = confirmed.project;
  // Edits made meanwhile wait, and are then put on what the project looks like after this.
  const going = api[which](id).then((p) => { if (confirmed?.project.id === id) accept(p); }), done = (sending = going.catch(() => {}).finally(() => { sending = null; }));
  try {
    await going;
    if (label) toast(`${which === 'undo' ? 'Undid' : 'Redid'} ${label.charAt(0).toLowerCase()}${label.slice(1)}`, 'info', { ms: 1800 });
  } catch (e) { toastError(e, `Could not ${which}.`); }
  await done;
  // What others changed in the meantime was only noted, so it is fetched now.
  if (queue.length || (confirmed && announced > confirmed.rev)) void send();
}

export const useProject = create<ProjectState>((set, get) => ({
  payload: null, status: 'idle', saving: 'saved',

  async load(id) {
    wanted = id;
    if (queue.length) await send();
    if (wanted !== id) return;
    const other = confirmed?.project.id !== id;
    if (other) {
      if (confirmed && queue.length) {
        const n = plural(queue.length, 'edit'), name = `“${confirmed.project.name}”`;
        if (shelve()) toast(`${n} to ${name} ${queue.length === 1 ? 'is' : 'are'} not saved yet.`, 'warn', { detail: 'CUT’s server did not answer. This browser keeps what is missing and saves it when you open that project again.', ms: 0 });
        else toast(`${n} to ${name} could not be saved.`, 'error', { detail: 'CUT’s server did not answer, and this browser has no room to keep them.', ms: 0 });
      }
      clearTimeout(retry);
      confirmed = null; queue = []; announced = 0; shelved = false;
      set({ payload: null, status: 'loading', error: undefined, saving: 'saved' });
    } else if (queue.length) return; // still on their way, on top of what is already shown
    try {
      const p = await api.project(id);
      if (wanted !== id) return;
      const before = other ? unshelve(id) : null;
      if (before?.edits.length) { queue = before.edits; set({ saving: 'saving' }); }
      accept(p, { status: 'ready', error: undefined });
      if (!before?.edits.length) return;
      if (shelve()) before.clear();
      if (queue.length) toast(`Saving ${plural(queue.length, 'edit')} from your last visit.`, 'info');
      void send();
    } catch (e) {
      if (wanted !== id || get().payload?.project.id === id) return; // keep showing what is already open
      set({ status: 'error', error: e instanceof Error ? e.message : String(e) });
    }
  },

  edit(label, recipe, origin = 'user', o = {}) {
    const cur = get().payload;
    if (!cur || !confirmed) return false;
    let change: Change;
    try { change = tryEdit(cur.project, label, recipe, origin).change; }
    catch (e) {
      if (e instanceof LockedError) toast(e.message, 'warn');
      else toastError(e, `Could not ${label.charAt(0).toLowerCase()}${label.slice(1)}.`);
      return false;
    }
    if (!change.patches.length) return true;
    queue.push({ ...change, id: newId('edt'), origin, places: placesOf(cur.project, change.patches), ...(!o.fixed && { recipe }) });
    set({
      payload: { ...cur, project: applyChange(cur.project, change.patches), rev: cur.rev + 1, canUndo: true, undoLabel: label, canRedo: false, redoLabel: undefined },
      saving: get().saving === 'offline' ? 'offline' : 'saving',
    });
    if (get().saving === 'offline') shelve();
    void send();
    return true;
  },

  undo: () => step('undo'),
  redo: () => step('redo'),

  async refresh() {
    if (queue.length) await send(); // one that was sent but not confirmed must not be shown twice
    const id = confirmed?.project.id;
    if (!id || queue.length) return;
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
// Nobody told this page what happened between loading the project and the first word from the server, such as a file found missing.
const listening = useConnection.subscribe((s) => { if (s.state === 'live') { listening(); refreshSoon(); } });
