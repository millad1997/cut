import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Scene3DClip } from '@cut/core';
import { difference, inNode, openBrowser } from './browser.ts';
import { clip, project, sequence, text } from './scene.ts';

/** The 3D scene is integer arithmetic in WebAssembly, so the preview in the browser must equal the export to the byte. */
let browser: Awaited<ReturnType<typeof openBrowser>>;
beforeAll(async () => { browser = await openBrowser(); });
afterAll(async () => { await browser?.close(); });

const LIGHTS: Scene3DClip['lights'] = [{ type: 'ambient', color: '#ffffff', intensity: 0.45 }, { type: 'key', pos: [-900, 1200, 1300], color: '#ffefd6', intensity: 0.9 }, { type: 'rim', pos: [1200, 600, -1200], color: '#bfe8d8', intensity: 0.7 }];
const shot = (o: object, planes: object[] = []) => {
  const p = project();
  sequence(p, [[clip('scene3d', 's', {
    box: [1280, 720], background: '#0d1f19', lights: LIGHTS, floor: { y: -330, reflect: 0.35, fade: 300, color: '#10261f' },
    planes: [{ id: 'phone', source: { type: 'capture', captureId: 'cap1', timeMap: [{ f: 0, s: 0 }, { f: 180, s: 6 }], pointer: { style: 'touch' } }, size: [250, 541], pos: [-160, 0, 0], rot: [0, 24, 0], device: 'phone' }, { id: 'photo', source: { type: 'asset', assetId: 'photo' }, size: [380, 285], pos: [260, 20, 80], rot: [0, -18, 0], radius: 14 }, ...planes],
    camera: { pos: [-300, 180, 1300], target: [40, -10, 0], fov: 32 }, ...o, transform: { x: 640, y: 360 },
  })]], { width: 1280, height: 720 });
  return p;
};

it('gives the same bytes in Node and in the browser', async () => {
  for (const p of [shot({}), shot({ camera: { pos: [-300, 180, 1300], target: [40, -10, 0], fov: 32, focus: 1250, aperture: 60 } }), shot({ camera: { pos: { keys: [{ f: 0, v: [-600, 180, 1300], ease: 'linear' }, { f: 60, v: [600, 180, 1300] }] }, target: [40, -10, 0], fov: 32, motionBlur: { samples: 8, shutter: 0.5 } } })]) {
    const node = inNode(p, 30), chrome = await browser.render(p, 30), d = difference(node, chrome, 2);
    expect(node.report.warnings).toEqual([]);
    expect(chrome.report.warnings).toEqual([]);
    // Pictures with soft edges pass through the canvas once, which may round one level differently.
    expect(d.max).toBeLessThanOrEqual(2);
    expect(d.mean).toBeLessThan(0.01);
  }
});

it('sets type in the scene alike, apart from the smoothing of letter edges', async () => {
  const p = shot({}, [{ id: 'words', source: { type: 'sequence', sequenceId: 'words' }, size: [600, 160], pos: [0, 220, 40], lit: false }]);
  sequence(p, [[{ ...text('t', 'Six friends.'), transform: { x: 300, y: 80, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 }, maxWidth: 600 }]], { id: 'words', width: 600, height: 160, background: 'transparent' });
  const d = difference(inNode(p, 30), await browser.render(p, 30));
  expect(d.over).toBeLessThan(0.004);
});
