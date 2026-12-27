import type { AnimContext, Capture, ImageClip, Rect, VideoClip } from '@cut/core';
import { asImage, context, drawHeld } from './cache.ts';
import { halve } from './blur.ts';
import { clamp, currentMatrix, matScale, val } from './geometry.ts';
import { videoSecond } from './requests.ts';
import type { Ctx2D, Env, FrameRequest } from './types.ts';

export interface Picture { source: CanvasImageSource; width: number; height: number; /** Set when the pixels never change for this key, so smaller copies can be kept. */ stable: string | null; /** Known to have no transparency. */ opaque: boolean }

export function sizeOf(s: CanvasImageSource): { width: number; height: number } {
  const i = s as { naturalWidth?: number; naturalHeight?: number; videoWidth?: number; videoHeight?: number; displayWidth?: number; displayHeight?: number; width?: number; height?: number };
  const width = i.naturalWidth || i.videoWidth || i.displayWidth || Number(i.width) || 0;
  const height = i.naturalHeight || i.videoHeight || i.displayHeight || Number(i.height) || 0;
  return { width, height };
}

/** Asks the host for a picture; reports it once when it is not there. */
export function fetchPicture(env: Env, r: FrameRequest): Picture | null {
  const source = env.host.image(r);
  const size = source ? sizeOf(source) : { width: 0, height: 0 };
  if (!source || !size.width || !size.height) {
    if (!env.report.missing.some((m) => JSON.stringify(m) === JSON.stringify(r))) env.report.missing.push(r);
    return null;
  }
  return { source, ...size, stable: stableKey(env, r), opaque: r.type === 'capture' || (r.type === 'image' && env.p.assets[r.assetId]?.image?.alpha === false) };
}
function stableKey(env: Env, r: FrameRequest): string | null {
  const { assets, captures } = env.p;
  switch (r.type) {
    case 'video': return null;
    case 'image': { const f = assets[r.assetId]?.file; return `i|${r.assetId}|${f?.hash ?? f?.mtimeMs ?? f?.path ?? ''}`; }
    case 'capture': return `c|${r.captureId}|${captures[r.captureId]?.frames[r.frame]?.hash ?? r.frame}`;
    case 'layer': return `l|${r.captureId}|${r.layerId}|${captures[r.captureId]?.fingerprint.dom ?? ''}`;
  }
}

/**
 * Draws `src` (source pixels) into `dst` (local units). Shrinking a lot goes through exact halvings first, because a
 * single bilinear step skips pixels and makes fine interface text shimmer.
 */
export function drawPicture(ctx: Ctx2D, env: Env, pic: Picture, src: Rect, dst: Rect): void {
  if (src[2] <= 0 || src[3] <= 0 || dst[2] <= 0 || dst[3] <= 0) return;
  // Holding a see-through picture could round its edges differently from one frame to the next.
  if (pic.stable && pic.opaque && !env.moving) drawHeld(ctx, env.cache, `${pic.stable}|${src.join(',')}`, dst, (c) => sample(c, env, pic, src, dst));
  else sample(ctx, env, pic, src, dst);
}
function sample(ctx: Ctx2D, env: Env, pic: Picture, src: Rect, dst: Rect): void {
  const k = matScale(currentMatrix(ctx));
  const shrink = Math.min(src[2] / (dst[2] * k), src[3] / (dst[3] * k));
  const levels = shrink > 1.75 ? Math.min(5, Math.max(1, Math.floor(Math.log2(shrink) + 0.2))) : 0;
  let source = pic.source, [x, y, w, h] = src, temp = null;
  if (levels) {
    const q = 2 ** levels;
    if (pic.stable) {
      const m = env.cache.bitmap(`mip|${pic.stable}|${levels}`, () => {
        const s = halve(env.cache, pic.source, pic.width, pic.height, levels), keep = env.cache.create(s.width, s.height);
        context(keep).drawImage(asImage(s), 0, 0);
        env.cache.release(s);
        return { surface: keep, ox: 0, oy: 0, density: q };
      });
      source = asImage(m.surface);
    } else { temp = halve(env.cache, pic.source, pic.width, pic.height, levels); source = asImage(temp); }
    x /= q; y /= q; w /= q; h /= q;
  }
  ctx.imageSmoothingEnabled = true;
  // Enlarging benefits from a smoother filter; between 1× and 2× reduction plain bilinear is exact enough and fast.
  ctx.imageSmoothingQuality = shrink < 0.5 ? 'high' : 'low';
  ctx.drawImage(source, x, y, w, h, dst[0], dst[1], dst[2], dst[3]);
  if (temp) env.cache.release(temp);
}

/** Source rectangle and destination rectangle for a picture inside a box. Never stretches: the crop is adjusted to the box shape. */
export function fitPicture(iw: number, ih: number, bw: number, bh: number, fit: 'cover' | 'contain', crop?: Rect): { src: Rect; dst: Rect } {
  let [x, y, w, h]: Rect = [0, 0, iw, ih];
  if (crop) {
    w = clamp(crop[2], 0.01, 1) * iw; h = clamp(crop[3], 0.01, 1) * ih;
    x = clamp(crop[0] * iw, 0, iw - w); y = clamp(crop[1] * ih, 0, ih - h);
  }
  const box = bw / bh, pic = w / h;
  if (fit === 'contain') {
    const dw = pic > box ? bw : bh * pic, dh = pic > box ? bw / pic : bh;
    return { src: [x, y, w, h], dst: [(bw - dw) / 2, (bh - dh) / 2, dw, dh] };
  }
  if (pic > box) { const nw = h * box; x += (w - nw) / 2; w = nw; } else { const nh = w / box; y += (h - nh) / 2; h = nh; }
  return { src: [x, y, w, h], dst: [0, 0, bw, bh] };
}

/**
 * The whole frame a clip-relative time belongs to, which is what `collectRequests` announced. Exporting at another frame rate also
 * draws moments between two frames; those belong to the frame before. The tolerance is for rounding in `f - sub`.
 */
export const wholeFrame = (env: Env, f: number): number => Math.floor(f - env.sub + 1e-7);

export function drawMedia(ctx: Ctx2D, env: Env, c: VideoClip | ImageClip, f: number, a: AnimContext): void {
  const still = c.kind === 'image' || env.p.assets[c.assetId]?.kind === 'image';
  const pic = fetchPicture(env, still ? { type: 'image', assetId: c.assetId } : { type: 'video', assetId: c.assetId, sec: videoSecond(env.p, c as VideoClip, wholeFrame(env, f), env.seq.fps) });
  if (!pic) return;
  const crop = c.crop ? val(env, c.crop, f, a, [0, 0, 1, 1] as Rect) : undefined;
  const { src, dst } = fitPicture(pic.width, pic.height, c.box[0], c.box[1], c.fit, crop);
  drawPicture(ctx, env, pic, src, dst);
}

export const captureScale = (cap: Capture, pic: Picture): number => pic.width / cap.viewport.width || cap.viewport.dpr;
