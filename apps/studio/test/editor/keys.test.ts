import { describe, expect, it } from 'vitest';
import { addKey, moveKey, neighbours, removeKey, setEase, setPath, setValue, valueAt } from '../../src/editor/logic/keys.ts';

const ctx = { fps: 30, duration: 60 };
describe('animated values', () => {
  it('replaces a plain value and keys an animated one', () => {
    expect(setValue(4, 10, 7)).toBe(7);
    const a = addKey(4, 0, ctx, 0);
    expect(a).toEqual({ keys: [{ f: 0, v: 4 }] });
    const b = setValue(a, 30, 10);
    expect(valueAt(b, 15, ctx, 0)).toBeCloseTo(7);
    expect(setValue(b, 30, 12)).toEqual({ keys: [{ f: 0, v: 4 }, { f: 30, v: 12 }] });
  });
  it('keeps the shape of a move when a key is added inside it', () => {
    const a = { keys: [{ f: 0, v: 0, ease: 'linear' as const }, { f: 30, v: 30 }] }, b = addKey(a, 10, ctx, 0);
    for (const f of [0, 5, 10, 20, 30]) expect(valueAt(b, f, ctx, 0)).toBeCloseTo(f);
  });
  it('leaves the value standing when the last key goes', () => {
    expect(removeKey({ keys: [{ f: 3, v: [1, 2] }] }, 3)).toEqual([1, 2]);
  });
  it('moves, replaces and eases keys', () => {
    const a = { keys: [{ f: 0, v: 0 }, { f: 10, v: 1 }, { f: 20, v: 2 }] };
    expect(moveKey(a, 10, 20)).toEqual({ keys: [{ f: 0, v: 0 }, { f: 20, v: 1 }] });
    expect(setEase(a, 0, 'outCubic')).toEqual({ keys: [{ f: 0, v: 0, ease: 'outCubic' }, { f: 10, v: 1 }, { f: 20, v: 2 }] });
    expect(neighbours(a, 10)).toEqual({ prev: 0, next: 20 });
  });
  it('shows the resting value of a broken expression', () => {
    expect(valueAt({ expr: 'nope(', base: 5 }, 0, ctx, 1)).toBe(5);
    expect(setValue({ expr: 'value + 1', base: 5 }, 0, 9)).toEqual({ expr: 'value + 1', base: 9 });
  });
  it('writes by path, making what is missing', () => {
    const o = { effects: [{ params: {} }] };
    setPath(o, 'effects.0.params.radius', 3); setPath(o, 'mask.radius', 1);
    expect(o).toEqual({ effects: [{ params: { radius: 3 } }], mask: { radius: 1 } });
    setPath(o, 'mask', undefined);
    expect('mask' in o).toBe(false);
  });
});
