/**
 * Makes a live version: the finished film, the player, a manifest, and for each checkpoint a measured comparison with the live
 * demo and a guided recording. The result is one folder that any web server can show, plus a private note for CUT itself.
 */
import { constants } from 'node:fs';
import { copyFile, cp, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { framesToSec, newId, type ExportRecord, type Project, type Sequence } from '@cut/core';
import { frameAt } from '@cut/media';
import { captureFrameAt } from '@cut/renderer';
import { launchBrowser } from '@cut/website/browser.ts';
import type { Browser } from 'playwright';
import { z } from 'zod';
import { agentSource } from './agent.ts';
import { LiveError } from './checkpoint.ts';
import { planGuided, writeGuided } from './guided.ts';
import { CheckpointData, LIVE_FORMAT, LIVE_VERSION, LiveManifest, Match, type LiveCheckpoint, type LiveLink } from './manifest.ts';
import { PROTOCOL } from './protocol.ts';
import { DemoProxy, probeDemo } from './proxy.ts';
import { checkDemo } from './verify.ts';

/** CUT's own note about a live version, kept outside the folder that is shared. */
export const LiveRecord = z.object({
  id: z.string(), projectId: z.string(), sequenceId: z.string(), exportId: z.string(), title: z.string(), createdAt: z.string(),
  /** Relative to the project folder: the part to share. */
  folder: z.string(),
  checkpoints: z.array(z.object({ id: z.string(), frame: z.number(), label: z.string(), data: CheckpointData, match: Match, whyNotLive: z.string().nullable(), guided: z.boolean() })),
  warnings: z.array(z.string()),
});
export type LiveRecord = z.infer<typeof LiveRecord>;

export interface PlannedCheckpoint { id: string; frame: number; label: string; data: CheckpointData }
export interface BuildOptions {
  project: Project; projectDir: string; record: ExportRecord; checkpoints: PlannedCheckpoint[];
  /** The built player. */
  playerDir: string;
  /** Where a public copy of the demo answers, for the shared folder. It must include the script CUT writes next to the player. */
  publicDemo?: string;
  /** Ports CUT itself listens on; no demo may live there. */
  ownPorts?: readonly number[];
  signal?: AbortSignal; onProgress?(p: { stage: 'check' | 'recording' | 'player'; label: string; progress: number }): void;
}

const slugOf = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 50) || 'film';
const unchecked = (note: string): Match => ({ verdict: 'unchecked', score: null, swap: null, differs: [], note, checkedAt: null });

