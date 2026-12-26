import { chmod, mkdir, stat, symlink, writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { makeHome } from '../src/db.ts';
import { asset, harness, quiet, tempHome, type Harness } from './helpers.ts';

let h: Harness, id: string, address: string;
beforeAll(async () => {
  h = await harness({ port: 0, services: quiet, studioDir: '/nonexistent' });
  id = (await h.call('POST', '/api/projects', {})).body.project.id;
  const dir = join(h.home, 'projects', id);
  await mkdir(join(dir, 'media'));
  await writeFile(join(dir, 'media', 'tone.wav'), '0123456789');
  await writeFile(join(dir, 'media', 'page.html'), '<script>alert(1)</script>');
  await writeFile(join(h.home, 'secret.txt'), 'secret');
  await symlink(join(h.home, 'secret.txt'), join(dir, 'media', 'link.txt'));
  await symlink(h.home, join(dir, 'media', 'up'));
  address = await h.server.listen();
});
afterAll(() => h.dispose());

/** Sends a path exactly as written; HTTP libraries tidy up “..” before it reaches the server. */
const raw = (path: string, headers: string[] = [`Host: ${new URL(address).host}`]): Promise<string> => new Promise((resolve, reject) => {
  const s = connect(Number(new URL(address).port), '127.0.0.1', () => s.write(`GET ${path} HTTP/1.1\r\n${headers.join('\r\n')}\r\nConnection: close\r\n\r\n`));
  let out = '';
  s.on('data', (b) => { out += b; }).on('end', () => resolve(out)).on('error', reject);
});

test('files outside the project folder cannot be read', async () => {
  const base = `/api/projects/${id}/files`;
  expect(await raw(`${base}/media/tone.wav`)).toContain('0123456789');
  for (const p of [`${base}/../../../secret.txt`, `${base}/..%2f..%2f..%2fsecret.txt`, `${base}/%2e%2e/%2e%2e/%2e%2e/secret.txt`, `${base}/media/../../../../secret.txt`, `${base}//${join(h.home, 'secret.txt')}`, `${base}/media/link.txt`, `${base}/media/up/secret.txt`, `${base}/media/tone.wav%00.png`, `/api/projects/..%2f..%2f${id}/files/secret.txt`, `/api/projects/../files/secret.txt`, `/..%2f..%2fsecret.txt`]) {
    const answer = await raw(p);
    expect(answer, p).not.toContain('\r\n\r\nsecret');
    expect(answer, p).toMatch(/^HTTP\/1\.1 (40[034]|503)/);
  }
});

test('a project cannot use an asset to read arbitrary documents', async () => {
  await h.server.app.store.change(id, 'Assets', (d) => { d.assets.a = asset('a', join(h.home, 'secret.txt')); d.assets.b = asset('b', '../../secret.txt', 'project'); d.assets.c = asset('c', join(h.home, 'gone.mp4')); }, { origin: 'system' });
  expect((await h.call('GET', `/api/projects/${id}/assets/a/original`)).status).toBe(415);
  expect((await h.call('GET', `/api/projects/${id}/assets/b/original`)).status).toBe(403);
  const gone = await h.call('GET', `/api/projects/${id}/assets/c/original`);
  expect(gone).toMatchObject({ status: 404, body: { hint: expect.stringContaining('relink') } });
});

test('requests from other websites are refused, including DNS rebinding', async () => {
  const ok = { host: '127.0.0.1:4747' };
  const tries: [Record<string, string>, number][] = [
    [{ ...ok, origin: 'http://127.0.0.1:4747' }, 200],
    [{ host: 'localhost:4747', origin: 'http://localhost:4747', 'sec-fetch-site': 'same-origin' }, 200],
    [{ host: 'attacker.example:4747' }, 403],
    [{ host: '127.0.0.1.attacker.example' }, 403],
    [{ ...ok, origin: 'http://attacker.example' }, 403],
    [{ ...ok, origin: 'http://127.0.0.1:3000' }, 403], // another program on this computer has its own port
    [{ ...ok, origin: 'null' }, 403],
    [{ ...ok, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' }, 403],
    [{ ...ok, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }, 403],
  ];
  for (const [headers, status] of tries) expect((await h.call('GET', '/api/projects', undefined, headers)).status, JSON.stringify(headers)).toBe(status);
  const r = await h.call('GET', '/api/projects', undefined, { ...ok, origin: 'http://127.0.0.1:4747' });
  expect(r.headers['access-control-allow-origin']).toBeUndefined();
  // Following a link to CUT from another page is fine; it only opens the app.
  expect((await h.call('GET', '/', undefined, { ...ok, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' })).status).toBe(503);
});

test('a form on another site cannot send JSON as plain text', async () => {
  const r = await h.server.http.inject({ method: 'POST', url: '/api/projects', headers: { host: 'localhost', 'content-type': 'text/plain' }, payload: '{"name":"x"}' });
  expect(r.statusCode).toBe(415);
});

test('files support ranges and revalidation, and pages from a project cannot run', async () => {
  const at = `/api/projects/${id}/files/media/tone.wav`;
  const part = await h.call('GET', at, undefined, { range: 'bytes=2-4' });
  expect(part).toMatchObject({ status: 206, headers: { 'content-range': 'bytes 2-4/10', 'content-length': '3', 'content-type': 'audio/wav' } });
  expect(part.raw.toString()).toBe('234');
  expect((await h.call('GET', at, undefined, { range: 'bytes=-3' })).raw.toString()).toBe('789');
  expect((await h.call('GET', at, undefined, { range: 'bytes=7-' })).raw.toString()).toBe('789');
  expect((await h.call('GET', at, undefined, { range: 'bytes=50-60' }))).toMatchObject({ status: 416, headers: { 'content-range': 'bytes */10' } });
  const whole = await h.call('GET', at);
  expect((await h.call('GET', at, undefined, { 'if-none-match': String(whole.headers.etag) })).status).toBe(304);
  expect((await h.call('GET', at, undefined, { range: 'bytes=0-1', 'if-range': '"old"' })).status).toBe(200);
  expect((await h.call('GET', `/api/projects/${id}/files/media/page.html`)).headers['content-security-policy']).toContain('sandbox');
});

test('other accounts on this computer cannot look into the projects folder', async () => {
  const user = await tempHome(), mode = async (d: string) => ((await stat(d)).mode & 0o777).toString(8), before = process.env.HOME;
  process.env.HOME = user;
  try {
    makeHome(join(user, 'CUT'));
    expect(await mode(join(user, 'CUT'))).toBe('700');
    await chmod(join(user, 'CUT'), 0o755); // as earlier versions left it
    makeHome(join(user, 'CUT'));
    expect(await mode(join(user, 'CUT'))).toBe('700');
    makeHome(join(user, 'elsewhere', 'mine'));
    expect(await mode(join(user, 'elsewhere', 'mine'))).toBe('700');
    // A folder that was already there and is not CUT's own, such as a shared drive, is not closed to others.
    await mkdir(join(user, 'drive')); await chmod(join(user, 'drive'), 0o775);
    makeHome(join(user, 'drive'));
    expect(await mode(join(user, 'drive'))).toBe('775');
  } finally { if (before === undefined) delete process.env.HOME; else process.env.HOME = before; }
});
