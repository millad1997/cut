import { describe, expect, it } from 'vitest';
import { captionClips, FPS_30, makeTrack, type Clip, type Transition } from '@cut/core';
import { clipBounds, EFFECT_PARAMS, NODE_PARAMS, TEXTURE_PARAMS } from '../src/index.ts';
import { parseColour } from '../src/colour.ts';
import { nodeHost } from '../src/node.ts';
import { parsePath, polyLength, trimPolys } from '../src/path.ts';
import { invert3, project as project3, tiltMatrix } from '../src/warp.ts';
import { clip, project, sequence, shot, style, testHost, text } from './scene.ts';
import { close, draw } from './draw.ts';

const fill = (id: string, color: string, o: object = {}): Clip => clip('texture', id, { texture: 'solid', colors: [color], ...o });
const placed = (o: object = {}) => ({ x: 540, y: 960, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1, ...o });
const RED = [255, 0, 0, 255], BLUE = [0, 0, 255, 255], BLACK = [0, 0, 0, 255];

describe('stacking', () => {
  it('draws tracks bottom to top, skips hidden and disabled clips, and respects clip times', () => {
    const p = project(), s = sequence(p, [[fill('a', '#ff0000')], [fill('b', '#0000ff', { start: 10, duration: 10 })]], { background: '#000000' });
    expect(draw(p, 5, { scale: 0.1 }).at(500, 500)).toEqual(RED);
    expect(draw(p, 10, { scale: 0.1 }).at(500, 500)).toEqual(BLUE);
    expect(draw(p, 20, { scale: 0.1 }).at(500, 500)).toEqual(RED);
    expect(draw(p, 100, { scale: 0.1 }).at(500, 500)).toEqual(BLACK);
    s.tracks[1].hidden = true;
    expect(draw(p, 12, { scale: 0.1 }).at(500, 500)).toEqual(RED);
  });
  it('fades a group as one picture', () => {
    const p = project();
    sequence(p, [[clip('shape', 's', { shape: 'rect', box: [400, 400], fill: '#ff0000', stroke: { color: '#00ff00', width: 80 }, transform: placed({ opacity: 0.5 }) })]], { background: '#000000' });
    // Under the outline there must be no trace of the fill.
    expect(close(draw(p, 0).at(760 - 25, 960), [0, 128, 0, 255], 3)).toBe(true);
  });
  it('places nested sequences and crops them to their frame', () => {
    const p = project();
    sequence(p, [[fill('x', '#ff0000', { transform: placed({ x: 540 }), box: [3000, 3000] })]], { id: 'in', duration: 60 });
    sequence(p, [[clip('sequence', 'n', { sequenceId: 'in', box: [540, 960], transform: placed() })]], { background: '#000000' });
    const s = draw(p, 3, { scale: 0.25 });
    expect(s.at(540, 960)).toEqual(RED);
    expect(s.at(200, 960)).toEqual(BLACK);
    expect(clipBounds(p, 'main', 'n', 0, testHost())).toEqual([270, 480, 540, 960]);
  });
  it('stops at sequences that contain themselves', () => {
    const p = project();
    sequence(p, [[clip('sequence', 'n', { sequenceId: 'main', box: [900, 1600] })]]);
    expect(draw(p, 0, { scale: 0.1 }).report.warnings[0]).toMatch(/contain themselves/);
  });
  it('leaves the background out when transparency is wanted', () => {
    const p = project();
    sequence(p, [[]]);
    expect(draw(p, 0, { scale: 0.1, transparent: true }).at(5, 5)[3]).toBe(0);
  });
});

describe('repeatability', () => {
  it('draws a frame the same way alone, after its neighbours, and in reverse', () => {
    const p = project(), words = 'Six friends. Eight weekends. Can we even go?'.split(' ').map((t, i) => ({ text: t, t0: i * 0.25, t1: i * 0.25 + 0.2 }));
    sequence(p, [
      [clip('texture', 'g', { texture: 'gradient', colors: ['#112244', '#886644'], duration: 180 })],
      [shot('s', { device: 'phone', box: [700, 1515], highlights: [{ anchorId: 'title', style: 'ring', color: '#ff0000', from: 5, to: 60, pad: 8 }] })],
      [clip('particles', 'c', { emitter: 'confetti', count: 60, colors: ['#fff', '#fa0'] })],
      [text('t', 'Six friends. Eight weekends.', { style: style({ shadow: { color: 'rgba(0,0,0,0.6)', blur: 30, x: 0, y: 6 } }), animIn: { type: 'rise', frames: 8, stagger: 1, by: 'word' } })],
    ], {}, [makeTrack('caption', 'C', captionClips(words, FPS_30))]);
    const frames = [0, 6, 14, 15, 16], alone = frames.map((f) => draw(p, f, { scale: 0.5 }).data);
    for (const order of [frames, [...frames].reverse()]) {
      const host = testHost();
      for (const f of order) expect(Buffer.from(draw(p, f, { scale: 0.5 }, host).data).equals(Buffer.from(alone[frames.indexOf(f)])), `frame ${f}`).toBe(true);
    }
  });
});

