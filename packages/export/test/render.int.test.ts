import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { activateOpening, DEFAULT_RENDER, type Clip, type Project, type RenderSettings } from '@cut/core';
import { buildDerived, importAsset, openFrameReader, probe } from '@cut/media';
import { cfr, flashBeep, OUT, readBarcode, vfr, vfrKept } from '../../media/test/testmedia.ts';
import { inspectExport } from '../src/inspect.ts';
import { chooseFormat } from '../src/formats.ts';
import { renderSequence, renderWith, type RenderProgress } from '../src/render.ts';
import { renderStill } from '../src/still.ts';
import { caption, captured, nested, project, shape, sound, synth, text, video } from './builders.ts';

process.env.CUT_RENDER_WORKERS ??= '2';
const dir = join(OUT, 'render-test');
const set = (o: Partial<RenderSettings> = {}): RenderSettings => ({ ...DEFAULT_RENDER, quality: 'draft', ...o });
const run = (p: Project, name: string, s: Partial<RenderSettings> = {}, o: { signal?: AbortSignal; onProgress?(x: RenderProgress): void } = {}) => renderSequence({ project: p, projectDir: dir, sequenceId: 'main', settings: set(s), outFile: join(dir, name), ...o });
const codes = async (file: string, w: number, h: number, count: number, fps: number) => {
  const r = openFrameReader(file, { width: w, height: h }), out: number[] = [];
  for (let i = 0; i < count; i++) out.push(readBarcode((await r.frameAt((i + 0.25) / fps)).data, w, h));
  r.close();
  return out;
};
beforeAll(() => { rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); });

