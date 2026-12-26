import { describe, expect, it } from 'vitest';
import type { Vec4 } from '@cut/core';
import { quietest, trim } from '../src/assemble.ts';
import { commonLength, fit, inTime, type Opener, type Scene } from '../src/direct.ts';
import { whyQuestion } from '../src/direct-arc.ts';
import { imperative } from '../src/direct-talk.ts';
import { humOf, loudSpans } from '../src/listen.ts';
import { readLines } from '../src/lines.ts';
import { cropSize, frame } from '../src/reframe.ts';
import type { FootageAnalysis } from '../src/types.ts';
import { analysis, scan, script } from './helpers.ts';

describe('text-based assembly', () => {
  const t = script('a', [['s1', 'I um think we should go.'], ['s1', 'Then he left.', 1.6], ['s1', 'Nobody clapped.', 1.4]]), lines = readLines(t), a = analysis('a');
  it('takes out hesitation and dead air, and says what and why', () => {
    const { pieces, removed } = trim(t, lines, a, { cleanup: 'light' });
    expect(pieces.flatMap((p) => p.words.map((w) => w.text)).join(' ')).toBe('I think we should go. Then he left. Nobody clapped.');
    expect(removed.map((r) => r.why)).toEqual(expect.arrayContaining(['Hesitation', expect.stringMatching(/pause, shortened/)]));
    // Everything between the first and last word is either kept or listed.
    const out = removed.filter((r) => /pause/.test(r.why)).reduce((s, r) => s + r.to - r.from, 0), gaps = pieces.slice(1).filter((p) => p.jump > 1).reduce((s, p) => s + p.jump, 0);
    expect(out).toBeGreaterThan(gaps - 0.6);
  });
  it('leaves a pause alone when it belongs to the punchline, and everything when cleanup is off', () => {
    const w = t.words.find((x) => x.text === 'Nobody')!;
    const kept = trim(t, lines, a, { cleanup: 'tight', keepPauses: [w.t0 - 0.05] }).pieces, last = kept.find((p) => p.words.some((x) => x.text === 'Nobody'))!;
    expect(last.words.some((x) => x.text === 'left.')).toBe(true);
    expect(trim(t, lines, a, { cleanup: 'none' }).pieces).toHaveLength(1);
  });
  it('never cuts inside a word', () => {
    for (const cleanup of ['light', 'tight'] as const) for (const p of trim(t, lines, a, { cleanup }).pieces) for (const w of t.words) { expect(p.from > w.t0 && p.from < w.t1).toBe(false); expect(p.to > w.t0 && p.to < w.t1).toBe(false); }
  });
  it('cuts at the quietest instant', () => {
    const level = Array.from({ length: 200 }, (_, i) => (i === 120 ? -70 : -30));
    expect(quietest({ level, floor: -80 }, 1, 1.4)).toBeCloseTo(1.2, 1);
  });
});

describe('sound', () => {
  const tone = (f: (t: number) => number) => Float32Array.from({ length: 48000 * 2 }, (_, i) => f(i / 48000));
  it('hears mains hum and does not mistake a melody for it', () => {
    const hum = tone((t) => [1, 2, 3, 4, 5].reduce((s, h) => s + Math.sin(2 * Math.PI * 60 * h * t) / h, 0) * 0.1), tune = tone((t) => Math.sin(2 * Math.PI * (t < 1 ? 440 : 523) * t) * 0.1);
    expect(humOf(hum, 60)).toBeGreaterThan(20);
    expect(humOf(tune, 60)).toBeLessThan(8);
  });
  it('finds passages between words and ignores the words', () => {
    const level = Float32Array.from({ length: 1000 }, (_, i) => (i > 200 && i < 450 ? -25 : i > 600 && i < 800 ? -20 : -65)), spoken = new Uint8Array(1000).fill(1, 600, 800);
    expect(loudSpans(level, spoken, -65)).toEqual([[2.01, 4.5]]);
  });
});

