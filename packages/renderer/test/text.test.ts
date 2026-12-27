import { existsSync } from 'node:fs';
import { createCanvas } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import { captionClips, FPS_30, makeTrack, PLATFORMS, safeArea, type CaptionClip } from '@cut/core';
import { clipBounds, defaultCaptionArea, FONTS } from '../src/index.ts';
import { cacheFor } from '../src/cache.ts';
import { wordTimes } from '../src/captions.ts';
import { fontString } from '../src/fonts.ts';
import { fontPath } from '../src/node.ts';
import { layoutText, textWidth, type LayoutInput, type TextLayout } from '../src/text-layout.ts';
import type { Env } from '../src/types.ts';
import { clip, project, sequence, style, testHost, text } from './scene.ts';
import { close, draw } from './draw.ts';

const host = testHost();
const env = () => ({ cache: cacheFor(host), report: { missing: [], warnings: [] } }) as unknown as Env;
const lay = (o: Partial<LayoutInput>, e = env()): TextLayout => layoutText(e, { text: 'Six friends. Eight weekends. Can we even go?', style: style(), maxWidth: 900, ...o });
const lines = (l: TextLayout): string[] => l.lines.map((n) => n.words.map((w) => w.runs.map((r) => r.text).join('')).join(' '));

describe('fonts', () => {
  it('lists only files that are installed', () => { for (const f of FONTS) expect(existsSync(fontPath(f)), `${f.family} ${f.weight}`).toBe(true); });
  it('draws each weight with its own file', () => {
    const w = [400, 700, 900].map((weight) => textWidth(env(), { family: 'DM Sans', weight, italic: false }, 100, 'Hamburgefonts'));
    expect(new Set(w.map((x) => x.toFixed(1))).size).toBe(3);
  });
  it('replaces an unknown font and says so', () => {
    const e = env();
    lay({ style: style({ family: 'Playfair Display' }) }, e);
    expect(e.report.warnings).toEqual(['The font Playfair Display is not one CUT ships. Source Serif 4 is used instead.']);
  });
});

describe('layout', () => {
  it('breaks where the sentence breaks and stays inside the width', () => {
    const l = lay({});
    expect(lines(l)).toEqual(['Six friends.', 'Eight weekends.', 'Can we even go?']);
    for (const n of l.lines) { expect(n.width).toBeLessThanOrEqual(900); expect(n.x + n.width / 2).toBeCloseTo(450, 3); }
  });
  it('balances lines instead of leaving one word alone', () => {
    const l = lay({ text: 'We tried every weekend in the calendar until one worked', style: style({ size: 70 }), maxWidth: 1000 });
    const w = l.lines.map((n) => n.width);
    expect(l.lines.length).toBeGreaterThan(1);
    expect(Math.min(...w) / Math.max(...w)).toBeGreaterThan(0.7);
  });
  it('shrinks to fit the allowed lines and reports what still does not fit', () => {
    const e = env(), l = lay({ maxLines: 2 }, e);
    expect(l.lines).toHaveLength(2);
    expect(l.size).toBeLessThan(104);
    expect(e.report.warnings).toEqual([]);
    lay({ text: 'Supercalifragilisticexpialidocious', maxWidth: 200 }, e);
    expect(e.report.warnings[0]).toMatch(/wider than its text box/);
  });
  it('keeps typed line breaks, upper case and coloured ranges', () => {
    const l = lay({ text: 'one two\nthree', style: style({ uppercase: true }), spans: [{ from: 5, to: 7, color: '#ff0000' }] });
    expect(lines(l)).toEqual(['ONE TWO', 'THREE']);
    expect(l.lines[0].words[1].runs.map((r) => [r.text, r.color])).toEqual([['T', undefined], ['WO', '#ff0000']]);
  });
  it('breaks Japanese without spaces and runs Arabic from the right', () => {
    const ja = lay({ text: '六人の友達と八つの週末、本当に行けるの？', style: style({ family: 'Noto Sans', size: 100 }), maxWidth: 800 });
    expect(ja.lines.length).toBeGreaterThan(1);
    for (const n of ja.lines) expect(n.words[0].runs[0].text).not.toMatch(/^[、？]/);
    const ar = lay({ text: 'مرحبا بالعالم', style: style({ size: 60 }) });
    expect(ar.lines[0].words[0].x).toBeGreaterThan(ar.lines[0].words[1].x);
  });
  it('wraps the same at every preview size', () => {
    const p = project();
    sequence(p, [[text('t', 'When you’re the only one planning the group trip')]]);
    const ink = (k: number) => { const s = draw(p, 30, { scale: k }), rows = new Set<number>(); for (let y = 0; y < 1920; y += 8) for (let x = 0; x < 1080; x += 4) if (s.at(x, y)[0] > 200) rows.add(Math.round(y / 40)); return [...rows].join(); };
    expect(ink(0.5)).toBe(ink(1));
  });
});