describe('frame accuracy', () => {
  it('puts every source frame exactly where the timeline says, across chunk boundaries', async () => {
    const a = await importAsset(await cfr());
    const p = project({ width: 480, height: 270, duration: 150, assets: [a], visual: [[
      video(a.id, 0, 50, 480, 270, { sourceIn: 1 }),
      video(a.id, 50, 40, 480, 270, { sourceIn: 0.5, speed: 2 }),
      video(a.id, 90, 30, 480, 270, { timeMap: [{ f: 0, s: 4 }, { f: 30, s: 3 }] }),
      video(a.id, 120, 30, 480, 270, { timeMap: [{ f: 0, s: 2 }, { f: 30, s: 2 }] }),
    ]] });
    const r = await run(p, 'accuracy.mp4');
    expect(r).toMatchObject({ width: 480, height: 270, frames: 150, fps: 30, hasAudio: true });
    const want = Array.from({ length: 150 }, (_, i) => (i < 50 ? 30 + i : i < 90 ? 15 + (i - 50) * 2 : i < 120 ? 120 - (i - 90) : 60));
    expect(await codes(r.file, 480, 270, 150, 30)).toEqual(want);
  });
  it('is exact for variable-rate sources and 29.97 fps timelines', async () => {
    const a = await importAsset(await vfr()), fps = { num: 30000, den: 1001 };
    const p = project({ width: 480, height: 270, duration: 200, fps, assets: [a], visual: [[video(a.id, 0, 200, 480, 270)]] });
    const r = await run(p, 'vfr.mp4');
    const want = Array.from({ length: 200 }, (_, i) => vfrKept.filter((k) => k / 30 <= (i * 1001) / 30000 + 0.0015).at(-1)!);
    expect(await codes(r.file, 480, 270, 200, 30000 / 1001)).toEqual(want);
    expect((await probe(r.file)).video).toMatchObject({ vfr: false, fps: 29.97 });
  });
  it('keeps the mark of test material in every format, and marks nothing else', async () => {
    const a = await importAsset(await cfr());
    for (const [testAsset, name, o] of [[true, 'marked.mp4', {}], [true, 'marked.mov', { container: 'mov' }], [true, 'marked.webm', { container: 'webm' }], [false, 'plain.mp4', {}]] as const) {
      const p = project({ width: 160, height: 90, duration: 10, assets: [{ ...a, testAsset }], visual: [[video(a.id, 0, 10, 160, 90)]] }), r = await run(p, name, o);
      expect((await probe(r.file)).testAsset ?? false, name).toBe(testAsset);
      expect((await importAsset(r.file)).testAsset, name).toBe(testAsset);
    }
  });
  it('exports at another frame rate and size', async () => {
    const a = await importAsset(await cfr());
    const p = project({ width: 480, height: 270, duration: 60, assets: [a], visual: [[video(a.id, 0, 60, 480, 270)]] });
    const r = await run(p, 'half.mp4', { fps: 15, scale: 0.5 });
    expect(r).toMatchObject({ width: 240, height: 136, fps: 15, frames: 30 });
    expect(await codes(r.file, 240, 136, 30, 15)).toEqual(Array.from({ length: 30 }, (_, i) => i * 2));
  });
  it('exports at 24 and 60 fps too, where most pictures fall between two frames of the timeline', async () => {
    const a = await importAsset(await cfr());
    // A website shot whose states change on their own, beside the recording. Each state has its own shade of grey.
    const { createCanvas } = await import('@napi-rs/canvas'), shades = [40, 120, 200], times = [0, 0.4, 1.1];
    mkdirSync(join(dir, 'captures'), { recursive: true });
    shades.forEach((g, i) => { const c = createCanvas(100, 100), x = c.getContext('2d'); x.fillStyle = `rgb(${g}, ${g}, ${g})`; x.fillRect(0, 0, 100, 100); writeFileSync(join(dir, 'captures', `${i}.png`), c.toBuffer('image/png')); });
    const p = project({ width: 480, height: 360, duration: 60, assets: [a], visual: [
      [video(a.id, 0, 60, 480, 270, { transform: { x: 240, y: 135, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 } })],
      [captured('shot', 0, 60, 480, 90, { view: [50, 50, 100], transform: { x: 240, y: 315, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 } })],
    ] });
    p.captures.shot = { id: 'shot', name: 'Shot', url: 'http://localhost/', finalUrl: 'http://localhost/', pageTitle: '', capturedAt: '2026-01-01T00:00:00Z', viewport: { width: 100, height: 100, dpr: 1, mobile: false }, script: [], frames: times.map((t, i) => ({ t, file: `captures/${i}.png`, hash: `shade${i}` })), durationSec: 2, events: [], anchors: [], layers: [], fingerprint: { text: '', dom: '', style: '', resources: [] }, status: 'ok', issues: [] };
    for (const fps of [24, 60]) {
      const r = await run(p, `at-${fps}.mp4`, { fps });
      expect(r).toMatchObject({ fps, frames: fps * 2 });
      const reader = openFrameReader(r.file, { width: 480, height: 360 }), seen: [number, number][] = [];
      for (let n = 0; n < r.frames; n++) { const d = (await reader.frameAt((n + 0.25) / fps)).data; seen.push([readBarcode(d.subarray(0, 480 * 270 * 4), 480, 270), shades.findIndex((g) => Math.abs(g - d[(315 * 480 + 240) * 4]) < 12)]); }
      reader.close();
      // Every picture shows the timeline frame it falls in, never the one after it.
      expect(seen).toEqual(Array.from({ length: r.frames }, (_, n) => { const f = Math.floor((n * 30) / fps + 1e-6); return [f, times.findLastIndex((t) => t <= f / 30 + 1e-4)]; }));
    }
  });
});

