import { createCanvas } from '@napi-rs/canvas';
import { registerFonts } from '@cut/renderer/node.ts';
import { describe as group, expect, it } from 'vitest';
import { classify, stepsIn } from '../src/camera.ts';
import { contrast } from '@cut/director';
import { gradeTowards, groundFrom, paletteOf, toneOf, typicalPixels } from '../src/colour.ts';
import { framingFromFaces } from '../src/framing.ts';
import { emOf, lookOf, weightNumber, weightOf } from '../src/glyphs.ts';
import { rhythmOf, shotsOf, transitionsOf } from '../src/measure.ts';
import { windowsFor } from '../src/scan.ts';
import { pool, share, spread } from '../src/stats.ts';
import { Follow, onePlace, summarise, type Cue } from '../src/text.ts';
import { findJoins } from '../src/transitions.ts';
import { gradePixels } from '@cut/renderer/grade.ts';
import { film, mixPx, world } from './small.ts';

group('statistics', () => {
  it('gives a range for the median that narrows with more values and is everything for a few', () => {
    const few = spread([1, 2, 9]), many = spread(Array.from({ length: 101 }, (_, i) => i));
    expect([few.lo, few.median, few.hi]).toEqual([1, 2, 9]);
    expect(many.median).toBe(50);
    expect(many.lo).toBeGreaterThan(38); expect(many.hi).toBeLessThan(62);
  });
  it('never claims certainty from nothing', () => { expect(share(0, 0)).toMatchObject({ lo: 0, hi: 1, n: 0 }); expect(share(5, 5).lo).toBeLessThan(0.75); });
  it('counts references equally, however many shots each has', () => {
    const p = pool([spread(Array(100).fill(1)), spread([5, 5, 5])]);
    expect(p.median).toBeGreaterThan(1); expect(p.median).toBeLessThanOrEqual(5);
    expect([p.lo, p.hi]).toEqual([1, 5]);
  });
  it('keeps values sorted, so the order of the edit is not stored', () => { expect(spread([3, 1, 2]).values).toEqual([1, 2, 3]); });
});

group('transitions', () => {
  const A = world(1), B = world(2), C = world(3);
  it('tells a cut, a dissolve, a dip and a wipe apart and measures how long they take', () => {
    const joins = (draw: Parameters<typeof film>[1], n: number, cuts: number[] = []) => findJoins(film(n, draw), cuts).map((j) => [j.kind, Math.round(j.t * 30), Math.round(j.seconds * 30)]);
    expect(joins((i, x, y) => (i < 40 ? A : B)(x, y), 80, [40 / 30])).toEqual([['cut', 40, 0]]);
    const dissolve = joins((i, x, y) => mixPx(A(x, y), C(x, y), Math.min(1, Math.max(0, (i - 30) / 20))), 80);
    expect(dissolve[0][0]).toBe('dissolve'); expect(dissolve).toHaveLength(1); expect(Math.abs((dissolve[0][1] as number) - 40)).toBeLessThan(3); expect(Math.abs((dissolve[0][2] as number) - 20)).toBeLessThan(5);
    const dip = joins((i, x, y) => mixPx([0, 0, 0], (i < 40 ? A : B)(x, y), Math.min(1, Math.abs(i - 40) / 10)), 80);
    expect(dip.map((d) => d[0])).toEqual(['dip']);
    expect(joins((i, x, y) => (x < ((i - 30) / 20) * 160 ? B : A)(x, y), 80).map((d) => d[0])).toEqual(['wipe']);
  });
  it('does not call a panning camera or a still picture a transition', () => {
    expect(findJoins(film(90, (i, x, y) => A(x + i * 1.2, y)), [])).toEqual([]);
    expect(findJoins(film(60, (_i, x, y) => A(x, y)), [])).toEqual([]);
  });
});

