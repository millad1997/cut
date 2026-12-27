import { createCanvas } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import type { Project, Scene3DClip, Vec3 } from '@cut/core';
import { nodeHost } from '../src/node.ts';
import { sceneQuality } from '../src/scene3d.ts';
import { makeCamera, planeFrame, planeMap, toScreen, at3 } from '../src/scene3d/math.ts';
import { paintOrder } from '../src/scene3d/order.ts';
import type { FrameRequest } from '../src/index.ts';
import { close, draw, type Shot } from './draw.ts';
import { capture, clip, PAGE, picture, project, sequence, testHost } from './scene.ts';

const W = 960, H = 540;
/** Distance at which one world unit is one pixel. */
const unitDistance = (h: number, fov: number) => h / 2 / Math.tan((fov * Math.PI) / 360);
type SceneInput = Partial<Omit<Scene3DClip, 'planes' | 'camera'>> & { planes: object[]; camera?: object; box?: [number, number] };
function scene(o: SceneInput, p: Project = project()): Project {
  const box = o.box ?? [W, H];
  sequence(p, [[clip('scene3d', 's', { camera: { pos: [0, 0, unitDistance(box[1], 30)], target: [0, 0, 0], fov: 30 }, background: '#101820', ...o, box, transform: { x: box[0] / 2, y: box[1] / 2, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 } })]], { width: box[0], height: box[1], background: '#000000' });
  return p;
}
const LIGHTS: Scene3DClip['lights'] = [{ type: 'ambient', color: '#ffffff', intensity: 0.5 }, { type: 'key', pos: [-700, 900, 900], color: '#ffe9c9', intensity: 0.9 }, { type: 'rim', pos: [800, 500, -900], color: '#c9e4ff', intensity: 0.6 }];
const solid = (id: string, color: string, size: [number, number], pos: Vec3, o = {}) => ({ id, source: { type: 'solid', color }, size, pos, ...o });
const page = (o = {}) => ({ id: 'page', source: { type: 'capture', captureId: 'cap1', timeMap: [{ f: 0, s: 0 }, { f: 100, s: 0 }] }, size: [PAGE.w, PAGE.h], pos: [0, 0, 0], ...o });

describe('a page at rest', () => {
  const source = (picture({ type: 'capture', captureId: 'cap1', frame: 0 }) as unknown as ReturnType<typeof createCanvas>).getContext('2d').getImageData(0, 0, PAGE.w * PAGE.dpr, PAGE.h * PAGE.dpr).data;
  const box: [number, number] = [PAGE.w * PAGE.dpr, PAGE.h * PAGE.dpr];
  // One picture pixel per output pixel, with lamps, a floor, focus blur and motion blur all switched on.
  const everything = { box, lights: LIGHTS, floor: { y: -2000, reflect: 0.4, fade: 400 }, camera: { pos: [0, 0, unitDistance(box[1], 30)], target: [0, 0, 0], fov: 30, aperture: 60, motionBlur: { samples: 8, shutter: 0.5 } } };

  it('is the captured picture, byte for byte', () => {
    const s = draw(scene({ ...everything, planes: [page({ size: box })] }), 0);
    let wrong = 0;
    for (let i = 0; i < source.length; i++) if (s.data[i] !== source[i]) wrong++;
    expect(wrong).toBe(0);
  });
  it('is the exact average of 2 × 2 picture pixels at half size', () => {
    const half: [number, number] = [box[0] / 2, box[1] / 2], s = draw(scene({ ...everything, box: half, camera: { pos: [0, 0, unitDistance(half[1], 30)], target: [0, 0, 0], fov: 30 }, planes: [page({ size: half })] }), 0);
    let worst = 0;
    for (let y = 0; y < half[1]; y += 3) for (let x = 0; x < half[0]; x++) for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) sum += source[((y * 2 + dy) * box[0] + x * 2 + dx) * 4 + c];
      worst = Math.max(worst, Math.abs(s.data[(y * half[0] + x) * 4 + c] - sum / 4));
    }
    expect(worst).toBeLessThanOrEqual(1);
  });
  it('comes back exactly after its parts have been apart', () => {
    const at = (f: number) => draw(scene({ lights: LIGHTS, camera: { pos: { keys: [{ f: 0, v: [0, 0, 1007.7] }, { f: 20, v: [-500, 260, 900], ease: 'inOut' }, { f: 40, v: [0, 0, 1007.7] }] }, target: [0, 0, 0], fov: 30 }, planes: [page({ size: [250, 541] }), solid('a', '#ffb238', [120, 60], { keys: [{ f: 0, v: [0, 40, 0] }, { f: 20, v: [0, 40, 90] }, { f: 40, v: [0, 40, 0] }] } as never)] }), f).data;
    const before = at(0), apart = at(20), after = at(40);
    expect(Buffer.from(after).equals(Buffer.from(before))).toBe(true);
    expect(Buffer.from(apart).equals(Buffer.from(before))).toBe(false);
  });
});

