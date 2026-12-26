/** What the editor is looking at. The project itself lives in state/project.ts; nothing here is saved with it. */
import { clipEnd, edit as makeChange, type Clip, type Project, type Sequence, type Track } from '@cut/core';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { useProject } from '../state/project.ts';
import { toast } from '../state/ui.ts';

export type Tool = 'select' | 'slip';
export type LeftPanel = 'transcript' | 'direct' | 'add' | 'comments' | 'versions';
export type RightPanel = 'inspector' | 'mixer';
export type ViewSize = 'fit' | 'phone' | number;
export type Overlay = 'none' | 'tiktok' | 'reels' | 'shorts' | 'title';
/** What fills the lower part of the window. */
export type Dock = 'cut' | 'curves' | 'nodes';
/** The picked keyframe, and any others of the same property picked with it. */
export interface KeyRef { clipId: string; path: string; f: number; more?: number[] }
export const keyFrames = (k: KeyRef): number[] => [k.f, ...(k.more ?? [])];
/** Pictures side by side instead of one: every opening of this cut, or this cut next to an earlier version. */
export type Compare = { kind: 'openings'; hear: string | null } | { kind: 'version'; id: string; label: string; project: Project; hear: string | null; /** The same moment of the same shot, or a fixed number of frames apart. */ pair: 'shot' | number };

export interface EditorState {
  seqId: string;
  /** Timelines this one was opened from, outermost first. */
  trail: string[];
  /** Where the next timeline opens. */
  enterAt: number;
  selection: string[];
  key: KeyRef | null;
  /** Shown instead of the saved project while something is being dragged. */
  draft: Project | null;
  /** A change on screen that has not been applied, such as a suggestion. Nothing can be edited until it is applied or put away. */
  shown: { project: Project; why: string; marks: { from: number; to: number; label: string }[] } | null;
  compare: Compare | null;
  /** The comment last gone to, marked on the timeline and in its list. */
  comment: string | null;
  /** Picked node of the effect graph, or a connection as `edge:<to>:<port>`. */
  node: string | null;
  dock: Dock;
  /** Why the change being dragged is not allowed right now. */
  refused: string | null;
  /** The timeline explains a refusal beside the pointer; everywhere else it appears over the picture. */
  onTimeline: boolean;
  range: { in: number | null; out: number | null };
  loop: boolean;
  tool: Tool; snapping: boolean; ripple: boolean; scrubAudio: boolean;
  /** Horizontal zoom in CSS pixels per frame, and the left edge of the timeline in frames. */
  scale: number; left: number;
  leftPanel: LeftPanel | null; rightPanel: RightPanel | null; timelineHeight: number;
  view: ViewSize; overlay: Overlay; scopes: boolean;
  /** Height of the audience graph above the tracks, which the window makes room for. */
  lane: number;
  crop: boolean;
  /** Waiting for a click on something in the picture that should be neutral. */
  pipette: ((r: number, g: number, b: number) => void) | null;
  help: boolean;
  set(change: Partial<EditorState>): void;
}

const KEEP = 'cut.editor';
type Kept = Pick<EditorState, 'loop' | 'snapping' | 'ripple' | 'scrubAudio' | 'leftPanel' | 'rightPanel' | 'timelineHeight' | 'view' | 'overlay' | 'scopes'>;
const FRESH: Kept = { loop: false, snapping: true, ripple: false, scrubAudio: true, leftPanel: 'transcript', rightPanel: 'inspector', timelineHeight: 340, view: 'fit', overlay: 'none', scopes: false };
const kept = (): Partial<Kept> => { try { return JSON.parse(localStorage.getItem(KEEP) ?? '{}') as Partial<Kept>; } catch { return {}; } };

export const useEditor = create<EditorState>((set, get) => ({
  seqId: '', trail: [], enterAt: 0, selection: [], key: null, draft: null, shown: null, compare: null, comment: null, node: null, dock: 'cut', refused: null, onTimeline: false, range: { in: null, out: null }, tool: 'select', scale: 3, left: 0, lane: 0, crop: false, pipette: null, help: false,
  ...FRESH, ...kept(),
  set(change) {
    set(change);
    const s = get(), next = Object.fromEntries(Object.keys(FRESH).map((k) => [k, s[k as keyof Kept]]));
    if (Object.keys(change).some((k) => k in FRESH)) try { localStorage.setItem(KEEP, JSON.stringify(next)); } catch { /* private window: the layout is not remembered */ }
  },
}));

