/** Test pictures drawn from code: a phone-sized page with a calendar, and a "photo". Nothing here ships. */
import { createCanvas } from '@napi-rs/canvas';
import { Clip as ClipSchema, createProject, makeSequence, makeTrack, type Capture, type CaptureClip, type Clip, type Project, type Sequence, type TextClip, type TextStyle, type Track } from '@cut/core';
import { nodeHost, registerFonts } from '../src/node.ts';
import type { FrameRequest, RenderHost } from '../src/index.ts';

registerFonts();
export const PAGE = { w: 390, h: 844, dpr: 3 };

export function drawPage(state: number): HTMLCanvasElement {
  const c = createCanvas(PAGE.w * PAGE.dpr, PAGE.h * PAGE.dpr), x = c.getContext('2d') as unknown as CanvasRenderingContext2D;
  x.scale(PAGE.dpr, PAGE.dpr);
  x.fillStyle = '#fbfaf7'; x.fillRect(0, 0, PAGE.w, PAGE.h);
  x.fillStyle = '#1d1f27'; x.font = '700 26px "DM Sans"'; x.fillText('Which weekend works?', 24, 78);
  x.fillStyle = '#6b7080'; x.font = '400 15px "DM Sans"'; x.fillText('Tap everyone who is coming.', 24, 104);
  ['Ana', 'Ben', 'Chloe', 'Dev', 'Ema', 'Finn'].forEach((n, i) => {
    const px = 24 + (i % 3) * 118, py = 128 + Math.floor(i / 3) * 52, on = i < state;
    x.fillStyle = on ? '#2f5bff' : '#ffffff'; x.strokeStyle = on ? '#2f5bff' : '#d8dae2'; x.lineWidth = 1.2;
    x.beginPath(); x.roundRect(px, py, 106, 42, 21); x.fill(); x.stroke();
    x.fillStyle = on ? '#fff' : '#1d1f27'; x.font = '500 16px "DM Sans"'; x.fillText(n, px + 36, py + 27);
  });
  for (let i = 0; i < 8; i++) {
    const px = 24 + (i % 2) * 175, py = 258 + Math.floor(i / 2) * 118, good = state >= 6 ? i === 5 : i % (state + 1) !== 1;
    x.fillStyle = good ? '#e8f6ec' : '#f1f1f4'; x.beginPath(); x.roundRect(px, py, 165, 106, 14); x.fill();
    x.fillStyle = good ? '#17633a' : '#a3a6b3'; x.font = '700 20px "DM Sans"'; x.fillText(`${6 + i * 7 > 30 ? 'May' : 'April'} ${((5 + i * 7) % 30) + 1}`, px + 16, py + 40);
    x.font = '400 14px "DM Sans"'; x.fillText(good ? 'Everyone is free' : `${1 + (i % 3)} can’t make it`, px + 16, py + 66);
  }
  return c as unknown as HTMLCanvasElement;
}
export function drawPhoto(w = 1600, h = 1200, t = 0): HTMLCanvasElement {
  const c = createCanvas(w, h), x = c.getContext('2d') as unknown as CanvasRenderingContext2D;
  const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#f3b27a'); g.addColorStop(0.55, '#c8646b'); g.addColorStop(1, '#2b2545'); x.fillStyle = g; x.fillRect(0, 0, w, h);
  x.fillStyle = '#ffe9b8'; x.beginPath(); x.arc(w * (0.62 + t * 0.05), h * 0.36, h * 0.12, 0, 7); x.fill();
  for (let i = 0; i < 5; i++) { x.fillStyle = `rgba(${30 + i * 6},${22 + i * 5},${52 - i * 6},${0.5 + i * 0.12})`; x.beginPath(); x.moveTo(0, h); for (let k = 0; k <= 20; k++) x.lineTo((k / 20) * w, h * (0.5 + i * 0.1) + Math.sin(k * 1.3 + i * 2) * h * 0.06); x.lineTo(w, h); x.fill(); }
  x.fillStyle = '#d8a07c'; x.beginPath(); x.ellipse(w * 0.35, h * 0.52, h * 0.11, h * 0.15, 0, 0, 7); x.fill(); x.fillStyle = '#28324f'; x.beginPath(); x.ellipse(w * 0.35, h * 0.9, h * 0.24, h * 0.27, 0, 0, 7); x.fill();
  return c as unknown as HTMLCanvasElement;
}

