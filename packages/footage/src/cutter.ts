/**
 * Lays recorded material on a CutBuilder: talk with split edits and reactions, sound passages, work seen from two distances.
 * Sound and picture are planned apart. The sound is a chain of pieces; pictures are chosen on top of it, and every picture
 * keeps the time offset of the piece it belongs to, so lips and hands stay in sync wherever the picture changes.
 */
import type { AudioClip, CaptionClip, Ease, Project, Rect, TextStyle, Vec4, VideoClip } from '@cut/core';
import { breakText, charsPerLine, contrast, measureText, rightLimit, scaleStyle, type CutBuilder, type Look, type Recipe } from '@cut/director';
import { activity, lookAt, movers, union, type Box } from '@cut/media';
import { levelVoices, roomTone, seconds, trim, type Piece, type Removed } from './assemble.ts';
import type { Line } from './lines.ts';
import type { Reel } from './material.ts';
import { faceAt, unseen } from './people.ts';
import { bodyOf, cropAt, cropSize, fits, frame, personFor, type FrameOptions, type Subject } from './reframe.ts';
import type { Beat, Insert } from './stories.ts';

/** How one shot is framed. `stack` shows two things at once in a tall picture; `wide` keeps the whole width and leaves room above and below. */
export type Framing =
  | { type: 'one'; subject: Subject; zoom?: number; /** Instead of `zoom`: 1 for this person's usual size, less for closer. */ step?: number; push?: number; at?: [number, number]; /** Uses only the part of the picture area that no app covers, which makes a wider frame. */ short?: boolean; /** Fills the whole canvas, whatever the look's own frame is: for faces that react and moments without words. */ full?: boolean }
  | { type: 'stack'; top: Subject; bottom: Subject; topZoom?: number; bottomZoom?: number; /** Next to each other instead of one above the other, for wide picture areas. */ beside?: boolean }
  | { type: 'wide'; box?: Box }
  /** Starts on one thing and widens to what explains it. */
  | { type: 'reveal'; tight: Box; wide: Subject }
  | { type: 'insert'; insert: Insert; part: 'still' | 'change' | 'after' };
export interface Placed { from: number; to: number; pieces: { piece: Piece; at: number; sound: AudioClip }[]; pictures: VideoClip[] }
export interface TalkOptions {
  need?: Beat['need']; beat?: string; evidenceId?: string; at?: number;
  head?: number; tail?: number;
  /** Chooses the framing of each piece; the default follows whoever talks. */
  framing?: (p: Piece, i: number) => Framing;
  /** Covers part of the talk with another clip, in cut seconds from the start of this talk. */
  cover?: { insert: Insert; part: 'still' | 'change'; from: number; to: number };
  /** Clips laid over the words they go with. The speaker is seen first, and again at the end. */
  shows?: Insert[];
  /** How the first sentence is seen, before the framing settles on whoever talks. */ first?: Framing;
  /** The last seconds of the silence after the talk, seen on somebody else. */ close?: { sec: number; framing: Framing };
  captions?: boolean; /** Sentences whose words are already on screen in another form. */ unsaid?: Line[]; reactions?: boolean; transition?: 'accent' | null; keepPauses?: number[];
}

const FADE = 0.034;
/** Height kept free above pictures that run side by side, for a headline of two lines. */
export const RACE_HEAD = 170;
export const STILL = { type: 'none' as const, frames: 0, stagger: 0, by: 'block' as const };

export class Cutter {
  readonly b: CutBuilder; readonly recipe: Recipe; readonly removed: Removed[];
  /** Sentences that are heard somewhere in this timeline. */
  readonly used = new Set<string>();
  private reels: Map<string, Reel>; private cleanup: Project['brief']['cleanup'];
  private words: { t0: number; t1: number; text: string; speaker?: string; evidenceId?: string }[] = [];
  private lastTake: { assetId: string; offset: number; key: string; zoom: number; since: number } | null = null;
  private gains = new Map<string, Map<string, number>>();
  /** Stretches of the cut that show two pictures, one above the other. */
  private seams: { from: number; to: number }[] = [];
  /** Stretches in which the picture fills the canvas although the look frames it. */
  private fulls: { from: number; to: number }[] = [];
  /** What the story is about, where it is known in the source picture. Subtitles stay off it in every shot that shows it. */
  things: { assetId: string; box: Box; /** 1 for what is talked about, less for what is only good to see. */ matters?: number; /** Source seconds during which it is there; always when left out. */ when?: [number, number] }[] = [];

  constructor(b: CutBuilder, recipe: Recipe, reels: Map<string, Reel>, cleanup: Project['brief']['cleanup'], shared?: Cutter) {
    this.b = b; this.recipe = recipe; this.reels = reels; this.cleanup = cleanup; this.removed = shared?.removed ?? []; this.open = shared?.open ?? new Map();
  }
  /** For an opening: the same rules on its own timeline. */
  on(b: CutBuilder): Cutter { const c = new Cutter(b, this.recipe, this.reels, this.cleanup, this); c.lead = this.lead; c.onPicture = this.onPicture; c.bare = this.bare; c.things = this.things; return c; }
  reel(id: string): Reel { const r = this.reels.get(id); if (!r) throw new Error('A recording this story uses is no longer in the project.'); return r; }
  get now(): number { return this.b.now; }
  private get box(): Rect { return this.b.layout.picture; }
  private src(id: string) { const v = this.reel(id).asset.video; return { width: v?.width ?? 1920, height: v?.height ?? 1080 }; }

  // ── pictures ──

