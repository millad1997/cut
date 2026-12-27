import { AudioClip, FPS_24, FPS_30, makeSequence, makeTrack, VideoClip } from '@cut/core';
import { describe, expect, it } from 'vitest';
import { joinColor, parseColor, parseTime } from '../../src/editor/logic/parse.ts';
import { hitTest, lanesOf, tickLabel, ticks, TOP } from '../../src/editor/timeline/layout.ts';
import { panCrop, shapedCrop, visibleCrop, zoomCrop } from '../../src/editor/viewer/stage.ts';

describe('typed times', () => {
  it('reads timecode, seconds and frames', () => {
    const at = (t: string) => parseTime(t, { fps: FPS_30 });
    expect([at('1:04:12'), at('4:12'), at('4.5'), at('130f'), at('0:10:00')]).toEqual([1932, 132, 135, 130, 300]);
    expect([at('soon'), at(''), at('1:2:3:4:5')]).toEqual([null, null, null]);
    expect(parseTime('1:00', { fps: FPS_24 })).toBe(24);
  });
});
describe('colours', () => {
  it('reads every form a project may hold and writes it back', () => {
    expect(parseColor('#FfF')).toEqual({ hex: '#ffffff', alpha: 1 });
    expect(parseColor('rgba(0, 0, 0, 0.5)')).toEqual({ hex: '#000000', alpha: 0.5 });
    expect(parseColor('#11223380').alpha).toBeCloseTo(0.5, 2);
    expect(joinColor('#112233', 0.5)).toBe('rgba(17, 34, 51, 0.5)');
    expect(joinColor('#112233', 1)).toBe('#112233');
  });
});
describe('the ruler', () => {
  it('labels seconds when far out and frames when close', () => {
    expect(ticks(1, 30).major).toBe(150);
    expect(ticks(24, 30)).toEqual({ major: 5, minor: 1 });
    for (const s of [0.01, 0.2, 1, 3, 9, 24]) { const t = ticks(s, 24000 / 1001); expect(t.major % t.minor).toBe(0); expect(t.major * s).toBeGreaterThan(s < 0.02 ? 0 : 71); }
    expect([tickLabel(90, 30, 30), tickLabel(95, 5, 30), tickLabel(110_000, 1800, 30)]).toEqual(['0:03', '+5', '1:01:06']);
  });
});
describe('finding things under the pointer', () => {
  const v = (id: string, start: number, duration: number) => VideoClip.parse({ kind: 'video', id, start, duration, assetId: 'a', sourceIn: 0, box: [1, 1], transform: { x: 0, y: 0 } });
  const seq = makeSequence({ name: 's', width: 1, height: 1, duration: 300, tracks: [makeTrack('visual', 'under', [v('a', 0, 100), v('b', 100, 100)]), makeTrack('visual', 'over'), makeTrack('audio', 'sound', [AudioClip.parse({ kind: 'audio', id: 's', start: 0, duration: 200, assetId: 'a', sourceIn: 0 })])] });
  const lanes = lanesOf(seq), y = (i: number) => TOP + lanes[i].y + 5, at = (x: number, i: number) => hitTest(seq, lanes, { left: 0, scale: 2, scrollY: 0 }, { in: null, out: null }, x, y(i));
  it('stacks picture tracks top layer first, sound below', () => { expect(lanes.map((l) => l.track.name)).toEqual(['over', 'under', 'sound']); });
  it('tells edges, edit points, bodies and empty track apart', () => {
    expect(at(100, 1)).toMatchObject({ zone: 'clip', part: 'body', clip: { id: 'a' } });
    expect(at(5, 1)).toMatchObject({ zone: 'clip', part: 'in' });
    expect(at(194, 1)).toMatchObject({ zone: 'clip', part: 'out', clip: { id: 'a' } });
    expect(at(201, 1)).toMatchObject({ zone: 'cut', left: { id: 'a' }, right: { id: 'b' } });
    expect(at(206, 1)).toMatchObject({ zone: 'clip', part: 'in', clip: { id: 'b' } });
    expect(at(50, 0)).toMatchObject({ zone: 'lane', lane: { track: { name: 'over' } } });
  });
});
describe('reframing', () => {
  const box = [1080, 1920] as const;
  it('starts from what is already visible', () => {
    const c = visibleCrop(16 / 9, box, 'cover');
    expect(c[2]).toBeCloseTo(0.3164, 3); expect(c[0]).toBeCloseTo((1 - c[2]) / 2);
    expect(shapedCrop([0.3, 0, 0.5, 1], 16 / 9, box)[2]).toBeCloseTo(c[2]);
  });
  it('moves with the pointer and stops at the edge of the recording', () => {
    const c = visibleCrop(16 / 9, box, 'cover');
    expect(panCrop(c, 0.5, 0)[0]).toBeCloseTo(c[0] - c[2] / 2);
    expect(panCrop(c, -9, 0)[0]).toBeCloseTo(1 - c[2]);
  });
  it('zooms around the middle and never past the whole picture', () => {
    const c = visibleCrop(16 / 9, box, 'cover'), z = zoomCrop(c, 2);
    expect(z[0] + z[2] / 2).toBeCloseTo(c[0] + c[2] / 2); expect(z[3]).toBeCloseTo(0.5);
    expect(zoomCrop(c, 0.1)[3]).toBeCloseTo(1);
  });
});
