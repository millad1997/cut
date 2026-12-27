import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { QaCheck, RenderSettings } from '@cut/core';
import { ffprobe, probe, runFfmpeg, type ProbeResult } from '@cut/media';

export interface Expected {
  width: number; height: number; fps: number; durationSec: number;
  /** Whether the file should have a sound track. */
  audio: boolean;
  /** Whether the cut contains anything audible. A silent track is then worth a warning. */
  audible?: boolean;
  loudness?: { lufs: number; truePeak: number };
  container?: RenderSettings['container'];
  /** A see-through background was asked for. */
  alpha?: boolean;
}

const LONG = 64;
/** Mean difference (0–255) below which two pictures count as the same. */
const SAME = 0.12;

interface Seen { frames: number; /** Average brightness and contrast of each frame, 0–255. */ mean: number[]; spread: number[]; change: number[]; lufs: number | null; truePeak: number | null; problems: string[] }

/** Decodes the whole file once: picture at thumbnail size, sound through a loudness meter. */
async function decode(file: string, p: ProbeResult, signal?: AbortSignal): Promise<Seen> {
  const v = p.video!, k = LONG / Math.max(v.width, v.height), w = Math.max(2, Math.round(v.width * k)), h = Math.max(2, Math.round(v.height * k));
  const problems: string[] = [];
  // Both outputs share one decode. The thumbnails of a ten-minute film are about 40 MB.
  const { stdout, stderr } = await runFfmpeg([
    '-err_detect', 'crccheck+bitstream+buffer', '-i', file,
    '-map', '0:v:0', '-vf', `scale=${w}:${h}:flags=area,format=gray`, '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1',
    ...(p.audio ? ['-map', `0:${p.audioIndex}`, '-af', 'ebur128=peak=true:framelog=quiet', '-f', 'null', '-'] : []),
  ], { capture: 'stdout', logLevel: 'info', signal });
  for (const l of stderr.split('\n')) if (/error|corrupt|invalid|concealing|missing reference|non-existing/i.test(l) && !/^\s*(Stream|Metadata|encoder)/.test(l)) problems.push(l.replace(/^\[[^\]]+\]\s*/, '').trim());
  const size = w * h, frames = Math.floor(stdout.length / size), mean: number[] = [], spread: number[] = [], change: number[] = [];
  for (let n = 0; n < frames; n++) {
    let sum = 0, sq = 0, diff = 0;
    for (let i = n * size, end = i + size; i < end; i++) { const x = stdout[i]; sum += x; sq += x * x; if (n) diff += Math.abs(x - stdout[i - size]); }
    const m = sum / size;
    mean.push(m); spread.push(Math.sqrt(Math.max(0, sq / size - m * m))); change.push(diff / size);
  }
  const summary = stderr.slice(Math.max(0, stderr.lastIndexOf('Summary:')));
  const value = (re: RegExp) => { const m = re.exec(summary); return m ? (m[1] === '-inf' ? -Infinity : Number(m[1])) : null; };
  return { frames, mean, spread, change, lufs: value(/I:\s+(-?[\d.]+|-inf) LUFS/), truePeak: value(/Peak:\s+(-?[\d.]+|-inf) dBFS/), problems };
}

/** Looks at what a file asked for with a see-through background really lets through. */
async function inspectAlpha(input: string[], signal?: AbortSignal): Promise<QaCheck> {
  const { stdout } = await runFfmpeg([...input, '-map', '0:v:0', '-vf', `scale=${LONG}:${LONG}:flags=area,format=yuva444p,alphaextract,format=gray`, '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1'], { capture: 'stdout', signal });
  let clear = 0, most = 0;
  for (const v of stdout) { clear += 255 - v; most = Math.max(most, 255 - v); }
  return most > 4 ? check('alpha', 'See-through background', 'pass', `${Math.max(1, Math.round((clear / stdout.length / 255) * 100))}% of the picture is see-through.`)
    : check('alpha', 'See-through background', 'warn', 'Nothing in this file is see-through. The backdrop was left out, but the shots fill the whole frame.');
}

const sec = (n: number) => `${n.toFixed(2)} s`;
const check = (id: string, label: string, status: QaCheck['status'], detail: string, frame?: number): QaCheck => ({ id, label, status, detail, ...(frame !== undefined && { frame }) });

