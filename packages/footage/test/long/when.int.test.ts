import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { importAsset } from '@cut/media';
import { afterAll, expect, test } from 'vitest';
import { recordedAt } from '../../src/long/when.ts';

const dir = mkdtempSync(join(tmpdir(), 'cut-when-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const clip = (name: string, tags: string[]) => { const f = join(dir, name); execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=s=64x64:d=0.4', ...tags, f]); utimesSync(f, 1_700_000_000, 1_700_000_000); return f; };
test('the camera’s own date wins over the file name, and the file name over the date on disk', async () => {
  expect(await recordedAt(await importAsset(clip('20250101_plain.mp4', ['-metadata', 'creation_time=2026-03-02T09:12:00Z'])), dir)).toEqual({ ms: Date.UTC(2026, 2, 2, 9, 12), basis: 'camera' });
  expect((await recordedAt(await importAsset(clip('20250101_120000.mp4', [])), dir)).basis).toBe('name');
  expect(await recordedAt(await importAsset(clip('clip.mp4', [])), dir)).toEqual({ ms: 1_700_000_000_000, basis: 'file' });
});
