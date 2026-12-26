import { describe, expect, it } from 'vitest';
import { mapTime, type Rect, type Vec3 } from '@cut/core';
import { makeCamera, toScreen } from '@cut/renderer/scene3d/math.ts';
import { holdAll, poseAt, shoot, stand } from '../src/camera.ts';
import { rhythm } from '../src/film.ts';
import { filmLook } from '../src/looks.ts';
import { halves, linesFor, readMaterial, withRoom } from '../src/material.ts';
import { playSteps } from '../src/shots.ts';
import { makeProject } from './project.ts';

describe('camera', () => {
  const box: Vec3[] = [[-300, 200, 0], [420, 200, 0], [420, -180, 120], [-300, -180, 40]];
  it('holds everything it was asked to, with the room it was asked to leave', () => {
    for (const [aspect, yaw, pitch] of [[16 / 9, -34, 14], [9 / 16, 20, 5], [1, 0, 0]]) {
      const p = holdAll(box, { yaw, pitch }, aspect, 0.08), cam = makeCamera(stand({ at: p.at, see: p.see, yaw, pitch, fov: 30 }, aspect), p.at, 30, 0, 1000 * aspect, 1000, null, 0), s = box.map((q) => toScreen(cam, q));
      const x = s.map((q) => q[0] / aspect), y = s.map((q) => q[1]);
      expect(Math.min(...x, ...y)).toBeGreaterThan(75);
      expect(Math.max(...x, ...y)).toBeLessThan(925);
      expect(Math.max(Math.max(...x) - Math.min(...x), Math.max(...y) - Math.min(...y))).toBeGreaterThan(820);
    }
  });
  it('passes through poses without stopping and never overshoots', () => {
    const poses = [{ f: 0, at: [0, 0, 0] as Vec3, see: 800, yaw: -30 }, { f: 30, at: [0, 0, 0] as Vec3, see: 800, yaw: -10 }, { f: 60, at: [0, 0, 0] as Vec3, see: 800, yaw: 0 }], yaw = Array.from({ length: 61 }, (_, f) => poseAt(poses, f)[4]);
    for (let i = 1; i < yaw.length; i++) expect(yaw[i]).toBeGreaterThanOrEqual(yaw[i - 1] - 1e-9);
    expect(yaw[31] - yaw[29]).toBeGreaterThan(0.5);
    expect(yaw[1] - yaw[0]).toBeLessThan(0.2);
  });
  it('writes keys only for what moves', () => {
    const c = shoot([{ f: 0, at: [0, 0, 0], see: 800 }, { f: 40, at: [100, 0, 0], see: 800 }], 40, 16 / 9);
    expect(c.fov).toBe(30); expect(c.roll).toBe(0); expect(c.aperture).toBe(0);
    expect(typeof c.pos === 'object' && 'keys' in c.pos && c.pos.keys.length).toBe(21);
  });
});

describe('timing', () => {
  it('gives every step its time, slower first', () => {
    for (const [beats, least] of [[18, [1, 1, 1, 1, 2]], [9, [2, 2, 2, 3]], [5, [1, 1, 1, 1, 1]]] as [number, number[]][]) {
      const at = rhythm(beats, least);
      at.forEach((b, i) => expect((at[i + 1] ?? beats + 1) - b).toBeGreaterThanOrEqual(least[i]));
      expect(at[0]).toBeGreaterThanOrEqual(1);
    }
    expect(rhythm(18, [1, 1, 1, 1, 2]).at(-1)! + 2).toBeLessThanOrEqual(18);
  });
  it('plays each action exactly on its frame and waits in between', () => {
    const step = (t: number) => ({ id: `${t}`, t, settled: t + 0.6, rect: [0, 0, 1, 1] as Rect, name: '', kind: 'tap', said: '', strokes: [] }), map = playSteps([step(1), step(1.7)], [20, 80], 120, 30, 0.95, 0);
    expect(mapTime(map, 20)).toBeCloseTo(1, 6);
    expect(mapTime(map, 60)).toBeCloseTo(1.6, 1);
    expect(mapTime(map, 80)).toBeCloseTo(1.7, 6);
    expect(mapTime(map, 119)).toBeCloseTo(2.3, 1);
    for (let f = 1; f < 120; f++) expect(mapTime(map, f)).toBeGreaterThanOrEqual(mapTime(map, f - 1));
  });
});

describe('words', () => {
  it('come from what was seen, in the page’s own numbers', async () => {
    const { project } = await makeProject(), l = linesFor(readMaterial(project, true));
    expect(l.premise).toEqual(['Four guests.', 'Five dishes.']);
    expect(l.readout.map((r) => r.value)).toEqual(['4', '3', '2']);
    expect(l.turn).toBe('Then Dina.');
    expect(l.outcome).toBe('One dish suits all four.');
    expect(l.close).toBe('What can we all eat?');
  });
  it('say so when nothing is left', async () => {
    const { project } = await makeProject({ left: [5, 4, 2, 1, 0] }), l = linesFor(readMaterial(project, true));
    expect(l.outcome).toBe('Zero dishes suit all four.');
    expect(readMaterial(project, true).answers).toEqual([]);
  });
  it('leave out what the owner asked to avoid', async () => {
    const { project } = await makeProject();
    expect(linesFor(readMaterial(project, true), ['suits']).outcome).not.toContain('suits');
  });
  it('split a headline where it can be read in two parts', () => {
    expect(halves('Is the bigger pack actually cheaper?')).toEqual(['Is the bigger pack', 'actually cheaper?']);
    expect(halves('Short one here')).toEqual(['Short one here']);
  });
});

it('takes the brand kit where it can be read, and the page’s own colours otherwise', async () => {
  const { project } = await makeProject(), plain = filmLook(project), branded = filmLook({ ...project, brand: { name: 'Tablewise', colors: ['#ff8a5b'], fonts: ['Fraunces'], avoid: [] } });
  expect(plain.day).toBe(false);
  expect(branded.display.family).toBe('Fraunces');
  expect(branded.label2.color).toBe('#ff8a5b');
  expect(branded.lights.find((l) => l.type === 'rim')!.color).not.toBe(plain.lights.find((l) => l.type === 'rim')!.color);
  // A brand colour that disappears on the set is not used for type.
  expect(filmLook({ ...project, brand: { name: '', colors: ['#1a2a55'], fonts: [], avoid: [] } }).label2.color).not.toBe('#1a2a55');
});

it('cuts the panel out where nothing is cut through', () => {
  const w = 200, h = 200, data = new Uint8ClampedArray(w * h * 4).fill(255), ink = (y0: number, y1: number) => { for (let y = y0; y < y1; y++) for (let x = 60; x < 140; x++) data[(y * w + x) * 4] = 0; };
  ink(30, 40); // a line of text 14 px above the area
  const r = withRoom({ viewport: { width: w, height: h, dpr: 1, mobile: false } } as never, [50, 54, 100, 80], [{ data, width: w, height: h }]);
  expect(r[1]).toBeGreaterThan(40);
  expect(r[1]).toBeLessThan(48);
});
