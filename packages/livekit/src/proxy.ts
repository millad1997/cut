/**
 * A separate address for live demos. Each demo gets a port of its own that can fetch from the demo's site and nowhere else:
 * it has no access to CUT's API, to files, or to anything the user is signed in to. The page arrives as the site sent it, with
 * one script added and one stricter policy on top; every other difference is written down in `changes` and shown to people.
 */
import { randomBytes } from 'node:crypto';
import { createServer, request as httpRequest, type IncomingHttpHeaders, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { agentSource, startSource } from './agent.ts';
import { LiveError } from './checkpoint.ts';
import { PROTOCOL } from './protocol.ts';

type Headers = Record<string, string | string[] | number>;
const OWN = '/__cut_live__/';
const HTML_LIMIT = 24 * 1024 * 1024;
const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'te', 'trailer', 'upgrade', 'proxy-authenticate', 'proxy-authorization']);
/** Anything that could carry who the user is. */
const PRIVATE = new Set(['cookie', 'authorization', 'proxy-authorization', 'x-csrf-token', 'x-xsrf-token']);

export interface DemoSite { url: string; /** The user says this site is theirs. */ mine: boolean; /** Show it although it asks not to be framed. */ allowFraming: boolean }

/** This computer, and only this computer: a device elsewhere on the network needs the user's word that it is theirs. */
export const isThisComputer = (hostname: string): boolean => /^(localhost|.+\.localhost|127(\.\d{1,3}){3}|0\.0\.0\.0|\[?::1\]?)$/i.test(hostname);
/** Sites under development often have certificates nobody signed. That is accepted from this computer and nowhere else. */
const trust = (u: URL) => (isThisComputer(u.hostname) ? { rejectUnauthorized: false } : {});

/** An address a live demo may have. Never CUT itself. */
export function demoUrl(raw: string, ownPorts: readonly number[] = []): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new LiveError(`“${raw.slice(0, 120)}” is not a web address.`); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new LiveError('A live demo needs an address that starts with http:// or https://.');
  if (u.username || u.password) throw new LiveError('The demo address contains a user name or password. Remove it; live demos never sign in.');
  if (isThisComputer(u.hostname) && ownPorts.includes(Number(u.port || (u.protocol === 'https:' ? 443 : 80)))) throw new LiveError('That address is CUT itself, which cannot be used as a live demo.');
  return u;
}
export const isOwnSite = (u: URL, mine: boolean): boolean => mine || isThisComputer(u.hostname);

// ───────────────────────────── policies ─────────────────────────────

const directives = (policy: string): string[][] => policy.split(';').map((d) => d.trim().split(/\s+/)).filter((d) => d[0]);
const sources = (policy: string[][], ...names: string[]): string[] | undefined => { for (const n of names) { const d = policy.find((x) => x[0].toLowerCase() === n); if (d) return d; } return undefined; };

/** Lets exactly one extra script run under a page's own policy, and leaves the rest of it alone. */
export function admitAgent(policy: string, agentUrl: string, nonce: string): { policy: string; changed: boolean } {
  const d = directives(policy), s = sources(d, 'script-src-elem', 'script-src', 'default-src');
  if (!s) return { policy, changed: false };
  const lower = s.map((x) => x.toLowerCase()), strict = lower.includes("'strict-dynamic'");
  if (!strict && (lower.includes("'self'") || lower.includes('*'))) return { policy, changed: false };
  const extra = strict ? `'nonce-${nonce}'` : agentUrl;
  const own = s[0].toLowerCase() === 'default-src' ? ['script-src', ...s.slice(1)] : s;
  const next = [...own.filter((x) => x.toLowerCase() !== "'none'"), extra];
  if (own === s) d[d.indexOf(s)] = next; else d.push(next);
  return { policy: d.map((x) => x.join(' ')).join('; '), changed: true };
}
/** A policy may name the site's own address. In the live copy that address is another one, and everything on it must stay allowed. */
export function moveHome(policy: string, site: URL, copy: string): { policy: string; changed: boolean } {
  let changed = false;
  const d = directives(policy).filter(([name]) => !/^(upgrade-insecure-requests|block-all-mixed-content)$/i.test(name) || !(changed = true)).map(([name, ...list]) => [name, ...list.map((x) => {
    const own = [site.origin, site.host].find((o) => x.toLowerCase() === o || x.toLowerCase().startsWith(`${o}/`));
    if (own) changed = true;
    return own ? copy + x.slice(own.length) : x;
  })]);
  return { policy: changed ? d.map((x) => x.join(' ')).join('; ') : policy, changed };
}
const withoutAncestors = (policy: string): string => directives(policy).filter((d) => d[0].toLowerCase() !== 'frame-ancestors').map((x) => x.join(' ')).join('; ');
const list = (h: string | string[] | undefined): string[] => (h === undefined ? [] : (Array.isArray(h) ? h : [h]).flatMap((x) => x.split(',')).map((x) => x.trim()).filter(Boolean));