describe('transitions', () => {
  const pair = (t: Partial<Transition>, out?: Partial<Transition>) => { const p = project(); sequence(p, [[fill('a', '#ff0000', { duration: 30, out: out && { frames: 10, ...out } }), fill('b', '#0000ff', { start: 20, duration: 40, in: { frames: 10, ...t } })]], { background: '#000000' }); return p; };
  it('mixes overlapping neighbours without a dip in brightness', () => {
    const s = draw(pair({ type: 'dissolve', ease: 'linear' }, { type: 'dissolve' }), 24, { scale: 0.1 }).at(540, 960), share = 5 / 11;
    expect(close(s, [255 * (1 - share), 0, 255 * share, 255], 2)).toBe(true);
  });
  it('keeps a moving transition inside the picture frame, and cuts plainly between frames of different shape', () => {
    const p = project(), box = { x: 540, y: 1200, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 }; // the picture spans 90–990 × 700–1700
    const solid = (id: string, color: string, start: number, duration: number, size: [number, number], o = {}) => clip('texture', id, { texture: 'solid', colors: [color], start, duration, box: size, transform: box, ...o });
    for (const type of ['zoom', 'whip', 'slide', 'match'] as const) for (const dir of ['in', 'out', 'left', 'up'] as const) {
      sequence(p, [[solid('a', '#ff0000', 0, 30, [900, 1000]), solid('b', '#0000ff', 20, 40, [900, 1000], { in: { type, frames: 10, dir } })]], { background: '#ffffff' });
      for (const f of [21, 24, 26, 29]) {
        const s = draw(p, f);
        for (const [x, y] of [[540, 640], [40, 1200], [1040, 1200], [540, 1780]]) expect(close(s.at(x, y), [255, 255, 255, 255]), `${type} ${dir} frame ${f} spilled to ${x},${y}`).toBe(true);
        expect(close(s.at(540, 1200), [255, 255, 255, 255]), `${type} ${dir} frame ${f} left a hole`).toBe(false);
      }
    }
    sequence(p, [[solid('a', '#ff0000', 0, 30, [900, 1000]), solid('b', '#0000ff', 20, 40, [900, 500], { in: { type: 'zoom', frames: 10, dir: 'in' } })]], { background: '#ffffff' });
    expect(close(draw(p, 19).at(540, 760), [255, 0, 0, 255])).toBe(true);
    expect(close(draw(p, 20).at(540, 760), [255, 255, 255, 255])).toBe(true);
    expect(close(draw(p, 20).at(540, 1200), [0, 0, 255, 255])).toBe(true);
  });
  it('keeps the frame covered through every moving transition', () => {
    for (const type of ['whip', 'zoom', 'slide', 'blur', 'match', 'wipe'] as const) for (let f = 20; f < 30; f += 3) {
      const s = draw(pair({ type }), f, { scale: 0.1 });
      for (const [x, y] of [[4, 4], [1070, 4], [540, 960], [4, 1910], [1070, 1910]]) { const [r, , b] = s.at(x, y); expect(r + b, `${type} at frame ${f}, ${x},${y}`).toBeGreaterThan(type === 'slide' ? 150 : 235); }
    }
  });
  it('plays an exit on its own when nothing follows', () => {
    const p = project();
    sequence(p, [[fill('a', '#ff0000', { duration: 30, out: { type: 'dissolve', frames: 9, ease: 'linear' } })]], { background: '#000000' });
    expect(draw(p, 20, { scale: 0.1 }).at(540, 960)).toEqual(RED);
    expect(close(draw(p, 25, { scale: 0.1 }).at(540, 960), [127, 0, 0, 255], 3)).toBe(true);
  });
});

