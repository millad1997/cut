import { mkdirSync, rmSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { importAsset, probe, runFfmpeg } from '@cut/media';
import { flashBeep, lateAudio, OUT, silent } from '../../media/test/testmedia.ts';
import { cachedMix, mixHash, mixToFile, ProjectSound } from '../src/sound.ts';
import { project, sound, synth, video } from './builders.ts';

const dir = join(OUT, 'sound-test');
beforeAll(() => { rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); });

describe('project sound', () => {
  it('reads aligned sound, with silence outside the file, and makes a working copy when none exists', async () => {
    const a = await importAsset(await lateAudio());
    const src = new ProjectSound(project({ width: 100, height: 100, duration: 60, assets: [a] }), dir);
    const loud = async (from: number, to: number) => { const p = await src.read(a.id, { clean: false, from, to }); expect(p.channels[0]).toHaveLength(Math.round((to - from) * 48000)); return Math.max(...p.channels[0].map(Math.abs)); };
    expect(await loud(1.49, 1.52)).toBeGreaterThan(0.5);
    expect(await loud(1.0, 1.4)).toBe(0);
    expect(await loud(-1, -0.5)).toBe(0);
    expect(await loud(60, 61)).toBe(0);
    await src.close();
  });
  it('treats a file without sound as silence and says so', async () => {
    const a = await importAsset(await silent());
    const src = new ProjectSound(project({ width: 100, height: 100, duration: 60, assets: [a] }), dir);
    expect((await src.read(a.id, { clean: false, from: 0, to: 0.1 })).channels[0]).toHaveLength(4800);
    expect([...src.warnings].join()).toMatch(/has no sound/);
    await src.close();
  });
  it('writes a mix of the exact length with the reported loudness, plus stems', async () => {
    const a = await importAsset(await flashBeep());
    const p = project({ width: 100, height: 100, duration: 150, assets: [a], audio: [[sound(a.id, 0, 150)], [synth('bed', 0, 150, { bus: 'music', params: { bpm: 100 } })]] });
    const r = await mixToFile({ project: p, projectDir: dir, sequenceId: 'main', music: 'full', outFile: join(dir, 'mix.wav'), stemsDir: join(dir, 'stems') });
    const info = await probe(join(dir, 'mix.wav'));
    expect(info.audio).toMatchObject({ sampleRate: 48000, channels: 2 });
    expect(info.audio!.durationSec).toBeCloseTo(5, 5);
    const { stderr } = await runFfmpeg(['-i', join(dir, 'mix.wav'), '-af', 'ebur128=peak=true:framelog=quiet', '-f', 'null', '-'], { logLevel: 'info' });
    expect(Math.abs(Number(/I:\s+(-?[\d.]+) LUFS/.exec(stderr)![1]) - r.lufs)).toBeLessThan(0.3);
    expect(r.truePeak).toBeLessThanOrEqual(-0.9);
    expect((await readdir(join(dir, 'stems'))).sort()).toEqual(expect.arrayContaining(['music.wav', 'source.wav']));
  });
  it('reuses a mix until something audible changes', async () => {
    const p = project({ width: 100, height: 100, duration: 60, visual: [[]], audio: [[synth('tap', 10, 10)]] });
    const o = { project: p, projectDir: dir, sequenceId: 'main', music: 'full' as const };
    const first = await cachedMix(o), at = (await stat(first.file)).mtimeMs;
    expect((await stat((await cachedMix(o)).file)).mtimeMs).toBe(at);
    const q = structuredClone(p), h = mixHash(o);
    q.sequences.main.background = '#ffffff';
    q.sequences.main.tracks[0].clips.push(video('none', 0, 10, 100, 100));
    q.sequences.main.tracks.at(-1)!.clips[0].name = 'renamed';
    expect(mixHash({ ...o, project: q })).not.toBe('');
    q.sequences.main.tracks[0].clips = [];
    expect(mixHash({ ...o, project: q })).toBe(h);
    q.sequences.main.tracks.at(-1)!.clips[0].start = 12;
    expect(mixHash({ ...o, project: q })).not.toBe(h);
  });
});