/** Opens the finished file the way a player would and compares it with what was asked for. */
export async function inspectExport(file: string, e: Expected, o: { signal?: AbortSignal } = {}): Promise<QaCheck[]> {
  if ((await stat(file)).isDirectory()) return inspectPictures(file, e, o.signal);
  const checks: QaCheck[] = [], frameSec = 1 / e.fps;
  let p: ProbeResult;
  try { p = await probe(file); } catch (err) { return [check('decode', 'File opens', 'fail', (err as Error).message)]; }
  const v = p.video;
  if (!v) return [check('decode', 'File opens', 'fail', 'The finished file has no picture.')];

  let seen: Seen;
  try { seen = await decode(file, p, o.signal); } catch (err) {
    if (o.signal?.aborted) throw err;
    return [check('decode', 'File plays to the end', 'fail', `The finished file could not be decoded: ${(err as Error).message}`)];
  }
  const wanted = Math.round(e.durationSec * e.fps);
  checks.push(seen.problems.length ? check('decode', 'File plays to the end', 'fail', `The decoder reported ${seen.problems.length} problem${seen.problems.length === 1 ? '' : 's'}, first: ${seen.problems[0]}`)
    : seen.frames < wanted - 1 ? check('decode', 'File plays to the end', 'fail', `Only ${seen.frames} of ${wanted} frames could be decoded.`)
    : check('decode', 'File plays to the end', 'pass', `All ${seen.frames} frames decoded without errors.`));

  checks.push(v.width === e.width && v.height === e.height ? check('size', 'Picture size', 'pass', `${v.width}×${v.height}`) : check('size', 'Picture size', 'fail', `The file is ${v.width}×${v.height}; ${e.width}×${e.height} was asked for.`));

  // GIF stores times in hundredths of a second, so its rate can only be close.
  const length = seen.frames / e.fps, slack = e.container === 'gif' ? 0.06 : frameSec * 1.01, off = Math.abs(v.durationSec - e.durationSec);
  checks.push(off <= slack && Math.abs(length - e.durationSec) <= slack ? check('duration', 'Length', 'pass', sec(v.durationSec)) : check('duration', 'Length', 'fail', `The file is ${sec(v.durationSec)} long with ${seen.frames} frames; ${sec(e.durationSec)} was expected.`));
  const rate = e.container === 'gif' ? seen.frames / v.durationSec : v.fps;
  const fpsOk = Math.abs(rate - e.fps) < (e.container === 'gif' ? 0.5 : 0.02) && (!v.vfr || e.container === 'gif');
  checks.push(check('fps', 'Frame rate', fpsOk ? 'pass' : 'fail', fpsOk ? `${round(rate)} frames per second${e.container === 'gif' ? '' : ', evenly spaced'}` : `The file runs at ${round(rate)} frames per second${v.vfr ? ' with uneven timing' : ''}; ${round(e.fps)} was expected.`));

  // Only this decoder reads the transparency of a WebM.
  if (e.alpha) checks.push(await inspectAlpha([...(e.container === 'webm' ? ['-c:v', 'libvpx-vp9'] : []), '-i', file], o.signal));

  if (e.container === 'mp4' || e.container === undefined) {
    const ok = v.codec === 'h264' && v.pixFmt === 'yuv420p' && v.colorSpace === 'bt709' && v.colorRange === 'tv';
    checks.push(check('format', 'Works everywhere', ok ? 'pass' : 'warn', ok ? 'H.264, 4:2:0, BT.709 colour' : `${v.codec} ${v.pixFmt}, colour ${v.colorSpace ?? 'untagged'}. Some apps may not play it or may shift its colours.`));
  }

  if (seen.frames) {
    const black = (n: number) => seen.mean[n] < 20 && seen.spread[n] < 4, flat = (n: number) => seen.spread[n] < 1.2;
    checks.push(black(0) ? check('first-frame', 'First frame', 'warn', 'The first frame is black. It is what people see before the video plays.', 0)
      : flat(0) ? check('first-frame', 'First frame', 'warn', 'The first frame is one flat colour with nothing to look at.', 0)
      : check('first-frame', 'First frame', 'pass', 'Shows a picture.', 0));
    let still = 1;
    while (still < seen.frames && seen.change[still] < SAME) still++;
    if (still >= seen.frames && seen.frames > e.fps) checks.push(check('opening-moves', 'Movement at the start', 'warn', 'The picture never changes. If this is not meant to be a still, something went wrong.', 0));
    else checks.push(still * frameSec > 1.2 ? check('opening-moves', 'Movement at the start', 'warn', `Nothing moves for the first ${sec(still * frameSec)}.`, 0) : check('opening-moves', 'Movement at the start', 'pass', still === 1 ? 'The picture moves from the first frame.' : `The picture moves after ${sec(still * frameSec)}.`, 0));
    let from = -1, longest: [number, number] = [0, 0];
    for (let n = 0; n <= seen.frames; n++) {
      if (n < seen.frames && black(n)) { if (from < 0) from = n; } else if (from >= 0) { if (n - from > longest[1] - longest[0]) longest = [from, n]; from = -1; }
    }
    const blackSec = (longest[1] - longest[0]) * frameSec;
    checks.push(blackSec > 0.4 ? check('black', 'No black gaps', 'warn', `The picture is black for ${sec(blackSec)} from ${sec(longest[0] * frameSec)}.`, longest[0]) : check('black', 'No black gaps', 'pass', 'No stretch of black longer than 0.4 s.'));
  }

  if (!e.audio) return checks;
  if (!p.audio) return [...checks, check('audio', 'Sound track', 'fail', 'The finished file has no sound track.')];
  checks.push(check('audio', 'Sound track', 'pass', `${p.audio.codec}, ${p.audio.sampleRate / 1000} kHz, ${p.audio.channels === 2 ? 'stereo' : `${p.audio.channels} channels`}`));
  const t = await trackTimes(file, p, o.signal), start = t.audio[0] - t.video[0], end = t.audio[1] - t.video[1];
  const worst = Math.max(Math.abs(start), Math.abs(end));
  checks.push(check('sync', 'Picture and sound line up', worst <= frameSec ? 'pass' : worst <= frameSec * 3 ? 'warn' : 'fail', `Sound starts ${ms(start)} and ends ${ms(end)} relative to the picture (one frame is ${ms(frameSec).replace('+', '')}).`));
  const silent = seen.lufs === null || seen.lufs <= -69;
  if (silent) checks.push(check('loudness', 'Loudness', e.audible === false ? 'warn' : 'fail', e.audible === false ? 'This cut has no sound in it. It will play silently.' : 'The sound track is silent although the cut contains sound.'));
  else {
    const want = e.loudness?.lufs, drift = want === undefined || !Number.isFinite(want) ? 0 : Math.abs(seen.lufs! - want), hot = seen.truePeak !== null && seen.truePeak > -0.1;
    const quiet = seen.lufs! < -24;
    checks.push(check('loudness', 'Loudness', drift > 1 ? 'fail' : hot || quiet ? 'warn' : 'pass', `${seen.lufs!.toFixed(1)} LUFS, peak ${seen.truePeak?.toFixed(1) ?? '?'} dBTP.${drift > 1 ? ` The mix was ${want!.toFixed(1)} LUFS, so encoding changed it.` : ''}${hot ? ' The loudest moment may distort on some phones.' : ''}${quiet ? ' That is quieter than most posts.' : ''}`));
  }
  return checks;
}

