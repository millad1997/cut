/** Things that only happen on a Mac, tried with a stand-in ffmpeg that has Apple's encoder and no libx264. */
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { DEFAULT_RENDER } from '@cut/core';
import { buildDerived, findTool, importAsset, probe } from '@cut/media';
import { OUT } from '../../media/test/testmedia.ts';
import { renderSequence } from '../src/render.ts';
import { renderStill } from '../src/still.ts';
import { project, shape, video } from './builders.ts';

const dir = join(OUT, 'apple-test'), real = findTool('ffmpeg'), platform = process.platform;
beforeAll(() => {
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'ffmpeg'), `#!/bin/bash
if [[ " $* " == *" -encoders "* ]]; then "${real}" "$@" | grep -v libx264; echo " V....D h264_videotoolbox    VideoToolbox H.264 Encoder"; exit; fi
out=(); drop=0; vt=0
for x in "$@"; do
  if [ $drop = 1 ]; then drop=0; continue; fi
  case "$x" in
    libx264) echo "Unknown encoder 'libx264'" >&2; exit 1 ;;
    -hwaccel) drop=1 ;;
    -q:v|-allow_sw) if [ $vt = 1 ]; then drop=1; else out+=("$x"); fi ;;
    h264_videotoolbox) vt=1; out+=(libx264 -preset ultrafast) ;;
    *) out+=("$x") ;;
  esac
done
exec "${real}" "\${out[@]}"
`);
  chmodSync(join(dir, 'ffmpeg'), 0o755);
  process.env.CUT_FFMPEG = join(dir, 'ffmpeg'); process.env.CUT_RENDER_WORKERS = '1';
  Object.defineProperty(process, 'platform', { value: 'darwin' });
});
afterAll(() => { Object.defineProperty(process, 'platform', { value: platform }); delete process.env.CUT_FFMPEG; delete process.env.CUT_RENDER_WORKERS; });

it.each(['standard', 'max'] as const)('makes an MP4 at %s quality when ffmpeg has only Apple’s encoder', async (quality) => {
  const p = project({ width: 160, height: 90, duration: 20, visual: [[shape(0, 20, 160, 90, '#c04040')]] });
  const r = await renderSequence({ project: p, projectDir: dir, sequenceId: 'main', settings: { ...DEFAULT_RENDER, quality }, outFile: join(dir, `${quality}.mp4`) });
  expect(r).toMatchObject({ encoder: 'h264_videotoolbox', frames: 20 });
  expect((await probe(r.file)).video).toMatchObject({ width: 160, height: 90, codec: 'h264' });
});

it('draws a photo that is stored sideways upright, as the browser does', async () => {
  const c = createCanvas(200, 100), g = c.getContext('2d'), part = (t: string, d: Buffer) => { const x = Buffer.concat([Buffer.from(t), d]), n = Buffer.alloc(4), s = Buffer.alloc(4); n.writeUInt32BE(d.length); s.writeUInt32BE(crc32(x)); return Buffer.concat([n, x, s]); };
  g.fillStyle = '#ff0000'; g.fillRect(0, 0, 100, 100); g.fillStyle = '#0000ff'; g.fillRect(100, 0, 100, 100);
  const b = c.toBuffer('image/png'), file = join(dir, 'portrait.png');
  writeFileSync(file, Buffer.concat([b.subarray(0, 33), part('eXIf', Buffer.from('4d4d002a00000008000101120003000000010006000000000000', 'hex')), b.subarray(33)]));
  const a = await importAsset(file);
  a.derived = await buildDerived(a, dir);
  const still = await loadImage(await renderStill({ project: project({ width: 100, height: 200, duration: 30, assets: [a], visual: [[video(a.id, 0, 30, 100, 200)]] }), projectDir: dir, sequenceId: 'main', frame: 0, format: 'png' }));
  const x = createCanvas(100, 200).getContext('2d'); x.drawImage(still, 0, 0);
  const at = (px: number, py: number) => Array.from(x.getImageData(px, py, 1, 1).data.subarray(0, 3));
  expect([at(5, 5), at(95, 5), at(5, 195), at(95, 195)]).toEqual([[255, 0, 0], [255, 0, 0], [0, 0, 255], [0, 0, 255]]);
});
