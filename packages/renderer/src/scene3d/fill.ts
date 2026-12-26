/**
 * Paints one flat rectangle, seen in perspective, into a pixel buffer.
 *
 * Work goes in runs of eight pixels that start on multiples of eight. The position on the plane is exact at both ends of
 * a run and linear between them. Each pixel is the average of several filtered reads spread over the area it covers, taken
 * from the picture size where that area is about two pixels wide: sharp enough for interface text, dense enough not to
 * shimmer. Focus blur uses the same reads, spread over a disc. A picture that lands exactly pixel on pixel is copied unchanged.
 */
import { DITHER, MASK, type Level, type Texture } from './pixels.ts';
import { sdRound, type PlaneMap, type Pt } from './math.ts';

export interface Target { w: number; h: number; px: Uint32Array }
/** How light falls on a point of the plane. `m` darkens (1 = unchanged), `s` mixes in the light's own colour. */
export interface Shade { m: number; s: number; /** Fades the surface itself. */ a: number }
export interface Fill {
  map: PlaneMap;
  /** Size and corner radius in plane units. */
  w: number; h: number; r: number;
  /** Convex outline in plane units, already limited to what is in front of the camera; may reach past the edges to leave room for soft ones. */
  poly: Pt[];
  /** Outline corners on screen, same order. */
  screen: Pt[];
  tex: Texture | null;
  /** Packed colour when there is no picture. */
  color: number;
  /** Plane units → picture pixels: u = ox + x·sx, v = oy + y·sy. */
  uv: [ox: number, oy: number, sx: number, sy: number];
  opacity: number;
  /** Packed colour that `s` mixes towards. */
  sheen: number;
  shade: ((x: number, y: number, out: Shade) => void) | null;
  /** Straight cuts without smoothing: a·x + b·y + c ≥ 0. Two halves of one surface meet exactly. */
  cuts: [number, number, number][];
  /** Focus blur radius in pixels is `blur`·|1 − focus·iz| + `soft`. */
  blur: number; focus: number;
  soft?: number;
  /** Limits the number of reads per pixel. */
  probes: number;
}

const RUN = 8;
const accRB = new Int32Array(RUN), accAG = new Int32Array(RUN), farRB = new Int32Array(RUN), farAG = new Int32Array(RUN), cov = new Int32Array(RUN);
/** Even spiral over a disc of radius 1: directions 137.5° apart. */
const spiral = (n: number): Float64Array => { const d = new Float64Array(n * 2); for (let i = 0; i < n; i++) { const r = Math.sqrt((i + 0.5) / n), t = i * 2.399963229728653; d[i * 2] = r * Math.cos(t); d[i * 2 + 1] = r * Math.sin(t); } return d; };
const DISCS: Record<number, Float64Array> = { 8: spiral(8), 16: spiral(16), 32: spiral(32) };
const probeU = new Float64Array(32), probeV = new Float64Array(32);

/** Adds `n` filtered reads per pixel to the sums. u, v and the steps are 16.16 fixed-point positions in `l`. */
function gather(l: Level, u0: number, v0: number, du: number, dv: number, n: number, count: number, from: number, to: number, outRB: Int32Array, outAG: Int32Array): void {
  const px = l.px, W = l.w, xm = W - 2, ym = l.h - 2;
  const uEnd = u0 + du * (count - 1), vEnd = v0 + dv * (count - 1);
  for (let p = 0; p < n; p++) {
    const ou = probeU[p], ov = probeV[p];
    const lo = 0, a = Math.min(u0, uEnd) + ou, b = Math.max(u0, uEnd) + ou, c = Math.min(v0, vEnd) + ov, d = Math.max(v0, vEnd) + ov;
    const inside = a >= lo && c >= lo && b < (W - 1.01) * 65536 && d < (l.h - 1.01) * 65536;
    let u = Math.round(u0 + ou) + 128, v = Math.round(v0 + ov) + 128;
    const iu = Math.round(du), iv = Math.round(dv);
    u = (u + iu * from) | 0; v = (v + iv * from) | 0;
    for (let i = from; i < to; i++) {
      let x = u >> 16, y = v >> 16, fx = (u >>> 8) & 255, fy = (v >>> 8) & 255;
      u = (u + iu) | 0; v = (v + iv) | 0;
      if (!inside) {
        if (x < 0) { x = 0; fx = 0; } else if (x > xm) { if (xm < 0) { x = 0; fx = 0; } else { x = xm; fx = 256; } }
        if (y < 0) { y = 0; fy = 0; } else if (y > ym) { if (ym < 0) { y = 0; fy = 0; } else { y = ym; fy = 256; } }
      }
      const at = y * W + x, below = ym < 0 ? at : at + W, right = xm < 0 ? 0 : 1, gx = 256 - fx, gy = 256 - fy;
      const p00 = px[at], p01 = px[at + right], p10 = px[below], p11 = px[below + right];
      const t0 = ((Math.imul(p00 & MASK, gx) + Math.imul(p01 & MASK, fx)) >>> 8) & MASK, b0 = ((Math.imul(p10 & MASK, gx) + Math.imul(p11 & MASK, fx)) >>> 8) & MASK;
      const t1 = ((Math.imul((p00 >>> 8) & MASK, gx) + Math.imul((p01 >>> 8) & MASK, fx)) >>> 8) & MASK, b1 = ((Math.imul((p10 >>> 8) & MASK, gx) + Math.imul((p11 >>> 8) & MASK, fx)) >>> 8) & MASK;
      outRB[i] += ((Math.imul(t0, gy) + Math.imul(b0, fy) + 0x800080) >>> 8) & MASK;
      outAG[i] += ((Math.imul(t1, gy) + Math.imul(b1, fy) + 0x800080) >>> 8) & MASK;
    }
  }
}

