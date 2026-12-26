import { createCanvas } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import { renderFrame, type RenderHost } from '@cut/renderer';
import { compareShots, likeness, planes, verdictOf } from '../src/compare.ts';
import { pagesAt } from '../src/pages.ts';
import { clip, film, project } from './helpers.ts';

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

describe('the swap in the picture', () => {
  /** A filmed page of 400×800 at two pixels per point, drawn into a real frame of the film by CUT's renderer. */
  const shoot = async (transform: object) => {
    const c = createCanvas(800, 1600), g = c.getContext('2d');
    g.fillStyle = '#f4f5ef'; g.fillRect(0, 0, 800, 1600);
    for (let i = 0; i < 16; i++) { g.fillStyle = i % 2 ? '#173b2f' : '#b7d8c8'; g.fillRect(40 + (i % 3) * 60, 30 + i * 98, 600, 60); g.fillStyle = '#7a2f22'; g.font = '700 44px sans-serif'; g.fillText(`Row ${i}`, 60, 78 + i * 98); }
    const p = project([film([clip({ transform: { ...clip().transform, ...transform }, pointer: { style: 'none', color: '#fff', size: 1, travel: 12 } })])]), out = createCanvas(1080, 1920);
    const host = { createCanvas: (w: number, h: number) => createCanvas(w, h), image: () => c } as unknown as RenderHost;
    renderFrame(out.getContext('2d') as never, p, 'seq_a', 30, host);
    const [page] = pagesAt(p, 'seq_a', 30), live = c.toBuffer('image/png');
    return { measure: (placement = page.placement) => compareShots({ live, filmed: live, window: { width: 400, height: 800 }, filmedScroll: 0, filmedDensity: 2, placement, frame: out.toBuffer('image/png'), frameSize: { width: 1080, height: 1920 } }), placement: page.placement! };
  };
  it('changes nothing when the page lies where the film has it, straight, turned or tilted', async () => {
    for (const t of [{}, { rotation: 8 }, { rotY: 24, rotX: 10 }, { skewX: 6, scale: 0.8 }]) { const s = await shoot(t); expect((await s.measure()).swap, JSON.stringify(t)).toBeLessThan(0.006); }
  });
  it('shows a page that lies a little off', async () => {
    const s = await shoot({ rotY: 24 }), q = s.placement.quad!;
    expect((await s.measure({ ...s.placement, quad: [[q[0][0], q[0][1] + 24], q[1], q[2], q[3]] })).swap).toBeGreaterThan(0.02);
  });
});