export async function buildLive(o: BuildOptions): Promise<{ record: LiveRecord; manifest: LiveManifest }> {
  const { project: p, projectDir, record: film, signal } = o, seq = p.sequences[film.sequenceId];
  if (!seq) throw new LiveError('The timeline of this film is not in the project any more.');
  if (film.settings.container !== 'mp4' && film.settings.container !== 'webm') throw new LiveError('A live version needs an MP4 or WebM film.', 'Export the film as MP4, then try again.');
  if (film.settings.range) throw new LiveError('This export holds only part of the film, so checkpoints would land in the wrong place.', 'Export the whole film, then try again.');
  if (!o.checkpoints.length) throw new LiveError('A live version needs at least one checkpoint.', 'Add one at a moment that shows your website.');
  const player = await readdir(o.playerDir).catch(() => [] as string[]);
  if (!player.includes('index.html')) throw new LiveError('The live player has not been built yet.', 'Run "npm run build" in the CUT folder.');

  const id = newId('live'), title = p.cuts.find((c) => c.id === film.cutId)?.name ?? seq.name, name = `${slugOf(title)}-live`;
  const home = join(projectDir, 'live'), part = join(home, `.part-${id}`), out = join(part, name), filmFile = join(projectDir, film.file);
  const warnings: string[] = [], cps: LiveCheckpoint[] = [], notes: LiveRecord['checkpoints'] = [];
  await mkdir(out, { recursive: true });
  let browser: Browser | null = null;
  try {
    for (const [i, cp] of o.checkpoints.entries()) {
      signal?.throwIfAborted();
      const d = cp.data, c = p.captures[d.captureId], sec = framesToSec(cp.frame, seq.fps);
      if (!c) throw new LiveError(`The page filmed for “${cp.label}” is not in this project any more.`);
      const say = (stage: 'check' | 'recording', label: string, part: number) => o.onProgress?.({ stage, label, progress: (i + part) / o.checkpoints.length });
      const scroll = Number(/^y=(\d+)$/.exec(d.steps.find((s) => s.id === 'to-view')?.value ?? '')?.[1] ?? 0);
      for (const n of d.notes) warnings.push(`${cp.label}: ${n}`);

      // The real thing first: open it, bring it to this moment, and measure.
      say('check', `Opening ${new URL(d.url).host}`, 0);
      let match = unchecked('The live demo could not be opened, so nothing was compared.'), whyNotLive: string | null = null;
      const probe = await probeDemo({ url: d.url, mine: d.mine, allowFraming: d.allowFraming }, 'http://127.0.0.1', { signal, ownPorts: o.ownPorts });
      if (!probe.ok) whyNotLive = probe.why;
      else {
        const proxy = await DemoProxy.open({ url: d.url, parents: ['self'], allowFraming: d.allowFraming, ownPorts: o.ownPorts });
        try {
          const u = new URL(d.url), state = c.frames[captureFrameAt(c, d.captureTime)], file = await readFile(join(projectDir, state.file)), size = await loadImage(file);
          const r = await checkDemo({
            link: linkOf(d, proxy.origin, u.pathname + u.search, proxy.changes), startUrl: proxy.origin + proxy.startPath(u.pathname + u.search), density: Math.min(2, c.viewport.dpr),
            filmed: file, filmedScroll: scroll, filmedDensity: size.width / c.viewport.width, placement: d.placement,
            frame: await frameAt(filmFile, sec + framesToSec(0.5, seq.fps), { width: Math.min(film.width, 1080) }), frameSize: { width: seq.width, height: seq.height },
            browser: browser ??= await launchBrowser(), signal, onStep: (done, total) => say('check', total ? `Repeating the recorded steps, ${done} of ${total}` : 'Comparing with the film', 0.1 + (0.5 * done) / Math.max(1, total)),
          });
          match = r.match; whyNotLive = r.failed;
          if (r.shot) await writeFile(join(part, `${cp.id}-live.png`), r.shot);
          for (const x of r.problems) warnings.push(`${cp.label}: ${x}`);
        } finally { await proxy.close(); }
      }
      if (whyNotLive) warnings.push(`${cp.label}: not live. ${whyNotLive}`);
      else if (match.verdict !== 'matched') warnings.push(`${cp.label}: ${match.note}`);
      // The page is right, but the film shows more than the page there: light, type, a part of it lifted off.
      else if (match.swap !== null && match.swap > 0.03) warnings.push(`${cp.label}: about ${Math.round(match.swap * 100)}% of the picture changes when the page takes over, because the film shows something on or over the page there. A checkpoint at another moment may be smoother.`);

      const plan = d.fallback === 'guided' ? planGuided(c, d.captureTime) : null;
      const guided = plan && await writeGuided({ capture: c, plan, window: d.window, scroll, projectDir, outDir: out, folder: `states/${i + 1}`, signal, onProgress: (n, total) => say('recording', 'Saving the guided recording', 0.65 + (0.3 * n) / total) });
      if (d.fallback === 'guided' && !guided) warnings.push(`${cp.label}: no action was filmed on this page, so there is no guided recording to fall back on.`);
      cps.push({
        id: cp.id, frame: cp.frame, label: cp.label, instructions: d.instructions, resume: d.resume, ...(d.done && { done: d.done }), placement: d.placement, window: d.window, match,
        link: o.publicDemo ? publicLink(o.publicDemo, d) : null, whyNotLive: o.publicDemo ? null : 'This copy of the film was shared without a live demo.', guided,
      });
      notes.push({ id: cp.id, frame: cp.frame, label: cp.label, data: d, match, whyNotLive, guided: guided !== null });
    }
    await browser?.close(); browser = null;

    o.onProgress?.({ stage: 'player', label: 'Putting the player together', progress: 0 });
    const src = `film${extname(film.file)}`;
    await copyFile(filmFile, join(out, src), constants.COPYFILE_FICLONE);
    await writeFile(join(out, 'poster.webp'), await posterOf(filmFile, seq.width, seq.height));
    const captions: LiveManifest['captions'] = [];
    if (film.settings.captions === 'none') for (const s of film.sidecars.filter((x) => x.kind === 'vtt')) {
      const lang = /\.([a-z]{2,3}(?:-[A-Za-z0-9]+)?)\.vtt$/.exec(s.file)?.[1] ?? 'en', to = `captions.${lang}.vtt`;
      await copyFile(join(projectDir, s.file), join(out, to));
      captions.push({ lang, label: new Intl.DisplayNames(['en'], { type: 'language' }).of(lang) ?? lang, src: to });
    }
    const chapters = chaptersOf(seq);
    const manifest = LiveManifest.parse({
      format: LIVE_FORMAT, version: LIVE_VERSION, id, title, createdAt: new Date().toISOString(),
      video: { src, type: src.endsWith('webm') ? 'video/webm' : 'video/mp4', width: seq.width, height: seq.height, fps: seq.fps, frames: seq.duration, poster: 'poster.webp', sound: film.loudness !== undefined },
      captions, chapters, checkpoints: cps.toSorted((a, b) => a.frame - b.frame),
    } satisfies LiveManifest);
    await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest, null, 1));
    await copyPlayer(o.playerDir, out, o.publicDemo);
    await writeFile(join(out, 'READ ME.txt'), readMe(title, src, o.publicDemo));

    const record: LiveRecord = { id, projectId: p.id, sequenceId: seq.id, exportId: film.id, title, createdAt: manifest.createdAt, folder: `live/${id}/${name}`, checkpoints: notes.toSorted((a, b) => a.frame - b.frame), warnings };
    await writeFile(join(part, 'live.json'), JSON.stringify(record, null, 1));
    signal?.throwIfAborted();
    await rename(part, join(home, id));
    return { record, manifest };
  } catch (e) {
    await rm(part, { recursive: true, force: true });
    throw e;
  } finally { await browser?.close().catch(() => {}); }
}

