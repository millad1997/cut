import { connect } from 'node:net';
import { request } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { admitAgent, demoUrl, DemoProxy, isOwnSite, moveHome, probeDemo, refusesFrame } from '../src/proxy.ts';
import { html, site, type TestSite } from './helpers.ts';

const CUT = 'http://127.0.0.1:4747';
const open: { close(): Promise<void> }[] = [];
const keep = <T extends { close(): Promise<void> }>(x: T): T => { open.push(x); return x; };
afterEach(async () => { await Promise.all(open.splice(0).map((x) => x.close())); });
const proxyFor = async (s: TestSite, o: { allowFraming?: boolean } = {}) => keep(await DemoProxy.open({ url: s.url, parents: [CUT], ...o }));
const PAGE = { 'sec-fetch-dest': 'iframe', 'sec-fetch-mode': 'navigate', 'sec-fetch-site': 'same-site' };
/** fetch() may not set Host, Cookie or Sec-Fetch headers, so the raw client is used. */
const get = (origin: string, path: string, headers: Record<string, string> = {}, method = 'GET', body?: string) => new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }>((ok, no) => {
  const u = new URL(origin), r = request({ host: u.hostname, port: u.port, path, method, headers }, (res) => { let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => ok({ status: res.statusCode!, headers: res.headers, body: b })); });
  r.on('error', no); r.end(body);
});

describe('whose site it is', () => {
  it('takes this computer as the user’s own and asks about everything else', () => {
    for (const u of ['http://localhost:3000', 'http://127.0.0.1:8080/x', 'http://app.localhost', 'http://[::1]:5000']) expect(isOwnSite(new URL(u), false)).toBe(true);
    for (const u of ['https://example.com', 'http://192.168.1.4', 'http://localhost.example.com', 'http://127.0.0.1.evil.test']) { expect(isOwnSite(new URL(u), false)).toBe(false); expect(isOwnSite(new URL(u), true)).toBe(true); }
  });
  it('refuses CUT itself, passwords in addresses and other schemes', () => {
    expect(() => demoUrl('http://localhost:4747/', [4747])).toThrow(/CUT itself/);
    expect(() => demoUrl('http://me:secret@localhost:3000')).toThrow(/password/);
    expect(() => demoUrl('file:///etc/passwd')).toThrow(/http/);
  });
  it('does not open a site nobody claimed, without even contacting it', async () => { expect(await probeDemo({ url: 'https://example.com', mine: false, allowFraming: false }, CUT)).toMatchObject({ ok: false, why: 'example.com is not marked as your own site, so CUT does not run it live.' }); });
});

describe('sites that refuse', () => {
  it('reads both ways of saying no', () => {
    expect(refusesFrame({ 'x-frame-options': 'SAMEORIGIN' }, CUT)).toBe('X-Frame-Options: SAMEORIGIN');
    expect(refusesFrame({ 'content-security-policy': "default-src 'self'; frame-ancestors 'none'" }, CUT)).toBe("frame-ancestors 'none'");
    expect(refusesFrame({ 'content-security-policy': 'frame-ancestors *', 'x-frame-options': 'DENY' }, CUT)).toBeNull();
    expect(refusesFrame({ 'content-security-policy': `frame-ancestors ${CUT}` }, CUT)).toBeNull();
    expect(refusesFrame({}, CUT)).toBeNull();
    for (const ok of ['http://127.0.0.1:*', '127.0.0.1:4747', 'http:', "'self' http://127.0.0.1:4747/"]) expect(refusesFrame({ 'content-security-policy': `frame-ancestors ${ok}` }, CUT)).toBeNull();
    for (const no of ['http://127.0.0.1', 'https://127.0.0.1:4747', 'http://localhost:*', "'self'", '*.0.0.1:*x']) expect(refusesFrame({ 'content-security-policy': `frame-ancestors ${no}` }, CUT)).toMatch(/^frame-ancestors/);
  });
  it('keeps the refusal unless the user overrules it, and then says so', async () => {
    const s = keep(await site((_q, r) => html(r, '<head></head>', { 'x-frame-options': 'DENY', 'content-security-policy': "script-src 'self'; frame-ancestors 'none'" })));
    expect(await probeDemo({ url: s.url, mine: false, allowFraming: false }, CUT)).toMatchObject({ ok: false, refusal: "frame-ancestors 'none'" });
    expect((await probeDemo({ url: s.url, mine: false, allowFraming: true }, CUT)).ok).toBe(true);
    const kept = await get((await proxyFor(s)).origin, '/', PAGE);
    expect(kept.headers['x-frame-options']).toBe('DENY');
    const p = await proxyFor(s, { allowFraming: true }), shown = await get(p.origin, '/', PAGE);
    expect(shown.headers['x-frame-options']).toBeUndefined();
    expect(String(shown.headers['content-security-policy'])).toContain("script-src 'self'");
    expect(String(shown.headers['content-security-policy'])).not.toContain("frame-ancestors 'none'");
    expect(p.changes.join(' ')).toMatch(/You allowed it for this film/);
  });
  it('explains a demo that is not there, broken or elsewhere', async () => {
    const s = await site((q, r) => { if (q.url === '/away') r.writeHead(302, { location: 'https://login.example.com/' }).end(); else r.writeHead(500).end(); });
    expect((await probeDemo({ url: s.url, mine: false, allowFraming: false }, CUT)).why).toMatch(/error \(500\)/);
    expect((await probeDemo({ url: `${s.url}away`, mine: false, allowFraming: false }, CUT)).why).toMatch(/sends visitors on to login\.example\.com/);
    await s.close();
    expect((await probeDemo({ url: s.url, mine: false, allowFraming: false }, CUT)).why).toBe(`Nothing answers at localhost:${s.port}. The demo may not be running.`);
  });
});

