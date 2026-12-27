// A silent folder of clips: building a marble run, a failed attempt, an adjustment, and the run that works.
import { join } from 'node:path';
import { blob, film, limb, OUT, seeded, smooth, track } from './lib.mjs';

const W = 1920, H = 1080;
const RAMPS = [[[260, 250], [900, 380]], [[1180, 470], [620, 590]], [[380, 690], [1240, 830]]];
/** Rolls along the ramps with rough gravity; returns positions per frame and where it ends. */
function roll(ramps, { from = 0, seconds, gapFix }) {
  const path = [];
  let r = 0, d = 0, v = 60, x, y, vy = 0, vx = 0, air = false;
  for (let i = 0; i < seconds * 240; i++) {
    const dt = 1 / 240;
    if (!air && r < ramps.length) {
      const [a, b] = ramps[r], L = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
      v += (620 * uy - 6) * dt * 1.6; d += v * dt; x = a[0] + ux * d + uy * 0; y = a[1] + uy * d - 24;
      if (d > L) { air = true; vx = ux * v; vy = uy * v; r++; }
    } else {
      vy += 1500 * dt; x += vx * dt; y += vy * dt;
      const n = ramps[r];
      if (n) { const lo = Math.min(n[0][0], n[1][0]), hi = Math.max(n[0][0], n[1][0]); if (x > lo && x < hi) { const u = (x - n[0][0]) / (n[1][0] - n[0][0]), sy = n[0][1] + u * (n[1][1] - n[0][1]) - 24; if (y >= sy && y < sy + 60) { air = false; const L = Math.hypot(n[1][0] - n[0][0], n[1][1] - n[0][1]); d = u * L; v = 90; } } }
      if (y > 960) { y = 960; vy *= -0.32; vx *= 0.7; if (Math.abs(vy) < 30) vy = 0; }
    }
    if (i % 8 === 0) path.push([x, y]);
  }
  return (t) => path[Math.max(0, Math.min(path.length - 1, Math.round((t - from) * 30)))];
}
const room = (x, t) => { x.fillStyle = '#e8dcc6'; x.fillRect(-60, -60, W + 120, H + 120); blob(x, '#d9c7a8', (p) => p.rect(-60, 984, W + 120, 200)); const r = seeded(2); for (let i = 0; i < 40; i++) blob(x, 'rgba(120,90,50,.05)', (p) => p.rect(r() * W, 0, 2, 984)); x.translate(Math.sin(t) * 3, Math.cos(t * 1.4) * 2); };
const ramp = (x, [a, b]) => { x.strokeStyle = '#7c4a2a'; x.lineWidth = 26; x.lineCap = 'round'; x.beginPath(); x.moveTo(...a); x.lineTo(...b); x.stroke(); x.strokeStyle = '#a8703f'; x.lineWidth = 12; x.beginPath(); x.moveTo(a[0], a[1] - 5); x.lineTo(b[0], b[1] - 5); x.stroke(); for (const p of [a, b]) { x.strokeStyle = '#b9a07c'; x.lineWidth = 12; x.beginPath(); x.moveTo(p[0], p[1] + 14); x.lineTo(p[0], 990); x.stroke(); } };
const marble = (x, [mx, my]) => { blob(x, 'rgba(60,40,20,.25)', (p) => p.ellipse(mx, my + 25, 24, 6, 0, 0, 7)); blob(x, '#1f5fa8', (p) => p.arc(mx, my, 25, 0, 7)); blob(x, '#7db5ea', (p) => p.arc(mx - 8, my - 9, 8, 0, 7)); };
const bell = (x, swing) => { x.save(); x.translate(1500, 740); x.strokeStyle = '#6b5a48'; x.lineWidth = 10; x.beginPath(); x.moveTo(-90, 0); x.lineTo(90, 0); x.moveTo(90, 0); x.lineTo(90, 250); x.stroke(); x.rotate(swing); blob(x, '#e3a92f', (p) => { p.moveTo(-20, 20); p.quadraticCurveTo(-60, 60, -72, 190); p.lineTo(72, 190); p.quadraticCurveTo(60, 60, 20, 20); }); blob(x, '#b77f17', (p) => p.arc(0, 200, 20, 0, 7)); x.restore(); };
const hand = (x, p, from = [1700, 1200]) => { limb(x, from, p, 90, '#3f6d5c', 0.25); blob(x, '#c98a62', (q) => q.arc(p[0], p[1], 52, 0, 7)); blob(x, '#c98a62', (q) => q.roundRect(p[0] - 66, p[1] - 12, 60, 24, 12)); };

