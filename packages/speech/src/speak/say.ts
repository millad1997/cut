/** The voices built into macOS, used when the Kokoro voices are not installed. */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { abortError, SpeechError } from '../errors.ts';
import type { Voice } from './voices.ts';

export const SAY = '/usr/bin/say';
export const hasSay = (): boolean => process.platform === 'darwin' && existsSync(SAY);

function run(bin: string, args: string[], signal?: AbortSignal): Promise<string> {
  return new Promise((ok, no) => {
    const c = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], signal });
    let out = '', err = '';
    c.stdout.on('data', (b: Buffer) => { out += b; }); c.stderr.on('data', (b: Buffer) => { err += b; });
    c.once('error', (e) => no(signal?.aborted ? abortError() : new SpeechError(`The macOS voice could not be used: ${e.message}`)));
    c.once('close', (code) => (code === 0 ? ok(out) : no(signal?.aborted ? abortError() : new SpeechError(`The macOS voice stopped: ${err.trim() || `code ${code}`}`))));
  });
}

/** `say -v ?` prints lines such as “Samantha            en_US    # Hello! My name is Samantha.” */
export function parseSayVoices(list: string): Voice[] {
  return list.split('\n').flatMap((line) => {
    const m = /^(.+?)\s+([a-z]{2,3}[_-][A-Z0-9]{2,3})\s+#/.exec(line);
    return m ? [{ id: `say:${m[1].trim()}`, label: m[1].trim(), lang: m[2].replace('_', '-'), style: 'macOS system voice', sid: 0 }] : [];
  });
}
/** Voices for the given language prefix; novelty voices are left at the end by macOS and are harmless. */
export const sayVoices = async (lang = 'en', bin = SAY): Promise<Voice[]> => parseSayVoices(await run(bin, ['-v', '?'])).filter((v) => v.lang.startsWith(lang));

export async function sayLine(o: { text: string; voice: string; speed: number; out: string; signal?: AbortSignal; bin?: string }): Promise<void> {
  // Read from a file, so that a line starting with a dash is not taken for an option.
  const script = `${o.out}.txt`;
  await writeFile(script, o.text);
  try { await run(o.bin ?? SAY, ['-v', o.voice.replace(/^say:/, ''), '-r', String(Math.round(178 * o.speed)), '-o', o.out, '--file-format=WAVE', '--data-format=LEI16@24000', '-f', script], o.signal); }
  finally { await rm(script, { force: true }); }
}
