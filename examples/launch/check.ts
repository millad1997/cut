/**
 * Looks at the finished files the way somebody who has to sign them off would: every frame decoded, length, loudness, the level
 * before against the level after, sound against picture at the moments that matter, the words that are said, and whether the
 * editor really closes on the pixels it left. Pictures to look at are written next to the numbers.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { decodeWav, loudness, type Pcm } from '@cut/audio';
import { clipEnd, type AudioClip, type Project, type Sequence, type SynthClip } from '@cut/core';
import { inspectExport, renderStill } from '@cut/export';
import { ffmpeg, frameAt } from '@cut/media';
import { transcribe } from '@cut/speech';
import { PARTS, SHUT } from './film.ts';
import { say, WORK } from './server.ts';

export interface Finding { what: string; ok: boolean; found: string }
const PROOF = join(WORK, 'proof');

const part = (p: Pcm, from: number, to: number): Pcm => ({ sampleRate: p.sampleRate, channels: p.channels.map((c) => c.slice(Math.round(from * p.sampleRate), Math.round(to * p.sampleRate))) });
/** The sound of a file; `from` leaves out what lies below that many Hz, as the speaker of a phone does. */
async function soundOf(file: string, from = 0): Promise<Pcm> { return decodeWav(await ffmpeg(['-i', file, '-vn', ...(from ? ['-af', `highpass=f=${from},highpass=f=${from}`] : []), '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s16le', '-f', 'wav', 'pipe:1'], { capture: 'stdout' })); }
/** Mean difference of two pictures of one size, 0–255. */
async function apart(a: Buffer, b: Buffer): Promise<{ mean: number; most: number }> {
  const [x, y] = await Promise.all([loadImage(a), loadImage(b)]), w = x.width, h = x.height, get = (i: typeof x) => { const c = createCanvas(w, h).getContext('2d'); c.drawImage(i, 0, 0, w, h); return c.getImageData(0, 0, w, h).data; }, p = get(x), q = get(y);
  let sum = 0, most = 0;
  for (let i = 0; i < p.length; i += 4) for (let k = 0; k < 3; k++) { const d = Math.abs(p[i + k] - q[i + k]); sum += d; most = Math.max(most, d); }
  return { mean: sum / (w * h * 3), most };
}

/** How far one picture lies from another, in pixels: the shift that best explains the difference, the largest of eight fields. */
async function offset(a: Buffer, b: Buffer): Promise<number> {
  const [x, y] = await Promise.all([loadImage(a), loadImage(b)]), w = x.width, h = x.height, grey = (i: typeof x) => { const c = createCanvas(w, h).getContext('2d'); c.drawImage(i, 0, 0); const d = c.getImageData(0, 0, w, h).data, g = new Float32Array(w * h); for (let k = 0; k < g.length; k++) g[k] = (d[k * 4] + d[k * 4 + 1] + d[k * 4 + 2]) / 3; return g; }, A = grey(x), B = grey(y);
  let worst = 0;
  for (let fy = 0; fy < 2; fy++) for (let fx = 0; fx < 4; fx++) {
    let xx = 0, yy = 0, xy = 0, xd = 0, yd = 0;
    for (let v = Math.max(1, (fy * h) >> 1); v < Math.min(h - 1, ((fy + 1) * h) >> 1); v++) for (let u = Math.max(1, (fx * w) >> 2); u < Math.min(w - 1, ((fx + 1) * w) >> 2); u++) { const k = v * w + u, gx = (B[k + 1] - B[k - 1]) / 2, gy = (B[k + w] - B[k - w]) / 2, d = A[k] - B[k]; xx += gx * gx; yy += gy * gy; xy += gx * gy; xd += gx * d; yd += gy * d; }
    const det = xx * yy - xy * xy;
    if (det > 1) worst = Math.max(worst, Math.hypot((xd * yy - yd * xy) / det, (yd * xx - xd * xy) / det));
  }
  return worst;
}

