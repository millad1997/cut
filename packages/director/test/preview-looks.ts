/**
 * Draws every look with real pictures at phone size, for judging by eye:
 *   node packages/director/test/preview-looks.ts <website.png> <footage.png> <out folder> [destination]
 * Writes one strip per look (headline, body, step) and a contact sheet.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Capture, createProject, type Asset, type Destination, type Project, type Rect } from '@cut/core';
import { renderFrame } from '@cut/renderer';
import { nodeHost } from '@cut/renderer/node.ts';
import { createCanvas, loadImage, type Canvas } from '@napi-rs/canvas';
import { CutBuilder, LOOKS } from '../src/index.ts';

const [ui, photo, out, dest = 'tiktok'] = process.argv.slice(2);
if (!ui || !photo || !out) throw new Error('Usage: preview-looks.ts <website.png> <footage.png> <out folder> [tiktok|reels|shorts|web]');
mkdirSync(out, { recursive: true });
const pictures = { ui: await loadImage(ui), photo: await loadImage(photo) };
const host = nodeHost((r) => (r.type === 'capture' ? pictures.ui : pictures.photo) as unknown as CanvasImageSource);

const viewport = { width: 390, height: 844, dpr: 3, mobile: true };
const capture = Capture.parse({ id: 'cap', name: 'Date picker', url: 'http://localhost', finalUrl: 'http://localhost', capturedAt: '2026-01-01', viewport, script: [], frames: [{ t: 0, file: 'x.png', hash: 'x' }], durationSec: 8, events: [{ t: 1.2, type: 'tap', point: [120, 494] }], anchors: [], fingerprint: { text: '', dom: '', style: '' } });
const footage = { id: 'vid', kind: 'image', name: 'Interview', origin: 'import', file: { path: 'x', scope: 'original' }, image: { width: pictures.photo.width, height: pictures.photo.height, alpha: false }, derived: {}, offline: false, rights: { provenance: 'preview', allowed: {} }, tags: [], testAsset: true, meta: {} } as Asset;

const size = dest === 'web' ? { width: 1920, height: 1080 } : { width: 1080, height: 1920 };
const project: Project = { ...createProject('Preview', {}, 'prj_preview'), captures: { cap: capture }, assets: { vid: footage } };
const say = (text: string, at: number, each = 0.32) => text.split(' ').map((w, i) => ({ text: w, t0: at + i * each, t1: at + (i + 1) * each - 0.03 }));

const W = dest === 'web' ? 640 : 360, H = Math.round((W * size.height) / size.width);
const strips: Canvas[] = [];
for (const look of Object.values(LOOKS)) {
  const b = new CutBuilder({ project, look: look.id, destination: dest as Destination, size, name: look.label, scope: 'pv' });
  const rows: Rect = [14, 188, 362, 342], result: Rect = [14, 543, 362, 124];
  b.captureClip('cap', { from: 0, to: 2.6, view: b.viewFor('cap', rows, { withHook: true }) });
  b.hook('Six friends. Eight weekends. Can we even go?', { at: 0, to: 2.5, emphasis: 'Eight weekends' });
  b.imageClip('vid', { dur: 3 });
  b.captionsFromWords(say('Everybody said they were free in May, and nobody was.', 2.8));
  const third = b.captureClip('cap', { from: 2, to: 5, view: b.viewFor('cap', result, { withHook: true }), highlights: [{ rect: result, style: 'ring', from: 0.6 }] });
  b.step(3, 'Tap the last person', { at: 5.7, to: 8.4 });
  b.callout('One left', { at: 6.4, to: 8.4, near: b.locate(third, result, 7) });
  const { sequence, warnings } = b.build();
  const p: Project = { ...project, sequences: { [sequence.id]: sequence } };
  const times = [0.12, 1.4, 4.3, 7.4], strip = createCanvas(W * times.length + 12 * (times.length - 1), H), c = strip.getContext('2d');
  times.forEach((t, i) => {
    const full = createCanvas(size.width, size.height);
    const report = renderFrame(full.getContext('2d') as unknown as CanvasRenderingContext2D, p, sequence.id, b.frame(t), host);
    for (const w of [...report.warnings, ...report.missing.map((m) => `missing ${JSON.stringify(m)}`)]) console.log(`${look.id} @${t}: ${w}`);
    if (i > 0) writeFileSync(join(out, `${look.id}-${i}.png`), full.toBuffer('image/png'));
    c.imageSmoothingQuality = 'high'; c.drawImage(full, i * (W + 12), 0, W, H);
  });
  warnings.forEach((w) => console.log(`${look.id}: ${w}`));
  writeFileSync(join(out, `${look.id}.png`), strip.toBuffer('image/png'));
  strips.push(strip);
}
const sheet = createCanvas(strips[0].width * 2 + 40, Math.ceil(strips.length / 2) * (H + 24)), s = sheet.getContext('2d');
s.fillStyle = '#777'; s.fillRect(0, 0, sheet.width, sheet.height);
strips.forEach((x, i) => s.drawImage(x, (i % 2) * (x.width + 40), Math.floor(i / 2) * (H + 24)));
writeFileSync(join(out, 'sheet.png'), sheet.toBuffer('image/png'));
