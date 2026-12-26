/** Resumable, checksummed downloads. A file only appears at its final path once every byte has been verified. */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, rename, rm, stat, statfs, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { abortError, isAbort, SpeechError, throwIfAborted } from '../errors.ts';

export interface DownloadProgress { stage: 'downloading' | 'checking' | 'unpacking'; bytes: number; total: number }
export interface DownloadOptions {
  bytes: number; sha256: string;
  signal?: AbortSignal; onProgress?(p: DownloadProgress): void;
  /** Installs a file that differs from the tested one. Only for a person who has been told and said yes. */
  acceptChanged?: boolean;
  /** How long a connection may stay silent, and how long to wait before the first retry. Tests shorten these. */
  stallMs?: number; retryMs?: number;
}
const TRIES = 5;

/** The download is not what CUT was tested with, so it was not installed. */
export class ChangedFileError extends SpeechError {}
/** Trying again with the same address will not help. */
class RefusedError extends SpeechError {}

const gb = (n: number): string => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);
const hostOf = (url: string): string => (url.startsWith('oci:') ? 'Docker Hub' : new URL(url).host);

export async function requireSpace(dir: string, bytes: number): Promise<void> {
  await mkdir(dir, { recursive: true });
  const s = await statfs(dir), free = s.bavail * s.bsize;
  if (free < bytes) throw new SpeechError(`This needs ${gb(bytes)} of free disk space, and only ${gb(free)} is available.`, { hint: `Free some space on the disk that holds ${dir}, then try again. The part already downloaded is kept.` });
}

/** Tries each address in turn, keeping `<dest>.part` between attempts, sessions and addresses. */
export async function downloadFile(urls: string[], dest: string, o: DownloadOptions): Promise<void> {
  const part = `${dest}.part`;
  await mkdir(dirname(dest), { recursive: true });
  let failure: unknown;
  for (const url of urls) {
    for (let tries = 0, before = 0; tries < TRIES; tries++) {
      try {
        const { sha256, size } = await fetchPart(url, part, o);
        if (sha256 !== o.sha256 && !o.acceptChanged) {
          await rm(part, { force: true });
          throw changed(url, size === o.bytes ? `its checksum is ${sha256.slice(0, 12)}…, expected ${o.sha256.slice(0, 12)}…` : `it is ${size} bytes, expected ${o.bytes}`);
        }
        await rename(part, dest);
        return;
      } catch (e) {
        if (o.signal?.aborted || isAbort(e)) throw abortError();
        failure = e;
        if (e instanceof ChangedFileError || e instanceof RefusedError) break;
        // A connection that keeps dropping but keeps delivering is allowed to continue.
        const have = await sizeOf(part);
        if (have > before) tries = 0;
        before = have;
        await pause((o.retryMs ?? 1000) * 2 ** tries, o.signal);
      }
    }
  }
  if (failure instanceof SpeechError) throw failure;
  throw new SpeechError(`Could not download from ${urls.map(hostOf).join(' or ')}: ${reason(failure)}.`, { hint: 'Check the internet connection, then try again. The download continues where it stopped.', cause: failure });
}

const changed = (url: string, how: string) => new ChangedFileError(`The file at ${hostOf(url)} is not the one CUT was tested with (${how}). It was not installed.`, { hint: 'The publisher may have replaced it. Update CUT, or run “./cut setup --accept-changed” to use the new file anyway.' });

async function fetchPart(url: string, part: string, o: DownloadOptions): Promise<{ sha256: string; size: number }> {
  let have = await sizeOf(part);
  if (have > o.bytes && !o.acceptChanged) { await rm(part, { force: true }); have = 0; }
  if (have < o.bytes || o.acceptChanged) await receive(url, part, have, o);
  const hash = createHash('sha256');
  let size = 0;
  for await (const b of createReadStream(part, { highWaterMark: 1 << 20 })) {
    throwIfAborted(o.signal);
    hash.update(b as Buffer); size += (b as Buffer).length;
    o.onProgress?.({ stage: 'checking', bytes: size, total: o.bytes });
  }
  return { sha256: hash.digest('hex'), size };
}

async function receive(url: string, part: string, have: number, o: DownloadOptions): Promise<void> {
  const quiet = new AbortController();
  const signal = o.signal ? AbortSignal.any([o.signal, quiet.signal]) : quiet.signal;
  const stallMs = o.stallMs ?? 30_000;
  let timer = setTimeout(() => quiet.abort(), stallMs);
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => quiet.abort(), stallMs); };
  try {
    const { address, headers } = await resolve(url, o.sha256, signal);
    const res = await fetch(address, { headers: { ...headers, ...(have ? { Range: `bytes=${have}-` } : {}) }, signal });
    alive();
    if (res.status === 416) {
      if (res.headers.get('content-range') === `bytes */${have}`) return;   // already complete
      await rm(part, { force: true });
      throw new Error('the partial download no longer matched and was started again');
    }
    if (!res.ok || !res.body) {
      const text = `${hostOf(url)} answered ${res.status} ${res.statusText}`.trim();
      await res.body?.cancel();
      if (res.status === 429 || res.status >= 500) throw new Error(text);
      throw new RefusedError(`Could not download: ${text}.`, { hint: res.status === 403 ? 'A firewall or proxy may be blocking this address.' : undefined });
    }
    if (res.status !== 206) have = 0;
    const length = Number(res.headers.get('content-length'));
    if (length && have + length !== o.bytes && !o.acceptChanged) { await res.body.cancel(); throw changed(url, `it is ${have + length} bytes, expected ${o.bytes}`); }
    const total = length ? have + length : o.bytes;
    const file = await open(part, have ? 'a' : 'w');
    try {
      for await (const chunk of res.body) {
        alive();
        await file.write(chunk);
        have += chunk.length;
        o.onProgress?.({ stage: 'downloading', bytes: have, total });
      }
    } finally { await file.close(); }
    if (have < total) throw new Error('the connection closed early');
  } catch (e) {
    if (quiet.signal.aborted && !o.signal?.aborted) throw new Error(`nothing arrived for ${Math.round(stallMs / 1000)} seconds`);
    throw e;
  } finally { clearTimeout(timer); }
}

/** Docker Hub serves model files as content-addressed blobs: the checksum is the address, so the file cannot silently change. */
async function resolve(url: string, sha256: string, signal: AbortSignal): Promise<{ address: string; headers: Record<string, string> }> {
  if (!url.startsWith('oci:')) return { address: url, headers: {} };
  const repo = url.slice(4);
  const res = await fetch(`https://auth.docker.io/token?service=registry.docker.io&scope=repository:${repo}:pull`, { signal });
  if (!res.ok) throw new Error(`Docker Hub refused anonymous access (${res.status})`);
  const { token } = await res.json() as { token: string };
  return { address: `https://registry-1.docker.io/v2/${repo}/blobs/sha256:${sha256}`, headers: { Authorization: `Bearer ${token}` } };
}

export const sizeOf = async (file: string): Promise<number> => stat(file).then((s) => s.size, () => 0);
const reason = (e: unknown): string => {
  const c = e instanceof Error && e.cause instanceof Error ? e.cause : e;
  return (c instanceof Error ? c.message : String(c)).replace(/\.$/, '');
};
function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((ok, no) => {
    const stop = () => { clearTimeout(t); no(abortError()); };
    const t = setTimeout(() => { signal?.removeEventListener('abort', stop); ok(); }, ms);
    if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });
  });
}