describe('the camera', () => {
  it('puts corners where a pinhole camera would', () => {
    const cam = makeCamera([-400, 300, 900], [0, 0, 0], 35, 0, W, H, null, 0), f = planeFrame([0, 0, 0], [0, 25, 0], 400, 240), m = planeMap(cam, f)!;
    for (const [x, y] of [[0, 0], [400, 0], [400, 240], [130, 77]]) {
      const [sx, sy, z] = toScreen(cam, at3(f, x, y)), iz = m.zx * sx + m.zy * sy + m.z0;
      expect(1 / iz).toBeCloseTo(z, 6);
      expect(m.au + (m.ux * sx + m.uy * sy + m.u0) / iz).toBeCloseTo(x, 6);
      expect(m.av + (m.vx * sx + m.vy * sy + m.v0) / iz).toBeCloseTo(y, 6);
    }
  });
  it('turns planes the way the schema says: +y takes the right edge away, +x brings the top closer', () => {
    const yaw = planeFrame([0, 0, 0], [0, 30, 0], 100, 100), pitch = planeFrame([0, 0, 0], [30, 0, 0], 100, 100);
    expect(at3(yaw, 100, 50)[2]).toBeLessThan(-20);
    expect(at3(pitch, 50, 0)[2]).toBeGreaterThan(20);
  });
  it('cuts off what is behind it instead of folding it over', () => {
    const s = draw(scene({ planes: [solid('floor', '#ff0000', [4000, 4000], [0, -120, 0], { rot: [-90, 0, 0] })], camera: { pos: [0, 0, 400], target: [0, 0, 0], fov: 50 } }), 0);
    expect(close(s.at(W / 2, H - 5), [255, 0, 0, 255], 2)).toBe(true);
    expect(close(s.at(W / 2, 20), [16, 24, 32, 255], 2)).toBe(true);
  });
});

describe('overlap', () => {
  const card = solid('card', '#ffb238', [200, 120], [0, 0, 120]), wall = solid('wall', '#2f8f6b', [700, 420], [180, 0, 0]);
  it('does not depend on the order in which surfaces are listed', () => {
    const camera = { pos: [-900, 200, 700], target: [0, 0, 0], fov: 40 }, a = draw(scene({ planes: [card, wall], camera }), 0), b = draw(scene({ planes: [wall, card], camera }), 0);
    expect(Buffer.from(a.data).equals(Buffer.from(b.data))).toBe(true);
  });
  it('keeps the listed order within one plane', () => {
    const over = solid('over', '#ffffff', [100, 60], [0, 0, 0]), under = solid('under', '#000000', [300, 200], [0, 0, 0]);
    expect(close(draw(scene({ planes: [under, over] }), 0).at(W / 2, H / 2), [255, 255, 255, 255])).toBe(true);
    expect(close(draw(scene({ planes: [over, under] }), 0).at(W / 2, H / 2), [0, 0, 0, 255])).toBe(true);
  });
  it('divides surfaces that cut through each other', () => {
    const cam = makeCamera([0, 0, 1000], [0, 0, 0], 35, 0, W, H, null, 0);
    const parts = paintOrder(cam, [{ item: 'a', frame: planeFrame([0, 0, 0], [0, 40, 0], 300, 200), whole: false }, { item: 'b', frame: planeFrame([0, 0, 0], [0, -40, 0], 300, 200), whole: false }]);
    expect(parts.length).toBe(3);
    const s = draw(scene({ planes: [solid('a', '#ff0000', [400, 240], [0, 0, 0], { rot: [0, 40, 0] }), solid('b', '#0000ff', [400, 240], [0, 0, 0], { rot: [0, -40, 0] })] }), 0);
    // a goes away on the right, b on the left: each is in front on its near side.
    expect(close(s.at(W / 2 - 60, H / 2), [255, 0, 0, 255], 2)).toBe(true);
    expect(close(s.at(W / 2 + 60, H / 2), [0, 0, 255, 255], 2)).toBe(true);
  });
});

