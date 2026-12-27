/** Three recordings of one event, made here, put on one clock, cut between, and checked in the finished file: every picture carries the number of the event's own picture. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { encodeWav } from '@cut/audio/wav.ts';
import { createProject, DEFAULT_RENDER, framesToSec, rng, type Project } from '@cut/core';
import { renderSequence } from '@cut/export';
import { buildDerived, importAsset } from '@cut/media';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { analysis, script } from '../helpers.ts';
import { findGroups, insertMaster, longform, planAngles, replan, secondAt, setAngle } from '../../src/long/index.ts';

const root = resolve(import.meta.dirname, '../../../../.cut-test/long'), SECONDS = 46, FPS = 25, CELL = 20, BITS = 12;
mkdirSync(root, { recursive: true });
const dir = mkdtempSync(join(root, 'int-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
/** The first runs a little fast and started late, the last is dull and noisy. */
const CAMERAS = [{ id: 'one', start: 3.217, clock: 48009, af: 'anull', noise: 0.0005 }, { id: 'two', start: 0, clock: 48000, af: 'lowpass=f=6000,volume=-6dB', noise: 0.002 }, { id: 'three', start: 5.61, clock: 47990, af: 'highpass=f=250,lowpass=f=3200,aecho=0.8:0.5:31|57:0.4|0.25,volume=-12dB', noise: 0.004 }];
let p: Project;
beforeAll(async () => {
  const r = rng(11), x = new Float32Array(SECONDS * 48000);
  for (let at = 0.3; at < SECONDS - 1;) { const len = 0.08 + r() * 0.28, pitch = 90 + r() * 140, tone = 500 + r() * 1800, n = Math.floor(len * 48000), s = Math.floor(at * 48000), w = (2 * Math.PI * tone) / 48000; let a = 0, b = 0; for (let i = 0; i < n; i++) { const v = (((i * pitch) / 48000) % 1 < 0.12 ? 1 : 0) + (r() - 0.5) * 0.3 + 1.94 * Math.cos(w) * a - 0.94 * b; b = a; a = v; x[s + i] += v * Math.sin((Math.PI * i) / n) ** 0.6 * 0.02; } at += len + (r() < 0.2 ? 0.4 + r() * 0.6 : 0.03 + r() * 0.12); }
  writeFileSync(join(dir, 'event.wav'), encodeWav({ sampleRate: 48000, channels: [x, x] }, 16));
  p = createProject('angles', {}, 'prj_angles');
  for (const [i, c] of CAMERAS.entries()) {
    const file = join(dir, `${c.id}.mp4`), drift = 48000 / c.clock - 1;
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=0x${['406080', '804030', '307050'][i]}:s=640x360:r=${FPS}:d=${SECONDS}`, '-f', 'lavfi', '-i', `color=c=black:s=${CELL * BITS}x${CELL}:r=${FPS}:d=${SECONDS},format=gray,geq=lum='if(mod(floor(N/pow(2\\,floor(X/${CELL})))\\,2)\\,255\\,0)'`, '-i', join(dir, 'event.wav'), '-filter_complex',
      `[1:v]format=yuv420p[s];[0:v]format=yuv420p[b];[b][s]overlay=10:10,setpts='(PTS-${c.start}/TB)*${1 + drift}',fps=${FPS}:start_time=0:round=near[v];[2:a]atrim=start_sample=${Math.round(c.start * 48000)},asetpts=PTS-STARTPTS,${c.af},asetrate=${c.clock},aresample=48000[t];anoisesrc=r=48000:a=${c.noise}:seed=${i + 3}[n];[t][n]amix=inputs=2:duration=first:normalize=0[a]`, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18', '-g', '25', '-c:a', 'aac', '-b:a', '128k', file]);
    const a = { ...(await importAsset(file)), id: c.id }; a.derived = await buildDerived(a, dir, { only: ['audio', 'proxy'] }); p.assets[c.id] = a;
  }
  // Who talks is given, because this test is about time and not about recognising people.
  const lines: [string, string, number?][] = Array.from({ length: 12 }, (_, i) => [i % 2 ? 'g' : 'h', 'these are eight words that somebody says here', 0.9]);
  for (const c of CAMERAS) { const t = script(c.id, lines); p.transcripts[t.id] = t; p.assets[c.id].transcriptId = t.id; }
}, 240_000);

test('all angles show the moment that is heard, at the start, in the middle and at the end', async () => {
  const analyses = Object.fromEntries(CAMERAS.map((c) => [c.id, analysis(c.id, { durationSec: SECONDS, sound: { level: Array.from({ length: 4000 }, (_, i) => (i % 3 ? -20 : { one: -70, two: -50, three: -38 }[c.id]!)), floor: { one: -70, two: -50, three: -38 }[c.id]!, speech: [], passages: [], pairs: [], jumps: [], clipped: [], dead: [], events: [] } })]));
  const { groups } = await findGroups({ project: p, projectDir: dir, analyses, signal: new AbortController().signal, onProgress: () => {} });
  expect(groups.length).toBe(1);
  const g = groups[0], truth = (id: string, event: number) => { const c = CAMERAS.find((x) => x.id === id)!; return (event - c.start) * (48000 / c.clock); };
  expect(g.soundId).toBe('one');
  for (const a of g.angles) for (const own of [1, 20, 38]) { const event = own / (48000 / 48009) + 3.217; expect(Math.abs(a.rate * own + a.offset - truth(a.assetId, event))).toBeLessThan(0.002); }
  const shows: Record<string, Record<string, number>> = { one: { h: 0.4 }, two: { h: 0.2, g: 0.2 }, three: { g: 0.4 } };
  for (const a of g.angles) { a.wide = a.assetId === 'two'; a.shows = shows[a.assetId]; }
  p.settings.longform = { version: 1, selects: null, masters: {}, groups: { [g.id]: g }, translations: {} };
  const plan = planAngles(p, g, []); plan.sequence.width = 640; plan.sequence.height = 360;
  const id = insertMaster(p, plan, { shots: '', sound: '' }); replan(p, id);
  const seq = () => p.sequences[id], info = longform(p).masters[id]; setAngle(p, id, 250, 330, 'three');
  const shots = seq().tracks.find((t) => t.id === info.pictureTrack)!.clips; expect(new Set(shots.map((c) => (c.kind === 'video' ? c.assetId : ''))).size).toBe(3); expect(shots.find((c) => c.start === 250)).toMatchObject({ duration: 80, assetId: 'three' });
  for (const t of seq().tracks) if (t.kind === 'caption') t.clips = [];
  const out = join(dir, 'master.mp4');
  await renderSequence({ project: p, projectDir: dir, sequenceId: id, settings: { ...DEFAULT_RENDER, quality: 'draft', encoder: 'software' }, outFile: out });
  const raw = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', out, '-vf', `crop=${CELL * BITS}:${CELL}:10:10,scale=${BITS}:1:flags=area,format=gray`, '-f', 'rawvideo', 'pipe:1'], { maxBuffer: 1 << 26 }), n = raw.length / BITS, off: number[] = [];
  for (let f = 0; f < n; f++) { let v = 0; for (let i = 0; i < BITS; i++) if (raw[f * BITS + i] > 128) v |= 1 << i; const heard = secondAt(seq(), info, f)! / (48000 / 48009) + 3.217; off.push(Math.abs((v + 0.5) / FPS - (heard + 0.5 / FPS))); }
  expect(n).toBe(seq().duration); expect(framesToSec(n, seq().fps)).toBeGreaterThan(35);
  // A picture can only show one of the event's own pictures, so half a frame of rounding is always there.
  for (const part of [off.slice(0, 200), off.slice(n / 2 - 100, n / 2 + 100), off.slice(-200)]) expect(Math.max(...part)).toBeLessThan(1 / FPS);
}, 300_000);
