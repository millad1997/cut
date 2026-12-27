/** Keyboard control. The list below is what the shortcut sheet shows, so a key and its description cannot drift apart. */
import { fpsNumber } from '@cut/core';
import { isMac, mod } from '../lib/format.ts';
import * as cmd from './commands.ts';
import { player } from './engine/player.ts';
import { isWaitingForField, openTimeline } from './nav.ts';
import { currentSequence, under, useEditor, useHead, type Overlay } from './state.ts';
import { fitTimeline, zoomTo } from './timeline/Timeline.tsx';
import { toggleFullscreen } from './viewer/Viewer.tsx';

export interface Shortcut { group: string; keys: string; label: string; match(e: KeyboardEvent): boolean; run(e: KeyboardEvent): void }
const ed = () => useEditor.getState();
const plain = (e: KeyboardEvent) => !e.metaKey && !e.ctrlKey && !e.altKey;
const command = (e: KeyboardEvent) => (isMac ? e.metaKey : e.ctrlKey) && !e.altKey;
/** By physical position for J K L and friends, by letter otherwise, so other keyboard layouts keep working. */
const letter = (k: string, shift: boolean | null = false) => (e: KeyboardEvent) => plain(e) && e.key.toLowerCase() === k && (shift === null || e.shiftKey === shift);
const chord = (k: string, shift = false) => (e: KeyboardEvent) => command(e) && e.key.toLowerCase() === k && e.shiftKey === shift;
const named = (k: string, shift: boolean | null = false) => (e: KeyboardEvent) => plain(e) && e.key === k && (shift === null || e.shiftKey === shift);

const step = (by: number) => { const p = player(); p.pause(); p.seek(p.frame + by); };
/** Pressing again goes faster, as on an edit desk. */
const shuttle = (dir: 1 | -1) => { const r = player().rate, next = Math.sign(r) === dir ? Math.min(8, Math.abs(r) * 2) : 1; void player().play(next * dir); };
const oneSecond = () => { const s = currentSequence(); return s ? Math.round(fpsNumber(s.fps)) : 30; };
const GUIDES: Overlay[] = ['none', 'tiktok', 'reels', 'shorts', 'title'];

