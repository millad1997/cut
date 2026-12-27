/** Phones store most portrait photos sideways, with a note to turn them. The preview and the film must both show them upright. */
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importAsset } from '../src/asset.ts';
import { buildDerived } from '../src/derived.ts';
import { ffmpeg } from '../src/ffmpeg.ts';
import { storedAs } from '../src/images.ts';
import { probe } from '../src/probe.ts';
import { OUT } from './testmedia.ts';

const DIR = join(OUT, 'photos'), at = (n: string) => join(DIR, n);
beforeAll(() => { rmSync(DIR, { recursive: true, force: true }); mkdirSync(DIR, { recursive: true }); });
afterAll(() => { delete process.env.CUT_SIPS; });

/** 60×40 with a different colour in each quarter. */
const picture = createCanvas(60, 40), g = picture.getContext('2d');
[['#e00000', 0, 0], ['#00c000', 30, 0], ['#0000e0', 0, 20], ['#e0e000', 30, 20]].forEach(([c, x, y]) => { g.fillStyle = c as string; g.fillRect(x as number, y as number, 30, 20); });
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const note = (o: number) => Buffer.from([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0]);
function png(o: number, from = picture): Buffer {
  const b = from.toBuffer('image/png'), body = Buffer.concat([Buffer.from('eXIf'), note(o)]);
  return Buffer.concat([b.subarray(0, 33), u32(body.length - 4), body, u32(crc32(body)), b.subarray(33)]);
}
function jpeg(o: number): Buffer {
  const b = picture.toBuffer('image/jpeg', 100), exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), note(o)]);
  return Buffer.concat([b.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, exif.length + 2]), exif, b.subarray(2)]);
}
function webp(o: number): Buffer {
  const le = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; }, part = (t: string, d: Buffer) => Buffer.concat([Buffer.from(t), le(d.length), d, Buffer.alloc(d.length % 2)]);
  const plain = picture.toBuffer('image/webp', 100).subarray(12), first = plain.toString('latin1', 0, 4) === 'VP8X' ? plain.subarray(18) : plain;
  const head = Buffer.from([8, 0, 0, 0, 59, 0, 0, 39, 0, 0]), all = Buffer.concat([Buffer.from('WEBP'), part('VP8X', head), first, part('EXIF', note(o))]);
  return Buffer.concat([Buffer.from('RIFF'), le(all.length), all]);
}
/** Size and the colour in each corner, rounded so that JPEG noise does not matter. */
async function look(file: string | Buffer): Promise<string> {
  const i = await loadImage(file), c = createCanvas(i.width, i.height).getContext('2d');
  c.drawImage(i, 0, 0);
  const px = (x: number, y: number) => Array.from(c.getImageData(x, y, 1, 1).data.subarray(0, 3), (v) => (v > 110 ? 1 : 0)).join('');
  return `${i.width}x${i.height} ${px(5, 5)} ${px(i.width - 5, 5)} ${px(5, i.height - 5)} ${px(i.width - 5, i.height - 5)}`;
}
async function prepared(name: string, data: Buffer): Promise<{ size: string; shown: string; file: string }> {
  writeFileSync(at(name), data);
  const a = await importAsset(at(name)), d = await buildDerived(a, DIR), file = d.proxy ? join(DIR, d.proxy) : at(name);
  return { size: `${a.image!.width}x${a.image!.height}`, shown: await look(file), file };
}

/** The boxes of a HEIC file that say how its main picture is stored. The picture itself is left out. */
function heic(w: number, h: number, turns: number, mirror?: number): Buffer {
  const box = (t: string, ...d: Buffer[]) => { const b = Buffer.concat(d); return Buffer.concat([u32(b.length + 8), Buffer.from(t), b]); }, full = Buffer.alloc(4);
  const parts = [box('ispe', full, u32(32), u32(32)), box('ispe', full, u32(w), u32(h)), box('irot', Buffer.from([turns])), ...(mirror === undefined ? [] : [box('imir', Buffer.from([mirror]))])];
  // Item 1 is a tile, item 9 the photo made of tiles.
  const links = box('ipma', full, u32(2), Buffer.from([0, 1, 1, 1, 0, 9, parts.length - 1, ...parts.slice(1).map((_, i) => 0x80 | (i + 2))]));
  return Buffer.concat([box('ftyp', Buffer.from('heic\0\0\0\0mif1heic')), box('meta', full, box('hdlr', Buffer.alloc(25)), box('pitm', full, Buffer.from([0, 9])), box('iprp', box('ipco', ...parts), links)), box('mdat', Buffer.alloc(64))]);
}

