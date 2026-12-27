/** A local web server and hand-made files in the documented formats, so provider tests never touch the network. */
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';

export type Answer = string | Buffer | object | { status: number; headers?: Record<string, string>; body?: string };
export interface Fake { base: string; seen: { path: string; headers: IncomingMessage['headers'] }[]; close(): Promise<void> }
export async function serve(handle: (path: string, url: URL) => Answer | undefined): Promise<Fake> {
  const seen: Fake['seen'] = [];
  const s = createServer((q, r) => {
    seen.push({ path: q.url!, headers: q.headers });
    const a = handle(q.url!, new URL(q.url!, 'http://x'));
    if (a === undefined) { r.statusCode = 404; r.end('no'); return; }
    if (typeof a === 'object' && 'status' in a && typeof a.status === 'number') { const x = a as { status: number; headers?: Record<string, string>; body?: string }; r.writeHead(x.status, x.headers); r.end(x.body ?? ''); return; }
    if (typeof a === 'string') { r.setHeader('content-type', a.startsWith('<?xml') ? 'application/xml' : a.startsWith('<') ? 'text/html' : 'text/plain'); r.end(a); return; }
    if (Buffer.isBuffer(a)) { r.setHeader('content-type', 'application/zip'); r.end(a); return; }
    r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(a));
  });
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  return { base: `http://127.0.0.1:${(s.address() as AddressInfo).port}/`, seen, close: () => new Promise((ok) => { s.closeAllConnections(); s.close(() => ok()); }) };
}
export async function folder(name: string): Promise<string> {
  const root = resolve(import.meta.dirname, '../../../.cut-test/research/unit'); await mkdir(root, { recursive: true });
  return mkdtemp(join(root, `${name}-`));
}

export function zip(name: string, data: Buffer): Buffer {
  const packed = deflateRawSync(data), n = Buffer.from(name), head = (sig: number, extra: number) => { const b = Buffer.alloc(extra); b.writeUInt32LE(sig, 0); return b; };
  const l = head(0x04034b50, 30); l.writeUInt16LE(20, 4); l.writeUInt16LE(8, 8); l.writeUInt32LE(crc32(data), 14); l.writeUInt32LE(packed.length, 18); l.writeUInt32LE(data.length, 22); l.writeUInt16LE(n.length, 26);
  const c = head(0x02014b50, 46); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc32(data), 16); c.writeUInt32LE(packed.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28);
  const e = head(0x06054b50, 22), at = 30 + n.length + packed.length; e.writeUInt16LE(1, 8); e.writeUInt16LE(1, 10); e.writeUInt32LE(46 + n.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([l, n, packed, c, n, e]);
}
export interface Row { title: string; domain: string; path?: string; themes?: string }
/** A GKG 2.1 file: 27 tab-separated columns, with the title in the extras column. */
export function gkg(slot: string, rows: Row[]): Buffer {
  const lines = rows.map((r, i) => { const c = Array<string>(27).fill(''); c[0] = `${slot}-${i}`; c[1] = slot; c[2] = '1'; c[3] = r.domain; c[4] = `https://www.${r.domain}/${r.path ?? `${slot}-${i}`}`; c[7] = r.themes ?? 'GENERAL'; c[26] = `<PAGE_PRECISEPUBTIMESTAMP>${slot}</PAGE_PRECISEPUBTIMESTAMP><PAGE_TITLE>${r.title}</PAGE_TITLE>`; return c.join('\t'); });
  return zip(`${slot}.gkg.csv`, Buffer.from(`${lines.join('\n')}\n`));
}
/** Serves every GDELT slot with 60 unrelated articles plus what `rows` adds for that day (0 = the newest day). */
export const gdeltServer = (now: Date, rows: (daysAgo: number, slot: string) => Row[]) => (path: string): Answer | undefined => {
  const slot = path.match(/(\d{14})\.gkg\.csv\.zip$/)?.[1]; if (!slot) return undefined;
  const t = Date.parse(`${slot.slice(0, 4)}-${slot.slice(4, 6)}-${slot.slice(6, 8)}T${slot.slice(8, 10)}:00:00Z`), age = Math.floor((now.getTime() - 45 * 60_000 - t) / 86_400_000);
  return gkg(slot, [...Array.from({ length: 60 }, (_, i) => ({ title: `Council vote number ${slot} ${i} on roads`, domain: `paper${i}.com` })), ...rows(age, slot)]);
};
