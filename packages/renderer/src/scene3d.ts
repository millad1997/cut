/**
 * The 3D scene clip: a virtual camera over interface planes and simple devices, drawn on the processor so that Node and
 * every browser give the same picture.
 *
 *  - World: right-handed, y up, see scene3d/math.ts. `fov` is vertical. A plane's `size` is what it shows; device frames
 *    are drawn around it, as in the flat capture clip.
 *  - Text stays crisp: every pixel averages the area it covers. A page seen squarely at one picture pixel per output pixel
 *    is copied exactly, and lights never change the colours of a surface that squarely faces the camera.
 *  - Shadows, reflections, focus and motion blur follow `lights`, `floor`, `camera.focus`/`aperture` (lens width in world
 *    units) and `camera.motionBlur` (up to `samples` pictures while the shutter is open; fewer when little moves).
 *  - Things that do not change between frames (pictures, soft outlines, shadows of resting objects) are kept.
 *
 * Preview speed: `sceneQuality(host, { budgetMs: 40 })` lowers the resolution of scenes until they fit the time given.
 */
import { isAnimated, type Scene3DClip, type Vec3 } from '@cut/core';
import { asImage, context } from './cache.ts';
import { parseColour } from './colour.ts';
import { deviceInsets, drawDeviceFront } from './device.ts';
import { clamp, currentMatrix, isAxisAligned, matScale, roundRectPath, setMatrix, val } from './geometry.ts';
import { warn, type Ctx2D, type Env, type RenderHost } from './types.ts';
import { bodyThickness, DARK, deckPicture, drawSides, METAL, PAPER, type Slab } from './scene3d/body.ts';
import { fill, type Fill, type Target } from './scene3d/fill.ts';
import { keyShare, readLights, surfaceLight, type Lights } from './scene3d/light.ts';
import { aboveCut, add, at3, clipHalf, depthOf, dot, inset, len, makeCamera, mirror, mulS, nearCut, planeFrame, planeMap, sub, toScreen, unit, type Camera, type Frame, type Pt } from './scene3d/math.ts';
import { paintOrder } from './scene3d/order.ts';
import { alloc, keep, open as kernel, release, scene } from './scene3d/kernel.ts';
import { makeTexture, pack, type Texture } from './scene3d/pixels.ts';
import { drawRoom, floorFrame } from './scene3d/set.ts';
import { makeMask, shadowMap, textureAlpha, type Caster, type ShadowMap } from './scene3d/shadow.ts';
import { hostId, resolve, type Uv } from './scene3d/sources.ts';

// ───────────────────────────── quality ─────────────────────────────

export interface SceneQuality {
  /** Milliseconds one scene may take. Resolution drops in steps until it fits, and recovers when there is time to spare. */
  budgetMs?: number;
}
interface Pace { budget: number; step: number; spare: number }
const STEPS = [1, 0.75, 0.5, 0.375, 0.25];
const paces = new WeakMap<RenderHost, Pace>();
/** For previews only: exports must not set this. `null` returns to full quality. */
export function sceneQuality(host: RenderHost, q: SceneQuality | null): void {
  if (q?.budgetMs) paces.set(host, { budget: q.budgetMs, step: paces.get(host)?.step ?? 0, spare: 0 }); else paces.delete(host);
}
const clock = (): number => (globalThis as { performance?: { now(): number } }).performance?.now() ?? 0;

// ───────────────────────────── objects ─────────────────────────────

interface Face { frame: Frame; r: number; tex: Texture | null; color: number; uv: Uv; gloss: number }
interface Thing { faces: Face[]; slab: Slab | null; /** Outer front face, used for order and shadows. */ frame: Frame; r: number; outline: { key: string; tex: Texture; uv: Uv } | null; opacity: number; lit: boolean; casts: boolean; group: number; device: boolean }
interface Moment { cam: Camera; things: Thing[] }
type Plane = Scene3DClip['planes'][number];

const blackGlass = pack(8, 9, 11), chrome = pack(236, 238, 241);