describe('photos stored turned', () => {
  // The drawing library turns a JPEG by itself, so it says what each orientation should look like.
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('orientation %i: PNG and WebP come out like the same photo as JPEG', async (o) => {
    const want = await look(jpeg(o));
    for (const [name, data] of [[`p${o}.png`, png(o)], [`p${o}.webp`, webp(o)]] as const) {
      const got = await prepared(name, data);
      expect(got.shown, name).toBe(want);
      expect(got.size, name).toBe(want.split(' ')[0]);
      if (o > 1) expect((await storedAs(got.file)).orientation, name).toBe(1);
    }
    writeFileSync(at(`p${o}.jpg`), jpeg(o));
    const { image } = await probe(at(`p${o}.jpg`));
    expect(`${image!.width}x${image!.height}`).toBe(want.split(' ')[0]);
  });
  it('turns a TIFF too', async () => {
    await ffmpeg(['-f', 'png_pipe', '-i', 'pipe:0', '-frames:v', '1', '-pix_fmt', 'rgb24', at('plain.tiff')], { input: png(1) });
    // ffmpeg writes no orientation, so that takes the place of its last note (the program's name). Notes have to stay in order.
    const b = readFileSync(at('plain.tiff')), dir = b.readUInt32LE(4) + 2, count = b.readUInt16LE(dir - 2), notes = Array.from({ length: count }, (_, i) => Buffer.from(b.subarray(dir + i * 12, dir + i * 12 + 12)));
    expect(notes.pop()!.readUInt16LE(0)).toBe(0x0131);
    notes.push(Buffer.from([0x12, 1, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0]));
    Buffer.concat(notes.sort((x, y) => x.readUInt16LE(0) - y.readUInt16LE(0))).copy(b, dir);
    const got = await prepared('turned.tiff', b);
    expect([got.shown, got.size]).toEqual([await look(jpeg(6)), '40x60']);
  });

  it('reads how a HEIC photo is stored', async () => {
    const say = async (...a: Parameters<typeof heic>) => { writeFileSync(at('x.heic'), heic(...a)); return (await storedAs(at('x.heic'))).orientation; };
    expect([await say(60, 40, 0), await say(60, 40, 3), await say(60, 40, 2), await say(60, 40, 1)]).toEqual([1, 6, 3, 8]);
    expect([await say(60, 40, 0, 1), await say(60, 40, 0, 0), await say(60, 40, 3, 1), await say(60, 40, 1, 1)]).toEqual([2, 4, 5, 7]);
    writeFileSync(at('cut.heic'), heic(60, 40, 3).subarray(0, 120));
    expect((await storedAs(at('cut.heic'))).orientation).toBe(1);
  });
  // What sips does with the turn cannot be tried without a Mac, so every possible answer has to end in the same picture.
  it.each([['leaves it stored and keeps the note', () => png(6)], ['leaves it stored and loses the note', () => picture.toBuffer('image/png')], ['turns it', () => turned()], ['turns it but keeps the note', () => png(6, turned.canvas())]])('shows a portrait iPhone photo upright when sips %s', async (how, made) => {
    const data = made(), name = how.replace(/\W+/g, '-');
    writeFileSync(at(`${name}.png`), data);
    writeFileSync(at(`${name}.sh`), `#!/bin/sh\nif [ "$1" = -g ]; then printf 'photo\\n  pixelWidth: ${data.readUInt32BE(16)}\\n  pixelHeight: ${data.readUInt32BE(20)}\\n'; else cp '${at(`${name}.png`)}' "$6"; fi\n`);
    chmodSync(at(`${name}.sh`), 0o755);
    process.env.CUT_SIPS = at(`${name}.sh`);
    const got = await prepared(`${name}.heic`, heic(60, 40, 3));
    expect([got.shown, got.size]).toEqual([await look(jpeg(6)), '40x60']);
    expect((await storedAs(got.file)).orientation).toBe(1);
  });
});
const turned = Object.assign(() => turned.canvas().toBuffer('image/png'), { canvas: () => { const c = createCanvas(40, 60), x = c.getContext('2d'); x.translate(40, 0); x.rotate(Math.PI / 2); x.drawImage(picture, 0, 0); return c; } });