describe('framing', () => {
  const src = { width: 1920, height: 1080 }, walk = (path: [number, number][]): FootageAnalysis => analysis('a', { vision: scan([], 12), people: [{ id: 'p1', seen: 1, path: path.map(([t, x]) => ({ t, box: [x, 0.2, 0.1, 0.18] })) }] });
  const at = (s: ReturnType<typeof frame>, t: number): Vec4 => { const c = s.crop; if (typeof c[0] === 'number') return c as Vec4; const k = c as { t: number; crop: Vec4; ease?: unknown }[], i = Math.max(0, k.findLastIndex((x) => x.t <= t)), n = k[i + 1]; return !n || k[i].ease === 'hold' ? k[i].crop : k[i].crop.map((v, j) => v + (n.crop[j] - v) * ((t - k[i].t) / (n.t - k[i].t))) as Vec4; };
  it('holds still for small movements', () => {
    const s = frame(walk([[0, 0.45], [1, 0.47], [2, 0.44], [3, 0.46], [4, 0.45]]), src, { type: 'person' }, 0, 4, { aspect: 9 / 16 });
    expect(s.moves).toBe(0);
  });
  it('walks along with someone who crosses the room, and never loses the face', () => {
    const path = (t: number) => (t < 2 ? 0.15 : t > 4 ? 0.7 : 0.15 + 0.55 * (t - 2) / 2), a = walk(Array.from({ length: 41 }, (_, i): [number, number] => [i / 5, path(i / 5)])), s = frame(a, src, { type: 'person' }, 0, 8, { aspect: 9 / 16 });
    expect(s.moves).toBe(1);
    let last = at(s, 0)[0], back = 0;
    for (let t = 0; t <= 8; t += 0.1) { const c = at(s, t), x = path(t); expect(x).toBeGreaterThan(c[0] - 0.01); expect(x + 0.1).toBeLessThan(c[0] + c[2] + 0.01); if (c[0] < last - 1e-3) back++; last = c[0]; }
    expect(back).toBe(0);
  });
  it('crops to the shape of the box', () => { const [w, h] = cropSize(src, 9 / 16, 0.8); expect((w * 1920) / (h * 1080)).toBeCloseTo(9 / 16, 3); expect(h).toBeCloseTo(0.8); });
});

describe('laying out a story', () => {
  const scene = (name: string, need: Scene['need'], sec: number, least?: number): Scene => ({ name, need, sec, least, lay() {} });
  it('drops the least needed first and shortens passages before touching the story', () => {
    const f = fit([scene('a', 1, 5), scene('b', 3, 4), scene('c', 2, 3), scene('hum', 1, 4, 2)], 11);
    expect(f.map((x) => x.name)).toEqual(['a', 'c', 'hum'].filter((n) => f.some((x) => x.name === n)));
    expect(f.reduce((s, x) => s + x.sec, 0)).toBeLessThanOrEqual(11);
    expect(fit([scene('a', 1, 20)], 5)).toHaveLength(1);
  });
  it('finds one length all openings can fill', () => {
    const o = (min: number, max: number): Opener => ({ kind: 'line', label: '', hypothesis: '', min, max, build() {} }), s = commonLength([o(2.2, 3.4), o(1.6, 3.2), o(2.9, 3.9)]);
    expect(s).toBeGreaterThanOrEqual(2.89); expect(s).toBeLessThanOrEqual(3.65);
  });
  it('asks the question a complaint raises, and shortens advice without changing it', () => {
    expect(whyQuestion('This tap has been dripping since March.')).toBe('Why was this tap dripping?');
    expect(whyQuestion('I bought a new washer.')).toBeNull();
    expect(imperative('Then wipe it, slowly, before you test the edge.')).toBe('Wipe it');
  });
});

describe('a common length for the ways in', () => {
  const way = (label: string, min: number, max: number): Opener => ({ kind: 'line', label, hypothesis: '', min, max, build: () => {} });
  it('leaves out a line that cannot be said before the handoff, instead of losing the whole cut', () => {
    const ways = [way('noise', 1.6, 2.66), way('result', 1.6, 3), way('line', 2.76, 3.1)], at = commonLength(ways, 2.8);
    expect(at).toBeLessThan(2.76);
    expect(inTime(ways, at).map((w) => w.label)).toEqual(['noise', 'result']);
    expect(inTime([way('line', 3, 4)], 2.8)).toHaveLength(1);
  });
});
