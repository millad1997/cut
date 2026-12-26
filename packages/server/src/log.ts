import { appendFileSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { inspect } from 'node:util';

const LIMIT = 2_000_000;

/** Notes go to the terminal CUT runs in and to cut.log, because that window is often closed by the time somebody asks what happened. */
export function logTo(home: string): (message: string, error?: unknown) => void {
  const file = join(home, 'cut.log');
  try { if (statSync(file).size > LIMIT) renameSync(file, join(home, 'cut-old.log')); } catch { /* there is none yet */ }
  return (message, error) => {
    console.error(`[cut] ${message}`, ...(error === undefined ? [] : [error]));
    try { appendFileSync(file, `${new Date().toISOString()}  ${message}\n${error === undefined ? '' : `${inspect(error)}\n`}`, { mode: 0o600 }); } catch { /* a full disk must not turn a note into a second failure */ }
  };
}
