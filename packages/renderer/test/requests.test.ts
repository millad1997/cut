import { describe, expect, it } from 'vitest';
import { collectRequests, requestKey, type FrameRequest } from '../src/index.ts';
import { captureFrameAt } from '../src/requests.ts';
import { capture, clip, project, sequence, shot, testHost } from './scene.ts';
import { draw } from './draw.ts';

const keys = (rs: FrameRequest[]) => rs.map(requestKey).sort();

describe('collectRequests', () => {
  it('picks the captured state that is on screen at that moment', () => {
    expect(captureFrameAt(capture, 0)).toBe(0);
    expect(captureFrameAt(capture, capture.frames[2].t)).toBe(2);
    expect(captureFrameAt(capture, capture.frames[2].t - 0.01)).toBe(1);
    expect(captureFrameAt(capture, 99)).toBe(capture.frames.length - 1);
  });

  it('looks inside nested sequences at the right moment and lists each picture once', () => {
    const p = project();
    sequence(p, [[clip('video', 'v', { assetId: 'clip', sourceIn: 1, start: 10, duration: 40 })]], { id: 'inner', duration: 60 });
    sequence(p, [[clip('sequence', 'n', { sequenceId: 'inner', sourceIn: 5, start: 0 })], [clip('image', 'a', { assetId: 'photo' })], [clip('image', 'b', { assetId: 'photo' })]]);
    expect(keys(collectRequests(p, 'main', 2))).toEqual(['i:photo']);
    expect(keys(collectRequests(p, 'main', 20))).toEqual(['i:photo', 'v:clip:1.5000']);
  });

  it('includes a switched-off matte and colour lookup images, but not hidden tracks', () => {
    const p = project();
    p.assets.lut = { ...p.assets.photo, id: 'lut' };
    const s = sequence(p, [
      [clip('video', 'matte', { assetId: 'clip', sourceIn: 0, enabled: false })],
      [clip('image', 'a', { assetId: 'photo', mask: { type: 'clip', clipId: 'matte' }, effects: [{ id: 'e', type: 'lut', params: { assetId: 'lut' } }] })],
      [shot('hidden')],
    ]);
    s.tracks[2].hidden = true;
    expect(keys(collectRequests(p, 'main', 0))).toEqual(['i:lut', 'i:photo', 'v:clip:0.0000']);
  });

  it('announces everything the renderer then asks for, even with motion blur and speed changes', () => {
    const p = project(), asked = new Set<string>(), inner = testHost();
    const host = { createCanvas: inner.createCanvas, image: (r: FrameRequest) => { asked.add(requestKey(r)); return inner.image(r); } };
    const move = { x: { keys: [{ f: 0, v: 200 }, { f: 40, v: 1600 }] }, y: 960, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 };
    const blurred = [{ id: 'm', type: 'motion-blur', params: { shutter: 360 } }];
    sequence(p, [[clip('video', 'v', { assetId: 'clip', sourceIn: 0, box: [400, 400], transform: move, effects: blurred })]], { id: 'inner', duration: 60 });
    sequence(p, [[clip('sequence', 'n', { sequenceId: 'inner', transform: { ...move, y: 500 }, effects: blurred })], [clip('video', 'w', { assetId: 'clip', sourceIn: 0, timeMap: [{ f: 0, s: 0 }, { f: 30, s: 4 }], transform: move, effects: blurred, box: [300, 300] })]]);
    for (const f of [0, 7, 21]) {
      asked.clear();
      expect(draw(p, f, { scale: 0.25 }, host).report.missing).toEqual([]);
      const listed = new Set(keys(collectRequests(p, 'main', f)));
      expect([...asked].filter((k) => !listed.has(k))).toEqual([]);
    }
  });

  it('draws the moments between two frames, which another frame rate needs, with the pictures of the frame before', () => {
    const p = project(), inner = testHost(), asked = new Set<string>();
    const host = { createCanvas: inner.createCanvas, image: (r: FrameRequest) => { asked.add(requestKey(r)); return inner.image(r); } };
    const move = { x: { keys: [{ f: 0, v: 200 }, { f: 40, v: 1600 }] }, y: 960, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 }, blurred = [{ id: 'm', type: 'motion-blur', params: { shutter: 360 } }];
    sequence(p, [[clip('video', 'v', { assetId: 'clip', sourceIn: 0, box: [400, 400] })]], { id: 'inner', duration: 60 });
    sequence(p, [
      [clip('sequence', 'n', { sequenceId: 'inner', transform: move, effects: blurred })],
      [shot('s', { box: [300, 600], timeMap: [{ f: 0, s: 0 }, { f: 60, s: 6 }] })],
      [clip('scene3d', 'd', { box: [600, 600], camera: { pos: { keys: [{ f: 0, v: [0, 0, 900] }, { f: 40, v: [900, 0, 900] }] }, target: [0, 0, 0], motionBlur: { samples: 4, shutter: 1 } }, planes: [{ id: 'a', size: [300, 300], pos: [0, 0, 0], source: { type: 'sequence', sequenceId: 'inner' } }] })],
    ]);
    // 24, 60 and 23.976 frames a second out of 30.
    for (const f of [0.5, 7.5, 8.75, 11.25, 20.99, 21.021, 47.5]) {
      asked.clear();
      expect(draw(p, f, { scale: 0.25 }, host).report.missing).toEqual([]);
      expect([...asked].sort(), `frame ${f}`).toEqual(keys(collectRequests(p, 'main', Math.floor(f))));
    }
  });
});
