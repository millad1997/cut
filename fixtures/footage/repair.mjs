// "Failed audio repair": a false start, a wrong fix, a corrected diagnosis, the real fix, and a reaction.
// The hum and the clean result are the same recording of the same phrase at matched loudness.
import { join } from 'node:path';
import { envelope, fade, film, hum, limb, OUT, person, rms, scaleTo, seeded, song, smooth, speak, SR, blob, track, Track } from './lib.mjs';

const VOICE = 3, W = 1920, H = 1080, FPS = 30;

export function build(buzz = 0) {
  const voice = new Track(), amp = new Track(), fx = new Track(), cue = {};
  let t = 0.5;
  const say = (id, text, after = 0.35, speed = 1) => { const x = scaleTo(speak(text, VOICE, speed), 0.075); cue[id] = [t, t + x.length / SR]; voice.add(fade(x), t); t += x.length / SR + after; };
  const LEN = 3.2, phrase = song(LEN), hiss = hum(LEN, buzz), level = 0.085;
  const dirty = fade(scaleTo(Float32Array.from(phrase, (v, i) => v * 0.55 + hiss[i] * 0.95), level), 0.02, 0.08), clean = fade(scaleTo(phrase, level), 0.02, 0.25);
  const play = (id, x, after) => { cue[id] = [t, t + x.length / SR]; amp.add(x, t); t += x.length / SR + after; };
  const r = seeded(11);
  const click = (at, g = 0.5) => fx.add(Float32Array.from({ length: 1600 }, (_, i) => (r() * 2 - 1) * Math.exp(-i / 90) + Math.sin(i * 0.21) * Math.exp(-i / 260) * 0.7), at, g);

  say('false', 'Okay, so this speaker is, um,', 0.55);
  say('restart', 'Sorry. Let me start again.', 0.9);
  say('problem', 'This speaker has been humming for a week. Listen.', 0.25);
  click(t); play('hum1', dirty, 0.3); click(t - 0.15);
  say('cable', 'I was sure it was the cable, so I bought a new one.', 0.4);
  cue.swap = [t, t + 1.7]; click(t + 0.45, 0.8); click(t + 1.3, 1); t += 1.9;
  say('try', 'New cable, same song.', 0.25);
  click(t); play('hum2', dirty, 0.25); click(t - 0.1);
  say('nope', 'Nope. Still humming.', 0.9);
  say('wrong', "So it must be the power supply.", 0.5);
  say('correct', "No, wait. It's not the power supply. It's this ground wire. It isn't even touching.", 0.5);
  say('screw', 'One loose screw.', 0.3);
  cue.turn = [t, t + 2.6]; for (let k = 0; k < 7; k++) click(t + 0.35 + k * 0.31, 0.35); t += 2.8;
  say('again', 'Okay. Same song, same volume.', 1.15);
  click(t); play('clean', clean, 0.15);
  say('wow', 'Oh. Oh wow. That is so clean.', 1.0, 0.95);
  say('punch', 'I spent forty dollars on cables. It was one loose screw.', 1.8);
  const total = t, all = new Float32Array(Math.floor(total * SR)), n = seeded(5);
  let lp = 0;
  for (let i = 0; i < all.length; i++) { lp += ((n() - 0.5) - lp) * 0.08; all[i] = (voice.data[i] ?? 0) + (amp.data[i] ?? 0) + (fx.data[i] ?? 0) * 0.16 + lp * 0.012; }
  return { cue, total, all, voice: voice.data, amp: amp.data, loud: [rms(dirty), rms(clean)] };
}

const skin = { base: '#c98a62', dark: '#a86d49' }, hair = '#2a1c1a';