/** One entry of frame-ancestors, as browsers read it: *, a scheme, or an address in which the first name and the port may be *. */
function admits(entry: string, player: URL): boolean {
  if (entry === '*' || entry.toLowerCase() === player.protocol) return true;
  const m = /^(?:([a-z][a-z0-9+.-]*):\/\/)?(\*\.)?([^:/]+)(?::(\d+|\*))?\/?$/i.exec(entry);
  if (!m) return false;
  const host = m[3].toLowerCase(), port = player.port || (player.protocol === 'https:' ? '443' : '80'), scheme = `${(m[1] ?? 'http').toLowerCase()}:`;
  return (scheme === player.protocol || (scheme === 'http:' && player.protocol === 'https:')) && (m[2] ? player.hostname.endsWith(`.${host}`) : player.hostname === host) && (m[4] === '*' || (m[4] ?? (player.protocol === 'https:' ? '443' : '80')) === port);
}
/** Whether a browser would refuse to show this answer inside the player, and in which words the site says so. */
export function refusesFrame(h: IncomingHttpHeaders, player: string): string | null {
  const policies = list(h['content-security-policy']).map(directives), ancestors = policies.map((d) => sources(d, 'frame-ancestors')).filter((x) => x !== undefined);
  for (const a of ancestors) if (!a.slice(1).some((s) => admits(s, new URL(player)))) return `frame-ancestors ${a.slice(1).join(' ') || "'none'"}`;
  // Browsers ignore the older header when the newer one is there.
  const x = ancestors.length ? [] : list(h['x-frame-options']);
  return x.some((v) => /^(deny|sameorigin)$/i.test(v)) ? `X-Frame-Options: ${x.join(', ')}` : null;
}

// ───────────────────────────── can it be shown at all ─────────────────────────────

export interface Probe { ok: boolean; /** Written for the viewer. */ why: string | null; /** Set when the site itself asks not to be framed. */ refusal: string | null }
function ask(u: URL, signal?: AbortSignal): Promise<IncomingMessage> {
  const send = u.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((ok, no) => {
    const r = send(u, { method: 'GET', headers: { accept: 'text/html,*/*;q=0.8', 'accept-encoding': 'identity', 'user-agent': 'Mozilla/5.0 CUT-Live' }, timeout: 6000, signal, ...trust(u) } as object, (res) => { res.destroy(); ok(res); });
    r.on('timeout', () => r.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    r.on('error', no); r.end();
  });
}
export async function probeDemo(site: DemoSite, player: string, o: { signal?: AbortSignal; ownPorts?: readonly number[] } = {}): Promise<Probe> {
  const no = (why: string, refusal: string | null = null): Probe => ({ ok: false, why, refusal });
  let u: URL;
  try { u = demoUrl(site.url, o.ownPorts); } catch (e) { return no((e as Error).message); }
  if (!isOwnSite(u, site.mine)) return no(`${u.host} is not marked as your own site, so CUT does not run it live.`);
  const first = u.origin;
  try {
    for (let hop = 0; hop < 6; hop++) {
      const res = await ask(u, o.signal), status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        const to = new URL(res.headers.location, u);
        if (to.origin !== first) return no(`${new URL(first).host} sends visitors on to ${to.host}. A live demo stays on one site.`);
        u = to;
        continue;
      }
      if (status >= 400) return no(`${u.host} answered with an error (${status}).`);
      if (!/html/i.test(res.headers['content-type'] ?? '')) return no(`${u.host} did not answer with a web page.`);
      const refusal = refusesFrame(res.headers, player);
      if (refusal && !site.allowFraming) return no(`${u.host} asks browsers not to show it inside another page (${refusal}).`, refusal);
      return { ok: true, why: null, refusal };
    }
    return no(`${u.host} keeps redirecting.`);
  } catch (e) {
    if (o.signal?.aborted) throw e;
    const code = (e as NodeJS.ErrnoException).code ?? '';
    return no(/ECONNREFUSED|ECONNRESET|EHOSTUNREACH/.test(code) ? `Nothing answers at ${u.host}. The demo may not be running.` : /ENOTFOUND|EAI_AGAIN/.test(code) ? `${u.host} could not be found.` : code === 'ETIMEDOUT' ? `${u.host} did not answer in time.` : `${u.host} could not be opened.`);
  }
}