  /** One picture, or two for a stack, over [at, at + dur) of the cut. */
  shoot(assetId: string, from: number, seconds: number, f: Framing, o: { at?: number; beat?: string; evidenceId?: string; transition?: 'accent' | null; linkId?: string } = {}): VideoClip[] {
    // Both ends are rounded to frames on their own, so neighbouring pictures always meet exactly.
    const { b } = this, at = b.sec(b.frame(o.at ?? b.now)), dur = b.sec(Math.max(1, b.frame((o.at ?? b.now) + seconds) - b.frame(at))), base = { at, beat: o.beat, evidenceId: o.evidenceId, sound: 'none' as const, transition: o.transition === 'accent' && f.type !== 'stack' ? 'accent' as const : null };
    if (f.type !== 'insert' && !this.reel(assetId).asset.video) {
      // Sound without a picture: a plain moving ground, so that the words are what people look at.
      const p = this.recipe.look.palette, [x, y, w, h] = this.box;
      b.add('picture', { kind: 'texture', at, dur, name: 'No picture recorded', texture: 'mesh', colors: [p.ground, p.panel, p.accent], box: [w, h], transform: { x: x + w / 2, y: y + h / 2 }, beat: o.beat, evidenceId: o.evidenceId });
      return [];
    }
    const out: VideoClip[] = [], own = (c: VideoClip) => { if (o.linkId) c.linkId = o.linkId; out.push(c); this.shown.push(c); return c; };
    const put = (id: string, a: number, span: number, box: Rect, crop: Vec4 | { t: number; crop: Vec4; ease?: Ease }[] | undefined, role: 'picture' | 'detail', speed = 1, name?: string, transition: typeof base.transition = base.transition) => {
      const len = this.reel(id).asset.video!.durationSec, start = Math.max(0, Math.min(a, len - 0.05)), end = Math.min(len, start + span * speed), hold = Math.max(0, span - (end - start) / speed);
      return own(b.videoClip(id, { ...base, transition: role === 'detail' ? null : transition, from: start, to: end, speed, hold: hold > 0.02 ? hold : 0, box, role, crop, name, radius: this.sameBox(box) ? this.b.look.framing.radius : this.b.look.framing.radius && box[2] < this.b.width ? 18 : 0 }).picture);
    };
    if (f.type === 'insert') {
      const { insert: x, part } = f, [a, z] = x[part] ?? x.change, size = this.src(x.assetId), aspect = this.box[2] / this.box[3];
      // Shown at natural speed when it fits; a long change is sped up a little instead of being cut off before it ends.
      const speed = part === 'change' ? Math.min(2, Math.max(1, (z - a) / dur)) : 1, r = this.reel(x.assetId), [w, h] = cropSize(size, aspect);
      const spot = r.analysis.vision && movers(activity(r.analysis.vision, ...x.change), r.analysis.vision, 0.1)[0];
      put(x.assetId, part === 'still' ? Math.max(a, z - dur) : a, dur, this.box, cropAt(spot ? [(spot.at[0] + 0.5) / 2, (spot.at[1] + 0.5) / 2] : [0.5, 0.5], [w, h]), 'picture', speed, x.says ? `Shows: ${x.says.word}` : 'Closer view');
      this.lastTake = null;
      return out;
    }
    const a = this.reel(assetId).analysis, src = this.src(assetId), to = from + dur;
    if (f.type === 'reveal') {
      const roomy = f.wide.type !== 'boxes' || fits(src, this.box[2] / this.box[3], f.wide.boxes, 0.04), area = roomy ? this.box : this.shortBox(), aspect = area[2] / area[3], full = cropSize(src, aspect);
      const z = Math.min(0.62, Math.max(0.34, (f.tight[2] * 1.15) / full[0], (f.tight[3] * 1.05) / full[1])), near = this.clearOfFaces(a, cropAt([f.tight[0] + f.tight[2] / 2, f.tight[1] + f.tight[3] / 2], cropSize(src, aspect, z)), f.tight, from), wide = frame(a, src, f.wide, from + dur * 0.7, to, { aspect }).first;
      put(assetId, from, dur, area, [{ t: 0, crop: near, ease: 'linear' }, { t: dur * 0.42, crop: near.map((v, i) => v + (wide[i] - v) * 0.04) as Vec4, ease: 'inOutCubic' }, { t: Math.min(dur * 0.8, dur * 0.42 + 1), crop: wide }], 'picture');
      return out;
    }
    if (f.type === 'wide') {
      const [x, y, w, h] = this.box, whole = src.width / src.height, tall = w / h < whole * 0.98;
      if (!tall) { put(assetId, from, dur, this.box, undefined, 'picture'); return out; }
      // As much of the width as the action needs, never less than square, so the picture stays as large as it can.
      if (this.b.look.framing.layout === 'bleed') this.extend(assetId, from, at, dur);
      const need = f.box ? Math.min(1, f.box[2] + 0.12) : 1, aspect = Math.max(1, Math.min(whole, whole * need)), hh = Math.round(w / aspect), top = Math.round(this.b.look.framing.layout === 'bleed' ? y + (h - hh) * 0.42 : y);
      put(assetId, from, dur, [x, top, w, Math.min(hh, h)], cropAt(f.box ? [f.box[0] + f.box[2] / 2, 0.5] : [0.5, 0.5], cropSize(src, w / Math.min(hh, h))), 'picture');
      return out;
    }
    if (f.type === 'stack') {
      const [x, y, w, h] = this.box, gap = 6, h1 = Math.round((h - gap) * 0.48), w1 = Math.round((w - gap) / 2);
      const [p, q]: Rect[] = f.beside ? [[x, y, w1, h], [x + w1 + gap, y, w - gap - w1, h]] : [[x, y, w, h1], [x, y + h1 + gap, w, h - gap - h1]];
      const one = (s: Subject, r: Rect, zoom?: number) => frame(a, src, s, from, to, { aspect: r[2] / r[3], zoom: zoom ?? this.closeUp(a, s, from, r[2] / r[3], src), dead: 0.1, at: s.type === 'person' ? [0.5, f.beside ? 0.42 : 0.57] : undefined }).crop;
      put(assetId, from, dur, p, one(f.top, p, f.topZoom), 'picture');
      put(assetId, from, dur, q, one(f.bottom, q, f.bottomZoom), 'detail');
      if (!f.beside) this.seams.push({ from: at, to: at + dur });
      return out;
    }
    const area: Rect = f.full ? [0, 0, this.b.width, this.b.height] : f.short ? this.shortBox() : this.box, opts: FrameOptions = { aspect: area[2] / area[3], zoom: f.zoom, push: f.push ?? (this.b.look.framing.drift || undefined), at: f.at ?? (this.onPicture && f.subject.type === 'person' ? [0.5, 0.33] : undefined) };
    let shot = frame(a, src, f.subject, from, to, opts);
    // Somebody else's face is in the picture or out of it, never cut by its edge. Going a little closer usually settles it.
    const who = f.subject, mid = (from + to) / 2;
    if (who.type === 'person') for (let z = f.zoom ?? 1; z >= 0.5 && this.slices(a, who, shot.first, mid); z -= 0.04) { const next = frame(a, src, who, from, to, { ...opts, zoom: z }); if (!this.slices(a, who, next.first, mid)) shot = next; }
    put(assetId, from, dur, area, shot.crop, 'picture', 1);
    if (f.full) this.fulls.push({ from: at, to: at + dur });
    return out;
  }
  /** Moves a close view of a thing sideways until its edge no longer cuts through somebody's face, as far as the thing stays in it. */
  private clearOfFaces(a: Reel['analysis'], [x, y, w, h]: Vec4, thing: Box, t: number): Vec4 {
    for (const p of a.people) {
      const [fx, , fw] = faceAt(p, t), l = fx - fw * 0.28, r = fx + fw * 1.28;
      if (unseen(p, t) > 2) continue;
      if (x + w > l && x + w < r && l - w >= 0 && l >= thing[0] + thing[2] - 0.03) x = l - w;
      else if (x > l && x < r && r + w <= 1 && r <= thing[0] + 0.03) x = r;
    }
    return [x, y, w, h];
  }
  private slices(a: Reel['analysis'], s: Extract<Subject, { type: 'person' }>, crop: Vec4, t: number): boolean {
    const own = personFor(a, s, t);
    return a.people.some((p) => { if (p === own || p.seen < 0.3 || unseen(p, t) > 2) return false; const [x, , w] = faceAt(p, t), l = Math.max(x - w * 0.15, crop[0]), r = Math.min(x + w * 1.15, crop[0] + crop[2]); return r - l > w * 0.05 && r - l < w * 1.25; });
  }
  /** Where one voice's face is on the canvas, null while they are not in the picture, and whether somebody else is in the picture with them. */
  faceOf(speaker: string | undefined, assetId: string, at: number): { face: Rect; alone: boolean } | null {
    const { b } = this, f = b.frame(at), a = this.reel(assetId).analysis;
    for (const clip of this.shown) if (clip.assetId === assetId && clip.start <= f && clip.start + clip.duration > f) {
      const t = clip.sourceIn + (at - b.sec(clip.start)) * clip.speed, p = personFor(a, { type: 'person', speaker }, t), face = p && onCanvas(faceAt(p, t), clip, f - clip.start), x = clip.transform.x as number, y = clip.transform.y as number;
      if (face && Math.abs(face[0] + face[2] / 2 - x) < clip.box[0] / 2 && Math.abs(face[1] + face[3] / 2 - y) < clip.box[1] / 2) return { face, alone: this.faces(at, at + 0.2).length < 2 };
    }
    return null;
  }
  /** Continues the picture's own edge colours above and below it, so a wide shot sits in the frame instead of between black bars. */
  private extend(assetId: string, from: number, at: number, dur: number): void {
    const { b } = this, v = this.reel(assetId).analysis.vision;
    if (!v) return;
    const { rgb } = lookAt(v, from), row = (r: number) => { const m = [0, 1, 2].map((k) => { let n = 0; for (let c = 0; c < v.cols; c++) n += rgb[(r * v.cols + c) * 3 + k]; return Math.round(n / v.cols); }); return `#${m.map((x) => x.toString(16).padStart(2, '0')).join('')}`; };
    b.add('ground', { kind: 'texture', at, dur, name: 'Matching surround', texture: 'gradient', colors: [row(0), row(v.rows - 1)], box: [b.width, b.height] });
  }
  /** Where faces are on the canvas during a stretch of the cut, looked up four times a second. */
  faces(from: number, to: number): Rect[] {
    const { b } = this, out: Rect[] = [];
    for (const c of this.shown) for (let t = Math.max(from, b.sec(c.start)); t < Math.min(to, b.sec(c.start + c.duration)); t += 0.25) {
      const at = c.sourceIn + (t - b.sec(c.start)) * c.speed;
      for (const p of this.reel(c.assetId).analysis.people) { const r = unseen(p, at) < 1.5 && onCanvas(faceAt(p, at), c, b.frame(t) - c.start), half = c.box[0] / 2; if (r && r[0] + r[2] > (c.transform.x as number) - half && r[0] < (c.transform.x as number) + half) out.push(r); }
    }
    return out;
  }
  readonly shown: VideoClip[] = [];
  /** Holds everything that is on screen at `from` until `to`, both halves of a shared frame included. */
  holdTo(from: number, to: number): void {
    const { b } = this, end = b.frame(from), n = b.frame(to) - end;
    if (n > 0) for (const c of this.shown) if (c.start + c.duration === end) {
      const last = c.timeMap?.at(-1) ?? { f: c.duration, s: c.sourceIn + b.sec(c.duration) * c.speed };
      c.timeMap = [...(c.timeMap ?? [{ f: 0, s: c.sourceIn }, last]), { f: c.duration + n, s: last.s }];
      c.duration += n;
    }
  }
  /**
   * Several recordings of the same thing at once, from the same start, as large as the canvas allows. Each keeps running until
   * it is done and then stays on its own last picture. Names stand outside the pictures, where nothing passes behind them.
   */
  race(tries: { assetId: string; start: number; stop: number; name: string }[], o: { from: number; dur: number; at: number; area: Box; /** Where it begins, 0..1. The pictures then start close to it and widen together until the whole way can be seen. */ close?: [number, number]; evidenceId?: string }): void {
    const { b } = this, l = b.layout, k = l.k, wide = b.width > b.height, [sx, sy, sw, sh] = l.safe, n = tries.length, head = 74 * k, gap = 16 * k, roomy = this.recipe.look.framing.layout !== 'bleed';
    // A headline stands above in the first seconds; the pictures leave it room and never move.
    const top = wide ? sy + 40 * k : sy + (RACE_HEAD + 60) * k, full: Rect = wide ? [sx, top, sw, sh - 40 * k] : [roomy ? 30 * k : 0, top, b.width - (roomy ? 60 * k : 0), sy + sh + 30 * k - top];
    const w = wide ? (full[2] - gap * (n - 1)) / n : full[2], cell = wide ? full[3] - head : (full[3] - (n - 1) * gap) / n - head;
    tries.forEach((t, i) => {
      const src = this.src(t.assetId), len = this.reel(t.assetId).asset.video!.durationSec, shape = Math.max(w / cell, Math.min(src.width / src.height, (o.area[2] * src.width) / (o.area[3] * src.height))), h = Math.round(w / shape), x = Math.round(full[0] + (wide ? i * (w + gap) : 0)), y = Math.round(full[1] + (wide ? 0 : i * (cell + head + gap)) + head + (cell - h) / 2), box: Rect = [x, y, Math.round(w), h];
      const from = Math.min(len - 0.05, t.start + o.from), to = Math.min(len, from + o.dur), zoom = Math.min(1, Math.max((o.area[2] * 1.04) / cropSize(src, w / h)[0], (o.area[3] * 1.04) / cropSize(src, w / h)[1])), crop = cropAt([o.area[0] + o.area[2] / 2, o.area[1] + o.area[3] / 2], cropSize(src, w / h, zoom)), near = o.close && cropAt(o.close, cropSize(src, w / h, zoom * 0.46), [0.36, 0.42]), until = Math.min(1.75, o.dur * 0.7);
      this.shown.push(b.videoClip(t.assetId, { at: o.at, from, to, hold: Math.max(0, o.dur - (to - from)), box, role: i ? 'detail' : 'picture', transition: null, sound: 'none', crop: near ? [{ t: 0, crop: near, ease: 'linear' }, { t: until * 0.4, crop: near.map((v, j) => v + (crop[j] - v) * 0.05) as Vec4, ease: 'inOutCubic' }, { t: until, crop }] : crop, beat: t.name, evidenceId: o.evidenceId, name: t.name, radius: roomy ? 18 : 0 }).picture);
      const ink = this.recipe.look.palette, style: Partial<TextStyle> = { family: this.recipe.look.type.caption.family, weight: 700, size: 54, color: roomy ? ink.ink : ink.onPicture, align: 'left', box: undefined }, spot = { x: Math.max(sx, x) + 8 * k, y: y - 12 * k, anchor: [0, 1] as [number, number], align: 'left' as const, maxWidth: w * 0.8, maxHeight: head * 1.2, maxLines: 1 };
      // Its name says so from the moment it has stopped, and never before.
      const halt = o.at + t.stop - t.start - o.from, ends = o.at + o.dur, still = i < n - 1 && halt < ends - 0.5;
      if (!still || halt > o.at + 0.3) b.label(t.name, { at: o.at, to: still ? halt : ends, animIn: STILL, animOut: STILL, style, spot });
      if (still) b.label(`${t.name}, stopped`, { at: Math.max(o.at, halt), to: ends, animIn: STILL, animOut: STILL, style, spot });
    });
    this.lastTake = null;
  }
  /** Lines nobody speaks follow the same rule as subtitles: one place per shot, off what matters. */
  placeLines(): void { this.settle(this.b.captions, this.recipe.look); }
  /** The picture area down to where the app's own caption begins. */
  private shortBox(): Rect { const [x, y, w, h] = this.box, s = this.b.layout.safe; return [x, y, w, Math.round(Math.min(h, Math.max(w * 0.7, s[1] + s[3] + 40 * this.b.layout.k - y)))]; }
  private sameBox(r: Rect) { return r.every((v, i) => v === this.box[i]); }
  /** A zoom that shows head and shoulders, or the whole of a thing with some air. */
  private closeUp(a: Reel['analysis'], s: Subject, t: number, aspect: number, src: { width: number; height: number }): number {
    const p = s.type === 'person' ? personFor(a, s, t) : null, box = p ? bodyOf(faceAt(p, t)) : s.type === 'boxes' ? union(s.boxes) : s.type === 'action' ? s.box : undefined;
    if (!box) return 1;
    const [w, h] = cropSize(src, aspect);
    return Math.min(1, Math.max(0.42, Math.max((box[2] * 1.12) / w, ((p ? box[3] * 0.72 : box[3]) * 1.12) / h)));
  }

