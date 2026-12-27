import { stat } from 'node:fs/promises';
import type { Asset, AudioInfo, VideoInfo } from '@cut/core';
import { MediaError } from './errors.ts';
import { ffprobe } from './ffmpeg.ts';
import { heicSize, isHeic, storedAs } from './images.ts';

interface RawStream {
  index: number; codec_type?: string; codec_name?: string; width?: number; height?: number; sample_aspect_ratio?: string; pix_fmt?: string;
  r_frame_rate?: string; avg_frame_rate?: string; time_base?: string; start_time?: string; duration?: string; nb_frames?: string;
  color_range?: string; color_space?: string; color_transfer?: string; color_primaries?: string;
  channels?: number; channel_layout?: string; sample_rate?: string;
  disposition?: { default?: number; attached_pic?: number }; tags?: Record<string, string>;
  side_data_list?: { side_data_type?: string; rotation?: number }[];
}
interface RawProbe { streams?: RawStream[]; format?: { format_name?: string; duration?: string; start_time?: string; tags?: Record<string, string> } }

export interface ImageInfo { width: number; height: number; alpha: boolean }
export interface ProbeResult {
  kind: Asset['kind'];
  video?: VideoInfo;
  audio?: AudioInfo;
  image?: ImageInfo;
  /** ffmpeg's codec name for a picture, or `heic`. */
  imageCodec?: string;
  /** Things the user should know about this file, in plain words. Empty for a healthy file. */
  problems: string[];
  /** Index of the audio stream CUT uses: the one marked default, otherwise the first. */
  audioIndex?: number;
  videoIndex?: number;
  /** Rate a constant-frame-rate copy should use. */
  nominalFps?: { num: number; den: number };
  /** ffmpeg shifts every timestamp so this becomes 0. */
  containerStartSec: number;
  /** Whoever generated this file marked it as test material, so CUT never passes it off as a real recording. */
  testAsset?: boolean;
}
/** Written into the comment of generated recordings. */
/** Written as a comment into generated test recordings and everything made from them. */
export const TEST_MARK = 'cut:test-asset';

const num = (s: string | undefined): number | undefined => { const n = Number(s); return s !== undefined && Number.isFinite(n) ? n : undefined; };
function ratio(s: string | undefined): { num: number; den: number } | undefined {
  const m = /^(\d+)[:/](\d+)$/.exec(s ?? '');
  return m && Number(m[1]) > 0 && Number(m[2]) > 0 ? { num: Number(m[1]), den: Number(m[2]) } : undefined;
}

/** Clockwise turn, in degrees, that has to be applied to the stored picture. */
function rotationOf(v: RawStream): number {
  const matrix = v.side_data_list?.find((s) => s.rotation !== undefined)?.rotation;
  const deg = matrix !== undefined ? -matrix : Number(v.tags?.rotate ?? 0);
  return ((Math.round(deg / 90) * 90) % 360 + 360) % 360;
}

const ALPHA_FORMATS = /^(yuva|rgba|bgra|argb|abgr|gbrap|ya8|ya16|pal8|rgba64|bgra64)/;
const hasAlpha = (v: RawStream): boolean => ALPHA_FORMATS.test(v.pix_fmt ?? '') || Object.entries(v.tags ?? {}).some(([k, x]) => k.toLowerCase() === 'alpha_mode' && x === '1');
const STILL_FORMATS = /^(image2|.*_pipe|ico|apng)$/;
const STILL_CODECS = new Set(['png', 'mjpeg', 'webp', 'bmp', 'tiff', 'heif', 'av1', 'hevc', 'svg', 'jpegxl']);

/** Reading a header or a few seconds takes moments. Reading a whole file can take minutes, so that is only stopped by the user. */
const LOOK_MS = 120_000;

/** Packet times (seconds, sorted) from a few places in the file. Reading all of a two-hour file would take minutes. */
async function sampleTimes(file: string, stream: number, start: number, durationSec: number | undefined, signal?: AbortSignal): Promise<number[][]> {
  const at = durationSec && durationSec > 40 ? [0, durationSec * 0.33, durationSec * 0.66, durationSec - 8] : [0];
  const span = durationSec && durationSec > 40 ? 8 : 40;
  const intervals = at.map((t) => `${(start + t).toFixed(3)}%+${span}`).join(',');
  const { stdout } = await ffprobe(['-select_streams', String(stream), '-show_entries', 'packet=pts_time,flags', '-read_intervals', intervals, '-of', 'csv=p=0', file], { signal, limitMs: LOOK_MS });
  const times: number[] = [];
  for (const line of stdout.split('\n')) {
    const [t, flags] = line.split(',');
    // Packets marked D are decoded only to reach a later frame and never shown.
    if (t && t !== 'N/A' && !flags?.includes('D')) times.push(Number(t));
  }
  const groups: number[][] = at.map(() => []);
  for (const t of times) {
    let g = 0;
    while (g + 1 < at.length && t - start >= at[g + 1] - span / 2) g++;
    groups[g].push(t);
  }
  return groups.map((g) => [...new Set(g)].sort((a, b) => a - b));
}