/** Subscribes to some fields only. Scrolling and zooming change the store many times a second, and most of the interface does not care. */
export function useEd<K extends keyof EditorState>(...keys: K[]): Pick<EditorState, K> { return useEditor(useShallow((s) => Object.fromEntries(keys.map((k) => [k, s[k]])) as Pick<EditorState, K>)); }

/** The playhead. `settled` follows it only while nothing is playing, for parts that are too heavy to redraw every frame. */
export const useHead = create<{ frame: number; settled: number; rate: number }>(() => ({ frame: 0, settled: 0, rate: 0 }));

export const currentProject = (): Project | null => { const s = useEditor.getState(); return s.draft ?? s.shown?.project ?? useProject.getState().payload?.project ?? null; };
export function currentSequence(): Sequence | null { return currentProject()?.sequences[useEditor.getState().seqId] ?? null; }
export function useEdited(): Project | null {
  const saved = useProject((s) => s.payload?.project ?? null), draft = useEditor((s) => s.draft ?? s.shown?.project);
  return draft ?? saved;
}
export function useSequence(): Sequence | null { const p = useEdited(), id = useEditor((s) => s.seqId); return p?.sequences[id] ?? null; }

export interface Found { track: Track; clip: Clip }
export function selected(seq: Sequence | null, ids = useEditor.getState().selection): Found[] {
  if (!seq || !ids.length) return [];
  const want = new Set(ids);
  return seq.tracks.flatMap((track) => track.clips.filter((c) => want.has(c.id)).map((clip) => ({ track, clip })));
}
/** The one clip the panels talk about: the picked one, a picture before its sound. */
export function leadOf(seq: Sequence, ids: string[]): Found | null { const g = selected(seq, ids); return g.find((x) => 'transform' in x.clip) ?? g[0] ?? null; }
export const under = (seq: Sequence, frame: number): Found[] => seq.tracks.flatMap((track) => track.clips.filter((c) => frame >= c.start && frame < clipEnd(c)).map((clip) => ({ track, clip })));

// ───────────── changes ─────────────

type Recipe = (p: Project) => void;
let pending: Recipe | null = null;

/** Saves a change as one undo step. Refusals are explained in a toast by the project store. */
export function commit(label: string, recipe: Recipe): boolean {
  const { shown } = useEditor.getState();
  if (shown) { toast(shown.why, 'warn'); return false; }
  return useProject.getState().edit(label, recipe);
}

/**
 * Shows a change without saving it. Call it as often as the pointer moves, always with the whole change since the drag
 * began. A step that is not allowed keeps the last allowed one on screen.
 */
export function preview(recipe: Recipe): boolean {
  const base = useProject.getState().payload?.project;
  if (!base) return false;
  const { shown } = useEditor.getState();
  if (shown) { useEditor.setState({ refused: shown.why }); return false; }
  try {
    const { project } = makeChange(base, '', recipe);
    pending = recipe;
    useEditor.setState({ draft: project, refused: null });
    return true;
  } catch (e) {
    if (!(e instanceof Error)) throw e;
    useEditor.setState({ refused: e.message });
    return false;
  }
}
/** Ends a drag. Saves what is on screen, or explains why nothing could change. */
export function finishPreview(label: string): boolean {
  const recipe = pending, { refused, draft } = useEditor.getState();
  pending = null;
  let ok = false;
  // A drag that was refused from its first real step may still have been allowed at distance zero.
  if (recipe && draft && draft !== useProject.getState().payload?.project) ok = commit(label, recipe);
  else if (refused) toast(refused, 'warn');
  useEditor.setState({ draft: null, refused: null });
  return ok;
}
export function cancelPreview(): void { pending = null; useEditor.setState({ draft: null, refused: null }); }