export function linkOf(d: CheckpointData, origin: string, path: string, changes: string[]): LiveLink {
  return { origin, path, host: new URL(d.url).host, window: d.window, mobile: d.mobile, steps: d.steps, marks: d.marks, changes };
}
function publicLink(address: string, d: CheckpointData): LiveLink {
  const u = new URL(address);
  return { ...linkOf(d, u.origin, u.pathname + u.search, []), host: u.host };
}

/** Beats of the story make chapters. Films also mark the bars of their music that way; a name that keeps coming back leads nowhere in particular. */
export function chaptersOf(seq: Pick<Sequence, 'markers' | 'duration'>): LiveManifest['chapters'] {
  const beats = seq.markers.filter((m) => m.kind === 'beat' && m.label && m.frame < seq.duration).toSorted((a, b) => a.frame - b.frame);
  return beats.filter((m, i) => beats.every((x) => x === m || x.label !== m.label) && (i === 0 || m.frame > beats[i - 1].frame)).map((m) => ({ frame: m.frame, label: m.label }));
}

async function posterOf(film: string, width: number, height: number): Promise<Buffer> {
  const pic = await loadImage(await frameAt(film, 0, { width: Math.min(width, 1080) })), c = createCanvas(pic.width, Math.round((pic.width * height) / width));
  c.getContext('2d').drawImage(pic, 0, 0, c.width, c.height);
  return c.encode('webp', 88);
}

/** The shared copy says that it stands alone, and may frame its own demo and nothing else. */
async function copyPlayer(from: string, to: string, publicDemo?: string): Promise<void> {
  await cp(from, to, { recursive: true, filter: (f) => !f.endsWith('.map') });
  const demo = publicDemo ? new URL(publicDemo).origin : null;
  const policy = `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src ${demo ?? "'none'"}`;
  const html = await readFile(join(from, 'index.html'), 'utf8');
  await writeFile(join(to, 'index.html'), html.replace(/<head>/i, `<head>\n    <meta name="cut-live" content="folder" />\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`));
  if (demo) await writeFile(join(to, 'cut-live-demo.js'), agentSource({ protocol: PROTOCOL, parents: [], site: `${demo}/`, patienceMs: 5000, proxied: false }));
}

const readMe = (title: string, film: string, demo?: string) => `${title}

This folder is a web page. Put all of it on any web server and open its address.
Opening index.html by double-clicking does not work, because browsers do not let pages load other files from disk.
To try it on this computer, run this in the folder and open the address it prints:

  npx serve .

The film is ${film}, an ordinary video you can also use by itself.
${demo ? `
Live demo: ${demo}
The player opens this address inside the film. For that, two things are needed on the demo's side:
  1. The page includes the script cut-live-demo.js from this folder, as its first script, with the player's address:
     <script src="cut-live-demo.js" data-player="https://the-address-of-this-player"></script>
     It does nothing for people who visit the page without the player.
  2. The page may be framed by the player's address (no X-Frame-Options, or a matching frame-ancestors rule).
If the demo does not answer, viewers get the guided recording instead, and are told so.
` : `
Checkpoints in this copy use a guided recording: viewers repeat the filmed steps in pictures of the product. It is labelled as a
recording. To open the real product inside the film, make the live version again in CUT with the address of a public demo.
`}`;
