import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const path = '../../../scripts/lib.mjs';
const lib = await import(path) as {
  nodeOk(v: [number, number]): boolean; packagesState(root: string): string; buildState(app: string, root: string): string; freePort(from: number): Promise<number>;
};
let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'cut-scripts-')); });
afterEach(() => rmSync(root, { recursive: true, force: true }));
const put = (file: string, data: unknown) => { mkdirSync(join(root, file, '..'), { recursive: true }); writeFileSync(join(root, file), typeof data === 'string' ? data : JSON.stringify(data)); };

it('knows which Node versions run TypeScript files', () => {
  expect([[22, 17], [22, 18], [22, 24], [23, 5], [23, 6], [24, 0], [20, 19]].map((v) => lib.nodeOk(v as [number, number]))).toEqual([false, true, true, false, true, true, false]);
});

describe('packagesState', () => {
  const lock = (version: string) => ({ packages: { '': {}, 'node_modules/a': { version }, 'node_modules/b': { version: '1.0.0', optional: true }, 'packages/x': {}, 'node_modules/@cut/x': { link: true } } });
  it('compares what is installed with the lock file', () => {
    put('package-lock.json', lock('2.0.0'));
    expect(lib.packagesState(root)).toBe('missing');
    put('node_modules/.package-lock.json', { packages: { 'node_modules/a': { version: '2.0.0' } } });
    expect(lib.packagesState(root)).toBe('ok');   // an optional package for another system may be absent
    put('package-lock.json', lock('2.1.0'));
    expect(lib.packagesState(root)).toBe('stale');
  });
  it('does not trust packages copied from another kind of computer', () => {
    put('package-lock.json', lock('2.0.0'));
    put('node_modules/.package-lock.json', { packages: { 'node_modules/a': { version: '2.0.0' } } });
    put('node_modules/.cut-install.json', { lock: 'x', platform: 'other-cpu' });
    expect(lib.packagesState(root)).toBe('stale');
  });
});

it('buildState: a page is stale when any source it is made from is newer', () => {
  expect(lib.buildState('studio', root)).toBe('none');
  put('apps/studio/index.html', ''); put('apps/studio/src/a.ts', ''); put('packages/core/src/b.ts', ''); put('package-lock.json', '{}');
  expect(lib.buildState('studio', root)).toBe('stale');
  put('apps/studio/dist/index.html', ''); utimesSync(join(root, 'apps/studio/dist/index.html'), new Date(), new Date(Date.now() + 5000));
  expect(lib.buildState('studio', root)).toBe('fresh');
  utimesSync(join(root, 'packages/core/src/b.ts'), new Date(), new Date(Date.now() + 9000));
  expect(lib.buildState('studio', root)).toBe('stale');
});

it('freePort skips a port that is in use', async () => {
  const s = createServer(); await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  const { port } = s.address() as { port: number };
  try { expect(await lib.freePort(port)).toBeGreaterThan(port); } finally { s.close(); }
});

it('runs Homebrew only after a yes, and shows the command when there is nobody to ask', () => {
  put('bin/brew', '#!/bin/sh\necho "brew was run: $@"\n'); chmodSync(join(root, 'bin/brew'), 0o755);
  const setup = new URL('../../../scripts/setup.mjs', import.meta.url).href;
  const install = (yes: boolean) => spawnSync(process.execPath, ['--input-type=module', '-e', `Object.defineProperty(process, 'platform', { value: 'darwin' }); const { installFfmpeg } = await import(${JSON.stringify(setup)}); await installFfmpeg(${yes});`], { encoding: 'utf8', env: { PATH: join(root, 'bin'), HOMEBREW_PREFIX: root, HOME: root } }).stdout; // no ffmpeg anywhere
  expect(install(false)).toContain('Run this, then ./cut setup again:\n  brew install ffmpeg');
  expect(install(false)).not.toContain('brew was run');
  expect(install(true)).toContain('brew was run: install ffmpeg');
});