/** `buzz`: see `hum` in lib.mjs. Without it the hum lies almost wholly below what a phone can play. */
export async function repair(dir = join(OUT, 'repair'), { buzz = 0 } = {}) {
  const { cue, total, all, voice, amp, loud } = build(buzz);
  const env = envelope(voice, FPS), on = (id, t) => t >= cue[id][0] && t < cue[id][1];
  const fixed = (t) => t > cue.turn[1] - 0.3;
  // She begins at the left, goes behind the speaker to the right for the wire, then comes back to the front.
  const px = [[0, 520], [cue.cable[0], 520], [cue.swap[0], 640], [cue.nope[0], 600], [cue.wrong[0], 640], [cue.correct[0] + 0.2, 700], [cue.correct[0] + 2.2, 1500], [cue.turn[1], 1500], [cue.again[1], 1460], [cue.clean[0] + 0.2, 1430], [cue.wow[1], 1380], [cue.punch[0] + 1.5, 1330]];
  const scope = (x, t, bx, by, w, h) => {
    x.fillStyle = '#0d1f1c'; x.beginPath(); x.roundRect(bx, by, w, h, 14); x.fill();
    x.strokeStyle = 'rgba(120,220,180,.16)'; x.lineWidth = 2; for (let i = 1; i < 8; i++) { x.beginPath(); x.moveTo(bx + (w * i) / 8, by); x.lineTo(bx + (w * i) / 8, by + h); x.stroke(); }
    const s = Math.floor(t * SR);
    x.strokeStyle = fixed(t) ? '#7ff0b4' : '#ffb04a'; x.lineWidth = 6; x.lineJoin = 'round'; x.beginPath();
    for (let i = 0; i <= 160; i++) { const v = (amp[s + i * 12] ?? 0) * 3.1; const y = by + h / 2 - Math.max(-0.46, Math.min(0.46, v)) * h; i ? x.lineTo(bx + 10 + ((w - 20) * i) / 160, y) : x.moveTo(bx + 10, y); }
    x.stroke();
  };
  const speaker = (x, t) => {
    const e = Math.min(1, Math.abs(amp[Math.floor(t * SR)] ?? 0) * 5), bx = 860, by = 430;
    blob(x, 'rgba(20,14,10,.35)', (p) => p.ellipse(bx + 220, by + 470, 290, 34, 0, 0, 7));
    blob(x, '#3b2a22', (p) => p.roundRect(bx, by, 440, 470, 26)); blob(x, '#4d382d', (p) => p.roundRect(bx + 16, by + 16, 408, 438, 18));
    scope(x, t, bx + 40, by + 38, 360, 120);
    blob(x, '#1d1614', (p) => p.arc(bx + 220, by + 306, 128, 0, 7)); blob(x, '#332724', (p) => p.arc(bx + 220, by + 306, 106 + e * 9, 0, 7)); blob(x, '#59453d', (p) => p.arc(bx + 220, by + 306, 44 + e * 12, 0, 7));
    blob(x, amp[Math.floor(t * SR)] ? '#ff5a3c' : '#6b3a30', (p) => p.arc(bx + 392, by + 428, 9, 0, 7));
  };
  const wire = (x, t) => {
    const q = track([[0, 0], [cue.turn[0], 0], [cue.turn[0] + 0.5, 1]], t), sx = 1352, sy = 640;
    blob(x, '#8d9298', (p) => p.roundRect(1300, 560, 104, 190, 10)); blob(x, '#6f757c', (p) => p.roundRect(1312, 572, 80, 166, 6));
    const end = [sx + 66 * (1 - q), sy + 74 * (1 - q)];
    x.strokeStyle = '#2f9e57'; x.lineWidth = 15; x.lineCap = 'round'; x.beginPath(); x.moveTo(1600, 905); x.bezierCurveTo(1560, 760, 1480, 780 - 60 * q, ...end); x.stroke();
    blob(x, '#e0a53a', (p) => p.arc(...end, 15, 0, 7)); blob(x, '#d9dde0', (p) => p.arc(sx, sy, 20, 0, 7));
    const a = track([[cue.turn[0] + 0.3, 0], [cue.turn[1], 9]], t); x.strokeStyle = '#50565c'; x.lineWidth = 6; x.beginPath(); x.moveTo(sx - 13 * Math.cos(a), sy - 13 * Math.sin(a)); x.lineTo(sx + 13 * Math.cos(a), sy + 13 * Math.sin(a)); x.stroke();
  };
  const room = (x) => {
    const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#9db0ad'); g.addColorStop(1, '#c4cbbf'); x.fillStyle = g; x.fillRect(-80, -80, W + 160, H + 160);
    blob(x, '#82958f', (p) => p.roundRect(90, 120, 420, 250, 8)); for (let i = 0; i < 6; i++) blob(x, ['#d8643c', '#e9c46a', '#385a64'][i % 3], (p) => p.roundRect(125 + i * 62, 150 + (i % 2) * 18, 26, 150 - (i % 3) * 26, 12));
    blob(x, '#eef1e6', (p) => p.roundRect(1560, 90, 270, 330, 8)); blob(x, '#cfe0e3', (p) => p.roundRect(1580, 110, 230, 290, 4));
  };
  const scene = (x, t, f) => {
    x.translate(Math.sin(t * 0.9) * 5 + Math.sin(t * 2.3) * 2, Math.cos(t * 0.7) * 4);
    room(x);
    const cx = track(px, t), talk = Math.min(1, (env[f] ?? 0) * 11), glad = smooth(cue.clean[0] + 0.9, cue.clean[0] + 1.6, t), sad = on('hum2', t) || on('nope', t) ? 1 : 0;
    const listen = on('hum1', t) || on('hum2', t) || on('clean', t);
    const sway = Math.sin(t * 1.7) * 8;
    const front = 860 - cx, wireAt = 1352 - cx, neck = 470;
    let right = track([[0, [190, 330]], [cue.problem[0] + 1.6, [190, 330]], [cue.hum1[0], [front + 90, 240]], [cue.cable[0], [front + 60, 300]], [cue.swap[0] + 0.5, [front + 10, 340]], [cue.swap[1], [front + 60, 250]], [cue.nope[0], [230, 250]], [cue.wrong[0], [200, 340]]], t);
    let left = track([[0, [-190, 350]], [cue.cable[0] + 0.6, [-150, 170]], [cue.swap[0], [-60, 260]], [cue.swap[1], [-190, 340]], [cue.nope[0], [-250, 220]], [cue.wrong[0], [-190, 350]]], t);
    if (t > cue.correct[0]) { const k = smooth(cue.correct[0] + 1.8, cue.correct[0] + 2.8, t), away = smooth(cue.turn[1], cue.turn[1] + 0.7, t); left = [-190 + (wireAt + 190 - 14) * k * (1 - away), 350 + (190 - 350) * k * (1 - away)]; right = [190, 340 - 60 * talk]; }
    if (t > cue.turn[0] && t < cue.turn[1]) left = [wireAt - 6 + Math.sin(t * 20) * 10, 178 + Math.cos(t * 20) * 8];
    if (glad) { left = [-230 - 20 * glad, 330 - 330 * glad + Math.sin(t * 7) * 8]; right = [230 + 20 * glad, 330 - 330 * glad + Math.cos(t * 7) * 8]; }
    if (t > cue.punch[0]) { const k = smooth(cue.punch[0], cue.punch[0] + 0.6, t); left = [left[0] * (1 - k) - 170 * k, left[1] * (1 - k) + 300 * k]; right = [right[0] * (1 - k) + 180 * k, right[1] * (1 - k) + (250 - 40 * talk) * k]; }
    person(x, { at: [cx + sway * 0.4, neck + Math.sin(t * 1.3) * 3], skin, hair, top: '#d8643c', left, right, mouth: talk, mood: glad * 0.95 - sad * 0.7, brow: glad + (on('correct', t) ? 0.8 : 0), look: [listen ? (cx < 1000 ? 8 : -8) : 0, listen ? 5 : 0], blink: (t * 0.31) % 1 > 0.965 ? 1 : 0, lean: track([[0, 0], [cue.hum1[0], 0.1], [cue.cable[0], 0], [cue.correct[0] + 2, -0.08], [cue.again[0], -0.05], [cue.clean[0], -0.09], [cue.clean[0] + 1.2, 0.03]], t) });
    const bench = x.createLinearGradient(0, 880, 0, H); bench.addColorStop(0, '#a97a4d'); bench.addColorStop(1, '#7d5532'); x.fillStyle = bench; x.fillRect(-80, 886, W + 160, 300); blob(x, '#c2915f', (p) => p.rect(-80, 878, W + 160, 14));
    speaker(x, t); wire(x, t);
    if (t > cue.cable[0] - 0.3) limb(x, track([[cue.swap[0], [cx - 60, neck + 260]], [cue.swap[0] + 1.3, [868, 800]]], t), [320, 930], 13, '#23272b', 0.3);
    if (t > cue.turn[0] - 0.4 && t < cue.turn[1] + 0.2) { x.save(); x.translate(cx + left[0], neck + left[1]); x.rotate(-0.55); blob(x, '#e9c46a', (p) => p.roundRect(-34, -12, 70, 24, 10)); blob(x, '#c9ced2', (p) => p.rect(-92, -4, 60, 8)); x.restore(); }
  };
  const main = await film({ file: join(dir, 'IMG_2041.mp4'), width: W, height: H, fps: FPS, seconds: total, audio: all, draw: scene });
  // A separate silent close-up, shot upright, of the screw being tightened.
  const close = await film({ file: join(dir, 'IMG_2042.mp4'), width: 1080, height: 1920, fps: FPS, seconds: 7, draw: (x, t) => { x.fillStyle = '#3b2a22'; x.fillRect(0, 0, 1080, 1920); x.translate(540, 960); const z = 5.2 + t * 0.12; x.scale(z, z); x.translate(-1352 + Math.sin(t) * 1.2, -640 + Math.cos(t * 1.3)); wire(x, cue.turn[0] - 1.6 + t * 0.72); } });
  return { files: [main, close], cue, total, loud };
}
if (process.argv[1]?.endsWith('repair.mjs')) console.log(JSON.stringify(await repair(), null, 1));
