/**
 * Direction by chat, on the page's side. A request comes back as separate changes; they are tried on a copy of the project
 * that the picture and timeline then show. Nothing is saved until Apply, which is one undo step.
 */
import { applyChange, fpsNumber, type ChatChange, type ChatProposal, type Project } from '@cut/core';
import { create } from 'zustand';
import { api } from '../../api.ts';
import { useProject } from '../../state/project.ts';
import { toast } from '../../state/ui.ts';
import { player } from '../engine/player.ts';
import { differences } from '../logic/differences.ts';
import { cancelPreview, useEditor, useHead } from '../state.ts';

export interface Step { step: number; change: ChatChange; on: boolean }
interface DirectState {
  text: string;
  /** Null before the first request and after applying or putting one away. */
  asked: string | null;
  seqId: string;
  /** Every change the request can lead to, also the ones unticked. */
  steps: Step[];
  skipped: ChatProposal['skipped'];
  understood: string; engine: string;
  busy: 'reading' | 'checking' | null;
  problem: string | null;
  /** False shows the cut as it is, to compare. */
  after: boolean;
  /** What was applied since the editor was opened, newest first. */
  done: { request: string; summary: string }[];
}
const IDLE = { asked: null, steps: [], skipped: [], understood: '', engine: '', busy: null, problem: null, after: true } satisfies Partial<DirectState>;
export const useDirect = create<DirectState>(() => ({ text: '', seqId: '', done: [], ...IDLE }));

const WHY = 'This is a suggestion that has not been applied. Apply it or put it away before editing.';
const saved = (): Project | null => useProject.getState().payload?.project ?? null;
/** Each question replaces the one before it; a late answer to an old one is dropped. */
let turn = 0;
let basis: Project | null = null;

export async function ask(text: string): Promise<void> {
  const seqId = useEditor.getState().seqId, p = saved(), request = text.trim();
  if (!p || !request) return;
  cancelPreview(); unshow();
  const mine = ++turn;
  useDirect.setState({ ...IDLE, text, asked: request, seqId, busy: 'reading' });
  try {
    await settled();
    const r = await api.chat(p.id, request, seqId);
    if (mine !== turn) return;
    basis = saved();
    useDirect.setState({ busy: null, steps: r.changes.map((change, i) => ({ step: change.step ?? i, change, on: true })), skipped: r.skipped, understood: r.understood, engine: r.engine });
    show(true);
  } catch (e) { if (mine === turn) useDirect.setState({ busy: null, problem: (e as Error).message }); }
}
/** The server reads the saved project, so what was changed a moment ago has to have arrived there. */
const settled = (): Promise<void> => new Promise((ok, no) => {
  const done = () => useProject.getState().saving === 'saved';
  if (done()) { ok(); return; }
  const timer = setTimeout(() => { off(); no(new Error('Your last edit is still being saved. Try again in a moment.')); }, 8000), off = useProject.subscribe(() => { if (done()) { clearTimeout(timer); off(); ok(); } });
});

/** Later changes build on earlier ones, so a different choice is worked out again rather than patched together here. */
export async function choose(step: number, on: boolean): Promise<void> {
  const s = useDirect.getState();
  useDirect.setState({ steps: s.steps.map((x) => (x.step === step ? { ...x, on } : x)) });
  await recheck();
}
async function recheck(): Promise<void> {
  const { asked, steps, seqId } = useDirect.getState(), p = saved(), only = steps.filter((x) => x.on).map((x) => x.step), mine = ++turn;
  if (!p || asked === null) return;
  if (!only.length && steps.length) { basis = p; useDirect.setState({ busy: null }); unshow(); return; }
  useDirect.setState({ busy: 'checking', problem: null });
  try {
    await settled();
    const r = await api.chat(p.id, asked, seqId, steps.length ? only : undefined);
    if (mine !== turn) return;
    basis = saved();
    const now = new Map(r.changes.map((c, i) => [c.step ?? only[i], c])), before = useDirect.getState();
    // A ticked change that no longer fits moves to the list of what was left out, with its reason.
    useDirect.setState({ busy: null, understood: r.understood, steps: steps.length ? before.steps.flatMap((x) => (x.on ? (now.has(x.step) ? [{ ...x, change: now.get(x.step)! }] : []) : [x])) : r.changes.map((change, i) => ({ step: change.step ?? i, change, on: true })), skipped: [...before.skipped.filter((x) => !r.skipped.some((y) => y.what === x.what) && (x.step === undefined || !now.has(x.step))), ...r.skipped] });
    show(false);
  } catch (e) { if (mine === turn) useDirect.setState({ busy: null, problem: (e as Error).message }); }
}