describe('light', () => {
  const lum = (s: Shot, x: number, y: number) => s.at(x, y).slice(0, 3).reduce((a, b) => a + b, 0) / 3;
  const lifted = (z: number) => draw(scene({ lights: LIGHTS, planes: [solid('sheet', '#ffffff', [900, 500], [0, 0, 0]), solid('card', '#ffffff', [300, 160], [0, 0, z])] }), 0);
  it('gives a card a shadow that fades and spreads as it rises', () => {
    const flat = lifted(0), low = lifted(20), high = lifted(160), row = (s: Shot) => Array.from({ length: 300 }, (_, i) => lum(s, 480 + i, H / 2 + 60));
    expect(Math.min(...row(flat))).toBe(255);
    // The key lamp stands top left, so the shadow falls to the lower right.
    const dark = (s: Shot) => row(s).filter((v) => v < 250).length;
    expect(dark(low)).toBeGreaterThan(4);
    expect(dark(high)).toBeGreaterThan(dark(low));
    expect(Math.min(...row(high).slice(170))).toBeGreaterThan(Math.min(...row(low).slice(150, 175)) - 60);
  });
  it('dims a surface as it turns away and leaves a facing one alone', () => {
    const turned = (deg: number) => lum(draw(scene({ lights: LIGHTS, planes: [solid('a', '#cccccc', [500, 300], [0, 0, 0], { rot: [0, deg, 0] })] }), 0), W / 2, H / 2);
    expect(turned(0)).toBe(204);
    expect(turned(55)).toBeLessThan(200);
  });
  it('shows a fading mirror image in the floor', () => {
    const base = { planes: [solid('a', '#ffffff', [300, 200], [0, 100, 0])], camera: { pos: [0, 160, 1100], target: [0, 40, 0], fov: 35 }, lights: LIGHTS };
    const without = draw(scene({ ...base, floor: { y: 0, reflect: 0, fade: 200, color: '#203040' } }), 0), wet = draw(scene({ ...base, floor: { y: 0, reflect: 0.6, fade: 200, color: '#203040' } }), 0);
    expect(lum(wet, W / 2, 345)).toBeGreaterThan(lum(without, W / 2, 345) + 25);
    expect(lum(wet, W / 2, 345) - lum(without, W / 2, 345)).toBeGreaterThan(lum(wet, W / 2, 400) - lum(without, W / 2, 400) + 10);
  });
});

describe('lens and shutter', () => {
  const edge = (s: Shot, y = H / 2) => { let n = 0; for (let x = 0; x < W; x++) { const v = s.at(x, y)[0]; if (v > 24 && v < 250) n++; } return n; };
  it('softens what is out of focus and nothing else', () => {
    const at = (focus: number) => edge(draw(scene({ planes: [solid('a', '#ffffff', [400, 240], [0, 0, 0])], camera: { pos: [0, 0, 1000], target: [0, 0, 0], fov: 30, focus, aperture: 50 } }), 0));
    expect(at(1000)).toBeLessThanOrEqual(2);
    expect(at(600)).toBeGreaterThan(12);
  });
  it('smears movement over the time the shutter is open', () => {
    const run = (samples: number) => edge(draw(scene({ planes: [solid('a', '#ffffff', [300, 240], { keys: [{ f: 0, v: [-200, 0, 0], ease: 'linear' }, { f: 10, v: [200, 0, 0] }] } as never)], camera: { pos: [0, 0, unitDistance(H, 30)], target: [0, 0, 0], fov: 30, motionBlur: { samples, shutter: 0.5 } } }), 5));
    expect(run(1)).toBeLessThanOrEqual(2);
    // 40 units per frame at half a frame of exposure: about 20 pixels at each side.
    expect(run(16)).toBeGreaterThan(30);
    expect(run(16)).toBeLessThan(50);
  });
});

