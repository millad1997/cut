import { describe, expect, it } from 'vitest';
import { inProject, resolveFile } from '../src/asset.ts';
import { toneMap, toSdr } from '../src/color.ts';
import { explain, filterPath } from '../src/ffmpeg.ts';
import { analyseRate } from '../src/probe.ts';
import { findTool } from '../src/tools.ts';

describe('frame rate analysis', () => {
  const at = (n: number, f: (i: number) => number) => [Array.from({ length: n }, (_, i) => f(i))];
  it('ignores clock rounding', () => {
    expect(analyseRate(at(200, (i) => Math.round((i / 30) * 1000) / 1000)).vfr).toBe(false);
    expect(analyseRate(at(200, (i) => Math.round(i * 20.02) / 600)).vfr).toBe(false);
  });
  it('spots dropped frames and uneven recording', () => {
    expect(analyseRate(at(200, (i) => (i + Math.floor(i / 20)) / 30)).vfr).toBe(true);
    expect(analyseRate(at(200, (i) => i / 30 + (i % 3) * 0.01)).vfr).toBe(true);
  });
  it('does not count the jump between two sampled places as a gap', () => {
    expect(analyseRate([...at(50, (i) => i / 25), ...at(50, (i) => 600 + i / 25)]).vfr).toBe(false);
  });
});

describe('HDR to SDR', () => {
  it('keeps greys neutral, rises steadily and never clips paper white', () => {
    for (const t of ['pq', 'hlg'] as const) {
      let last = -1;
      for (let v = 0; v <= 1.0001; v += 0.05) {
        const [r, g, b] = toneMap([v, v, v], t);
        expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(0.004);
        expect(g).toBeGreaterThanOrEqual(last - 1e-9);
        last = g;
      }
    }
    // 203 nits, diffuse white: 0.58 in PQ, 0.75 in HLG.
    for (const w of [toneMap([0.5807, 0.5807, 0.5807], 'pq'), toneMap([0.75, 0.75, 0.75], 'hlg')]) { expect(w[0]).toBeGreaterThan(0.88); expect(w[0]).toBeLessThan(0.97); }
  });
  it('stays in range for saturated colours', () => {
    for (const c of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0]] as [number, number, number][]) for (const x of toneMap(c, 'hlg')) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(1); }
  });
});

describe('colour filters', () => {
  const v = { width: 1920, height: 1080, rotation: 0, durationSec: 1, fps: 30, vfr: false, startSec: 0, hdr: false, alpha: false };
  it('assumes BT.709 for untagged HD and BT.601 for untagged SD', () => {
    expect(toSdr(v, v, 'rgba')).toContain('in_color_matrix=bt709:in_range=tv');
    expect(toSdr({ ...v, width: 640, height: 480 }, v, 'rgba')).toContain('in_color_matrix=bt601');
    expect(toSdr({ ...v, pixFmt: 'yuvj420p' }, v, 'rgba')).toContain('in_range=pc');
    expect(toSdr({ ...v, pixFmt: 'gbrp' }, v, 'yuv420p')).not.toContain('in_color_matrix');
  });
});

describe('paths and messages', () => {
  it('refuses project paths that leave the project folder', () => {
    expect(inProject('/p/one', 'media/a.wav')).toBe('/p/one/media/a.wav');
    for (const bad of ['../two/a.wav', '/etc/passwd', 'media/../../x']) expect(() => inProject('/p/one', bad)).toThrow(/outside its own folder/);
    expect(() => resolveFile({ path: 'relative.mov', scope: 'original' }, '/p')).toThrow(/without a full path/);
    expect(resolveFile({ path: '/films/a.mov', scope: 'original' }, '/p')).toBe('/films/a.mov');
  });
  it('escapes names inside filter graphs', () => {
    expect(filterPath("/tmp/it's: a, b.cube")).not.toMatch(/(^|[^\\])[',:]/);
  });
  it('turns ffmpeg output into something a person can act on', () => {
    expect(explain('[mov,mp4] moov atom not found\nx: Invalid data found when processing input', []).message).toMatch(/cut off before it was finished/);
    expect(explain("Unknown encoder 'libx264'", []).message).toMatch(/missing: libx264/);
    expect(explain("Unrecognized option 'fps_mode'.\nError splitting the argument list: Option not found", [])).toMatchObject({ message: expect.stringContaining('5.1 or newer'), hint: expect.stringContaining('brew upgrade') });
    expect(explain('av_interleaved_write_frame(): No space left on device', []).message).toBe('The disk is full.');
    expect(explain('Something odd\nConversion failed!', []).message).toBe('ffmpeg could not finish: Something odd');
    expect(explain('', [], 'SIGKILL').message).toMatch(/stopped by the system/);
  });
  it('finds ffmpeg from the override first and complains when the override is wrong', () => {
    expect(findTool('ffmpeg', { CUT_FFMPEG: process.execPath })).toBe(process.execPath);
    expect(() => findTool('ffprobe', { CUT_FFPROBE: '/nowhere/ffprobe' })).toThrow(/CUT_FFPROBE points to/);
  });
});