function result(): Project | null {
  const { steps } = useDirect.getState(), on = steps.filter((x) => x.on);
  if (!basis || !on.length) return null;
  return on.reduce((p, x) => applyChange(p, x.change.patches), basis);
}
function show(jump: boolean): void {
  const { after, steps, seqId } = useDirect.getState(), p = after ? result() : null;
  if (!p || !basis || !p.sequences[seqId]) { unshow(); return; }
  const changed = differences(basis, p, seqId), at = steps.find((x) => x.on && x.change.range)?.change.range?.[0] ?? changed.find((d) => d.now !== null)?.now;
  const marks = [
    ...steps.flatMap((x) => (x.on && x.change.range ? [{ from: x.change.range[0], to: x.change.range[1], label: x.change.summary }] : [])),
    ...changed.flatMap((d) => (d.kind === 'time' && d.now !== null ? [{ from: d.now, to: d.now, label: d.text }] : [])),
  ];
  useEditor.setState({ shown: { project: p, why: WHY, marks }, draft: null, selection: [], key: null, crop: false });
  const f = useHead.getState().frame, end = p.sequences[seqId].duration - 1;
  // Something visible right away, unless the playhead already is where it changes.
  if (jump && at !== undefined && at !== null && Math.abs(at - f) > fpsNumber(p.sequences[seqId].fps)) player().seek(at); else if (f > end) player().seek(end);
}
function unshow(): void { if (useEditor.getState().shown) useEditor.setState({ shown: null }); const s = saved()?.sequences[useEditor.getState().seqId]; if (s && useHead.getState().frame >= s.duration) player().seek(s.duration - 1); }
export function setAfter(after: boolean): void { useDirect.setState({ after }); show(false); }

export function apply(): void {
  const { steps, asked } = useDirect.getState(), on = steps.filter((x) => x.on);
  if (!on.length || !asked || saved() !== basis) return;
  const first = on[0].change.summary, label = on.length > 1 ? `${first} and ${on.length - 1} more` : first;
  useEditor.setState({ shown: null });
  // Undoing a lock is the person's own decision, which the server only accepts from a person.
  const ok = useProject.getState().edit(label, (d) => { for (const x of on) applyChange(d, x.change.patches); }, on.some((x) => /^Unlock/.test(x.change.summary)) ? 'user' : 'chat', { fixed: true });
  if (!ok) { show(false); return; }
  turn++; basis = null;
  useDirect.setState((s) => ({ ...IDLE, text: '', done: [{ request: asked, summary: on.map((x) => x.change.summary).join(', ') }, ...s.done].slice(0, 12) }));
  toast(`Applied “${label}”.`, 'ok', { action: { label: 'Undo', run: () => void useProject.getState().undo() } });
}
export function putAway(): void { turn++; basis = null; useDirect.setState(IDLE); unshow(); }

/** Keeps a suggestion honest while the project changes underneath it. Runs as long as the editor is open. */
export function watchDirect(): () => void {
  const off = [
    useProject.subscribe((s) => { const { asked, busy } = useDirect.getState(); if (asked !== null && basis && busy === null && s.payload && s.payload.project !== basis && s.saving === 'saved') { unshow(); void recheck(); } }),
    useEditor.subscribe((s) => { const d = useDirect.getState(); if (d.asked !== null && s.seqId !== d.seqId) putAway(); }),
  ];
  return () => { for (const f of off) f(); putAway(); useDirect.setState({ text: '', done: [] }); };
}

/** Requests that make sense for what is on this timeline, in its own words. */
export function examplesFor(p: Project, seqId: string): string[] {
  const s = p.sequences[seqId], out: string[] = [];
  if (!s) return out;
  const parts = [s, ...(s.openings?.variants.map((v) => p.sequences[v.sequenceId]).filter(Boolean) ?? [])], clips = parts.flatMap((x) => x.tracks.flatMap((t) => t.clips)), fps = fpsNumber(s.fps), seconds = s.duration / fps;
  const pay = p.cuts.find((c) => c.sequenceId === seqId)?.promise?.paidAtFrame ?? s.markers.find((m) => m.kind === 'payoff')?.frame;
  if (pay !== undefined) out.push(s.openings && seconds > 14 ? 'Put the payoff first and leave the next ten seconds alone' : 'Put the payoff first');
  const spoken = s.tracks.flatMap((t) => t.clips).flatMap((c) => {
    if (c.kind !== 'audio') return [];
    const t = Object.values(p.transcripts).find((x) => x.assetId === c.assetId), a = c.sourceIn, b = a + (c.duration / fps) * c.speed;
    return (t?.sentences ?? []).filter((x) => x.t0 >= a && x.t1 <= b).map((x) => ({ text: x.text, at: c.start + ((x.t0 - a) / c.speed) * fps }));
  }).sort((a, b) => a.at - b.at);
  const punch = pay !== undefined ? spoken.findLast((x) => x.at <= pay + 5) ?? spoken.at(-1) : spoken.at(-1), brief = (t: string) => t.replace(/[.!?]+$/, '');
  if (punch && spoken.length > 2) out.push(`Keep the pause before “${brief(punch.text).split(' ').slice(0, 5).join(' ')}”, lose the other dead air`);
  if (clips.some((c) => c.kind === 'capture')) out.push('Make the website feel more expensive without slowing it down');
  else if (clips.some((c) => c.kind === 'text')) out.push('Make it feel more like a documentary');
  const hook = clips.find((c) => c.kind === 'text' && (c.role === 'hook' || c.role === 'title')) ?? clips.find((c) => c.kind === 'text');
  if (hook?.kind === 'text' && hook.text.length < 40) out.push(`Change “${hook.text.replace(/\s+/g, ' ').trim()}” to “”`);
  if (clips.some((c) => c.kind === 'caption')) out.push('Make the captions bigger and turn the music down');
  const aim = [60, 45, 30, 20, 15, 10].find((n) => n < seconds - 1.5);
  if (aim && spoken.length) out.push(`Cut it to ${aim} seconds`);
  return out.slice(0, 6);
}
