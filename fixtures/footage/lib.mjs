// Helpers for generating test footage: speech, simple original music, a drawn person, and piping frames to ffmpeg.
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const OUT = process.env.CUT_FIXTURE_DIR ?? fileURLToPath(new URL('../../.cut-test/footage/', import.meta.url));
export const SR = 48000;
const models = process.env.CUT_MODELS ?? join(homedir(), '.cut/models');

// ───────── sound
let tts;
export function speak(text, sid, speed = 1) {
  if (!tts) {
    const { OfflineTts } = createRequire(import.meta.url)('sherpa-onnx-node');
    const m = join(models, 'tts-kokoro-en');
    tts = new OfflineTts({ model: { kokoro: { model: `${m}/model.onnx`, voices: `${m}/voices.bin`, tokens: `${m}/tokens.txt`, dataDir: `${m}/espeak-ng-data` }, numThreads: 2, provider: 'cpu' }, maxNumSentences: 1 });
  }
  const { samples, sampleRate } = tts.generate({ text, sid, speed });
  const n = Math.floor((samples.length * SR) / sampleRate), out = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = (i * sampleRate) / SR, k = Math.floor(x); out[i] = samples[k] + ((samples[k + 1] ?? 0) - samples[k]) * (x - k); }
  let a = 0, b = n - 1; // trim silence but keep a breath
  while (a < n && Math.abs(out[a]) < 0.006) a++;
  while (b > a && Math.abs(out[b]) < 0.006) b--;
  return out.slice(Math.max(0, a - 1200), Math.min(n, b + 3600));
}
export const seeded = (s) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
export const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
export const scaleTo = (x, target) => { const g = target / rms(x); return x.map((v) => v * g); };

/** A short original guitar-like phrase (Karplus–Strong), so there is a real "song" to compare. */
export function song(seconds) {
  const out = new Float32Array(Math.floor(seconds * SR)), r = seeded(7);
  const notes = [57, 64, 69, 72, 71, 69, 64, 60, 53, 60, 65, 69, 67, 65, 64, 60];
  const step = 0.25;
  for (let k = 0; k * step < seconds; k++) {
    const f = 440 * 2 ** ((notes[k % notes.length] - 69) / 12), p = Math.round(SR / f), buf = Float32Array.from({ length: p }, () => r() * 2 - 1);
    let last = 0;
    for (let i = 0, j = Math.floor(k * step * SR); j < out.length && i < SR * 1.6; i++, j++) { const v = (buf[i % p] + last) * 0.4985; last = buf[i % p]; buf[i % p] = v; out[j] += v * 0.5; }
  }
  return out;
}
/**
 * Mains hum with harmonics plus hiss: what a floating ground really sounds like. `buzz` adds the upper harmonics of a rectifier,
 * so that small speakers, which play next to nothing below 300 Hz, carry it as loudly as large ones do.
 */
export function hum(seconds, buzz = 0) {
  const r = seeded(3), n = Math.floor(seconds * SR), out = new Float32Array(n), upper = buzz ? Array.from({ length: 29 }, (_, k) => 14 + k * 2) : [];
  for (let i = 0; i < n; i++) { const t = i / SR; let v = 0; for (const [h, a] of [[1, 0.5], [2, 1], [3, 0.7], [4, 0.45], [5, 0.4], [7, 0.3], [9, 0.22], [12, 0.12]]) v += a * Math.sin(2 * Math.PI * 60 * h * t + h); for (const h of upper) v += buzz * Math.sin(2 * Math.PI * 60 * h * t + h * h * 0.7); out[i] = v * 0.25 + (r() - 0.5) * 0.22; }
  return out;
}
export class Track {
  data = new Float32Array(0);
  add(x, at, gain = 1) { const s = Math.round(at * SR), need = s + x.length; if (need > this.data.length) { const d = new Float32Array(need); d.set(this.data); this.data = d; } for (let i = 0; i < x.length; i++) this.data[s + i] += x[i] * gain; return at + x.length / SR; }
}
export const fade = (x, a = 0.01, b = 0.05) => { const o = Float32Array.from(x), A = a * SR, B = b * SR; for (let i = 0; i < A && i < o.length; i++) o[i] *= i / A; for (let i = 0; i < B && i < o.length; i++) o[o.length - 1 - i] *= i / B; return o; };
export function wav(x, channels = 1) {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(channels, 22); b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2 * channels, 28); b.writeUInt16LE(2 * channels, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i])) * 32767), 44 + i * 2);
  return b;
}
export const envelope = (x, fps) => { const n = SR / fps, out = []; for (let i = 0; i < x.length; i += n) { let m = 0; for (let j = Math.floor(i); j < i + n && j < x.length; j++) m += x[j] * x[j]; out.push(Math.sqrt(m / n)); } return out; };

