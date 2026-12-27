/** Reads a finished timeline back: when each press is seen, heard and answered by the page. What the notes claim comes from here. */
import { clipEnd, type Capture, type CaptureClip, type Sequence } from '@cut/core';
import { extendedFrame } from '@cut/renderer/pointer.ts';

/** Frames of the timeline. `heard` and `answered` are null when there is no sound, or the page has no visible answer in that shot. */
export interface Press { stepId: string; name: string; seen: number; heard: number | null; answered: number | null }
/** The film calls a press "Tap Sam" and its sound is named after the control: "click: Sam". */
const names = (label: string, control: string): boolean => label === control || label.endsWith(` ${control}`) || label.includes(` ${control} `) || label.startsWith(`${control} `);
const FINGER = new Set(['tap', 'type', 'select', 'slide']);
export function pressesIn(s: Sequence, captures: Record<string, Capture>): Press[] {
  const clips = s.tracks.filter((t) => !t.hidden).flatMap((t) => t.clips), sounds = clips.filter((c) => c.kind === 'synth' && c.bus === 'sfx'), out: Press[] = [];
  for (const c of clips.filter((x): x is CaptureClip => x.kind === 'capture' && x.pointer.style !== 'none').sort((x, y) => x.start - y.start)) for (const e of captures[c.captureId]?.events ?? []) {
    if (!e.point || !FINGER.has(e.type) || !e.stepId) continue;
    const f = extendedFrame(c.timeMap, e.t), at = f === null ? -1 : c.start + Math.round(f);
    if (f === null || f < 0 || at >= clipEnd(c) || out.some((p) => p.stepId === e.stepId && Math.abs(p.seen - at) < 3)) continue;
    // The page has answered when its picture is another one than at the moment of the press.
    const { frames } = captures[c.captureId], before = frames.findLast((x) => x.t <= e.t + 1e-3), change = frames.find((x) => x.t > e.t + 1e-3 && x.file !== before?.file), g = change ? extendedFrame(c.timeMap, change.t) : null, own = sounds.filter((x) => names(e.label ?? '', x.name.slice(x.name.indexOf(': ') + 2))).sort((a, b) => Math.abs(a.start - at) - Math.abs(b.start - at))[0];
    out.push({ stepId: e.stepId, name: e.label ?? '', seen: at, heard: own ? own.start : null, answered: g === null || g >= c.duration ? null : c.start + Math.round(g) });
  }
  return out;
}
/** A press that is seen at another moment than it is heard, or that the page seems to ignore. */
export function outOfStep(presses: Press[], fps = 30): string[] {
  return presses.flatMap((p) => {
    const late = (p.heard ?? p.seen) - p.seen, slow = p.answered === null ? 0 : p.answered - p.seen;
    return p.heard === null ? [`The press on “${p.name}” makes no sound.`] : Math.abs(late) > 2 ? [`The press on “${p.name}” is seen ${(Math.abs(late) / fps).toFixed(1)} s ${late > 0 ? 'before' : 'after'} it is heard. Make this cut again.`] : slow > fps * 0.6 ? [`The page answers the press on “${p.name}” only ${(slow / fps).toFixed(1)} s later.`] : [];
  });
}
