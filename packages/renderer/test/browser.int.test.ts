import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { captionClips, FPS_30, makeTrack } from '@cut/core';
import { difference, inNode, openBrowser } from './browser.ts';
import { clip, project, sequence, shot, style, text } from './scene.ts';

/** The promise behind “one renderer”: what the preview shows is what the export contains. */
describe.each([{ name: 'Chromium', noFilter: false }, { name: 'a browser without ctx.filter (older Safari)', noFilter: true }])('Node and $name', ({ noFilter }) => {
  let browser: Awaited<ReturnType<typeof openBrowser>>;
  beforeAll(async () => { browser = await openBrowser({ noFilter }); });
  afterAll(async () => { await browser?.close(); });

  const words = 'Six friends. Eight weekends. Can we even go?'.split(' ').map((t, i) => ({ text: t, t0: i * 0.3, t1: i * 0.3 + 0.26 }));
  const at = (y: number, o = {}) => ({ x: 540, y, scale: 1, rotation: 0, anchor: [0.5, 0.5] as [number, number], opacity: 1, ...o });

  it('draw pictures, devices, pointers and effects alike', async () => {
    const p = project();
    sequence(p, [
      [clip('texture', 'bg', { texture: 'mesh', colors: ['#f6d9c2', '#c9d7ff', '#f3f0e8'] })],
      [clip('image', 'i', { assetId: 'photo', box: [900, 500], transform: at(300, { rotation: 4 }), effects: [{ id: 'b', type: 'blur', params: { radius: 24 } }, { id: 'c', type: 'color', params: { contrast: 0.3 } }, { id: 's', type: 'drop-shadow' }] })],
      [shot('s', { device: 'phone', box: [560, 1212], view: [195, 422, 390], transform: at(1200, { rotY: 20 }) })],
    ]);
    const d = difference(inNode(p, 30), await browser.render(p, 30));
    expect(d.mean).toBeLessThan(noFilter ? 1 : 0.1);
    expect(d.over).toBeLessThan(0.001);
  });

  it('set the same text in the same places', async () => {
    const p = project();
    sequence(p, [[clip('texture', 'bg', { texture: 'solid', colors: ['#26304a'] })], [text('t', 'Six friends. Eight weekends. Can we even go?', { transform: at(600), style: style({ shadow: { color: 'rgba(0,0,0,0.6)', blur: 30, x: 0, y: 8 } }) })]], {}, [makeTrack('caption', 'C', captionClips(words, FPS_30))]);
    const node = inNode(p, 40), chrome = await browser.render(p, 40), d = difference(node, chrome);
    expect(chrome.report.warnings).toEqual([]);
    // Letter edges are smoothed slightly differently; anything more would mean a shifted word.
    expect(d.mean).toBeLessThan(1);
    expect(d.over).toBeLessThan(0.012);
  });
});
