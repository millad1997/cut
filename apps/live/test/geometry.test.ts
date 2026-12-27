import { describe, expect, it } from 'vitest';
import { alignedPose, contain, openPose, poseTransform, wayBetween, type Pose } from '../src/geometry.ts';
import { project } from '@cut/livekit/perspective.ts';

/** Where a point of the page lands on the stage. */
const land = (p: Pose, x: number, y: number) => { const a = (p.rotation * Math.PI) / 180, sx = x * p.scale, sy = y * p.scale; return [p.x + sx * Math.cos(a) - sy * Math.sin(a), p.y + sx * Math.sin(a) + sy * Math.cos(a)]; };
const video = { width: 1080, height: 1920 }, win = { width: 402, height: 874 };

describe('laying the live page over the film', () => {
  it('puts every corner of the camera view on the corner of its box', () => {
    const film = contain(video, { x: 0, y: 0, w: 1440, h: 766 }), k = film.w / 1080;
    const pose = alignedPose(film, video, { view: [0, 318, 402, 556], box: { cx: 540, cy: 1300, w: 992, h: 1372, rotation: 0, radius: 44 } }, win);
    const [x, y] = land(pose, 0, 318), [x1, y1] = land(pose, 402, 874);
    expect(x).toBeCloseTo(film.x + 44 * k, 1); expect(y).toBeCloseTo(film.y + 614 * k, 1);
    expect(x1).toBeCloseTo(film.x + 1036 * k, 1); expect(y1).toBeCloseTo(film.y + (614 + 992 * 556 / 402) * k, 1);
    expect(pose.clip).toEqual([318, 0, 0, 0]);
    expect(pose.radius * pose.scale).toBeCloseTo(44 * k, 6);
  });
  it('keeps the middle in place when the shot is turned', () => {
    const film = { x: 100, y: 20, w: 540, h: 960 }, pose = alignedPose(film, video, { view: [50, 100, 300, 400], box: { cx: 600, cy: 700, w: 600, h: 800, rotation: 12, radius: 0 } }, win);
    const [x, y] = land(pose, 200, 300);
    expect(x).toBeCloseTo(400, 6); expect(y).toBeCloseTo(370, 6);
  });
  it('never clips outwards when the camera looks past the page', () => {
    expect(alignedPose({ x: 0, y: 0, w: 1080, h: 1920 }, video, { view: [-50, -20, 502, 900], box: { cx: 540, cy: 960, w: 1080, h: 1920, rotation: 0, radius: 0 } }, win).clip).toEqual([0, 0, 0, 0]);
  });
  it('opens to whole pixels, inside the stage and never larger than life', () => {
    const p = openPose(win, { x: 6, y: 6, w: 378, h: 700 });
    expect(Number.isInteger(p.x) && Number.isInteger(p.y) && Math.abs(p.scale * win.width - Math.round(p.scale * win.width)) < 1e-9).toBe(true);
    expect(p.scale * win.height).toBeLessThanOrEqual(700);
    expect(openPose(win, { x: 0, y: 0, w: 3000, h: 3000 }).scale).toBe(1);
  });
  it('puts the page on the four corners a camera gave it, and moves it to its open place without bending it', () => {
    const film = { x: 100, y: 20, w: 540, h: 960 }, view = [0, 172, 402, 510] as [number, number, number, number], quad = [[64, 552], [1034, 537], [1008, 1729], [91, 1859]] as [[number, number], [number, number], [number, number], [number, number]];
    const from = alignedPose(film, video, { view, box: { cx: 549, cy: 1169, w: 948, h: 1250, rotation: 0, radius: 45 }, quad }, win), to = openPose(win, { x: 0, y: 0, w: 1440, h: 766 });
    for (const [i, [x, y]] of ([[0, 172], [402, 172], [402, 682], [0, 682]] as const).entries()) { const [X, Y] = project(from.matrix!, x, y); expect(X).toBeCloseTo(100 + quad[i][0] / 2, 6); expect(Y).toBeCloseTo(20 + quad[i][1] / 2, 6); }
    expect(poseTransform(from)).toMatch(/^matrix3d\((-?[\d.e-]+,){15}-?[\d.e-]+\)$/);
    const way = wayBetween(from, to, win, 10);
    expect(way).toHaveLength(11); expect(way[10]).toBe(to);
    // Just before it arrives, the top left corner is where the flat page will have it.
    const [x, y] = project(way[9].matrix!, way[9].clip[3], way[9].clip[0]), [x0, y0] = project(from.matrix!, 0, 172);
    expect(x).toBeCloseTo(x0 + (to.x - x0) * 0.9, 6); expect(y).toBeCloseTo(y0 + (to.y - y0) * 0.9, 6);
  });
});
