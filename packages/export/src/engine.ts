import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Project } from '@cut/core';

const require = createRequire(import.meta.url);

/** Remembered briefly rather than for good, so a development server notices edits. */
const stamps = new Map<string, { at: number; value: string }>();

/**
 * Identifies the code that makes pixels or sound, by its contents. Cached work from an older version of CUT is then never
 * mixed with new work, even when someone forgets to raise a version number.
 */
export function codeStamp(packages: string[]): string {
  const key = packages.join(), known = stamps.get(key);
  if (known && Date.now() - known.at < 5000) return known.value;
  const hash = createHash('sha256');
  for (const name of packages) {
    const dir = dirname(require.resolve(name));
    for (const f of readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((n) => n.endsWith('.ts')).sort()) hash.update(f).update(readFileSync(join(dir, f)));
  }
  const value = hash.digest('hex').slice(0, 16);
  stamps.set(key, { at: Date.now(), value });
  return value;
}

/** The drawing library's version matters too: an upgrade may change antialiasing. */
export const canvasVersion = (): string => (JSON.parse(readFileSync(join(dirname(require.resolve('@napi-rs/canvas')), 'package.json'), 'utf8')) as { version: string }).version;

/** What goes to the processes that draw and mix; the parts of a project they never read can be large. */
export const slim = (p: Project): Project => ({ ...p, transcripts: {}, evidence: {}, ideas: [], cuts: [], comments: [], sites: [] });
