import { spawn } from 'node:child_process';
import { open } from 'node:fs/promises';
import { MediaError } from './errors.ts';
import { waitFor } from './ffmpeg.ts';

/** Picture formats the browser and the exporter both open directly, by ffmpeg's codec name. */
export const DIRECT_IMAGE_CODECS = new Set(['png', 'mjpeg', 'webp', 'bmp', 'av1']);

async function head(file: string, bytes: number): Promise<Buffer> {
  const f = await open(file, 'r');
  try { const b = Buffer.alloc(bytes); const { bytesRead } = await f.read(b, 0, bytes, 0); return b.subarray(0, bytesRead); } finally { await f.close(); }
}

/** iPhone photos. ffmpeg sees their tiles as separate pictures, so they are recognised by their file type instead. */
export async function isHeic(file: string): Promise<boolean> {
  const b = await head(file, 32);
  return b.toString('latin1', 4, 8) === 'ftyp' && /^(heic|heix|heim|heis|hevc|mif1|msf1)$/.test(b.toString('latin1', 8, 12)) && !b.toString('latin1', 16).includes('avif');
}

/** Whether a JPEG is stored sideways (EXIF orientation 5–8). Browsers and the drawing library turn it upright, so its size must be swapped too. */
export async function isSidewaysJpeg(file: string): Promise<boolean> {
  const b = await head(file, 256 * 1024);
  if (b.readUInt16BE(0) !== 0xffd8) return false;
  for (let at = 2; at + 4 < b.length && b[at] === 0xff;) {
    const marker = b[at + 1], length = b.readUInt16BE(at + 2);
    if (marker === 0xda) return false;
    if (marker === 0xe1 && b.toString('latin1', at + 4, at + 8) === 'Exif') {
      const t = at + 10, le = b.toString('latin1', t, t + 2) === 'II';
      const u16 = (o: number) => (o + 2 <= b.length ? (le ? b.readUInt16LE(o) : b.readUInt16BE(o)) : 0), u32 = (o: number) => (o + 4 <= b.length ? (le ? b.readUInt32LE(o) : b.readUInt32BE(o)) : 0);
      const dir = t + u32(t + 4);
      for (let i = 0, n = u16(dir); i < n; i++) if (u16(dir + 2 + i * 12) === 0x0112) return u16(dir + 10 + i * 12) >= 5;
      return false;
    }
    at += 2 + length;
  }
  return false;
}

/** macOS includes `sips`, which reads every photo format the system knows. */
async function sips(args: string[], signal?: AbortSignal): Promise<string> {
  if (process.platform !== 'darwin') throw new MediaError('HEIC photos can only be opened on a Mac.', { hint: 'Convert the photo to JPEG or PNG first.' });
  const child = spawn('/usr/bin/sips', args, { stdio: ['ignore', 'pipe', 'ignore'] }), done = waitFor(child, signal);
  let out = '';
  child.stdout.setEncoding('utf8').on('data', (s: string) => { out += s; });
  if ((await done).code !== 0) throw new MediaError('macOS could not open this photo. It may be damaged.');
  return out;
}
export async function heicSize(file: string): Promise<{ width: number; height: number }> {
  const out = await sips(['-g', 'pixelWidth', '-g', 'pixelHeight', file]);
  const width = Number(/pixelWidth: (\d+)/.exec(out)?.[1]), height = Number(/pixelHeight: (\d+)/.exec(out)?.[1]);
  if (!width || !height) throw new MediaError('macOS could not open this photo. It may be damaged.');
  return { width, height };
}
export const heicToPng = (file: string, out: string, signal?: AbortSignal): Promise<string> => sips(['-s', 'format', 'png', file, '--out', out], signal);
