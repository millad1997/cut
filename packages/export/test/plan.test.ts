import { describe, expect, it } from 'vitest';
import { decodeScales, outputFps, planRender, sequenceFrame, splitFrames, contentHash } from '../src/plan.ts';
import { clock } from '../src/formats.ts';
import { project, shape, video } from './builders.ts';
import { DEFAULT_RENDER, type Asset, type Clip, type Project } from '@cut/core';
import type { Format } from '../src/formats.ts';

const clip4k: Asset = { id: 'big', kind: 'video', name: 'big', origin: 'import', file: { path: '/x/big.mov', scope: 'original', hash: 'h1' }, video: { width: 3840, height: 2160, rotation: 0, durationSec: 60, fps: 30, vfr: false, startSec: 0, hdr: false, alpha: false }, derived: {}, offline: false, rights: { provenance: 'test', allowed: {} }, tags: [], testAsset: true, meta: {} };

describe('splitFrames', () => {
  it('covers every frame once and always stops at the handoff', () => {
    for (const [total, marks] of [[300, []], [301, [70]], [44, [43]], [10, []], [900, [1, 899]], [450, [45]]] as [number, number[]][]) {
      const parts = splitFrames(total, 45, marks);
      expect(parts[0][0]).toBe(0);
      expect(parts.at(-1)![1]).toBe(total);
      parts.forEach(([a, b], i) => { expect(b).toBeGreaterThan(a); if (i) expect(a).toBe(parts[i - 1][1]); });
      for (const m of marks) expect(parts.some(([a]) => a === m)).toBe(true);
    }
  });
  it('keeps earlier boundaries when the cut gets longer', () => {
    const a = splitFrames(300, 45, [70]), b = splitFrames(410, 45, [70]);
    expect(b.slice(0, a.length - 1)).toEqual(a.slice(0, -1));
  });
});

describe('frame rates', () => {
  it('recognises broadcast rates and keeps whole ticks per frame', () => {
    expect(outputFps({ num: 30, den: 1 }, 29.97)).toEqual({ num: 30000, den: 1001 });
    expect(outputFps({ num: 30, den: 1 }, undefined)).toEqual({ num: 30, den: 1 });
    for (const f of [{ num: 30, den: 1 }, { num: 24000, den: 1001 }, { num: 60, den: 1 }]) { const c = clock(f); expect((c.timescale * f.den) / f.num).toBe(c.ticks); }
    expect(() => outputFps({ num: 30, den: 1 }, 500)).toThrow(/not possible/);
  });
  it('maps output frames to sequence frames without rounding noise', () => {
    const step = 30 / 60;
    expect([0, 1, 2, 3].map((n) => sequenceFrame({ start: 10, step }, n))).toEqual([10, 10.5, 11, 11.5]);
    const ntsc = 30000 / 1001 / (30000 / 1001);
    expect(sequenceFrame({ start: 0, step: ntsc }, 12345)).toBe(12345);
  });
});

describe('decode size', () => {
  const at = (o: object, scale = 1) => decodeScales(project({ width: 1080, height: 1920, duration: 30, assets: [clip4k], visual: [[video('big', 0, 30, 1080, 1920, o)]] }), 'main', scale).big;
  it('is just large enough for the closest zoom', () => {
    // Filling 1080×1920 from 3840×2160 needs 1920/2160 = 0.89 of native height.
    expect(at({})).toBe(1);
    expect(at({}, 0.5)).toBe(0.5);
    expect(at({ fit: 'contain' })).toBe(0.375);
    expect(at({ fit: 'contain', crop: [0.4, 0, 0.3, 1] })).toBe(1);
    expect(at({ fit: 'contain', crop: { expr: 'value' } })).toBe(1);
  });
});

describe('contentHash', () => {
  it('changes with content, not with names or locks', () => {
    const p = project({ width: 100, height: 100, duration: 30, visual: [[shape(0, 30, 50, 50, '#ff0000')]] }), h = contentHash(p, 'main');
    p.sequences.main.name = 'Renamed';
    expect(contentHash(p, 'main')).toBe(h);
    const c = p.sequences.main.tracks[0].clips[0];
    if (c.kind === 'shape') c.fill = '#00ff00';
    expect(contentHash(p, 'main')).not.toBe(h);
  });
});

describe('chunk keys', () => {
  const format: Format = { container: 'mp4', encoder: 'libx264', chunkExt: 'mp4', chunkArgs: [], pixelFormat: 'rgb0', audio: [], reorders: true };
  const keys = async (p: Project, o = {}) => (await planRender({ project: p, projectDir: '/tmp', sequenceId: 'main', settings: { ...DEFAULT_RENDER, ...o } }, format)).chunks.map((c) => c.key);
  const changed = async (a: Project, edit: (clips: Clip[], p: Project) => void) => { const b = structuredClone(a); edit(b.sequences.main.tracks[0].clips, b); const x = await keys(a), y = await keys(b); return y.flatMap((k, i) => (k === x[i] ? [] : [i])); };
  const cut = { type: 'dissolve' as const, frames: 20 };
  const p = project({ width: 100, height: 100, duration: 180, visual: [[shape(0, 100, 50, 50, '#ff0000', { out: cut }), shape(92, 88, 50, 50, '#0000ff')]] });
  it('follow exactly the frames an edit touches', async () => {
    expect(await changed(p, (c) => { if (c[1].kind === 'shape') c[1].fill = '#00ff00'; })).toEqual([2, 3]);
    expect(await changed(p, (c) => { c[0].name = 'x'; c[0].locked = true; c[0].beat = 'hook'; })).toEqual([]);
    expect(await changed(p, (_c, q) => { q.sequences.main.background = '#111111'; })).toEqual([0, 1, 2, 3]);
  });
  it('notice that removing an overlapping clip changes how the one before it leaves', async () => {
    // Frames 80–90 are in chunk 1; the removed clip starts later, at 92.
    expect(await changed(p, (c) => { c.pop(); })).toEqual([0, 1, 2, 3]);
  });
  it('depend on size and captions but not on sound settings', async () => {
    const base = await keys(p);
    expect(await keys(p, { music: 'none', stems: true })).toEqual(base);
    expect((await keys(p, { scale: 0.5 }))[0]).not.toBe(base[0]);
    expect((await keys(p, { captions: 'none' }))[0]).not.toBe(base[0]);
  });
});