describe('sound and picture', () => {
  it('keep a flash and its beep together to well under a frame', async () => {
    const a = await importAsset(await flashBeep());
    const p = project({ width: 320, height: 568, duration: 150, assets: [a], visual: [[video(a.id, 0, 150, 320, 568, { sourceIn: 0.5 })]], audio: [[sound(a.id, 0, 150, { sourceIn: 0.5 })]] });
    const r = await run(p, 'sync.mp4');
    const { runFfmpeg } = await import('@cut/media');
    const luma = (await runFfmpeg(['-i', r.file, '-map', '0:v', '-vf', 'scale=2:2,format=gray', '-f', 'rawvideo', 'pipe:1'], { capture: 'stdout' })).stdout;
    const pcm = (await runFfmpeg(['-i', r.file, '-map', '0:a', '-ac', '1', '-ar', '48000', '-f', 's16le', 'pipe:1'], { capture: 'stdout' })).stdout;
    const flashes: number[] = [], beeps: number[] = [];
    for (let i = 1; i < luma.length / 4; i++) if (luma[i * 4] > 120 && luma[(i - 1) * 4] <= 120) flashes.push(i / 30);
    let quiet = 9999;
    for (let i = 0; i < pcm.length / 2; i++) { if (Math.abs(pcm.readInt16LE(i * 2)) > 2500) { if (quiet > 9600) beeps.push(i / 48000); quiet = 0; } else quiet++; }
    expect(flashes).toHaveLength(5);
    expect(beeps).toHaveLength(5);
    flashes.forEach((t, i) => expect(Math.abs(t - beeps[i]), `flash ${t} beep ${beeps[i]}`).toBeLessThan(0.004));
    const qa = await inspectExport(r.file, { width: 320, height: 568, fps: 30, durationSec: 5, audio: true, audible: true, loudness: r.loudness, container: 'mp4' });
    expect(qa.filter((c) => c.status === 'fail')).toEqual([]);
    expect(qa.find((c) => c.id === 'sync')!.status).toBe('pass');
  });
});

