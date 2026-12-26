/**
 * The stand-in for a live demo: the capture itself, replayed one recorded action at a time by the viewer's own taps. It shows
 * only what was filmed, and it is always labelled as a recording.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { ActionStep, Capture } from '@cut/core';
import { startOf } from './checkpoint.ts';
import type { Guided, GuidedStep } from './manifest.ts';

const KIND: Partial<Record<ActionStep['type'], GuidedStep['kind']>> = { tap: 'tap', type: 'type', select: 'select', slide: 'slide', drag: 'slide', press: 'key', scrollTo: 'scroll', goto: 'tap', hover: 'tap' };
const TAIL = 1.4;

export interface GuidedPlan { start: number; end: number; exact: boolean; steps: GuidedStep[]; /** Capture frames in order, with the moment each appears. */ frames: { t: number; file: string; hash: string }[] }

/** What the viewer can redo from this moment on. When nothing follows, the recording starts over from its beginning. */
export function planGuided(c: Capture, t: number): GuidedPlan | null {
  if (!c.frames.length) return null;
  const from = (at: number) => c.script.flatMap((s): GuidedStep[] => {
    const kind = KIND[s.type], t0 = startOf(c, s.id);
    if (!kind || t0 === null || t0 < at - 0.002) return [];
    const e = c.events.find((x) => x.stepId === s.id && x.point) ?? c.events.find((x) => x.stepId === s.id && x.rect);
    const settle = c.events.findLast((x) => x.stepId === s.id && x.type === 'settle')?.t ?? c.events.findLast((x) => x.stepId === s.id)!.t + 0.4;
    const act = kind !== 'scroll';
    return [{ kind, label: s.label || s.type, rect: act ? e?.rect ?? null : null, point: act ? e?.point ?? null : null, from: t0, to: Math.max(settle, t0 + 0.05) }];
  });
  let start = Math.min(t, c.durationSec), steps = from(start);
  if (!steps.some((s) => s.rect || s.point)) { start = 0; steps = from(0); }
  if (!steps.some((s) => s.rect || s.point)) return null;
  const end = Math.min(c.durationSec, Math.max(...steps.map((s) => s.to)) + TAIL);
  const first = Math.max(0, c.frames.findLastIndex((f) => f.t <= start + 1e-4));
  const frames = c.frames.slice(first).filter((f, i) => i === 0 || f.t <= end).map((f, i) => ({ ...f, t: i === 0 ? start : f.t }));
  return { start, end, exact: Math.abs(start - t) < 0.01, steps, frames };
}

/** Writes the pictures, small enough to share, and returns the recording as the player reads it. `folder` is relative to `outDir`. */
export async function writeGuided(o: { capture: Capture; plan: GuidedPlan; window: { width: number; height: number }; scroll: number; projectDir: string; outDir: string; folder: string; signal?: AbortSignal; onProgress?(done: number, total: number): void }): Promise<Guided> {
  const { capture: c, plan } = o, density = Math.min(2, c.viewport.dpr), W = Math.round(o.window.width * density), H = Math.round(o.window.height * density);
  await mkdir(join(o.outDir, o.folder), { recursive: true });
  const unique = [...new Map(plan.frames.map((f) => [f.hash, f])).values()];
  for (const [i, f] of unique.entries()) {
    o.signal?.throwIfAborted();
    const pic = await loadImage(await readFile(join(o.projectDir, f.file))), k = pic.width / c.viewport.width, canvas = createCanvas(W, H), g = canvas.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(pic, 0, o.scroll * k, o.window.width * k, o.window.height * k, 0, 0, W, H);
    await writeFile(join(o.outDir, o.folder, `${f.hash}.webp`), await canvas.encode('webp', 88));
    o.onProgress?.(i + 1, unique.length);
  }
  const lift = <T extends number[] | null>(r: T): T => (r ? r.map((v, i) => (i === 1 ? v - o.scroll : v)) as T : r);
  return { window: o.window, exact: plan.exact, start: plan.start, end: plan.end, steps: plan.steps.map((s) => ({ ...s, rect: lift(s.rect), point: lift(s.point) })), states: plan.frames.map((f) => ({ t: f.t, src: `${o.folder}/${f.hash}.webp` })) };
}