describe('effects', () => {
  it('has labelled parameters with a default inside the range', () => {
    for (const list of [...Object.values(EFFECT_PARAMS), ...Object.values(NODE_PARAMS), ...Object.values(TEXTURE_PARAMS)]) for (const d of list) {
      expect(d.label.length).toBeGreaterThan(0);
      if (typeof d.default === 'number') { expect(d.default).toBeGreaterThanOrEqual(d.min); expect(d.default).toBeLessThanOrEqual(d.max); expect(d.step).toBeGreaterThan(0); }
      const options = (d as { options?: string[] }).options;
      if (options) expect(options).toContain(d.default);
    }
  });
  it('every effect runs with its defaults and leaves a full-frame picture solid to the corners', () => {
    for (const type of Object.keys(EFFECT_PARAMS)) {
      const p = project();
      sequence(p, [[clip('image', 'i', { assetId: 'photo', effects: [{ id: 'e', type }] })]]);
      const s = draw(p, 7, { scale: 0.1, transparent: true });
      expect(s.report.warnings, type).toEqual([]);
      if (type !== 'rounded') for (const [x, y] of [[4, 4], [1074, 4], [4, 1914], [1074, 1914]]) expect(s.at(x, y)[3], `${type} at ${x},${y}`).toBe(255);
    }
  });
  it('inverting twice gives the picture back', () => {
    const p = project(), make = (effects: object[]) => { sequence(p, [[clip('image', 'i', { assetId: 'photo', effects })]]); return draw(p, 0, { scale: 0.2 }).data; };
    const e = { type: 'invert', params: { amount: 1 } };
    expect(Buffer.from(make([])).equals(Buffer.from(make([{ id: 'a', ...e }, { id: 'b', ...e }])))).toBe(true);
  });
  it('an adjustment changes what is below it and nothing above', () => {
    const p = project();
    sequence(p, [[fill('a', '#ff0000')], [clip('adjustment', 'adj', { box: [1080, 960], transform: placed({ y: 480 }), effects: [{ id: 'i', type: 'invert' }] })], [clip('shape', 'top', { shape: 'rect', box: [200, 200], fill: '#ff0000', transform: placed({ y: 300 }) })]]);
    const s = draw(p, 0, { scale: 0.5 });
    expect(s.at(100, 100)).toEqual([0, 255, 255, 255]);
    expect(s.at(540, 300)).toEqual(RED);
    expect(s.at(100, 1500)).toEqual(RED);
  });
  it('fades an adjustment in and lets a matte limit it', () => {
    const p = project(), adj = (o: object) => clip('adjustment', 'adj', { effects: [{ id: 'i', type: 'invert' }], ...o });
    sequence(p, [[fill('a', '#ff0000')], [adj({ in: { type: 'whip', frames: 9, ease: 'linear' } })]]);
    expect(close(draw(p, 4, { scale: 0.1 }).at(540, 960), [128, 128, 128, 255], 3)).toBe(true);
    sequence(p, [[fill('a', '#ff0000')], [clip('shape', 'm', { shape: 'rect', box: [400, 400], fill: '#fff', enabled: false })], [adj({ mask: { type: 'clip', clipId: 'm' } })]]);
    const s = draw(p, 0, { scale: 0.1 });
    expect(s.at(540, 960)).toEqual([0, 255, 255, 255]);
    expect(s.at(100, 100)).toEqual(RED);
  });
  it('lines up graph branches of different size', () => {
    const p = project(), node = (id: string, type: string, params = {}) => ({ id, type, params });
    const graph = { nodes: [node('i', 'input'), node('s', 'drop-shadow', { blur: 40, opacity: 1 }), node('m', 'merge'), node('o', 'output')], edges: [{ from: 'i', to: 's' }, { from: 's', to: 'm' }, { from: 'i', to: 'm', port: 'over' }, { from: 'm', to: 'o' }] };
    sequence(p, [[fill('a', '#ff0000', { box: [400, 400], transform: placed(), graph })]], { background: '#ffffff' });
    const s = draw(p, 0, { scale: 0.5 });
    expect(s.at(345, 765)).toEqual(RED);
    expect(s.at(735, 1155)).toEqual(RED);
    expect(s.at(540, 1172)[0]).toBeLessThan(200);
  });
  it('evaluates a graph, and survives loops and missing wires', () => {
    const p = project(), node = (id: string, type: string, params = {}) => ({ id, type, params }), wire = (from: string, to: string, port = 'in') => ({ from, to, port });
    const make = (nodes: object[], edges: object[]) => { sequence(p, [[fill('a', '#ff0000', { graph: { nodes, edges } })]], { background: '#000000' }); return draw(p, 0, { scale: 0.1 }); };
    expect(make([node('i', 'input'), node('s', 'solid', { color: '#0000ff' }), node('m', 'merge', { mix: 1, mode: 'add' }), node('o', 'output')], [wire('i', 'm'), wire('s', 'm', 'over'), wire('m', 'o')]).at(500, 500)).toEqual([255, 0, 255, 255]);
    const loop = make([node('a', 'invert'), node('b', 'invert'), node('o', 'output')], [wire('a', 'b'), wire('b', 'a'), wire('a', 'o')]);
    expect(loop.report.warnings.join(' ')).toMatch(/loops back/);
    expect(loop.at(500, 500)).toEqual(RED);
  });
});

