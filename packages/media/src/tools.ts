import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { MediaError } from './errors.ts';

/** GUI launches on macOS do not inherit the shell's PATH, so Homebrew's folders are always checked too. */
const EXTRA_DIRS = ['/opt/homebrew/bin', '/usr/local/bin', '/opt/local/bin', '/usr/bin'];

function runnable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch { return false; }
}

export function findTool(name: 'ffmpeg' | 'ffprobe', env: NodeJS.ProcessEnv = process.env): string {
  const override = env[name === 'ffmpeg' ? 'CUT_FFMPEG' : 'CUT_FFPROBE'];
  if (override) {
    if (runnable(override)) return override;
    throw new MediaError(`${name === 'ffmpeg' ? 'CUT_FFMPEG' : 'CUT_FFPROBE'} points to ${override}, which is not a program that can be run.`);
  }
  for (const dir of [...(env.PATH ?? '').split(delimiter), ...EXTRA_DIRS]) {
    if (dir && runnable(join(dir, name))) return join(dir, name);
  }
  throw new MediaError(`${name} is not installed.`, { hint: process.platform === 'darwin' ? 'Run "brew install ffmpeg", then start CUT again.' : 'Install ffmpeg with your package manager (for example "sudo apt install ffmpeg"), then start CUT again.' });
}

const found: { ffmpeg?: string; ffprobe?: string } = {};
/** Looked up on first use, so importing this package never fails on a machine without ffmpeg. */
export const tools: { readonly ffmpeg: string; readonly ffprobe: string } = {
  get ffmpeg() { return (found.ffmpeg ??= findTool('ffmpeg')); },
  get ffprobe() { return (found.ffprobe ??= findTool('ffprobe')); },
};
