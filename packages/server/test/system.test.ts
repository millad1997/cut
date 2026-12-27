import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Job } from '@cut/core';
import { afterEach, expect, test, vi } from 'vitest';
import { harness, quiet, tempHome, type Harness } from './helpers.ts';

let h: Harness;
afterEach(() => h.dispose());

test('folders are listed with only what CUT can use', async () => {
  h = await harness({ services: quiet });
  const dir = join(h.home, 'browse me');
  await mkdir(join(dir, 'B-roll'), { recursive: true });
  for (const f of ['take 10.mov', 'take 2.MP4', 'talk.srt', 'taxes.pdf', '.secret.mp4']) await writeFile(join(dir, f), 'x');
  const r = (await h.call('GET', `/api/browse?path=${encodeURIComponent(dir)}`)).body;
  expect(r).toMatchObject({ path: dir, parent: h.home });
  expect(r.entries.map((e: { name: string; kind: string }) => [e.name, e.kind])).toEqual([['B-roll', 'folder'], ['take 2.MP4', 'video'], ['take 10.mov', 'video'], ['talk.srt', 'subtitle']]);
  expect(r.roots[0].label).toBe('Home');
  expect((await h.call('GET', '/api/browse?path=/no/such/place')).status).toBe(404);
  expect((await h.call('GET', `/api/browse?path=${encodeURIComponent(join(dir, 'talk.srt'))}`)).status).toBe(400);
  expect((await h.call('GET', '/api/browse?path=relative')).status).toBe(400);
});

test('what goes wrong is kept in cut.log beside the projects', async () => {
  h = await harness({ services: { ...quiet, speech: { ...quiet.speech, MODELS: undefined as never } }, log: undefined });
  const say = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  h.server.app.log('Drawing failed.', new TypeError("Cannot read properties of undefined (reading 'pad')"));
  say.mockRestore();
  expect(await readFile(join(h.home, 'cut.log'), 'utf8')).toMatch(/^\d{4}-.*Z  Drawing failed\.\nTypeError: Cannot read .*'pad'\)\n {4}at .*system\.test\.ts/s);
});

test('models report their state and download as a job with measured progress', async () => {
  let have = false;
  h = await harness({ services: { ...quiet, speech: { ...quiet.speech, MODELS: [{ id: 'm', label: 'Narrator', purpose: 'Reads aloud', bytes: 100, tier: 'core' }], modelStatus: () => ({ state: have ? 'ready' : 'partial', path: '', downloadedBytes: 40, totalBytes: 100 }), ensureModel: async (_id, o) => { o.onProgress!({ stage: 'downloading', bytes: 60, total: 100 }); await new Promise((r) => setTimeout(r, 30)); have = true; return '/m'; } } } });
  expect((await h.call('GET', '/api/setup/models')).body).toEqual([{ id: 'm', label: 'Narrator', purpose: 'Reads aloud', bytes: 100, optional: false, state: 'missing', detail: '40% was already downloaded and will be used.' }]);
  const job = (await h.call('POST', '/api/setup/models/m')).body as Job;
  expect((await h.call('GET', '/api/setup/models')).body[0].state).toBe('downloading');
  expect((await h.finish(job)).state).toBe('done');
  expect((await h.call('GET', '/api/setup/models')).body[0].state).toBe('ready');
  expect((await h.call('POST', '/api/setup/models/other')).status).toBe(404);
  const health = (await h.call('GET', '/api/health')).body;
  expect(health).toMatchObject({ ok: true, dataDir: h.home });
  expect(health.capabilities.find((c: { id: string }) => c.id === 'model:m')).toMatchObject({ status: 'ready' });
});

test('the app is served for any page address, with real files beside it', async () => {
  const dist = join(await tempHome(), 'dist');
  await mkdir(join(dist, 'assets'), { recursive: true });
  await writeFile(join(dist, 'index.html'), '<title>Studio</title>');
  await writeFile(join(dist, 'assets', 'app-1234.js'), 'let x');
  h = await harness({ home: dirname(dist), services: quiet, studioDir: dist, liveDir: dist });
  const page = await h.call('GET', '/project/abc');
  expect(page).toMatchObject({ status: 200, body: '<title>Studio</title>', headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' } });
  expect(page.headers['content-security-policy']).toContain("script-src 'self'");
  expect((await h.call('GET', '/assets/app-1234.js')).headers).toMatchObject({ 'content-type': 'text/javascript; charset=utf-8', 'cache-control': expect.stringContaining('immutable') });
  expect((await h.call('GET', '/assets/missing.js')).status).toBe(404);
  expect((await h.call('GET', '/live/demo')).body).toBe('<title>Studio</title>');
  expect((await h.call('GET', '/api/unknown')).status).toBe(404);
});

test('health names a writer that sends words away, with what it sends, and says what new projects do about research', async () => {
  const cap = async (id: string) => (await h.call('GET', '/api/health')).body.capabilities.find((c: { id: string }) => c.id === id);
  h = await harness({ services: { ...quiet, speech: { ...quiet.speech, createWriter: async () => ({ id: 'anthropic:claude-opus-5-6', label: 'Claude (claude-opus-5-6)', local: false, json: async () => { throw new Error('unused'); } }) } } });
  expect(await cap('writer')).toMatchObject({ label: 'Claude (claude-opus-5-6)', status: 'ready', local: false, detail: expect.stringMatching(/^Sends facts and lines of your project, with quotations.* to Anthropic.*Confidential projects never use it\.$/) });
  expect((await h.call('GET', '/api/setup/writer')).body).toEqual(await cap('writer'));
  expect(await cap('research')).toMatchObject({ status: 'optional', local: false });
  await h.call('POST', '/api/setup/research', { newProjects: true });
  expect(await cap('research')).toMatchObject({ status: 'ready' });
});
test('without a writer, health does not name a service that sends anything', async () => {
  h = await harness({ services: quiet });
  expect((await h.call('GET', '/api/setup/writer')).body).toMatchObject({ status: 'optional', local: true });
});
