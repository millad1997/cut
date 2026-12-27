import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Job } from '@cut/core';
import { afterEach, expect, test, vi } from 'vitest';
import { fakeExporter, harness, idea, plan, quiet, type Harness } from './helpers.ts';

const seen = vi.hoisted(() => [] as string[]);
vi.mock('../src/awake.ts', () => ({ stayAwake: () => { seen.push('awake'); return () => { seen.push('may sleep'); }; } }));

let h: Harness | undefined;
afterEach(async () => { await h?.dispose(); h = undefined; });

test('the Mac is kept awake from the first job to the end of the last', async () => {
  h = await harness({ services: { ...quiet, exporter: fakeExporter({ frameMs: 4 }) } });
  const id = (await h.call('POST', '/api/projects', { name: 'P' })).body.project.id as string, made = plan('i', 'tiktok');
  await h.server.app.store.change(id, 'Make', (d) => { for (const s of made.sequences) d.sequences[s.id] = s; d.cuts.push(made.cut); d.ideas.push(idea('i', 'website', 1)); }, { origin: 'director' });
  expect(seen).toEqual([]);
  const render = async () => (await h!.call('POST', `/api/projects/${id}/render`, { sequenceId: made.cut.sequenceId })).body as Job;
  const jobs = [await render(), await render()];
  for (const j of jobs) await h.finish(j);
  await vi.waitFor(() => expect(seen).toEqual(['awake', 'may sleep']));
});

test('uses the program macOS has for it, tied to CUT itself, and does nothing elsewhere', async () => {
  const { stayAwake } = await vi.importActual<typeof import('../src/awake.ts')>('../src/awake.ts'), dir = mkdtempSync(join(tmpdir(), 'cut-awake-')), log = join(dir, 'log'), platform = process.platform;
  writeFileSync(join(dir, 'caffeinate'), `#!/bin/sh\ntrap 'echo stopped >> "${log}"; exit' TERM\necho "$@" > "${log}"\nwhile :; do sleep 0.02; done\n`);
  chmodSync(join(dir, 'caffeinate'), 0o755);
  try {
    Object.defineProperty(process, 'platform', { value: 'linux' });
    stayAwake(join(dir, 'caffeinate'))();
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    const rest = stayAwake(join(dir, 'caffeinate'));
    await vi.waitFor(() => expect(readFileSync(log, 'utf8')).toBe(`-i -w ${process.pid}\n`));
    rest();
    await vi.waitFor(() => expect(readFileSync(log, 'utf8')).toMatch(/stopped/));
    stayAwake('/nowhere/caffeinate')();
    await new Promise((r) => setTimeout(r, 50));
  } finally { Object.defineProperty(process, 'platform', { value: platform }); rmSync(dir, { recursive: true, force: true }); }
});