describe('masks', () => {
  const masked = (mask: object, extra: Clip[][] = []) => { const p = project(); sequence(p, [...extra, [fill('a', '#ff0000', { mask })]], { background: '#000000' }); return draw(p, 0, { scale: 0.25 }); };
  it('cuts to a shape, inverts and feathers', () => {
    const rect = [0.25, 0.25, 0.5, 0.5];
    expect(masked({ type: 'ellipse', rect }).at(540, 960)).toEqual(RED);
    expect(masked({ type: 'ellipse', rect }).at(290, 500)).toEqual(BLACK);
    expect(masked({ type: 'rect', rect, invert: true }).at(540, 960)).toEqual(BLACK);
    const edge = masked({ type: 'rect', rect, feather: 60 }).at(270, 960)[0];
    expect(edge).toBeGreaterThan(80); expect(edge).toBeLessThan(180);
    expect(masked({ type: 'path', path: 'M0 0H1V0.5H0Z' }).at(540, 1400)).toEqual(BLACK);
  });
  it('uses another clip as a matte even when that clip is switched off', () => {
    const matte = clip('shape', 'm', { shape: 'rect', box: [400, 400], fill: '#ffffff', enabled: false });
    expect(masked({ type: 'clip', clipId: 'm' }, [[matte]]).at(540, 960)).toEqual(RED);
    expect(masked({ type: 'clip', clipId: 'm' }, [[matte]]).at(100, 100)).toEqual(BLACK);
    expect(masked({ type: 'clip', clipId: 'nope' }).report.warnings[0]).toMatch(/not on this timeline/);
  });
});

describe('problems are reported, not hidden', () => {
  it('names missing pictures and unusable expressions, and still draws the rest', () => {
    const p = project();
    sequence(p, [[fill('bg', '#ff0000')], [clip('image', 'gone', { assetId: 'nope' })], [clip('shape', 's', { shape: 'rect', box: [100, 100], fill: '#0000ff', transform: placed({ x: { expr: 'boom(1)', base: 540 } }) })]]);
    const s = draw(p, 0);
    expect(s.report.missing).toEqual([{ type: 'image', assetId: 'nope' }]);
    expect(s.report.warnings[0]).toMatch(/boom/);
    expect(s.at(540, 960)).toEqual(BLUE);
  });
  it('says when a capture or an anchor no longer exists', () => {
    const p = project();
    sequence(p, [[shot('a', { captureId: 'old' })], [shot('b', { highlights: [{ anchorId: 'x', style: 'box', color: '#f00', from: 0, to: 50, pad: 4 }] })]]);
    expect(draw(p, 5, { scale: 0.2 }).report.warnings).toHaveLength(2);
  });
  it('explains a wrong sequence id', () => { const p = project(); sequence(p, [[]]); expect(() => draw(p, 0, {}, nodeHost(() => null), 'x')).toThrow(); });
});

describe('colours', () => {
  it('understands every way CSS writes them', () => {
    const p = project();
    sequence(p, [[]]); draw(p, 0, { scale: 0.05 });
    expect(['#f80', '#ff8800cc', 'rgba(255, 136, 0, 0.5)', 'rebeccapurple', 'hsl(120, 100%, 50%)', 'transparent'].map((c) => parseColour(c).map((v) => Math.round(v * 10) / 10)))
      .toEqual([[255, 136, 0, 1], [255, 136, 0, 0.8], [255, 136, 0, 0.5], [102, 51, 153, 1], [0, 255, 0, 1], [0, 0, 0, 0]]);
  });
});

describe('geometry', () => {
  it('reads SVG paths, including compact arcs, and trims them by length', () => {
    const circle = parsePath('M10 0a10 10 0 0110 10a10 10 0 01-10 10a10 10 0 01-10-10a10 10 0 0110-10z');
    expect(polyLength(circle[0])).toBeCloseTo(Math.PI * 20, 0);
    expect(polyLength(trimPolys(parsePath('M0 0H100'), 0.25, 0.75)[0])).toBeCloseTo(50);
    expect(() => parsePath('M0 0 L5')).toThrow(/missing numbers/);
  });
  it('tilts like CSS: positive rotY sends the right edge away', () => {
    const m = tiltMatrix(0, 40, 1000, 100, 100), top = project3(m, 200, 0), bottom = project3(m, 200, 200), left = project3(m, 0, 0), leftBottom = project3(m, 0, 200);
    expect(bottom[1] - top[1]).toBeLessThan(200);
    expect(leftBottom[1] - left[1]).toBeGreaterThan(200);
    const back = project3(invert3(m)!, top[0], top[1]);
    expect(back[0]).toBeCloseTo(200); expect(back[1]).toBeCloseTo(0);
  });
});