/** Frames that belong to neither neighbour: one picture of another shot, left over at a cut. In a fast move every frame differs, so only a lone one counts. */
async function strays(file: string): Promise<number[]> {
  const w = 96, h = 96, n = w * h, all = await ffmpeg(['-i', file, '-an', '-vf', `scale=${w}:${h},format=gray`, '-f', 'rawvideo', 'pipe:1'], { capture: 'stdout' }), step: number[] = [0];
  for (let i = n; i < all.length; i += n) { let sum = 0; for (let k = 0; k < n; k++) sum += Math.abs(all[i + k] - all[i + k - n]); step.push(sum / n); }
  return step.flatMap((d, i) => (i > 1 && i < step.length - 2 && d > 7 && step[i + 1] > 7 && step[i - 1] * 3 < d && step[i + 2] * 3 < step[i + 1] ? [i] : []));
}

/** Frames of a file on one sheet, `width` px each. */
export async function sheet(file: string, times: number[], width: number, columns: number, out: string): Promise<void> {
  const pics = [];
  for (const t of times) pics.push(await loadImage(await frameAt(file, t, { width })));
  const h = pics[0].height, c = createCanvas(columns * (width + 6), Math.ceil(pics.length / columns) * (h + 22)), x = c.getContext('2d');
  x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height); x.font = '14px sans-serif'; x.fillStyle = '#ddd';
  pics.forEach((p, i) => { const X = (i % columns) * (width + 6), Y = Math.floor(i / columns) * (h + 22); x.drawImage(p, X, Y + 20); x.fillText(`${times[i].toFixed(2)} s`, X + 2, Y + 15); });
  await writeFile(out, c.toBuffer('image/png'));
}

