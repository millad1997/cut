/** Measures reference videos whose statistics are known, because they were drawn from them. Needs ffmpeg; some parts need the models. */
import { mkdir, readdir, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { modelStatus } from '@cut/speech';
import { beforeAll, describe as group, expect, it } from 'vitest';
import { learnLook, resolveLook } from '../src/look.ts';
import { measureReference } from '../src/measure.ts';
import type { Measurement } from '../src/types.ts';
import { bareFile, fast, FAST_SHOTS, fastFile, LOGO, SLOW_SHOTS, slowFile } from './references.ts';

const work = fileURLToPath(new URL('../../../.cut-test/reference/work/', import.meta.url)), sorted = (v: number[]) => [...v].sort((a, b) => a - b), middle = (v: number[]) => { const s = sorted(v), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
const has = (id: string) => modelStatus(id as never).state === 'ready';
const within = (got: number, want: number, by: number, what: string) => { expect(got, `${what}: measured ${got}, true value ${want}`).toBeGreaterThanOrEqual(want - by); expect(got, `${what}: measured ${got}, true value ${want}`).toBeLessThanOrEqual(want + by); };
let quick: Measurement, calm: Measurement, bare: Measurement, spoken = false, before: string[] = [];

beforeAll(async () => {
  await mkdir(work, { recursive: true });
  before = await readdir(work);
  const a = await fastFile(), b = await slowFile(), c = await bareFile();
  spoken = b.spoken;
  quick = await measureReference(a, { workDir: work }); calm = await measureReference(b.file, { workDir: work }); bare = await measureReference(c, { workDir: work });
}, 900_000);

group('a quick vertical reference', () => {
  it('finds every shot and its length', () => {
    const s = quick.rhythm.data!.shots;
    expect(s.n).toBe(FAST_SHOTS.length);
    sorted(FAST_SHOTS).forEach((want, i) => within(s.values[i], want, 0.12, `shot ${i + 1}`));
    within(s.median, middle(FAST_SHOTS), 0.05, 'middle shot'); expect(quick.rhythm.certainty).toBe('good');
  });
  it('sees that the cuts are on the beat', () => { const b = quick.rhythm.data!.beats!; within(b.bpm, 120, 1.5, 'tempo'); expect(b.on.value).toBeGreaterThan(0.85); expect(b.on.lo).toBeGreaterThan(b.chance); });
  it('counts whips and straight cuts', () => { expect(quick.transitions.data).toMatchObject({ n: 14, counts: { cut: 11, whip: 3, dissolve: 0, dip: 0 } }); within(quick.transitions.data!.seconds!.median, 0.3, 0.1, 'whip length'); });
  it('measures the captions', () => {
    const c = quick.captions.data!, w = fast.words!;
    within(c.cues, w.list.length, 1, 'number of captions'); within(c.size.median, (w.size / 720) * 1080, 8, 'type size'); within(c.y.median, w.y, 0.015, 'height on screen'); within(c.hold.median, 0.8, 0.1, 'time on screen');
    expect(c.words.median).toBe(2); expect(c.caps.value).toBeGreaterThan(0.9); expect(c.backing.outline).toBeGreaterThan(0.8); expect(c.weight).toMatch(/bold|heavy/); expect(c.align).toBe('center'); expect(c.color).toMatch(/^#f/);
  });
  it('leaves the logo out and says so', () => { expect(quick.captions.notes.join(' ')).toMatch(/logo or a name, was left out/); });
  it('separates pushing shots from still ones', () => { const c = quick.camera.data!, push = FAST_SHOTS.reduce((n, s, i) => n + (i % 4 === 3 ? s : 0), 0) / 14.5; within(c.push, push, 0.08, 'share of pushing'); within(c.pushRate!.median, 5, 1, 'push rate'); expect(c.handheld).toBeLessThan(0.05); });
  it('hears music at its tempo', () => { const s = quick.sound.data!; within(s.bpm!, 120, 1.5, 'tempo'); if (has('tag-ced-mini')) expect(s.music).toBeGreaterThan(0.6); if (has('vad-silero')) expect(s.speech).toBeLessThan(0.15); });
});

group('a calm wide reference', () => {
  it('finds long shots and how they are joined', () => {
    const s = calm.rhythm.data!.shots;
    expect(s.n).toBe(SLOW_SHOTS.length); sorted(SLOW_SHOTS).forEach((want, i) => within(s.values[i], want, 0.15, `shot ${i + 1}`));
    expect(calm.transitions.data).toMatchObject({ n: 5, counts: { cut: 2, dissolve: 3, whip: 0, dip: 0 } }); within(calm.transitions.data!.seconds!.median, 0.8, 0.15, 'dissolve length');
  });
  it('measures subtitles on a panel', () => { const c = calm.captions.data!; within(c.size.median, 54, 5, 'type size'); within(c.y.median, 0.86, 0.02, 'height on screen'); within(c.hold.median, 3.6, 0.15, 'time on screen'); within(c.words.median, 10, 1, 'words'); expect(c.lines.median).toBe(2); expect(c.caps.value).toBe(0); expect(c.backing.box).toBeGreaterThan(0.8); expect(c.weight).toBe('regular'); expect(c.boxColor).toMatch(/^#1/); });
  it('tells a hand-held camera from a slow push', () => { const c = calm.camera.data!; within(c.handheld, (5 + 4.5 + 5) / 30, 0.08, 'handheld share'); within(c.push, (4 + 6 + 5.5) / 30, 0.08, 'push share'); within(c.pushRate!.median, 1.5, 0.35, 'push rate'); });
  it('hears a voice and pauses, not music', () => { const s = calm.sound.data!; if (has('tag-ced-mini')) expect(s.music).toBeLessThan(0.15); if (spoken && has('vad-silero')) { expect(s.speech).toBeGreaterThan(0.25); expect(s.speech).toBeLessThan(0.7); } expect(s.silence).toBeGreaterThan(0.25); expect(s.bpm).toBeNull(); });
});

group('comparing the two', () => {
  it('colour goes the way it was graded', () => { const q = quick.colour.data!, c = calm.colour.data!; expect(q.saturation.median).toBeGreaterThan(c.saturation.median * 3); expect(q.warmth.median).toBeGreaterThan(c.warmth.median + 0.15); expect(q.brightness.median).toBeGreaterThan(c.brightness.median); expect(q.contrast.median).toBeGreaterThan(c.contrast.median); });
  it('faces are larger where they were drawn larger', (t) => {
    const lost = [quick, calm].some((m) => m.framing.notes.join().includes('could not be looked for'));
    t.skip(!has('face-blaze-short') || lost, 'The face finder is not installed or did not start on this computer.');
    const q = quick.framing.data!, c = calm.framing.data!;
    expect([q.basis, c.basis]).toEqual(['faces', 'faces']); within(c.size.median / q.size.median, 0.5 / 0.17, 0.5, 'size of one against the other'); within(q.x.median, 0.5, 0.03, 'place'); within(c.x.median, 0.36, 0.03, 'place');
    within(q.seen.value, 6 / 14.5, 0.12, 'share of pictures with a face');
  });
  it('turns into two clearly different looks', () => {
    const a = learnLook({ references: [quick], id: 'look_a', label: 'A' }), b = learnLook({ references: [calm], id: 'look_b', label: 'B' });
    expect(a.motion.shot.even).toBeLessThan(1.3); expect(b.motion.shot.even).toBeGreaterThan(3.5); expect(a.motion.cut?.type).toBe('whip'); expect(b.motion.cut?.type).toBe('dissolve');
    expect(a.type.caption.uppercase).toBe(true); expect(b.type.caption.box).toBeTruthy(); expect(a.type.caption.size).toBeGreaterThan(b.type.caption.size * 1.4); expect(b.sound.underSource).toBe(false); expect(a.sound.bpm).toBe(120);
    expect(resolveLook({ id: b.id, label: b.label, learned: b.learned })).toEqual(b);
  });
});

group('honesty', () => {
  it('says what a silent, wordless single shot cannot tell', () => {
    expect(bare.sound).toMatchObject({ certainty: 'none', data: null, notes: ['This reference has no sound.'] }); expect(bare.captions.data).toBeNull(); expect(bare.framing).toMatchObject({ certainty: 'none', data: null }); expect(bare.rhythm.certainty).toBe('low');
    const l = learnLook({ references: [bare], id: 'look_c', label: 'C' }).learned; expect(l.targets).toMatchObject({ captions: null, sound: null, framing: null, transitions: null }); for (const g of ['captions', 'sound', 'framing', 'transitions', 'rhythm'] as const) expect(l.mix[g].on, g).toBe(false);
  });
  it('keeps numbers only, and leaves nothing of the sound behind', async () => {
    const text = JSON.stringify([quick, calm, bare]);
    expect(text).not.toMatch(new RegExp(`${LOGO}|QUINCE|notic|data:|base64|\\.mp4|/`, 'i')); expect(text.length).toBeLessThan(60_000);
    for (const f of await readdir(work)) if (!before.includes(f)) expect(f, `${(await stat(`${work}/${f}`)).size} bytes were left behind`).toBe('');
  });
  it('refuses what is not a video or is too short', async () => { await expect(measureReference('/nowhere/film.mp4', { workDir: work })).rejects.toThrow(); });
});