/** True variable frame rate, judged from when frames are actually shown. Container rounding (1 ms in MKV, 1/600 s on iPhones) is not VFR. */
export function analyseRate(groups: number[][]): { vfr: boolean; medianDelta: number; meanDelta: number; count: number } {
  const deltas = groups.flatMap((g) => g.slice(1).map((t, i) => t - g[i]));
  if (deltas.length < 2) return { vfr: false, medianDelta: 0, meanDelta: 0, count: deltas.length };
  const sorted = [...deltas].sort((a, b) => a - b);
  const median = sorted[sorted.length >> 1];
  const off = deltas.filter((d) => Math.abs(d - median) > median * 0.1 + 0.0021).length;
  return { vfr: off >= 3 || off / deltas.length > 0.02, medianDelta: median, meanDelta: deltas.reduce((a, b) => a + b, 0) / deltas.length, count: deltas.length };
}

const COMMON_RATES = [[24000, 1001], [24, 1], [25, 1], [30000, 1001], [30, 1], [50, 1], [60000, 1001], [60, 1]] as const;
function nominal(vfr: boolean, medianDelta: number, r: { num: number; den: number } | undefined): { num: number; den: number } {
  if (!vfr && r && r.num / r.den <= 60.5) return r;
  const fps = medianDelta > 0 ? 1 / medianDelta : 30;
  if (vfr && fps < 23) return { num: 30, den: 1 };
  const off = ([n, d]: readonly [number, number]) => Math.abs(n / d - fps) / fps;
  const closest = [...COMMON_RATES].sort((a, b) => off(a) - off(b))[0];
  const near = off(closest) < 0.002 ? closest : COMMON_RATES.find(([n, d]) => n / d >= fps * 0.98);
  return near ? { num: near[0], den: near[1] } : { num: 60, den: 1 };
}

/** Last readable packet time. Only used when the header does not say how long the file is, or cannot be trusted. */
async function lastPacketEnd(file: string, stream: number, signal?: AbortSignal): Promise<number | undefined> {
  const { stdout } = await ffprobe(['-select_streams', String(stream), '-show_entries', 'packet=pts_time,duration_time', '-of', 'csv=p=0', file], { signal }).catch((e) => { if (signal?.aborted) throw e; return { stdout: '' }; });
  let end: number | undefined;
  for (const line of stdout.split('\n')) {
    const [t, d] = line.split(',').map(Number);
    if (Number.isFinite(t)) end = Math.max(end ?? -Infinity, t + (Number.isFinite(d) ? d : 0));
  }
  return end;
}

