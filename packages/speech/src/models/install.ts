/** Installs models as whole folders: a folder under CUT_MODELS is either complete or absent. */
import { spawn } from 'node:child_process';
import { statSync, readFileSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { abortError, SpeechError, throwIfAborted } from '../errors.ts';
import { downloadFile, requireSpace, sizeOf, type DownloadProgress } from './download.ts';
import { modelDir, modelsDir, modelSpec, type ModelSpec } from './registry.ts';

export interface ModelStatus {
  id: string;
  /** partial: a download was interrupted and will continue. broken: the folder exists but files are missing. */
  state: 'ready' | 'missing' | 'partial' | 'broken';
  path: string; downloadedBytes: number; totalBytes: number;
}
export interface EnsureOptions { signal?: AbortSignal; onProgress?(p: DownloadProgress): void; acceptChanged?: boolean }

const size = (f: string): number => { try { return statSync(f).size; } catch { return 0; } };
const downloads = (): string => join(modelsDir(), '.downloads');
const payload = (m: ModelSpec): string => join(downloads(), m.archive ? `${m.id}.${m.archive}` : `${m.id}.file`);

export function modelStatus(id: string): ModelStatus {
  const m = modelSpec(id), path = modelDir(id);
  const found = m.files.filter((f) => size(join(path, f)) > 0).length;
  const downloadedBytes = Math.max(size(payload(m)), size(`${payload(m)}.part`));
  const state = found === m.files.length ? 'ready' : downloadedBytes ? 'partial' : found ? 'broken' : 'missing';
  return { id, state, path, downloadedBytes: state === 'ready' ? m.bytes : downloadedBytes, totalBytes: m.bytes };
}

/** The folder of an installed model, or an error that says how to get it. Never downloads. */
export function requireModel(id: string): string {
  const s = modelStatus(id);
  if (s.state === 'ready') return s.path;
  const m = modelSpec(id);
  throw new SpeechError(`${m.label} is not installed yet.`, { hint: `Download it in Settings, or run “./cut setup --model ${id}” (${Math.max(1, Math.round(m.bytes / 1e6))} MB).` });
}

interface Running { promise: Promise<string>; stop: AbortController; listeners: Set<(p: DownloadProgress) => void>; users: number }
const running = new Map<string, Running>();

/** Downloads and unpacks a model unless it is already there. Callers asking for the same model share one download. */
export async function ensureModel(id: string, o: EnsureOptions = {}): Promise<string> {
  throwIfAborted(o.signal);
  // A download that was just cancelled must let go of its file before a new one continues it.
  while (running.get(id)?.stop.signal.aborted) await running.get(id)!.promise.catch(() => undefined);
  if (modelStatus(id).state === 'ready') return modelDir(id);
  let r = running.get(id);
  if (!r) {
    const stop = new AbortController(), listeners: Running['listeners'] = new Set();
    const promise = install(modelSpec(id), stop.signal, (p) => listeners.forEach((l) => l(p)), o.acceptChanged ?? false).finally(() => running.delete(id));
    promise.catch(() => undefined);
    r = { promise, stop, listeners, users: 0 };
    running.set(id, r);
  }
  const shared = r;
  shared.users++;
  if (o.onProgress) shared.listeners.add(o.onProgress);
  let leave = () => {};
  try {
    return await Promise.race([shared.promise, new Promise<never>((_, no) => { leave = () => no(abortError()); o.signal?.addEventListener('abort', leave, { once: true }); })]);
  } finally {
    o.signal?.removeEventListener('abort', leave);
    if (o.onProgress) shared.listeners.delete(o.onProgress);
    if (--shared.users === 0) shared.stop.abort();
  }
}

async function install(m: ModelSpec, signal: AbortSignal, onProgress: (p: DownloadProgress) => void, acceptChanged: boolean): Promise<string> {
  const file = payload(m), dir = modelDir(m.id);
  const unlock = await lock(m);
  try {
    // An archive needs room for itself and its contents until it is unpacked.
    await requireSpace(downloads(), m.bytes * (m.archive ? 2.4 : 1.02) - await sizeOf(`${file}.part`));
    const urls = process.env.CUT_MODEL_SOURCE === 'huggingface' ? [...(m.alternates ?? []), ...m.urls] : m.urls;
    if (!(await sizeOf(file))) await downloadFile(urls, file, { bytes: m.bytes, sha256: m.sha256, signal, onProgress, acceptChanged });
    const fresh = join(downloads(), `${m.id}.new`);
    await rm(fresh, { recursive: true, force: true });
    await mkdir(fresh, { recursive: true });
    if (m.archive) { onProgress({ stage: 'unpacking', bytes: 0, total: m.bytes }); await untar(file, fresh, signal); }
    else await rename(file, join(fresh, m.files[0]));
    const missing = m.files.filter((f) => !size(join(fresh, f)));
    if (missing.length) { await rm(file, { force: true }); throw new SpeechError(`${m.label} was downloaded, but ${missing.join(', ')} is missing from it.`, { hint: 'Try the download again. If it keeps happening, update CUT.' }); }
    await writeFile(join(fresh, 'cut-model.json'), JSON.stringify({ id: m.id, sha256: acceptChanged ? null : m.sha256, licence: m.licence, licenceUrl: m.licenceUrl, source: urls[0], installedAt: new Date().toISOString() }, null, 2));
    await rm(dir, { recursive: true, force: true });
    await rename(fresh, dir);
    await rm(file, { force: true });
    return dir;
  } finally { await unlock(); }
}

function untar(file: string, into: string, signal: AbortSignal): Promise<void> {
  return new Promise((ok, no) => {
    const child = spawn('tar', ['-xjf', file, '-C', into, '--strip-components', '1', '--no-same-owner'], { stdio: ['ignore', 'ignore', 'pipe'], signal });
    let err = '';
    child.stderr.on('data', (b: Buffer) => { err = (err + b).slice(-2000); });
    child.once('error', (e) => no(signal.aborted ? abortError() : new SpeechError(`Could not run tar: ${e.message}`)));
    child.once('close', (code) => {
      if (code === 0) ok();
      else if (signal.aborted) no(abortError());
      else no(new SpeechError(`Could not unpack the download: ${err.trim().split('\n').at(-1) ?? `tar stopped with code ${code}`}`, { hint: /bzip2/.test(err) ? 'Install bzip2 (for example “sudo apt install bzip2”), then try again.' : 'Check that there is enough free disk space, then try again.' }));
    });
  });
}

/** Stops the server and a setup script in another window from writing the same files. */
async function lock(m: ModelSpec): Promise<() => Promise<void>> {
  const file = join(downloads(), `${m.id}.lock`);
  await mkdir(downloads(), { recursive: true });
  for (let i = 0; ; i++) {
    try { await writeFile(file, String(process.pid), { flag: 'wx' }); return () => rm(file, { force: true }); }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || i > 2) throw e;
      if (alive(file)) throw new SpeechError(`${m.label} is already being downloaded by another CUT window.`, { hint: 'Wait for it to finish, then try again.' });
      await rm(file, { force: true });
    }
  }
}
function alive(file: string): boolean {
  try { const pid = Number(readFileSync(file, 'utf8')); if (!pid || pid === process.pid) return false; process.kill(pid, 0); return true; }
  catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
}
