import { at as valueAt, clipEnd, fpsNumber, isAnimated, type AnimContext, type CaptionClip, type Clip, type Project, type Rect, type Sequence, type Track, type Vec3, type VisualClip } from '@cut/core';
import { asImage, cacheFor, context } from './cache.ts';
import { drawCaption, captionRect } from './captions.ts';
import { captureInsets, drawCapture } from './capture.ts';
import { applyEffect, applyGraph, COMPOSITE, effectMargin, graphEffects, multiplyAlpha, readParams, shakeMatrix, type Layer } from './effects.ts';
import { apply, clamp, currentMatrix, inflate, intersect, invert, isAxisAligned, mapRect, matScale, mul, place, scaling, setMatrix, translate, union, val, visibleRect, type Mat, type Placement } from './geometry.ts';
import { clipToMask, isHardMask, maskLayer } from './masks.ts';
import { drawMedia } from './media.ts';
import { drawParticles } from './particles.ts';
import { drawScene3D } from './scene3d.ts';
import { drawShape } from './shapes.ts';
import { drawText, textLayout } from './text.ts';
import { drawTexture } from './textures.ts';
import { combine, compositeTransition, effectuate, isSolid, isVisual, needsSurface, NEUTRAL, phasesAt } from './transitions.ts';
import type { Ctx2D, Env, RenderHost, RenderOptions, RenderReport, Surface } from './types.ts';
import { warn } from './types.ts';
import { fromAffine, mul3, tiltMatrix, warp } from './warp.ts';

const MAX_LAYER = 4096;

function animContext(env: Env, c: Clip): AnimContext {
  let seed = env.p.seed;
  for (let i = 0; i < c.id.length; i++) seed = (Math.imul(seed, 31) + c.id.charCodeAt(i)) | 0;
  return { fps: env.fps, duration: c.duration, seed };
}

/** Size of the clip's own box, which its anchor and transform refer to. */
export function boxSize(env: Env, c: VisualClip): [number, number] {
  if (c.kind !== 'text') return c.box;
  const l = textLayout(env, c);
  return [l.w, l.h];
}

/** Everything a clip may paint, in its own units; larger than the box for shadows, frames and thick lines. */
function paintRect(c: VisualClip, w: number, h: number, visible: Rect): Rect {
  const box: Rect = [0, 0, w, h];
  switch (c.kind) {
    case 'text': {
      const s = c.style, sh = s.shadow ? s.shadow.blur * 1.6 + Math.max(Math.abs(s.shadow.x), Math.abs(s.shadow.y)) : 0;
      return inflate(box, s.size * 0.8 + sh + (s.stroke?.width ?? 0) + Math.max(s.box?.padX ?? 0, s.box?.padY ?? 0));
    }
    case 'capture': { const i = captureInsets(c), sh = c.device === 'none' ? 0 : (Math.min(w, h) / 1080) * 230; return inflate(box, i.left + sh, i.top + sh, i.right + sh, i.bottom + sh); }
    case 'shape': return inflate(box, (c.stroke?.width ?? 0) * 3 + 2);
    case 'particles': return visible;
    default: return box;
  }
}

/** Several overlapping draws: fading them one by one would let the lower parts show through. */
const isGroup = (c: VisualClip): boolean => !(c.kind === 'video' || c.kind === 'image' || c.kind === 'particles' || (c.kind === 'texture' && c.texture === 'solid') || (c.kind === 'shape' && !(c.fill && c.stroke)));

function drawContent(ctx: Ctx2D, env: Env, c: VisualClip, f: number, a: AnimContext): void {
  switch (c.kind) {
    case 'video': case 'image': drawMedia(ctx, env, c, f, a); break;
    case 'capture': drawCapture(ctx, env, c, f, a); break;
    case 'text': drawText(ctx, env, c, f); break;
    case 'shape': drawShape(ctx, env, c, f, a); break;
    case 'texture': drawTexture(ctx, env, c, f, a); break;
    case 'particles': drawParticles(ctx, env, c, f); break;
    case 'scene3d': drawScene3D(ctx, c, f, env); break;
    case 'sequence': env.nested(ctx, c.sequenceId, c.sourceIn + f, c.box[0], c.box[1]); break;
    case 'adjustment': break;
  }
}

