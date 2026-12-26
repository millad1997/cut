/** Reads zip files by their table of contents. A package can come from anybody, so sizes and places are checked before anything is believed. */
import { createReadStream, createWriteStream } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32, createInflateRaw } from 'node:zlib';
import { MediaError } from '@cut/media';

export interface ZipItem { name: string; size: number; packed: number; method: number; crc: number; at: number }
export interface ZipReader { items: Map<string, ZipItem>; text(name: string, most: number): Promise<string>; extract(name: string, to: string, signal?: AbortSignal): Promise<void>; close(): Promise<void> }

const broken = () => new MediaError('This file is damaged or is not a CUT project.', { hint: 'Export the cut again, or copy the file again if it came from another computer.' });
const MOST_ITEMS = 200_000;

async function readAt(f: FileHandle, at: number, length: number): Promise<Buffer> {
  const b = Buffer.alloc(length), { bytesRead } = await f.read(b, 0, length, at);
  if (bytesRead !== length) throw broken();
  return b;
}

export async function openZip(file: string): Promise<ZipReader> {
  const f = await open(file, 'r');
  try {
    const { size } = await f.stat(), tail = await readAt(f, Math.max(0, size - 65_557), Math.min(size, 65_557));
    let end = tail.length - 22;
    while (end >= 0 && !(tail.readUInt32LE(end) === 0x06054b50 && end + 22 + tail.readUInt16LE(end + 20) === tail.length)) end--;
    if (end < 0) throw broken();
    const count = tail.readUInt16LE(end + 10), length = tail.readUInt32LE(end + 12), start = tail.readUInt32LE(end + 16);
    if (start + length > size || length > MOST_ITEMS * 400) throw broken();
    const table = await readAt(f, start, length), items = new Map<string, ZipItem>();
    // The count has 16 bits, and a long cut can hold more pictures than that, so the table is read to its end.
    for (let p = 0; p + 46 <= length;) {
      if (table.readUInt32LE(p) !== 0x02014b50 || items.size > MOST_ITEMS) throw broken();
      const n = table.readUInt16LE(p + 28), name = table.toString('utf8', p + 46, p + 46 + n);
      const item: ZipItem = { name, method: table.readUInt16LE(p + 10), crc: table.readUInt32LE(p + 16), packed: table.readUInt32LE(p + 20), size: table.readUInt32LE(p + 24), at: table.readUInt32LE(p + 42) };
      if (item.at + item.packed > size || (item.method !== 0 && item.method !== 8) || items.has(name)) throw broken();
      items.set(name, item);
      p += 46 + n + table.readUInt16LE(p + 30) + table.readUInt16LE(p + 32);
    }
    if (items.size % 65_536 !== count) throw broken();

    /** The contents of one entry, never more than it says it holds. */
    const contents = async (item: ZipItem) => {
      const head = await readAt(f, item.at, 30);
      if (head.readUInt32LE(0) !== 0x04034b50) throw broken();
      const from = item.at + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
      let bytes = 0, crc = 0;
      const check = new Transform({
        transform(chunk: Buffer, _e, done) { bytes += chunk.length; crc = crc32(chunk, crc); done(bytes > item.size ? broken() : null, chunk); },
        flush(done) { done(bytes === item.size && crc === item.crc ? null : broken()); },
      });
      const packed = createReadStream(file, { start: from, end: Math.max(from, from + item.packed - 1) });
      return { packed, unpack: item.method === 8 ? createInflateRaw() : null, check };
    };
    const get = (name: string) => { const item = items.get(name); if (!item) throw broken(); return item; };
    return {
      items,
      async text(name, most) {
        const item = get(name), out: Buffer[] = [];
        if (item.size > most) throw broken();
        if (!item.size) return '';
        const { packed, unpack, check } = await contents(item);
        check.on('data', (b: Buffer) => out.push(b));
        await (unpack ? pipeline(packed, unpack, check) : pipeline(packed, check)).catch(() => { throw broken(); });
        return Buffer.concat(out).toString('utf8');
      },
      async extract(name, to, signal) {
        const item = get(name), out = createWriteStream(to, { flags: 'wx' });
        if (!item.size) { await pipeline([Buffer.alloc(0)], out); return; }
        const { packed, unpack, check } = await contents(item);
        try { await (unpack ? pipeline(packed, unpack, check, out, { signal }) : pipeline(packed, check, out, { signal })); }
        catch (e) { throw signal?.aborted || (e as NodeJS.ErrnoException).code === 'ENOSPC' ? e : broken(); }
      },
      close: () => f.close(),
    };
  } catch (e) { await f.close(); throw e; }
}
