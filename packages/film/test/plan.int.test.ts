import { describe, expect, it } from 'vitest';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { clipEnd, openProject, type CutPlan, type Project, type Scene3DClip } from '@cut/core';
import { renderStill } from '@cut/export';
import { film } from '../src/index.ts';
import { makeProject, type Made } from './project.ts';

const merged = (m: Made, p: Pick<CutPlan, 'sequences' | 'assets'>): Project => openProject({ ...m.project, sequences: Object.fromEntries(p.sequences.map((s) => [s.id, s])), assets: Object.fromEntries(p.assets.map((a) => [a.id, a])) });
async function pixels(m: Made, p: Project, sequenceId: string, frame: number, width: number): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
  const i = await loadImage(await renderStill({ project: p, projectDir: m.dir, sequenceId, frame, width, format: 'png' })), c = createCanvas(i.width, i.height).getContext('2d');
  c.drawImage(i, 0, 0);
  return { data: c.getImageData(0, 0, i.width, i.height).data, width: i.width, height: i.height };
}
const scenes = (p: CutPlan): Scene3DClip[] => p.sequences[0].tracks.flatMap((t) => t.clips).filter((c): c is Scene3DClip => c.kind === 'scene3d').sort((a, b) => a.start - b.start);

describe('a launch film', () => {
  it('is a valid, gapless timeline whose turn falls on the beat where the music returns', async () => {
    const m = await makeProject(), p = await film.plan(m.ctx, { kind: 'launch', size: { width: 1920, height: 1080 }, targetSec: [20, 45] }), main = p.sequences[0], shots = scenes(p), sec = main.duration / 30;
    expect(sec).toBeGreaterThanOrEqual(20); expect(sec).toBeLessThanOrEqual(45);
    expect(shots.map((s) => s.name)).toEqual(['Signpost', 'Work', 'Lean in', 'Separate', 'Reveal']);
    expect(shots[0].start).toBe(0);
    for (let i = 1; i < shots.length; i++) expect(shots[i].start).toBeLessThanOrEqual(clipEnd(shots[i - 1]));
    expect(clipEnd(shots.at(-1)!)).toBe(main.duration);
    const bars = main.markers.filter((k) => k.label === 'Bar').map((k) => k.frame), pay = main.markers.find((k) => k.kind === 'payoff')!.frame;
    expect(Math.min(...bars.map((b) => Math.abs(b - pay)))).toBeLessThanOrEqual(8);
    expect(p.cut.warnings).toEqual([]);
    // Same project, same film.
    const again = await film.plan(m.ctx, { kind: 'launch', size: { width: 1920, height: 1080 }, targetSec: [20, 45] });
    expect(JSON.stringify(again.sequences)).toBe(JSON.stringify(p.sequences));
  }, 120_000);

  it('returns from the parts to the working screen, pixel for pixel', async () => {
    const m = await makeProject(), p = await film.plan(m.ctx, { kind: 'launch' }), project = merged(m, p), apart = scenes(p).find((s) => s.name === 'Separate')!, rest = clipEnd(apart) - 13;
    // Drawn so that one picture pixel is one output pixel, the panel must be the filmed frame itself.
    const shot = await pixels(m, project, p.sequences[0].id, rest, 1920), cam = apart.camera, end = <T,>(v: unknown): T => (typeof v === 'object' && v !== null && 'keys' in v ? (v as { keys: { v: T }[] }).keys.at(-1)!.v : (v as T));
    const pos = end<number[]>(cam.pos), unitsPerPixel = (2 * pos[2] * Math.tan((end<number>(cam.fov) * Math.PI) / 360)) / 1080, panel = apart.planes.find((q) => q.id === 'panel')!, width = Math.round((1920 * unitsPerPixel) * m.project.captures.cap.viewport.dpr);
    const sharp = await pixels(m, project, p.sequences[0].id, rest, width), frame = await loadImage(`${m.dir}/${m.project.captures.cap.frames.at(-1)!.file}`), c = createCanvas(frame.width, frame.height).getContext('2d');
    c.drawImage(frame, 0, 0);
    const [pw, ph] = [panel.size[0] * 2, panel.size[1] * 2], source = c.getImageData(0, 0, frame.width, frame.height), x0 = (sharp.width - pw) / 2, y0 = (sharp.height - ph) / 2, at = (d: Uint8ClampedArray, w: number, x: number, y: number) => [0, 1, 2].map((k) => d[(y * w + x) * 4 + k]);
    // Where the panel was cut from the page.
    const view = (project.sequences[(panel.source as { sequenceId: string }).sequenceId].tracks[0].clips[0] as unknown as { view: number[] }).view, ox = view[0] * 2 - pw / 2, oy = view[1] * 2 - ph / 2;
    let worst = 0, seen = 0;
    for (let y = 60; y < ph - 60; y += 3) for (let x = 60; x < pw - 60; x += 3) { const a = at(sharp.data, sharp.width, Math.round(x0) + x, Math.round(y0) + y), b = at(source.data, frame.width, Math.round(ox) + x, Math.round(oy) + y); worst = Math.max(worst, ...a.map((v, i) => Math.abs(v - b[i]))); seen++; }
    expect(seen).toBeGreaterThan(20_000);
    expect(Math.abs(width - Math.round(width))).toBeLessThan(1);
    // The width is rounded to whole pixels, which can shift a sample by a hair; flat areas and edges alike stay within a few levels.
    expect(worst).toBeLessThanOrEqual(6);
    expect(shot.width).toBe(1920);
  }, 120_000);
});

it('makes a loop whose end is its beginning', async () => {
  const m = await makeProject(), p = await film.plan(m.ctx, { kind: 'hero-loop' }), s = scenes(p)[0], sec = p.sequences[0].duration / 30;
  expect(sec).toBeGreaterThanOrEqual(6); expect(sec).toBeLessThanOrEqual(10);
  const animated = [s.camera.pos, s.camera.target, ...s.planes.map((q) => q.pos)].filter((v): v is { keys: { f: number; v: [number, number, number] }[] } => typeof v === 'object' && 'keys' in v);
  expect(animated.length).toBeGreaterThan(3);
  for (const a of animated) { expect(a.keys[0].f).toBe(0); expect(a.keys.at(-1)!.f).toBe(p.sequences[0].duration); a.keys[0].v.forEach((v, i) => expect(a.keys.at(-1)!.v[i]).toBeCloseTo(v, 1)); }
  const bed = p.sequences[0].tracks.flatMap((t) => t.clips).find((c) => c.kind === 'synth' && c.generator === 'bed')!;
  expect(bed.duration).toBe(p.sequences[0].duration);
}, 60_000);

it('makes shorter films, other shapes and stills without anything falling out of the frame', async () => {
  const m = await makeProject({ left: [5, 4, 2, 1, 0] }), teaser = await film.plan(m.ctx, { kind: 'teaser', size: { width: 1080, height: 1920 } });
  expect(teaser.sequences[0].duration / 30).toBeLessThanOrEqual(18);
  const { stills, sequences, assets, warnings } = await film.thumbnails(m.ctx, { sizes: [{ width: 1080, height: 1080 }] }), project = merged(m, { sequences, assets });
  expect(warnings).toEqual([]);
  expect(stills.map((s) => s.label)).toEqual(['The page apart', 'The device', 'The answer']);
  for (const s of stills) { const px = await pixels(m, project, s.sequenceId, s.frame, 270); expect(new Set(Array.from({ length: 400 }, (_, i) => px.data[i * 727 * 4])).size).toBeGreaterThan(10); }
}, 120_000);
