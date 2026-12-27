import { at, createProject, makeSequence, ShapeClip, TextClip, type Clip, type Sequence, type VisualClip } from '@cut/core';
import { describe, expect, it } from 'vitest';
import { gradePixels } from '../../../../packages/renderer/src/grade.ts';
import { histogramOf, neutralBalance } from '../../src/editor/logic/grade.ts';
import { BUILT_IN, giveMotion, Motion, projectMotions, restOf, takeMotion } from '../../src/editor/logic/motions.ts';

const tall = makeSequence({ name: 'a', width: 1080, height: 1920, duration: 300 }), wide = makeSequence({ name: 'b', width: 1920, height: 1080, duration: 300 }), ctxOf = (c: Clip) => ({ fps: 30, duration: c.duration });
const box = (o = {}, duration = 90) => ShapeClip.parse({ id: 's', kind: 'shape', shape: 'rect', box: [100, 100], start: 0, duration, fill: '#fff', transform: { x: 540, y: 960, ...o } }) as VisualClip;
const value = (c: VisualClip, way: 'x' | 'y' | 'scale' | 'opacity', f: number) => at(c.transform[way] as never, f, ctxOf(c)) as unknown as number;
const take = (c: Clip, s: Sequence) => { const m = takeMotion(c, s, 'Mine', ctxOf(c)); if (typeof m === 'string') throw new Error(m); return m; };

describe('movement presets', () => {
  it('goes from a small label in a tall cut to another place, size and shape of frame', () => {
    const from = box({ y: { keys: [{ f: 0, v: 1152, ease: 'outCubic' }, { f: 15, v: 960 }] }, opacity: { keys: [{ f: 0, v: 0 }, { f: 8, v: 1 }] } }), m = take(from, tall), to = box({ x: 200, y: 300, scale: 2, opacity: 0.8 }, 200);
    giveMotion(to, wide, m, ctxOf(to));
    expect([value(to, 'y', 0), value(to, 'y', 15), value(to, 'y', 150)].map(Math.round)).toEqual([408, 300, 300]);
    expect([value(to, 'opacity', 0), value(to, 'opacity', 100)]).toEqual([0, 0.8]);
    expect(to.transform.scale).toBe(2);
  });
  it('keeps an exit at the end, however long the clip is', () => {
    const from = box({ y: { keys: [{ f: 0, v: 1000 }, { f: 10, v: 960 }, { f: 80, v: 960 }, { f: 90, v: 1100 }] } }), to = box({}, 300);
    giveMotion(to, tall, take(from, tall), ctxOf(to));
    expect([0, 10, 290, 300].map((f) => Math.round(value(to, 'y', f)))).toEqual([1000, 960, 960, 1100]);
    const short = box({}, 12);
    giveMotion(short, tall, take(from, tall), ctxOf(short));
    const keys = (short.transform.y as { keys: { f: number }[] }).keys.map((k) => k.f);
    expect(keys).toEqual([...keys].sort((a, b) => a - b)); expect(keys.at(-1)).toBe(12);
  });
  it('keeps its pace when it finishes well before the end', () => {
    const keysOn = (from: VisualClip, length: number) => { const to = box({}, length); giveMotion(to, tall, take(from, tall), ctxOf(to)); return (to.transform.y as { keys: { f: number }[] }).keys.map((k) => k.f); };
    const y = (...keys: [number, number][]) => box({ y: { keys: keys.map(([f, v]) => ({ f, v })) } }, 60);
    expect(keysOn(y([11, 900], [41, 960]), 142)).toEqual([11, 41]);
    expect(keysOn(y([0, 900], [60, 960]), 142)).toEqual([0, 142]);
    // The way out starts where it stops holding still, even when that is before the middle.
    expect(keysOn(y([0, 900], [10, 960], [25, 960], [60, 1200]), 142)).toEqual([0, 10, 107, 142]);
  });
  it('knows where a clip rests', () => {
    const k = (...v: [number, number][]) => ({ keys: v.map(([f, n]) => ({ f, v: n })) }), ctx = { fps: 30, duration: 90 };
    expect([restOf(k([0, 5], [10, 9]), ctx, 0), restOf(k([80, 9], [90, 5]), ctx, 0), restOf(k([0, 1], [90, 1.1]), ctx, 0), restOf(7, ctx, 0)]).toEqual([9, 9, 1, 7]);
  });
  it('takes text animation along, and says when there is nothing to take', () => {
    const t = TextClip.parse({ id: 't', kind: 'text', start: 0, duration: 60, text: 'Hi', style: { family: 'Inter', size: 60 }, maxWidth: 400, transform: { x: 1, y: 1 }, animIn: { type: 'rise', frames: 8, by: 'word' } }), other = { ...structuredClone(t), animIn: undefined };
    giveMotion(other, tall, take(t, tall), ctxOf(other));
    expect(other.animIn).toEqual(t.animIn);
    expect(takeMotion(box(), tall, 'x', ctxOf(box()))).toMatch(/does not move/);
  });
  it('replaces the movement a clip had and ships presets that work', () => {
    for (const m of BUILT_IN) {
      Motion.parse(m);
      const c = box({ x: { keys: [{ f: 0, v: 0 }, { f: 30, v: 540 }] } });
      giveMotion(c, tall, m, ctxOf(c));
      for (const f of [0, 20, 45, 89]) for (const w of ['x', 'y', 'scale', 'opacity'] as const) expect(Number.isFinite(at(c.transform[w] as never, f, { ...ctxOf(c), seed: 3 }))).toBe(true);
      if (!m.moves.some((q) => q.way === 'x')) expect(c.transform.x).toBe(540);
    }
  });
  it('ignores damaged presets in a project', () => { const p = createProject('t'); p.settings.motions = [{ id: 1 }, BUILT_IN[0]]; expect(projectMotions(p).map((m) => m.id)).toEqual(['push']); });
});

describe('colour by eye', () => {
  it('finds the balance that makes a tinted grey neutral, using the renderer’s own grade', () => {
    for (const rgb of [[138, 128, 117], [119, 124, 131], [128, 134, 126]] as [number, number, number][]) {
      const v = neutralBalance(rgb, { temperature: 0, tint: 0 })!, d = new Uint8ClampedArray([...rgb, 255]);
      gradePixels(d, v);
      expect(Math.max(d[0], d[1], d[2]) - Math.min(d[0], d[1], d[2])).toBeLessThanOrEqual(5);
    }
    expect(neutralBalance([255, 255, 255], { temperature: 0, tint: 0 })).toBeNull();
    expect(neutralBalance([200, 20, 20], { temperature: 0, tint: 0 })).toBeNull();
    // Picking again on the corrected picture leaves it alone.
    const once = neutralBalance([138, 128, 117], { temperature: 0, tint: 0 })!, d = new Uint8ClampedArray([138, 128, 117, 255]);
    gradePixels(d, once);
    const twice = neutralBalance([d[0], d[1], d[2]], once)!;
    expect(Math.abs(twice.temperature - once.temperature)).toBeLessThan(0.06);
  });
  it('counts what has lost its detail', () => {
    const h = histogramOf(new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 128, 128, 128, 255, 200, 10, 10, 255]));
    expect([h.dark, h.bright]).toEqual([0.25, 0.25]);
    expect(h.r.reduce((a, b) => a + b)).toBe(4);
  });
});
