import type { Project, Sequence } from '@cut/core';
import type { RenderCache } from './cache.ts';

/** @napi-rs/canvas contexts are cast to this; the renderer only uses calls both engines implement. */
export type Ctx2D = CanvasRenderingContext2D;
export interface Surface { width: number; height: number; getContext(type: '2d'): Ctx2D | null }

export type FrameRequest =
  /** Source seconds. */
  | { type: 'video'; assetId: string; sec: number }
  | { type: 'image'; assetId: string }
  /** `frame` is an index into `capture.frames`. */
  | { type: 'capture'; captureId: string; frame: number }
  | { type: 'layer'; captureId: string; layerId: string };

export interface RenderHost {
  createCanvas(w: number, h: number): Surface;
  /** Null when the picture is not available; the renderer reports it in `missing` and leaves that area empty. */
  image(r: FrameRequest): CanvasImageSource | null;
}
export interface RenderOptions { scale?: number; captions?: 'burned' | 'none' | 'only'; transparent?: boolean }
export interface RenderReport { missing: FrameRequest[]; warnings: string[] }

/** Everything a clip needs while it is being drawn. Nested sequences and layers get a modified copy. */
export interface Env {
  p: Project;
  seq: Sequence;
  /** Sequence frame; fractional while sampling motion blur. */
  frame: number;
  /** How far a moment of motion blur is from the moment being drawn. Pictures are always looked up at the whole frame of `frame - sub`. */
  sub: number;
  fps: number;
  host: RenderHost;
  cache: RenderCache;
  report: RenderReport;
  captions: 'burned' | 'none' | 'only';
  /** True while anything above the current drawing is moving. Resting text snaps to whole pixels, moving text must not. */
  moving: boolean;
  depth: number;
  /** What an adjustment clip reads from when it is drawn on a separate surface. */
  under?: Ctx2D;
  /** Draws another sequence scaled to fit w×h at the current origin, for the moment and movement `env` says. Set by render.ts to avoid circular imports. */
  nested(env: Env, ctx: Ctx2D, sequenceId: string, frame: number, w: number, h: number): void;
}

export function warn(env: { report: RenderReport }, message: string): void {
  if (!env.report.warnings.includes(message)) env.report.warnings.push(message);
}