  /**
   * How close one person is seen. In a picture that is wider than a phone they would stand small in the middle of a room, so head,
   * shoulders and hands fill it. `step` is 1 for the usual size and less for the closer one a cut changes to.
   */
  private near(r: Reel, s: Subject, t: number, step: number): number {
    if (this.recipe.look.framing.layout === 'bleed' || s.type !== 'person' || this.b.width > this.b.height) return step;
    return Math.min(1, Math.max(0.74, this.closeUp(r.analysis, s, t, this.box[2] / this.box[3], this.src(r.asset.id)) * 1.12)) * (step < 0.9 ? 0.86 : 1);
  }
  /** Two takes of one framing in a row show as a twitch. A clear change of size hides the join. */
  private sized(assetId: string, offset: number, key: string, jump: number, at: number): number {
    const last = this.lastTake, same = last && last.assetId === assetId && last.key === key, turn = same && (jump > 0.05 || Math.abs(last.offset - offset) > 0.05 || at - last.since > this.recipe.shotSec * 1.4), zoom = turn ? (last.zoom > 0.92 ? 0.8 : 1) : same ? last.zoom : 1;
    this.lastTake = { assetId, offset, key, zoom, since: same && !turn ? last.since : at };
    return zoom;
  }

  // ── talk ──

  measure(lines: Line[], o: { head?: number; tail?: number; keepPauses?: number[] } = {}): number { const r = this.reel(lines[0].assetId); return seconds(trim(r.transcript!, lines, r.analysis, { cleanup: this.cleanup, pace: this.recipe.pace, ...o }).pieces); }