describe('text on screen', () => {
  it('puts punctuation, numbers and names in Hebrew and Arabic lines where a browser puts them', () => {
    // The canvas orders a whole line by the Unicode rules when it draws it in one go; CUT draws word by word.
    const font = { family: 'DM Sans', weight: 800, size: 60 }, ink = (d: Uint8ClampedArray) => Array.from({ length: d.length / 4 }, (_, i) => d[i * 4] > 127);
    for (const t of ['זה עובד!', 'הצטרפו עכשיו, בחינם.', '«(סוף)»', 'جرب الموقع الآن!', 'السعر 2.40, أرخص.', 'פתחו את Google Maps עכשיו.', 'גם iPhone 15 כאן.', 'מותג CUT, חדש!', 'Say שלום עולם today.', 'She said שלום.']) {
      const p = project(), c = createCanvas(1080, 200), x = c.getContext('2d');
      sequence(p, [[text('t', t, { maxWidth: 1000, style: style({ ...font, tracking: 0 }), transform: { x: 540, y: 100, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 } })]], { width: 1080, height: 200, background: '#000000' });
      const { data } = draw(p, 30);
      x.fillStyle = '#000'; x.fillRect(0, 0, 1080, 200);
      x.fillStyle = '#fff'; x.font = fontString({ family: 'DM Sans', weight: 800, italic: false }, 60); x.textAlign = 'center'; x.direction = /^[A-Z]/.test(t) ? 'ltr' : 'rtl';
      x.fillText(t, 540, 100 + layoutText(env(), { text: 'H', style: style({ ...font }), maxWidth: 900 }).cap / 2);
      const a = ink(data), b = ink(x.getImageData(0, 0, 1080, 200).data);
      let both = 0, either = 0;
      a.forEach((v, i) => { if (v && b[i]) both++; if (v || b[i]) either++; });
      expect(both / either, t).toBeGreaterThan(0.8);
    }
  });
  it('places the coloured parts of a right-to-left word from its right edge', () => {
    const [w] = lay({ text: 'עובד!', style: style({ size: 60 }), spans: [{ from: 0, to: 4, color: '#ff0000' }] }).lines[0].words;
    expect(w.runs.map((r) => r.text)).toEqual(['עובד', '!']);
    expect(w.runs[1].x).toBeCloseTo(0, 3);
    expect(w.runs[0].x).toBeGreaterThan(w.runs[1].x);
  });
  it('reports tight bounds in sequence pixels', () => {
    const p = project();
    sequence(p, [[text('t', 'Hi', { transform: { x: 90, y: 300, scale: 1, rotation: 0, anchor: [0, 0], opacity: 1 }, style: style({ align: 'left' }) })]]);
    const b = clipBounds(p, 'main', 't', 0, host)!;
    expect(b[0]).toBeCloseTo(90, 0);
    expect(b[2]).toBeLessThan(140);
    expect(b[1]).toBeGreaterThanOrEqual(300);
    expect(clipBounds(p, 'main', 't', 500, host)).toBeNull();
  });
  it('finishes a staggered entrance early enough to be read', () => {
    const p = project(), long = 'one two three four five six seven eight nine ten';
    sequence(p, [[text('t', long, { duration: 40, animIn: { type: 'rise', frames: 14, stagger: 30, by: 'word' } })]]);
    const moving = draw(p, 22, { scale: 0.25 }).data, resting = draw(p, 38, { scale: 0.25 }).data;
    expect(Buffer.from(moving).equals(Buffer.from(resting))).toBe(true);
  });
});

