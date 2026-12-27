import { cpus } from 'node:os';
import { ffmpeg, ffmpegHas } from './ffmpeg.ts';
import { MediaError } from './errors.ts';

export interface EncoderInfo { hardware: string | null; reason: string }

let trial: Promise<EncoderInfo> | null = null;
/**
 * Whether the Mac's video encoder can really be used. Being listed by ffmpeg is not enough: it also has to encode
 * a picture with the settings CUT uses (it can be busy, blocked in a virtual machine, or lack constant quality on Intel).
 */
export function encoderInfo(): Promise<EncoderInfo> {
  return (trial ??= tryHardware());
}
async function tryHardware(): Promise<EncoderInfo> {
  if (process.env.CUT_ENCODER === 'software') return { hardware: null, reason: 'Hardware encoding is turned off (CUT_ENCODER=software).' };
  if (process.platform !== 'darwin') return { hardware: null, reason: 'Apple hardware encoding is only available on a Mac. CUT uses the libx264 software encoder here.' };
  if (!(await ffmpegHas('encoders')).has('h264_videotoolbox')) return { hardware: null, reason: 'This copy of ffmpeg was built without Apple hardware encoding, so CUT uses the libx264 software encoder.' };
  try {
    await ffmpeg(['-f', 'lavfi', '-i', 'color=gray:s=1080x1920:r=30', '-frames:v', '1', ...hardwareArgs(65), '-f', 'null', '-'], { signal: AbortSignal.timeout(15_000) });
    return { hardware: 'h264_videotoolbox', reason: `Apple hardware encoding works on this Mac (${cpus()[0]?.model ?? process.arch}).` };
  } catch (e) {
    return { hardware: null, reason: `Apple hardware encoding failed its test, so CUT uses the libx264 software encoder. ${(e as Error).message}` };
  }
}

/** Constant quality, 1–100, higher is better. No B-frames: chunks then join without timestamp repair. */
export function hardwareArgs(quality: number): string[] {
  return ['-c:v', 'h264_videotoolbox', '-q:v', String(quality), '-profile:v', 'high', '-bf', '0', '-allow_sw', '0', '-pix_fmt', 'yuv420p'];
}

export async function requireEncoder(name: string, what: string): Promise<void> {
  if (!(await ffmpegHas('encoders')).has(name)) throw new MediaError(`This copy of ffmpeg cannot write ${what} (it has no ${name} encoder).`, { hint: process.platform === 'darwin' ? 'Install a complete build with "brew install ffmpeg-full", or choose MP4.' : 'Install a complete ffmpeg build, or choose MP4.' });
}
