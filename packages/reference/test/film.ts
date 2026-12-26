/**
 * Draws reference videos whose every statistic is known: shot lengths, joins, camera movement, words, colour and sound.
 * Everything in them is generated here, so there is no third-party material in the tests.
 */
import { spawn } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createCanvas, type Canvas, type SKRSContext2D } from '@napi-rs/canvas';
import { encodeWav, RATE, synth, type Pcm } from '@cut/audio';
import { rng } from '@cut/core';
import { tools } from '@cut/media';
import { gradePixels } from '@cut/renderer/grade.ts';
import { registerFonts } from '@cut/renderer/node.ts';
// A drawn person from the test footage. Production code never touches fixtures.
const FIXTURE: string = '../../../fixtures/footage/lib.mjs';
const { person } = (await import(FIXTURE)) as { person(x: SKRSContext2D, o: { at: [number, number]; s: number; skin: { base: string; dark: string }; hair: string; top: string; left: [number, number]; right: [number, number]; mouth: number; look: [number, number]; bun: boolean }): void };

export interface FilmShot { sec: number; /** Widths per second. */ pan?: number; /** Percent per second. */ push?: number; /** Thousandths of the width. */ shake?: number; /** Somebody in the shot. `h` is the head from hairline to chin, as a part of the picture's height; x and y are its middle. */ face?: { h: number; x: number; y: number } }
export interface Film {
  file: string; w: number; h: number; fps?: number; seed?: number;
  shots: FilmShot[];
  /** Join after shot i. A straight cut when missing. */
  joins?: Record<number, { kind: 'dissolve' | 'dip' | 'whip' | 'wipe' | 'slide'; sec: number }>;
  words?: { list: { from: number; to: number; text: string }[]; family: string; weight: number; /** Pixels in this film's own size. */ size: number; y: number; color: string; caps?: boolean; box?: string; outline?: string; align?: 'center' | 'left' };
  title?: { from: number; to: number; text: string; family: string; weight: number; size: number; y: number; color: string };
  mark?: { text: string; size: number; x: number; y: number };
  grade?: Record<string, number>;
  sound?: { bed?: { style: string; bpm: number; gain?: number }; hits?: number[]; /** Stretches of silence. */ quiet?: [number, number][]; voice?: Pcm | null };
}
export const lengthOf = (f: Film): number => f.shots.reduce((n, s) => n + s.sec, 0);

/** A made-up place: soft ground, many shapes with texture, different for every seed. */
function scene(w: number, h: number, seed: number): Canvas {
  const c = createCanvas(w, h), x = c.getContext('2d'), r = rng(seed * 7919 + 13), hue = r() * 360;
  const g = x.createLinearGradient(0, 0, w * r(), h);
  g.addColorStop(0, `hsl(${hue} 30% ${28 + r() * 34}%)`); g.addColorStop(1, `hsl(${(hue + 60 * r()) % 360} 34% ${18 + r() * 40}%)`);
  x.fillStyle = g; x.fillRect(0, 0, w, h);
  const m = Math.min(w, h);
  for (let i = 0; i < 90; i++) {
    const a = r() * Math.PI, s = m * (0.03 + 0.16 * r() * r()), l = 12 + r() * 74;
    x.save(); x.translate(r() * w, r() * h); x.rotate(a);
    x.fillStyle = `hsl(${(hue + 140 * r()) % 360} ${15 + r() * 40}% ${l}%)`;
    if (r() < 0.5) x.fillRect(-s, -s * 0.5, s * 2, s * (0.4 + r())); else { x.beginPath(); x.ellipse(0, 0, s, s * (0.5 + r() * 0.5), 0, 0, 7); x.fill(); }
    x.restore();
  }
  return c;
}

