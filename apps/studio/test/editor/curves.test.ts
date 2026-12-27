import { at, ease, type Ease } from '@cut/core';
import { describe, expect, it } from 'vitest';
import { alignPath, armOf, bendPath, dragArm, easeKeys, gridLines, insertKey, moveKeys, movePathKey, pathKeys, removeKeys, smoothKeys, splitBezier } from '../../src/editor/logic/curves.ts';
import { keysOf, valueAt } from '../../src/editor/logic/keys.ts';

const ctx = { fps: 30, duration: 90 };
const move = (e?: Ease) => ({ keys: [{ f: 0, v: 10, ...(e && { ease: e }) }, { f: 60, v: 110 }] });
const curve = (a: unknown) => Array.from({ length: 61 }, (_, f) => valueAt(a, f, ctx, 0));
const close = (a: number[], b: number[], within = 0.2) => a.forEach((v, i) => expect(Math.abs(v - b[i]), `frame ${i}`).toBeLessThan(within));

describe('curves', () => {
  it('cuts a Bézier into two halves that play the same movement', () => {
    const b: [number, number, number, number] = [0.2, 0.9, 0.6, 1.3], { left, right, y } = splitBezier(b, 0.35);
    for (const x of [0.05, 0.2, 0.34]) expect(ease({ bezier: left }, x / 0.35) * y).toBeCloseTo(ease({ bezier: b }, x), 3);
    for (const x of [0.4, 0.7, 0.95]) expect(y + ease({ bezier: right }, (x - 0.35) / 0.65) * (1 - y)).toBeCloseTo(ease({ bezier: b }, x), 3);
  });
  it('adds a key in the middle of a move without changing it', () => {
    for (const e of [undefined, 'linear', 'outBack', { bezier: [0.8, -0.2, 0.1, 1.2] }] as (Ease | undefined)[]) close(curve(insertKey(move(e), 23, ctx)), curve(move(e)), 1);
    close(curve(insertKey(move({ bezier: [0.8, -0.2, 0.1, 1.2] }), 23, ctx)), curve(move({ bezier: [0.8, -0.2, 0.1, 1.2] })));
    expect(insertKey(move('linear'), 30, ctx)).toEqual({ keys: [{ f: 0, v: 10, ease: 'linear' }, { f: 30, v: 60, ease: 'linear' }, { f: 60, v: 110 }] });
  });
  it('puts a handle where it is dropped', () => {
    const a = dragArm(move(), 0, 'out', 0, { f: 15, v: 60 });
    expect(armOf(a, 0, 'out', 0)).toMatchObject({ f: 15 });
    expect(armOf(a, 0, 'out', 0)!.v).toBeCloseTo(60, 1);
    // A handle cannot reach behind its own key.
    expect(armOf(dragArm(move(), 0, 'out', 0, { f: -9, v: 60 }), 0, 'out', 0)!.f).toBe(0);
  });
  it('bends a stretch between two equal values', () => {
    const flat = { keys: [{ f: 0, v: 5 }, { f: 30, v: 5 }] }, a = dragArm(flat, 0, 'out', 0, { f: 10, v: 45 });
    expect(armOf(a, 0, 'out', 0)!.v).toBeCloseTo(45, 1);
    expect(valueAt(a, 10, ctx, 0)).toBeGreaterThan(15);
    expect(keysOf(a)!.map((k) => Math.round(k.v))).toEqual([5, 5]);
  });
  it('keeps both handles of a key in line until told otherwise', () => {
    const a = smoothKeys({ keys: [{ f: 0, v: 0 }, { f: 30, v: 50 }, { f: 60, v: 100 }] }, [30]), b = dragArm(a, 30, 'out', 0, { f: 40, v: 90 });
    const line = (x: unknown, arm: 'in' | 'out') => { const h = armOf(x, 30, arm, 0)!; return (h.v - 50) / (h.f - 30); };
    expect(line(b, 'in')).toBeCloseTo(line(b, 'out'), 1);
    expect(line(b, 'out')).toBeCloseTo(4, 1);
    expect(armOf(dragArm(a, 30, 'out', 0, { f: 40, v: 90 }, true), 30, 'in', 0)).toEqual(armOf(a, 30, 'in', 0));
  });
  it('runs through a smoothed key without stopping, and still turns round at a peak', () => {
    const speed = (a: unknown, f: number) => valueAt(a, f + 0.5, ctx, 0) - valueAt(a, f - 0.5, ctx, 0), on = { keys: [{ f: 0, v: 0 }, { f: 30, v: 40 }, { f: 60, v: 100 }] };
    expect(speed(on, 30)).toBeLessThan(0.05);
    expect(speed(smoothKeys(on, [30]), 30)).toBeGreaterThan(1.2);
    expect(Math.abs(speed(smoothKeys({ keys: [{ f: 0, v: 0 }, { f: 30, v: 40 }, { f: 60, v: 0 }] }, [30]), 30))).toBeLessThan(0.05);
  });
  it('moves, eases and removes several keys together', () => {
    const a = { keys: [0, 10, 20, 30].map((f) => ({ f, v: f })) };
    expect(keysOf(moveKeys(a, [10, 20], 7, 5))!.map((k) => [k.f, k.v])).toEqual([[0, 0], [17, 15], [27, 25], [30, 30]]);
    expect(keysOf(moveKeys(a, [0, 10], -50))!.map((k) => k.f)).toEqual([0, 10, 20, 30]);
    expect(keysOf(moveKeys(a, [10], 10))!.map((k) => [k.f, k.v])).toEqual([[0, 0], [20, 10], [30, 30]]);
    expect(keysOf(easeKeys(a, [0, 30], 'outBack'))!.map((k) => k.ease)).toEqual(['outBack', undefined, undefined, undefined]);
    expect(removeKeys(a, [0, 10, 20, 30])).toBe(0);
    expect(keysOf(moveKeys({ keys: [{ f: 0, v: [1, 2] }, { f: 9, v: [3, 4] }] }, [9], 0, 1, 1))!.map((k) => k.v)).toEqual([[1, 2], [3, 5]]);
  });
  it('chooses round grid lines', () => { expect(gridLines(-0.2, 2.3, 5)).toEqual([0, 0.5, 1, 1.5, 2]); expect(gridLines(180, 1090, 4)).toEqual([500, 1000]); });
});