export async function probe(file: string, o: { signal?: AbortSignal } = {}): Promise<ProbeResult> {
  const info = await stat(file).catch(() => null);
  if (!info) throw new MediaError(`${file} could not be found.`, { hint: 'It may have been moved, renamed, or its disk is not connected.' });
  if (info.isDirectory()) throw new MediaError(`${file} is a folder, not a media file.`);
  if (info.size === 0) throw new MediaError(`${file} is empty (0 bytes).`, { hint: 'If it is still being copied or downloaded, wait for that to finish.' });

  if (await isHeic(file)) return { kind: 'image', image: { ...(await heicSize(file, o.signal)), alpha: false }, imageCodec: 'heic', problems: [], containerStartSec: 0 };
  const { stdout } = await ffprobe(['-show_format', '-show_streams', '-of', 'json', file], { signal: o.signal, limitMs: LOOK_MS });
  const raw = JSON.parse(stdout) as RawProbe;
  const streams = raw.streams ?? [];
  const formatName = (raw.format?.format_name ?? '').split(',')[0];
  const containerStartSec = num(raw.format?.start_time) ?? 0;
  const pictures = streams.filter((s) => s.codec_type === 'video' && !s.disposition?.attached_pic && s.width && s.height);
  const v = pictures.find((s) => s.disposition?.default) ?? pictures[0];
  const sounds = streams.filter((s) => s.codec_type === 'audio' && (s.channels ?? 0) > 0 && s.codec_name && s.codec_name !== 'none');
  const a = sounds.find((s) => s.disposition?.default) ?? sounds[0];
  const problems: string[] = [];
  if (!v && !a) throw new MediaError('This file has no picture or sound that CUT can read.');

  const marked = Object.entries(raw.format?.tags ?? {}).some(([k, x]) => k.toLowerCase() === 'comment' && x.split(/[^\w:-]+/).includes(TEST_MARK));
  const result: ProbeResult = { kind: v ? 'video' : 'audio', problems, containerStartSec, ...(marked && { testAsset: true }) };
  if (v) {
    const rotation = rotationOf(v);
    const sar = ratio(v.sample_aspect_ratio) ?? { num: 1, den: 1 };
    const w = Math.round((v.width! * sar.num) / sar.den), h = v.height!;
    const [width, height] = rotation % 180 === 0 ? [w, h] : [h, w];
    const single = Number(v.nb_frames ?? 0) <= 1 && !a && num(v.duration) === undefined;
    if (STILL_FORMATS.test(formatName) || (single && STILL_CODECS.has(v.codec_name ?? '') && num(raw.format?.duration) === undefined)) {
      const [iw, ih] = (await storedAs(file)).orientation >= 5 ? [h, w] : [w, h];
      return { ...result, kind: 'image', image: { width: iw, height: ih, alpha: hasAlpha(v) }, imageCodec: v.codec_name };
    }
    const startSec = num(v.start_time) ?? containerStartSec;
    let durationSec = num(v.duration) ?? durationTag(v) ?? (num(raw.format?.duration) !== undefined ? num(raw.format?.duration)! - (startSec - containerStartSec) : undefined);
    if (durationSec === undefined) {
      const end = await lastPacketEnd(file, v.index, o.signal);
      if (end === undefined) throw new MediaError('No complete picture could be read from this file.', { hint: 'It may be damaged, or still being written.' });
      durationSec = end - startSec;
      problems.push('The file does not say how long it is, so CUT measured it.');
    }
    const groups = await sampleTimes(file, v.index, startSec, durationSec, o.signal);
    if (!groups.some((g) => g.length)) throw new MediaError('No complete picture could be read from this file.', { hint: 'It may be damaged, or still being written.' });
    if (formatName === 'gif' && groups.flat().length === 1) return { ...result, kind: 'image', image: { width, height, alpha: hasAlpha(v) }, imageCodec: 'gif' };
    const tail = groups.at(-1)!;
    const rate = analyseRate(groups);
    // A cut-off copy keeps its original length in the header but has no pictures near the end.
    if (!tail.length || tail.at(-1)! < startSec + durationSec - Math.max(1.5, rate.medianDelta * 3)) {
      const end = await lastPacketEnd(file, v.index, o.signal);
      if (end !== undefined && end - startSec < durationSec - 1) {
        problems.push(`The file says it is ${durationSec.toFixed(1)} s long, but its picture ends at ${(end - startSec).toFixed(1)} s. The copy may be incomplete.`);
        durationSec = end - startSec;
      }
    }
    const avg = ratio(v.avg_frame_rate), r = ratio(v.r_frame_rate);
    const fps = !rate.vfr && r && avg && Math.abs(r.num / r.den / (avg.num / avg.den) - 1) < 0.02 ? r.num / r.den : avg ? avg.num / avg.den : rate.meanDelta > 0 ? 1 / rate.meanDelta : 0;
    const transfer = tag(v.color_transfer);
    const hdr = transfer === 'smpte2084' || transfer === 'arib-std-b67';
    result.video = {
      width, height, rotation, durationSec, fps: Math.round(fps * 1000) / 1000, vfr: rate.vfr, timebase: v.time_base, startSec, codec: v.codec_name, pixFmt: v.pix_fmt,
      colorPrimaries: tag(v.color_primaries), colorTransfer: transfer, colorSpace: tag(v.color_space), colorRange: tag(v.color_range), hdr, alpha: hasAlpha(v),
    };
    result.videoIndex = v.index;
    result.nominalFps = nominal(rate.vfr, rate.medianDelta, r);
  }
  if (a) {
    const startSec = num(a.start_time) ?? containerStartSec;
    let durationSec = num(a.duration) ?? durationTag(a) ?? num(raw.format?.duration);
    if (durationSec === undefined) {
      const end = await lastPacketEnd(file, a.index, o.signal);
      durationSec = end === undefined ? 0 : end - startSec;
    }
    result.audio = { streams: sounds.length, channels: a.channels!, sampleRate: Number(a.sample_rate ?? 48000), layout: a.channel_layout, codec: a.codec_name, durationSec, startSec };
    result.audioIndex = a.index;
    if (sounds.length > 1) problems.push(`The file has ${sounds.length} sound tracks. CUT uses ${a.disposition?.default ? 'the one marked as default' : 'the first'}.`);
  }
  return result;
}

const tag = (s: string | undefined): string | undefined => (s && s !== 'unknown' && s !== 'reserved' ? s : undefined);
/** Matroska keeps stream lengths in a tag such as 00:01:02.345000000. */
function durationTag(s: RawStream): number | undefined {
  const m = /^(\d+):(\d+):([\d.]+)$/.exec(Object.entries(s.tags ?? {}).find(([k]) => k.toUpperCase().startsWith('DURATION'))?.[1] ?? '');
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : undefined;
}

/** Repeated questions about an unchanged file are answered from memory. */
const cache = new Map<string, Promise<ProbeResult>>();
export async function probeCached(file: string): Promise<ProbeResult> {
  const s = await stat(file).catch(() => null);
  const key = `${file}|${s?.size}|${s?.mtimeMs}`;
  let p = cache.get(key);
  if (!p) {
    p = probe(file);
    p.catch(() => cache.delete(key));
    if (cache.size > 500) cache.delete(cache.keys().next().value!);
    cache.set(key, p);
  }
  return p;
}