describe('resuming and reuse', () => {
  const make = () => project({ width: 360, height: 640, duration: 300, visual: [[shape(0, 300, 360, 640, '#1c3a5e')], [text('Hello there', 0, 100, 360, 640), text('Second half', 200, 100, 360, 640)]], captions: [caption('one', 10, 60), caption('two', 240, 50)], audio: [[synth('tap', 30, 10)]] });
  it('continues after an interruption', async () => {
    const p = make(), c = new AbortController(), seen: RenderProgress[] = [];
    await expect(run(p, 'resume.mp4', {}, { signal: c.signal, onProgress: (x) => { seen.push(x); if (x.frame >= 140) c.abort(); } })).rejects.toThrow(/Cancelled/);
    expect(readdirSync(dir).filter((f) => f.startsWith('resume') || f.startsWith('.resume'))).toEqual([]);
    const done = readdirSync(join(dir, 'cache', 'chunks')).length;
    expect(done).toBeGreaterThanOrEqual(2);
    const again: RenderProgress[] = [];
    const r = await run(p, 'resume.mp4', {}, { onProgress: (x) => again.push(x) });
    expect(r.chunks.reused).toBeGreaterThanOrEqual(2);
    expect(r.chunks.total).toBe(7);
    // Progress never goes backwards and ends at the real total.
    const frames = again.filter((x) => x.stage !== 'Mixing the sound').map((x) => x.frame);
    expect(frames).toEqual([...frames].sort((a, b) => a - b));
    expect(frames.at(-1)).toBe(300);
  });
  it('draws only what an edit touches, and nothing after no edit', async () => {
    const p = make();
    await run(p, 'edit.mp4');
    expect((await run(p, 'edit.mp4')).chunks).toEqual({ total: 7, reused: 7 });
    const q = structuredClone(p);
    const cap = q.sequences.main.tracks.find((t) => t.kind === 'caption')!.clips[1];
    if (cap.kind === 'caption') cap.text = 'changed';
    // Frames 240–290 fall into chunks 225–270 and 270–300.
    expect((await run(q, 'edit.mp4')).chunks).toEqual({ total: 7, reused: 5 });
    q.sequences.main.tracks.at(-1)!.clips[0].start = 60;
    expect((await run(q, 'edit.mp4')).chunks).toEqual({ total: 7, reused: 7 });
    // Shortening moves only the last boundary: a 10-frame leftover joins the chunk before it.
    q.sequences.main.duration = 280;
    expect((await run(q, 'edit.mp4')).chunks).toEqual({ total: 6, reused: 5 });
  });
  it('switching the opening keeps every frame of the body', async () => {
    const p = make(), s = p.sequences.main;
    for (const [i, col] of ['#a02020', '#20a020'].entries()) p.sequences[`open${i}`] = { ...structuredClone(s), id: `open${i}`, name: `Opening ${i}`, duration: 70, role: 'opening', tracks: [{ ...structuredClone(s.tracks[0]), clips: [shape(0, 70, 360, 640, col)] }] };
    const clip = nested('open0', 0, 70, 360, 640);
    s.tracks.push({ ...structuredClone(s.tracks[0]), id: 'opening', clips: [clip] });
    s.openings = { handoff: 70, clipId: clip.id, active: 'a', variants: [{ id: 'a', label: 'A', hypothesis: '', sequenceId: 'open0' }, { id: 'b', label: 'B', hypothesis: '', sequenceId: 'open1' }] };
    const first = await run(p, 'open-a.mp4');
    const q = structuredClone(p);
    activateOpening(q, 'main', 'b');
    const second = await run(q, 'open-b.mp4');
    expect(second.chunks.reused).toBe(first.chunks.total - 2);
    const at = async (f: string, sec: number) => { const r = openFrameReader(f, { width: 36, height: 64 }); const d = Buffer.from((await r.frameAt(sec)).data); r.close(); return d; };
    expect((await at(first.file, 1)).equals(await at(second.file, 1))).toBe(false);
    expect((await at(first.file, 70 / 30)).equals(await at(second.file, 70 / 30))).toBe(true);
    expect((await at(first.file, 8)).equals(await at(second.file, 8))).toBe(true);
  });
  it('survives a render process that dies', async () => {
    const p = make();
    p.sequences.main.background = '#332211';
    const { execFileSync } = await import('node:child_process');
    let killed = false;
    const r = await run(p, 'crash.mp4', {}, { onProgress: (x) => {
      if (killed || x.frame < 20) return;
      const kids = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,command=']).toString().split('\n').filter((l) => l.includes('export/src/worker.ts') && Number(l.trim().split(/\s+/)[1]) === process.pid);
      if (kids.length) { process.kill(Number(kids[0].trim().split(/\s+/)[0]), 'SIGKILL'); killed = true; }
    } });
    expect(killed).toBe(true);
    expect(r.frames).toBe(300);
  });
  it('draws parts again that a power cut left incomplete, and only those', async () => {
    const p = make(), chunks = join(dir, 'cache', 'chunks'), box = (n: number) => shape(0, n, 120, 120, '#1c5e3a');
    p.sequences.main.background = '#223344';
    const before = new Set(readdirSync(chunks));
    await run(p, 'cut-off.mp4');
    const mine = readdirSync(chunks).filter((n) => !before.has(n)).map((n) => join(chunks, n));
    truncateSync(mine[0], Math.floor(statSync(mine[0]).size * 0.6));
    writeFileSync(mine[1], Buffer.alloc(statSync(mine[1]).size));
    const again: RenderProgress[] = [], r = await run(p, 'cut-off.mp4', {}, { onProgress: (x) => again.push(x) });
    expect(r).toMatchObject({ frames: 300, chunks: { total: 7, reused: 5 } });
    expect((await inspectExport(r.file, { width: 360, height: 640, fps: 30, durationSec: 10, audio: true, container: 'mp4' })).filter((c) => c.status === 'fail')).toEqual([]);
    expect((await run(p, 'cut-off.mp4')).chunks.reused).toBe(7);

    // GIFs and picture sequences have parts too, and would come out short or with half a picture without a word.
    const q = project({ width: 120, height: 120, duration: 90, visual: [[box(90)], [text('Hi', 0, 45, 120, 120)]] });
    for (const container of ['gif', 'png'] as const) {
      const had = new Set(readdirSync(chunks)), first = await run(q, `short-${container}`, { container });
      const [part] = readdirSync(chunks).filter((n) => !had.has(n)), file = container === 'png' ? join(chunks, part, readdirSync(join(chunks, part))[3]) : join(chunks, part);
      truncateSync(file, Math.floor(statSync(file).size * 0.6));
      const second = await run(q, `short-${container}-2`, { container });
      expect(second.chunks, container).toEqual({ total: first.chunks.total, reused: first.chunks.total - 1 });
      expect(second.bytes, container).toBe(first.bytes);
    }
  });
  it('switches encoder when the first one fails, and says so', async () => {
    const p = make(), s = set(), good = await chooseFormat(s, { num: 30, den: 1 });
    p.sequences.main.duration = 60;
    const o = { project: p, projectDir: dir, sequenceId: 'main', settings: s, outFile: join(dir, 'fallback.mp4') };
    const broken = { ...good, encoder: 'broken', chunkArgs: ['-c:v', 'libx264', '-preset', 'no-such-preset'] };
    const r = await renderWith(o, broken, good);
    expect(r.encoder).toBe('libx264');
    expect(r.warnings.join()).toMatch(/broken encoder stopped working/);
    await expect(renderWith(o, broken, null)).rejects.toThrow();
  });
  it('leaves no processes behind when the program is killed', async () => {
    const { spawn, execFileSync } = await import('node:child_process'), { writeFileSync } = await import('node:fs');
    const p = make();
    p.sequences.main.background = '#0a0b0c';
    writeFileSync(join(dir, 'killed.json'), JSON.stringify(p));
    const code = `import { renderSequence } from ${JSON.stringify(join(import.meta.dirname, '../src/index.ts'))}; import { readFileSync } from 'node:fs'; await renderSequence({ project: JSON.parse(readFileSync(${JSON.stringify(join(dir, 'killed.json'))}, 'utf8')), projectDir: ${JSON.stringify(dir)}, sequenceId: 'main', settings: ${JSON.stringify(set())}, outFile: ${JSON.stringify(join(dir, 'killed.mp4'))}, onProgress: (x) => { if (x.frame > 5) console.log(x.frame); } });`;
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise<void>((ok, no) => { child.stdout.once('data', () => ok()); child.once('exit', (c) => no(new Error(`ended early with ${c}`))); });
    const kids = execFileSync('ps', ['-A', '-o', 'pid=,ppid=']).toString().trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number)).filter(([, pp]) => pp === child.pid).map(([pid]) => pid);
    expect(kids.length).toBeGreaterThan(0);
    child.kill('SIGKILL');
    const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    for (let i = 0; i < 100 && kids.some(alive); i++) await new Promise((r) => setTimeout(r, 100));
    expect(kids.filter(alive)).toEqual([]);
  });
  it('refuses to put the picture of one version on the sound of another when a file was replaced', async () => {
    const file = join(dir, 'replaced.mp4');
    copyFileSync(await cfr(), file);
    const a = await importAsset(file);
    a.name = 'take two';
    a.derived = await buildDerived(a, dir, { only: ['audio', 'proxy'] });
    const p = project({ width: 320, height: 180, duration: 15, assets: [a], visual: [[video(a.id, 0, 15, 320, 180)]] });
    copyFileSync(await vfr(), file);
    await expect(run(p, 'replaced-out.mp4', { quality: 'standard' })).rejects.toThrow(/saved under the name of “take two”/);
    await run(p, 'replaced-draft.mp4', { quality: 'draft' }); // made of working copies throughout, so nothing is mixed
    expect((await renderStill({ project: p, projectDir: dir, sequenceId: 'main', frame: 5, format: 'png' })).length).toBeGreaterThan(0);
    a.derived = {};
    await expect(run(p, 'replaced-draft2.mp4', { quality: 'draft' })).rejects.toThrow(/saved under the name/);
  });
  it('says which file is missing instead of rendering around it', async () => {
    const a = await importAsset(await cfr());
    a.file.path = '/nowhere/holiday.mp4'; a.name = 'holiday';
    const p = project({ width: 320, height: 180, duration: 30, assets: [a], visual: [[video(a.id, 0, 30, 320, 180)]] });
    await expect(run(p, 'missing.mp4')).rejects.toThrow(/holiday.*\/nowhere\/holiday\.mp4/);
  });
});

