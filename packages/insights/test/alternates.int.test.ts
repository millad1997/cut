/** Renders an original and its alternates with the real exporter and compares the pixels. Output lands in .cut-test/insights/render. */
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { DEFAULT_RENDER, type Cut, type Project } from '@cut/core';
import { renderSequence, StillRenderer } from '@cut/export';
import { ffmpeg, probe } from '@cut/media';
import { findDrops, proposeAlternate, type AlternateKind } from '../src/index.ts';
import { curve, makeProject } from './helpers.ts';

const dir = join(import.meta.dirname, '../../../.cut-test/insights/render');
let p: Project, cut: Cut;

beforeAll(async () => {
  mkdirSync(dir, { recursive: true });
  // Every frame of this generated clip differs from the next, so a one-frame slip shows.
  await ffmpeg(['-y', '-f', 'lavfi', '-i', 'testsrc2=s=270x480:r=30:d=60', '-f', 'lavfi', '-i', 'sine=440:r=48000:d=60', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '15', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', join(dir, 'film.mp4')]);
  for (const [i, c] of ['#224466', '#446622', '#664422'].entries()) {
    const k = createCanvas(390, 844), x = k.getContext('2d');
    x.fillStyle = c; x.fillRect(0, 0, 390, 844); x.fillStyle = '#ffffff'; x.fillRect(40 + i * 90, 300, 80, 80);
    writeFileSync(join(dir, `${'abc'[i]}.png`), k.toBuffer('image/png'));
  }
  ({ project: p, cut } = makeProject());
  const f = join(dir, 'film.mp4');
  p.assets.film.file = { path: f, scope: 'original', size: statSync(f).size };
  Object.assign(p.assets.film.video!, { width: 270, height: 480 });
  p.captures.page.viewport.dpr = 1;
}, 120_000);

const alternate = (kind: AlternateKind, sec: number) => {
  const r = proposeAlternate(p, cut, findDrops(curve([[sec, sec + 0.6, 0.3]]), p, 'main', { cut }).drops[0], { kind });
  if (!r.ok) throw new Error(r.skipped[0].why);
  return { r, project: { ...p, sequences: { ...p.sequences, ...Object.fromEntries(r.sequences.map((s) => [s.id, s])) } } as Project };
};

describe('rendered alternates', () => {
  it.each<[AlternateKind, number, [before: number, after: number][], [number, number]]>([
    ['payoff-forward', 5.8, [[30, 30], [100, 100], [160, 250], [239, 329], [240, 150], [300, 210], [331, 331], [449, 449]], [200, 200]],
    ['swap-opening', 0.3, [[60, 60], [130, 130], [270, 270], [449, 449]], [30, 30]],
    ['hold-result', 11, [[10, 10], [241, 241], [329, 329], [330, 354], [449, 473]], [340, 340]],
    ['remove-beat', 5.8, [[10, 10], [149, 149], [240, 150], [449, 359]], [200, 200]],
  ])('%s: matching frames have identical pixels', async (kind, sec, same, different) => {
    if (kind === 'remove-beat') p.sequences.main.tracks[0].clips[2].beat = 'waiting';
    const { r, project } = alternate(kind, sec), a = new StillRenderer({ project, projectDir: dir, sequenceId: 'main', width: 270 }), b = new StillRenderer({ project, projectDir: dir, sequenceId: r.cut.sequenceId, width: 270 });
    const pixels = async (s: StillRenderer, f: number) => { const i = await loadImage(await s.draw(f, 'png')), c = createCanvas(i.width, i.height), x = c.getContext('2d'); x.drawImage(i, 0, 0); return Buffer.from(x.getImageData(0, 0, i.width, i.height).data.buffer); };
    try {
      for (const [x, y] of same) expect((await pixels(a, x)).equals(await pixels(b, y)), `${x} and ${y}`).toBe(true);
      expect((await pixels(a, different[0])).equals(await pixels(b, different[1]))).toBe(false);
      expect([...a.warnings, ...b.warnings]).toEqual([]);
    } finally { await a.close(); await b.close(); }
  });
  it('exports as an ordinary video of the right length, with sound', async () => {
    const { r, project } = alternate('payoff-forward', 5.8), outFile = join(dir, 'result-earlier.mp4');
    await renderSequence({ project, projectDir: dir, sequenceId: r.cut.sequenceId, settings: { ...DEFAULT_RENDER, quality: 'draft', scale: 0.25, encoder: 'software' }, outFile, signal: new AbortController().signal, onProgress: () => {} });
    const info = await probe(outFile);
    expect(info.video).toMatchObject({ width: 270, height: 480 });
    expect(info.video!.durationSec).toBeCloseTo(15, 1);
    expect(info.audio!.durationSec).toBeCloseTo(15, 0);
  });
});
