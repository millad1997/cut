// A founder explaining the date picker to camera: the problem, a walk through what it does, the turn, and a punchline to return to.
import { join } from 'node:path';
import { blob, envelope, fade, film, OUT, person, scaleTo, seeded, smooth, speak, SR, Track } from './lib.mjs';

const VOICE = 6;
const LINES = [
  ['intro', "Hi, I'm Noah, and I made Commonday.", 0.5],
  ['problem', 'Last year six of us tried to pick one weekend. It took three weeks of messages.', 0.6],
  ['tap', 'So now you just tap the friends who are coming.', 0.4],
  ['drop', "And every weekend that doesn't work drops away.", 0.5],
  ['wrong', 'There are ten weekends here. No, sorry, eight.', 0.5],
  ['watch', 'Watch what happens when I add Sam.', 1.4],
  ['one', 'One. One weekend left for all six of us.', 0.8],
  ['book', 'We booked it that night.', 0.9],
  ['punch', 'Sam still has not replied.', 1.8],
];
export async function founder(dir = join(OUT, 'founder')) {
  const v = new Track(), cue = {};
  let t = 0.8;
  for (const [id, text, after] of LINES) { const x = scaleTo(speak(text, VOICE), 0.07); cue[id] = [t, t + x.length / SR, text]; v.add(fade(x), t); t += x.length / SR + after; }
  const total = t, all = new Float32Array(Math.floor(total * SR)), r = seeded(21);
  let lp = 0;
  for (let i = 0; i < all.length; i++) { lp += (r() - 0.5 - lp) * 0.06; all[i] = (v.data[i] ?? 0) + lp * 0.016; }
  const env = envelope(v.data, 30);
  const file = await film({ file: join(dir, 'IMG_3310.mp4'), width: 1920, height: 1080, fps: 30, seconds: total, audio: all, draw: (x, s, f) => {
    x.translate(Math.sin(s * 0.8) * 3, Math.cos(s * 0.6) * 3);
    const g = x.createLinearGradient(0, 0, 1920, 1080); g.addColorStop(0, '#d8cdbb'); g.addColorStop(1, '#b9ad9c'); x.fillStyle = g; x.fillRect(-60, -60, 2040, 1200);
    blob(x, '#5f7a6c', (p) => p.roundRect(1260, 120, 360, 460, 6)); blob(x, '#e9e2d3', (p) => p.roundRect(1290, 150, 300, 400, 3)); blob(x, '#ffb238', (p) => p.arc(1440, 330, 82, 0, 7));
    blob(x, '#7a5a41', (p) => p.rect(180, 250, 420, 14)); for (let i = 0; i < 7; i++) blob(x, ['#c4583a', '#2f5d62', '#e3b23c', '#7b8f6a'][i % 4], (p) => p.rect(200 + i * 50, 250 - 130 - (i % 3) * 22, 36, 130 + (i % 3) * 22));
    const talk = Math.min(1, (env[f] ?? 0) * 12), dry = smooth(cue.punch[0] - 0.7, cue.punch[0], s), up = smooth(cue.one[0] - 0.2, cue.one[0] + 0.2, s) * (1 - smooth(cue.one[1], cue.one[1] + 0.6, s));
    const look = s > cue.watch[0] && s < cue.one[0] ? [6, 9] : s > cue.tap[0] && s < cue.drop[1] ? [4, 7] : [0, 0];
    person(x, { at: [900 + Math.sin(s * 0.9) * 6, 470 + Math.sin(s * 1.2) * 3], s: 1.12, skin: { base: '#d9a47c', dark: '#b7835d' }, hair: '#3b2a22', top: '#33475b', bun: false, beard: true, left: [-190, 330 - talk * 50], right: [200 + up * 20, 330 - up * 380 - talk * 40], mouth: talk, mood: 0.35 + up * 0.5 - dry * 0.55, brow: up + dry * 0.7, look, blink: (s * 0.29) % 1 > 0.965 ? 1 : 0, lean: Math.sin(s * 0.5) * 0.015 });
    blob(x, '#4a3527', (p) => p.rect(-60, 930, 2040, 220)); blob(x, '#5d4433', (p) => p.rect(-60, 922, 2040, 14));
    blob(x, '#9ba3a8', (p) => { p.moveTo(1120, 930); p.lineTo(1500, 930); p.lineTo(1560, 690); p.lineTo(1180, 690); }); blob(x, '#7f878c', (p) => p.rect(1060, 924, 450, 14));
  } });
  return { files: [file], cue, total };
}
if (process.argv[1]?.endsWith('founder.mjs')) console.log(await founder());