const round = (n: number) => Math.round(n * 100) / 100;
const ms = (s: number) => `${s < 0 ? '−' : '+'}${Math.abs(s * 1000).toFixed(0)} ms`;

/** When each track is really heard and seen, after any trimming the container asks for. */
async function trackTimes(file: string, p: ProbeResult, signal?: AbortSignal): Promise<{ video: [number, number]; audio: [number, number] }> {
  const { stdout } = await ffprobe(['-show_entries', 'packet=stream_index,pts_time,duration_time,flags:packet_side_data=side_data_type,skip_samples,discard_padding', '-of', 'json', file], { signal });
  const packets = (JSON.parse(stdout) as { packets: { stream_index: number; pts_time?: string; duration_time?: string; flags: string; side_data_list?: { skip_samples?: number; discard_padding?: number }[] }[] }).packets;
  const span = (index: number, rate: number): [number, number] => {
    let a = Infinity, b = -Infinity;
    for (const k of packets) {
      if (k.stream_index !== index || k.pts_time === undefined || k.flags.includes('D')) continue;
      const t = Number(k.pts_time), side = k.side_data_list?.find((s) => s.skip_samples !== undefined || s.discard_padding !== undefined);
      a = Math.min(a, t + (side?.skip_samples ?? 0) / rate);
      b = Math.max(b, t + Number(k.duration_time ?? 0) - (side?.discard_padding ?? 0) / rate);
    }
    return [a, b];
  };
  return { video: span(p.videoIndex!, 1), audio: span(p.audioIndex!, p.audio!.sampleRate) };
}

async function inspectPictures(dir: string, e: Expected, signal?: AbortSignal): Promise<QaCheck[]> {
  const names = (await readdir(dir)).filter((n) => n.endsWith('.png')).sort(), wanted = Math.round(e.durationSec * e.fps);
  const checks = [check('decode', 'All pictures written', names.length === wanted ? 'pass' : 'fail', `${names.length} of ${wanted} pictures.`)];
  if (!names.length) return checks;
  const first = await probe(join(dir, names[0])), last = await probe(join(dir, names.at(-1)!));
  const ok = [first, last].every((x) => x.image?.width === e.width && x.image.height === e.height);
  checks.push(check('size', 'Picture size', ok ? 'pass' : 'fail', `${first.image?.width}×${first.image?.height}`));
  if (e.alpha) checks.push(await inspectAlpha(['-i', join(dir, 'frame_%06d.png')], signal));
  return checks;
}
