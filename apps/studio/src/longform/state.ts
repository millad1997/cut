/** Where the page is: which recording, which select, and the one player that everything on the page steers. */
import { longform, type Select } from '@cut/footage/long/model.ts';
import type { Asset, Project, Transcript } from '@cut/core';
import { create } from 'zustand';
import { useProject } from '../state/project.ts';

export type View = 'selects' | 'full' | 'angles' | 'story';
interface LongState {
  view: View; assetId: string | null;
  /** The select the keyboard acts on. */
  current: string | null;
  playing: boolean;
  /** Plays only this stretch when set. */
  span: [number, number] | null;
  /** Whole sentence index under the playhead, so lists only draw again when it changes. */
  sentence: number;
  set(patch: Partial<Pick<LongState, 'view' | 'assetId' | 'current'>>): void;
}
export const useLong = create<LongState>((set) => ({ view: 'selects', assetId: null, current: null, playing: false, span: null, sentence: -1, set: (patch) => set(patch) }));

// ───────────── the player ─────────────

let video: HTMLVideoElement | null = null, raf = 0, words: Transcript | null = null;
/** Stretches that are out of the master, skipped while it is played. */
let skip: [number, number][] = [];
const listeners = new Set<(t: number) => void>();
export const onTime = (fn: (t: number) => void): (() => void) => { listeners.add(fn); fn(video?.currentTime ?? 0); return () => { listeners.delete(fn); }; };
const tell = () => {
  const t = video?.currentTime ?? 0;
  for (const fn of listeners) fn(t);
  if (words) { let a = 0, z = words.sentences.length; while (a < z) { const m = (a + z) >> 1; if (words.sentences[m].t0 <= t + 0.05) a = m + 1; else z = m; } if (a - 1 !== useLong.getState().sentence) useLong.setState({ sentence: a - 1 }); }
};
const tick = () => {
  if (!video) return;
  const t = video.currentTime, { span } = useLong.getState(), gone = !span && skip.find(([a, b]) => t >= a - 0.01 && t < b - 0.03);
  if (gone) video.currentTime = gone[1];
  if (span && t >= span[1]) { video.pause(); useLong.setState({ span: null }); }
  tell();
  if (!video.paused) raf = requestAnimationFrame(tick);
};
export const player = {
  attach(el: HTMLVideoElement | null) {
    video = el;
    if (!el) return;
    el.onplay = () => { useLong.setState({ playing: true }); cancelAnimationFrame(raf); raf = requestAnimationFrame(tick); };
    el.onpause = () => { useLong.setState({ playing: false }); tell(); };
    el.onseeked = tell; el.onloadedmetadata = tell;
  },
  reads(t: Transcript | null) { words = t; tell(); },
  skips(list: [number, number][]) { skip = list; },
  get time() { return video?.currentTime ?? 0; },
  get seconds() { return video?.duration || 0; },
  seek(t: number, o: { keepSpan?: boolean } = {}) { if (!o.keepSpan) useLong.setState({ span: null }); if (video) { video.currentTime = Math.max(0, t); tell(); } },
  play(from?: number, to?: number) { if (!video) return; if (from !== undefined) { useLong.setState({ span: to === undefined ? null : [from, to] }); video.currentTime = from; } void video.play().catch(() => {}); },
  pause() { video?.pause(); },
  toggle() { if (!video) return; if (video.paused) void video.play().catch(() => {}); else video.pause(); },
};

// ───────────── reading the project ─────────────

export const recordings = (p: Project): Asset[] => Object.values(p.assets).filter((a) => a.origin === 'import' && a.kind !== 'image' && (a.audio || a.video));
export const talking = (p: Project): Asset[] => recordings(p).filter((a) => a.transcriptId && p.transcripts[a.transcriptId]?.words.length).sort((a, b) => (b.audio?.durationSec ?? 0) - (a.audio?.durationSec ?? 0));
export const transcriptOf = (p: Project, assetId: string | null): Transcript | null => { const t = assetId && p.assets[assetId]?.transcriptId; return t ? p.transcripts[t] ?? null : null; };
export const lengthOf = (a: Asset | undefined): number => a?.video?.durationSec ?? a?.audio?.durationSec ?? 0;
export const change = (label: string, recipe: (d: Project) => void): boolean => useProject.getState().edit(label, recipe);
/** Selects in the order they are worked through: as ranked. Turned down ones go last. */
export function inOrder(p: Project): Select[] { const l = longform(p).selects; return l ? [...l.items.filter((s) => s.status !== 'rejected'), ...l.items.filter((s) => s.status === 'rejected')] : []; }
export const stepSelect = (p: Project, dir: 1 | -1): Select | null => { const l = inOrder(p), i = l.findIndex((s) => s.id === useLong.getState().current); return l.length ? l[i < 0 ? 0 : Math.min(l.length - 1, Math.max(0, i + dir))] : null; };