/** Which size of the picture to read and how much of the next smaller one to mix in, for a footprint of `t` pixels. */
const SHARP = 1.42;

export function fill(T: Target, f: Fill): void {
  const { map: m, tex, w, h, r, screen } = f, n = screen.length;
  if (n < 3 || f.opacity <= 0.002) return;
  let top = Infinity, bottom = -Infinity;
  for (const p of screen) { if (p[1] < top) top = p[1]; if (p[1] > bottom) bottom = p[1]; }
  const y0 = Math.max(0, Math.floor(top)), y1 = Math.min(T.h - 1, Math.ceil(bottom));
  const [ox, oy, sx, sy] = f.uv, near: Shade = { m: 1, s: 0, a: 1 }, next: Shade = { m: 1, s: 0, a: 1 };
  const flat = f.color, flatRB = flat & MASK, flatAG = (flat >>> 8) & MASK, sheenRB = f.sheen & MASK, sheenAG = (f.sheen >>> 8) & MASK;
  const whole = f.opacity >= 0.999 ? 256 : Math.round(f.opacity * 256), out = T.px, soft = f.soft ?? 0;

  for (let y = y0; y <= y1; y++) {
    // Where the outline covers this row of pixels.
    let xa = Infinity, xb = -Infinity;
    const ya = y, yb = y + 1;
    for (let i = 0; i < n; i++) {
      const p = screen[i], q = screen[i + 1 === n ? 0 : i + 1], lo = p[1] < q[1] ? p : q, hi = p[1] < q[1] ? q : p;
      if (hi[1] < ya || lo[1] > yb) continue;
      const k = hi[1] - lo[1] < 1e-9 ? 0 : (hi[0] - lo[0]) / (hi[1] - lo[1]);
      const a = lo[0] + k * (Math.max(ya, lo[1]) - lo[1]), b = lo[0] + k * (Math.min(yb, hi[1]) - lo[1]);
      if (a < xa) xa = a; if (b < xa) xa = b; if (a > xb) xb = a; if (b > xb) xb = b;
      if (hi[1] - lo[1] < 1e-9) { if (hi[0] > xb) xb = hi[0]; if (hi[0] < xa) xa = hi[0]; }
    }
    const x0 = Math.max(0, Math.floor(xa)), x1 = Math.min(T.w - 1, Math.ceil(xb));
    if (x1 < x0) continue;

    const Y = y + 0.5, izRow = m.zy * Y + m.z0, uRow = m.uy * Y + m.u0, vRow = m.vy * Y + m.v0;
    let run = x0 & ~(RUN - 1), X = run + 0.5;
    let iz = m.zx * X + izRow, ax = m.au + (m.ux * X + uRow) / iz, ay = m.av + (m.vx * X + vRow) / iz;
    let lit = false;
    for (; run <= x1; run += RUN) {
      const Xe = run + RUN + 0.5, ize = m.zx * Xe + izRow, bx = m.au + (m.ux * Xe + uRow) / ize, by = m.av + (m.vx * Xe + vRow) / ize;
      const iz0 = iz, px0 = ax, py0 = ay, dxr = (bx - ax) / RUN, dyr = (by - ay) / RUN;
      iz = ize; ax = bx; ay = by;
      // The next run starts where this one ends, so its light is worked out only once.
      if (f.shade) { if (lit) { near.m = next.m; near.s = next.s; near.a = next.a; } else f.shade(px0, py0, near); f.shade(bx, by, next); lit = true; }
      if (iz0 <= 0 || ize <= 0) { lit = false; continue; }
      const from = Math.max(0, x0 - run), to = Math.min(RUN, x1 - run + 1);

      // How far a step to the right and a step down move across the plane.
      const izm = (iz0 + ize) / 2, Xm = run + RUN / 2 + 0.5, gu = (m.ux * Xm + uRow) / izm, gv = (m.vx * Xm + vRow) / izm;
      const uxx = (m.ux - gu * m.zx) / izm, vxx = (m.vx - gv * m.zx) / izm, uyy = (m.uy - gu * m.zy) / izm, vyy = (m.vy - gv * m.zy) / izm;
      const coc = f.blur > 0 || soft ? f.blur * Math.abs(1 - f.focus * izm) + soft : 0;

      // Edge coverage.
      const step = Math.max(Math.hypot(uxx, uyy), Math.hypot(vxx, vyy)), e = step * (1 + coc) + 1e-4;
      const lx = Math.min(px0, bx - dxr), hx = Math.max(px0, bx - dxr), ly = Math.min(py0, by - dyr), hy = Math.max(py0, by - dyr);
      const solid = (lx >= e && hx <= w - e && ly >= r + e && hy <= h - r - e) || (lx >= r + e && hx <= w - r - e && ly >= e && hy <= h - e);
      let any = solid;
      if (!solid) {
        if (hx < -e || lx > w + e || hy < -e || ly > h + e) continue;
        for (let i = from; i < to; i++) {
          const x = px0 + dxr * i, yy = py0 + dyr * i, d = sdRound(x, yy, w, h, r);
          let c: number;
          if (d < -e) c = 256; else if (d > e) c = 0;
          else {
            // Direction of the nearest edge, to measure the distance in pixels along it.
            const qx = Math.abs(x - w / 2) - w / 2 + r, qy = Math.abs(yy - h / 2) - h / 2 + r;
            let nx = 0, ny = 0;
            if (qx > 0 && qy > 0) { const l = Math.hypot(qx, qy); nx = qx / l; ny = qy / l; } else if (qx > qy) nx = 1; else ny = 1;
            if (x < w / 2) nx = -nx; if (yy < h / 2) ny = -ny;
            const per = Math.hypot(nx * uxx + ny * vxx, nx * uyy + ny * vyy) || 1e-6, dist = d / per;
            if (coc < 0.6) c = 0.5 - dist; else { const q = Math.min(1, Math.max(0, 0.5 - dist / (2 * coc + 1))); c = q * q * (3 - 2 * q); }
            c = Math.round(Math.min(1, Math.max(0, c)) * 256);
          }
          cov[i] = c; if (c) any = true;
        }
        if (!any) continue;
      }
      if (f.cuts.length) {
        if (solid) for (let i = from; i < to; i++) cov[i] = 256;
        any = false;
        for (let i = from; i < to; i++) { const x = px0 + dxr * i, yy = py0 + dyr * i; for (const c of f.cuts) if (c[0] * x + c[1] * yy + c[2] < 0) { cov[i] = 0; break; } if (cov[i]) any = true; }
        if (!any) continue;
      }
      const full = solid && !f.cuts.length;

      // Picture.
      let shift = 0, mixFar = 0;
      if (tex) {
        const aU = uxx * sx, aV = vxx * sy, bU = uyy * sx, bV = vyy * sy, la = Math.hypot(aU, aV), lb = Math.hypot(bU, bV);
        const small = Math.min(la, lb), large = Math.max(la, lb), radius = coc * Math.sqrt(la * lb), top2 = tex.levels.length - 1;
        // One picture size serves footprints from SHARP to twice that; near the end of the range the next one is mixed in.
        let count: number, reach: number, disc = false;
        if (radius > large * 0.9) { disc = true; count = Math.min(f.probes * 4, radius > large * 2.2 ? 16 : 8); reach = radius * (count >= 16 ? 0.62 : 0.85); }
        else { count = 4; reach = Math.max(small, large / 3); }
        let level = 0, q = reach / SHARP;
        while (q >= 2 && level < top2) { q /= 2; level++; }
        const band = q > 1.6 && level < top2 ? Math.min(1, (q - 1.6) / 0.4) : 0;
        mixFar = Math.round(band * 256);
        for (let pass = 0; pass < (mixFar ? 2 : 1); pass++) {
          const L = level + pass, l = tex.levels[L], k = 1 / 2 ** L, U = ((ox + px0 * sx) * k - 0.5) * 65536, V = ((oy + py0 * sy) * k - 0.5) * 65536;
          const rb = pass ? farRB : accRB, ag = pass ? farAG : accAG;
          let c = count;
          if (disc) {
            const D = DISCS[count];
            for (let p = 0; p < c; p++) { const dx = D[p * 2] * coc, dy = D[p * 2 + 1] * coc; probeU[p] = (aU * dx + bU * dy) * k * 65536; probeV[p] = (aV * dx + bV * dy) * k * 65536; }
          } else {
            // Reads along each side of the pixel; how far apart follows from the area to cover minus what one read covers already.
            const ta = Math.sqrt(la * la + 4 * radius * radius) * k, tb = Math.sqrt(lb * lb + 4 * radius * radius) * k;
            const na = ta <= 1.01 || f.probes < 2 ? 1 : ta < 2.9 || f.probes < 4 ? 2 : 4, nb = tb <= 1.01 || f.probes < 2 ? 1 : tb < 2.9 || f.probes < 4 ? 2 : 4;
            c = 0;
            const wa = la ? (Math.sqrt(Math.max(0, ta * ta - 1)) / (la * k)) * k * 65536 : 0, wb = lb ? (Math.sqrt(Math.max(0, tb * tb - 1)) / (lb * k)) * k * 65536 : 0;
            for (let j = 0; j < nb; j++) for (let i = 0; i < na; i++) {
              // n even reads over a width of 1 have the spread √((n²−1)/12)/n; scaled so the total spread equals the pixel's own.
              const a = na === 1 ? 0 : ((i + 0.5) / na - 0.5) * (na === 2 ? 1.1547 : 1.0328) * wa, b = nb === 1 ? 0 : ((j + 0.5) / nb - 0.5) * (nb === 2 ? 1.1547 : 1.0328) * wb;
              probeU[c] = aU * a + bU * b; probeV[c] = aV * a + bV * b; c++;
            }
          }
          shift = c === 1 ? 0 : c === 2 ? 1 : c === 4 ? 2 : c === 8 ? 3 : 4;
          for (let i = from; i < to; i++) { rb[i] = 0; ag[i] = 0; }
          gather(l, U, V, dxr * sx * k * 65536, dyr * sy * k * 65536, c, RUN, from, to, rb, ag);
          const half = shift ? (1 << (shift - 1)) * 0x10001 : 0;
          if (shift) for (let i = from; i < to; i++) { rb[i] = ((rb[i] + half) >>> shift) & MASK; ag[i] = ((ag[i] + half) >>> shift) & MASK; }
        }
        if (mixFar) for (let i = from; i < to; i++) {
          accRB[i] = ((Math.imul(accRB[i], 256 - mixFar) + Math.imul(farRB[i], mixFar) + 0x800080) >>> 8) & MASK;
          accAG[i] = ((Math.imul(accAG[i], 256 - mixFar) + Math.imul(farAG[i], mixFar) + 0x800080) >>> 8) & MASK;
        }
      } else for (let i = from; i < to; i++) { accRB[i] = flatRB; accAG[i] = flatAG; }

      // Light and compositing.
      const plain = !f.shade || (near.m >= 0.9999 && next.m >= 0.9999 && near.s <= 0.0005 && next.s <= 0.0005), faded = f.shade && (near.a < 0.999 || next.a < 0.999);
      const m0 = near.m * 65536, dm = ((next.m - near.m) * 65536) / RUN, s0 = near.s * 65536, ds = ((next.s - near.s) * 65536) / RUN, a0 = near.a, da = (next.a - near.a) / RUN;
      const line = y * T.w + run, noise = (y & 63) << 6;
      for (let i = from; i < to; i++) {
        let rb = accRB[i], ag = accAG[i];
        if (!ag && !rb) continue;
        if (!plain) {
          const d = DITHER[noise | ((run + i) & 63)], M = Math.min(256, (m0 + dm * i + d) >> 8), S = Math.max(0, (s0 + ds * i + d) >> 8);
          if (M < 256) { rb = ((Math.imul(rb, M) + 0x800080) >>> 8) & MASK; const lightG = ((Math.imul(ag & 255, M) + 128) >>> 8); ag = (ag & 0xff0000) | lightG; }
          if (S > 0) {
            const alpha = ag >>> 16, sa = (S * (alpha + (alpha >> 7))) >> 8, g = 256 - S;
            rb = ((Math.imul(rb, g) + Math.imul(sheenRB, sa) + 0x800080) >>> 8) & MASK;
            ag = (alpha << 16) | (((ag & 255) * g + (sheenAG & 255) * sa + 128) >>> 8);
          }
        }
        let k = full ? whole : (cov[i] * whole) >> 8;
        if (faded) k = (k * Math.max(0, a0 + da * i)) | 0;
        if (k <= 0) continue;
        if (k < 256) { rb = ((Math.imul(rb, k) + 0x800080) >>> 8) & MASK; ag = ((Math.imul(ag, k) + 0x800080) >>> 8) & MASK; }
        const al = ag >>> 16, o = line + i;
        if (al === 255) { out[o] = rb | (ag << 8); continue; }
        const ia = 256 - (al + (al >> 7)), c = out[o];
        out[o] = (rb + (((Math.imul(c & MASK, ia) + 0x800080) >>> 8) & MASK)) | ((ag + (((Math.imul((c >>> 8) & MASK, ia) + 0x800080) >>> 8) & MASK)) << 8);
      }
    }
  }
}
