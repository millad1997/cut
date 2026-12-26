import { createCanvas } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import { likeness, planes, verdictOf } from '../src/compare.ts';

/** A mostly empty page with a heading, rows and one result. */
function page(o: { result?: string; tint?: string; dx?: number; row?: number } = {}) {
  const c = createCanvas(400, 600), g = c.getContext('2d');
  g.fillStyle = '#f4f5ef'; g.fillRect(0, 0, 400, 600);
  g.translate(o.dx ?? 0, 0);
  g.fillStyle = '#14251e'; g.font = '600 26px sans-serif'; g.fillText('Find the weekend', 20, 50);
  for (let i = 0; i < (o.row ?? 5); i++) { g.fillStyle = '#b7d8c8'; g.fillRect(20, 90 + i * 44, 360, 34); }
  g.fillStyle = o.tint ?? '#173b2f'; g.fillRect(20, 400, 360, 90);
  g.fillStyle = '#fff'; g.font = '700 34px sans-serif'; g.fillText(o.result ?? '2 weekends', 36, 460);
  return planes(g.getImageData(0, 0, 400, 600).data, 400, 600);
}
const blank = (v: number) => planes(new Uint8ClampedArray(400 * 600 * 4).fill(v), 400, 600);

describe('telling pages apart', () => {
  it('calls the same page the same, also with slightly different smoothing', () => {
    expect(verdictOf(likeness(page(), page()))).toBe('matched');
    for (const dx of [0.4, 0.5, 1]) { const l = likeness(page(), page({ dx })); expect(l.differs).toEqual([]); expect(verdictOf(l)).toBe('matched'); }
    expect(verdictOf(likeness(page(), page({ dx: 6 })))).not.toBe('matched');
  });
  it('notices a changed result on an otherwise equal page, and says where', () => {
    const l = likeness(page(), page({ result: 'No overlap' }));
    expect(verdictOf(l)).not.toBe('matched');
    expect(l.differs[0][1]).toBeGreaterThan(400);
    expect(l.differs[0][1] + l.differs[0][3]).toBeLessThan(500);
  });
  it('notices a colour change at equal brightness, and missing parts', () => {
    expect(verdictOf(likeness(page(), page({ tint: '#7a2f22' })))).not.toBe('matched');
    expect(verdictOf(likeness(page(), page({ row: 3 })))).not.toBe('matched');
  });
  it('notices one cell of a table that changed colour', () => {
    const cell = (free: boolean) => { const c = createCanvas(300, 300), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 300, 300); for (let i = 0; i < 49; i++) { g.fillStyle = i % 3 && !(i === 25 && free) ? '#b7d8c8' : '#e6eae1'; g.fillRect(6 + (i % 7) * 42, 6 + Math.floor(i / 7) * 42, 29, 36); } return planes(g.getImageData(0, 0, 300, 300).data, 300, 300); };
    expect(verdictOf(likeness(cell(false), cell(false)))).toBe('matched');
    expect(verdictOf(likeness(cell(false), cell(true)))).not.toBe('matched');
  });
  it('never calls an empty page a match for a full one, and says when both are empty', () => {
    expect(verdictOf(likeness(page(), blank(255)))).toBe('different');
    expect(likeness(blank(255), blank(255))).toMatchObject({ blank: true });
  });
});
