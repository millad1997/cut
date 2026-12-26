/**
 * PROVISIONAL. The perspective camera, lights, reflections, focus and depth sorting are not written yet: planes are
 * drawn flat, facing the viewer, in the order listed, scaled by nothing but their own size. The scene therefore shows
 * its content but none of its 3D look, and says so in the render report. Whoever writes the real version only has to
 * keep the exported signature; `env.nested` draws a nested sequence; `cache` surfaces, `drawPicture` and `drawPointer` are ready to reuse, and `warp.ts`
 * maps a picture onto any four corners.
 */
import { type Rect, type Scene3DClip, type Vec3 } from '@cut/core';
import { clamp, roundRectPath, val } from './geometry.ts';
import { drawPicture, fetchPicture, fitPicture, wholeFrame } from './media.ts';
import { planeRequest } from './requests.ts';
import type { Ctx2D, Env } from './types.ts';
import { warn } from './types.ts';

export function drawScene3D(ctx: Ctx2D, clip: Scene3DClip, clipFrame: number, env: Env): void {
  warn(env, 'The 3D camera is not available in this version yet; the scene is shown flat.');
  const [w, h] = clip.box, a = { fps: env.fps, duration: clip.duration, seed: env.p.seed };
  if (clip.background) { ctx.fillStyle = clip.background; ctx.fillRect(0, 0, w, h); }
  const alpha = ctx.globalAlpha;
  for (const pl of clip.planes) {
    const pos = val(env, pl.pos, clipFrame, a, [0, 0, 0] as Vec3), [pw, ph] = pl.size;
    const x = w / 2 + pos[0] - pw / 2, y = h / 2 - pos[1] - ph / 2;
    ctx.save();
    ctx.globalAlpha = alpha * clamp(val(env, pl.opacity, clipFrame, a, 1), 0, 1);
    ctx.beginPath(); roundRectPath(ctx, x, y, pw, ph, pl.radius); ctx.clip();
    if (pl.source.type === 'solid') { ctx.fillStyle = pl.source.color; ctx.fillRect(x, y, pw, ph); }
    else if (pl.source.type === 'sequence') { ctx.translate(x, y); env.nested(ctx, pl.source.sequenceId, clipFrame, pw, ph); }
    else {
      const r = planeRequest(env.p, pl.source, wholeFrame(env, clipFrame), env.seq.fps), pic = r && fetchPicture(env, r);
      if (pic) { const { src, dst } = fitPicture(pic.width, pic.height, pw, ph, 'cover'); drawPicture(ctx, env, pic, src, [dst[0] + x, dst[1] + y, dst[2], dst[3]] as Rect); }
    }
    ctx.restore();
  }
}

