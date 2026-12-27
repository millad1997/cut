import { describe, expect, it } from 'vitest';
import { piece } from '../src/listen/pieces.ts';
import { soundEvents } from '../src/listen/sounds.ts';

describe('long listening in pieces', () => {
  it('makes a piece once and keeps it as soon as it is there', async () => {
    const store = new Map<string, unknown>(), p = { get: <T,>(k: string) => store.get(k) as T | undefined, put: (k: string, v: unknown) => void store.set(k, v) };
    let made = 0; const make = async () => { made++; return []; };
    expect(await piece(p, 'a', make)).toEqual([]); expect(await piece(p, 'a', make)).toEqual([]); expect(made).toBe(1);
    await expect(piece(p, 'b', async () => { throw new Error('stopped'); })).rejects.toThrow('stopped'); expect(store.has('b')).toBe(false);
    expect(await piece(undefined, 'a', async () => 7)).toBe(7);
  });
  it('hears the same sounds when only the classes in use are kept', () => {
    const names = Array.from({ length: 527 }, (_, i) => (i === 16 ? 'Laughter' : i === 17 ? 'Giggle' : i === 63 ? 'Clapping' : `Class ${i}`)), seconds = 20, level = Array.from({ length: 2000 }, (_, i) => (i > 700 && i < 1100 ? -20 : -60));
    const full = Array.from({ length: 40 }, (_, k) => names.map((_, i) => (k > 12 && k < 22 && i === 16 ? 0.7 : k > 12 && k < 22 && i === 17 ? 0.3 : i === 200 ? 0.02 : 0))), lean = full.map((row) => { const out: number[] = []; for (const i of [16, 17, 63]) if (row[i]) out[i] = row[i]; return out; });
    const heard = soundEvents(names, full, level, seconds); expect(heard.map((e) => e.label)).toEqual(['laughter']); expect(soundEvents(names, lean, level, seconds)).toEqual(heard);
  });
});
