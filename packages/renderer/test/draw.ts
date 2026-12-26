import { createCanvas } from '@napi-rs/canvas';
import type { Project } from '@cut/core';
import { renderFrame, type Ctx2D, type RenderHost, type RenderOptions, type RenderReport } from '../src/index.ts';
import { testHost } from './scene.ts';

export interface Shot { report: RenderReport; data: Uint8ClampedArray; at(x: number, y: number): [number, number, number, number] }
/** Draws one frame; `at` reads a pixel in sequence coordinates. */
export function draw(p: Project, frame: number, o: RenderOptions = {}, host: RenderHost = testHost(), seq = 'main'): Shot {
  const s = p.sequences[seq], k = o.scale ?? 1, c = createCanvas(Math.round(s.width * k), Math.round(s.height * k)), x = c.getContext('2d') as unknown as Ctx2D;
  const report = renderFrame(x, p, seq, frame, host, o), data = x.getImageData(0, 0, c.width, c.height).data;
  return { report, data, at: (px, py) => { const i = (Math.floor(py * k) * c.width + Math.floor(px * k)) * 4; return [...data.slice(i, i + 4)] as [number, number, number, number]; } };
}
export const close = (a: number[], b: number[], tolerance = 6): boolean => a.every((v, i) => Math.abs(v - b[i]) <= tolerance);
