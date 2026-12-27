/** Everything that is not about one project's contents: health, events, folders, models, fonts, exports on disk. */
import { spawn } from 'node:child_process';
import { access, readdir, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { ServerEvent } from '@cut/core';
import { z } from 'zod';
import { read, type App, type Params } from '../app.ts';
import { messageOf, notFound, UserError } from '../errors.ts';
import { insideFolder, mediaKind, sendFile } from '../files.ts';
import { healthOf, research, writer } from '../health.ts';
import { loadResearch } from '../pipelines/shared.ts';

const fromHere = createRequire(import.meta.url);

export function systemRoutes(app: App): void {
  const { http, store, services, jobs } = app;

  http.get('/api/health', () => healthOf(app));
  http.get('/api/events', (_req, reply) => {
    reply.hijack();
    const snapshot: ServerEvent[] = jobs.snapshot().map((job) => ({ type: 'job', job }));
    app.events.stream(reply.raw, snapshot);
  });

  // ── folders, read-only ──
  http.get<{ Querystring: { path?: string } }>('/api/browse', async (req) => {
    const path = resolve(req.query.path || homedir());
    if (req.query.path && !isAbsolute(req.query.path)) throw new UserError('CUT needs the full path of a folder.');
    let names: string[];
    try { names = await readdir(path); } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') throw notFound('That folder');
      if (code === 'ENOTDIR') throw new UserError('That is a file, not a folder.');
      throw e;
    }
    const entries = await Promise.all(names.filter((n) => !n.startsWith('.')).map(async (name) => {
      const full = join(path, name), s = await stat(full).catch(() => null); // a broken link or a file without permission is simply not offered
      if (!s) return null;
      const kind = s.isDirectory() ? 'folder' : s.isFile() ? (mediaKind(name) ?? (/\.(srt|vtt)$/i.test(name) ? 'subtitle' : null)) : null;
      return kind && { name, path: full, kind, ...(kind !== 'folder' && { size: s.size }), modifiedAt: s.mtime.toISOString() };
    }));
    const up = dirname(path);
    return {
      path, parent: up === path ? null : up, roots: await roots(),
      entries: entries.filter((x) => x !== null).sort((a, b) => Number(b.kind === 'folder') - Number(a.kind === 'folder') || a.name.localeCompare(b.name, undefined, { numeric: true })),
    };
  });

  // ── models ──
  http.get('/api/setup/models', async () => {
    const { MODELS, modelStatus } = await services.use('speech', 'MODELS', 'modelStatus');
    const loading = new Set(jobs.list().filter((j) => j.kind === 'model' && (j.state === 'running' || j.state === 'queued')).map((j) => j.input.modelId));
    return MODELS.map((m) => {
      const s = modelStatus(m.id);
      const part = s.state === 'partial' ? `${Math.floor((s.downloadedBytes / s.totalBytes) * 100)}% was already downloaded and will be used.` : undefined;
      return { id: m.id, label: m.label, purpose: m.purpose, bytes: m.bytes, license: m.licence, optional: m.tier !== undefined && m.tier !== 'core', state: loading.has(m.id) ? 'downloading' : s.state === 'partial' ? 'missing' : s.state, ...(part && { detail: part }) };
    });
  });
  http.post<Params<'id'>>('/api/setup/models/:id', async (req) => {
    const { MODELS } = await services.use('speech', 'MODELS');
    const m = MODELS.find((x) => x.id === req.params.id);
    if (!m) throw notFound('That model');
    return jobs.list().find((j) => j.kind === 'model' && j.input.modelId === m.id && (j.state === 'running' || j.state === 'queued'))
      ?? jobs.add({ task: 'model', kind: 'model', title: `Downloading ${m.label}`, input: { modelId: m.id } });
  });

  // ── what may leave this computer ──
  http.get('/api/setup/writer', () => writer(app));
  http.post('/api/setup/research', async (req) => {
    const { newProjects } = read(z.object({ newProjects: z.boolean() }), req.body);
    app.prefs.set('research', newProjects ? 'on' : 'off');
    return research(app);
  });

  // ── fonts ──
  http.get<Params<'family' | 'weight' | 'style'>>('/fonts/:family/:weight/:style', async (req, reply) => {
    const { FONTS } = await services.use('renderer', 'FONTS');
    const { family, weight, style } = req.params;
    const f = FONTS.find((x) => x.family === family && String(x.weight) === weight && x.italic === (style === 'italic'));
    if (!f) throw notFound('That font');
    return sendFile(req, reply, fromHere.resolve(`${f.pkg}/${f.file}`), { cache: 'public, max-age=604800' });
  });

  // ── exports ──
  http.get<Params<'id'>>('/api/projects/:id/exports', async (req) => { await store.read(req.params.id); return app.exports.list(store.dir(req.params.id)); });
  http.post<Params<'id' | 'e'>>('/api/projects/:id/exports/:e/reveal', async (req) => {
    const dir = store.dir(req.params.id);
    const file = await insideFolder(dir, (await app.exports.get(dir, req.params.e)).file);
    await reveal(file);
    return { path: file };
  });

  http.get<Params<'id'>>('/api/projects/:id/research', async (req, reply) => {
    const { project, dir } = await store.read(req.params.id);
    return reply.type('application/json').send(JSON.stringify(await loadResearch(dir, project)));
  });
}

async function roots(): Promise<{ label: string; path: string }[]> {
  const home = homedir();
  const places = [['Home', home], ...['Desktop', 'Downloads', 'Movies', 'Videos', 'Documents', 'Pictures'].map((n) => [n, join(home, n)])];
  for (const base of ['/Volumes', '/media', '/mnt']) for (const n of await readdir(base).catch(() => [] as string[])) places.push([n, join(base, n)]);
  const there = await Promise.all(places.map(([, p]) => access(p).then(() => true, () => false)));
  return places.filter((_, i) => there[i]).map(([label, path]) => ({ label, path }));
}

function reveal(file: string): Promise<void> {
  const [cmd, args] = process.platform === 'darwin' ? ['open', ['-R', file]] : ['xdg-open', [dirname(file)]];
  return new Promise((ok, no) => {
    const fail = (why: string) => no(new UserError('The folder could not be opened.', { status: 501, hint: `The file is at ${file}. (${why})` }));
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.once('error', (e) => fail(messageOf(e)));
    child.once('spawn', () => { child.unref(); });
    child.once('exit', (code) => (code === 0 ? ok() : fail(`${cmd} ended with ${code}`)));
    setTimeout(ok, 1500).unref(); // some file managers keep running, which means it worked
  });
}
