// Five recordings of one undertaking, made over seven weeks: an old boat becomes a library. File names do not follow the order of
// events; the recording dates inside the files do. One clip is work without talk. Everything is drawn and spoken by the computer.
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { blob, envelope, fade, film, person, scaleTo, seeded, speak, SR, Track } from '../lib.mjs';
import { LONG } from './episode.mjs';

const R = 2, V = 10; // the woman with the boat, a visitor
export const DAYS = [
  { file: 'boat_c', at: '2026-03-02T09:12:00Z', scene: 'hall', lines: [
    [R, 'Hello. Is it on? Yes, it is on.', 0.9], [R, 'My name is Ada, and yesterday I bought a boat for one euro.', 0.6], [R, 'It has not been in the water for eleven years, and there is a small tree growing out of the kitchen.', 1.0],
    [R, 'The plan is very simple. I want to turn this boat into a library, and I want to open it on the eighteenth of April.', 0.8], [R, 'The village lost its library six years ago. Since then the children take a bus for forty minutes to borrow a book, or they do not read.', 1.2],
    [R, 'I have seven weeks, two thousand euros, and I have never repaired a boat before.', 0.7], [R, 'My neighbour says that I am crazy. He also asked if I need help.', 1.3], [R, 'I had soup for lunch, by the way. It was fine.', 1.0], [R, 'So this is day one. Wish me luck.', 1.2] ] },
  { file: 'boat_a', at: '2026-03-14T16:40:00Z', scene: 'hall', lines: [
    [R, 'Okay. Day twelve, and I have to tell you something that is not nice.', 0.8], [R, 'The floor is rotten. I pulled up one board, just to look, and then the next one, and then I could see the ground.', 1.0], [R, 'All of it has to come out. That is nine hundred euros of wood that I did not plan for.', 1.4],
    [R, 'I sat on a bucket for about an hour and I thought about selling it. For one euro.', 1.2], [R, 'Then the neighbour came in with a crowbar, and he did not say anything. He just started pulling up the next board.', 0.9], [R, 'We finished the whole floor in two days. I have learned that you can take a boat apart much faster than you can put it back together.', 1.6], [R, 'The radio is broken too, but that is not so important.', 1.0] ] },
  { file: 'boat_e', at: '2026-03-29T11:05:00Z', scene: 'inside', lines: [
    [R, 'Day twenty seven. The new floor is in, and it is level, more or less.', 0.7], [R, 'I put the first shelf on the wall last night, and I was very proud of it. This morning all the books were on the floor.', 1.0], [R, 'Because a boat moves. Nobody tells you that a library normally stands still.', 1.3],
    [R, 'So I tried a rope in front of the books. That did not work, the small ones slipped out underneath.', 0.8], [R, 'Then a girl from the school looked at it for ten seconds and she said, why do you not tilt the shelves?', 0.9], [R, 'I tilted the shelves. Five degrees to the back. Now not a single book falls down, and the solution came from somebody who is nine years old.', 1.6], [R, 'I need to buy more screws tomorrow.', 1.0] ] },
  { file: 'boat_d', at: '2026-04-11T14:20:00Z', scene: 'paint', seconds: 14, lines: [] },
  { file: 'boat_b', at: '2026-04-18T15:55:00Z', scene: 'open', lines: [
    [R, 'It is the eighteenth of April, it is five to four, and the library has been open for six hours.', 0.8], [R, 'We had eighty books this morning. Now we have eleven, because the children borrowed all the rest.', 1.0], [V, 'Excuse me, how long can I keep this one?', 0.4], [R, 'Until you have finished it.', 0.4], [V, 'And what if I never finish it?', 0.5], [R, 'Then it was the wrong book, and you bring it back and we find a better one.', 1.4],
    [R, 'The neighbour is sitting at the front with a detective novel. He told me that he had not read a book for thirty years.', 1.0], [R, 'I was afraid that nobody would come. In the end I had to ask people to wait outside, because the boat was lying too deep in the water.', 1.3],
    [R, 'People ask me what the hardest part was. It was not the floor and it was not the money. The hardest part was the hour on the bucket.', 1.2], [R, 'If you have a plan that sounds a bit crazy, tell it to your neighbour first. He might own a crowbar.', 2.0] ] },
];
const TOPS = { boat_c: '#b8452e', boat_a: '#3d5a4a', boat_e: '#3f4f7d', boat_d: '#7a7466', boat_b: '#d9b23f' };
function scene(x, kind, s) {
  if (kind === 'hall') { x.fillStyle = '#56616a'; x.fillRect(0, 0, 1920, 1080); blob(x, '#475159', (p) => p.rect(0, 0, 1920, 180)); blob(x, '#7c4a34', (p) => { p.moveTo(980, 760); p.quadraticCurveTo(1500, 820, 1900, 560); p.lineTo(1900, 420); p.lineTo(1060, 470); p.closePath(); }); blob(x, '#8f5a40', (p) => p.rect(1240, 290, 420, 160)); for (const w of [1290, 1420, 1550]) blob(x, '#2c3438', (p) => p.arc(w, 370, 38, 0, 7)); blob(x, '#4b7a4d', (p) => { p.ellipse(1700, 250, 60, 90, 0.2, 0, 7); }); }
  if (kind === 'inside') { x.fillStyle = '#7a5c43'; x.fillRect(0, 0, 1920, 1080); for (let i = 0; i < 9; i++) blob(x, '#6d513a', (p) => p.rect(0, i * 124, 1920, 6)); for (let k = 0; k < 3; k++) { blob(x, '#3a2a1e', (p) => p.rect(1080, 250 + k * 190, 720, 14)); for (let j = 0; j < 15; j++) blob(x, ['#c55a3c', '#e0c16a', '#4f7f8c', '#d9d3c4', '#69784a'][(j * 3 + k) % 5], (p) => p.rect(1092 + j * 47, 134 + k * 190 + ((j * 17 + k * 9) % 36), 36, 116 - ((j * 17 + k * 9) % 36))); } }
  if (kind === 'open') { x.fillStyle = '#8fb7c9'; x.fillRect(0, 0, 1920, 1080); blob(x, '#4e8093', (p) => p.rect(0, 700, 1920, 400)); for (let i = 0; i < 12; i++) blob(x, '#5f92a5', (p) => p.rect(((i * 311 + s * 40) % 2100) - 120, 730 + (i % 5) * 60, 120, 6)); blob(x, '#b8452e', (p) => { p.moveTo(860, 760); p.lineTo(1880, 760); p.lineTo(1780, 900); p.lineTo(960, 900); p.closePath(); }); blob(x, '#f1ead9', (p) => p.rect(1050, 520, 620, 240)); for (const w of [1110, 1290, 1470]) blob(x, '#3f5663', (p) => p.rect(w, 570, 130, 110)); }
  if (kind === 'paint') { x.fillStyle = '#6b7a80'; x.fillRect(0, 0, 1920, 1080); const w = 320 + Math.min(1, s / 12) * 1150; blob(x, '#8f5a40', (p) => p.rect(240, 300, 1500, 460)); blob(x, '#b8452e', (p) => p.rect(240, 300, w - 240, 460)); const hy = 530 + Math.sin(s * 3.4) * 190; blob(x, '#d8cfc0', (p) => p.rect(w - 18, hy - 60, 40, 120)); blob(x, '#e3b894', (p) => p.arc(w + 60, hy + 40, 44, 0, 7)); x.strokeStyle = '#7a7466'; x.lineWidth = 70; x.lineCap = 'round'; x.beginPath(); x.moveTo(w + 60, hy + 60); x.lineTo(w + 260, 1080); x.stroke(); }
}
export async function boat(dir = join(LONG, 'boat')) {
  await mkdir(dir, { recursive: true });
  const cues = {};
  for (const d of DAYS) {
    const v = { [R]: new Track(), [V]: new Track() }; let t = 1.0; cues[d.file] = [];
    for (const [who, text, after] of d.lines) { const x = scaleTo(speak(text, who, 0.94), who === R ? 0.065 : 0.05); v[who].add(fade(x), t); cues[d.file].push([who, t, t + x.length / SR, text]); t += x.length / SR + after; }
    const total = d.seconds ?? t, n = Math.floor(total * SR), all = new Float32Array(n), r = seeded(d.file.charCodeAt(5)); let lp = 0, hp = 0;
    for (let i = 0; i < n; i++) { lp += (r() - 0.5 - lp) * (d.scene === 'open' ? 0.03 : 0.06); const wave = d.scene === 'open' ? 0.6 + 0.4 * Math.sin((i / SR) * 1.7) : 1; let brush = 0; if (d.scene === 'paint') { const u = r() - 0.5; hp += (u - hp) * 0.4; brush = (u - hp) * 0.05 * Math.abs(Math.cos((i / SR) * 3.4)); } all[i] = (v[R].data[i] ?? 0) + (v[V].data[i] ?? 0) + lp * 0.03 * wave + brush; }
    const e = envelope(v[R].data, 25), raw = join(dir, `${d.file}-raw.mp4`);
    await film({ file: raw, width: 1920, height: 1080, fps: 25, seconds: total, audio: all, extra: ['-threads', '3'], draw: (x, s, f) => {
      scene(x, d.scene, s);
      if (d.scene === 'paint') return;
      const m = Math.min(1, (e[f] ?? 0) * 12);
      person(x, { at: [620 + Math.sin(s * 0.5) * 8, 520 + Math.sin(s) * 3], s: 1.05, skin: { base: '#d79a72', dark: '#b17850' }, hair: '#2d1c16', top: TOPS[d.file], left: [-170 - m * 30, 370 - m * 90], right: [180 + m * 40, 360 - m * 60], mouth: m, mood: d.scene === 'open' ? 0.8 : d.file === 'boat_a' ? -0.5 : 0.35, look: [4, 0], blink: (s * 0.27 + 0.3) % 1 > 0.965 ? 1 : 0, lean: Math.sin(s * 0.6) * 0.014 });
    } });
    await new Promise((ok, no) => spawn('ffmpeg', ['-y', '-loglevel', 'error', '-i', raw, '-c', 'copy', '-metadata', `creation_time=${d.at}`, '-metadata', 'comment=cut:test-asset', '-movflags', '+faststart', join(dir, `${d.file}.mp4`)], { stdio: 'inherit' }).on('close', (c) => (c ? no(new Error('ffmpeg')) : ok())));
    await (await import('node:fs/promises')).rm(raw);
  }
  await writeFile(join(dir, 'truth.json'), JSON.stringify({ days: DAYS.map(({ file, at }) => ({ file, at })), cues }, null, 1));
  return dir;
}
if (process.argv[1]?.endsWith('boat.mjs')) { const t = Date.now(); console.log(await boat(), Math.round((Date.now() - t) / 1000), 's'); }