export async function check(o: { id: 'vertical' | 'film'; file: string; /** The same film without its music, from the same export. */ dry: string; project: Project; projectDir: string; sequence: Sequence; expect: { width: number; height: number; from: number; to: number }; words: RegExp[] }): Promise<Finding[]> {
  const { file, sequence: q } = o, sec = q.duration / 30, out: Finding[] = [], add = (what: string, ok: boolean, found: string) => { out.push({ what: `${o.id}: ${what}`, ok, found }); };
  await mkdir(PROOF, { recursive: true });
  say(`Checking ${o.id}`);
  for (const c of await inspectExport(file, { width: o.expect.width, height: o.expect.height, fps: 30, durationSec: sec, audio: true, audible: true, loudness: { lufs: -14, truePeak: -1 }, container: 'mp4' })) add(c.label, c.status !== 'fail', `${c.status}. ${c.detail}`);
  add('Length asked for', sec >= o.expect.from && sec <= o.expect.to, `${sec.toFixed(2)} s, ${o.expect.from} to ${o.expect.to} s was asked for`);

  const lone = await strays(file);
  add('No picture flashes by at a cut', !lone.length, lone.length ? `single frames at ${lone.map((i) => (i / 30).toFixed(2)).join(', ')} s` : 'no frame differs from both of its neighbours');

  const pcm = await soundOf(file), phone = await soundOf(file, 500), peak = loudness(pcm).truePeak, held = q.master.truePeak, clips = q.tracks.flatMap((t) => t.clips), named = (x: RegExp) => clips.find((c): c is AudioClip => c.kind === 'audio' && x.test(c.name))!;
  // Compressing the sound raises peaks, so the mix is held lower than what is asked of the file.
  add('The peak stays below −1 dBTP', peak <= -1, `${peak.toFixed(1)} dBTP in the finished file, from a mix held at ${held}`);
  const level = (c: AudioClip, p = pcm) => loudness(part(p, c.start / 30 + 0.15, clipEnd(c) / 30 - 0.15)).integrated, a = level(named(/^Before/)), b = level(named(/^After/)), a1 = level(named(/^Before/), phone), b1 = level(named(/^After/), phone);
  add('Before and after are equally loud', Math.abs(a - b) <= 1, `${a.toFixed(2)} and ${b.toFixed(2)} LUFS in the finished file, ${Math.abs(a - b).toFixed(2)} LU apart`);
  add('… and on the speaker of a phone', Math.abs(a1 - b1) <= 2, `above 500 Hz ${a1.toFixed(2)} and ${b1.toFixed(2)} LUFS, ${Math.abs(a1 - b1).toFixed(2)} LU apart`);
  // The hum is mains hum: what lies on 60 Hz and its first multiples, against everything else.
  const hum = (c: AudioClip) => { const p = part(pcm, c.start / 30 + 0.2, clipEnd(c) / 30 - 0.2).channels[0], power = (hz: number) => { let re = 0, im = 0; for (let i = 0; i < p.length; i++) { const w = (2 * Math.PI * hz * i) / 48000; re += p[i] * Math.cos(w); im += p[i] * Math.sin(w); } return (re * re + im * im) / (p.length * p.length); }; return 10 * Math.log10([60, 120, 180, 240, 300].reduce((s, h) => s + power(h), 0) / 5 + 1e-12); };
  const h0 = hum(named(/^Before/)), h1 = hum(named(/^After/));
  add('The hum is in the one and not in the other', h0 - h1 > 15, `mains hum ${h0.toFixed(0)} dB before, ${h1.toFixed(0)} dB after`);

  // Clicks and taps against the pictures they belong to: the sharpest onset near each click must not wander from its frame. Heard without the music, whose beats would be found instead of the softer ones.
  const quiet = await soundOf(o.dry), taps = clips.filter((c): c is SynthClip => c.kind === 'synth' && c.generator === 'click'), late: number[] = [];
  for (const c of taps) { const at = c.start / 30, p = part(quiet, Math.max(0, at - 0.1), at + 0.15).channels[0], hp: number[] = []; for (let i = 1; i < p.length; i++) hp.push(Math.abs(p[i] - p[i - 1])); let best = 0; hp.forEach((v, i) => { if (v > hp[best]) best = i; }); late.push((best / 48000 - Math.min(0.1, at)) * 1000); }
  if (late.length) add('Clicks are heard on their frame', late.every((x) => x > -20 && x < 45), late.map((x) => `${x.toFixed(0)} ms`).join(', '));

  const wav = join(PROOF, `${o.id}.wav`);
  await ffmpeg(['-y', '-i', file, '-vn', '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s16le', wav]);
  const said = await transcribe(wav, { assetId: o.id }), text = said.sentences.map((s) => `${s.t0.toFixed(1)} ${s.text}`).join(' | ');
  add('What is said can be understood', o.words.every((w) => w.test(said.sentences.map((s) => s.text).join(' '))), text);

  if (o.id === 'film') {
    // The tracks land on the pixels they left. The same scene is drawn without its loose parts: one frame before the end of the move
    // the parts must lie where the screen has them, and on the next frame the two pictures must be the same.
    const still = (p: Project, frame: number) => renderStill({ project: p, projectDir: o.projectDir, sequenceId: q.id, frame, format: 'png' }), bare = structuredClone(o.project), rest = PARTS.editor + SHUT;
    for (const c of bare.sequences[q.id].tracks.flatMap((t) => t.clips)) if (c.kind === 'scene3d' && c.start === PARTS.editor) c.planes = c.planes.slice(0, 1);
    const closed = await still(o.project, rest), d = await apart(closed, await still(bare, rest)), off = await offset(await still(o.project, rest - 1), await still(bare, rest - 1));
    await writeFile(join(PROOF, 'editor-closed.png'), closed);
    add('The tracks land on the pixels they left', d.most === 0 && off < 0.05, `within ${off.toFixed(3)} px on the last moving frame, then a largest difference of ${d.most} of 255`);
  }
  const n = o.id === 'vertical' ? 24 : 28, times = Array.from({ length: n }, (_, i) => Math.min(sec - 0.04, ((i + 0.5) * sec) / n));
  await sheet(file, times, o.id === 'vertical' ? 200 : 390, o.id === 'vertical' ? 8 : 4, join(PROOF, `${o.id}-sheet.png`));
  return out;
}
export const readable = (all: Finding[]): string => all.map((x) => `${x.ok ? 'ok  ' : 'FAIL'} ${x.what}: ${x.found}`).join('\n');