export const SHORTCUTS: Shortcut[] = [
  { group: 'Play', keys: 'Space', label: 'Play or pause', match: named(' '), run: () => player().toggle() },
  { group: 'Play', keys: 'J  K  L', label: 'Back, stop, forward. Press again to go faster', match: (e) => plain(e) && !e.shiftKey && /^[jkl]$/i.test(e.key), run: (e) => { const k = e.key.toLowerCase(); if (k === 'k') player().pause(); else shuttle(k === 'l' ? 1 : -1); } },
  { group: 'Play', keys: 'Shift+Space', label: 'Loop on or off', match: named(' ', true), run: () => ed().set({ loop: !ed().loop }) },
  { group: 'Play', keys: '←  →', label: 'One frame back or forward. With Shift, one second', match: (e) => plain(e) && (e.key === 'ArrowLeft' || e.key === 'ArrowRight'), run: (e) => step((e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? oneSecond() : 1)) },
  { group: 'Play', keys: '↑  ↓', label: 'Previous or next edit', match: (e) => plain(e) && (e.key === 'ArrowUp' || e.key === 'ArrowDown'), run: (e) => cmd.jumpToEdit(e.key === 'ArrowUp' ? -1 : 1) },
  { group: 'Play', keys: 'Home  End', label: 'Start or end', match: (e) => plain(e) && (e.key === 'Home' || e.key === 'End'), run: (e) => { player().pause(); player().seek(e.key === 'Home' ? 0 : Infinity); } },
  { group: 'Range', keys: 'I  O', label: 'Set in or out point', match: (e) => plain(e) && !e.shiftKey && /^[io]$/i.test(e.key), run: (e) => (e.key.toLowerCase() === 'i' ? cmd.setIn() : cmd.setOut()) },
  { group: 'Range', keys: '/', label: 'Range around the selection', match: named('/', null), run: cmd.rangeFromSelection },
  { group: 'Range', keys: 'Shift+X', label: 'Clear the range', match: letter('x', true), run: () => ed().set({ range: { in: null, out: null } }) },
  { group: 'Range', keys: 'Shift+Backspace in a range', label: 'Delete the range and close the gap, when nothing is selected', match: (e) => plain(e) && e.shiftKey && (e.key === 'Backspace' || e.key === 'Delete') && !ed().selection.length, run: cmd.deleteRange },
  { group: 'Cut', keys: `S or ${mod}B`, label: 'Split at the playhead. Shift+S splits every track', match: (e) => letter('s', null)(e) || chord('b')(e), run: (e) => cmd.splitAtPlayhead(e.shiftKey) },
  { group: 'Cut', keys: 'Q  W', label: 'Trim the start or end to the playhead', match: (e) => plain(e) && !e.shiftKey && /^[qw]$/i.test(e.key), run: (e) => cmd.trimToPlayhead(e.key.toLowerCase() === 'q' ? 'in' : 'out') },
  { group: 'Cut', keys: 'Delete', label: 'Delete. With Shift, also close the gap', match: (e) => plain(e) && (e.key === 'Backspace' || e.key === 'Delete'), run: (e) => cmd.deleteSelection(e.shiftKey || ed().ripple) },
  { group: 'Cut', keys: 'Alt+← →', label: 'Nudge clip or keyframe one frame. With Shift, ten', match: (e) => e.altKey && !e.metaKey && !e.ctrlKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight'), run: (e) => cmd.nudge((e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 10 : 1)) },
  { group: 'Cut', keys: 'B', label: 'Switch clip on or off', match: letter('b'), run: () => { const s = currentSequence(), ids = ed().selection, c = s?.tracks.flatMap((t) => t.clips).filter((x) => ids.includes(x.id)); if (c?.length) cmd.setEnabled(ids, !c.every((x) => x.enabled)); } },
  { group: 'Cut', keys: 'Alt while trimming', label: 'Trim picture or sound alone, for J and L cuts', match: () => false, run: () => undefined },
  { group: 'Cut', keys: 'Alt while dragging', label: 'Drag a copy', match: () => false, run: () => undefined },
  { group: 'Tools', keys: 'V  Y', label: 'Select tool, slip tool', match: (e) => plain(e) && !e.shiftKey && /^[vy]$/i.test(e.key), run: (e) => ed().set({ tool: e.key.toLowerCase() === 'v' ? 'select' : 'slip' }) },
  { group: 'Tools', keys: 'N', label: 'Snapping on or off', match: letter('n'), run: () => ed().set({ snapping: !ed().snapping }) },
  { group: 'Tools', keys: 'R', label: 'Ripple on or off', match: letter('r'), run: () => ed().set({ ripple: !ed().ripple }) },
  { group: 'Tools', keys: 'M', label: 'Add a marker', match: letter('m'), run: cmd.addMarker },
  { group: 'Tools', keys: 'C', label: 'Reframe the selected picture', match: letter('c'), run: () => ed().set({ crop: !ed().crop }) },
  { group: 'Select', keys: 'D', label: 'Select the clip under the playhead', match: letter('d'), run: () => { const s = currentSequence(); if (!s) return; const g = under(s, useHead.getState().frame).filter((x) => !x.track.locked), pick = g.findLast((x) => x.clip.kind === 'video' || x.clip.kind === 'capture') ?? g.at(-1); cmd.select(pick ? [pick.clip.id] : []); } },
  { group: 'Select', keys: 'Tab', label: 'Next clip, once the timeline has been clicked. With Shift, the one before', match: () => false, run: () => undefined },
  { group: 'Select', keys: `${mod}A`, label: 'Select everything', match: chord('a'), run: cmd.selectAll },
  { group: 'Select', keys: 'Esc', label: 'Cancel, clear the selection, or go back to the outer timeline', match: named('Escape', null), run: () => { const s = ed(); if (s.pipette) s.set({ pipette: null }); else if (s.crop) s.set({ crop: false }); else if (s.key) s.set({ key: null }); else if (s.selection.length) cmd.select([]); else if (s.trail.length) openTimeline(s.trail.at(-1)!); } },
  { group: 'Edit', keys: `${mod}C  ${mod}X  ${mod}V`, label: 'Copy, cut, paste at the playhead', match: (e) => command(e) && !e.shiftKey && /^[cxv]$/i.test(e.key), run: (e) => { const k = e.key.toLowerCase(); if (k === 'c') cmd.copySelection(); else if (k === 'x') cmd.cutSelection(); else cmd.paste(); } },
  { group: 'Edit', keys: `${mod}Z`, label: `Undo. ${isMac ? '⇧⌘Z' : 'Ctrl+Shift+Z'} redoes`, match: (e) => command(e) && e.key.toLowerCase() === 'z', run: (e) => (e.shiftKey ? cmd.redo() : cmd.undo()) },
  { group: 'View', keys: '+  −', label: 'Zoom the timeline around the playhead', match: (e) => plain(e) && ['+', '=', '-', '_'].includes(e.key), run: (e) => zoomTo(ed().scale * (e.key === '+' || e.key === '=' ? 1.5 : 1 / 1.5)) },
  { group: 'View', keys: 'Shift+Z', label: 'Show the whole cut', match: letter('z', true), run: fitTimeline },
  { group: 'View', keys: `${mod}scroll`, label: 'Zoom the timeline around the pointer', match: () => false, run: () => undefined },
  { group: 'View', keys: 'P', label: 'Phone size', match: letter('p'), run: () => ed().set({ view: ed().view === 'phone' ? 'fit' : 'phone' }) },
  { group: 'View', keys: 'G', label: 'Next guide: app overlays and safe areas', match: letter('g'), run: () => { const s = currentSequence(), list = s && s.height > s.width ? GUIDES : GUIDES.filter((g) => g === 'none' || g === 'title'); ed().set({ overlay: list[(list.indexOf(ed().overlay) + 1) % list.length] }); } },
  { group: 'View', keys: 'F', label: 'Full screen', match: letter('f'), run: toggleFullscreen },
  { group: 'View', keys: '?', label: 'This list', match: (e) => plain(e) && e.key === '?', run: () => ed().set({ help: !ed().help }) },
];

export function onKey(e: KeyboardEvent): void {
  const t = e.target as HTMLElement | null;
  if (e.defaultPrevented || e.isComposing || t?.closest?.('input:not([type=range]):not([readonly]), textarea, select, dialog, [popover], [contenteditable=true]')) return;
  // Space and Enter belong to a focused button; everything else still drives the timeline.
  if (e.key === ' ' && t?.closest?.('button, a, [role=switch]') && t.matches(':focus-visible')) return;
  if (isWaitingForField()) { e.preventDefault(); return; }
  const hit = SHORTCUTS.find((s) => s.match(e));
  if (!hit) return;
  e.preventDefault();
  hit.run(e);
}