group('camera', () => {
  const W = world(4), read = (s: ReturnType<typeof film>, sec: number) => classify(stepsIn(s, 0, sec), 0, sec, 10);
  it('measures a push in percent per second', () => {
    const m = read(film(60, (i, x, y) => { const z = Math.exp(-0.03 * (i / 30)); return W(80 + (x - 80) * z, 44 + (y - 44) * z); }), 2);
    expect(m.move).toBe('push'); expect(m.push).toBeGreaterThan(2.6); expect(m.push).toBeLessThan(3.4);
  });
  it('measures a pan in widths per second and a still shot as still', () => {
    const pan = read(film(60, (i, x, y) => W(x + (i / 30) * 32, y)), 2);
    expect(pan.move).toBe('pan'); expect(pan.pan).toBeCloseTo(0.2, 1);
    expect(read(film(45, (_i, x, y) => W(x, y)), 1.5).move).toBe('still');
  });
  it('hears the hands behind a handheld shot, even while somebody walks through it', () => {
    const shake = (i: number) => [Math.sin(i * 0.5) * 0.7 + Math.sin(i * 0.83) * 0.5, Math.cos(i * 0.61) * 0.6];
    const m = read(film(75, (i, x, y) => { const [dx, dy] = shake(i); return Math.abs(x - i * 2) < 9 && y > 30 ? [230, 40, 40] : W(x + dx, y + dy); }), 2.5);
    expect(m.move).toBe('handheld'); expect(m.shake).toBeGreaterThan(1.5);
  });
  it('says unclear when there is nothing to see', () => { expect(read(film(45, () => [90, 90, 90]), 1.5).move).toBe('unclear'); });
});

group('colour', () => {
  it('finds settings that bring a picture to the wanted tone', () => {
    const px = typicalPixels(), goal = (() => { const c = new Uint8ClampedArray(px); gradePixels(c, { exposure: -0.3, contrast: 0.2, saturation: 0.6, temperature: 0.2 }); return toneOf(c); })();
    const p = gradeTowards(px, goal), out = new Uint8ClampedArray(px);
    gradePixels(out, p);
    const now = toneOf(out);
    for (const k of ['brightness', 'contrast', 'saturation', 'warmth'] as const) expect(Math.abs(now[k] - goal[k])).toBeLessThan(0.02);
  });
  it('does nothing at 0 percent, and black and white means no colour at all', () => {
    expect(gradeTowards(typicalPixels(), { brightness: 0.1, contrast: 0.9, saturation: 0.6, warmth: 0.4 }, 0)).toEqual({ exposure: 0, contrast: 0, saturation: 1, temperature: 0 });
    expect(gradeTowards(typicalPixels(), { brightness: 0.42, contrast: 0.73, saturation: 0, warmth: 0 }).saturation).toBe(0);
  });
  it('keeps skin looking like skin, however far away the reference is', () => {
    for (const want of [{ brightness: 0.8, contrast: 0.95, saturation: 0.5, warmth: 0.4 }, { brightness: 0.15, contrast: 0.3, saturation: 0.05, warmth: -0.3 }]) {
      const p = gradeTowards(typicalPixels(), want);
      for (const skin of [[232, 190, 160], [122, 78, 54]]) { const c = Uint8ClampedArray.from([...skin, 255]); gradePixels(c, p); expect(c[0], `${skin} became ${[...c]}`).toBeGreaterThan(c[2]); expect((c[0] - c[2]) / c[0]).toBeLessThan((skin[0] - skin[2]) / skin[0] + 0.2); }
    }
  });
  it('makes a ground words can stand on from any main colour', () => {
    for (const main of ['#ff2200', '#ffee00', '#808080', '#102040', '#f0f0f0']) { expect(contrast(groundFrom([{ hex: main, share: 0.6 }], false)!, '#ffffff'), main).toBeGreaterThan(9); expect(contrast(groundFrom([{ hex: main, share: 0.6 }], true)!, '#111214'), main).toBeGreaterThan(9); }
    expect(groundFrom([], true)).toBeNull(); expect(groundFrom([{ hex: '#777777', share: 0.5 }, { hex: '#2266aa', share: 0.4 }], false)).toBe(groundFrom([{ hex: '#2266aa', share: 0.4 }], false));
  });
  it('lists the main colours by how much they cover', () => { const p = paletteOf([...Array(6).fill([200, 30, 30]), ...Array(3).fill([20, 20, 200]), [240, 240, 240]]); expect(p[0]).toMatchObject({ share: 0.6 }); expect(p).toHaveLength(3); });
});