function build(env: Env, pl: Plane, group: number, frame: Frame, opacity: number, f: number, cam: Camera, local: Map<string, Texture>): Thing[] {
  const middle = depthOf(cam, at3(frame, frame.w / 2, frame.h / 2)), near = Math.min(...[[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => depthOf(cam, at3(frame, frame.w * x, frame.h * y))), middle);
  const got = resolve(env, pl, f, cam.f / Math.max(near, middle * 0.35, 1), local);
  if (!got) return [];
  const { w, h } = frame, d = pl.device, i = deviceInsets(d, w, h), r = Math.max(pl.radius, i.radius), thick = bodyThickness(d, w, h);
  const base = { opacity, lit: pl.lit, casts: pl.castShadow, group, device: d !== 'none' };
  const screen: Face = { frame, r: d === 'browser' ? 0 : r, tex: got.tex, color: got.color, uv: got.uv, gloss: d === 'phone' || d === 'laptop' ? 0.9 : d === 'none' ? 0.55 : 0.4 };
  const extra: Face[] = got.decal ? [{ frame: inset(frame, got.decal.rect[0], got.decal.rect[1], got.decal.rect[2], got.decal.rect[3]), r: 0, tex: got.decal.tex, color: 0, uv: [0, 0, got.decal.tex.w / got.decal.rect[2], got.decal.tex.h / got.decal.rect[3]], gloss: 0 }] : [];
  if (d === 'none') return [{ ...base, faces: [screen, ...extra], slab: null, frame, r, outline: got.outline && got.tex ? { key: got.outline, tex: got.tex, uv: got.uv } : null }];
  const outer = inset(frame, -i.left, -i.top, w + i.left + i.right, h + i.top + (d === 'laptop' ? i.left : i.bottom));
  const body = (R: number, edge: Slab['edge'], faces: Face[]): Thing => ({ ...base, faces, slab: { front: outer, r: R, thick, edge }, frame: outer, r: R, outline: null });
  const plain = (fr: Frame, R: number, color: number, gloss = 0.4): Face => ({ frame: fr, r: R, tex: null, color, uv: [0, 0, 1, 1], gloss });
  if (d === 'phone') return [body(r + i.left, DARK, [plain(outer, r + i.left, blackGlass, 0.9), screen, ...extra])];
  if (d === 'card') return [body(r, PAPER, [screen, ...extra])];
  if (d === 'browser') {
    const R = Math.max(pl.radius, Math.min(w, h) * 0.018), src = pl.source, cap = src.type === 'capture' || src.type === 'layer' ? env.p.captures[src.captureId] : undefined, k = Math.min(3, Math.max(1, got.uv[2])), W = Math.round(w * k), H = Math.round(i.top * k);
    const bar = keep(`bar|${W}|${H}|${R}|${cap?.finalUrl ?? ''}|${cap?.pageTitle ?? env.p.name}`, () => {
      const s = env.cache.scratch(W, H), c = context(s);
      c.setTransform(W / w, 0, 0, H / i.top, 0, 0);
      c.beginPath(); roundRectPath(c, 0, 0, w, i.top + R * 2, R); c.clip();
      c.fillStyle = '#eceef1'; c.fillRect(0, 0, w, i.top);
      c.translate(0, i.top);
      drawDeviceFront(c, env, 'browser', w, h, 0, cap ?? ({ finalUrl: '', url: '', pageTitle: env.p.name, name: env.p.name } as never));
      const v = makeTexture(c.getImageData(0, 0, W, H).data, W, H, false);
      env.cache.release(s);
      return v;
    });
    // The page is laid over the whole front so that the rounded corners cut it too; the bar covers its top.
    const page: Face = { ...screen, frame: outer, r: R, uv: [got.uv[0], got.uv[1] - i.top * got.uv[3], got.uv[2], got.uv[3]] };
    return [body(R, METAL, [page, { frame: inset(outer, 0, 0, w, i.top), r: 0, tex: bar, color: chrome, uv: [0, 0, W / w, H / i.top], gloss: 0.4 }, ...extra])];
  }
  // Laptop: a lid, and a keyboard half that opens 105° from it. Tilting the plane 15° back lays the keyboard flat.
  const a = (105 * Math.PI) / 180, depth = outer.h * 0.94, out: Vec3 = add(mulS(frame.v, -Math.cos(a)), mulS(frame.n, Math.sin(a))), up: Vec3 = add(mulS(frame.v, -Math.sin(a)), mulS(frame.n, -Math.cos(a)));
  const deck: Frame = { o: add(at3(outer, 0, outer.h + thick * 0.55), mulS(frame.n, -thick * 0.4)), u: frame.u, v: out, n: up, w: outer.w, h: depth }, pic = deckPicture(env.cache, outer.w, depth);
  const deckTex = keep(`deck|${pic.w}|${pic.h}|${outer.w}`, () => { const s = env.cache.scratch(pic.w, pic.h), c = context(s); c.drawImage(pic.surface, 0, 0); const v = makeTexture(c.getImageData(0, 0, pic.w, pic.h).data, pic.w, pic.h, true); env.cache.release(s); return v; });
  const R = outer.w * 0.016;
  return [
    { ...base, faces: [{ frame: deck, r: R, tex: deckTex, color: 0, uv: [0, 0, pic.w / outer.w, pic.h / depth], gloss: 0.35 }], slab: { front: deck, r: R, thick: thick * 1.35, edge: METAL }, frame: deck, r: R, outline: null },
    body(R, METAL, [plain(outer, R, blackGlass, 0.8), screen, ...extra]),
  ];
}

function moment(env: Env, clip: Scene3DClip, f: number, w: number, h: number, local: Map<string, Texture>): Moment {
  const a = { fps: env.fps, duration: clip.duration, seed: env.p.seed }, c = clip.camera;
  const pos = val(env, c.pos, f, a, [0, 0, 1700] as Vec3), target = val(env, c.target, f, a, [0, 0, 0] as Vec3);
  const cam = makeCamera(pos, target, val(env, c.fov, f, a, 35), val(env, c.roll, f, a, 0), w, h, c.focus === undefined ? null : val(env, c.focus, f, a, len(sub(target, pos))), val(env, c.aperture, f, a, 0));
  const things = clip.planes.flatMap((pl, i) => {
    const opacity = clamp(val(env, pl.opacity, f, a, 1), 0, 1);
    return opacity > 0.002 ? build(env, pl, i, planeFrame(val(env, pl.pos, f, a, [0, 0, 0] as Vec3), val(env, pl.rot, f, a, [0, 0, 0] as Vec3), pl.size[0], pl.size[1]), opacity, f, cam, local) : [];
  });
  return { cam, things };
}

/** Longest way any visible point travels between two moments, in output pixels. */
function travel(env: Env, clip: Scene3DClip, f0: number, f1: number, w: number, h: number): number {
  const c = clip.camera, moving = isAnimated(c.pos) || isAnimated(c.target) || isAnimated(c.fov) || isAnimated(c.roll);
  const a = { fps: env.fps, duration: clip.duration, seed: env.p.seed };
  const cam = (f: number) => makeCamera(val(env, c.pos, f, a, [0, 0, 1700] as Vec3), val(env, c.target, f, a, [0, 0, 0] as Vec3), val(env, c.fov, f, a, 35), val(env, c.roll, f, a, 0), w, h, null, 0);
  const A = cam(f0), B = moving ? cam(f1) : A;
  let most = 0;
  for (const pl of clip.planes) {
    if (!moving && !isAnimated(pl.pos) && !isAnimated(pl.rot)) continue;
    if (val(env, pl.opacity, f0, a, 1) <= 0.002 && val(env, pl.opacity, f1, a, 1) <= 0.002) continue;
    const at0 = (f: number) => planeFrame(val(env, pl.pos, f, a, [0, 0, 0] as Vec3), val(env, pl.rot, f, a, [0, 0, 0] as Vec3), pl.size[0], pl.size[1]), p = at0(f0), q = at0(f1);
    for (let i = 0; i < 25; i++) {
      const x = pl.size[0] * ((i % 5) / 4), y = pl.size[1] * (Math.floor(i / 5) / 4), s = toScreen(A, at3(p, x, y)), t = toScreen(B, at3(q, x, y));
      if (s[2] < 1 || t[2] < 1 || s[0] < -40 || s[1] < -40 || s[0] > w + 40 || s[1] > h + 40) continue;
      most = Math.max(most, Math.hypot(s[0] - t[0], s[1] - t[1]));
    }
  }
  return most;
}

// ───────────────────────────── drawing ─────────────────────────────

const round3 = (v: number): number => Math.round(v * 500) / 500;
const frameKey = (f: Frame): string => [...f.o, ...f.u, ...f.v, f.w, f.h].map(round3).join();

function casterOf(env: Env, t: Thing): Caster {
  const key = t.outline ? `mask|${hostId(env)}|${t.outline.key}|${t.frame.w.toFixed(1)}|${t.frame.h.toFixed(1)}` : `mask|${t.frame.w.toFixed(1)}|${t.frame.h.toFixed(1)}|${t.r.toFixed(1)}`;
  const mask = keep(key, () => makeMask(t.frame.w, t.frame.h, t.r, t.outline ? textureAlpha(t.outline.tex, t.outline.uv) : null));
  return { frame: t.slab ? inset(t.frame, 0, 0, t.frame.w, t.frame.h, -t.slab.thick / 2) : t.frame, mask, opacity: t.opacity, group: t.group };
}
function shadeOn(on: Frame, casters: { key: string; caster: Caster }[], lights: Lights, cells: number, room: boolean): ShadowMap | null {
  if (!casters.length || lights.none && !room) return null;
  const light = lights.key?.pos ?? null, o = { size: 0.13, key: keyShare(lights) * (room ? 0.95 : 0.62), contact: room ? 0.62 : 0.34, cells };
  const key = `shadow|${frameKey(on)}|${light?.map(round3).join()}|${o.key.toFixed(3)}|${o.contact}|${cells}|${casters.map((c) => c.key).join(';')}`;
  return keep(key, () => { const map = shadowMap(on, casters.map((c) => c.caster), light, o); return { map, blocks: map?.blocks ?? [] }; }).map;
}

interface Pass { cam: Camera; T: Target; probes: number; /** Set while drawing mirror images. */ floor: { y: number; fade: number; soft: number } | null }

function paintFace(p: Pass, t: Thing, face: Face, cuts: [number, number, number][], origin: Frame, lights: Lights, shadow: ShadowMap | null): void {
  const { cam, T, floor } = p, f = floor ? mirror(face.frame, floor.y) : face.frame, map = planeMap(cam, f);
  if (!map) return;
  const mid = at3(f, f.w / 2, f.h / 2), away = sub(mid, cam.pos), slant = Math.max(0.05, Math.abs(dot(unit(away), f.n)));
  const depths = [[0, 0], [f.w, 0], [f.w, f.h], [0, f.h]].map(([x, y]) => Math.max(1, depthOf(cam, at3(f, x, y)))), soft = floor?.soft ?? 0;
  const blur = Math.max(...depths.map((d) => cam.blur * Math.abs(1 - cam.focus / d))) + soft, m = ((2 + blur * 1.6) * Math.max(...depths)) / cam.f / slant;
  let poly: Pt[] = [[-m, -m], [f.w + m, -m], [f.w + m, f.h + m], [-m, f.h + m]];
  poly = clipHalf(poly, ...nearCut(cam, f, 4));
  // Cuts are given in the units of the thing's own frame; this face may start elsewhere on the same plane.
  const dx = dot(sub(face.frame.o, origin.o), origin.u), dy = dot(sub(face.frame.o, origin.o), origin.v);
  const own = cuts.map(([a, b, c]) => [a, b, c + a * dx + b * dy] as [number, number, number]);
  if (floor) { const c = aboveCut(face.frame, floor.y); own.push(c); }
  for (const c of own) { const g = Math.hypot(c[0], c[1]) * m; poly = clipHalf(poly, c[0], c[1], c[2] + g); }
  if (poly.length < 3) return;
  const g = face.frame, fade = floor ? { a: g.u[1], b: g.v[1], c: g.o[1] - floor.y, over: floor.fade } : null;
  const spec: Fill = {
    map, w: f.w, h: f.h, r: face.r, screen: poly.map((q) => { const s = toScreen(cam, at3(f, q[0], q[1])); return [s[0], s[1]] as Pt; }), tex: face.tex, color: face.color, uv: face.uv,
    opacity: t.opacity, tint: pack(...lights.tint), light: surfaceLight(f, cam, lights, { gloss: floor ? 0 : face.gloss, lit: t.lit, shadow, dx, dy, fade }), cuts: own, blur: cam.blur, focus: cam.focus, soft, probes: p.probes,
  };
  fill(T, spec);
}

function paintThings(p: Pass, m: Moment, lights: Lights, shadows: Map<Thing, ShadowMap | null>): void {
  const { floor } = p, seen = floor ? m.things.map((t) => ({ item: t, frame: mirror(t.frame, floor.y), whole: t.device })) : m.things.map((t) => ({ item: t, frame: t.frame, whole: t.device }));
  for (const piece of paintOrder(p.cam, seen)) {
    const t = piece.item;
    if (t.slab) {
      const s = floor ? { ...t.slab, front: mirror(t.slab.front, floor.y) } : t.slab;
      drawSides(p.T, p.cam, s, lights, t.opacity, floor);
      if (dot(sub(p.cam.pos, s.front.o), s.front.n) < 0) continue; // Seen from behind: the body hides its front.
    }
    for (const face of t.faces) paintFace(p, t, face, piece.cuts, t.frame, lights, shadows.get(t) ?? null);
  }
}

export function drawScene3D(ctx: Ctx2D, clip: Scene3DClip, clipFrame: number, env: Env): void {
  const [bw, bh] = clip.box, base = currentMatrix(ctx), pace = paces.get(env.host), started = pace ? clock() : 0, res = pace ? STEPS[pace.step] : 1;
  const k = matScale(base) * res, W = Math.max(1, Math.round(bw * k)), H = Math.max(1, Math.round(bh * k));
  if (W * H > 40e6) { warn(env, 'The 3D scene is larger than CUT can draw at once. Lower the export size.'); return; }
  const local = new Map<string, Texture>(), blocks: number[] = [], take = (bytes: number) => { const at = alloc(bytes); blocks.push(at); return at; };
  try { scene(() => {
    const x = kernel(), T: Target = { w: W, h: H, at: take(W * H * 4) };
    paint(clip, clipFrame, env, T, local, take, pace ? res : null);
    if (!clip.background || parseColour(clip.background)[3] < 1) x.unmultiply(T.at, W * H);
    const img = env.cache.value(`scene|${W}|${H}`, () => env.cache.measure().createImageData(W, H)), s = env.cache.scratch(W, H);
    img.data.set(x.bytes.subarray(T.at, T.at + W * H * 4));
    context(s).putImageData(img, 0, 0);
    ctx.save();
    if (res === 1 && isAxisAligned(base) && base[0] > 0 && base[3] > 0 && Math.abs(base[4] - Math.round(base[4])) < 1e-3 && Math.abs(base[5] - Math.round(base[5])) < 1e-3) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(asImage(s), Math.round(base[4]), Math.round(base[5])); }
    else { setMatrix(ctx, base); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'low'; ctx.drawImage(asImage(s), 0, 0, bw, bh); }
    ctx.restore();
    env.cache.release(s);
  }); } finally {
    blocks.forEach(release);
    for (const t of local.values()) t.blocks.forEach(release);
  }
  if (pace) {
    const ms = clock() - started;
    if (ms > pace.budget * 1.15 && pace.step < STEPS.length - 1) { pace.step++; pace.spare = 0; }
    else if (ms < pace.budget * 0.4 && pace.step > 0) { if (++pace.spare > 8) { pace.step--; pace.spare = 0; } } else pace.spare = 0;
  }
}

