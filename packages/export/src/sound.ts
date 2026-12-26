import { fork } from 'node:child_process';
import { mkdir, open, readFile, rename, rm, stat, writeFile, type FileHandle } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectDeps, hashJson, type Project } from '@cut/core';
import * as audio from '@cut/audio';
import type { Pcm, PcmSource } from '@cut/audio';
import { abortError, buildDerived, ffmpeg, inProject, MediaError, probeCached, resolveFile, waitFor, wavLayout } from '@cut/media';
import { codeStamp, slim } from './engine.ts';

const RATE = 48000;

let serial = 0;
/** Two jobs may write the same cached file at once, so every attempt gets its own temporary name. */
const partName = (f: string) => `${f}.part-${process.pid}-${serial++}`;

/** Reads project sound from the 48 kHz working copies, making a copy first if an asset does not have one yet. */
export class ProjectSound implements PcmSource {
  readonly warnings = new Set<string>();
  readonly #p: Project; readonly #dir: string; readonly #signal: AbortSignal | undefined;
  #files = new Map<string, Promise<{ handle: FileHandle; start: number; samples: number } | null>>();
  constructor(project: Project, projectDir: string, signal?: AbortSignal) { this.#p = project; this.#dir = projectDir; this.#signal = signal; }

  async read(assetId: string, o: { clean: boolean; from: number; to: number }): Promise<Pcm> {
    const first = Math.round(o.from * RATE), count = Math.max(0, Math.round(o.to * RATE) - first);
    const out: Pcm = { sampleRate: RATE, channels: [new Float32Array(count), new Float32Array(count)] };
    const key = `${assetId}|${o.clean}`;
    let file = this.#files.get(key);
    if (!file) this.#files.set(key, (file = this.#open(assetId, o.clean)));
    const f = await file;
    if (!f) return out;
    const a = Math.max(0, first), b = Math.min(f.samples, first + count);
    if (b <= a) return out;
    const bytes = Buffer.allocUnsafe((b - a) * 4);
    let got = 0;
    while (got < bytes.length) {
      const { bytesRead } = await f.handle.read(bytes, got, bytes.length - got, f.start + a * 4 + got);
      if (!bytesRead) break;
      got += bytesRead;
    }
    const [l, r] = out.channels, shift = a - first;
    for (let i = 0, n = got >> 2; i < n; i++) { l[i + shift] = bytes.readInt16LE(i * 4) / 32768; r[i + shift] = bytes.readInt16LE(i * 4 + 2) / 32768; }
    return out;
  }
  async close(): Promise<void> {
    for (const f of this.#files.values()) await (await f.catch(() => null))?.handle.close();
    this.#files.clear();
  }

  async #open(assetId: string, clean: boolean) {
    const a = this.#p.assets[assetId];
    if (!a) throw new MediaError(`This cut uses a sound that is no longer in the project (${assetId}).`, { hint: 'Remove that clip or add the file again.' });
    let path = clean && a.derived.audioClean ? inProject(this.#dir, a.derived.audioClean) : null;
    if (clean && !path) this.warnings.add(`“${a.name}” has no cleaned-up sound yet, so the original sound is used.`);
    if (path && !(await exists(path))) { this.warnings.add(`The cleaned-up sound of “${a.name}” is missing, so the original sound is used.`); path = null; }
    path ??= a.derived.audio ? inProject(this.#dir, a.derived.audio) : null;
    if (!path || !(await exists(path))) {
      const original = resolveFile(a.file, this.#dir);
      if (!(await exists(original))) throw new MediaError(`The sound of “${a.name}” cannot be found (${original}).`, { hint: 'Reconnect the disk or relink the file, then try again.' });
      if (!(await probeCached(original)).audio) { this.warnings.add(`“${a.name}” has no sound.`); return null; }
      path = join(this.#dir, (await buildDerived(a, this.#dir, { only: ['audio'], signal: this.#signal })).audio!);
    }
    let w = await wavLayout(path);
    if (w.channels !== 2 || w.sampleRate !== RATE || w.bits !== 16) {
      // Another tool wrote this WAV in its own format; keep a converted copy next to the other cached mixes.
      const s = await stat(path), copy = join(this.#dir, 'cache', 'sound', `${hashJson([path, s.size, s.mtimeMs])}.wav`);
      if (!(await exists(copy))) {
        await mkdir(dirname(copy), { recursive: true });
        const tmp = partName(copy);
        await ffmpeg(['-i', path, '-ac', '2', '-ar', String(RATE), '-c:a', 'pcm_s16le', '-f', 'wav', tmp], { signal: this.#signal });
        await rename(tmp, copy);
      }
      path = copy;
      w = await wavLayout(path);
    }
    return { handle: await open(path, 'r'), start: w.dataStart, samples: Math.floor(w.dataBytes / 4) };
  }
}
const sizeOf = (f: string) => stat(f).then((s) => s.size, () => null);
const exists = async (f: string) => (await sizeOf(f)) !== null;

export interface MixInfo { lufs: number; truePeak: number; warnings: string[] }
export interface MixRequest {
  project: Project; projectDir: string; sequenceId: string; music: 'full' | 'none'; range?: [number, number];
  /** Also write one WAV per bus into this folder. */
  stemsDir?: string;
  signal?: AbortSignal; onProgress?(fraction: number): void;
}

/** Identifies a mix: same hash, same sound. Suitable as an ETag. */
export function mixHash(o: Pick<MixRequest, 'project' | 'sequenceId' | 'music' | 'range'>): string {
  const p = o.project, d = collectDeps(p, o.sequenceId);
  const sequences = [...d.sequences].sort().map((id) => {
    const s = p.sequences[id];
    return {
      id, fps: s.fps, duration: s.duration, buses: s.buses, master: s.master,
      audio: s.tracks.filter((t) => t.kind === 'audio').map((t) => ({ muted: t.muted, solo: t.solo, clips: t.clips.map(({ name: _n, locked: _l, color: _c, ...c }) => c) })),
      nested: s.tracks.flatMap((t) => t.clips.filter((c) => c.kind === 'sequence').map((c) => ({ start: c.start, duration: c.duration, enabled: c.enabled, id: c.sequenceId, sourceIn: c.sourceIn }))),
    };
  });
  const files = [...d.assets].sort().map((id) => p.assets[id]).filter((a) => a?.kind !== 'image').map((a) => a && [a.id, a.file.hash ?? a.file.mtimeMs, a.derived.audioClean]);
  return hashJson({ engine: codeStamp(['@cut/audio']), root: o.sequenceId, music: o.music, range: o.range, sequences, files });
}

export type MixOrder = Omit<MixRequest, 'signal' | 'onProgress'> & { outFile: string };
export type FromMixer = { type: 'progress'; fraction: number } | { type: 'done'; info: MixInfo } | { type: 'error'; message: string; hint?: string; detail?: string };
const ENTRY = fileURLToPath(new URL('./mixer.ts', import.meta.url));

/**
 * Writes the finished mix as a 48 kHz stereo 24-bit WAV. An hour of sound needs only a few megabytes of memory. It runs in a process of
 * its own: making music takes seconds of uninterrupted work, and the server would answer nobody meanwhile, not even to a Cancel.
 */
export async function mixToFile({ signal, onProgress, outFile, ...o }: MixRequest & { outFile: string }): Promise<MixInfo> {
  if (signal?.aborted) throw abortError();
  if (!o.project.sequences[o.sequenceId]) throw new MediaError('This cut is no longer in the project.');
  await mkdir(dirname(outFile), { recursive: true });
  const tmp = partName(outFile), order: MixOrder = { ...o, project: slim(o.project), outFile: tmp };
  const child = fork(ENTRY, [], { execArgv: ['--disable-warning=ExperimentalWarning'], serialization: 'advanced', stdio: ['ignore', 'ignore', 'pipe', 'ipc'] }), gone = waitFor(child, signal);
  let answer: FromMixer | undefined, stderr = '';
  child.stderr!.setEncoding('utf8').on('data', (s: string) => { stderr = (stderr + s).slice(-4096); });
  child.on('message', (m: FromMixer) => { if (m.type === 'progress') onProgress?.(m.fraction); else answer = m; });
  child.send(order, () => undefined); // when this fails the process has ended, which is noticed below
  try {
    const { code, signal: by } = await gone;
    if (signal?.aborted) throw abortError();
    if (answer?.type === 'error') throw new MediaError(answer.message, { hint: answer.hint, detail: answer.detail });
    if (answer?.type !== 'done') throw new MediaError(`The process that mixes the sound stopped unexpectedly (${by ?? `exit ${code}`}).`, { hint: 'Try again. If it repeats, close other apps to free memory.', detail: stderr });
    await rename(tmp, outFile);
    return answer.info;
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

/** The work itself, inside that process. */
export async function writeMix(o: MixOrder, onProgress: (fraction: number) => void): Promise<MixInfo> {
  const source = new ProjectSound(o.project, o.projectDir), files = new Map<string, WavFile>(), folder = o.stemsDir, master = await WavFile.create(o.outFile);
  try {
    if (folder) await mkdir(folder, { recursive: true });
    const r = await audio.mixStream(o.project, o.sequenceId, source, { music: o.music, range: o.range, stems: Boolean(folder), onProgress }, async (m, stems) => {
      await master.add(m);
      for (const [bus, pcm] of Object.entries(stems)) {
        let f = files.get(bus);
        if (!f) files.set(bus, (f = await WavFile.create(join(folder!, `${bus.replace(/[^\w-]+/g, '_')}.wav`))));
        await f.add(pcm);
      }
    });
    await master.finish();
    for (const f of files.values()) await f.finish();
    return { lufs: r.lufs, truePeak: r.truePeak, warnings: [...source.warnings, ...r.warnings] };
  } finally { await source.close(); }
}

/** The mix for a render, reused while nothing audible has changed. */
export async function cachedMix(o: MixRequest): Promise<MixInfo & { file: string }> {
  const base = join(o.projectDir, 'cache', 'mix', mixHash(o)), file = `${base}.wav`;
  // A note or a mix that a power cut left incomplete counts as missing.
  const known = await readFile(`${base}.json`, 'utf8').then((s) => JSON.parse(s) as { info: MixInfo; bytes: number }).catch(() => null);
  if (known?.info && await sizeOf(file) === known.bytes) return { ...known.info, file };
  const info = await mixToFile({ ...o, stemsDir: undefined, outFile: file }), tmp = partName(`${base}.json`);
  await writeFile(tmp, JSON.stringify({ info, bytes: await sizeOf(file) }));
  await rename(tmp, `${base}.json`);
  return { ...info, file };
}

class WavFile {
  readonly #f: FileHandle; #samples = 0;
  private constructor(f: FileHandle) { this.#f = f; }
  static async create(path: string): Promise<WavFile> {
    const w = new WavFile(await open(path, 'w'));
    await w.#f.write(audio.wavHeader(0, 2, RATE, 24));
    return w;
  }
  async add(pcm: Pcm): Promise<void> { this.#samples += pcm.channels[0].length; await this.#f.write(audio.encodeSamples(pcm, 24)); }
  async finish(): Promise<void> { await this.#f.write(audio.wavHeader(this.#samples, 2, RATE, 24), 0, 44, 0); await this.#f.close(); }
}