/** A surface aligned to the device pixels it will land on, so an effect that changes nothing costs no sharpness. */
function openLayer(ctx: Ctx2D, env: Env, m: Mat, wanted: Rect, box: Rect, solid: boolean, margin: number): Layer | null {
  const visible = visibleRect(ctx, m), area = intersect(wanted, inflate(visible, margin));
  if (!area) return null;
  let k = matScale(m);
  k = Math.min(k, MAX_LAYER / area[2], MAX_LAYER / area[3]);
  if (!(k > 0)) return null;
  const e = isAxisAligned(m) ? m[4] : 0, y = isAxisAligned(m) ? m[5] : 0;
  // The tolerance keeps rounding noise such as 108.00000000000001 from adding an empty row or column.
  const x0 = (Math.floor(area[0] * k + e + 1e-4) - e) / k, y0 = (Math.floor(area[1] * k + y + 1e-4) - y) / k;
  const W = Math.max(1, Math.ceil((area[0] + area[2] - x0) * k - 1e-4)), H = Math.max(1, Math.ceil((area[1] + area[3] - y0) * k - 1e-4));
  const surface = env.cache.scratch(W, H);
  context(surface).setTransform(k, 0, 0, k, -x0 * k, -y0 * k);
  return { surface, rect: [x0, y0, W / k, H / k], k, box, solid };
}
function drawLayer(ctx: Ctx2D, m: Mat, l: Layer): void {
  ctx.save();
  if (isAxisAligned(m) && Math.abs(m[0] - l.k) < 1e-9 && Math.abs(m[3] - l.k) < 1e-9) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(asImage(l.surface), Math.round(l.rect[0] * l.k + m[4]), Math.round(l.rect[1] * l.k + m[5])); }
  else { setMatrix(ctx, m); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'low'; ctx.drawImage(asImage(l.surface), ...l.rect); }
  ctx.restore();
}

