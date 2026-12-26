/**
 * Faces, with MediaPipe's BlazeFace running inside a headless Chromium on this computer. Nothing is loaded from the network:
 * the page, the detector and its model are all served from disk. It is a helper, not a requirement. When the browser or the
 * model is missing the result says so and everything else goes by movement.
 */
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Face, FaceOptions, FaceTrack } from './faces.ts';
import type { Box } from './scan.ts';
import { browserOptions } from '../browser.ts';
import { ffmpeg } from '../ffmpeg.ts';
import { probeCached } from '../probe.ts';

const MODEL = () => join(process.env.CUT_MODELS || join(homedir(), '.cut', 'models'), 'face-blaze-short', 'blaze_face_short_range.tflite');
const TYPES: Record<string, string> = { js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm', tflite: 'application/octet-stream', html: 'text/html', jpg: 'image/jpeg' };
const HOST = 'http://faces.invalid';

type Looks = FaceTrack['faces'];
export interface RunOptions extends Pick<FaceOptions, 'signal' | 'onProgress' | 'perSecond'> {
  /** Moments to look at instead of evenly, a round at a time. `times: null` ends it, and `known` is everything that was seen by then. */
  rounds?: AsyncIterator<{ times: number[] | null; known: Looks }>;
  /** Told about every batch of pictures as soon as it is done. */
  onPart?(faces: Looks): void;
}
/** Does the work. Called in a process of its own; see faces.ts. */
export async function runFaces(file: string, durationSec: number, o: RunOptions = {}): Promise<FaceTrack> {
  const { signal } = o, rate = o.perSecond ?? (durationSec > 1200 ? 0.5 : durationSec > 120 ? 1 : 2);
  const none = (skipped: string): FaceTrack => ({ faces: [], skipped });
  const model = await readFile(MODEL()).catch(() => null);
  if (!model) return none('The face finder is not installed, so framing follows movement only.');
  let kit: string, playwright: typeof import('playwright');
  try { kit = dirname(createRequire(import.meta.url).resolve('@mediapipe/tasks-vision')); playwright = await import('playwright'); } catch { return none('The face finder could not be loaded, so framing follows movement only.'); }
  let browser: Awaited<ReturnType<typeof playwright.chromium.launch>> | null = null;
  const stop = () => { void browser?.close().catch(() => undefined); };
  try {
    signal?.throwIfAborted();
    const safe = browserOptions();
    browser = await playwright.chromium.launch(safe).catch(() => playwright.chromium.launch({ ...safe, channel: 'chrome' })).catch((e) => {
      // Some Linux systems forbid the sandbox to ordinary programs. Here it may be left out, because this browser opens nothing but CUT's own page.
      if (process.platform !== 'linux') throw e;
      return playwright.chromium.launch({ ...safe, chromiumSandbox: false });
    });
    signal?.addEventListener('abort', stop, { once: true });
    const page = await browser.newPage();
    // Frames arrive in batches as one tall strip, so a long recording does not cost thousands of round trips.
    let strip: Buffer = Buffer.alloc(0);
    await page.route('**/*', async (r) => {
      const { origin, pathname } = new URL(r.request().url());
      if (origin !== HOST) return r.abort();
      const name = pathname.slice(1), type = TYPES[name.split('.').pop() ?? ''] ?? 'text/html';
      try {
        const body = name === '' ? '<!doctype html><title>faces</title>' : name === 'model.tflite' ? model : name.startsWith('strip') ? strip : /^[\w./-]+$/.test(name) && !name.includes('..') ? await readFile(join(kit, name)) : null;
        return body === null ? r.abort() : r.fulfill({ body, contentType: type });
      } catch { return r.abort(); }
    });
    await page.goto(`${HOST}/`);
    await page.evaluate(async (host) => {
      const vision = await import(`${host}/vision_bundle.mjs`), files = await vision.FilesetResolver.forVisionTasks(`${host}/wasm`);
      (globalThis as any).detector = await vision.FaceDetector.createFromOptions(files, { baseOptions: { modelAssetPath: `${host}/model.tflite`, delegate: 'CPU' }, runningMode: 'IMAGE', minDetectionConfidence: 0.45 });
    }, HOST);
    const BATCH = 12, W = 512, r3 = (x: number) => Math.round(x * 1000) / 1000;
    /** Pictures at even distances. */
    const evenly = (from: number, n: number, rate: number) => ffmpeg(['-ss', String(from), '-i', file, '-an', '-vf', `settb=AVTB,setpts=PTS-STARTPTS-2000,fps=${rate}:round=up:start_time=0,scale=${W}:-2,setparams=range=tv,scale=out_range=pc,tile=1x${n}:nb_frames=${n}`, '-frames:v', '1', '-q:v', '3', '-f', 'image2pipe', '-c:v', 'mjpeg', 'pipe:1'], { signal, capture: 'stdout' });
    /** Pictures at any moments. Each is reached by a jump of its own, so what lies in between is never decoded. */
    const singly = (times: number[], fps: number) => ffmpeg([...times.flatMap((t) => ['-threads', '1', '-ss', Math.max(0, (Math.round(t * fps) - 0.5) / fps).toFixed(5), '-i', file]), '-filter_complex', `${times.map((_, i) => `[${i}:v:0]scale=${W}:-2,setsar=1,setparams=range=tv,scale=out_range=pc,trim=end_frame=1[p${i}]`).join(';')};${times.map((_, i) => `[p${i}]`).join('')}${times.length > 1 ? `vstack=inputs=${times.length}` : 'null'}`, '-frames:v', '1', '-q:v', '3', '-f', 'image2pipe', '-c:v', 'mjpeg', 'pipe:1'], { signal, capture: 'stdout' });
    const evenTimes = (from: number, to: number, rate: number) => Array.from({ length: Math.max(1, Math.ceil((to - from) * rate)) }, (_, i) => from + i / rate);
    /** Looks at the pictures of these moments. `rate` says that they are evenly apart. */
    const look = async (times: number[], rate: number | null, to = durationSec, tell?: (done: number) => void): Promise<Looks> => {
    const out: Looks = [], count = times.length, fps = rate ? 0 : (await probeCached(file)).video?.fps ?? 30;
    for (let i = 0; i < count; i += BATCH) {
      signal?.throwIfAborted();
      const n = Math.min(BATCH, count - i);
      // Rounded up, each picture is the one that is really on screen at its time. Rounded down it would be up to a whole step late.
      strip = rate ? await evenly(times[i], n, rate) : await singly(times.slice(i, i + n), fps).catch((e) => { if (signal?.aborted || n === 1) throw e; return Buffer.alloc(0); });
      // One moment without a picture spoils a whole strip, so the others are then looked at one by one.
      if (!strip.length && !rate && n > 1) { for (const t of times.slice(i, i + n)) out.push(...await look([t], null, to)); continue; }
      if (!strip.length) break;
      const found = await page.evaluate(async ({ host, i, n }) => {
        const img = await createImageBitmap(await (await fetch(`${host}/strip${i}-${Math.random()}.jpg`)).blob()), h = Math.floor(img.height / n), w = img.width, res: { box: number[]; score: number }[][] = [];
        // The short-range model expects a face that fills a good part of a square, so each picture is also searched in overlapping squares.
        const side = Math.min(w, h), long = Math.max(w, h), steps = Math.max(1, Math.ceil((long - side) / (side * 0.5)) + 1);
        for (let k = 0; k < n; k++) {
          const all: { box: number[]; score: number }[] = [];
          for (let s = 0; s < steps + (steps > 1 ? 1 : 0); s++) {
            const whole = s === steps, off = whole || steps === 1 ? 0 : ((long - side) * s) / (steps - 1), sw = whole ? w : side, sh = whole ? h : side, x = w > h ? off : 0, y = w > h ? 0 : off;
            const c = new OffscreenCanvas(384, Math.round((384 * sh) / sw)), g = c.getContext('2d')!;
            g.drawImage(img, x, k * h + y, sw, sh, 0, 0, c.width, c.height);
            for (const d of (globalThis as any).detector.detect(c).detections) { const b = d.boundingBox, q = sw / c.width; all.push({ box: [(x + b.originX * q) / w, (y + b.originY * q) / h, (b.width * q) / w, (b.height * q) / h], score: d.categories[0].score }); }
          }
          all.sort((a, b) => b.score - a.score);
          const over = (a: number[], b: number[]) => { const iw = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]), ih = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]); return iw > 0 && ih > 0 ? (iw * ih) / Math.min(a[2] * a[3], b[2] * b[3]) : 0; };
          res.push(all.filter((f, j) => !all.slice(0, j).some((g) => over(f.box, g.box) > 0.4)));
        }
        return res;
      }, { host: HOST, i, n });
      const part: Looks = [];
      found.forEach((faces, k) => { const t = r3(times[i + k]); if (t < Math.min(to, durationSec)) part.push({ t, faces: faces.map((f) => ({ box: f.box.map(r3) as Box, score: r3(f.score) })) }); });
      out.push(...part); o.onPart?.(part);
      tell?.(Math.min(1, (i + n) / count));
    }
    return out;
    };
    const out: Looks = [];
    if (o.rounds) for (;;) {
      const { value } = await o.rounds.next();
      if (!value.times) { out.push(...value.known); break; }
      await look(value.times, null, durationSec, (d) => o.onProgress?.(d * 0.85));
    }
    else out.push(...await look(evenTimes(0, durationSec, rate), rate, durationSec, (d) => o.onProgress?.(d * 0.85)));
    out.sort((p, q) => p.t - q.t);
    // Where a face travels between two pictures, the way there is looked at closely, so a camera can walk along with it.
    const walks: [number, number][] = [], best = (f: Face[]) => f.find((x) => x.score > 0.6)?.box, far = (p: number[], n: number[]) => Math.hypot(n[0] - p[0], n[1] - p[1]), centre = ([x, y, w, h]: Box) => [x + w / 2, y + h / 2];
    // In a long recording every face is compared with the nearest one in the next picture. Which of two people scores higher changes
    // all the time; taking that for a walk costs a short clip a few seconds, and an episode as much again as everything else.
    const went = (a: Face[], b: Face[]): boolean => { if (o.rounds) return a.some((x) => { const d = x.score > 0.6 ? Math.min(...b.filter((y) => y.score > 0.6).map((y) => far(centre(x.box), centre(y.box)))) : 0; return d > 0.025 && d < 1; }); const p = best(a), n = best(b); return !!p && !!n && far(p, n) > 0.025; };
    for (let i = 1; i < out.length; i++) if (out[i].t - out[i - 1].t < 1.6 / rate && went(out[i - 1].faces, out[i].faces)) { const last = walks.at(-1); if (last && out[i - 1].t - last[1] < 0.6) last[1] = out[i].t; else walks.push([out[i - 1].t, out[i].t]); }
    for (const [p, q] of walks.slice(0, 40)) { const near = await look(evenTimes(p, q, 8), 8, q); out.push(...near.filter((x) => !out.some((y) => Math.abs(y.t - x.t) < 0.02))); }
    out.sort((p, q) => p.t - q.t);
    o.onProgress?.(1);
    return { faces: out };
  } catch (e) {
    if (signal?.aborted) throw signal.reason ?? e;
    return none(`Looking for faces did not work here, so framing follows movement only. (${e instanceof Error ? e.message.split('\n')[0] : String(e)})`);
  } finally { signal?.removeEventListener('abort', stop); await browser?.close().catch(() => undefined); }
}