// ───────────────────────────── the proxy ─────────────────────────────

export class DemoProxy {
  readonly site: URL; readonly allowFraming: boolean;
  readonly origin: string;
  readonly #server: Server; readonly #parents: Set<string>;
  readonly #changes = new Map<string, string>();

  private constructor(server: Server, site: URL, parents: string[], allowFraming: boolean) {
    this.#server = server; this.site = site; this.allowFraming = allowFraming; this.#parents = new Set(parents);
    this.origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    this.#note('agent', 'CUT adds one script to each page. It replays the recorded steps, and cookies the page sets are forgotten when it closes.');
    this.#note('fence', 'The page may only load from its own site and from https addresses, and cannot leave its site.');
    server.on('request', (req: IncomingMessage, res: ServerResponse) => { this.#serve(req, res).catch(() => { if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' }); res.end('The live demo could not be reached.'); }); });
    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => this.#upgrade(req, socket, head));
  }
  /** `parents` are the addresses the player may be on; `'self'` allows the proxy's own, for checks without a player. */
  static async open(o: { url: string; parents: string[]; allowFraming?: boolean; ownPorts?: readonly number[] }): Promise<DemoProxy> {
    const site = demoUrl(o.url, o.ownPorts), server = createServer();
    await new Promise<void>((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); });
    const p = new DemoProxy(server, site, [], o.allowFraming ?? false);
    for (const x of o.parents) p.admit(x === 'self' ? p.origin : x);
    return p;
  }
  get port(): number { return Number(new URL(this.origin).port); }
  get changes(): string[] { return [...this.#changes.values()]; }
  admit(player: string): void { this.#parents.add(new URL(player).origin); }
  startPath(path: string): string { return `${OWN}start?to=${encodeURIComponent(path)}`; }
  close(): Promise<void> { return new Promise((r) => { this.#server.close(() => r()); this.#server.closeAllConnections(); }); }
  #note(key: string, text: string): void { this.#changes.set(key, text); }
  #noteHome(): void { this.#note('home', `Where the site’s own policy names ${this.site.host} or asks for https, it is adapted to the live copy.`); }

  /** Null when the request may be answered. Other sites in the same browser, and names that merely point here, may not ask. */
  #stranger(req: IncomingMessage): string | null {
    if (req.headers.host !== new URL(this.origin).host) return 'This address only serves live demos.';
    const from = req.headers['sec-fetch-site'], page = req.headers['sec-fetch-mode'] === 'navigate';
    if ((from === 'cross-site' || from === 'same-site') && !page) return 'Another site asked for this.';
    if (!req.url?.startsWith('/')) return 'Only paths on the demo are served.';
    return null;
  }

  async #serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const no = this.#stranger(req);
    if (no) { res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }).end(no); return; }
    const path = req.url!;
    if (path.startsWith(OWN)) return this.#own(path, res);
    if (req.headers['service-worker'] === 'script') { this.#note('worker', 'Service workers are not started.'); res.writeHead(404).end(); return; }

    const up = await this.#fetch(req).catch((e: unknown) => e as Error);
    if (up instanceof Error) return this.#stop(res, `Nothing answers at ${this.site.host} any more.`);
    const page = /^(iframe|document|frame)$/.test(String(req.headers['sec-fetch-dest'] ?? (req.headers.accept?.includes('text/html') ? 'document' : '')));
    const status = up.statusCode ?? 502, headers = this.#answerHeaders(up.headers);

    if (up.headers.location) {
      const to = new URL(up.headers.location, new URL(path, this.site));
      if (to.origin === this.site.origin) headers.location = to.pathname + to.search + to.hash;
      else if (page) { up.resume(); return this.#stop(res, `The demo sends visitors on to ${to.host}. A live demo stays on one site.`); }
    }
    if (!page || !/html/i.test(up.headers['content-type'] ?? '') || req.method === 'HEAD') {
      res.writeHead(status, headers); up.pipe(res); up.on('error', () => res.destroy()); res.on('close', () => up.destroy());
      return;
    }
    const nonce = randomBytes(12).toString('base64url'), body = this.#dress(await readAll(up), nonce);
    delete headers['content-encoding']; delete headers.etag; delete headers['last-modified'];
    // One header line per policy: a browser enforces every one of them.
    res.setHeader('content-security-policy', [...this.#policies(up.headers, nonce), this.#fence()]);
    delete headers['content-security-policy'];
    res.writeHead(status, { ...headers, 'cache-control': 'no-store', 'content-length': body.length }).end(body);
  }

  #requestHeaders(h: IncomingHttpHeaders): Headers {
    const out: Headers = {};
    for (const [k, v] of Object.entries(h)) if (v !== undefined && !HOP.has(k) && !PRIVATE.has(k) && !k.startsWith('sec-fetch-')) out[k] = v;
    out.host = this.site.host; out['accept-encoding'] = 'identity';
    if (out.origin === this.origin) out.origin = this.site.origin;
    if (typeof out.referer === 'string') { if (out.referer.startsWith(`${this.origin}/`) && !out.referer.includes(OWN)) out.referer = this.site.origin + out.referer.slice(this.origin.length); else delete out.referer; }
    return out;
  }
  #fetch(req: IncomingMessage): Promise<IncomingMessage> {
    const s = this.site, send = s.protocol === 'https:' ? httpsRequest : httpRequest;
    return new Promise((ok, no) => {
      // The host is fixed here; only the path comes from the page.
      const up = send({ protocol: s.protocol, hostname: s.hostname.replace(/^\[|\]$/g, ''), port: s.port || undefined, path: req.url, method: req.method, headers: this.#requestHeaders(req.headers), timeout: 30_000, ...trust(s) }, ok);
      up.on('error', no); up.on('timeout', () => up.destroy(new Error('timeout')));
      req.on('aborted', () => up.destroy()); req.pipe(up);
    });
  }
  #answerHeaders(h: IncomingHttpHeaders): Headers {
    const out: Headers = {};
    for (const [k, v] of Object.entries(h)) if (v !== undefined && !HOP.has(k) && k !== 'set-cookie') out[k] = v;
    if (h['set-cookie']) this.#note('cookies', 'The site sets cookies. They are not kept, so parts that depend on a session may behave differently.');
    if (this.allowFraming) {
      const says = refusesFrame(h, this.origin);
      if (says) { this.#note('framing', `The site asks browsers not to show it inside another page (${says}). You allowed it for this film, so that request is not passed on.`); delete out['x-frame-options']; if (out['content-security-policy']) out['content-security-policy'] = list(h['content-security-policy']).map(withoutAncestors); }
    }
    return out;
  }
  #policies(h: IncomingHttpHeaders, nonce: string): string[] {
    return list(h['content-security-policy']).map((p) => {
      const own = moveHome(this.allowFraming ? withoutAncestors(p) : p, this.site, this.origin), r = admitAgent(own.policy, `${this.origin}${OWN}agent.js`, nonce);
      if (own.changed) this.#noteHome();
      if (r.changed) this.#note('policy', 'The site’s script policy is widened by one entry, for CUT’s own script.');
      return r.policy;
    }).filter(Boolean);
  }
  /** Added to the site's own policy; a browser enforces both. Plain http is left out, so nothing else on this computer can be reached. */
  #fence(): string {
    const ws = this.origin.replace('http:', 'ws:');
    return [`default-src 'self' https: data: blob: 'unsafe-inline' 'unsafe-eval'`, `connect-src 'self' ${ws} https: wss: data: blob:`, `frame-src 'self' https: data: blob:`, `object-src 'none'`, `form-action 'self'`, `frame-ancestors ${[...this.#parents].join(' ')}`].join('; ');
  }

  /** Adds the script as the very first thing in the page, and points links that name the real address at this one. */
  #dress(html: Buffer, nonce: string): Buffer {
    let s = html.toString('latin1');
    const own = this.site.origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const linked = s.replace(new RegExp(`(\\s(?:src|href|action|poster)\\s*=\\s*["']?)${own}(?=(/)|["'?#\\s>])`, 'gi'), (_m, before: string, slash?: string) => before + (slash ? '' : '/'));
    if (linked !== s) { this.#note('links', `Links that name ${this.site.host} in full are pointed at the live copy.`); s = linked; }
    // A policy written into the page itself. CUT's script stands before it, so only the address matters.
    const ruled = s.replace(/<meta\b[^>]*content-security-policy[^>]*>/gi, (tag) => tag.replaceAll(this.site.origin, this.origin).replace(/upgrade-insecure-requests\s*;?/i, ''));
    if (ruled !== s) { this.#noteHome(); s = ruled; }
    const tag = `<script src="${OWN}agent.js" nonce="${nonce}"></script>`;
    const at = /<head(\s[^>]*)?>/i.exec(s) ?? /<html(\s[^>]*)?>/i.exec(s) ?? /<!doctype[^>]*>/i.exec(s);
    const i = at ? at.index + at[0].length : 0;
    return Buffer.from(s.slice(0, i) + tag + s.slice(i), 'latin1');
  }

  #own(path: string, res: ServerResponse): void {
    const name = path.slice(OWN.length).split('?')[0], send = (type: string, body: string, extra: Headers = {}) => { res.writeHead(200, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra }).end(body); };
    if (name === 'agent.js') return send('text/javascript', agentSource({ protocol: PROTOCOL, parents: [...this.#parents], site: this.site.href, patienceMs: 5000, proxied: true }));
    if (name === 'start.js') return send('text/javascript', startSource());
    if (name === 'start') return send('text/html', `<!doctype html><meta charset="utf-8"><title>Live demo</title><script src="${OWN}start.js"></script>`, { 'content-security-policy': `default-src 'self'; frame-ancestors ${[...this.#parents].join(' ')}` });
    res.writeHead(404).end();
  }
  /** Tells the player why the demo stops here, instead of leaving it waiting. */
  #stop(res: ServerResponse, why: string): void {
    const text = why.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
    res.writeHead(502, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': this.#fence() })
      .end(`<!doctype html><html><head><meta charset="utf-8"><title>Live demo</title><script src="${OWN}agent.js?problem=${encodeURIComponent(why)}"></script></head><body style="font:16px/1.5 system-ui;padding:2em">${text}</body></html>`);
  }

  /** Live reload and demos that stream use web sockets; they get the same treatment as other requests. */
  #upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const own = req.headers.origin === this.origin && req.headers.host === new URL(this.origin).host && req.url?.startsWith('/');
    socket.on('error', () => socket.destroy());
    if (!own) { socket.end('HTTP/1.1 403 Forbidden\r\nconnection: close\r\n\r\n'); return; }
    const s = this.site, send = s.protocol === 'https:' ? httpsRequest : httpRequest;
    const up = send({ protocol: s.protocol, hostname: s.hostname.replace(/^\[|\]$/g, ''), port: s.port || undefined, path: req.url, method: 'GET', headers: { ...this.#requestHeaders(req.headers), connection: 'Upgrade', upgrade: 'websocket' }, ...trust(s) });
    up.on('upgrade', (r, far, first) => {
      const lines = Object.entries(r.headers).filter(([k, v]) => v !== undefined && k !== 'set-cookie').map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`);
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join('\r\n')}\r\n\r\n`);
      if (first.length) socket.write(first);
      if (head.length) far.write(head);
      far.on('error', () => socket.destroy()); far.on('close', () => socket.destroy()); socket.on('close', () => far.destroy());
      far.pipe(socket).pipe(far);
    });
    up.on('response', (r) => { r.resume(); socket.end(`HTTP/1.1 ${r.statusCode} ${r.statusMessage}\r\nconnection: close\r\n\r\n`); });
    up.on('error', () => socket.end('HTTP/1.1 502 Bad Gateway\r\nconnection: close\r\n\r\n'));
    up.end();
  }
}

async function readAll(m: IncomingMessage): Promise<Buffer> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const c of m as AsyncIterable<Buffer>) { size += c.length; if (size > HTML_LIMIT) throw new Error('The page is too large.'); parts.push(c); }
  const b = Buffer.concat(parts);
  switch (m.headers['content-encoding']) { case 'gzip': return gunzipSync(b); case 'br': return brotliDecompressSync(b); case 'deflate': return inflateSync(b); default: return b; }
}