describe('the path on the picture', () => {
  const clip = (x: unknown, y: unknown) => ({ duration: 60, transform: { x, y } }) as never, k = (...v: [number, number][]) => ({ keys: v.map(([f, n]) => ({ f, v: n })) });
  it('gives both directions a key at every stop without changing the movement', () => {
    const c = clip(k([0, 0], [60, 300]), k([0, 10], [30, 80], [60, 10])), { x, y } = alignPath(c, [0, 30, 60], ctx);
    expect([keysOf(x)!.map((q) => q.f), keysOf(y)!.map((q) => q.f)]).toEqual([[0, 30, 60], [0, 30, 60]]);
    close(curve(x), curve(k([0, 0], [60, 300])), 3); // the standard easing is itself a hair off its Bézier
    expect(pathKeys(clip(5, k([0, 10], [30, 80])), ctx).map((q) => [q.f, q.x, q.y])).toEqual([[0, 5, 10], [30, 5, 80]]);
  });
  it('bends a straight line sideways, exactly to where the handle is pulled', () => {
    const c = clip(100, k([0, 0], [60, 600])), p = bendPath(c, 0, 'out', [400, 200], ctx), [a] = pathKeys(clip(p.x, p.y), ctx);
    expect(a.out![0]).toBeCloseTo(400, 0); expect(a.out![1]).toBeCloseTo(200, 0);
    expect(at(p.x as never, 20, ctx) as unknown as number).toBeGreaterThan(130);
    expect(at(p.x as never, 60, ctx) as unknown as number).toBeCloseTo(100, 1);
  });
  it('turns the opposite handle along, and leaves it when asked', () => {
    const c = clip(k([0, 0], [30, 100], [60, 200]), k([0, 0], [30, 100], [60, 0])), p = bendPath(c, 30, 'out', [130, 100], ctx), me = pathKeys(clip(p.x, p.y), ctx)[1];
    expect(me.in![0]).toBeCloseTo(70, 0); expect(me.in![1]).toBeCloseTo(100, 0);
    const q = pathKeys(clip(bendPath(c, 30, 'out', [130, 100], ctx, true).x, bendPath(c, 30, 'out', [130, 100], ctx, true).y), ctx)[1];
    expect(q.in![0]).toBeCloseTo(100, 0);
  });
  it('moves one stop and leaves the others', () => {
    const c = clip(k([0, 0], [60, 300]), 50), p = movePathKey(c, 60, [250, 90], ctx);
    expect(pathKeys(clip(p.x, p.y), ctx).map((q) => [q.f, Math.round(q.x), Math.round(q.y)])).toEqual([[0, 0, 50], [60, 250, 90]]);
  });
});
