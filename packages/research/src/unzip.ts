import { promisify } from 'node:util';
import { crc32, inflateRaw } from 'node:zlib';

const inflate = promisify(inflateRaw) as (b: Buffer, o: { maxOutputLength: number }) => Promise<Buffer>;

/** Reads the first file in a ZIP archive and checks it against its checksum. */
export async function unzipFirst(zip: Buffer, maxBytes: number): Promise<Buffer> {
  const bad = (why: string) => new Error(`The archive is damaged (${why}).`);
  let end = zip.length - 22;
  while (end >= 0 && end > zip.length - 66_000 && zip.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0 || zip.readUInt32LE(end) !== 0x06054b50) throw bad('it has no index, so the download probably stopped early');
  const dir = zip.readUInt32LE(end + 16);
  if (dir + 46 > zip.length || zip.readUInt32LE(dir) !== 0x02014b50) throw bad('its index is unreadable');
  const method = zip.readUInt16LE(dir + 10), crc = zip.readUInt32LE(dir + 16), packed = zip.readUInt32LE(dir + 20), size = zip.readUInt32LE(dir + 24), at = zip.readUInt32LE(dir + 42);
  if (size > maxBytes) throw bad('it would unpack to more than CUT accepts');
  if (at + 30 > zip.length || zip.readUInt32LE(at) !== 0x04034b50) throw bad('its first file is unreadable');
  const start = at + 30 + zip.readUInt16LE(at + 26) + zip.readUInt16LE(at + 28), raw = zip.subarray(start, start + packed);
  if (raw.length !== packed) throw bad('its first file is cut short');
  const out = method === 0 ? raw : method === 8 ? await inflate(raw, { maxOutputLength: Math.max(1, Math.min(size, maxBytes)) }) : null;
  if (!out) throw bad('it uses an unknown compression');
  if (out.length !== size || crc32(out) !== crc) throw bad('its checksum does not match');
  return out;
}
