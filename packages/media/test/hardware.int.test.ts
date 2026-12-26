/** A Mac's hardware decoder can be lost in the middle of a file. ffmpeg then leaves pictures out and still ends with status 0. A stand-in does the same here. */
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { importAsset } from '../src/asset.ts';
import { buildDerived } from '../src/derived.ts';
import { openFrameReader } from '../src/frames.ts';
import { findTool } from '../src/tools.ts';
import { cfr, MEDIA, OUT, readBarcode, truncated } from './testmedia.ts';

const DIR = join(OUT, 'hardware'), LOG = join(DIR, 'runs.txt'), real = findTool('ffmpeg');
rmSync(DIR, { recursive: true, force: true }); mkdirSync(DIR, { recursive: true });
writeFileSync(join(DIR, 'ffmpeg'), `#!/bin/bash
if [[ " $* " == *" -encoders "* ]]; then "${real}" "$@"; echo " V....D h264_videotoolbox    VideoToolbox H.264 Encoder"; exit; fi
hw=0; out=(); drop=0
for x in "$@"; do
  if [ $drop = 1 ]; then drop=0; continue; fi
  case "$x" in
    -hwaccel) hw=1; drop=1 ;;
    -q:v|-allow_sw) if [ -n "$vt" ]; then drop=1; else out+=("$x"); fi ;;
    h264_videotoolbox) vt=1; out+=(libx264 -preset ultrafast) ;;
    *) out+=("$x") ;;
  esac
done
if [[ " $* " == *" -i "* && " $* " != *" lavfi "* ]]; then echo "$hw" >> "${LOG}"; fi
if [ $hw = 1 ] && [ -n "$LOSE" ]; then
  for i in "\${!out[@]}"; do if [ "\${out[$i]}" = -vf ]; then out[$((i+1))]="select='not(between(t\\,$LOSE))',\${out[$((i+1))]}"; fi; done
  echo "[h264 @ 0x1] hardware accelerator failed to decode picture" >&2
fi
exec "${real}" "\${out[@]}"
`);
chmodSync(join(DIR, 'ffmpeg'), 0o755);
process.env.CUT_FFMPEG = join(DIR, 'ffmpeg');
const platform = process.platform;
Object.defineProperty(process, 'platform', { value: 'darwin' });
afterAll(() => { Object.defineProperty(process, 'platform', { value: platform }); delete process.env.CUT_FFMPEG; delete process.env.LOSE; });
const runs = () => readFileSync(LOG, 'utf8').trim().split('\n').join('');
let film: string;
beforeEach(async () => { delete process.env.LOSE; film = await cfr(); writeFileSync(LOG, ''); });

async function numbers(file: string): Promise<{ seen: number[]; warnings: string[]; starts: number }> {
  const r = openFrameReader(file, { width: 480, height: 270 }), seen: number[] = [];
  try { for (let i = 0; i < 180; i++) seen.push(readBarcode((await r.frameAt(i / 30)).data, 480, 270)); } finally { r.close(); }
  return { seen, warnings: r.warnings, starts: r.starts };
}
const all = Array.from({ length: 180 }, (_, i) => i);

describe('a hardware decoder that is lost partway', () => {
  it('is used from start to end while it works', async () => {
    expect(await numbers(film)).toEqual({ seen: all, warnings: [], starts: 1 });
    expect(runs()).toBe('1');
  });
  it.each(['2\\,3.5', '5\\,99'])('costs no picture of an export (lost at %s)', async (lose) => {
    process.env.LOSE = lose;
    expect(await numbers(film)).toEqual({ seen: all, warnings: [], starts: 2 });
    expect(runs()).toBe('10');
  });
  it('costs no picture of the light copy', async () => {
    process.env.LOSE = '2\\,3.5';
    const a = await importAsset(film), d = await buildDerived(a, DIR, { only: ['audio', 'proxy'] });
    expect(runs()).toBe('010'); // the sound, the copy, the copy again
    delete process.env.LOSE;
    expect((await numbers(join(DIR, d.proxy!))).seen).toEqual(all);
  });
});

it('says where the picture stands still because the file itself is damaged', async () => {
  const good = await truncated().then(() => join(MEDIA, 'faststart.mp4')), b = readFileSync(good), from = b.indexOf('mdat') + 4, bad = join(DIR, 'damaged.mp4');
  for (let i = from + Math.floor((b.length - from) * 0.35); i < from + (b.length - from) * 0.5; i++) b[i] = (i * 37) & 255;
  writeFileSync(bad, b);
  const { warnings } = await numbers(bad);
  expect(warnings).toEqual([expect.stringMatching(/^The picture stands still from \d\.\d\d to \d\.\d\d s because the file is damaged there\.$/)]);
});
