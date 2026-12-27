import { spawn } from 'node:child_process';
import { open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { MediaError } from './errors.ts';
import { ffmpeg, waitFor } from './ffmpeg.ts';

/** Picture formats the browser and the exporter both open directly, by ffmpeg's codec name. */
export const DIRECT_IMAGE_CODECS = new Set(['png', 'mjpeg', 'webp', 'bmp', 'av1']);
/** Of those, the ones that need a copy when they are stored turned: the browser and the exporter do not agree on them. For JPEG and AVIF both turn the picture upright. */
export const DISPUTED_IMAGE_CODECS = new Set(['png', 'webp']);

async function head(file: string, bytes: number): Promise<Buffer> {
  const f = await open(file, 'r');
  try { const b = Buffer.alloc(bytes); const { bytesRead } = await f.read(b, 0, bytes, 0); return b.subarray(0, bytesRead); } finally { await f.close(); }
}

/** iPhone photos. ffmpeg sees their tiles as separate pictures, so they are recognised by their file type instead. */
export async function isHeic(file: string): Promise<boolean> {
  const b = await head(file, 32);
  return b.toString('latin1', 4, 8) === 'ftyp' && /^(heic|heix|heim|heis|hevc|mif1|msf1)$/.test(b.toString('latin1', 8, 12)) && !b.toString('latin1', 16).includes('avif');
}

type Read = (at: number, bytes: number) => Promise<Buffer>;
interface Stored { /** Counted like EXIF does: 1 is upright, 5 to 8 also swap width and height. */ orientation: number; /** Only known for HEIC and AVIF. */ size?: { width: number; height: number } }
const UPRIGHT: Stored = { orientation: 1 };

/** How a photo is stored. Phones keep most portrait photos sideways, with a note to turn them. */
export async function storedAs(file: string): Promise<Stored> {
  const f = await open(file, 'r');
  try {
    const { size } = await f.stat();
    const read: Read = async (at, bytes) => { const b = Buffer.alloc(Math.max(0, Math.min(bytes, size - at))); await f.read(b, 0, b.length, at); return b; };
    const h = await read(0, 12), text = h.toString('latin1');
    if (h.length < 12) return UPRIGHT;
    if (h.readUInt16BE(0) === 0xffd8) return await jpegStored(read);
    if (text.startsWith('\x89PNG')) return await pngStored(read);
    if (text.startsWith('RIFF') && text.endsWith('WEBP')) return await webpStored(read);
    if (text.slice(4, 8) === 'ftyp') return await heifStored(read);
    if (/^(II\*\0|MM\0\*)/.test(text)) return await exif(read, 0);
    return UPRIGHT;
  } finally { await f.close(); }
}
/** Finds the orientation in the EXIF block, or TIFF file, that begins at `from`. */
async function exif(read: Read, from: number): Promise<Stored> {
  const h = await read(from, 8), le = h.toString('latin1', 0, 2) === 'II';
  const u16 = (b: Buffer, o: number) => (o + 2 <= b.length ? (le ? b.readUInt16LE(o) : b.readUInt16BE(o)) : 0);
  if (h.length < 8) return UPRIGHT;
  const dir = from + (le ? h.readUInt32LE(4) : h.readUInt32BE(4)), count = u16(await read(dir, 2), 0), list = await read(dir + 2, count * 12);
  for (let i = 0; i < count; i++) if (u16(list, i * 12) === 0x0112) { const o = u16(list, i * 12 + 8); return o >= 1 && o <= 8 ? { orientation: o } : UPRIGHT; }
  return UPRIGHT;
}
async function jpegStored(read: Read): Promise<Stored> {
  for (let at = 2; ;) {
    const b = await read(at, 10);
    if (b.length < 10 || b[0] !== 0xff || b[1] === 0xda) return UPRIGHT;
    if (b[1] === 0xe1 && b.toString('latin1', 4, 8) === 'Exif') return exif(read, at + 10);
    at += 2 + b.readUInt16BE(2);
  }
}
async function pngStored(read: Read): Promise<Stored> {
  const at = await pngExif(read);
  return at ? exif(read, at.from + 8) : UPRIGHT;
}
/** The chunk that holds the orientation. After the picture data has begun nobody looks for it any more. */
async function pngExif(read: Read): Promise<{ from: number; to: number } | null> {
  for (let at = 8; ;) {
    const b = await read(at, 8), type = b.toString('latin1', 4);
    if (b.length < 8 || type === 'IDAT') return null;
    const to = at + 12 + b.readUInt32BE(0);
    if (type === 'eXIf') return { from: at, to };
    at = to;
  }
}
async function webpStored(read: Read): Promise<Stored> {
  for (let at = 12; ;) {
    const b = await read(at, 14);
    if (b.length < 14) return UPRIGHT;
    // Some programs repeat the JPEG prefix in front of the block.
    if (b.toString('latin1', 0, 4) === 'EXIF') return exif(read, at + (b.toString('latin1', 8, 12) === 'Exif' ? 14 : 8));
    const length = b.readUInt32LE(4);
    at += 8 + length + (length % 2);
  }
}

/** Orientation for a number of anti-clockwise quarter turns, followed by no mirroring, top to bottom, or left to right. */
const TURN_THEN_MIRROR = [[1, 4, 2], [8, 5, 7], [3, 2, 4], [6, 7, 5]];
/** HEIC and AVIF keep turning and mirroring as properties of the main picture. Their EXIF block does not count. */
async function heifStored(read: Read): Promise<Stored> {
  let meta: Buffer | null = null;
  for (let at = 0; !meta;) {
    const b = await read(at, 16);
    if (b.length < 16) return UPRIGHT;
    const small = b.readUInt32BE(0), length = small === 1 ? Number(b.readBigUInt64BE(8)) : small;
    if (length < 8) return UPRIGHT;
    if (b.toString('latin1', 4, 8) === 'meta') meta = await read(at + (small === 1 ? 16 : 8), Math.min(length, 1 << 24));
    at += length;
  }
  const inside = (b: Buffer | undefined, from: number): { type: string; body: Buffer }[] => {
    const out: { type: string; body: Buffer }[] = [];
    for (let at = from; b && at + 8 <= b.length;) { const n = b.readUInt32BE(at); if (n < 8) break; out.push({ type: b.toString('latin1', at + 4, at + 8), body: b.subarray(at + 8, at + n) }); at += n; }
    return out;
  };
  const top = inside(meta, 4), of = (list: { type: string; body: Buffer }[], type: string) => list.find((x) => x.type === type)?.body;
  const main = of(top, 'pitm'), parts = inside(of(top, 'iprp'), 0), known = inside(of(parts, 'ipco'), 0), links = of(parts, 'ipma');
  if (!main || !links) return UPRIGHT;
  try {
    const wanted = main[0] ? main.readUInt32BE(4) : main.readUInt16BE(4), wideId = links[0] > 0, wideIndex = (links[3] & 1) === 1;
    for (let at = 8, left = links.readUInt32BE(4); left > 0; left--) {
      const id = wideId ? links.readUInt32BE(at) : links.readUInt16BE(at), count = links[(at += wideId ? 4 : 2)];
      at++;
      const mine = Array.from({ length: count }, (_, i) => known[(wideIndex ? links.readUInt16BE(at + i * 2) & 0x7fff : links[at + i] & 0x7f) - 1]).filter(Boolean);
      at += count * (wideIndex ? 2 : 1);
      if (id !== wanted) continue;
      const size = of(mine, 'ispe'), mirror = of(mine, 'imir');
      return { orientation: TURN_THEN_MIRROR[(of(mine, 'irot')?.[0] ?? 0) & 3][mirror ? (mirror[0] & 1) + 1 : 0], ...(size && { size: { width: size.readUInt32BE(4), height: size.readUInt32BE(8) } }) };
    }
  } catch (e) { if (!(e instanceof RangeError)) throw e; } // the box ends too soon
  return UPRIGHT;
}

/** macOS includes `sips`, which reads every photo format the system knows. */
async function sips(args: string[], signal?: AbortSignal): Promise<string> {
  const program = process.env.CUT_SIPS || '/usr/bin/sips'; // CUT_SIPS lets the tests stand in for macOS
  if (process.platform !== 'darwin' && !process.env.CUT_SIPS) throw new MediaError('HEIC photos can only be opened on a Mac.', { hint: 'Convert the photo to JPEG or PNG first.' });
  const child = spawn(program, args, { stdio: ['ignore', 'pipe', 'ignore'] }), done = waitFor(child, signal);
  let out = '';
  child.stdout.setEncoding('utf8').on('data', (s: string) => { out += s; });
  if ((await done).code !== 0) throw new MediaError('macOS could not open this photo. It may be damaged.');
  return out;
}
/** Whether sips has already turned a photo, which shows in its shape, or has left it the way it is stored. */
const stillToTurn = (stored: Stored, got: { width: number; height: number }): number =>
  stored.orientation >= 5 && stored.size && (stored.size.width > stored.size.height) !== (got.width > got.height) ? 1 : stored.orientation;

/** Size of the upright photo. */
export async function heicSize(file: string, signal?: AbortSignal): Promise<{ width: number; height: number }> {
  const out = await sips(['-g', 'pixelWidth', '-g', 'pixelHeight', file], signal);
  const width = Number(/pixelWidth: (\d+)/.exec(out)?.[1]), height = Number(/pixelHeight: (\d+)/.exec(out)?.[1]);
  if (!width || !height) throw new MediaError('macOS could not open this photo. It may be damaged.');
  return stillToTurn(await storedAs(file), { width, height }) >= 5 ? { width: height, height: width } : { width, height };
}

const TURN: Record<number, string> = { 2: 'hflip', 3: 'hflip,vflip', 4: 'vflip', 5: 'transpose=0', 6: 'transpose=1', 7: 'transpose=3', 8: 'transpose=2' };
/**
 * Writes a picture as an upright PNG without an orientation note. Browsers follow such a note in a PNG and the drawing
 * library does not, so with it the preview and the finished film would differ.
 */
export async function uprightPng(file: string, out: string, o: { heic: boolean; signal?: AbortSignal }): Promise<void> {
  const stored = await storedAs(file), first = `${out}.sips.png`;
  try {
    if (o.heic) await sips(['-s', 'format', 'png', file, '--out', first], o.signal);
    const turn = o.heic ? stillToTurn(stored, await pngSize(first)) : stored.orientation;
    if (o.heic && turn === 1) await rename(first, out);
    // Whether ffmpeg follows the note by itself depends on its version, so it is told not to.
    else await ffmpeg(['-noautorotate', '-i', o.heic ? first : file, '-frames:v', '1', ...(TURN[turn] ? ['-vf', TURN[turn]] : []), '-f', 'image2', '-c:v', 'png', out], { signal: o.signal });
    await dropNote(out);
  } finally { await rm(first, { force: true }); }
}
async function pngSize(file: string): Promise<{ width: number; height: number }> { const b = await head(file, 24); return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) }; }
async function dropNote(png: string): Promise<void> {
  if ((await storedAs(png)).orientation === 1) return;
  const b = await readFile(png), at = (await pngExif(async (from, bytes) => b.subarray(from, from + bytes)))!;
  await writeFile(png, Buffer.concat([b.subarray(0, at.from), b.subarray(at.to)]));
}