group('letters', () => {
  registerFonts();
  const draw = (o: { family: string; weight: number; size?: number; box?: string; outline?: string; busy?: boolean; text?: string }) => {
    const size = o.size ?? 60, c = createCanvas(900, 260), x = c.getContext('2d'), text = o.text ?? 'Weekend plans';
    x.fillStyle = '#4a6a55'; x.fillRect(0, 0, 900, 260);
    if (o.busy) for (let i = 0; i < 400; i++) { x.fillStyle = `hsl(${(i * 47) % 360} 40% ${20 + ((i * 13) % 50)}%)`; x.fillRect((i * 137) % 900, (i * 61) % 260, 34, 22); }
    x.font = `${o.weight} ${size}px "${o.family}"`; x.textBaseline = 'alphabetic';
    const w = x.measureText(text).width;
    if (o.box) { x.fillStyle = o.box; x.fillRect(80 - 20, 150 - size, w + 40, size * 1.35); }
    if (o.outline) { x.lineJoin = 'round'; x.lineWidth = size * 0.17; x.strokeStyle = o.outline; x.strokeText(text, 80, 150); }
    x.fillStyle = '#ffffff'; x.fillText(text, 80, 150);
    const m = x.measureText(text), y0 = Math.floor(150 - m.actualBoundingBoxAscent), y1 = Math.ceil(150 + m.actualBoundingBoxDescent);
    return { look: lookOf({ data: x.getImageData(0, 0, 900, 260).data, width: 900, height: 260 }, [79, y0 - 1, Math.ceil(81 + w), y1 + 1], size), em: emOf(text, y1 - y0), size };
  };
  it('reads the weight of letters from their stems', () => {
    for (const [family, weight, name] of [['Inter', 400, 'regular'], ['Geist', 700, 'bold'], ['Inter', 900, 'heavy'], ['DM Sans', 500, 'regular']] as const) { const d = draw({ family, weight }); expect(weightOf(d.look!.stem / d.size), `${family} ${weight}`).toBe(name); expect(Math.abs(weightNumber(d.look!.stem / d.size) - weight)).toBeLessThan(130); }
  });
  it('tells a panel, an outline, a plain ground and bare letters apart', () => {
    expect(draw({ family: 'Inter', weight: 700, busy: true, box: '#101010' }).look?.on).toBe('box');
    expect(draw({ family: 'Inter', weight: 800, busy: true, outline: '#000000' }).look?.on).toBe('outline');
    expect(draw({ family: 'Inter', weight: 700 }).look?.on).toBe('plain');
    expect(draw({ family: 'Inter', weight: 800, busy: true }).look?.on).toBe('bare');
  });
  it('works out the type size from the height of the ink', () => { for (const text of ['Weekend plans', 'SUMMER', 'sauce', 'type']) { const d = draw({ family: 'Inter', weight: 600, text }); expect(d.em / d.size, text).toBeGreaterThan(0.9); expect(d.em / d.size, text).toBeLessThan(1.12); } });
  it('follows captions by their outline and sees when the words change', () => {
    const w = 360, h = 200, f = new Follow(w, h, { y0: 0.4, y1: 0.6, em: 0.18 }), c = createCanvas(w, h), x = c.getContext('2d');
    ['ONE THING', 'BEFORE YOU', '', 'BUY A LAMP'].forEach((t, k) => { for (let i = 0; i < 12; i++) { x.fillStyle = '#223'; x.fillRect(0, 0, w, h); x.fillStyle = '#445'; x.fillRect((i * 9 + k * 40) % w, 0, 60, h); x.fillStyle = '#fff'; x.font = '900 36px "Inter"'; x.textAlign = 'center'; x.fillText(t, w / 2, 112); const d = x.getImageData(0, 0, w, h).data; f.add(Uint8Array.from({ length: w * h }, (_, q) => d[q * 4])); } });
    expect(f.spans(12)).toEqual([[0, 12], [12, 24], [36, 48]]);
  });
  it('counts words once when a smeared frame made one place look like two', () => {
    const a = { seen: 12 }, ghost = { seen: 1 }, cue = (zone: { seen: number }, from: number, y = 0.6) => ({ zone, from, to: from + 0.8, box: [0.3, y, 0.4, 0.05] as [number, number, number, number] });
    expect(onePlace([cue(ghost, 0), cue(a, 0), cue(a, 1), cue(ghost, 1), cue(ghost, 1, 0.2)])).toEqual([cue(a, 0), cue(a, 1), cue(ghost, 1, 0.2)]);
  });
  it('leaves out a mark that never goes away and notices capitals', () => {
    const cue = (zone: object, from: number, to: number, o: Partial<Cue> = {}): Cue & { zone: object } => ({ zone, from, to, words: 2, chars: [10], upper: 9, letters: 9, em: 90, box: [0.3, 0.6, 0.4, 0.04], lefts: [0.3], rights: [0.7], look: null, stem: 0.15, ...o }), a = {}, mark = {};
    const g = summarise([cue(mark, 0, 20, { em: 30 }), ...Array.from({ length: 9 }, (_, i) => cue(a, i * 2, i * 2 + 1))], 20);
    expect(g.data).toMatchObject({ cues: 9, caps: { value: 1 }, weight: 'bold' });
    expect(g.notes.join(' ')).toMatch(/logo or a name, was left out/);
  });
});

