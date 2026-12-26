import { spawn, type ChildProcess, type StdioOptions } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { abortError, MediaError } from './errors.ts';
import { tools } from './tools.ts';

const STDERR_KEEP = 256 * 1024;

export interface FfmpegOptions {
  signal?: AbortSignal;
  input?: Readable | Buffer;
  /** Seconds of output written so far. */
  onProgress?(sec: number): void;
  /** Return what ffmpeg writes to `pipe:1`. */
  capture?: 'stdout';
}
export interface RunOptions extends FfmpegOptions { logLevel?: 'error' | 'warning' | 'info'; onStderr?(line: string): void }

/** Runs ffmpeg and returns both streams. Most callers want `ffmpeg()`. */
export async function runFfmpeg(args: string[], o: RunOptions = {}): Promise<{ stdout: Buffer; stderr: string }> {
  if (o.signal?.aborted) throw abortError();
  // Progress uses its own descriptor so it can never mix with captured output or log lines.
  const stdio: StdioOptions = [o.input ? 'pipe' : 'ignore', o.capture ? 'pipe' : 'ignore', 'pipe', o.onProgress ? 'pipe' : 'ignore'];
  const full = ['-hide_banner', '-nostats', '-loglevel', o.logLevel ?? 'warning', ...(o.input ? [] : ['-nostdin']), ...(o.onProgress ? ['-progress', 'pipe:3', '-stats_period', '0.25'] : []), '-y', ...args];
  const child = spawn(tools.ffmpeg, full, { stdio });
  const done = waitFor(child, o.signal);

  const out: Buffer[] = [];
  child.stdout?.on('data', (b: Buffer) => out.push(b));
  let stderr = '', line = '';
  child.stderr?.setEncoding('utf8').on('data', (s: string) => {
    stderr = (stderr + s).slice(-STDERR_KEEP);
    if (!o.onStderr) return;
    line += s;
    const parts = line.split(/\r?\n/);
    line = parts.pop() ?? '';
    parts.forEach(o.onStderr);
  });
  if (o.onProgress) (child.stdio[3] as Readable).setEncoding('utf8').on('data', (s: string) => {
    for (const m of s.matchAll(/out_time_us=(\d+)/g)) o.onProgress!(Number(m[1]) / 1e6);
  });
  if (o.input) {
    const src = Buffer.isBuffer(o.input) ? Readable.from([o.input]) : o.input;
    // ffmpeg may stop reading early (it has what it needs, or it failed). Its exit status is what counts.
    pipeline(src, child.stdin!).catch(() => undefined);
  }
  const { code, signal } = await done;
  if (o.signal?.aborted) throw abortError();
  if (code !== 0) throw explain(stderr, args, signal);
  if (o.onStderr && line) o.onStderr(line);
  return { stdout: Buffer.concat(out), stderr };
}

export async function ffmpeg(args: string[], o: FfmpegOptions = {}): Promise<Buffer> {
  return (await runFfmpeg(args, o)).stdout;
}

export async function ffprobe(args: string[], o: { signal?: AbortSignal } = {}): Promise<{ stdout: string; stderr: string }> {
  if (o.signal?.aborted) throw abortError();
  const child = spawn(tools.ffprobe, ['-hide_banner', '-v', 'error', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  const done = waitFor(child, o.signal);
  const out: Buffer[] = [];
  let stderr = '';
  child.stdout.on('data', (b: Buffer) => out.push(b));
  child.stderr.setEncoding('utf8').on('data', (s: string) => { stderr = (stderr + s).slice(-STDERR_KEEP); });
  const { code, signal } = await done;
  if (o.signal?.aborted) throw abortError();
  if (code !== 0) throw explain(stderr, args, signal);
  return { stdout: Buffer.concat(out).toString('utf8'), stderr };
}

/** Resolves once the process has gone. Aborting stops it, harder if it does not listen. */
export function waitFor(child: ChildProcess, signal?: AbortSignal): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
  return new Promise((resolve, reject) => {
    const stop = () => { child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 1500).unref(); };
    signal?.addEventListener('abort', stop, { once: true });
    child.once('error', (e) => { signal?.removeEventListener('abort', stop); reject(new MediaError(`Could not start ${child.spawnfile}: ${e.message}`, { cause: e })); });
    child.once('close', (code, sig) => { signal?.removeEventListener('abort', stop); resolve({ code, signal: sig }); });
  });
}

const CAUSES: [RegExp, string, string?][] = [
  [/moov atom not found/i, 'This recording was cut off before it was finished, so its index is missing.', 'Copy the file from the camera or phone again, or repair it before importing.'],
  [/No space left on device/i, 'The disk is full.', 'Free some space, then try again.'],
  [/Permission denied/i, 'CUT is not allowed to read or write this file.', 'Check the file permissions, or on macOS allow access in System Settings, Privacy & Security.'],
  [/No such file or directory/i, 'The file could not be found.', 'It may have been moved or its disk is not connected.'],
  [/Unknown encoder '([^']+)'|Encoder ([^ ]+) not found/i, 'This copy of ffmpeg cannot write the requested format.', 'Install a complete build ("brew install ffmpeg-full" on macOS).'],
  [/No such filter: '([^']+)'/i, 'This copy of ffmpeg is missing a feature CUT needs.', 'Install a complete build ("brew install ffmpeg-full" on macOS).'],
  [/Decoder .* not found|Unknown decoder|Could not find codec parameters/i, 'This file uses a format ffmpeg cannot read.'],
  [/matches no streams|does not contain any stream/i, 'The file does not contain the picture or sound that was asked for.'],
  [/Invalid data found when processing input|End of file/i, 'This file is damaged, or it is not a media file.'],
];

export function explain(stderr: string, args: string[], signal: NodeJS.Signals | null = null): MediaError {
  const lines = stderr.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const detail = `ffmpeg ${args.join(' ')}\n${lines.slice(-40).join('\n')}`;
  if (signal) return new MediaError(`ffmpeg was stopped by the system (${signal}).`, { hint: 'This usually means the computer ran out of memory. Close other apps and try again.', detail });
  for (const [re, message, hint] of CAUSES) {
    const hit = re.exec(stderr);
    if (hit) return new MediaError(hit[1] ?? hit[2] ? `${message} (missing: ${hit[1] ?? hit[2]})` : message, { hint, detail });
  }
  const last = lines.filter((l) => !/^(Conversion failed|Error (opening|while)|\[out#)/.test(l)).at(-1) ?? lines.at(-1) ?? 'no message';
  return new MediaError(`ffmpeg could not finish: ${last}`, { detail });
}

/** For file names placed inside a filter graph, where `:`, `'`, `,` and friends are syntax. */
export const filterPath = (file: string): string => file.replace(/\\/g, '\\\\').replace(/([:'])/g, '\\$1').replace(/([\\'[\],;])/g, '\\$1');

const filterSupport = new Map<string, Promise<Set<string>>>();
/** Names of the filters or encoders this ffmpeg has. */
export function ffmpegHas(kind: 'filters' | 'encoders' | 'decoders'): Promise<Set<string>> {
  let p = filterSupport.get(kind);
  if (!p) {
    p = runFfmpeg([`-${kind}`], { capture: 'stdout' }).then(({ stdout }) => new Set(Array.from(stdout.toString().matchAll(/^ [ A-Z.|]{2,8}\s+([a-z0-9_-]+)\s/gim), (m) => m[1])));
    filterSupport.set(kind, p);
  }
  return p;
}
