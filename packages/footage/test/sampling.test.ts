import { mkdtempSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Pieces } from '../src/pieces.ts';
import { sideBySide, vmStat } from '../src/room.ts';
import { between, faceTimes, textTimes } from '../src/sampling.ts';
import { scan } from './helpers.ts';

describe('where a long recording is looked at', () => {
  const quiet = scan([], 1800);
  it('looks at short recordings evenly', () => expect(faceTimes(scan([], 120), [], [], 120)).toBeNull());
  it('needs far fewer looks while nothing changes, and none is further away than about six seconds', () => {
    const t = faceTimes(quiet, [{ t: 700 }], [], 1800)!;
    expect(t.length).toBeLessThan(330); expect(Math.max(...t.slice(1).map((x, i) => x - t[i]))).toBeLessThanOrEqual(6.2);
    // Both sides of a cut are seen, so no face is carried across it.
    expect(t.some((x) => x > 700 && x < 700.3)).toBe(true); expect(t.some((x) => x < 700 && x > 699.7)).toBe(true);
  });
  it('looks when somebody begins to talk and while the picture is lively', () => {
    const lively = scan(Array.from({ length: 100 }, (_, i): [number, number, number, number] => [900 + i / 5, 10, 8, 200]), 1800), t = faceTimes(lively, [], [[333, 340]], 1800)!;
    expect(t.some((x) => Math.abs(x - 333) < 2.1)).toBe(true); expect(t.filter((x) => x >= 900 && x < 920).length).toBeGreaterThanOrEqual(10);
  });
  it('goes back to where two looks do not agree', () => {
    const face = (x: number) => [{ box: [x, 0.3, 0.1, 0.2] as [number, number, number, number], score: 0.9 }], f = [{ t: 0, faces: face(0.4) }, { t: 6, faces: face(0.4) }, { t: 12, faces: face(0.55) }, { t: 18, faces: [] }, { t: 24, faces: face(0.2) }];
    const t = between({ faces: f }, 1800, [{ t: 20 }]);
    expect(t.length).toBeGreaterThan(2); expect(t.every((x) => x > 6 && x < 18)).toBe(true);
  });
  it('reads text once in every view before it reads the clearest picture again', () => {
    expect(textTimes([{ t: 50 }, { t: 51 }], [{ t: 100 }, { t: 200 }], 300)).toEqual([50, 100.5, 200.5, 51]);
    const many = textTimes([{ t: 1 }], Array.from({ length: 80 }, (_, i) => ({ t: i * 10 })), 900); expect(many).toHaveLength(9); expect(Math.max(...many)).toBeGreaterThan(600);
  });
});

describe('work that was interrupted', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'cut-pieces-')); }); afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const file = () => join(dir, 'derived', 'a', 'unfinished.jsonl');
  it('is there again, up to the last whole piece', () => {
    const p = Pieces.open(dir, 'a', 'k1'); p.put('one', [1]); p.put('two', { b: 2 }); appendFileSync(file(), '["three",{"c"');
    const q = Pieces.open(dir, 'a', 'k1'); expect([q.get('one'), q.get('two'), q.get('three')]).toEqual([[1], { b: 2 }, undefined]);
    q.put('three', 3); expect(Pieces.open(dir, 'a', 'k1').get('three')).toBe(3);
  });
  it('does not mix with another recording or another method, and leaves nothing behind when it is done', () => {
    Pieces.open(dir, 'a', 'k1').put('one', 1); const q = Pieces.open(dir, 'a', 'k2'); expect(q.get('one')).toBeUndefined(); q.done(); expect(() => readFileSync(file())).toThrow();
    writeFileSync(join(dir, 'derived', 'a', 'unfinished.jsonl'), 'not json\n'); expect(Pieces.open(dir, 'a', 'k1').size).toBe(0);
  });
});

describe('two things at once', () => {
  it('reads how much memory a Mac can give', () => {
    const text = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:                               12000.\nPages active:                            900000.\nPages inactive:                          880000.\nPages speculative:                         9000.\nPages purgeable:                          20000.\n';
    expect(vmStat(text)! / 1e9).toBeCloseTo(15.1, 1); expect(vmStat('')).toBeNull();
  });
  it('stops the other one when one fails, and reports the first failure', async () => {
    let stopped = false;
    const wait = (s: AbortSignal) => new Promise<void>((_, no) => s.addEventListener('abort', () => { stopped = true; no(new Error('stopped')); }));
    await expect(sideBySide(new AbortController().signal, wait, async () => { throw new Error('the film is damaged'); })).rejects.toThrow('the film is damaged'); expect(stopped).toBe(true);
    expect(await sideBySide(new AbortController().signal, async () => 1, async () => 'b')).toEqual([1, 'b']);
  });
});
