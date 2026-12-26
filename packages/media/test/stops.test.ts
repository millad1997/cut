import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { importAsset } from '../src/asset.ts';
import { browserOptions } from '../src/browser.ts';
import { ffprobe, onlyMedia } from '../src/ffmpeg.ts';

// Stands in for an ffprobe that never comes back, as it did for a live playlist named clip.mp4.
const dir = resolve(import.meta.dirname, '../../../.cut-test/media/stops'), stuck = join(dir, 'stuck-ffprobe'), clip = join(dir, 'clip.mp4'), pidFile = join(dir, 'pid');
const pid = async () => { while (!existsSync(pidFile) || !readFileSync(pidFile, 'utf8').trim()) await new Promise((r) => setTimeout(r, 10)); return Number(readFileSync(pidFile, 'utf8')); };
const alive = (p: number) => { try { process.kill(p, 0); return true; } catch { return false; } };
const gone = async (p: number) => { for (let i = 0; i < 1000 && alive(p); i++) await new Promise((r) => setTimeout(r, 20)); return !alive(p); };
beforeAll(() => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(stuck, `#!/bin/sh\necho $$ > '${pidFile}'\nexec sleep 60\n`); chmodSync(stuck, 0o755);
  writeFileSync(clip, 'any contents');
  process.env.CUT_FFPROBE = stuck;
});

describe('a reader that never comes back', () => {
  it('ends when the import is cancelled', async () => {
    writeFileSync(pidFile, '');
    const stop = new AbortController(), t0 = Date.now(), work = importAsset(clip, { signal: stop.signal });
    const p = await pid();
    stop.abort();
    await expect(work).rejects.toMatchObject({ name: 'AbortError' });
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(await gone(p)).toBe(true);
  });
  it('is given up after a while, with advice', async () => {
    await expect(ffprobe([clip], { limitMs: 200 })).rejects.toMatchObject({ message: expect.stringContaining('took too long'), hint: expect.stringContaining('iCloud') });
  });
  it('does not outlive CUT, even when CUT is killed', async () => {
    // A first one that has ended already must be off the list of what to stop.
    const code = `const { ffprobe, waitFor } = await import(${JSON.stringify(resolve(import.meta.dirname, '../src/ffmpeg.ts'))}); const { spawn } = await import('node:child_process'); await waitFor(spawn('true')); void ffprobe(['x']); process.stdin.once('data', () => process.exit(0));`;
    for (const end of ['stop', 'kill']) {
      writeFileSync(pidFile, '');
      const cut = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', code], { stdio: ['pipe', 'ignore', 'inherit'] });
      const p = await pid();
      expect(alive(p)).toBe(true);
      if (end === 'kill') cut.kill('SIGKILL'); else cut.stdin.write('stop\n');
      expect(await gone(p), end).toBe(true);
    }
  });
});

it('holds input files to known media, and leaves inputs CUT describes itself alone', () => {
  const [, list, ...rest] = onlyMedia(['-ss', '1', '-i', 'a.mp4', '-f', 'mp4', 'out.mp4']).slice(2);
  expect(rest).toEqual(['-i', 'a.mp4', '-f', 'mp4', 'out.mp4']);
  expect(list.split(',')).toEqual(expect.arrayContaining(['mov', 'matroska', 'wav', 'png_pipe']));
  for (const playlist of ['dash', 'hls', 'concat', 'concatf', 'sdp', 'rtsp', 'imf', 'webm_dash_manifest', 'svg_pipe', 'lavfi']) expect(list.split(',')).not.toContain(playlist);
  expect(onlyMedia(['-f', 'lavfi', '-i', 'sine', '-i', 'b.wav'])).toEqual(['-f', 'lavfi', '-i', 'sine', '-format_whitelist', list, '-i', 'b.wav']);
});

it('starts browsers in their sandbox and without the keys of the user', () => {
  const o = browserOptions({ PATH: '/bin', HOME: '/me', LC_ALL: 'C', https_proxy: 'http://p', ANTHROPIC_API_KEY: 'k', YOUTUBE_API_KEY: 'k', AWS_SECRET_ACCESS_KEY: 'k', GH_TOKEN: 'k' }, false);
  expect(o).toEqual({ chromiumSandbox: true, env: { PATH: '/bin', HOME: '/me', LC_ALL: 'C', https_proxy: 'http://p' } });
  expect(browserOptions({}, true).chromiumSandbox).toBe(false);
});
