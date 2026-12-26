import { cpus } from 'node:os';
import type { Quality, Rational, RenderSettings } from '@cut/core';
import { BT709_TAGS, encoderInfo, ffmpegHas, hardwareArgs, MediaError, requireEncoder } from '@cut/media';

/** How one chunk is encoded, and how chunks become the finished file. */
export interface Format {
  container: RenderSettings['container'];
  /** Shown to the user, for example "h264_videotoolbox". */
  encoder: string;
  /** Extension of the chunk files; null when frames are written as pictures. */
  chunkExt: string | null;
  chunkArgs: string[];
  pixelFormat: 'rgba' | 'rgb0';
  audio: string[] | null;
  /** Encoders without B-frames produce packets in display order, so times can be written from the packet count alone. */
  reorders: boolean;
}

const X264: Record<Quality, { preset: string; crf: number }> = {
  draft: { preset: 'veryfast', crf: 25 }, standard: { preset: 'veryfast', crf: 18 }, high: { preset: 'fast', crf: 16 }, max: { preset: 'slow', crf: 14 },
};
const VIDEOTOOLBOX: Record<Quality, number> = { draft: 50, standard: 65, high: 75, max: 85 };
const VP9: Record<Quality, { crf: number; speed: number }> = { draft: { crf: 40, speed: 6 }, standard: { crf: 31, speed: 4 }, high: { crf: 25, speed: 3 }, max: { crf: 19, speed: 2 } };
const AAC: Record<Quality, string> = { draft: '160k', standard: '256k', high: '320k', max: '320k' };

/** Canvas pixels are full-range RGB; every delivery format except GIF and PNG is limited-range BT.709. */
const TO_YUV = (alpha: string | null, fmt: string) => ['-vf', `scale=out_color_matrix=bt709:out_range=tv:flags=bicubic+accurate_rnd+full_chroma_int,format=${alpha ?? fmt}`, ...BT709_TAGS];

export async function chooseFormat(s: RenderSettings, fps: Rational): Promise<Format> {
  const gop = String(Math.max(2, Math.ceil((fps.num / fps.den) * 4)));
  if (s.alpha && s.container === 'mp4') throw new MediaError('MP4 cannot store transparency.', { hint: 'Choose WebM, MOV (ProRes 4444) or a PNG sequence.' });
  switch (s.container) {
    case 'mp4': {
      const base = { container: s.container, chunkExt: 'mp4', pixelFormat: 'rgb0' as const, // ffmpeg's default AAC search can overshoot badly on sharp sounds, which is heard as pops; the simpler search does not.
        audio: ['-c:a', 'aac', '-aac_coder', 'fast', '-b:a', AAC[s.quality], '-ar', '48000', '-ac', '2'] };
      const hw = s.encoder === 'software' ? { hardware: null, reason: '' } : await encoderInfo();
      if (s.encoder === 'hardware' && !hw.hardware) throw new MediaError(`Hardware encoding was requested but is not available. ${hw.reason}`, { hint: 'Choose Automatic or Software.' });
      // At the highest quality the software encoder is visibly better per megabyte, so Automatic prefers it there when this ffmpeg has it.
      if (hw.hardware && (s.encoder === 'hardware' || s.quality !== 'max' || !(await ffmpegHas('encoders')).has('libx264'))) {
        return { ...base, encoder: hw.hardware, reorders: false, chunkArgs: [...hardwareArgs(VIDEOTOOLBOX[s.quality]), '-g', gop, ...TO_YUV(null, 'yuv420p')] };
      }
      await requireEncoder('libx264', 'H.264 video');
      const q = X264[s.quality];
      return { ...base, encoder: 'libx264', reorders: true, chunkArgs: ['-c:v', 'libx264', '-preset', q.preset, '-crf', String(q.crf), '-profile:v', 'high', '-bf', '2', '-g', gop, '-x264-params', 'stitchable=1:open-gop=0', ...TO_YUV(null, 'yuv420p')] };
    }
    case 'webm': {
      await requireEncoder('libvpx-vp9', 'WebM video');
      const q = VP9[s.quality], opus = (await ffmpegHas('encoders')).has('libopus');
      if (!opus) await requireEncoder('libvorbis', 'WebM sound');
      return {
        container: s.container, encoder: 'libvpx-vp9', chunkExt: 'webm', pixelFormat: s.alpha ? 'rgba' : 'rgb0', reorders: false,
        audio: opus ? ['-c:a', 'libopus', '-b:a', '160k', '-ar', '48000'] : ['-c:a', 'libvorbis', '-q:a', '6'],
        chunkArgs: ['-c:v', 'libvpx-vp9', '-crf', String(q.crf), '-b:v', '0', '-deadline', 'good', '-cpu-used', String(q.speed), '-row-mt', '1', '-g', gop, ...(s.alpha ? ['-auto-alt-ref', '0'] : []), ...TO_YUV(s.alpha ? 'yuva420p' : null, 'yuv420p')],
      };
    }
    case 'mov': {
      await requireEncoder('prores_ks', 'ProRes video');
      return {
        container: s.container, encoder: s.alpha ? 'ProRes 4444' : 'ProRes 422 HQ', chunkExt: 'mov', pixelFormat: s.alpha ? 'rgba' : 'rgb0', reorders: false, audio: ['-c:a', 'pcm_s24le', '-ar', '48000'],
        chunkArgs: ['-c:v', 'prores_ks', '-vendor', 'apl0', ...(s.alpha ? ['-profile:v', '4444', '-alpha_bits', '16'] : ['-profile:v', 'hq']), ...TO_YUV(s.alpha ? 'yuva444p10le' : null, 'yuv422p10le')],
      };
    }
    // One palette has to serve the whole GIF, so chunks are stored without loss and coloured at the end.
    case 'gif': return { container: s.container, encoder: 'gif', chunkExt: 'mkv', pixelFormat: 'rgba', reorders: false, audio: null, chunkArgs: ['-c:v', 'ffv1', '-level', '3', '-pix_fmt', s.alpha ? 'bgra' : 'bgr0'] };
    case 'png': return { container: s.container, encoder: 'png', chunkExt: null, pixelFormat: 'rgba', reorders: false, audio: null, chunkArgs: [] };
  }
}

/** Track clock in which one frame is a whole number of ticks, so no time is ever rounded. */
export function clock(fps: Rational): { timescale: number; ticks: number } {
  const k = fps.num < 1000 ? 512 : 1;
  return { timescale: fps.num * k, ticks: fps.den * k };
}

export function workerCount(): number {
  const asked = Number(process.env.CUT_RENDER_WORKERS);
  if (Number.isInteger(asked) && asked > 0) return Math.min(asked, 32);
  return Math.max(1, Math.min(4, cpus().length - 1));
}
