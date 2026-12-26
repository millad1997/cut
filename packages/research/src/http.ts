/** One polite way out: timeouts, a gap between requests to the same host, size limits, dated copies on disk, and no private addresses. */
import { createHash } from 'node:crypto';
import dns from 'node:dns';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import type { LookupFunction } from 'node:net';
import { join } from 'node:path';
import { pipeline, Readable } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';

export const USER_AGENT = 'CUT-local-studio';
export type FailKind = 'blocked' | 'offline' | 'timeout' | 'http' | 'too-large' | 'refused';
export class FetchError extends Error {
  readonly kind: FailKind; readonly status: number;
  constructor(kind: FailKind, message: string, status = 0) { super(message); this.name = 'FetchError'; this.kind = kind; this.status = status; }
}
export interface Got { url: string; status: number; body: Buffer; type: string; retrievedAt: string; /** From disk. */ cached: boolean; /** From disk because the network failed. */ stale: boolean }
export interface GetOptions { ttlMs?: number; maxBytes?: number; timeoutMs?: number; gapMs?: number; headers?: Record<string, string>; /** Skip the disk copy, for callers with their own cache. */ keep?: boolean }
export interface Http { get(url: string, o?: GetOptions): Promise<Got>; readonly now: Date; /** Requests that reached the network. */ readonly sent: { url: string; ok: boolean }[] }

/** Addresses on this computer or a private network. A public page must not be able to point CUT at them. */
export function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (h === 'localhost' || /\.(localhost|local|internal|lan|home|corp|test|intranet|home\.arpa)$/.test(h) || (!h.includes('.') && !h.includes(':'))) return true;
  if (h.includes(':')) return /^(::1?$|::ffff:|f[cd]|fe[89ab])/.test(h);
  const p = h.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  return p[0] === 0 || p[0] === 10 || p[0] === 127 || p[0] >= 224 || (p[0] === 169 && p[1] === 254) || (p[0] === 172 && p[1] >= 16 && p[1] < 32) || (p[0] === 192 && p[1] === 168) || (p[0] === 100 && p[1] >= 64 && p[1] < 128);
}

const PRIVATE = 'The address is on this computer or a private network, so it was not opened.';
/** A public name can lead to a private address. Checking inside the look-up means the address that was checked is the one connected to. */
const publicLookup: LookupFunction = (host, o, done) => dns.lookup(host, { ...o, all: true }, (e, list) => {
  if (e) done(e, []);
  else if (list.some((a) => isPrivateHost(a.address))) done(new FetchError('refused', PRIVATE), []);
  else if (o.all) done(null, list);
  else done(null, list[0].address, list[0].family);
});
const UNPACK: Record<string, () => NodeJS.ReadWriteStream> = { gzip: createGunzip, br: createBrotliDecompress, deflate: createInflate };

/** What `fetch` does for a plain GET, which has no way to say which addresses it may connect to. */
const get = (lookup?: LookupFunction) => (u: URL, o: { signal: AbortSignal; headers: Record<string, string> }): Promise<Response> => new Promise((ok, no) => {
  const req = (u.protocol === 'https:' ? https : http).get(u, { lookup, agent: false, signal: o.signal, headers: { ...o.headers, 'accept-encoding': 'gzip, br' } }, (res) => {
    const unpack = UNPACK[res.headers['content-encoding'] ?? ''], body = unpack ? pipeline(res, unpack(), () => {}) as unknown as Readable : res, status = res.statusCode!;
    const headers = Object.entries(res.headers).flatMap(([k, v]) => (Array.isArray(v) ? v : [v!]).map((x): [string, string] => [k, x]));
    try { ok(new Response([204, 205, 304].includes(status) ? null : Readable.toWeb(body) as ReadableStream, { status, headers })); } catch (e) { req.destroy(); no(e); }
  });
  req.on('error', no);
});
/** Behind a proxy the names are looked up by the proxy, and it is the proxy that connects, so there is nothing to check here. */
const proxied = (): boolean => process.env.NODE_USE_ENV_PROXY === '1' && !!(process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy);

