import { describe, expect, it } from 'vitest';
import type { Capture, TimeMap } from '@cut/core';
import { anchorRectAt } from '../src/capture.ts';
import { extendedFrame, pointerAt, pointerHits } from '../src/pointer.ts';
import { capture, TAPS } from './scene.ts';

const map: TimeMap = [{ f: 0, s: 0 }, { f: 210, s: 7 }];
const hits = pointerHits(capture, map);
const o = { travel: 12, style: 'arrow' as const, seed: 5, view: [390, 700] as [number, number] };

describe('pointer', () => {
  it('is exactly on the target and pressed at the moment of the tap', () => {
    for (const [i, h] of hits.entries()) {
      expect(h.f).toBeCloseTo(TAPS[i].t * 30, 6);
      const s = pointerAt(hits, h.f, o)!;
      expect([s.x, s.y]).toEqual([TAPS[i].x, TAPS[i].y]);
      expect(s.press).toBe(1);
      expect(s.opacity).toBe(1);
    }
  });
  it('waits, then travels a slightly curved path and slows down before landing', () => {
    const [a, b] = hits, start = b.f - 12;
    const rest = pointerAt(hits, start - 0.5, o)!;
    expect([rest.x, rest.y]).toEqual([a.x, a.y]);
    const path = Array.from({ length: 13 }, (_, i) => pointerAt(hits, start + i, o)!);
    const step = path.slice(1).map((p, i) => Math.hypot(p.x - path[i].x, p.y - path[i].y));
    expect(step[11]).toBeLessThan(Math.max(...step) * 0.1);
    expect(Math.max(...path.map((p) => Math.abs(p.y - a.y)))).toBeGreaterThan(1);
  });
  it('releases after the tap and leaves a mark that fades', () => {
    const h = hits[0].f;
    expect(pointerAt(hits, h + 7, o)!.press).toBe(0);
    expect(pointerAt(hits, h + 3, o)!.ripples).toHaveLength(1);
    expect(pointerAt(hits, h + 17, o)!.ripples).toHaveLength(0);
  });
  it('shows a finger only around the touch', () => {
    const one = hits.slice(0, 1), touch = { ...o, style: 'touch' as const };
    expect(pointerAt(one, one[0].f - 20, touch)).toBeNull();
    expect(pointerAt(one, one[0].f, touch)!.opacity).toBe(1);
    expect(pointerAt(one, one[0].f + 30, touch)).toBeNull();
  });
  it('follows speed changes and holds, and continues past the ends of the clip', () => {
    const m: TimeMap = [{ f: 0, s: 1 }, { f: 30, s: 2 }, { f: 60, s: 2 }, { f: 75, s: 3 }];
    expect(extendedFrame(m, 2.5)).toBeCloseTo(67.5);
    expect(extendedFrame(m, 0.5)).toBeCloseTo(-15);
    expect(extendedFrame(m, 4)).toBeCloseTo(90);
  });
  it('lands once on a field that is typed into, and stays pressed along a slider', () => {
    const at = (t: number, type: 'type' | 'slide', x: number) => ({ t, type, stepId: 's', point: [x, 50] as [number, number] });
    const cap = { ...capture, events: [at(1, 'type', 100), at(1.1, 'type', 100), at(1.2, 'type', 100)] } as Capture;
    expect(pointerHits(cap, map)).toHaveLength(1);
    const slide = pointerHits({ ...capture, events: [at(1, 'slide', 100), at(1.5, 'slide', 160), at(2, 'slide', 220)] } as Capture, map);
    const mid = pointerAt(slide, 37.5, o)!;
    expect(mid.x).toBeCloseTo(130, 0);
    expect(mid.press).toBe(1);
  });
});

describe('anchors', () => {
  it('blends continuous motion but never blends two separate states', () => {
    const a = { id: 'a', target: { selector: 'x' }, label: '', text: [], track: [{ t: 0, rect: [0, 0, 10, 10] }, { t: 0.1, rect: [10, 0, 10, 10] }, { t: 3, rect: [200, 0, 10, 10] }, { t: 4, rect: null }] } as Parameters<typeof anchorRectAt>[0];
    expect(anchorRectAt(a, 0.05)![0]).toBeCloseTo(5);
    expect(anchorRectAt(a, 2)![0]).toBe(10);
    expect(anchorRectAt(a, 4.5)).toBeNull();
  });
});