describe('the demo address', () => {
  it('adds its script first, leaves the rest alone, and fences the page in', async () => {
    const s = keep(await site((_q, r) => html(r, `<!doctype html><html><head><title>Ü</title></head><body><a href="http://localhost:${s.port}/next">x</a> http://localhost:${s.port}/ in text</body>`)));
    const p = await proxyFor(s), r = await get(p.origin, '/', PAGE);
    expect(r.body).toMatch(/<head><script src="\/__cut_live__\/agent\.js" nonce="[\w-]+"><\/script><title>Ü<\/title>/);
    expect(r.body).toContain('<a href="/next">');
    expect(r.body).toContain(`http://localhost:${s.port}/ in text`);
    const fence = String(r.headers['content-security-policy']);
    expect(fence).toContain(`frame-ancestors ${CUT}`);
    expect(fence).not.toMatch(/(^|[ ;])http:(\s|;|$)/); // plain http is what would reach other programs on this computer
  });
  it('adapts a policy written into the page to the address it is shown at', async () => {
    const s = keep(await site((_q, r) => html(r, `<head><meta http-equiv="Content-Security-Policy" content="script-src http://localhost:${s.port}; upgrade-insecure-requests"></head>`))), p = await proxyFor(s);
    expect((await get(p.origin, '/', PAGE)).body).toContain(`content="script-src ${p.origin}; "`);
    expect(p.changes.join(' ')).toMatch(/adapted to the live copy/);
  });
  it('sends nothing that says who the user is, and keeps no cookies', async () => {
    const s = keep(await site((_q, r) => html(r, 'hi', { 'set-cookie': ['a=1', 'b=2'] })));
    const p = await proxyFor(s), r = await get(p.origin, '/x?y=1', { ...PAGE, cookie: 'session=secret', authorization: 'Bearer secret', origin: p.origin, referer: `${p.origin}/page` });
    expect(r.headers['set-cookie']).toBeUndefined();
    expect(p.changes.join(' ')).toMatch(/sets cookies/);
    const h = s.seen.at(-1)!;
    expect(h.url).toBe('/x?y=1');
    expect(h.headers).toMatchObject({ host: `localhost:${s.port}`, origin: `http://localhost:${s.port}`, referer: `http://localhost:${s.port}/page` });
    expect(JSON.stringify(h.headers)).not.toContain('secret');
    expect(Object.keys(h.headers).filter((k) => k.startsWith('sec-fetch'))).toEqual([]);
  });
  it('reaches only the demo, whatever the path says', async () => {
    const other = keep(await site((_q, r) => r.end('other'))), s = keep(await site((q, r) => r.end(`demo ${q.url}`))), p = await proxyFor(s);
    for (const path of [`//127.0.0.1:${other.port}/secret`, '/../../../../etc/passwd', `/@127.0.0.1:${other.port}/`]) expect((await get(p.origin, path)).body).toMatch(/^demo /);
    expect((await get(p.origin, `http://127.0.0.1:${other.port}/secret`)).status).toBe(403);
    expect(other.seen).toEqual([]);
  });
  it('answers neither other sites nor other names for this address', async () => {
    const s = keep(await site((_q, r) => r.end('demo'))), p = await proxyFor(s);
    expect((await get(p.origin, '/', { host: 'evil.test' })).status).toBe(403);
    expect((await get(p.origin, '/data', { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors' })).status).toBe(403);
    expect((await get(p.origin, '/data', { 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'no-cors' })).status).toBe(403);
    expect((await get(p.origin, '/data', { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors' })).status).toBe(200);
  });
  it('does not touch data or partial pages, and passes on what is sent', async () => {
    const s = keep(await site((q, r) => { let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => html(r, `<head></head>${q.method} ${b}`)); })), p = await proxyFor(s);
    expect((await get(p.origin, '/part', { 'sec-fetch-dest': 'empty', 'sec-fetch-site': 'same-origin' }, 'POST', 'name=Ada')).body).toBe('<head></head>POST name=Ada');
  });
  it('follows redirects on the site and stops at the ones that leave it', async () => {
    const s = keep(await site((q, r) => { r.writeHead(302, { location: q.url === '/in' ? `http://localhost:${s.port}/there` : 'https://elsewhere.test/' }).end(); })), p = await proxyFor(s);
    expect((await get(p.origin, '/in', PAGE)).headers.location).toBe('/there');
    const out = await get(p.origin, '/out', PAGE);
    expect(out.headers.location).toBeUndefined();
    expect(out.body).toMatch(/sends visitors on to elsewhere\.test/);
  });
  it('does not start service workers', async () => {
    const s = keep(await site((_q, r) => r.end('worker'))), p = await proxyFor(s);
    expect((await get(p.origin, '/sw.js', { 'service-worker': 'script' })).status).toBe(404);
    expect(s.seen).toEqual([]);
  });
  it('carries web sockets for the demo itself and for nobody else', async () => {
    const s = keep(await site((_q, r) => r.end()));
    const p = await proxyFor(s), shake = (origin: string) => new Promise<string>((ok) => {
      const c = connect(p.port, '127.0.0.1', () => c.write(`GET /ws HTTP/1.1\r\nHost: 127.0.0.1:${p.port}\r\nOrigin: ${origin}\r\nCookie: a=secret\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZQ==\r\n\r\n`));
      let b = ''; c.on('data', (d) => { b += d; if (b.includes('\r\n\r\n')) c.destroy(); }); c.on('close', () => ok(b)); c.on('error', () => ok(b));
    });
    expect(await shake('http://evil.test')).toMatch(/^HTTP\/1\.1 403/);
    expect(s.seen).toEqual([]);
    expect(await shake(p.origin)).toMatch(/^HTTP\/1\.1 200/); // this test site has no sockets and answers plainly
    expect(JSON.stringify(s.seen[0].headers)).not.toContain('secret');
  });
});

describe('a site’s own script policy', () => {
  const agent = 'http://127.0.0.1:5/a.js';
  it('is left as it is when it already lets the script in', () => { for (const p of ["script-src 'self'", "img-src 'none'", "default-src *"]) expect(admitAgent(p, agent, 'n')).toEqual({ policy: p, changed: false }); });
  it('gets one entry and loses nothing otherwise', () => {
    expect(admitAgent("script-src 'nonce-x'; img-src 'self'", agent, 'n').policy).toBe(`script-src 'nonce-x' ${agent}; img-src 'self'`);
    expect(admitAgent("script-src 'strict-dynamic' 'nonce-x'", agent, 'n').policy).toBe("script-src 'strict-dynamic' 'nonce-x' 'nonce-n'");
    expect(admitAgent("default-src 'none'; img-src 'self'", agent, 'n').policy).toBe(`default-src 'none'; img-src 'self'; script-src ${agent}`);
  });
  it('still means the site itself when it names the site by address', () => {
    const at = new URL('https://shop.example/start'), copy = 'http://127.0.0.1:5';
    expect(moveHome("script-src https://shop.example/js/ shop.example https://cdn.example; upgrade-insecure-requests; img-src 'self'", at, copy)).toEqual({ policy: `script-src ${copy}/js/ ${copy} https://cdn.example; img-src 'self'`, changed: true });
    expect(moveHome("img-src https://shop.example.evil.test", at, copy)).toEqual({ policy: 'img-src https://shop.example.evil.test', changed: false });
  });
});