describe('formats', () => {
  const p = project({ width: 320, height: 320, duration: 45, visual: [[shape(0, 45, 160, 160, '#e04030', { transform: { x: { keys: [{ f: 0, v: 80 }, { f: 44, v: 240, ease: 'linear' }] }, y: 160, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 } })]], audio: [[synth('tap', 5, 10)]] });
  for (const container of ['webm', 'mov'] as const) it(`${container} with transparency`, async () => {
    const q = structuredClone(p);
    q.sequences.main.background = 'transparent';
    const r = await run(q, `alpha.${container}`, { container, alpha: true });
    const v = await probe(r.file);
    expect(v.video).toMatchObject({ alpha: true, width: 320, height: 320 });
    expect(v.audio).toBeDefined();
    const reader = openFrameReader(r.file, { width: 320, height: 320 }), f = await reader.frameAt(0.02);
    expect(f.data[(10 * 320 + 310) * 4 + 3]).toBeLessThan(6);
    const i = (160 * 320 + 80) * 4;
    expect(f.data[i + 3]).toBeGreaterThan(249);
    [224, 64, 48].forEach((c, k) => expect(Math.abs(f.data[i + k] - c), `${[...f.data.subarray(i, i + 4)]}`).toBeLessThan(9));
    reader.close();
  });
  it('leaves the backdrop out of a see-through export, and says so when the shots cover everything', async () => {
    const backdrop = (n: number): Clip => ({ ...shape(0, n, 320, 320, ''), kind: 'texture', texture: 'solid', colors: ['#20304a'], params: {}, seed: 1 }) as unknown as Clip;
    // Like a cut CUT directs: a ground, a card on it, and an opening that brings a ground of its own.
    const q = project({ width: 320, height: 320, duration: 40, visual: [[backdrop(40)], [shape(0, 40, 160, 160, '#e04030')], [nested('open', 0, 10, 320, 320)]] });
    q.sequences.open = { ...project({ width: 320, height: 320, duration: 10, visual: [[backdrop(10)], [shape(0, 10, 80, 80, '#40e030')]] }).sequences.main, id: 'open', role: 'opening' };
    const alphaAt = async (dir: string, n: number, x: number, y: number) => { const { loadImage, createCanvas } = await import('@napi-rs/canvas'), c = createCanvas(320, 320).getContext('2d'); c.drawImage(await loadImage(join(dir, `frame_${String(n).padStart(6, '0')}.png`)), 0, 0); return c.getImageData(x, y, 1, 1).data[3]; };
    const asked = { width: 320, height: 320, fps: 30, durationSec: 40 / 30, alpha: true, audio: false }, said = async (file: string, container: RenderSettings['container']) => (await inspectExport(file, { ...asked, container })).find((c) => c.id === 'alpha')!;
    const png = await run(q, 'see-through', { container: 'png', alpha: true });
    for (const n of [1, 30]) expect([await alphaAt(png.file, n, 310, 310), await alphaAt(png.file, n, 40, 40)], `frame ${n}`).toEqual([0, 255]);
    expect(await said(png.file, 'png')).toMatchObject({ status: 'pass', detail: expect.stringMatching(/^7\d% of the picture/) });
    for (const container of ['webm', 'mov'] as const) expect(await said((await run(q, `see-through.${container}`, { container, alpha: true })).file, container)).toMatchObject({ status: 'pass', detail: expect.stringMatching(/^7\d% of the picture/) });
    // The project itself is still the one that was exported, and a normal export keeps its ground.
    expect(png.contentHash).toBe((await run(q, 'with-ground', { container: 'png' })).contentHash);
    expect(await alphaAt(join(dir, 'with-ground'), 30, 310, 310)).toBe(255);

    Object.assign(q.sequences.main.tracks[1].clips[0], shape(0, 40, 320, 320, '#e04030'));
    q.sequences.main.tracks.pop();
    expect(await said((await run(q, 'covered.webm', { container: 'webm', alpha: true })).file, 'webm')).toMatchObject({ status: 'warn', detail: expect.stringContaining('Nothing in this file is see-through') });
  });
  it('gif', async () => {
    const r = await run(p, 'loop.gif', { container: 'gif', fps: 15 });
    const qa = await inspectExport(r.file, { width: 320, height: 320, fps: 15, durationSec: r.durationSec, audio: false, container: 'gif' });
    expect(qa.filter((c) => c.status === 'fail')).toEqual([]);
  });
  it('gif without holding every picture in memory', async () => {
    const { execFile } = await import('node:child_process');
    let most = 0, done = false;
    const watch = (async () => { while (!done) await new Promise<void>((ok) => { execFile('ps', ['-A', '-o', 'rss=,ppid=,command='], (_e, out) => { for (const l of String(out).split('\n')) { const [rss, ppid] = l.trim().split(/\s+/).map(Number); if (ppid === process.pid && l.includes('palette')) most = Math.max(most, rss / 1024); } setTimeout(ok, 20); }); }); })();
    // 300 pictures of 480×480 take 276 MB.
    const r = await run(project({ width: 480, height: 480, duration: 300, visual: [[shape(0, 300, 200, 200, '#e04030', { transform: { x: { keys: [{ f: 0, v: 80 }, { f: 299, v: 400, ease: 'linear' }] }, y: 160, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 } })]] }), 'long.gif', { container: 'gif' });
    done = true;
    await watch;
    expect(r.frames).toBe(300);
    expect(most).toBeGreaterThan(10);
    expect(most).toBeLessThan(180);
    expect(readdirSync(dir).filter((n) => n.includes('.part-'))).toEqual([]);
  });
  it('png sequence', async () => {
    const r = await run(p, 'pictures', { container: 'png', alpha: true, scale: 0.5 });
    expect(readdirSync(r.file)).toHaveLength(45);
    expect(readdirSync(r.file)[0]).toBe('frame_000001.png');
    expect((await probe(join(r.file, 'frame_000001.png'))).image).toMatchObject({ width: 160, height: 160 });
  });
  it('refuses transparency in MP4 with a way out', async () => { await expect(run(p, 'no.mp4', { alpha: true })).rejects.toThrow(/cannot store transparency/); });
  it('a still matches the exported frame', async () => {
    const r = await run(p, 'still.mp4', { quality: 'max' });
    const png = await renderStill({ project: p, projectDir: dir, sequenceId: 'main', frame: 30, format: 'png' });
    const { loadImage, createCanvas } = await import('@napi-rs/canvas');
    const c = createCanvas(320, 320), x = c.getContext('2d');
    x.drawImage(await loadImage(png), 0, 0);
    const a = x.getImageData(0, 0, 320, 320).data, reader = openFrameReader(r.file, { width: 320, height: 320 }), b = (await reader.frameAt(1.01)).data;
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
    reader.close();
    expect(sum / a.length).toBeLessThan(1.5);
    expect(statSync(r.file).size).toBeGreaterThan(1000);
    expect(readFileSync(r.file).subarray(0, 4000).includes('moov')).toBe(true);
  });
});
