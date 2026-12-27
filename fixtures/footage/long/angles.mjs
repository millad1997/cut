// Three cameras at one conversation: a wide shot with the sound of the room, a close shot with a clip-on microphone, and a phone
// that is far away, noisy, started later and runs a little fast. Every picture carries the number of the event's own picture as a
// strip of black and white squares, so what a finished film shows can be checked against what it plays.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { episode, LONG } from './episode.mjs';

const run = (args) => new Promise((ok, no) => spawn('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: ['ignore', 'inherit', 'inherit'] }).on('close', (c) => (c ? no(new Error(`ffmpeg ${c}`)) : ok())));
export const STRIP = { x: 16, y: 16, cell: 24, bits: 14 };
/** `start` is the event second at which the camera begins; `clock` is how many samples it takes while a perfect one takes 48000. */
export const CAMERAS = [
  { file: 'A-wide', start: 0, clock: 48000, fps: 25, crop: null, sound: 'highpass=f=90,lowpass=f=8000,aecho=0.85:0.5:23|41|67:0.35|0.22|0.12,volume=-7dB', noise: 0.0025 },
  { file: 'B-guest', start: 1.283, clock: 47997, fps: 25, crop: [980, 60, 940, 529], sound: 'highpass=f=70', noise: 0.0004 },
  { file: 'C-host-phone', start: 4.531, clock: 48009, fps: 30, crop: [60, 90, 800, 450], sound: 'highpass=f=260,lowpass=f=3400,aecho=0.8:0.6:31|59|97:0.5|0.35|0.25,volume=-13dB', noise: 0.006 },
];
export async function angles(dir = join(LONG, 'angles'), part = 'ferry') {
  await mkdir(dir, { recursive: true });
  const base = join(LONG, `event-${part}`), info = existsSync(`${base}.mp4`) ? null : await episode(`event-${part}`, [part], { W: 1920 }), truth = [];
  for (const c of CAMERAS) {
    const drift = 48000 / c.clock - 1, file = join(dir, `${c.file}.mp4`), [x, y, w, h] = c.crop ?? [0, 0, 1920, 1080], s = STRIP;
    await run(['-i', `${base}.mp4`, '-f', 'lavfi', '-i', `color=c=black:s=${s.cell * s.bits}x${s.cell}:r=25,format=gray,geq=lum='if(mod(floor(N/pow(2\\,floor(X/${s.cell})))\\,2)\\,255\\,0)'`, '-filter_complex',
      `[0:v]crop=${w}:${h}:${x}:${y},scale=1920:1080:flags=bilinear,format=yuv420p[p];[1:v]format=yuv420p[s];[p][s]overlay=${s.x}:${s.y}:shortest=1,setpts='(PTS-${c.start}/TB)*${1 + drift}',fps=${c.fps}:start_time=0:round=near[v];[0:a]atrim=start_sample=${Math.round(c.start * 48000)},asetpts=PTS-STARTPTS,${c.sound},asetrate=${c.clock},aresample=48000[t];anoisesrc=r=48000:a=${c.noise}:c=pink:seed=${c.fps + 7}[n];[t][n]amix=inputs=2:duration=first:normalize=0[a]`,
      '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-g', '50', '-threads', '3', '-c:a', 'aac', '-b:a', '160k', '-metadata', 'comment=cut:test-asset', '-movflags', '+faststart', file]);
    truth.push({ ...c, path: file, drift, seconds: null });
  }
  await writeFile(join(dir, 'truth.json'), JSON.stringify(truth, null, 1));
  return { dir, truth, info };
}
if (process.argv[1]?.endsWith('angles.mjs')) { const t = Date.now(); console.log(await angles(), Math.round((Date.now() - t) / 1000), 's'); }