/** The clip with its transform, mask and effects, but without transitions or motion blur. */
function drawBody(ctx: Ctx2D, env: Env, c: VisualClip, f: number, a: AnimContext, fadeBy: number): void {
  const [w, h] = boxSize(env, c), box: Rect = [0, 0, w, h], at = place(env, c.transform, w, h, f, a);
  const opacity = at.opacity * fadeBy;
  if (opacity <= 0.002) return;
  const effects = c.effects.filter((e) => e.enabled), hard = c.mask && c.mask.type !== 'clip' ? isHardMask(env, c.mask, f, a) : false;
  let m = mul(currentMatrix(ctx), at.matrix);
  const layered = c.graph ? [] : effects.filter((e) => {
    if (e.type === 'shake') { m = mul(m, shakeMatrix(readParams(env, 'shake', e.params, f, a), box, f / env.fps, a.seed ?? 1)); return false; }
    // Blur from movement is made by drawMoving; only a fixed smear is a layer effect.
    return e.type !== 'motion-blur' || readParams(env, 'motion-blur', e.params, f, a).num('length') > 0;
  });
  const blend = COMPOSITE[c.blend], inner: Env = at.animated || at.tilt ? { ...env, moving: true } : env;
  const softMask = c.mask && c.mask.type !== 'clip' && !hard;
  const needsLayer = c.kind === 'adjustment' || layered.length > 0 || c.graph || at.tilt || softMask || ((opacity < 0.999 || c.blend !== 'normal') && isGroup(c));

  ctx.save();
  if (!needsLayer) {
    setMatrix(ctx, m);
    ctx.globalAlpha *= opacity;
    ctx.globalCompositeOperation = blend;
    if (hard) clipToMask(ctx, env, c.mask!, w, h, f, a);
    drawContent(ctx, inner, c, f, a);
    ctx.restore();
    return;
  }

  const active = c.graph ? graphEffects(c.graph) : layered, margin = effectMargin(env, active, f, a), solid = isSolid(c) && !(c.kind === 'capture' && c.device !== 'none') && !(c.kind !== 'capture' && c.kind !== 'sequence' && 'fit' in c && c.fit === 'contain');
  // A full-bleed picture gets a layer exactly as large as itself, so effects can continue its edges.
  const wanted = solid ? box : inflate(paintRect(c, w, h, visibleRect(ctx, m)), margin);
  let l = at.tilt ? openLayer(ctx, env, m, wanted, box, solid, 1e6) : openLayer(ctx, env, m, wanted, box, solid, margin + 2);
  if (!l) { ctx.restore(); return; }
  const lc = context(l.surface);
  if (c.kind === 'adjustment') {
    const back = invert(m);
    if (back) { lc.save(); lc.transform(...back); lc.drawImage((env.under ?? ctx).canvas, 0, 0); lc.restore(); }
  } else {
    lc.save();
    if (hard) clipToMask(lc, env, c.mask!, w, h, f, a);
    drawContent(lc, inner, c, f, a);
    lc.restore();
    if (softMask) maskLayer(env, l, c.mask!, f, a);
  }
  if (c.graph) l = applyGraph(env, l, c.graph, f, a); else for (const e of layered) applyEffect(env, l, e, f, a);
  if (c.kind === 'adjustment' && c.mask && c.mask.type !== 'clip') maskLayer(env, l, c.mask, f, a);
  ctx.globalAlpha *= opacity;
  ctx.globalCompositeOperation = blend;
  if (at.tilt) {
    const [ax, ay] = [c.transform.anchor[0] * w, c.transform.anchor[1] * h];
    const px: Mat = [1 / l.k, 0, 0, 1 / l.k, l.rect[0], l.rect[1]];
    warp(ctx, env, l.surface, mul3(fromAffine(m), mul3(tiltMatrix(at.tilt.rotX, at.tilt.rotY, at.tilt.perspective, ax, ay), fromAffine(px))));
  } else drawLayer(ctx, m, l);
  env.cache.release(l.surface);
  ctx.restore();
}

/** Farthest any corner of the clip (or its camera) moves between two moments, in device pixels. */
function travel(env: Env, base: Mat, c: VisualClip, f0: number, f1: number, a: AnimContext): number {
  const [w, h] = boxSize(env, c), p = place(env, c.transform, w, h, f0, a), q = place(env, c.transform, w, h, f1, a);
  let d = 0;
  for (const [x, y] of [[0, 0], [w, 0], [w, h], [0, h]]) { const u = apply(mul(base, p.matrix), x, y), v = apply(mul(base, q.matrix), x, y); d = Math.max(d, Math.hypot(u[0] - v[0], u[1] - v[1])); }
  if (c.kind === 'capture' && isAnimated(c.view)) {
    const u = val(env, c.view, f0, a, [0, 0, 1] as Vec3), v = val(env, c.view, f1, a, [0, 0, 1] as Vec3), s = (w / u[2]) * matScale(base);
    d = Math.max(d, Math.hypot(u[0] - v[0], u[1] - v[1]) * s, Math.abs(w / u[2] - w / v[2]) * u[2] * 0.5 * matScale(base));
  }
  if (c.kind === 'text') { const n = (c.animIn?.frames ?? 0) + 20; if ((c.animIn && f0 < n) || (c.animOut && f0 > c.duration - c.animOut.frames - 20)) d = Math.max(d, 8); }
  return d;
}