describe('captions', () => {
  const words = ['Okay,', 'who', 'books', 'it?'].map((t, i) => ({ text: t, t0: i * 0.5, t1: i * 0.5 + 0.4 }));
  const cue = (o: Partial<CaptionClip> = {}): CaptionClip => ({ ...captionClips(words, FPS_30)[0], ...o });

  it('defaults to a place no platform covers', () => {
    const { y, maxWidth } = defaultCaptionArea(1080, 1920);
    for (const p of Object.values(PLATFORMS)) {
      const s = safeArea(p.id, 1080, 1920);
      expect(540 - maxWidth / 2).toBeGreaterThanOrEqual(s.x - 0.01);
      expect(540 + maxWidth / 2).toBeLessThanOrEqual(s.x + s.w + 0.01);
      expect(y + 100).toBeLessThanOrEqual(s.y + s.h);
    }
  });
  it('is centred on captionY', () => {
    const p = project();
    sequence(p, [[]], {}, [makeTrack('caption', 'C', [cue({ id: 'c' })], { captionY: 700, captionStyle: style({ size: 80 }) })]);
    const b = clipBounds(p, 'main', 'c', 0, host)!;
    expect(b[1] + b[3] / 2).toBeCloseTo(700, -1);
    expect(b[0] + b[2] / 2).toBeCloseTo(540, 0);
  });
  it('highlights exactly the word being spoken', () => {
    const p = project();
    sequence(p, [[]], { background: '#000000' }, [makeTrack('caption', 'C', [cue()], { captionY: 900, captionMaxWidth: 1000, captionStyle: style({ size: 90, highlight: { mode: 'box', color: '#0000ff', textColor: '#ffffff' } }) })]);
    const blueCentre = (f: number) => { const s = draw(p, f, { scale: 0.5 }); let sum = 0, n = 0; for (let x = 0; x < 1080; x += 2) for (let y = 840; y < 960; y += 10) { const [r, , b] = s.at(x, y); if (b > 200 && r < 60) { sum += x; n++; } } return n ? sum / n : null; };
    const xs = [8, 23, 38, 53].map(blueCentre);
    expect(xs.every((x) => x !== null)).toBe(true);
    expect([...xs].sort((a, b) => a! - b!)).toEqual(xs);
  });
  it('keeps word timing when the text was corrected by hand', () => {
    const c = cue({ text: 'Okay, who is booking it?' }), t = wordTimes(c);
    expect(t).toHaveLength(5);
    expect(t[0].f0).toBe(c.words[0].f0);
    expect(t[1].f0).toBe(c.words[1].f0);
    expect(t[4].f0).toBe(c.words[3].f0);
    for (let i = 1; i < t.length; i++) expect(t[i].f0).toBeGreaterThanOrEqual(t[i - 1].f0);
  });
  it('can be left out, or drawn alone on a clear background', () => {
    const p = project();
    sequence(p, [[clip('shape', 's', { shape: 'rect', fill: '#ff0000' })]], {}, [makeTrack('caption', 'C', [cue()], { captionY: 900, captionStyle: style({ size: 90 }) })]);
    expect(close(draw(p, 5, { captions: 'none' }).at(540, 900), [255, 0, 0, 255])).toBe(true);
    const only = draw(p, 5, { captions: 'only' });
    expect(only.at(10, 10)[3]).toBe(0);
    expect(only.data.some((v, i) => i % 4 === 3 && v === 255)).toBe(true);
  });
});