/** `quick` is the resolution of a preview, or null for full quality. */
function paint(clip: Scene3DClip, f: number, env: Env, T: Target, local: Map<string, Texture>, take: (bytes: number) => number, quick: number | null): void {
  const { w: W, h: H } = T, lights = readLights(clip.lights), now = moment(env, clip, f, W, H, local);
  const room = { background: clip.background ?? null, floor: clip.floor ? { y: clip.floor.y, reflect: clip.floor.reflect, fade: clip.floor.fade, color: clip.floor.color ?? null } : null };

  const casting = now.things.filter((t) => t.casts && t.opacity > 0.01).map((t) => { const caster = casterOf(env, t); return { caster, key: `${frameKey(caster.frame)},${t.r},${t.opacity.toFixed(2)},${t.outline?.key.length ?? 0}` }; });
  const shadows = new Map<Thing, ShadowMap | null>();
  for (const t of now.things) if (t.lit) shadows.set(t, shadeOn(t.frame, casting.filter((c) => c.caster.group !== t.group), lights, quick ? 110 : 230, false));
  const ground = room.floor ? floorFrame(room.floor.y, casting.map((c) => c.caster.frame), lights.key?.pos ?? null) : null;
  const floorShade = ground ? shadeOn(ground, casting, lights, quick ? 120 : 260, true) : null;

  // The room and mirror images are soft; they are drawn once, for the middle of the exposure.
  drawRoom(T, now.cam, room, lights, floorShade);
  const c = now.cam;
  if (room.floor && room.floor.reflect > 0 && c.pos[1] > room.floor.y) {
    const hw = (W + 1) >> 1, hh = (H + 1) >> 1, half: Target = { w: hw, h: hh, at: take(hw * hh * 4) }, x = kernel();
    x.words.fill(0, half.at / 4, half.at / 4 + hw * hh);
    paintThings({ cam: { ...c, f: c.f / 2, cx: c.cx / 2, cy: c.cy / 2, blur: c.blur / 2 }, T: half, probes: 2, floor: { y: room.floor.y, fade: Math.max(1, room.floor.fade), soft: 1.6 * (H / 1080) } }, now, lights, new Map());
    x.soften(half.at, hw, hh, take(hw * 8 + 96));
    // Polished floors reflect more the lower you look at them.
    x.overlay(half.at, hw, hh, T.at, W, H, Math.round(256 * room.floor.reflect * (0.45 + 0.55 * (1 - Math.abs(c.fwd[1])) ** 2)));
  }

  const mb = clip.camera.motionBlur, open = mb && mb.samples > 1 && !quick ? mb.shutter : 0, moved = open > 0 ? travel(env, clip, f - open / 2, f + open / 2, W, H) : 0;
  // Steps of about a pixel and a half; fewer would show as doubled edges.
  const n = moved > 1.2 ? clamp(Math.ceil(moved / 1.5), Math.min(4, mb!.samples), mb!.samples) : 1;
  if (n > 1) expose(env, clip, f, open, n, T, lights, shadows, now, local, take);
  else paintThings({ cam: c, T, probes: quick ? (quick < 0.6 ? 1 : 2) : 4, floor: null }, now, lights, shadows);
}

