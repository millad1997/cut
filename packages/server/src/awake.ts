import { spawn } from 'node:child_process';

/**
 * Keeps a Mac from falling asleep while CUT works, because a busy processor does not. The screen may still turn off, and
 * closing the lid still puts the Mac to sleep. Returns the function that ends it; it also ends when CUT does, however CUT ends.
 * Does nothing on other systems.
 */
export function stayAwake(program = '/usr/bin/caffeinate'): () => void {
  if (process.platform !== 'darwin') return () => undefined;
  const child = spawn(program, ['-i', '-w', String(process.pid)], { stdio: 'ignore' });
  child.once('error', () => undefined); // work goes on without it
  child.unref();
  return () => { child.kill(); };
}