it('draws every source and device, and keeps the background clear when none is set', () => {
  const p = project();
  sequence(p, [[clip('texture', 'bg', { texture: 'solid', colors: ['#ff00ff'], box: [400, 200], transform: { x: 200, y: 100 } })]], { id: 'inner', width: 400, height: 200 });
  const s = draw(scene({ background: undefined, lights: LIGHTS, floor: { y: -230, reflect: 0.3, fade: 200 }, planes: [
    page({ size: [130, 281], pos: [-350, 0, 0], device: 'phone' }), { ...page({ device: 'laptop', size: [260, 160], pos: [-80, 40, 0], rot: [-15, 0, 0] }) }, { id: 'n', source: { type: 'sequence', sequenceId: 'inner' }, size: [200, 100], pos: [180, 60, 0], device: 'browser' },
    { id: 'i', source: { type: 'asset', assetId: 'photo' }, size: [140, 140], pos: [390, 0, 0], device: 'card' }, { id: 'v', source: { type: 'asset', assetId: 'clip' }, size: [100, 100], pos: [180, -140, 0] },
  ] }, p), 0);
  expect(s.report.missing).toEqual([]);
  expect(s.report.warnings).toEqual([]);
  expect(close(s.at(W / 2 + 180, H / 2 - 60), [255, 0, 255, 255], 8)).toBe(true);
  expect(s.at(4, 4)).toEqual([0, 0, 0, 255]);
});

it('lowers its resolution only when a preview asks for it', () => {
  const p = scene({ lights: LIGHTS, planes: [page({ size: [250, 541] })] }), host = testHost(), full = draw(p, 0, {}, host);
  sceneQuality(host, { budgetMs: 0.001 });
  let quick = full;
  for (let i = 0; i < 5; i++) quick = draw(p, 0, {}, host);
  expect(Buffer.from(quick.data).equals(Buffer.from(full.data))).toBe(false);
  sceneQuality(host, null);
  expect(Buffer.from(draw(p, 0, {}, host).data).equals(Buffer.from(full.data))).toBe(true);
});

it('uses layers cut from a page at their own place', () => {
  const p = project(), layerPicture = createCanvas(300, 150), c = layerPicture.getContext('2d');
  c.fillStyle = '#ffb238'; c.fillRect(0, 0, 300, 150);
  p.captures.cap1 = { ...capture, layers: [{ id: 'l1', label: 'Card', target: { selector: '#x' }, file: 'x.png', rect: [100, 300, 100, 50], depth: 1, verified: { ok: true, diff: 0 } }] };
  const host = nodeHost((r: FrameRequest) => (r.type === 'layer' ? (layerPicture as unknown as CanvasImageSource) : picture(r)));
  const s = draw(scene({ box: [PAGE.w, PAGE.h], camera: { pos: [0, 0, unitDistance(PAGE.h, 30)], target: [0, 0, 0], fov: 30 }, planes: [page(), { id: 'l', source: { type: 'layer', captureId: 'cap1', layerId: 'l1' }, size: [100, 50], pos: [150 - PAGE.w / 2, PAGE.h / 2 - 325, 0] }] }, p), 0, {}, host);
  expect(close(s.at(105, 305), [255, 178, 56, 255], 2)).toBe(true);
  expect(close(s.at(97, 305), [255, 178, 56, 255], 2)).toBe(false);
});