group('rhythm, framing and sampling', () => {
  const join = (t: number, kind: 'cut' | 'dissolve' = 'cut') => ({ t, kind, seconds: kind === 'cut' ? 0 : 0.5, from: t, to: t });
  it('compares cuts on the beat with chance', () => {
    const joins = [1, 2, 3, 4, 5, 6].map((t) => join(t)), win = { from: 0, to: 7 }, beats = Array.from({ length: 14 }, (_, i) => i / 2), heard = { group: { certainty: 'good' as const, data: null, notes: [] }, beats, pulse: 0.9, bpm: 120, speech: null };
    const r = rhythmOf(shotsOf(joins, win, true), joins, heard, 7);
    expect(r).toMatchObject({ first: 1, beats: { bpm: 120, on: { value: 1 }, chance: 0.32 } });
    expect(r.shots.values).toEqual([1, 1, 1, 1, 1, 1, 1]);
  });
  it('ignores shots cut off by the edge of a sampled stretch', () => { expect(shotsOf([join(12), join(15)], { from: 10, to: 20 }, false).filter((s) => s.whole)).toHaveLength(1); });
  it('counts transitions by kind', () => { expect(transitionsOf([join(1), join(2, 'dissolve')])).toMatchObject({ n: 2, counts: { cut: 1, dissolve: 1, whip: 0 }, seconds: { median: 0.5 } }); });
  it('samples long files evenly from start to end', () => { const w = windowsFor(3600); expect(w).toHaveLength(6); expect(w[0].from).toBe(0); expect(w.at(-1)!.to).toBe(3600); expect(windowsFor(90)).toEqual([{ from: 0, to: 90 }]); });
  it('describes the largest face and the room above it', () => {
    const f = framingFromFaces({ faces: [0, 1, 2, 3].map((t) => ({ t, faces: t < 3 ? [{ box: [0.4, 0.2, 0.2, 0.3], score: 0.9 }, { box: [0.1, 0.3, 0.05, 0.08], score: 0.8 }] : [] })) }, [{ from: 0, to: 10 }]).data!;
    expect(f).toMatchObject({ basis: 'faces', seen: { value: 0.75 }, size: { median: 0.3 }, people: 2 });
    expect(f.headroom!.median).toBeCloseTo(0.095, 2);
  });
});
