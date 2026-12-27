/**
 * Colour handling on the way in. Everything CUT composes is SDR BT.709 RGB.
 *
 * HDR (HLG from iPhones, PQ from cameras) is mapped with a lookup table computed here rather than with ffmpeg's
 * zscale filter, because the standard Homebrew build of ffmpeg does not include zscale. The same table is used on every machine.
 */
import { mkdirSync, existsSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { VideoInfo } from '@cut/core';
import { filterPath } from './ffmpeg.ts';

const LUT_VERSION = 1;
const SIZE = 33;
/** Brightness of a white sheet of paper in HDR video (ITU-R BT.2408), in nits. */
const DIFFUSE_WHITE = 203;

function pqToNits(v: number): number {
  const m1 = 2610 / 16384, m2 = (2523 / 4096) * 128, c1 = 3424 / 4096, c2 = (2413 / 4096) * 32, c3 = (2392 / 4096) * 32;
  const p = Math.pow(v, 1 / m2);
  return 10000 * Math.pow(Math.max(p - c1, 0) / (c2 - c3 * p), 1 / m1);
}
function hlgToScene(v: number): number {
  const a = 0.17883277, b = 1 - 4 * a, c = 0.5 - a * Math.log(4 * a);
  return v <= 0.5 ? (v * v) / 3 : (Math.exp((v - c) / a) + b) / 12;
}

/** Linear up to 60% of diffuse white, then a smooth shoulder so highlights keep their shape instead of clipping. */
function shoulder(x: number): number {
  const knee = 0.6;
  return x <= knee ? x : knee + (1 - knee) * (1 - Math.exp(-(x - knee) / (1 - knee)));
}

/** One HDR signal value (BT.2020 primaries, 0..1 code values) as an SDR BT.709 signal value. */
export function toneMap(rgb: [number, number, number], transfer: 'pq' | 'hlg'): [number, number, number] {
  let [r, g, b] = rgb;
  if (transfer === 'pq') [r, g, b] = [pqToNits(r), pqToNits(g), pqToNits(b)];
  else {
    [r, g, b] = [hlgToScene(r), hlgToScene(g), hlgToScene(b)];
    // System gamma for a 1000-nit reference display.
    const y = 0.2627 * r + 0.678 * g + 0.0593 * b;
    const k = 1000 * Math.pow(Math.max(y, 1e-9), 0.2);
    [r, g, b] = [r * k, g * k, b * k];
  }
  [r, g, b] = [r / DIFFUSE_WHITE, g / DIFFUSE_WHITE, b / DIFFUSE_WHITE];
  let R = 1.6605 * r - 0.5876 * g - 0.0728 * b, G = -0.1246 * r + 1.1329 * g - 0.0083 * b, B = -0.0182 * r - 0.1006 * g + 1.1187 * b;
  // Colours outside BT.709 are pulled towards grey just enough to fit, which keeps their hue.
  const luma = Math.max(0, 0.2126 * R + 0.7152 * G + 0.0722 * B);
  const low = Math.min(R, G, B);
  if (low < 0 && luma > low) { const t = luma / (luma - low); R = luma + (R - luma) * t; G = luma + (G - luma) * t; B = luma + (B - luma) * t; }
  const peak = Math.max(R, G, B);
  if (peak > 0) { const k = shoulder(peak) / peak; R *= k; G *= k; B *= k; }
  // Very bright colours lose saturation, as they do on film and to the eye.
  const wash = Math.min(1, Math.max(0, (peak - 1) / 4)) * 0.6, top = Math.max(R, G, B);
  const encode = (x: number) => Math.pow(Math.min(1, Math.max(0, x + (top - x) * wash)), 1 / 2.2);
  return [encode(R), encode(G), encode(B)];
}

function lutFile(transfer: 'pq' | 'hlg'): string {
  const dir = join(tmpdir(), 'cut-luts');
  const file = join(dir, `${transfer}-to-sdr-v${LUT_VERSION}.cube`);
  if (existsSync(file)) return file;
  mkdirSync(dir, { recursive: true });
  const lines = [`LUT_3D_SIZE ${SIZE}`];
  for (let b = 0; b < SIZE; b++) for (let g = 0; g < SIZE; g++) for (let r = 0; r < SIZE; r++) {
    lines.push(toneMap([r / (SIZE - 1), g / (SIZE - 1), b / (SIZE - 1)], transfer).map((x) => x.toFixed(6)).join(' '));
  }
  const tmp = `${file}.${process.pid}`;
  writeFileSync(tmp, lines.join('\n') + '\n');
  renameSync(tmp, file);
  return file;
}

const MATRIX: Record<string, string> = { bt709: 'bt709', bt470bg: 'bt601', smpte170m: 'bt601', bt2020nc: 'bt2020', bt2020c: 'bt2020', fcc: 'fcc', smpte240m: 'smpte240m' };

/** Filters that turn decoded pictures of this video into `format`, resized, upright, in SDR BT.709. */
export function toSdr(v: VideoInfo, size: { width: number; height: number }, format: 'rgba' | 'yuv420p' | 'rgb24' | 'gray', quality: 'fast' | 'good' = 'good'): string {
  // Untagged files: HD is BT.709 and SD is BT.601, which is what players assume.
  const matrix = MATRIX[v.colorSpace ?? ''] ?? (v.hdr ? 'bt2020' : Math.max(v.width, v.height) >= 1100 ? 'bt709' : 'bt601');
  const range = v.colorRange === 'pc' || (v.pixFmt ?? '').startsWith('yuvj') ? 'pc' : 'tv';
  const isRgb = /^(rgb|bgr|gbr|argb|abgr|pal8|0rgb|0bgr|x2rgb|x2bgr)/.test(v.pixFmt ?? '');
  // At native size swscale has a direct path that is several times faster and just as exact; the slower flags only matter when resizing.
  const native = size.width === v.width && size.height === v.height && !v.hdr;
  const flags = quality === 'fast' ? 'bilinear' : native ? 'bicubic' : 'bicubic+accurate_rnd';
  const from = isRgb ? '' : `:in_color_matrix=${matrix}:in_range=${range}`;
  const to = format === 'yuv420p' ? ':out_color_matrix=bt709:out_range=tv' : '';
  if (v.hdr) {
    const lut = filterPath(lutFile(v.colorTransfer === 'smpte2084' ? 'pq' : 'hlg'));
    return `scale=${size.width}:${size.height}:flags=${flags}${from},format=gbrp10le,lut3d=file=${lut}:interp=tetrahedral,scale=flags=${flags}${to},format=${format}`;
  }
  return `scale=${size.width}:${size.height}:flags=${flags}${from}${to},format=${format}`;
}

export const BT709_TAGS = ['-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv'];