// ───────── picture
export async function film({ file, width, height, fps = 30, seconds, draw, audio, extra = [] }) {
  const { createCanvas } = await import('@napi-rs/canvas');
  await mkdir(dirname(file), { recursive: true });
  const c = createCanvas(width, height), x = c.getContext('2d');
  let wavFile;
  if (audio) { wavFile = `${file}.wav`; await writeFile(wavFile, wav(audio)); }
  const args = ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-r', String(fps), '-i', '-', ...(wavFile ? ['-i', wavFile] : []),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', ...(wavFile ? ['-c:a', 'aac', '-b:a', '192k', '-shortest'] : ['-an']), '-metadata', 'comment=cut:test-asset', ...extra, file];
  const ff = spawn('ffmpeg', args, { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise((ok, no) => ff.on('close', (code) => (code ? no(new Error(`ffmpeg exited with ${code}`)) : ok())));
  const n = Math.round(seconds * fps);
  for (let f = 0; f < n; f++) { x.save(); draw(x, f / fps, f); x.restore(); if (!ff.stdin.write(Buffer.from(c.data()))) await new Promise((r) => ff.stdin.once('drain', r)); }
  ff.stdin.end();
  await done;
  if (wavFile) await (await import('node:fs/promises')).rm(wavFile);
  return file;
}
export const smooth = (a, b, t) => { const u = Math.min(1, Math.max(0, (t - a) / (b - a || 1e-6))); return u * u * (3 - 2 * u); };
/** Interpolates [[time, value], …] with easing between keys. */
export function track(keys, t) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) if (t < keys[i][0]) { const u = smooth(keys[i - 1][0], keys[i][0], t), a = keys[i - 1][1], b = keys[i][1]; return Array.isArray(a) ? a.map((v, k) => v + (b[k] - v) * u) : a + (b - a) * u; }
  return keys[keys.length - 1][1];
}
export const blob = (x, color, fn) => { x.fillStyle = color; x.beginPath(); fn(x); x.fill(); };
export function limb(x, a, b, width, color, bend = 1) {
  const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy) || 1, L = Math.max(d * 0.56, 150), h = Math.sqrt(Math.max(0, L * L - (d / 2) ** 2)) * bend;
  const e = [(a[0] + b[0]) / 2 - (dy / d) * h, (a[1] + b[1]) / 2 + (dx / d) * h];
  x.strokeStyle = color; x.lineWidth = width; x.lineCap = x.lineJoin = 'round'; x.beginPath(); x.moveTo(...a); x.quadraticCurveTo(...e, ...b); x.stroke();
}
/** A drawn person from the waist up. `at` is the neck; `mouth` 0..1; `mood` -1..1; `look` in px. */
export function person(x, { at: [cx, cy], s = 1, skin, hair, top, sleeve = top, left, right, mouth = 0, mood = 0, look = [0, 0], blink = 0, lean = 0, brow = 0, bun = true, beard = false, glasses = false }) {
  const L = [cx + left[0] * s, cy + left[1] * s], R = [cx + right[0] * s, cy + right[1] * s];
  blob(x, top, (p) => { p.moveTo(cx - 60 * s, cy + 24 * s); p.quadraticCurveTo(cx - 190 * s, cy + 50 * s, cx - 200 * s, cy + 220 * s); p.lineTo(cx - 180 * s, cy + 620 * s); p.lineTo(cx + 180 * s, cy + 620 * s); p.lineTo(cx + 200 * s, cy + 220 * s); p.quadraticCurveTo(cx + 190 * s, cy + 50 * s, cx + 60 * s, cy + 24 * s); });
  x.save(); x.translate(cx, cy); x.rotate(lean); x.scale(s, s);
  blob(x, skin.dark, (p) => p.roundRect(-34, -50, 68, 100, 30));
  if (bun) { blob(x, hair, (p) => p.ellipse(6, -322, 60, 54, 0, 0, 7)); blob(x, hair, (p) => p.ellipse(0, -170, 132, 146, 0, 0, 7)); }
  blob(x, skin.base, (p) => p.ellipse(0, -140, 106, 130, 0, 0, 7));
  blob(x, skin.base, (p) => { p.ellipse(-106, -130, 17, 27, 0, 0, 7); p.ellipse(106, -130, 17, 27, 0, 0, 7); });
  if (beard) blob(x, hair, (p) => { p.moveTo(-104, -128); p.quadraticCurveTo(-100, 8, 0, 14); p.quadraticCurveTo(100, 8, 104, -128); p.quadraticCurveTo(70, -92, 0, -96); p.quadraticCurveTo(-70, -92, -104, -128); });
  blob(x, hair, (p) => { p.moveTo(-110, -160); p.quadraticCurveTo(-112, -286, 8, -284); p.quadraticCurveTo(118, -280, 110, -158); p.quadraticCurveTo(84, -232, 14, -226); p.quadraticCurveTo(-74, -226, -110, -160); });
  for (const e of [-42, 42]) {
    blob(x, '#fffdf8', (p) => p.ellipse(e, -150, 19, 13 * (1 - blink) + 1, 0, 0, 7));
    if (blink < 0.7) blob(x, '#2c1d18', (p) => p.arc(e + look[0], -150 + look[1], 8.5, 0, 7));
    x.strokeStyle = hair; x.lineWidth = 8; x.lineCap = 'round'; x.beginPath(); x.moveTo(e - 23, -181 - brow * 14 + (e < 0 ? -1 : 1) * mood * 4); x.quadraticCurveTo(e, -191 - brow * 18, e + 23, -181 - brow * 14 - (e < 0 ? -1 : 1) * mood * 4); x.stroke();
    if (glasses) { x.strokeStyle = '#26303b'; x.lineWidth = 6; x.beginPath(); x.roundRect(e - 34, -176, 68, 52, 18); x.stroke(); }
  }
  x.strokeStyle = skin.dark; x.lineWidth = 7; x.beginPath(); x.moveTo(3, -132); x.quadraticCurveTo(17, -104, -2, -100); x.stroke();
  const open = Math.min(1, mouth);
  if (open > 0.08) { blob(x, '#6e2323', (p) => p.ellipse(0, -60, 25 + mood * 9, 4 + open * 24, 0, 0, 7)); blob(x, '#fffdf8', (p) => p.ellipse(0, -62 - open * 13, 17 + mood * 6, 2 + open * 4, 0, 0, 7)); }
  else { x.strokeStyle = '#8a3b32'; x.lineWidth = 7; x.beginPath(); x.moveTo(-28, -60 - mood * 5); x.quadraticCurveTo(0, -56 + mood * 20, 28, -60 - mood * 5); x.stroke(); }
  x.restore();
  for (const [hand, side] of [[L, -1], [R, 1]]) { const sh = [cx + side * 158 * s, cy + 112 * s]; limb(x, sh, hand, 74 * s, sleeve, side * -1 * 0.75); blob(x, skin.base, (p) => p.arc(hand[0], hand[1], 36 * s, 0, 7)); }
}
