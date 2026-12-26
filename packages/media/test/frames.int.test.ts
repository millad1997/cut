import { afterAll, describe, expect, it } from 'vitest';
import { loadImage, createCanvas } from '@napi-rs/canvas';
import { frameAt, openFrameReader } from '../src/frames.ts';
import { alphaWebm, cfr, readBarcode, rotated, truncated, vfr, vfrKept } from './testmedia.ts';

const readers: { close(): void }[] = [];
afterAll(() => readers.forEach((r) => r.close()));
const open = (f: string, w: number, h: number, extra = {}) => { const r = openFrameReader(f, { width: w, height: h, ...extra }); readers.push(r); return r; };
const shown = (sec: number) => vfrKept.filter((i) => i / 30 <= sec + 0.0015).at(-1) ?? vfrKept[0];

describe('frame reader', () => {
  it('returns every frame of a constant-rate file in order with one ffmpeg start', async () => {
    const r = open(await cfr(), 480, 270);
    for (let i = 0; i < 180; i++) {
      const f = await r.frameAt(i / 30);
      expect(readBarcode(f.data, 480, 270)).toBe(i);
      expect(f.t0).toBeCloseTo(i / 30, 3);
    }
    expect(r.starts).toBe(1);
  });
  it('seeks exactly, forwards and backwards, inside a long GOP', async () => {
    const r = open(await cfr(), 480, 270);
    for (const i of [120, 3, 177, 60, 59, 58, 57, 0, 179, 90]) expect(readBarcode((await r.frameAt((i + 0.5) / 30)).data, 480, 270)).toBe(i);
  });
  it('plays backwards without seeking for each frame', async () => {
    const r = open(await cfr(), 240, 136, { keep: 16 });
    for (let i = 150; i >= 60; i--) expect(readBarcode((await r.frameAt(i / 30)).data, 240, 136)).toBe(i);
    expect(r.starts).toBeLessThan(15);
  });
  it('shows the right picture of a variable-rate file, including across a long gap', async () => {
    const r = open(await vfr(), 480, 270);
    for (let s = 0; s < 8; s += 1 / 60) expect(readBarcode((await r.frameAt(s)).data, 480, 270), `at ${s.toFixed(3)}s`).toBe(shown(s));
    const jump = open(await vfr(), 480, 270);
    for (const s of [4.5, 1.21, 4.81, 7.9, 3.4, 0]) expect(readBarcode((await jump.frameAt(s)).data, 480, 270), `at ${s}s`).toBe(shown(s));
  });
  it('holds the last picture after the end and the first before the start', async () => {
    const r = open(await cfr(), 480, 270);
    const last = await r.frameAt(99);
    expect(readBarcode(last.data, 480, 270)).toBe(179);
    expect(last.t1).toBe(Infinity);
    expect(readBarcode((await r.frameAt(-1)).data, 480, 270)).toBe(0);
  });
  it('turns rotated phone video upright', async () => {
    const png = await loadImage(await frameAt(await rotated(), 0.5));
    expect([png.width, png.height]).toEqual([270, 480]);
  });
  it('keeps colours through the round trip', async () => {
    const f = await open(await cfr(), 480, 270).frameAt(1);
    const px = (x: number) => Array.from(f.data.subarray((200 * 480 + x) * 4, (200 * 480 + x) * 4 + 3));
    for (const [x, want] of [[60, [200, 40, 40]], [180, [40, 180, 60]], [300, [40, 60, 200]], [420, [128, 128, 128]]] as const) {
      px(x).forEach((v, i) => expect(Math.abs(v - want[i]), `x=${x} ${px(x)}`).toBeLessThanOrEqual(4));
    }
  });
  it('keeps transparency of VP9 with alpha', async () => {
    const f = await open(await alphaWebm(), 160, 160).frameAt(0.5);
    expect(f.data[(80 * 160 + 20) * 4 + 3]).toBeGreaterThan(250);
    expect(f.data[(80 * 160 + 140) * 4 + 3]).toBeLessThan(5);
  });
  it('reads a cut-off copy up to where it ends, then holds', async () => {
    const r = open(await truncated(), 480, 270);
    const f = await r.frameAt(9);
    expect(readBarcode(f.data, 480, 270)).toBeGreaterThan(100);
  });
  it('falls back to software decoding when the hardware decoder is refused', async () => {
    process.env.CUT_HWDEC = '1';
    try {
      const r = open(await cfr(), 240, 136);
      expect(readBarcode((await r.frameAt(2)).data, 240, 136)).toBe(60);
      expect(readBarcode((await r.frameAt(5)).data, 240, 136)).toBe(150);
    } finally { delete process.env.CUT_HWDEC; }
  });
  it('scales down on request', async () => {
    const img = await loadImage(await frameAt(await cfr(), 1, { width: 120 }));
    expect(img.width).toBe(120);
    const c = createCanvas(1, 1); c.getContext('2d').drawImage(img, 0, 0);
  });
});