export const TAPS = [0, 1, 2, 3, 4, 5].map((i) => ({ t: 0.8 + i * 0.7, x: 24 + (i % 3) * 118 + 53, y: 128 + Math.floor(i / 3) * 52 + 21 }));
export const capture: Capture = {
  id: 'cap1', name: 'Pick a weekend', url: 'http://localhost:4300/', finalUrl: 'http://localhost:4300/', pageTitle: 'Trip picker', capturedAt: '2026-01-01T00:00:00Z',
  viewport: { width: PAGE.w, height: PAGE.h, dpr: PAGE.dpr, mobile: true }, script: [],
  frames: [{ t: 0, file: '0.png', hash: 'h0' }, ...TAPS.map((p, i) => ({ t: p.t + 0.08, file: `${i + 1}.png`, hash: `h${i + 1}` }))],
  durationSec: 7,
  events: TAPS.map((p, i) => ({ t: p.t, type: 'tap' as const, stepId: `s${i}`, point: [p.x, p.y] as [number, number] })),
  anchors: [{ id: 'result', target: { selector: '#r' }, label: 'Result', track: [{ t: 0, rect: [199, 494, 165, 106] }], text: [] }, { id: 'title', target: { selector: 'h1' }, label: 'Title', track: [{ t: 0, rect: [24, 54, 262, 30] }], text: [] }],
  layers: [], fingerprint: { text: '', dom: '', style: '', resources: [] }, status: 'ok', issues: [],
};

export function project(): Project {
  const p = createProject('Test', {}, 'prj_test');
  p.captures[capture.id] = capture;
  p.assets.photo = { id: 'photo', kind: 'image', name: 'photo', origin: 'generated', file: { path: '/x', scope: 'original' }, image: { width: 1600, height: 1200, alpha: false }, derived: {}, offline: false, rights: { provenance: 'test', allowed: {} }, tags: [], testAsset: true, meta: {} };
  p.assets.clip = { ...p.assets.photo, id: 'clip', kind: 'video', video: { width: 1600, height: 1200, rotation: 0, durationSec: 10, fps: 30, vfr: false, startSec: 0, hdr: false, alpha: false } };
  return p;
}
const pictures = new Map<string, HTMLCanvasElement>();
export function picture(r: FrameRequest): HTMLCanvasElement | null {
  const key = r.type === 'capture' ? `c${r.frame}` : r.type === 'video' ? `v${Math.round(r.sec * 10)}` : r.type === 'image' && r.assetId === 'photo' ? 'photo' : '';
  if (!key) return null;
  let c = pictures.get(key);
  if (!c) { c = r.type === 'capture' ? drawPage(r.frame) : drawPhoto(1600, 1200, r.type === 'video' ? r.sec : 0); pictures.set(key, c); }
  return c;
}
export const testHost = (): RenderHost => nodeHost(picture);

const T = { x: 540, y: 960, scale: 1, rotation: 0, anchor: [0.5, 0.5] as [number, number], opacity: 1 };
const base = (id: string, start: number, duration: number) => ({ id, name: id, start, duration, locked: false, enabled: true, transform: { ...T }, blend: 'normal' as const, effects: [] });
export const style = (o: Partial<TextStyle> = {}): TextStyle => ({ family: 'DM Sans', weight: 800, italic: false, size: 104, lineHeight: 1.06, tracking: -0.02, color: '#ffffff', align: 'center', uppercase: false, ...o });
export const text = (id: string, t: string, o: Partial<TextClip> = {}): TextClip => ({ ...base(id, 0, 60), kind: 'text', text: t, style: style(), maxWidth: 900, spans: [], role: 'hook', ...o });
export const shot = (id: string, o: Partial<CaptureClip> = {}): CaptureClip => ({ ...base(id, 0, 180), kind: 'capture', captureId: 'cap1', timeMap: [{ f: 0, s: 0 }, { f: 180, s: 6 }], box: [1080, 1920], view: [195, 347, 390], pointer: { style: 'touch', color: '#ffffff', size: 1, travel: 12 }, device: 'none', radius: 0, highlights: [], ...o });
export const clip = <K extends Clip['kind']>(kind: K, id: string, o: object): Clip => ClipSchema.parse({ ...base(id, 0, 60), kind, box: [1080, 1920], ...o });
export function sequence(p: Project, clips: Clip[][], o: Partial<Sequence> = {}, captions: Track[] = []): Sequence {
  const s = { ...makeSequence({ id: 'main', name: 'Main', width: 1080, height: 1920, duration: 180, background: '#14161d', tracks: [...clips.map((c, i) => makeTrack('visual', `V${i + 1}`, c)), ...captions] }), ...o };
  p.sequences[s.id] = s;
  return s;
}
