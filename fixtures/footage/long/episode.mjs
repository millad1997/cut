// A 45 minute test episode: seven original conversations, each with its own guest, spoken by computer voices and drawn.
// Speech is kept line by line, so an interrupted run goes on where it stopped. The picture is put together from short pieces
// that start on a key frame, chosen by who talks and how loud, so an hour of lip movement takes a few minutes to draw.
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, open, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { blob, envelope, fade, person, scaleTo, seeded, speak, SR } from '../lib.mjs';
import { PARTS } from './episode-script.mjs';

export const LONG = process.env.CUT_LONG_DIR ?? join(process.env.CUT_FIXTURE_DIR ?? new URL('../../../.cut-test/long/source', import.meta.url).pathname);
const HOST = 9, FPS = 25, GAP = 0.38;
const run = (args, input) => new Promise((ok, no) => { const p = spawn('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: [input ? 'pipe' : 'ignore', 'inherit', 'inherit'] }); p.on('close', (c) => (c ? no(new Error(`ffmpeg ${c}`)) : ok())); if (input) input(p.stdin); });

/** The small voices inside ffmpeg: plainer than the others, but an hour of them takes a minute. */
async function flite(voice, text, f) {
  await writeFile(`${f}.txt`, text);
  await run(['-f', 'lavfi', '-i', `flite=textfile=${f}.txt:voice=${voice}`, '-af', `atempo=0.86,aresample=${SR}`, '-f', 'f32le', '-ac', '1', `${f}.raw`]);
  const b = await readFile(`${f}.raw`), x = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  await rm(`${f}.raw`); await rm(`${f}.txt`);
  let a = 0, z = x.length - 1; while (a < z && Math.abs(x[a]) < 0.006) a++; while (z > a && Math.abs(x[z]) < 0.006) z--;
  return x.slice(Math.max(0, a - 1200), Math.min(x.length, z + 3600));
}
/** One line of speech, from the cache when it was made before. */
async function line(sid, text, speed) {
  const dir = join(LONG, 'voice'), f = join(dir, `${createHash('sha1').update(`${sid}|${speed}|${text}`).digest('hex').slice(0, 16)}.f32`);
  await mkdir(dir, { recursive: true });
  if (existsSync(f)) { const b = await readFile(f); return new Float32Array(b.buffer, b.byteOffset, b.length / 4); }
  const x = typeof sid === 'string' ? await flite(sid, text, f) : speak(text, sid, speed);
  await writeFile(`${f}.part`, Buffer.from(x.buffer, x.byteOffset, x.byteLength));
  await (await import('node:fs/promises')).rename(`${f}.part`, f);
  return x;
}
/** Where every line lies, for one or more parts in a row, with the two voices on their own tracks. */
export async function voices(ids, { pause = 1.55, lead = 1.2 } = {}) {
  const parts = ids.map((id) => PARTS.find((p) => p.id === id)), cues = [];
  let t = lead;
  for (const p of parts) {
    const from = t;
    for (const [who, text, after = GAP] of p.lines) { const x = await line(who === 'H' ? (p.plain ? 'rms' : HOST) : p.plain ?? p.guest, text, who === 'H' ? 0.92 : 0.9); cues.push({ who: who === 'H' ? 'host' : p.id, part: p.id, t0: t, t1: t + x.length / SR, text, x }); t += x.length / SR + after * pause; }
    p.span = [from, t];
  }
  return { cues, seconds: Math.ceil(t * FPS / 5) * 5 / FPS, spans: parts.map((p) => ({ id: p.id, span: p.span })) };
}
const LOOKS = {
  ferry: { skin: { base: '#e2ac86', dark: '#bd8763' }, hair: '#7a3f22', top: '#c9d4d8', wall: ['#4a5a63', '#3f4d55'], things: ['#6d8a96', '#58727d', '#7c98a4'] }, clocks: { skin: { base: '#d9a27c', dark: '#b17f5c' }, hair: '#4a4a4c', top: '#7a5a34', bun: false, beard: true, wall: ['#5a4a3c', '#4c3e32'], things: ['#c9a35c', '#a8843f', '#8d6c32'] },
  kitchen: { skin: { base: '#9b6544', dark: '#774a30' }, hair: '#201613', top: '#f1efe8', wall: ['#64756a', '#56665c'], things: ['#c5d1c4', '#9fb3a2', '#dbe2d6'] }, trails: { skin: { base: '#e8b792', dark: '#c5906b' }, hair: '#b9a07c', top: '#a63d2c', bun: false, beard: true, wall: ['#54687c', '#475a6c'], things: ['#8ea3b4', '#75899a', '#a7b8c6'] },
  letters: { skin: { base: '#f0c3a2', dark: '#cc9a78' }, hair: '#d9d3c8', top: '#4d5e86', glasses: true, wall: ['#6b5560', '#5c4852'], things: ['#d8c6b0', '#c2ad94', '#e4d6c4'] }, cinema: { skin: { base: '#c98f68', dark: '#a56f4b' }, hair: '#2a1a16', top: '#7d2b3a', wall: ['#3c3036', '#31272c'], things: ['#94433f', '#7d3835', '#ab524d'] },
  nightbus: { skin: { base: '#b57d58', dark: '#8f5f41' }, hair: '#17120f', top: '#2d4a7a', bun: false, beard: true, wall: ['#2c3340', '#232935'], things: ['#f0c65a', '#506a94', '#3f5679'] },
  bees: { skin: { base: '#e0a983', dark: '#ba8460' }, hair: '#8f8a80', top: '#ece9dd', bun: false, glasses: true, wall: ['#6a6f55', '#5b6049'], things: ['#dcb14a', '#c49a38', '#e8c25f'] },
};
/** The room of one conversation. `h` and `g` are how far each mouth is open, `s` is a clock for small movements. */
export function room(x, look, { h, g, s, W = 1920 }) {
  const k = W / 1920; x.save(); x.scale(k, k);
  const L = LOOKS[look], sway = (p) => Math.sin(((s % 4) / 4) * Math.PI * 2 + p), blink = (at) => (Math.abs((s % 4) - at) < 0.07 ? 1 : 0);
  x.fillStyle = L.wall[0]; x.fillRect(0, 0, 1920, 1080); blob(x, L.wall[1], (p) => p.rect(0, 0, 960, 1080));
  for (let i = 0; i < 4; i++) { blob(x, '#2b2623', (p) => p.rect(720, 170 + i * 130, 480, 12)); for (let j = 0; j < 4; j++) blob(x, L.things[(i * 3 + j) % 3], (p) => p.roundRect(740 + j * 114 + (i % 2) * 14, 100 + i * 130, 66, 70, 10)); }
  person(x, { at: [430, 500 + sway(0) * 3], skin: { base: '#e6b48f', dark: '#c48f6b' }, hair: '#5b4130', top: '#2f6f73', left: [-150, 380], right: [170 + h * 30, 360 - h * 70], mouth: h, mood: 0.3, look: [9, 0], blink: blink(1.1), lean: 0.03 + sway(1) * 0.01, bun: false, beard: true, glasses: true });
  person(x, { at: [1490, 500 + sway(2) * 3], skin: L.skin, hair: L.hair, top: L.top, left: [-190 - g * 40, 360 - g * 120], right: [170, 370 - g * 40], mouth: g, mood: 0.4, look: [-9, 0], blink: blink(2.7), lean: -0.03 + sway(3) * 0.012, bun: L.bun ?? true, beard: L.beard ?? false, glasses: L.glasses ?? false });
  blob(x, '#5d4534', (p) => p.rect(0, 900, 1920, 200)); blob(x, '#6f543f', (p) => p.rect(0, 892, 1920, 14));
  for (const mx of [610, 1300]) { x.strokeStyle = '#15181b'; x.lineWidth = 12; x.beginPath(); x.moveTo(mx, 900); x.lineTo(mx + (mx < 960 ? -50 : 50), 700); x.stroke(); blob(x, '#15181b', (p) => p.ellipse(mx + (mx < 960 ? -60 : 60), 676, 28, 42, mx < 960 ? -0.4 : 0.4, 0, 7)); }
  x.restore();
}
/** Mouth positions 0..2 at every fifth picture, for one voice. */
export const mouths = (x, n) => { const e = envelope(x, FPS / 5); return Array.from({ length: n + 1 }, (_, i) => { const v = Math.max(e[i - 1] ?? 0, e[i] ?? 0); return v < 0.006 ? 0 : (i % 2 ? v * 1.15 : v * 0.62) < 0.036 ? 1 : 2; }); };
export async function mix(cues, seconds, { noise = 0.0012, seed = 9 } = {}) {
  const n = Math.floor(seconds * SR), host = new Float32Array(n), guest = new Float32Array(n), r = seeded(seed), all = new Float32Array(n);
  for (const c of cues) { const to = c.who === 'host' ? host : guest, x = fade(scaleTo(c.x, c.who === 'host' ? 0.07 : 0.058)), at = Math.round(c.t0 * SR); for (let i = 0; i < x.length && at + i < n; i++) to[at + i] += x[i]; }
  let lp = 0; for (let i = 0; i < n; i++) { lp += (r() - 0.5 - lp) * 0.05; all[i] = host[i] + guest[i] + lp * noise * 16; }
  return { host, guest, all };
}
export async function writeWav(file, x) {
  const f = await open(file, 'w'), head = Buffer.alloc(44); head.write('RIFF', 0); head.writeUInt32LE(36 + x.length * 2, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(SR, 24); head.writeUInt32LE(SR * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(x.length * 2, 40);
  await f.write(head); for (let a = 0; a < x.length; a += 1 << 20) { const z = Math.min(x.length, a + (1 << 20)), b = Buffer.alloc((z - a) * 2); for (let i = a; i < z; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i])) * 32767), (i - a) * 2); await f.write(b); }
  await f.close();
}
/** The picture of a stretch of conversation as an H.264 stream, assembled from pieces of five frames. */
export async function pictures(file, spans, host, guest, seconds, { W = 1280 } = {}) {
  const { createCanvas } = await import('@napi-rs/canvas'), H = (W * 9) / 16, c = createCanvas(W, H), x = c.getContext('2d'), n = Math.round((seconds * FPS) / 5), h = mouths(host, n), g = mouths(guest, n), dir = join(LONG, `pieces-${W}`), PHASES = 20;
  await mkdir(dir, { recursive: true });
  const at = (i) => { const t = (i * 5) / FPS; return (spans.find((s) => t < s.span[1]) ?? spans.at(-1)).id; }, keys = Array.from({ length: n }, (_, i) => `${at(i)}-${h[i]}${h[i + 1]}${g[i]}${g[i + 1]}-${String(i % PHASES).padStart(2, '0')}`);
  const todo = [...new Set(keys)].filter((k) => !existsSync(join(dir, `${k}.h264`))).sort();
  if (todo.length) {
    // One encoder for all pieces: every fifth picture starts a new piece, and the stream is then taken apart at the key frames.
    const all = join(dir, `new-${process.pid}.h264`);
    await run(['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', String(FPS), '-i', '-', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-bf', '0', '-g', '5', '-keyint_min', '5', '-sc_threshold', '0', '-threads', '2', '-pix_fmt', 'yuv420p', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-x264-params', 'repeat-headers=1:aud=1', '-f', 'h264', all], async (pipe) => {
      for (const k of todo) { const [part, m, p] = k.split('-'), v = [...m].map((q) => [0, 0.42, 0.95][q]); for (let f = 0; f < 5; f++) { const u = f / 5; room(x, part, { h: v[0] + (v[1] - v[0]) * u, g: v[2] + (v[3] - v[2]) * u, s: ((Number(p) * 5 + f) / FPS), W }); if (!pipe.write(Buffer.from(c.data()))) await new Promise((r) => pipe.once('drain', r)); } }
      pipe.end();
    });
    const b = await readFile(all), starts = []; // an access unit delimiter followed by a parameter set begins a piece
    for (let i = 0; i + 6 < b.length; i++) if (b[i] === 0 && b[i + 1] === 0 && b[i + 2] === 0 && b[i + 3] === 1 && (b[i + 4] & 31) === 9) { for (let j = i + 5; j < i + 24; j++) if (b[j] === 0 && b[j + 1] === 0 && b[j + 2] === 1 && (b[j + 3] & 31) === 7) { starts.push(i); break; } }
    if (starts.length !== todo.length) throw new Error(`${starts.length} pieces for ${todo.length} keys`);
    for (const [i, k] of todo.entries()) await writeFile(join(dir, `${k}.h264`), b.subarray(starts[i], starts[i + 1] ?? b.length));
    await rm(all);
  }
  const out = await open(file, 'w'), kept = new Map();
  for (const k of keys) { let b = kept.get(k); if (!b) kept.set(k, (b = await readFile(join(dir, `${k}.h264`)))); await out.write(b); }
  await out.close();
}
export async function episode(name = 'episode', ids = PARTS.map((p) => p.id), o = {}) {
  await mkdir(LONG, { recursive: true });
  const { cues, seconds, spans } = await voices(ids, o), m = await mix(cues, seconds), base = join(LONG, name);
  await writeWav(`${base}.wav`, m.all);
  await pictures(`${base}.h264`, spans, m.host, m.guest, seconds, o);
  await run(['-r', String(FPS), '-i', `${base}.h264`, '-i', `${base}.wav`, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-metadata', 'comment=cut:test-asset', '-movflags', '+faststart', `${base}.mp4`]);
  await rm(`${base}.h264`); await rm(`${base}.wav`);
  await writeFile(`${base}.json`, JSON.stringify({ seconds, spans, cues: cues.map(({ x: _, ...c }) => c) }, null, 1));
  return { file: `${base}.mp4`, seconds };
}
if (process.argv[1]?.endsWith('episode.mjs')) { const [name, ...ids] = process.argv.slice(2), t = Date.now(), r = await episode(name, ids.length ? ids : undefined, { pause: Number(process.env.PAUSE ?? 1.95) }); console.log(r, `${Math.round((Date.now() - t) / 1000)} s`); }