export async function makeFilm(f: Film): Promise<string> {
  registerFonts();
  await mkdir(dirname(f.file), { recursive: true });
  const { w, h } = f, fps = f.fps ?? 30, total = Math.round(lengthOf(f) * fps), over = 1.9, W = Math.round(w * over), H = Math.round(h * over), seed = f.seed ?? 1;
  const scenes = f.shots.map((_, i) => () => scene(W, H, seed + i)), kept = new Map<number, Canvas>(), starts: number[] = [];
  f.shots.reduce((t, s) => { starts.push(t); return t + s.sec; }, 0);
  const place = (i: number) => { let c = kept.get(i); if (!c) { kept.set(i, (c = scenes[i]())); for (const k of kept.keys()) if (k < i - 1) kept.delete(k); } return c; };
  /** Draws shot i as seen at second t of the film. */
  const shot = (x: SKRSContext2D, i: number, t: number, dx = 0, dy = 0) => {
    const s = f.shots[i], q = t - starts[i], mid = q - s.sec / 2, noise = (k: number) => Math.sin(q * 11.3 + k * 2.1 + i) * 0.6 + Math.sin(q * 17.9 + k * 5.7) * 0.5 + Math.sin(q * 6.1 + k) * 0.4;
    const z = Math.exp(((s.push ?? 0) / 100) * mid), cw = w / z, ch = h / z, cx = W / 2 + (s.pan ?? 0) * w * mid + ((s.shake ?? 0) / 1000) * w * noise(1), cy = H / 2 + ((s.shake ?? 0) / 1000) * w * noise(2);
    x.drawImage(place(i), cx - cw / 2, cy - ch / 2, cw, ch, dx, dy, w, h);
    // The person stands in the place, so they move with it when the camera does.
    const who = s.face, k = who ? ((who.h * h) / 260) * z : 0, on = (v: number, mid: number, c: number) => (v - mid - (c - mid * over)) * z + mid;
    if (who) person(x, { at: [dx + on(who.x * w, w / 2, cx) + Math.sin(q * 1.7) * 2, dy + on(who.y * h, h / 2, cy) + 140 * k], s: k, skin: { base: '#d9a27c', dark: '#b57f5b' }, hair: '#3a2a20', top: '#56616b', left: [-150, 380], right: [170, 360], mouth: Math.abs(Math.sin(q * 9)) * 0.8, look: [Math.sin(q) * 5, 0], bun: i % 2 === 0 });
  };
  const canvas = createCanvas(w, h), x = canvas.getContext('2d');
  const wav = `${f.file}.wav`;
  if (f.sound) await writeFile(wav, encodeWav(soundOf(f), 16));
  const ff = spawn(tools.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-r', String(fps), '-i', 'pipe:0', ...(f.sound ? ['-i', wav, '-c:a', 'aac', '-b:a', '192k', '-shortest'] : []), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-vf', 'scale=out_color_matrix=bt709:out_range=tv', f.file], { stdio: ['pipe', 'ignore', 'inherit'] });
  const done = new Promise<void>((ok, no) => { ff.once('close', (c) => (c === 0 ? ok() : no(new Error(`ffmpeg ${c}`)))); ff.once('error', no); });
  for (let n = 0; n < total; n++) {
    const t = n / fps;
    let i = starts.findLastIndex((s) => s <= t + 1e-9);
    // A join is centred on the edit point between two shots.
    const near = [i - 1, i].map((k) => ({ k, j: f.joins?.[k], at: starts[k + 1] })).find((v) => v.j && v.at !== undefined && Math.abs(t - v.at) < v.j.sec / 2);
    x.globalAlpha = 1;
    if (!near) shot(x, i, t);
    else {
      const { kind, sec } = near.j!, p = (t - near.at + sec / 2) / sec, a = near.k, b = a + 1;
      if (kind === 'dissolve') { shot(x, a, t); x.globalAlpha = p; shot(x, b, t); x.globalAlpha = 1; }
      else if (kind === 'dip') { shot(x, p < 0.5 ? a : b, t); x.globalAlpha = 1 - Math.abs(p - 0.5) * 2; x.fillStyle = '#000'; x.fillRect(0, 0, w, h); x.globalAlpha = 1; }
      else if (kind === 'wipe') { shot(x, a, t); x.save(); x.beginPath(); x.rect(0, 0, w * p, h); x.clip(); shot(x, b, t); x.restore(); }
      else if (kind === 'slide') { shot(x, a, t, -w * p); shot(x, b, t, w * (1 - p)); }
      else { // whip: both pictures rush sideways, smeared along the way
        const speed = Math.sin(p * Math.PI), far = p < 0.5 ? -w * 1.6 * p * p * 2 : w * 1.6 * (1 - p) * (1 - p) * 2, taps = 14;
        for (let k = 0; k < taps; k++) { x.globalAlpha = 1 / (k + 1); const off = far + ((k / taps - 0.5) * w * 0.5 * speed), c = p < 0.5 ? a : b; for (const wrap of [-w, 0, w]) shot(x, c, t, ((off % w) + wrap)); }
        x.globalAlpha = 1;
      }
    }
    if (f.grade) { const d = x.getImageData(0, 0, w, h); gradePixels(d.data as unknown as Uint8ClampedArray, f.grade); x.putImageData(d, 0, 0); }
    draw(x, f, t);
    if (!ff.stdin.write(Buffer.from(canvas.data()))) await new Promise((r) => ff.stdin.once('drain', r));
  }
  ff.stdin.end();
  await done;
  await rm(wav, { force: true });
  return f.file;
}