/** Real motion blur: the clip is drawn at several moments while the shutter is open and averaged. */
function drawMoving(ctx: Ctx2D, env: Env, c: VisualClip, f: number, a: AnimContext, fadeBy: number): void {
  const e = c.graph ? undefined : c.effects.find((x) => x.enabled && x.type === 'motion-blur');
  const p = e && readParams(env, 'motion-blur', e.params, f, a), open = p ? p.num('shutter') / 360 : 0;
  const base = currentMatrix(ctx), d = open > 0 && c.kind !== 'adjustment' ? travel(env, base, c, f - open / 2, f + open / 2, a) : 0;
  const n = p && d > 0.75 ? 2 ** Math.min(4, Math.ceil(Math.log2(clamp(d / 1.5, 2, p.num('samples'))))) : 1;
  if (n === 1) { drawBody(ctx, env, c, f, a, fadeBy); return; }
  const W = ctx.canvas.width, H = ctx.canvas.height, moving = { ...env, moving: true };
  // Averaging in pairs keeps 8-bit rounding error to a level or two, however many samples there are.
  const average = (from: number, count: number): Surface => {
    if (count === 1) {
      const s = env.cache.scratch(W, H), c2 = context(s);
      setMatrix(c2, base);
      const shift = ((from + 0.5) / n - 0.5) * open;
      drawBody(c2, { ...moving, frame: env.frame + shift, sub: env.sub + shift }, { ...c, blend: 'normal' } as VisualClip, f + shift, a, 1);
      return s;
    }
    const x = average(from, count / 2), y = average(from + count / 2, count / 2), out = env.cache.scratch(W, H), o = context(out);
    o.globalAlpha = 0.5; o.drawImage(asImage(x), 0, 0); o.globalCompositeOperation = 'lighter'; o.drawImage(asImage(y), 0, 0);
    env.cache.release(x, y);
    return out;
  };
  const s = average(0, n);
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha *= fadeBy; ctx.globalCompositeOperation = COMPOSITE[c.blend]; ctx.drawImage(asImage(s), 0, 0); ctx.restore();
  env.cache.release(s);
}

/** True when the clip hides the whole canvas, so its transition may mirror its edges. */
function coversFrame(ctx: Ctx2D, env: Env, base: Mat, c: VisualClip, at: Placement): boolean {
  if (!isSolid(c) || at.tilt || !isAxisAligned(at.matrix) || !isAxisAligned(base) || (c.kind === 'capture' && c.device !== 'none')) return false;
  const [w, h] = boxSize(env, c), r = mapRect(mul(base, at.matrix), [0, 0, w, h]);
  return r[0] <= 0.5 && r[1] <= 0.5 && r[0] + r[2] >= ctx.canvas.width - 0.5 && r[1] + r[3] >= ctx.canvas.height - 0.5;
}

/** Where a picture sits when it does not fill the sequence, in sequence pixels. Null when it fills it, is tilted, or has no edges of its own. */
function frameOf(env: Env, c: VisualClip): Rect | null {
  if (!isSolid(c) || c.kind === 'adjustment' || (c.kind === 'capture' && c.device !== 'none')) return null;
  const [w, h] = boxSize(env, c), at = place(env, c.transform, w, h, env.frame - c.start, animContext(env, c));
  if (at.tilt || !isAxisAligned(at.matrix)) return null;
  const r = mapRect(at.matrix, [0, 0, w, h]);
  return r[0] <= 0.5 && r[1] <= 0.5 && r[0] + r[2] >= env.seq.width - 0.5 && r[1] + r[3] >= env.seq.height - 0.5 ? null : r;
}
/** Corner radius of a framed picture, wherever its kind keeps it. */
function cornerOf(env: Env, c: VisualClip, f: number, a: AnimContext): number {
  if (c.kind === 'capture') return Math.max(0, valueAt(c.radius, f, a));
  const e = c.effects.find((x) => x.type === 'rounded' && x.enabled);
  return e ? Math.max(0, readParams(env, 'rounded', e.params, f, a).num('radius')) : 0;
}
/** Transitions that move the picture. Inside a frame they must stay inside it. */
const TRAVELS = new Set(['zoom', 'whip', 'slide', 'match']);