export async function marbles(dir = join(OUT, 'marbles')) {
  const wrong = [RAMPS[0], [[1240, 640], [720, 740]], RAMPS[2]], make = (name, seconds, draw, size = {}) => film({ file: join(dir, name), width: W, height: H, seconds, draw, ...size });
  const fail = roll([RAMPS[0], [[1500, 700], [900, 800]]], { from: 1.2, seconds: 8 }), win = roll(RAMPS, { from: 1.2, seconds: 12 });
  let hitAt = 0; for (let t = 1.2; t < 12; t += 1 / 30) if (win(t)[0] > 1420) { hitAt = t; break; }
  const files = [
    await make('DSC_0101.mp4', 8, (x, t) => { room(x, t); bell(x, 0); RAMPS.forEach((r, i) => { if (i === 1) return; const k = smooth(0.6 + i * 1.6, 1.8 + i * 1.6, t), off = (1 - k) * 700; ramp(x, r.map((p) => [p[0] + off, p[1] - off * 0.4])); if (k > 0 && k < 1) hand(x, [r[1][0] + off, r[1][1] - off * 0.4]); }); }),
    await make('DSC_0102.mp4', 6.5, (x, t) => { room(x, t); bell(x, 0); ramp(x, RAMPS[0]); ramp(x, RAMPS[2]); ramp(x, [[1500, 700], [1180, 760]]); const p = t < 1.2 ? [RAMPS[0][0][0] + 6, RAMPS[0][0][1] - 24] : fail(t); marble(x, p); if (t < 1.5) hand(x, [p[0] - 20, p[1] - 60 - smooth(0.9, 1.5, t) * 300], [100, -200]); }),
    await make('DSC_0103.mp4', 5, (x, t) => { room(x, t); bell(x, 0); ramp(x, RAMPS[0]); ramp(x, RAMPS[2]); const k = smooth(1, 3, t), a = [1500 - 320 * k, 700 - 230 * k], b = [1180 - 560 * k, 760 - 170 * k]; ramp(x, [a, b]); hand(x, [(a[0] + b[0]) / 2 + smooth(3.2, 4.4, t) * 900, (a[1] + b[1]) / 2 + smooth(3.2, 4.4, t) * 300]); }),
    await make('DSC_0104.mp4', hitAt + 3.5, (x, t) => { room(x, t); const h = t - hitAt; bell(x, h > 0 ? Math.sin(h * 11) * 0.42 * Math.exp(-h * 0.8) : 0); RAMPS.forEach((r) => ramp(x, r)); const p = t < 1.2 ? [RAMPS[0][0][0] + 6, RAMPS[0][0][1] - 24] : win(Math.min(t, hitAt)); marble(x, h > 0 ? [p[0] - Math.min(h, 0.5) * 130, Math.min(960, p[1] + h * h * 900)] : p); if (t < 1.5) hand(x, [p[0] - 20, p[1] - 60 - smooth(0.9, 1.5, t) * 300], [100, -200]); }),
    await make('DSC_0105.mp4', 5, (x, t) => { const p = win(1.2 + t * 0.5 + 0.9); x.translate(540, 960); x.scale(2.6, 2.6); x.translate(-p[0], -p[1]); room(x, t); RAMPS.forEach((r) => ramp(x, r)); marble(x, p); }, { width: 1080, height: 1920 }),
  ];
  return { files, hitAt };
}
if (process.argv[1]?.endsWith('marbles.mjs')) console.log(await marbles());