  talk(lines: Line[], o: TalkOptions = {}): Placed {
    const { b } = this, id = lines[0].assetId, r = this.reel(id), start = b.sec(b.frame(o.at ?? b.now));
    const { pieces, removed } = trim(r.transcript!, lines, r.analysis, { cleanup: this.cleanup, pace: this.recipe.pace, head: o.head, tail: o.tail, keepPauses: o.keepPauses });
    if (b.opening) this.removed.push(...removed);
    for (const l of lines) this.used.add(l.id);
    const laid: Placed['pieces'] = [];
    let at = start;
    for (const p of pieces) {
      const dur = b.sec(Math.max(1, b.frame(p.to - p.from))), gain = this.gainFor(r, p.speaker), first = p === pieces[0];
      // One frame of overlap on each side makes a short crossfade in the room between the words.
      const lead = first && start === 0 ? 0 : FADE, len = r.asset.audio!.durationSec, a = Math.max(0, p.from - lead), z = Math.min(len, p.from + dur + FADE);
      const sound = b.audioClip(id, { at: at - (p.from - a), from: a, to: z, gain, name: short(p.words.map((w) => w.text).join(' ')), clean: this.noisy(r), beat: o.beat, evidenceId: o.evidenceId, fadeIn: FADE * 2, fadeOut: FADE * 2 });
      sound.linkId = b.id('link');
      laid.push({ piece: p, at, sound });
      for (const w of p.words) this.words.push({ text: this.shownAs(w, r), speaker: w.speaker, t0: Math.max(at, at + w.t0 - p.from), t1: Math.min(at + dur, at + w.t1 - p.from), evidenceId: o.captions === false || o.unsaid?.some((l) => w.t0 >= l.t0 - 0.02 && w.t1 <= l.t1 + 0.02) ? 'silent' : o.evidenceId });
      at += dur;
    }
    const end = at, voices = new Set(r.lines.map((l) => l.speaker)).size > 1, shots: { from: number; to: number; piece: Placed['pieces'][number]; framing: Framing; speaker?: string }[] = [];
    laid.forEach((p, i) => {
      const prev = shots.at(-1), framing = o.framing?.(p.piece, i) ?? { type: 'one', subject: { type: 'person', speaker: p.piece.speaker } } as Framing;
      let from = i ? p.at : start;
      if (prev && voices && p.piece.speaker !== prev.speaker && prev.framing.type !== 'stack') {
        // An answer is seen a moment before it is heard; an interjection is heard before its speaker is seen.
        const short = p.piece.to - p.piece.from < 1.6, shift = short ? 0.24 : -0.2;
        from = Math.min(Math.max(p.at + shift, prev.from + 0.5), p.at + (p.piece.to - p.piece.from) * 0.5);
      }
      if (prev) prev.to = from;
      shots.push({ from, to: end, piece: p, framing, speaker: p.piece.speaker });
    });
    if (o.first) {
      const s = shots[0], w = s.piece.piece.words, stop = w.findIndex((x, i) => /[.!?]["”’)]?$/.test(x.text) && x.t1 - s.piece.piece.from > 1.1 && i < w.length - 1), z = stop < 0 ? s.to : Math.min(s.to, s.piece.at + w[stop + 1].t0 - s.piece.piece.from - 0.08);
      if (s.to - z > 0.8) shots.unshift({ ...s, to: z, framing: o.first }); else s.framing = o.first;
      if (s.framing !== o.first) s.from = z;
    }
    const final = shots[shots.length - 1];
    if (o.close && final.to - final.from > o.close.sec + 0.8) { final.to = end - o.close.sec; shots.push({ ...final, from: end - o.close.sec, to: end, framing: o.close.framing }); }
    const pictures: VideoClip[] = [], shown = (o.shows ?? []).flatMap((x) => {
      const p = laid.find((q) => x.says!.t >= q.piece.from - 0.05 && x.says!.t < q.piece.to), a = p && Math.max(start + 1.1, p.at + x.says!.t - p.piece.from - 0.12), z = a === undefined ? 0 : Math.min(end - 0.7, a + x.change[1] - x.change[0]);
      return a !== undefined && z - a >= 1.1 ? [{ insert: x, part: 'change' as const, from: a - start, to: z - start }] : [];
    });
    const covers = o.cover ? [o.cover] : shown.filter((x, i) => !i || x.from - shown[i - 1].to > 1);
    for (const [i, s] of shots.entries()) for (const part of this.divide(s, laid, r, voices && o.reactions !== false)) {
      const offset = s.piece.piece.from - s.piece.at, over = covers.map((x) => ({ a: start + x.from, z: Math.min(end, start + x.to), ...x })).filter((x) => x.z > part.from + 0.02 && x.a < part.to - 0.02);
      const draw = (a: number, z: number, f: Framing) => { if (z - a > 0.02) pictures.push(...this.shoot(id, a + offset, z - a, f, { at: a, beat: o.beat, evidenceId: o.evidenceId, linkId: s.piece.sound.linkId, transition: i === 0 && a === start ? o.transition : null })); };
      const f = part.framing, zoomed: Framing = f.type === 'one' && f.zoom === undefined ? { ...f, zoom: this.near(r, f.subject, part.from + offset, f.step ?? this.sized(id, offset, `${f.subject.type}:${'speaker' in f.subject ? f.subject.speaker : ''}`, s.piece.piece.jump, part.from)) } : f;
      let from = part.from;
      for (const c of over) {
        draw(from, Math.max(from, c.a), zoomed);
        // Drawn once, by the part it begins in; the parts it runs into only leave room for it.
        if (c.a >= part.from) pictures.push(...this.shoot(id, 0, c.z - c.a, { type: 'insert', insert: c.insert, part: c.part }, { at: c.a, beat: o.beat, evidenceId: c.insert.evidenceId }));
        from = Math.min(part.to, c.z);
      }
      draw(from, part.to, zoomed);
    }
    return { from: start, to: end, pieces: laid, pictures };
  }
  /** A word nobody could make out is shown as such, not as a guess. Typing it into the transcript replaces the note. */
  private shownAs(w: Piece['words'][number], r: Reel): string {
    const open = !w.flags?.includes('edited') && r.analysis.doubts?.find((d) => d.wrote === null && Math.abs(d.t0 - w.t0) < 0.06);
    if (!open) return w.text;
    this.open.set(`${r.asset.id}:${open.t0}`, { assetId: r.asset.id, t: open.t0, heard: open.heard, name: open.name });
    return `[${open.name ? 'name' : 'unclear'}]${/[,;:.!?…]+["”’)]*$/.exec(w.text)?.[0] ?? ''}`;
  }
  /** Words of this cut that only the owner can fill in. */
  readonly open: Map<string, { assetId: string; t: number; heard: string; name: boolean }>;
  /** Breaks a long shot: the listener for a moment, or a step closer at the start of a sentence. */
  private divide(s: { from: number; to: number; piece: Placed['pieces'][number]; framing: Framing; speaker?: string }, laid: Placed['pieces'], r: Reel, listen: boolean): { from: number; to: number; framing: Framing }[] {
    const long = this.recipe.shotSec * 1.75, len = s.to - s.from;
    if (s.framing.type !== 'one' || s.framing.subject.type !== 'person' || len < Math.max(3.6, long)) return [s];
    const { piece, at } = s.piece, cuts = piece.words.flatMap((w, i) => (i && /[.!?,;]["”’)]?$/.test(piece.words[i - 1].text) ? [{ t: at + w.t0 - piece.from - 0.06, full: /[.!?]["”’)]?$/.test(piece.words[i - 1].text) }] : [])).filter((c) => c.t > s.from + 1.4 && c.t < s.to - 1.3);
    const listener = listen ? personFor(r.analysis, { type: 'person', not: s.speaker }, piece.from + (s.from + s.to) / 2 - at) : null;
    const pick = (target: number) => cuts.reduce<(typeof cuts)[number] | null>((p, c) => (!p || Math.abs(c.t - target) - (c.full ? 0.5 : 0) < Math.abs(p.t - target) - (p.full ? 0.5 : 0) ? c : p), null);
    const mid = pick(s.from + len * 0.5);
    if (!mid) return [s];
    if (listener && len > 4.4 && this.recipe.look.framing.layout !== 'page') { const z = Math.min(s.to - 1.2, mid.t + 1.35); return [{ from: s.from, to: mid.t, framing: s.framing }, { from: mid.t, to: z, framing: { type: 'one', subject: { type: 'person', not: s.speaker } } }, { from: z, to: s.to, framing: { ...s.framing, step: 0.82 } }]; }
    return s.framing.zoom === undefined ? [{ from: s.from, to: mid.t, framing: { ...s.framing, step: 1 } }, { from: mid.t, to: s.to, framing: { ...s.framing, step: 0.8 } }] : [{ from: s.from, to: mid.t, framing: s.framing }, { from: mid.t, to: s.to, framing: { ...s.framing, zoom: s.framing.zoom > 0.9 ? 0.8 : 1 } }];
  }
  /** The cleaned copy is only for talk in a noisy room, and only when one was made. Passages that are the story never use it. */
  private noisy(r: Reel): boolean { const s = r.analysis.sound; if (!r.asset.derived.audioClean || !s || this.cleanup === 'none') return false; const voice = s.level.filter((v) => v > s.floor + 10).sort((a, b) => a - b); return (voice[Math.floor(voice.length * 0.7)] ?? 0) - s.floor < 32; }
  private gainFor(r: Reel, speaker?: string): number {
    let g = this.gains.get(r.asset.id);
    if (!g) this.gains.set(r.asset.id, (g = levelVoices(r.transcript, r.analysis.sound)));
    return (speaker && g.get(speaker)) || 0;
  }

  // ── sound that is the story ──

  /** A stretch of the recording with its own sound, untouched. */
  hear(assetId: string, from: number, to: number, f: Framing, o: { beat?: string; evidenceId?: string; at?: number; gain?: number; fadeIn?: number; fadeOut?: number; transition?: 'accent' | null } = {}): { from: number; to: number; sound: AudioClip | null; pictures: VideoClip[] } {
    const { b } = this, at = b.sec(b.frame(o.at ?? b.now)), dur = b.sec(Math.max(1, b.frame(to - from))), r = this.reel(assetId);
    let sound: AudioClip | null = null;
    if (r.asset.audio) {
      const lead = at > 0 ? Math.min(FADE, from) : 0;
      sound = b.audioClip(assetId, { at: at - lead, from: from - lead, to: Math.min(r.asset.audio.durationSec, from + dur + FADE), gain: o.gain ?? 0, beat: o.beat, evidenceId: o.evidenceId, name: o.beat ?? 'Original sound', fadeIn: o.fadeIn ?? FADE * 2, fadeOut: o.fadeOut ?? FADE * 2 });
      sound.linkId = b.id('link');
    }
    return { from: at, to: at + dur, sound, pictures: this.shoot(assetId, from, dur, f, { at, beat: o.beat, evidenceId: o.evidenceId, linkId: sound?.linkId, transition: o.transition }) };
  }
  /** Person and thing together: in one frame when both fit, one above the other when the frame is tall, and otherwise wide. */
  together(assetId: string, from: number, to: number, thing: Box | undefined, speaker?: string): Framing {
    const r = this.reel(assetId), p = personFor(r.analysis, { type: 'person', speaker }, (from + to) / 2), aspect = this.box[2] / this.box[3];
    if (!thing) return { type: 'one', subject: p ? { type: 'person', speaker } : { type: 'action' } };
    if (!p) return { type: 'one', subject: { type: 'action', box: thing } };
    const face = faceAt(p, (from + to) / 2), both = [face, grow(thing, 0.12)];
    if (fits(this.src(assetId), aspect, both, 0.1)) return { type: 'one', subject: { type: 'boxes', boxes: both }, zoom: 1 };
    const tight = this.shortBox();
    if (this.recipe.look.framing.layout !== 'bleed' && fits(this.src(assetId), tight[2] / tight[3], both, 0.02)) return { type: 'one', subject: { type: 'boxes', boxes: both }, zoom: 1, short: true };
    return aspect < 0.85 ? { type: 'stack', top: { type: 'person', speaker }, bottom: { type: 'boxes', boxes: [clearOf(grow(thing, 0.16), face)] } } : { type: 'wide', box: union(both) };
  }

  // ── words ──

  /** Sets spoken words large in the empty half of a page layout. For the body only: in an opening the headline is there. */
  large = false;
  /** The recording has no picture, so the words are the picture. */
  bare = false;
  private described: { text: string; at: number; to: number; seam: boolean }[] = [];
  /** A sound described in words, for people who watch without it. */
  note(text: string, at: number, to: number, seam: boolean): void { this.described.push({ text, at, to, seam }); }
  /** Keeps subtitles on the picture, because the space for words beside it is in use all the time. */
  onPicture = false;
  /** Subtitles for everything said so far, coloured by voice when more than one person talks. */
  subtitles(look: Look = this.recipe.look): void {
    const said = this.words.filter((w) => w.evidenceId !== 'silent').sort((a, b) => a.t0 - b.t0), { b } = this;
    const voices = [...new Set(said.flatMap((w) => (w.speaker ? [w.speaker] : [])))], main = [...voices].sort((a, z) => said.filter((w) => w.speaker === z).length - said.filter((w) => w.speaker === a).length)[0];
    // Quick talkers get a word more per subtitle, so that each one stays up long enough to be read.
    const rate = said.reduce((n, w) => n + w.text.length + 1, 0) / Math.max(0.5, said.reduce((n, w) => n + w.t1 - w.t0, 0)), punchy = this.recipe.captionPreset === 'punchy' && rate > 15, picture = this.onPicture ? this.pictureCaption(look) : null, page = this.bare ? { y: Math.round(b.layout.stage[1] + b.layout.stage[3] / 2), cues: { maxChars: 40, maxWords: 9 }, style: { size: Math.round(look.type.caption.size * 1.3 * b.layout.k) } } : !picture && this.large ? this.pageCaption(look) : null;
    const clips = said.length ? b.captionsFromWords(said.map(({ t0, t1, text, speaker }) => ({ t0, t1, text, speaker })), { ...(punchy && { cues: { maxWords: 6, maxChars: 26, maxSec: 2 } }), ...(picture ?? page ?? {}) }) : [];
    for (const n of this.described) {
      // A subtitle that lingers after its last word makes room for the sound that follows it.
      for (const c of clips) if (c.start < b.frame(n.at) && c.start + c.duration > b.frame(n.at)) c.duration = Math.max(1, b.frame(n.at) - c.start);
      const next = clips.find((c) => c.start >= b.frame(n.at)), to = next ? Math.min(n.to, b.sec(next.start)) : n.to;
      if (to - n.at > 0.3) clips.push(...b.captionLines([{ text: n.text, at: n.at, to }], picture ? { y: picture.y, style: picture.style } : page ? { y: page.y, style: page.style } : {}));
    }
    if (this.onPicture) for (const c of clips) c.text = this.wrapped(c.text, look);
    // Larger words beside the picture are broken again: the app's buttons may reach further in at this height.
    else if (page && !this.bare) for (const c of clips) { const st = { ...scaleStyle(look.type.caption, b.layout.k), ...page.style }, half = st.size * 1.6, left = b.layout.hook.x; c.text = breakText(c.text.replace(/\s+/g, ' '), st, rightLimit(b.destination, b.width, b.height, page.y - half, page.y + half, left) - left - 8); }
    for (const c of clips) { const mid = b.sec(c.start + c.duration / 2); if (this.seams.some((s) => mid > s.from && mid < s.to)) { c.y = this.seam; if (look.type.caption.align !== 'center') c.style = { ...scaleStyle(look.type.caption, b.layout.k), ...c.style, align: 'center' }; c.text = this.fitted(c.text, { ...scaleStyle(look.type.caption, b.layout.k), ...c.style }, this.seam); } }
    this.leaveWithPicture(clips);
    this.settle(clips, look);
    if (voices.length > 1 || this.lead !== undefined) { const other = otherVoice(look, this.onPicture ? look.palette.panel : undefined), onPanel = otherVoice(look, look.palette.panel), full = scaleStyle(look.type.caption, b.layout.k); for (const c of clips) if (c.speaker && c.speaker !== (this.lead ?? main)) c.style = { ...full, ...c.style, ...(c.style?.box?.color === look.palette.panel ? onPanel : other), ...(c.words.length < 2 && { highlight: { mode: 'none' as const } }) }; }
  }
  /** A subtitle whose last word is over goes with its picture: a few frames over the next one look like a mistake. */
  private leaveWithPicture(clips: CaptionClip[]): void {
    const cuts = this.shown.filter((c) => c.start > 0).map((c) => c.start);
    for (const c of clips) {
      const said = c.start + Math.max(...c.words.map((w) => w.f1), 1), end = c.start + c.duration, cut = cuts.filter((f) => f >= said - 2 && f < end && f - c.start >= 8).sort((a, b) => a - b)[0];
      if (cut !== undefined) c.duration = cut - c.start;
    }
  }
  /**
   * One height for all subtitles of a shot, off the headline, off faces and off what the story is about. The look's own height
   * wins when it is free. Where there is nowhere better, faces and headlines come before things.
   */
  private settle(clips: CaptionClip[], look: Look): void {
    const { b } = this, l = b.layout, k = l.k, base = scaleStyle(look.type.caption, k), beside = l.picture[1] + l.picture[3] < b.height * 0.75 && !this.onPicture, framed = look.framing.layout !== 'bleed';
    if (this.bare || (framed && b.width > b.height)) return;
    const shots = [...new Map(this.shown.map((c) => [c.start, { from: b.sec(c.start), to: b.sec(c.start + c.duration) }])).values()].sort((x, y) => x.from - y.from), groups = new Map<number, CaptionClip[]>();
    for (const c of clips) { const mid = b.sec(c.start + Math.min(c.duration, 30) / 2), i = shots.findIndex((s) => mid >= s.from && mid < s.to); if (i >= 0) groups.set(i, [...(groups.get(i) ?? []), c]); }
    let before = l.caption.y;
    for (const [i, own] of groups) {
      const shot = shots[i], full = this.fulls.some((f) => f.from < shot.to - 0.05 && f.to > shot.from + 0.05), seam = this.seams.some((s) => s.from < shot.to - 0.05 && s.to > shot.from + 0.05);
      if (!seam && (framed && !this.onPicture && !full && (beside || look.captions.spot === 'headline'))) continue;
      // Words set for the plain ground need a panel once they sit on the picture.
      if (full && framed) for (const c of own) c.style = { ...base, ...c.style, ...this.pictureCaption(look).style, size: Math.round(base.size * 1.12), align: 'center' };
      const from = b.sec(own[0].start), to = b.sec(Math.max(...own.map((c) => c.start + c.duration))), sizes = own.map((c) => { const st = { ...base, ...c.style }, m = measureText(c.text, st, l.caption.maxWidth); return { h: m.height / 2 + (st.box?.padY ?? 8 * k), w: m.width / 2 + (st.box?.padX ?? 8 * k) }; }), h = Math.max(...sizes.map((x) => x.h)), w = Math.max(...sizes.map((x) => x.w));
      const usual = own[0].y ?? l.caption.y;
      const area = full || !framed ? [l.safe[1], l.safe[1] + l.safe[3]] : [Math.max(l.picture[1], l.safe[1]) + 20 * k, Math.min(l.picture[1] + l.picture[3], l.safe[1] + l.safe[3])];
      const busy: { r: Rect; weight: number }[] = [...b.written.filter((a) => a.from < to && a.to > from).map((a) => ({ r: [0, a.y0 - 12 * k, b.width, a.y1 - a.y0 + 24 * k] as Rect, weight: 6 })), ...this.faces(from, to).map(([x, y, w, h]) => ({ r: [x, y - h * 0.32, w, h * 1.45] as Rect, weight: 2 / Math.max(1, (to - from) * 4) })), ...this.thingsOn(from, to)];
      const cost = (y: number) => busy.reduce((n, { r, weight }) => { const x = Math.min(b.width / 2 + w, r[0] + r[2]) - Math.max(b.width / 2 - w, r[0]), v = Math.min(y + h, r[1] + r[3]) - Math.max(y - h, r[1]); return n + (x > 0 && v > 0 ? (weight * x * v) / Math.min(4 * w * h, r[2] * r[3]) : 0); }, 0) + (Math.abs(y - usual) / b.height) * 0.12 + (Math.abs(y - before) / b.height) * 0.06;
      let best = usual, low = cost(usual);
      if (low > 0.02) for (let y = area[0] + h + 20 * k; y <= area[1] - h; y += 24 * k) { const c = cost(y); if (c < low - 0.03) { low = c; best = Math.round(y); } }
      // The height is written down even when it is the usual one, so that nothing moves these subtitles again.
      before = best;
      for (const c of own) {
        c.y = best;
        if (best === usual) continue;
        // Broken for its new height it may have another line; it still stays inside the area.
        const st = { ...base, ...c.style }; c.text = this.fitted(c.text, st, best);
        const half = measureText(c.text, st, l.caption.maxWidth).height / 2 + (st.box?.padY ?? 0) + (st.stroke?.width ?? 0) + 6 * k;
        c.y = Math.round(Math.min(area[1] - half, Math.max(area[0] + half, best)));
      }
    }
  }
  /** How much words in this rectangle would hide of faces and of what the story is about, 0 for nothing. Hair and beard count as face. */
  hides([x, y, w, h]: Rect, from: number, to: number): number {
    const n = Math.max(1, Math.round((to - from) * 4)), seen = [...this.faces(from, to).map(([a, b, c, d]) => ({ r: [a, b - d * 0.32, c, d * 1.45] as Rect, weight: 2 / n })), ...this.thingsOn(from, to)];
    return seen.reduce((s, { r, weight }) => { const u = Math.min(x + w, r[0] + r[2]) - Math.max(x, r[0]), v = Math.min(y + h, r[1] + r[3]) - Math.max(y, r[1]); return s + (u > 0 && v > 0 ? (weight * u * v) / Math.min(w * h, r[2] * r[3]) : 0); }, 0);
  }
  /** Where the things this story is about are on the canvas during a stretch, sampled along the camera's path. */
  private thingsOn(from: number, to: number): { r: Rect; weight: number }[] {
    const { b } = this, out: { r: Rect; weight: number }[] = [];
    for (const c of this.shown) {
      const own = this.things.filter((t) => t.assetId === c.assetId), a = Math.max(from, b.sec(c.start)), z = Math.min(to, b.sec(c.start + c.duration)), half: [number, number] = [c.box[0] / 2, c.box[1] / 2], x = c.transform.x as number, y = c.transform.y as number;
      if (z <= a) continue;
      const step = Math.max(0.2, (z - a) / 6), n = Math.ceil((z - a) / step);
      for (const t of own) for (let i = 0; i < n; i++) {
        const sec = c.sourceIn + (a + i * step - b.sec(c.start)) * c.speed;
        if (t.when && (sec < t.when[0] || sec >= t.when[1])) continue;
        const r = onCanvas(t.box, c, b.frame(a + i * step) - c.start);
        if (!r) continue;
        const cut: Rect = [Math.max(r[0], x - half[0]), Math.max(r[1], y - half[1]), 0, 0]; cut[2] = Math.min(r[0] + r[2], x + half[0]) - cut[0]; cut[3] = Math.min(r[1] + r[3], y + half[1]) - cut[1];
        // Seen from far away it is a detail of the room; only what can be made out is worth clearing.
        if (cut[2] > 20 && cut[3] > 20 && cut[2] * cut[3] > r[2] * r[3] * 0.6) out.push({ r: cut, weight: (3 * (t.matters ?? 1)) / n });
      }
    }
    return out;
  }
  /** Whether two pictures share the canvas, one above the other, for most of this stretch. */
  stacked(from: number, to: number): boolean { return this.seams.some((s) => Math.min(s.to, to) - Math.max(s.from, from) > (to - from) * 0.5); }
  /** When somebody is talking in this timeline, seconds. */
  spoken(): [number, number][] { return this.words.map((w) => [w.t0, w.t1]); }
  /** Two centred lines on a panel, low in the picture and clear of the app's interface. */
  pictureCaption(look: Look): { y: number; cues: { maxChars: number }; style: Partial<TextStyle> } {
    const k = this.b.layout.k, cap = look.type.caption;
    return { y: this.b.layout.caption.alt, cues: { maxChars: 36 }, style: { size: Math.round(cap.size * 0.92 * k), align: 'center', color: look.palette.panelInk, box: { color: look.palette.panel, padX: 22 * k, padY: 9 * k, radius: look.framing.radius ? 14 * k : 0, mode: 'line' } } };
  }
  private pageCaption(look: Look): { y: number; cues: { maxChars: number; maxWords: number }; style: Partial<TextStyle> } {
    const l = this.b.layout, top = l.picture[1] + l.picture[3], bottom = l.safe[1] + l.safe[3], size = Math.round(look.type.caption.size * 1.3 * l.k), style = { ...scaleStyle(look.type.caption, l.k), size };
    return { y: Math.round(top + (bottom - top) * 0.5), cues: { maxChars: Math.min(38, Math.floor(charsPerLine(style, rightLimit(this.b.destination, this.b.width, this.b.height, top, bottom, l.hook.x) - l.hook.x) * 1.8)), maxWords: 8 }, style: { size } };
  }
  /** Breaks a line where the app's buttons would cover its end. */
  wrapped(text: string, look: Look = this.recipe.look): string { const { style, y } = this.pictureCaption(look); return this.fitted(text, { ...scaleStyle(look.type.caption, this.b.layout.k), ...style }, y); }
  private fitted(text: string, style: TextStyle, y: number): string {
    const { b } = this, half = style.size * 1.6, edge = 48 * b.layout.k, right = rightLimit(b.destination, b.width, b.height, y - half, y + half, edge);
    // The track itself never sets a line wider than it does at its usual height.
    return breakText(text.replace(/\s+/g, ' '), style, Math.min(b.layout.caption.maxWidth, 2 * Math.min(right - b.width / 2, b.width / 2 - edge)) - 2 * (style.box?.padX ?? 0) - 8);
  }
  /** Where two stacked pictures meet: the one place that covers neither. */
  get seam(): number { const [, y, , h] = this.box; return Math.round(y + h * 0.48); }
  /** The voice that keeps the look's own caption colour. The same in every opening and in the body. */
  lead?: string;

  /** The room's own sound under stretches where nothing recorded is playing, so a cutaway does not drop into nothing. */
  fillRoom(sequence: { from: number; to: number }[], assetId: string): void {
    const tone = roomTone(this.reel(assetId).analysis);
    if (!tone) return;
    for (const g of sequence) for (let t = g.from; t < g.to - 0.05;) { const n = Math.min(tone[1] - tone[0], g.to - t); this.b.audioClip(assetId, { at: t, from: tone[0], to: tone[0] + n, bus: 'source', fadeIn: 0.05, fadeOut: 0.05, name: 'Room tone' }); t += Math.max(0.2, n - 0.05); }
  }
  /** Writes what was taken out onto the timeline, where the editor offers to put it back. */
  recordRemoved(): void { for (const x of this.removed.filter((r, i, a) => a.findIndex((y) => y.assetId === r.assetId && y.from === r.from && y.to === r.to) === i)) this.b.mark('note', `Taken out: ${x.text ? `“${x.text}”` : x.why.toLowerCase()}`, 0, { removed: x }); }
}
/** A part of the source in canvas pixels, `f` frames into the clip. */
function onCanvas(area: Box, clip: VideoClip, f: number): Rect | null {
  const c = clip.crop, crop = (Array.isArray(c) ? c : c && typeof c === 'object' && 'keys' in c ? (c.keys.findLast((k) => k.f <= f) ?? c.keys[0]).v : [0, 0, 1, 1]) as Vec4, sx = clip.box[0] / crop[2], sy = clip.box[1] / crop[3];
  return [(clip.transform.x as number) - clip.box[0] / 2 + (area[0] - crop[0]) * sx, (clip.transform.y as number) - clip.box[1] / 2 + (area[1] - crop[1]) * sy, area[2] * sx, area[3] * sy];
}
export const grow = ([x, y, w, h]: Box, k: number): Box => { const X = Math.max(0, x - w * k), Y = Math.max(0, y - h * k); return [X, Y, Math.min(1 - X, w * (1 + 2 * k)), Math.min(1 - Y, h * (1 + 2 * k))]; };
/** Pulls the side of a box in when a face would be cut in half by it. */
function clearOf(b: Box, face: Box): Box {
  const [x, y, w, h] = b, fx = face[0], fz = face[0] + face[2];
  return fx > x + w * 0.5 && fx < x + w * 1.3 ? [x, y, Math.max(w * 0.6, Math.min(w, fx - x - 0.02)), h] : fz < x + w * 0.5 && fz > x - w * 0.3 ? [Math.min(x + w * 0.4, Math.max(x, fz + 0.02)), y, Math.max(w * 0.6, x + w - Math.max(x, fz + 0.02)), h] : b;
}
/** A second caption colour that is as readable as the first. */
function otherVoice(look: Look, panel?: string): Partial<TextStyle> {
  const cap = look.type.caption, behind = panel ?? cap.stroke?.color ?? cap.box?.color?.slice(0, 7) ?? look.palette.ground, taken = [cap.color, cap.highlight?.color].map((c) => c?.toLowerCase());
  const color = [look.palette.accent, '#7FE0C3', '#FFB59E', '#0B5D4B', '#8A2A12'].find((c) => !taken.includes(c.toLowerCase()) && contrast(c.slice(0, 7), behind) >= 4.5);
  return color ? { color, ...(cap.highlight && cap.highlight.mode === 'color' && { highlight: { ...cap.highlight, color: cap.color } }) } : { italic: true };
}
const short = (s: string) => (s.length > 44 ? `${s.slice(0, 42).trimEnd()}…` : s);