function drawClip(ctx: Ctx2D, env: Env, track: Track, c: VisualClip): void {
  const f = env.frame - c.start, a = animContext(env, c), { width: W, height: H } = env.seq;
  let phases = phasesAt(track, c, env.frame - env.sub);
  const travels = phases.some((p) => TRAVELS.has(p.t.type)), frame = travels ? frameOf(env, c) : null;
  if (frame) {
    const now = env.frame - env.sub, other = track.clips.find((o): o is VisualClip => o.id !== c.id && o.enabled && isVisual(o) && now >= o.start && now < clipEnd(o));
    const theirs = other && phases.some((p) => p.paired) ? frameOf(env, other) : frame;
    const same = theirs && theirs.every((v, i) => Math.abs(v - frame[i]) <= 0.02 * Math.max(W, H));
    // Two differently shaped frames cannot share one move without spilling over the page, so the edit is a plain cut.
    if (!same) { if (phases.some((p) => p.side === 'out')) return; phases = []; }
  }
  // An adjustment has no picture of its own to move, so every transition fades its strength.
  const x = phases.length ? combine(phases.map((p) => effectuate(c.kind === 'adjustment' ? { ...p, t: { ...p.t, type: 'dissolve' }, paired: false } : p, frame?.[2] ?? W, frame?.[3] ?? H, isSolid(c)))) : NEUTRAL;
  if (x.opacity <= 0.002) return;
  const centreX = frame ? frame[0] + frame[2] / 2 : W / 2, centreY = frame ? frame[1] + frame[3] / 2 : H / 2;
  const matte = c.mask?.type === 'clip' ? c.mask : null;
  const base = currentMatrix(ctx), k = matScale(base);

  ctx.save();
  if (x.wipe) {
    const { dir, from, to } = x.wipe, horizontal = dir === 'left' || dir === 'right', L = horizontal ? W : H;
    // `from`–`to` is measured along the direction the edge travels.
    const s0 = dir === 'right' || dir === 'down' ? from * L : (1 - to) * L, s1 = dir === 'right' || dir === 'down' ? to * L : (1 - from) * L;
    if (x.wipe.edge) { const t = 0.012 * Math.min(W, H), e = dir === 'right' || dir === 'down' ? (from > 0 ? s0 - t : s1) : from > 0 ? s1 : s0 - t; ctx.fillStyle = x.wipe.edge; if (horizontal) ctx.fillRect(e, 0, t, H); else ctx.fillRect(0, e, W, t); }
    ctx.beginPath(); if (horizontal) ctx.rect(s0, 0, s1 - s0, H); else ctx.rect(0, s0, W, s1 - s0); ctx.clip();
  }
  if (frame && phases.length) {
    const r = cornerOf(env, c, f, a);
    ctx.beginPath(); ctx.roundRect(frame[0], frame[1], frame[2], frame[3], r); ctx.clip();
  }
  if (!matte && !needsSurface(x)) {
    if (x.dx || x.dy || x.scale !== 1) ctx.transform(...mul(translate(centreX + x.dx, centreY + x.dy), mul(scaling(x.scale), translate(-centreX, -centreY))));
    drawMoving(ctx, phases.length ? { ...env, moving: true } : env, c, f, a, x.opacity);
    ctx.restore();
    return;
  }

  const s = env.cache.scratch(ctx.canvas.width, ctx.canvas.height), sc = context(s);
  setMatrix(sc, base);
  drawMoving(sc, { ...env, moving: env.moving || phases.length > 0, under: ctx }, { ...c, blend: 'normal' } as VisualClip, f, a, 1);
  if (matte) applyMatte(env, s, base, c, matte.clipId, matte.channel, matte.invert);
  ctx.globalAlpha *= x.opacity;
  ctx.globalCompositeOperation = COMPOSITE[c.blend];
  const [w, h] = boxSize(env, c);
  compositeTransition(ctx, env, s, x, k, apply(base, centreX, centreY), coversFrame(ctx, env, base, c, place(env, c.transform, w, h, f, a)));
  env.cache.release(s);
  ctx.restore();
}

