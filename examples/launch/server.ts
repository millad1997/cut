/**
 * A CUT of our own to film: the real server and the real studio, on a clean home, on ports nobody else uses.
 * Run directly, this file is that server; imported, it starts one as a child process and talks to its API like any other client.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ExportRecord, Job, MakeRequest, Patch, ProjectPayload, ProjectSummary, RenderSettings } from '@cut/core';

const HERE = fileURLToPath(import.meta.url);
export const REPO = fileURLToPath(new URL('../../', import.meta.url));
/** Everything this example writes. */
export const WORK = process.env.CUT_LAUNCH_DIR ?? join(REPO, '.cut-test/launch');
export const PORT = Number(process.env.CUT_LAUNCH_PORT ?? 4938);

export const say = (text: string): void => console.log(`${new Date().toTimeString().slice(0, 8)}  ${text}`);
const wait = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

const HOME = join(WORK, 'home');
/** The data folder of whatever CUT answers here, or null. Several can run on one computer, and only one of them is ours. */
async function answering(url: string): Promise<string | null> {
  const r = await fetch(`${url}/api/health`).then((x) => (x.ok ? (x.json() as Promise<{ dataDir?: string }>) : null), () => null);
  return r?.dataDir ? resolve(r.dataDir) : null;
}
const portFree = (port: number) => new Promise<boolean>((ok) => { const s = createServer(); s.once('error', () => ok(false)); s.listen(port, '127.0.0.1', () => s.close(() => ok(true))); });

async function node(args: string[], env: Record<string, string> = {}): Promise<void> {
  await new Promise<void>((ok, no) => spawn(process.execPath, ['--disable-warning=ExperimentalWarning', ...args], { cwd: REPO, env: { ...process.env, ...env }, stdio: ['ignore', 'ignore', 'inherit'] }).on('error', no).on('close', (c) => (c ? no(new Error(`${args[0]} ended with ${c}`)) : ok())));
}
/** The interface as it is in this checkout, built next to our own files so that nobody else's build is touched. */
export async function buildApps(): Promise<void> {
  for (const [app, dir] of [['studio', 'studio'], ['live', 'live-player']]) await node(['node_modules/vite/bin/vite.js', 'build', `apps/${app}`, '--outDir', join(WORK, dir), '--emptyOutDir', '--logLevel', 'error']);
}
/** The folder that is dropped into CUT. */
export const FOLDER = join(WORK, 'footage/speaker-repair');
/**
 * The repair recording of the fixtures, made again from its script, with a hum that small speakers can play too. The recording is
 * where the before and the after come from, so this is the place to make them comparable on a phone; nothing is levelled later.
 */
export const makeFootage = (): Promise<void> => node(['--input-type=module', '-e', `await (await import(${JSON.stringify(new URL('../../fixtures/footage/repair.mjs', import.meta.url).href)})).repair(${JSON.stringify(FOLDER)}, { buzz: 0.25 })`]);

export class Cut {
  readonly url: string;
  private readonly child: ChildProcess;
  private constructor(url: string, child: ChildProcess) { this.url = url; this.child = child; }

  static async start(home = HOME): Promise<Cut> {
    // Somebody else's CUT may live on this port. Nothing is sent to it, not even a question that could be taken for ours.
    if (!(await portFree(PORT))) throw new Error(`Port ${PORT} is already used by another program. Set CUT_LAUNCH_PORT to a free one.`);
    await mkdir(home, { recursive: true });
    const log = createWriteStream(join(WORK, 'server.log'), { flags: 'a' });
    // Without a writer every line is CUT's own rule-based wording, so a second run says the same.
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', HERE], { cwd: REPO, env: { CUT_WRITER: 'none', ...process.env, CUT_HOME: home, CUT_PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout!.pipe(log); child.stderr!.pipe(log);
    const cut = new Cut(`http://127.0.0.1:${PORT}`, child);
    for (let i = 0; i < 240; i++) {
      if (child.exitCode !== null) throw new Error(`CUT did not start; see ${join(WORK, 'server.log')}.`);
      if ((await answering(cut.url)) === resolve(home)) return cut;
      await wait(500);
    }
    throw new Error('CUT did not answer within two minutes.');
  }
  /** For work on this example: use a server that is already up, or start one. */
  static async use(): Promise<Cut> {
    const url = `http://127.0.0.1:${PORT}`;
    const home = await answering(url);
    if (home === null) return Cut.start();
    if (home !== resolve(HOME)) throw new Error(`The CUT on port ${PORT} keeps its projects in ${home}, so it is not ours. Set CUT_LAUNCH_PORT to a free port.`);
    return new Cut(url, null as unknown as ChildProcess);
  }
  async stop(): Promise<void> {
    if (!this.child || this.child.exitCode !== null) return;
    await new Promise<void>((ok) => { this.child.once('exit', () => ok()); this.child.kill('SIGTERM'); });
  }

  async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const r = await fetch(this.url + path, { method, headers: { origin: this.url, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await r.text();
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 600)}`);
    return (text ? JSON.parse(text) : null) as T;
  }
  projects(): Promise<ProjectSummary[]> { return this.call('GET', '/api/projects'); }
  project(id: string): Promise<ProjectPayload> { return this.call('GET', `/api/projects/${id}`); }
  exports(id: string): Promise<ExportRecord[]> { return this.call('GET', `/api/projects/${id}/exports`); }
  jobs(id: string): Promise<Job[]> { return this.call('GET', `/api/jobs?project=${id}`); }
  dir(id: string): string { return join(HOME, 'projects', id); }

  async patch(id: string, label: string, patches: Patch[]): Promise<void> {
    const { rev } = await this.project(id);
    await this.call('POST', `/api/projects/${id}/patch`, { baseRev: rev, label, patches, inverse: [] });
  }
  make(id: string, r: Partial<MakeRequest>): Promise<Job> { return this.call('POST', `/api/projects/${id}/make`, r); }
  render(id: string, sequenceId: string, settings: Partial<RenderSettings>, cutId?: string): Promise<Job> { return this.call('POST', `/api/projects/${id}/render`, { sequenceId, ...(cutId && { cutId }), settings }); }

  /** Waits for a job, or for everything a project is doing. Says how long it took, because that goes into the credits. */
  async done(projectId: string, jobId?: string, minutes = 60): Promise<Job[]> {
    const until = Date.now() + minutes * 60_000;
    let told = '';
    for (;;) {
      const all = (await this.jobs(projectId)).filter((j) => !jobId || j.id === jobId), busy = all.filter((j) => j.state === 'queued' || j.state === 'running');
      const failed = all.find((j) => j.state === 'failed' || j.state === 'interrupted');
      if (failed && jobId) throw new Error(`${failed.title} failed: ${failed.error?.message}`);
      if (all.length && !busy.length) return all;
      if (Date.now() > until) throw new Error(`${busy[0]?.title ?? 'A job'} took longer than ${minutes} minutes.`);
      const now = busy.map((j) => `${j.title}: ${j.stages.find((s) => s.state === 'running')?.label ?? j.state} ${Math.round((j.progress ?? 0) * 100)}%`).join(' | ');
      if (now !== told) { say(now); told = now; }
      await wait(1500);
    }
  }
}

if (process.argv[1] === HERE) {
  const { createServer: createCut } = await import('@cut/server');
  const server = await createCut({ studioDir: join(WORK, 'studio'), liveDir: join(WORK, 'live-player') });
  const stop = () => void server.close().then(() => process.exit(0));
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
  process.on('unhandledRejection', (e) => console.error('[cut] A background step failed.', e));
  console.log(`CUT is running at ${await server.listen()}`);
}