export function createHttp(o: { cacheDir: string; now?: Date; signal?: AbortSignal; fetch?: typeof fetch; /** For tests against a local server. */ allowPrivate?: boolean }): Http {
  const now = o.now ?? new Date(), dir = join(o.cacheDir, 'http'), sent: { url: string; ok: boolean }[] = [];
  const nextAt = new Map<string, number>(), doFetch = o.fetch ?? (proxied() ? fetch : get(o.allowPrivate ? undefined : publicLookup));

  const check = (url: string): URL => {
    let u: URL; try { u = new URL(url); } catch { throw new FetchError('refused', 'That is not a web address.'); }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new FetchError('refused', 'Only web addresses can be opened.');
    if (u.username || u.password) throw new FetchError('refused', 'The address contains a sign-in, so it was not opened.');
    if (!o.allowPrivate && isPrivateHost(u.hostname)) throw new FetchError('refused', PRIVATE);
    return u;
  };
  const turn = async (host: string, gap: number) => {
    if (o.allowPrivate) return;
    const at = Math.max(Date.now(), nextAt.get(host) ?? 0);
    nextAt.set(host, at + gap);
    if (at > Date.now()) await new Promise((r) => setTimeout(r, at - Date.now()));
    o.signal?.throwIfAborted();
  };

  async function network(url: string, g: GetOptions): Promise<Omit<Got, 'cached' | 'stale'>> {
    let u = check(url);
    const timeout = AbortSignal.timeout(g.timeoutMs ?? 15_000), signal = o.signal ? AbortSignal.any([o.signal, timeout]) : timeout;
    for (let hop = 0; ; hop++) {
      await turn(u.host, g.gapMs ?? 300);
      const note = { url: u.href, ok: false }; sent.push(note);
      try {
        const same = new URL(url).origin === u.origin;
        const r = await doFetch(u, { signal, redirect: 'manual', credentials: 'omit', headers: { 'user-agent': USER_AGENT, 'accept-language': 'en', ...(same ? g.headers : {}) } });
        const to = r.headers.get('location');
        if (r.status >= 300 && r.status < 400 && to) {
          await r.body?.cancel();
          if (hop >= 4) throw new FetchError('http', 'The page kept redirecting.', r.status);
          u = check(new URL(to, u).href); note.ok = true; continue;
        }
        if (!r.ok) { await r.body?.cancel(); throw new FetchError([401, 403, 407, 429, 451].includes(r.status) ? 'blocked' : 'http', r.status === 429 ? 'The site asked for fewer requests' : `The site answered with status ${r.status}`, r.status); }
        const max = g.maxBytes ?? 4_000_000, parts: Uint8Array[] = []; let size = 0;
        for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) { size += c.length; if (size > max) throw new FetchError('too-large', `The answer was larger than ${Math.round(max / 1e6)} MB`); parts.push(c); }
        note.ok = true;
        return { url: u.href, status: r.status, body: Buffer.concat(parts), type: r.headers.get('content-type') ?? '', retrievedAt: now.toISOString() };
      } catch (e) {
        if (e instanceof FetchError) throw e;
        o.signal?.throwIfAborted();
        if (timeout.aborted) throw new FetchError('timeout', 'The site took too long to answer');
        const why: string[] = []; for (let x = e as { message?: string; cause?: unknown } | undefined; x && why.length < 5; x = x.cause as typeof x) why.push(String(x.message));
        if (/tunnel|proxy/i.test(why.join(' '))) throw new FetchError('blocked', 'This network does not allow the site');
        throw new FetchError('offline', 'The site could not be reached');
      }
    }
  }

  return {
    now, sent,
    async get(url, g = {}) {
      const file = join(dir, `${createHash('sha256').update(url).digest('hex').slice(0, 40)}.json`);
      const kept = g.keep === false ? null : await readFile(file, 'utf8').then((s) => JSON.parse(s) as { url: string; status: number; type: string; retrievedAt: string; body: string }, () => null);
      const copy = (stale: boolean): Got | null => kept && { url: kept.url, status: kept.status, type: kept.type, retrievedAt: kept.retrievedAt, body: Buffer.from(kept.body, 'base64'), cached: true, stale };
      const age = kept ? now.getTime() - Date.parse(kept.retrievedAt) : Infinity;
      if (age >= 0 && age < (g.ttlMs ?? 3 * 3600_000)) return copy(false)!;
      try {
        const got = await network(url, g);
        if (g.keep !== false) { await mkdir(dir, { recursive: true }); await writeAtomic(file, JSON.stringify({ ...got, body: got.body.toString('base64') })); }
        return { ...got, cached: false, stale: false };
      } catch (e) {
        o.signal?.throwIfAborted();
        const old = copy(true);
        if (old && !(e instanceof FetchError && e.kind === 'refused')) return old;
        throw e;
      }
    },
  };
}

let n = 0;
export async function writeAtomic(file: string, data: string | Uint8Array): Promise<void> {
  const tmp = `${file}.${process.pid}.${n++}.tmp`;
  await writeFile(tmp, data); await rename(tmp, file);
}
