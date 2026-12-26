import { describe, expect, it } from 'vitest';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { clipEnd, openProject, type CutPlan, type Project, type Scene3DClip } from '@cut/core';
import { renderStill } from '@cut/export';
import { ffmpeg, importAsset } from '@cut/media';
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
    expect(shots.map((s) => s.name)).toEqual(['Signpost', 'Close pass', 'Work', 'Lean in', 'Separate', 'Reveal']);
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
    const end = <T,>(v: unknown): T => (typeof v === 'object' && v !== null && !Array.isArray(v) && 'keys' in v ? (v as { keys: { v: T }[] }).keys.at(-1)!.v : (v as T)), cam = apart.camera, pos = end<number[]>(cam.pos);
    // Drawn so that one picture pixel is one output pixel, the panel must be the filmed frame itself.
    const seen = 2 * pos[2] * Math.tan((end<number>(cam.fov) * Math.PI) / 360) * (16 / 9), width = Math.round(seen) * 2, panel = apart.planes.find((q) => q.id === 'panel')!, sharp = await pixels(m, project, p.sequences[0].id, rest, width);
    expect(seen).toBeCloseTo(Math.round(seen), 3);
    const frame = await loadImage(`${m.dir}/${m.project.captures.cap.frames.at(-1)!.file}`), c = createCanvas(frame.width, frame.height).getContext('2d');
    c.drawImage(frame, 0, 0);
    // Where on the page the panel was cut out.
    const { view } = project.sequences[(panel.source as { sequenceId: string }).sequenceId].tracks[0].clips[0] as unknown as { view: number[] }, [pw, ph] = [panel.size[0] * 2, panel.size[1] * 2], source = c.getImageData(view[0] * 2 - pw / 2, view[1] * 2 - ph / 2, pw, ph).data, x0 = (sharp.width - pw) / 2, y0 = (sharp.height - ph) / 2;
    let differ = 0;
    for (let y = 40; y < ph - 40; y++) for (let x = 0; x < pw; x++) for (let k = 0; k < 3; k++) if (sharp.data[((y + y0) * sharp.width + x + x0) * 4 + k] !== source[(y * pw + x) * 4 + k]) differ++;
    expect(differ).toBe(0);
  }, 120_000);
});

it('opens on the owner’s footage when somebody in it names the situation', async () => {
  const m = await makeProject(), file = `${m.dir}/person.mp4`;
  await ffmpeg(['-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=6', '-pix_fmt', 'yuv420p', '-shortest', file]);
  const asset = await importAsset(file);
  m.project.assets[asset.id] = asset;
  m.project.evidence.said = { id: 'said', studio: 'footage', kind: 'speech', roles: ['problem'], claim: 'Somebody says dinner is hard to agree on.', basis: 'quoted', source: { assetId: asset.id, t0: 1, t1: 4.2, quote: 'We can never agree on dinner.' }, strength: 0.9, context: [], data: {} };
  const p = await film.plan(m.ctx, { kind: 'launch' }), shots = scenes(p), voice = p.sequences[0].tracks.flatMap((t) => t.clips).find((c) => c.kind === 'audio');
  expect(shots[0].name).toBe('Aside');
  expect(shots[0].duration / 30).toBeGreaterThanOrEqual(3.2);
  expect(voice).toMatchObject({ assetId: asset.id, sourceIn: 1, bus: 'voice' });
  expect(p.assets.some((a) => a.id === asset.id)).toBe(false); // Already in the project.
  expect(p.cut.warnings).toEqual([]);
  const px = await pixels(m, openProject({ ...merged(m, p), assets: { ...m.project.assets, ...Object.fromEntries(p.assets.map((a) => [a.id, a])) } }), p.sequences[0].id, 60, 480);
  expect(new Set(Array.from({ length: 600 }, (_, i) => px.data[i * 211 * 4])).size).toBeGreaterThan(20);
}, 120_000);

it('makes a loop whose end is its beginning', async () => {
  const m = await makeProject(), p = await film.plan(m.ctx, { kind: 'hero-loop' }), s = scenes(p)[0], sec = p.sequences[0].duration / 30;
  expect(sec).toBeGreaterThanOrEqual(6); expect(sec).toBeLessThanOrEqual(10);
  const animated = [s.camera.pos, s.camera.target, ...s.planes.map((q) => q.pos)].filter((v): v is { keys: { f: number; v: [number, number, number] }[] } => !Array.isArray(v) && typeof v === 'object' && 'keys' in v);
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
