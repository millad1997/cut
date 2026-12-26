import { once } from 'node:events';
import { createReadStream, createWriteStream } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { abortError, MediaError } from '@cut/media';

export interface ZipEntry { name: string; data?: string | Uint8Array; /** File on disk, stored as it is. */ file?: string }

/** Streams entries into a zip, so large media never has to fit in memory. Media is stored, text is compressed. */
export async function writeZip(out: string, entries: ZipEntry[], signal?: AbortSignal): Promise<void> {
  const tmp = `${out}.part-${process.pid}`, stream = createWriteStream(tmp);
  let failure: Error | null = null, bytes = 0;
  stream.on('error', (e) => { failure = e; });
  const zip = new Zip((err, chunk) => { if (err) failure = err; else { bytes += chunk.length; stream.write(chunk); } });
  const settle = async () => {
    if (signal?.aborted) throw abortError();
    if (failure) throw failure;
    // The classic zip format cannot address more than this.
    if (bytes > 4_000_000_000) throw new MediaError('The project package would be larger than 4 GB, which the .cut format cannot store.', { hint: 'Copy the project folder instead.' });
    if (stream.writableNeedDrain) await once(stream, 'drain');
  };
  try {
    for (const e of entries) {
      const item = e.file ? new ZipPassThrough(e.name) : new ZipDeflate(e.name, { level: 6 });
      zip.add(item);
      if (e.file) {
        for await (const chunk of createReadStream(e.file, { highWaterMark: 1 << 20 })) { item.push(new Uint8Array(chunk as Buffer)); await settle(); }
        item.push(new Uint8Array(0), true);
      } else item.push(typeof e.data === 'string' ? new TextEncoder().encode(e.data) : e.data!, true);
      await settle();
    }
    zip.end();
    stream.end();
    if (!stream.writableFinished) await once(stream, 'finish');
    await settle();
    await rename(tmp, out);
  } catch (e) { stream.destroy(); await rm(tmp, { force: true }); throw e; }
}
