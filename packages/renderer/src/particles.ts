import { rand, type ParticlesClip } from '@cut/core';
import { clamp } from './geometry.ts';
import type { Ctx2D, Env } from './types.ts';

/**
 * Every particle's position is a formula of its own birth time and age. There is no simulation to step, so frame 200
 * can be drawn without drawing frames 0–199 and always looks the same.
 */
export function drawParticles(ctx: Ctx2D, env: Env, c: ParticlesClip, f: number): void {
  const [w, h] = c.box, sec = f / env.fps, life = c.duration / env.fps, speed = c.speed, alpha = ctx.globalAlpha;
  const unit = Math.min(w, h) / 1080;
  const n = Math.min(5000, Math.max(0, c.count));
  for (let i = 0; i < n; i++) {
    const r = (k: number) => rand(c.seed * 7919 + k, i);
    const color = c.colors[Math.floor(r(1) * c.colors.length)] ?? '#ffffff';
    let size = c.size * (0.55 + r(2) * 0.9), x = 0, y = 0, a = 1, turn = 0, flip = 1, tail: [number, number] | null = null;
    const g = c.gravity * 900 * unit;
    switch (c.emitter) {
      case 'burst': case 'sparks': {
        const ang = r(3) * Math.PI * 2, span = c.emitter === 'sparks' ? 0.35 + r(5) * 0.55 : 0.8 + r(5) * 0.8;
        const age = sec - (c.emitter === 'sparks' ? r(6) * Math.max(0, life - span) : r(6) * 0.06);
        if (age < 0 || age > span) continue;
        const v = (c.emitter === 'sparks' ? 1300 + r(4) * 2100 : 700 + r(4) * 2300) * speed * unit, drag = c.emitter === 'sparks' ? 3.2 : 3.6;
        const go = (t: number): [number, number] => { const q = (1 - Math.exp(-drag * t)) / drag; return [w / 2 + Math.cos(ang) * v * q, h / 2 + Math.sin(ang) * v * q + (g + (c.emitter === 'sparks' ? 500 * unit : 0)) * t * t * 0.5]; };
        [x, y] = go(age); a = clamp((1 - age / span) * 2.2, 0, 1); size *= 1 - 0.55 * (age / span);
        if (c.emitter === 'sparks') tail = go(Math.max(0, age - 0.04));
        break;
      }
      case 'rain': {
        const v = (1500 + r(4) * 700) * speed * unit, len = (34 + r(5) * 40) * unit * (c.size / 8), span = (h + len) / v;
        const t = (((sec + r(6) * span) % span) + span) % span;
        x = r(3) * (w + h * 0.12) - t * v * 0.09; y = t * v - len; tail = [x + len * 0.09, y - len]; a = 0.35 + r(7) * 0.45; size = Math.max(1, c.size * 0.22);
        break;
      }
      case 'float': case 'dust': {
        const dust = c.emitter === 'dust', v = (dust ? 14 + r(4) * 22 : 40 + r(4) * 70) * speed * unit, span = (h * 1.2) / v;
        const t = sec + r(6) * span, cycle = ((t % span) + span) % span, phase = r(5) * 6.28;
        x = r(3) * w + Math.sin(t * (0.5 + r(8)) + phase) * (dust ? 26 : 40) * unit;
        y = h * 1.1 - cycle * v + g * 0; a = clamp(Math.min(cycle, span - cycle) / (span * 0.12), 0, 1) * (dust ? 0.25 + 0.45 * (0.5 + 0.5 * Math.sin(t * 1.7 + phase)) : 0.85);
        if (dust) size *= 0.62;
        break;
      }
      case 'confetti': {
        // Thrown up from the lower corners, then flutters down.
        const side = r(9) < 0.5 ? -1 : 1, age = sec - r(6) * 0.18, span = 2.4 + r(5) * 2;
        if (age < 0 || age > span) continue;
        const vx = -side * (260 + r(3) * 1050) * speed * unit, vy = -(1500 + r(4) * 1500) * speed * unit * Math.min(1.4, h / w + 0.2), drag = 1.9, q = (1 - Math.exp(-drag * age)) / drag;
        const fall = (900 * unit + g) / drag;
        x = (side < 0 ? 0 : w) + vx * q + Math.sin(age * (3 + r(8) * 3) + r(7) * 6) * 26 * unit; y = h * 0.92 + vy * q + fall * (age - q);
        turn = (r(7) * 6.28 + age * (r(8) * 10 - 5)); flip = Math.cos(age * (5 + r(3) * 7) + r(4) * 6); a = clamp((span - age) * 2, 0, 1); size *= 1.7;
        break;
      }
    }
    if (x < -size * 4 || y < -size * 6 || x > w + size * 4 || y > h + size * 6) continue;
    ctx.globalAlpha = alpha * a;
    if (tail) { ctx.strokeStyle = color; ctx.lineWidth = size * (c.emitter === 'sparks' ? 0.5 : 1); ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(tail[0], tail[1]); ctx.lineTo(x, y); ctx.stroke(); continue; }
    ctx.fillStyle = color;
    if (c.emitter === 'confetti') {
      ctx.save(); ctx.translate(x, y); ctx.rotate(turn); ctx.scale(1, Math.max(0.08, Math.abs(flip)));
      if (i % 3 === 0) { ctx.beginPath(); ctx.arc(0, 0, size * 0.45, 0, Math.PI * 2); ctx.fill(); } else ctx.fillRect(-size / 2, -size * 0.3, size, size * 0.6);
      ctx.restore();
    } else { ctx.beginPath(); ctx.arc(x, y, size / 2, 0, Math.PI * 2); ctx.fill(); }
  }
  ctx.globalAlpha = alpha;
}