/** Keeps a drawn clip only where another clip of the same sequence is solid (or bright). */
function applyMatte(env: Env, s: Surface, base: Mat, c: VisualClip, clipId: string | undefined, channel: 'alpha' | 'luma', invertIt: boolean): void {
  let source: VisualClip | null = null;
  for (const t of env.seq.tracks) for (const x of t.clips) if (x.id === clipId && isVisual(x)) source = x;
  if (!source) { warn(env, `The matte for “${c.name || c.kind}” uses a clip that is not on this timeline, so the clip is shown unmasked.`); return; }
  if (source.id === c.id) { warn(env, `“${c.name || c.kind}” is set to mask itself, so the mask was ignored.`); return; }
  const m = env.cache.scratch(s.width, s.height);
  const now = env.frame - env.sub, on = now >= source.start && now < clipEnd(source);
  if (on) {
    const mc = context(m);
    setMatrix(mc, base);
    // A matte's own clip matte is not followed: two clips masking each other would never end.
    drawMoving(mc, env, { ...source, mask: source.mask?.type === 'clip' ? undefined : source.mask, blend: 'normal' } as VisualClip, env.frame - source.start, animContext(env, source), 1);
  }
  const like = { rect: [0, 0, s.width, s.height] as Rect, k: 1, box: [0, 0, s.width, s.height] as Rect, solid: false };
  multiplyAlpha({ surface: s, ...like }, { surface: m, ...like }, channel, invertIt);
  env.cache.release(m);
}

function drawSequence(ctx: Ctx2D, env: Env): void {
  const { seq } = env, frame = env.frame - env.sub;
  for (const track of seq.tracks) {
    if (track.hidden || track.kind === 'audio') continue;
    if (track.kind === 'caption') {
      if (env.captions === 'none' || (env.captions === 'burned' && !track.burnIn)) continue;
      for (const c of track.clips) if (c.kind === 'caption' && c.enabled && frame >= c.start && frame < clipEnd(c)) drawCaption(ctx, env, track, c, env.frame - c.start);
      continue;
    }
    for (const c of track.clips) {
      if (!isVisual(c) || !c.enabled || frame < c.start || frame >= clipEnd(c)) continue;
      // With captions only, nested sequences are still entered because they can hold captions of their own.
      if (env.captions === 'only' && c.kind !== 'sequence') continue;
      drawClip(ctx, env, track, c);
    }
  }
}

const isClear = (color: string): boolean => color === 'transparent' || color === 'none' || /^#(...0|......00)$/i.test(color);

function nested(env: Env, ctx: Ctx2D, id: string, frame: number, w: number, h: number): void {
  const seq = env.p.sequences[id];
  if (!seq) { warn(env, 'A nested sequence is missing from the project, so that part is empty.'); return; }
  if (env.depth >= 8) { warn(env, 'Sequences are nested too deeply, or contain themselves. The innermost ones are not drawn.'); return; }
  if (frame - env.sub < 0 || frame - env.sub >= seq.duration) return;
  const s = Math.min(w / seq.width, h / seq.height), ox = (w - seq.width * s) / 2, oy = (h - seq.height * s) / 2;
  const clear = isClear(seq.background), before = currentMatrix(ctx);
  const inner: Env = makeEnv(env.p, seq, frame, env.host, { captions: env.captions }, env.report, env.depth + 1);
  inner.moving = env.moving; inner.sub = env.sub;
  // An adjustment or blend must only see this sequence, not what lies under it.
  const isolate = clear && seq.tracks.some((t) => t.clips.some((c) => isVisual(c) && (c.kind === 'adjustment' || c.blend !== 'normal')));
  const target = isolate ? env.cache.scratch(ctx.canvas.width, ctx.canvas.height) : null, c = target ? context(target) : ctx;
  c.save();
  if (target) setMatrix(c, before);
  c.translate(ox, oy); c.scale(s, s);
  c.beginPath(); c.rect(0, 0, seq.width, seq.height); c.clip();
  if (!clear && env.captions !== 'only') { c.fillStyle = seq.background; c.fillRect(0, 0, seq.width, seq.height); }
  drawSequence(c, inner);
  c.restore();
  if (target) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(asImage(target), 0, 0); ctx.restore(); env.cache.release(target); }
}

