/** Safe file primitives: atomic writes, path containment, and serving a file with Range support. */
import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readFile, realpath, rename, rm, stat } from 'node:fs/promises';
import { basename, extname, join, relative, resolve, sep } from 'node:path';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { notFound, UserError } from './errors.ts';

export const exists = (file: string): Promise<boolean> => stat(file).then(() => true, () => false);

/** Readers see the old file or the new one, never half of either, even if the machine loses power mid-write. */
export async function writeAtomic(file: string, data: string | Uint8Array): Promise<void> {
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    const h = await open(tmp, 'wx');
    try { await h.writeFile(data); await h.sync(); } finally { await h.close(); }
    await rename(tmp, file);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}
export async function readJson<T>(file: string): Promise<T | null> {
  let text: string;
  try { text = await readFile(file, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
  return JSON.parse(text) as T;
}

/** Joins a project-relative path and refuses anything that leaves the folder, including through a symbolic link. */
export async function insideFolder(root: string, rel: string): Promise<string> {
  const refuse = () => new UserError('That path is outside the project folder.', { status: 403 });
  if (rel.includes('\0')) throw refuse();
  const base = resolve(root), full = resolve(base, rel);
  if (full !== base && !full.startsWith(base + sep)) throw refuse();
  let real: string;
  try { real = await realpath(full); } catch { throw notFound('That file'); }
  const realBase = await realpath(base);
  if (real !== realBase && !real.startsWith(realBase + sep)) throw refuse();
  return real;
}
export const isInside = (root: string, file: string): boolean => resolve(file).startsWith(resolve(root) + sep);
export const toRelative = (root: string, file: string): string => relative(root, file).split(sep).join('/');

const VIDEO = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', avi: 'video/x-msvideo', mts: 'video/mp2t', m2ts: 'video/mp2t', ts: 'video/mp2t', mpg: 'video/mpeg', mpeg: 'video/mpeg', '3gp': 'video/3gpp', wmv: 'video/x-ms-wmv', mxf: 'application/mxf' };
const AUDIO = { wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', ogg: 'audio/ogg', opus: 'audio/ogg', aif: 'audio/aiff', aiff: 'audio/aiff', caf: 'audio/x-caf', wma: 'audio/x-ms-wma' };
const IMAGE = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', heic: 'image/heic', heif: 'image/heif', tif: 'image/tiff', tiff: 'image/tiff', bmp: 'image/bmp' };
const OTHER = { json: 'application/json; charset=utf-8', cut: 'application/json; charset=utf-8', jsonl: 'text/plain; charset=utf-8', srt: 'text/plain; charset=utf-8', vtt: 'text/vtt; charset=utf-8', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', ico: 'image/x-icon', wasm: 'application/wasm', ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2', map: 'application/json', webmanifest: 'application/manifest+json' };
const TYPES: Record<string, string> = { ...VIDEO, ...AUDIO, ...IMAGE, ...OTHER };

const ext = (file: string): string => extname(file).slice(1).toLowerCase();
export const mimeOf = (file: string): string => TYPES[ext(file)] ?? 'application/octet-stream';
export type MediaKind = 'video' | 'audio' | 'image';
/** Judged by extension only, for listing folders. Importing probes the real contents. */
export function mediaKind(file: string): MediaKind | null {
  const e = ext(file);
  return e in VIDEO ? 'video' : e in AUDIO ? 'audio' : e in IMAGE ? 'image' : null;
}

function parseRange(header: string, size: number): { start: number; end: number } | null | 'bad' {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (!m[1] && !m[2])) return null; // several ranges or another unit: answer with the whole file, which the standard allows
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
  return start > end || start >= size ? 'bad' : { start, end };
}

export interface SendOptions { etag?: string; type?: string; cache?: string; download?: boolean }
/** Streams a file from an already-checked absolute path. */
export async function sendFile(req: FastifyRequest, reply: FastifyReply, file: string, o: SendOptions = {}): Promise<FastifyReply> {
  const s = await stat(file).catch(() => null);
  if (!s?.isFile()) throw notFound('That file');
  const etag = `"${o.etag ?? `${s.size.toString(36)}-${Math.round(s.mtimeMs).toString(36)}`}"`;
  const type = o.type ?? mimeOf(file);
  reply.header('etag', etag).header('last-modified', s.mtime.toUTCString()).header('accept-ranges', 'bytes').header('cache-control', o.cache ?? 'no-cache');
  // Files in a project can come from a website; a browser must not run them with CUT's permissions.
  if (/html|svg|javascript/.test(type) && !o.cache) reply.header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox");
  if (o.download) reply.header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(basename(file))}`);
  if (req.headers['if-none-match']?.split(/\s*,\s*/).some((t) => t === etag || t === '*')) return reply.code(304).send();
  reply.type(type);
  const range = req.headers.range && (!req.headers['if-range'] || req.headers['if-range'] === etag) ? parseRange(req.headers.range, s.size) : null;
  if (range === 'bad') return reply.code(416).header('content-range', `bytes */${s.size}`).send();
  const { start, end } = range ?? { start: 0, end: s.size - 1 };
  if (range) reply.code(206).header('content-range', `bytes ${start}-${end}/${s.size}`);
  reply.header('content-length', Math.max(0, end - start + 1));
  if (req.method === 'HEAD' || s.size === 0) return reply.send();
  return reply.send(createReadStream(file, { start, end }));
}

/** A name that is safe on both macOS and Linux, keeping whatever the user would recognise. */
export function safeName(name: string, fallback = 'file'): string {
  const last = name.split(/[\\/]/).pop() ?? '';
  const clean = last.normalize('NFC').replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_').replace(/^[.\s]+/, '').trim();
  const e = extname(clean).slice(0, 20);
  return `${clean.slice(0, clean.length - extname(clean).length).slice(0, 120)}${e}` || fallback;
}
/** Picks “clip (2).mov” when “clip.mov” is taken, and claims the name so parallel uploads cannot collide. */
export async function claimName(dir: string, name: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  const e = extname(name), stem = name.slice(0, name.length - e.length);
  for (let i = 1; ; i++) {
    const file = join(dir, i === 1 ? name : `${stem} (${i})${e}`);
    try { await (await open(file, 'wx')).close(); return file; } catch (err) { if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err; }
  }
}
