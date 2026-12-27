import { describe, expect, it } from 'vitest';
import { evalKeys, type Vec3 } from '@cut/core';
import { legibility, moveSize, planCamera, project, viewFor, viewsFor } from '../src/framing.ts';

const page = { width: 390, height: 844 };
const inside = (v: Vec3, box: [number, number]) => { const h = (v[2] * box[1]) / box[0]; return v[0] - v[2] / 2 >= -0.01 && v[0] + v[2] / 2 <= page.width + 0.01 && v[1] - h / 2 >= -0.01 && v[1] + h / 2 <= page.height + 0.01; };

describe('viewFor', () => {
  it('shows all of a wide target and stays on the page', () => {
    const box: [number, number] = [1000, 1390], v = viewFor([14, 543, 362, 124], box, { page });
    expect(v[2]).toBeLessThanOrEqual(390);
    expect(inside(v, box)).toBe(true);
    const r = project([14, 543, 362, 124], v, [0, 0, ...box]);
    expect(r[0]).toBeGreaterThanOrEqual(0); expect(r[0] + r[2]).toBeLessThanOrEqual(1000);
  });
  it('puts the target in the middle of the clear part of the box', () => {
    const v = viewFor([100, 400, 80, 40], [1080, 1920], { stage: [0, 200, 1080, 900], pad: 40, minWidth: 0 });
    const r = project([100, 400, 80, 40], v, [0, 0, 1080, 1920]);
    expect(r[1] + r[3] / 2).toBeCloseTo(650, 0); expect(r[0] + r[2] / 2).toBeCloseTo(540, 0);
  });
  it('accepts several targets', () => { const v = viewFor([[0, 0, 100, 50], [200, 300, 100, 50]], [1000, 1000], { pad: 0 }); expect(v).toEqual([150, 175, 350]); });
});

describe('reading', () => {
  it('knows when page text is too small for a phone', () => {
    expect(legibility(16, [195, 400, 390], 1080).px).toBeCloseTo(44.3, 1);
    expect(legibility(14, [600, 400, 1280], 1080).ok).toBe(false);
  });
  it('splits a wide table into views that can each be read', () => {
    const cols = Array.from({ length: 8 }, (_, i): [number, number, number, number] => [i * 150, 200, 140, 60]);
    const views = viewsFor(cols, [1000, 1200], { textPx: 14 });
    expect(views.length).toBeGreaterThan(1);
    for (const v of views) expect(legibility(14, v, 1000).ok).toBe(true);
  });
});

describe('planCamera', () => {
  const wide: Vec3 = [195, 422, 390], tight: Vec3 = [195, 600, 200];
  const at = (keys: ReturnType<typeof planCamera>, t: number) => evalKeys(keys.map((k) => ({ f: k.t * 30, v: k.view, ease: k.ease })), t * 30, 30);
  it('is still before the next thing has to be read, and while the last one is', () => {
    const keys = planCamera([{ view: wide, at: 0, hold: 1 }, { view: tight, at: 3 }]);
    expect(at(keys, 1)).toEqual(wide); expect(at(keys, 2.9)).toEqual(tight);
    expect(at(keys, 2.4)[2]).toBeGreaterThan(200); expect(at(keys, 2.4)[2]).toBeLessThan(390);
  });
  it('cuts when there is no time to move well', () => {
    const keys = planCamera([{ view: wide, at: 0, hold: 1 }, { view: tight, at: 1.2 }]);
    for (let t = 0; t < 2; t += 1 / 30) expect([390, 200]).toContain(at(keys, t)[2]);
    expect(at(keys, 1.2)).toEqual(tight);
  });
  it('takes longer over bigger moves', () => {
    const span = (to: Vec3) => { const k = planCamera([{ view: wide, at: 0 }, { view: to, at: 8 }]); return k[2].t - k[1].t; };
    expect(moveSize(wide, tight)).toBeGreaterThan(moveSize(wide, [195, 430, 380]));
    expect(span(tight)).toBeGreaterThan(span([195, 430, 380]));
  });
});