function makeEnv(p: Project, seq: Sequence, frame: number, host: RenderHost, o: RenderOptions, report: RenderReport, depth = 0): Env {
  const env: Env = { p, seq, frame, sub: 0, fps: fpsNumber(seq.fps), host, cache: cacheFor(host), report, captions: o.captions ?? 'burned', moving: false, depth, nested: (ctx, id, f, w, h) => nested(env, ctx, id, f, w, h) };
  return env;
}

/**
 * Draws one finished frame. The canvas should be `sequence.width × scale` by `sequence.height × scale`; the context's
 * transform is replaced and restored. The same project, frame and pictures always give the same pixels.
 */
export function renderFrame(ctx: Ctx2D, p: Project, seqId: string, frame: number, host: RenderHost, o: RenderOptions = {}): RenderReport {
  const report: RenderReport = { missing: [], warnings: [] }, seq = p.sequences[seqId];
  if (!seq) throw new Error(`Sequence ${seqId} is missing from the project.`);
  const env = makeEnv(p, seq, frame, host, o, report), scale = o.scale ?? 1;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  if (!o.transparent && o.captions !== 'only' && !isClear(seq.background)) { ctx.fillStyle = seq.background; ctx.fillRect(0, 0, seq.width, seq.height); }
  if (frame >= 0 && frame < seq.duration) drawSequence(ctx, env);
  ctx.restore();
  return report;
}

/** Where a clip is on screen at a frame, in sequence pixels, including device frames and text boxes. Null when it is not visible then. */
export function clipBounds(p: Project, seqId: string, clipId: string, frame: number, host: RenderHost): Rect | null {
  const seq = p.sequences[seqId];
  if (!seq) return null;
  const env = makeEnv(p, seq, frame, host, {}, { missing: [], warnings: [] });
  for (const track of seq.tracks) for (const c of track.clips) {
    if (c.id !== clipId) continue;
    if (frame < c.start || frame >= clipEnd(c)) return null;
    if (c.kind === 'caption') return captionRect(env, seq, track, c as CaptionClip);
    if (!isVisual(c)) return null;
    const [w, h] = boxSize(env, c), at = place(env, c.transform, w, h, frame - c.start, animContext(env, c));
    const local = visibleBox(env, c, w, h);
    if (!at.tilt) return mapRect(at.matrix, local);
    const t = mul3(fromAffine(at.matrix), tiltMatrix(at.tilt.rotX, at.tilt.rotY, at.tilt.perspective, c.transform.anchor[0] * w, c.transform.anchor[1] * h));
    const pts = [[local[0], local[1]], [local[0] + local[2], local[1]], [local[0] + local[2], local[1] + local[3]], [local[0], local[1] + local[3]]].map(([x, y]) => { const d = t[6] * x + t[7] * y + t[8]; return [(t[0] * x + t[1] * y + t[2]) / d, (t[3] * x + t[4] * y + t[5]) / d]; });
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
  }
  return null;
}

/** The box a person would draw around the clip: tight around text, around the device for captures. */
function visibleBox(env: Env, c: VisualClip, w: number, h: number): Rect {
  if (c.kind === 'capture') { const i = captureInsets(c); return inflate([0, 0, w, h], i.left, i.top, i.right, i.bottom); }
  if (c.kind !== 'text') return [0, 0, w, h];
  const l = textLayout(env, c), b = c.style.box;
  let r: Rect | null = null;
  for (const n of l.lines) if (n.words.length) r = union(r, [n.x, n.cy - l.size * 0.52, n.width, l.size * 1.08]);
  return r ? inflate(r, b?.padX ?? 0, b?.padY ?? 0) : [0, 0, w, h];
}