function draw(x: SKRSContext2D, f: Film, t: number): void {
  const { w, h } = f;
  x.textBaseline = 'alphabetic';
  if (f.mark) { x.font = `700 ${f.mark.size}px "Geist"`; x.fillStyle = '#ffffff'; x.textAlign = 'left'; x.fillText(f.mark.text, f.mark.x * w, f.mark.y * h); }
  const tt = f.title;
  if (tt && t >= tt.from && t < tt.to) { x.font = `${tt.weight} ${tt.size}px "${tt.family}"`; x.fillStyle = tt.color; x.textAlign = 'center'; tt.text.split('\n').forEach((l, i) => x.fillText(l, w / 2, tt.y * h + tt.size * 1.05 * i)); }
  const s = f.words, cue = s?.list.find((c) => t >= c.from && t < c.to);
  if (!s || !cue) return;
  x.font = `${s.weight} ${s.size}px "${s.family}"`;
  x.textAlign = s.align ?? 'center';
  const lines = (s.caps ? cue.text.toUpperCase() : cue.text).split('\n'), px = s.align === 'left' ? w * 0.08 : w / 2;
  lines.forEach((l, i) => {
    // `y` is the middle of the whole block of lines.
    const base = s.y * h + (i - (lines.length - 1) / 2) * s.size * 1.2 + s.size * 0.35, m = x.measureText(l).width;
    if (s.box) { x.fillStyle = s.box; const pad = s.size * 0.32; x.fillRect((s.align === 'left' ? px : px - m / 2) - pad, base - s.size * 0.95, m + pad * 2, s.size * 1.24); }
    if (s.outline) { x.lineJoin = 'round'; x.lineWidth = s.size * 0.17; x.strokeStyle = s.outline; x.strokeText(l, px, base); }
    x.fillStyle = s.color; x.fillText(l, px, base);
  });
}

function soundOf(f: Film): Pcm {
  const n = Math.round(lengthOf(f) * RATE), out: Pcm = { sampleRate: RATE, channels: [new Float32Array(n), new Float32Array(n)] }, s = f.sound!;
  const lay = (p: Pcm, at: number, gain: number) => { const o = Math.round(at * RATE); for (const c of [0, 1]) { const src = p.channels[c] ?? p.channels[0]; for (let i = 0; i < src.length && o + i < n; i++) out.channels[c][o + i] += src[i] * gain; } };
  if (s.bed) lay(synth('bed', { style: s.bed.style, bpm: s.bed.bpm }, 5, n / RATE), 0, s.bed.gain ?? 1);
  if (s.voice) lay(s.voice, 0, 1);
  for (const t of s.hits ?? []) lay(synth('impact', { decay: 0.4 }, Math.round(t * 10), 0.6), t, 0.9);
  for (const [a, b] of s.quiet ?? []) for (const c of out.channels) c.fill(0, Math.round(a * RATE), Math.round(b * RATE));
  return out;
}