/** Averages `n` pictures taken while the shutter is open, by light rather than by pixel value, as film does. */
function expose(env: Env, clip: Scene3DClip, f: number, open: number, n: number, T: Target, lights: Lights, shadows: Map<Thing, ShadowMap | null>, now: Moment, local: Map<string, Texture>, take: (bytes: number) => number): void {
  // Shadows are worked out once; within one exposure they hardly move.
  const x = kernel(), lit = now.things.map((t) => shadows.get(t) ?? null), square = clip.background ? 1 : 0;
  const moments = Array.from({ length: n }, (_, i) => {
    const t0 = f + ((i + 0.5) / n - 0.5) * open, m = moment({ ...env, frame: env.frame - f + t0, sub: env.sub + t0 - f }, clip, t0, T.w, T.h, local);
    // Small shifts within a pixel turn the separate pictures into edge smoothing as well.
    m.cam.cx += ((i * 0.618034) % 1) - 0.5; m.cam.cy += ((i * 0.381966 + 0.25) % 1) - 0.5;
    return m;
  });
  // Only rows that something reaches need more than one picture.
  const [y0, y1] = rowsOf(moments, T.h), size = T.w * (y1 - y0), rows: Target = { ...T };
  if (size <= 0) return;
  const from = T.at / 4 + T.w * y0, room = take(size * 4), sum = take(size * 16 + 32);
  x.words.copyWithin(room / 4, from, from + size);
  x.words.fill(0, sum / 4, sum / 4 + size * 4 + 8);
  moments.forEach((m, i) => {
    if (i) x.words.copyWithin(from, room / 4, room / 4 + size);
    paintThings({ cam: m.cam, T: rows, probes: n >= 6 ? 1 : 2, floor: null }, m, lights, new Map(m.things.map((t, j) => [t, m.things.length === lit.length ? lit[j] : null])));
    x.expose(from * 4, size, sum, square);
  });
  x.develop(sum, size, n, from * 4, square);
}
function rowsOf(moments: Moment[], h: number): [number, number] {
  let lo = h, hi = 0;
  for (const m of moments) for (const t of m.things) for (const fr of [t.frame, ...(t.slab ? [inset(t.frame, 0, 0, t.frame.w, t.frame.h, -t.slab.thick)] : []), ...t.faces.map((q) => q.frame)]) for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
    const s = toScreen(m.cam, at3(fr, fr.w * a, fr.h * b));
    if (s[2] < 4) return [0, h];
    const soft = 4 + m.cam.blur * Math.abs(1 - m.cam.focus / s[2]) * 2;
    lo = Math.min(lo, s[1] - soft); hi = Math.max(hi, s[1] + soft);
  }
  return [Math.max(0, Math.floor(lo)), Math.min(h, Math.ceil(hi))];
}
