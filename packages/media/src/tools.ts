import { accessSync, constants, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { MediaError } from './errors.ts';

/**
 * Where ffmpeg is looked for, best first: programs put there by hand for CUT, Homebrew's complete build (which it keeps out
 * of the usual folder), then PATH. GUI launches on macOS do not inherit the shell's PATH, so Homebrew's folders are always
 * checked too. scripts/lib.mjs has the same list.
 */
export function toolDirs(env: NodeJS.ProcessEnv = process.env): string[] {
  const brew = env.HOMEBREW_PREFIX ? [env.HOMEBREW_PREFIX] : ['/opt/homebrew', '/usr/local'];
  return [join(homedir(), '.cut', 'bin'), ...brew.map((d) => join(d, 'opt', 'ffmpeg-full', 'bin')), ...(env.PATH ?? '/usr/bin').split(delimiter).filter(Boolean), ...brew.map((d) => join(d, 'bin')), '/opt/local/bin'];
}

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
  const dirs = toolDirs(env), usable = (dir: string, names: string[]) => names.every((n) => runnable(join(dir, n)));
  // Both programs from one folder when possible, so that they are the same version.
  const dir = dirs.find((d) => usable(d, ['ffmpeg', 'ffprobe'])) ?? dirs.find((d) => usable(d, [name]));
  if (dir) return join(dir, name);
  throw new MediaError(`${name} is not installed.`, { hint: process.platform === 'darwin' ? 'Run "brew install ffmpeg", then start CUT again.' : 'Install ffmpeg with your package manager (for example "sudo apt install ffmpeg"), then start CUT again.' });
}

const found: { ffmpeg?: string; ffprobe?: string } = {};
/** Looked up on first use, so importing this package never fails on a machine without ffmpeg. */
export const tools: { readonly ffmpeg: string; readonly ffprobe: string } = {
  get ffmpeg() { return (found.ffmpeg ??= findTool('ffmpeg')); },
  get ffprobe() { return (found.ffprobe ??= findTool('ffprobe')); },
};
