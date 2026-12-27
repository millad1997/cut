/** Draws the preview and keeps picture and sound together. The sound card's clock leads; frames are dropped, never delayed. */
import { flattenAudio, fpsNumber, hashJson, type Project, type Sequence } from '@cut/core';
import { collectRequests, renderFrame, type Ctx2D, type FrameRequest, type RenderHost, type Surface } from '@cut/renderer';
import { create } from 'zustand';
import { url } from '../../api.ts';
import { useProject } from '../../state/project.ts';
import { currentProject, useEditor, useHead } from '../state.ts';
import { familiesOf, loadFamily } from './fonts.ts';
import { pictureAddress, pictureKey, PictureStore, SmallStore } from './pictures.ts';
import { Sound, type SoundState } from './sound.ts';
import { VideoPool, type Need } from './videos.ts';
import { mixOf } from './workshop.ts';

/** Share of the on-screen size that is drawn while playing. */
const QUALITIES = [1, 0.75, 0.5, 0.35] as const;
/** Exact frames wait this long after the last move, so dragging does not ask the server for every frame passed. */
const EXACT_AFTER_MS = 110;
const LOOK_AHEAD = 40;

interface PreviewStatus { sound: SoundState; soundProblem: string; waiting: boolean; quality: number; warnings: string[]; /** Recordings on screen without a light copy yet, ones whose file is gone, and ones whose file was replaced. */ replaced: string[]; noProxy: string[]; offline: string[] }
export const usePreview = create<PreviewStatus>(() => ({ sound: 'none', soundProblem: '', waiting: false, quality: 1, warnings: [], noProxy: [], offline: [], replaced: [] }));
const same = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

export interface Shown { project: Project; seqId: string }
/** A picture drawn next to the open timeline, from the same clock: another version of the cut, or another opening. */
export interface Beside { canvas: HTMLCanvasElement; w: number; h: number; source(): Shown | null; /** Its own frame while the playhead is at `f`; null when it has nothing to show then. */ frame(f: number): number | null }
/** One picture to draw now. */
interface Look { p: Project; seq: Sequence; f: number; canvas: HTMLCanvasElement; w: number; h: number }

/** Everything audible about a timeline as one hash. Projects never change in place, so each is only read once. */
const audible = new WeakMap<Project, Map<string, string>>();
function audibleKey(p: Project, id: string): string {
  let m = audible.get(p);
  if (!m) audible.set(p, (m = new Map()));
  let k = m.get(id);
  if (k === undefined) { const seq = p.sequences[id]; m.set(id, (k = hashJson([id, seq.duration, seq.fps, seq.buses, seq.master, flattenAudio(p, id).map((a) => [a, 'assetId' in a.clip ? p.assets[a.clip.assetId]?.derived : 0])]))); }
  return k;
}

export class Player {
  readonly pictures = new PictureStore(() => this.invalidate());
  readonly small = new SmallStore(() => { this.invalidate(); for (const f of this.smallListeners) f(); });
  readonly smallListeners = new Set<() => void>();
  readonly videos = new VideoPool(() => { if (!this.rate) this.invalidate(); });
  readonly sound = new Sound(() => { usePreview.setState({ sound: this.sound.state, soundProblem: this.sound.problem }); if (this.sound.state === 'ready' && this.rate) this.#resound(); });
  readonly host: RenderHost;
  /** Called after every draw with the canvas, for scopes. */
  readonly drawn = new Set<(c: HTMLCanvasElement) => void>();
  rate = 0;
  #canvas: HTMLCanvasElement | null = null;
  #display = { w: 0, h: 0 };
  #pos = 0;
  #anchor = { pos: 0, t: 0, audio: false };
  #raf = 0;
  #dirty = true;
  #lastDrawn = -1;
  #exactTimer = 0;
  #exact = true;
  #peek: number | null = null;
  #quality = 0;
  #perf = { draws: 0, ms: 0, dropped: 0, calm: 0, ceiling: 0, before: 0, pointless: false };
  #scan = 0;
  #soon: Need[] = [];
  #until: number | null = null;
  #offs: (() => void)[] = [];
  #mixKey = '';
  #mixTimer = 0;
  readonly #beside = new Set<Beside>();
  /** What is heard instead of the open timeline while pictures are compared. */
  #listen: Shown | 'nothing' | null = null;
  #playing: Need[] = [];
  /** Draw statistics of the current playback, for tests and for the quality label. */
  stats = { drawn: 0, dropped: 0, avgMs: 0, drift: 0 };

  constructor() {
    this.host = { createCanvas: (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c as unknown as Surface; }, image: (r) => this.#image(r) };
    let last: Project | null = null, seq = '';
    const look = () => {
      const p = currentProject(), id = useEditor.getState().seqId;
      if (!p || (p === last && id === seq)) return;
      if (id !== seq || p.sequences !== last?.sequences) for (const f of familiesOf(p)) void loadFamily(f).then((ok) => { if (ok) this.invalidate(); });
      if (id !== seq) { this.pause(); this.sound.forget(); this.#mixKey = ''; }
      last = p; seq = id;
      this.invalidate();
    };
    const all = () => { look(); if (!useEditor.getState().draft) this.#syncSound(); };
    this.#offs.push(useEditor.subscribe(all), useProject.subscribe(all));
    all();
    this.#raf = requestAnimationFrame(this.#tick);
  }
  close(): void { cancelAnimationFrame(this.#raf); clearTimeout(this.#exactTimer); clearTimeout(this.#mixTimer); for (const f of this.#offs) f(); this.videos.close(); this.pictures.clear(); this.sound.close(); this.rate = 0; useHead.setState({ rate: 0 }); }

  attach(canvas: HTMLCanvasElement | null): void { this.#canvas = canvas; this.invalidate(); }
  /** Size on screen in device pixels. */
  resize(w: number, h: number): void { if (w !== this.#display.w || h !== this.#display.h) { this.#display = { w, h }; this.invalidate(); } }
  invalidate(): void { this.#dirty = true; }
  /** Draws another picture along with the main one until the returned function is called. */
  addBeside(b: Beside): () => void { this.#beside.add(b); this.invalidate(); return () => { this.#beside.delete(b); this.invalidate(); }; }
  /** Draws the main picture from a changed copy of the project, to look at a step inside an effect. Undo it with the returned function. */
  lookThrough(fn: ((p: Project) => Project) | null): () => void { this.#through = fn; this.#seen = null; this.invalidate(); return () => { if (this.#through === fn) { this.#through = null; this.invalidate(); } }; }
  #through: ((p: Project) => Project) | null = null;
  #seen: { from: Project; to: Project } | null = null;
  #altered(p: Project): Project { if (!this.#through) return p; if (this.#seen?.from !== p) this.#seen = { from: p, to: this.#through(p) }; return this.#seen.to; }
  /** Null goes back to the sound of the open timeline. */
  listen(to: Shown | 'nothing' | null): void { this.#listen = to; this.sound.mute(to === 'nothing'); this.#syncSound(); }
  get seq(): Sequence | null { return currentProject()?.sequences[useEditor.getState().seqId] ?? null; }

  // ───────────── transport ─────────────

  get frame(): number { return Math.floor(this.#pos + 1e-6); }
  /** With `until`, stops there once and forgets about it. */
  async play(rate = 1, until: number | null = null): Promise<void> {
    const seq = this.seq;
    if (!seq) return;
    this.#until = until;
    const { from, to } = this.bounds(seq);
    if (rate > 0 && (this.#pos >= to - 1 || this.#pos < from)) this.#pos = from;
    if (rate < 0 && this.#pos <= from) this.#pos = to - 1;
    this.rate = rate;
    useHead.setState({ rate });
    await this.sound.wake();
    if (this.rate !== rate) return; // paused again before the sound device answered
    this.stats = { drawn: 0, dropped: 0, avgMs: 0, drift: 0 };
    this.#perf = { draws: 0, ms: 0, dropped: 0, calm: 0, ceiling: 0, before: 0, pointless: false };
    this.#scan = 0;
    this.#resound();
  }
  pause(): void {
    this.#until = null;
    if (this.rate) { this.rate = 0; this.sound.stop(); this.videos.stop(); this.#pos = this.frame; }
    this.#exact = true;
    this.invalidate();
    useHead.setState({ rate: 0, frame: this.frame, settled: this.frame });
  }
  toggle(): void { if (this.rate) this.pause(); else void this.play(1); }
  /** `scrub` shows the light copy first and plays a grain of sound; the exact frame follows once the pointer rests. */
  seek(frame: number, o: { scrub?: boolean } = {}): void {
    const seq = this.seq;
    if (!seq) return;
    const next = Math.max(0, Math.min(seq.duration - 1, Math.round(frame))), moved = next !== this.frame;
    this.#pos = next;
    clearTimeout(this.#exactTimer);
    this.#exact = !o.scrub;
    if (o.scrub) {
      this.#exactTimer = window.setTimeout(() => { this.#exact = true; this.invalidate(); }, EXACT_AFTER_MS);
      if (moved && !this.rate && useEditor.getState().scrubAudio) { void this.sound.wake(); this.sound.grain(next / fpsNumber(seq.fps)); }
    }
    if (this.rate) this.#resound();
    this.invalidate();
    useHead.setState({ frame: next, settled: next });
  }
  /** Shows another frame without moving the playhead: the edit point while it is being trimmed. */
  peek(frame: number | null): void {
    if (this.rate || frame === this.#peek) return;
    this.#peek = frame;
    clearTimeout(this.#exactTimer);
    this.#exact = frame === null;
    if (frame !== null) this.#exactTimer = window.setTimeout(() => { this.#exact = true; this.invalidate(); }, EXACT_AFTER_MS);
    this.invalidate();
  }
  bounds(seq: Sequence): { from: number; to: number } {
    const { range } = useEditor.getState(), from = Math.min(range.in ?? 0, seq.duration - 1), to = Math.min(range.out ?? seq.duration, seq.duration);
    return useEditor.getState().loop || range.in !== null || range.out !== null ? { from, to: Math.max(from + 1, to) } : { from: 0, to: seq.duration };
  }
  /** Lines the clock and the sound up with the playhead. */
  #resound(): void {
    const seq = this.seq;
    if (!seq || !this.rate) return;
    const now = this.sound.now(), t = now.t + (now.audio ? 0.03 : 0);
    this.#anchor = { pos: this.#pos, t: now.audio ? t : now.t, audio: now.audio };
    this.sound.start(this.#pos / fpsNumber(seq.fps), this.rate, t);
  }

  // ───────────── sound ─────────────

  /**
   * Fetches a new mix only when something audible changed. The saved timeline is mixed by the server, once it has the
   * change; anything else on screen is mixed here by the same code.
   */
  #syncSound(): void {
    const { payload, saving } = useProject.getState(), { seqId: id, shown } = useEditor.getState(), saved = payload?.project;
    if (!saved?.sequences[id]) return;
    const other = this.#listen && this.#listen !== 'nothing' ? this.#listen : shown ? { project: shown.project, seqId: id } : null;
    const own = other?.project.sequences[other.seqId] && (other.seqId !== id || audibleKey(other.project, other.seqId) !== audibleKey(saved, id)) ? other : null;
    if (!own && saving !== 'saved') return;
    const { project: p, seqId } = own ?? { project: saved, seqId: id }, key = `${own ? 'own' : 'saved'}|${audibleKey(p, seqId)}`;
    if (key === this.#mixKey) return;
    clearTimeout(this.#mixTimer);
    this.#mixTimer = window.setTimeout(() => {
      this.#mixKey = key;
      const seq = p.sequences[seqId], seconds = seq.duration / fpsNumber(seq.fps);
      void (own ? this.sound.loadOwn(key, seconds, () => mixOf(p, seqId, key)) : this.sound.load(p.id, seqId, seconds));
    }, this.#mixKey ? (own ? 60 : 350) : 0);
  }
  retrySound(): void { this.#mixKey = ''; this.#syncSound(); }

  // ───────────── drawing ─────────────

  #tick = (): void => {
    this.#raf = requestAnimationFrame(this.#tick);
    const seq = this.seq;
    if (!seq || (!this.#canvas && !this.#beside.size)) return;
    if (this.rate) this.#advance(seq);
    else if (this.#dirty) { this.#dirty = false; this.#draw(this.#peek ?? this.frame, 1); }
  };
  #advance(seq: Sequence): void {
    const fps = fpsNumber(seq.fps), now = this.sound.now(), { from, to } = this.bounds(seq);
    if (now.audio !== this.#anchor.audio) { this.#resound(); return; } // the sound device came or went
    this.#pos = this.#anchor.pos + Math.max(0, now.heard - this.#anchor.t) * this.rate * fps;
    if (this.rate > 0 ? this.#pos >= to : this.#pos < from) {
      if (useEditor.getState().loop) { this.#pos = this.rate > 0 ? from : to - 1; this.#resound(); } else { this.#pos = this.rate > 0 ? to - 1 : from; this.pause(); return; }
    }
    if (this.#until !== null && this.rate > 0 && this.#pos >= this.#until) { this.#pos = Math.max(from, this.#until - 1); this.pause(); return; }
    const f = this.frame;
    if (f === this.#lastDrawn && !this.#dirty) return;
    const step = Math.abs(f - this.#lastDrawn);
    if (step > 1 && step < 20 && this.rate === 1) { this.#perf.dropped += step - 1; this.stats.dropped += step - 1; }
    this.#dirty = false;
    this.sound.keepUp(this.#pos / fps);
    const began = performance.now();
    this.#draw(f, QUALITIES[this.#quality]);
    this.#adapt(performance.now() - began, 1000 / fps);
    useHead.setState({ frame: f });
  }
  /**
   * Lowers the drawn size when frames are missed, and raises it again after a calm stretch. When a smaller size turns out
   * not to be faster, the time is going somewhere else and the sharper picture comes back.
   */
  #adapt(ms: number, budget: number): void {
    const q = this.#perf;
    q.draws++; q.ms += ms;
    this.stats.drawn++; this.stats.avgMs += (ms - this.stats.avgMs) / this.stats.drawn;
    if (q.draws < 24) return;
    const mean = q.ms / q.draws, slow = mean > budget * 0.75 || q.dropped > 3;
    if (q.before) {
      if (mean > q.before * 0.88 && this.#quality > 0) { this.#quality--; q.pointless = true; }
      q.before = 0;
    } else if (slow && !q.pointless && this.#quality < QUALITIES.length - 1) { q.before = mean; this.#quality++; q.ceiling = this.#quality; q.calm = 0; }
    else if (!slow && mean < budget * 0.3 && this.#quality > q.ceiling && ++q.calm > 5) { this.#quality--; q.calm = 0; }
    q.draws = q.ms = q.dropped = 0;
    if (usePreview.getState().quality !== QUALITIES[this.#quality]) usePreview.setState({ quality: QUALITIES[this.#quality] });
  }
  /** Every picture to draw while the playhead is at `frame`. */
  #looks(frame: number): Look[] {
    const p = currentProject(), seq = this.seq, out: Look[] = [];
    if (p && seq && this.#canvas && this.#display.w) { const q = this.#altered(p); out.push({ p: q, seq: q.sequences[seq.id], f: Math.max(0, Math.min(frame, seq.duration - 1)), canvas: this.#canvas, ...this.#display }); }
    for (const b of this.#beside) {
      const s = b.source(), other = s?.project.sequences[s.seqId], f = b.frame(frame);
      if (s && other && b.w && f !== null && f >= 0 && f < other.duration) out.push({ p: s.project, seq: other, f, canvas: b.canvas, w: b.w, h: b.h });
      else b.canvas.getContext('2d', { alpha: false })?.clearRect(0, 0, b.canvas.width, b.canvas.height);
    }
    return out;
  }
  #draw(frame: number, quality: number): void {
    const looks = this.#looks(frame), warnings: string[] = [];
    this.#lastDrawn = frame;
    if (!looks.length) return;
    this.#prepare(looks);
    this.#approximate = false;
    let waits = false;
    for (const l of looks) {
      const scale = Math.min(1, l.w / l.seq.width) * quality, w = Math.max(2, Math.round(l.seq.width * scale)), h = Math.max(2, Math.round(l.seq.height * scale));
      if (l.canvas.width !== w || l.canvas.height !== h) { l.canvas.width = w; l.canvas.height = h; }
      const ctx = l.canvas.getContext('2d', { alpha: false });
      if (!ctx) continue;
      this.#look = l;
      const report = renderFrame(ctx as unknown as Ctx2D, l.p, l.seq.id, l.f, this.host, { scale: w / l.seq.width });
      this.#look = null;
      warnings.push(...report.warnings);
      waits ||= report.missing.length > 0 && !report.missing.every((r) => this.pictures.failed(pictureKey(l.p, r)));
      for (const fn of this.drawn) fn(l.canvas);
    }
    const s = usePreview.getState(), waiting = !this.rate && (this.#approximate || waits);
    if (s.waiting !== waiting || !same(s.warnings, warnings)) usePreview.setState({ waiting, warnings });
  }
  /** The picture being drawn right now, so the renderer's requests are answered from the right project. */
  #look: Look | null = null;
  #approximate = false;

  // ───────────── loading ─────────────

  #exactKey(l: Look, assetId: string, sec: number): string { return `x:${this.#exactWidth(l, assetId)}:${pictureKey(l.p, { type: 'video', assetId, sec })}`; }
  /** Wide enough for the canvas, from a few fixed sizes so the server can reuse its work. */
  #exactWidth(l: Look, assetId: string): number {
    const v = l.p.assets[assetId]?.video, aspect = v ? v.width / v.height : 1, need = Math.max(l.w, l.h * aspect);
    return Math.min(v?.width ?? 1920, [640, 960, 1280, 1920].find((w) => w >= need) ?? 1920);
  }
  #prepare(looks: Look[]): void {
    type Video = Extract<FrameRequest, { type: 'video' }>;
    const videos: { l: Look; r: Video }[] = [];
    for (const l of looks) for (const r of collectRequests(l.p, l.seq.id, l.f)) if (r.type === 'video') videos.push({ l, r }); else this.#loadStill(l.p, r);
    const names = (test: (a: Project['assets'][string] | undefined) => boolean) => [...new Set(videos.filter(({ l, r }) => test(l.p.assets[r.assetId])).map(({ l, r }) => l.p.assets[r.assetId]?.name ?? 'A recording'))];
    const offline = names((a) => !a || a.offline), noProxy = names((a) => !!a && !a.offline && !a.derived.proxy), replaced = names((a) => !!a?.changed && !a.offline), shown = usePreview.getState();
    if (!same(shown.noProxy, noProxy) || !same(shown.offline, offline) || !same(shown.replaced, replaced)) usePreview.setState({ noProxy, offline, replaced });

    if (this.rate) {
      const after = new Map(looks.map((l) => [l, collectRequests(l.p, l.seq.id, Math.min(l.seq.duration - 1, l.f + 1)).filter((r): r is Video => r.type === 'video')]));
      const needs = videos.flatMap(({ l, r }): Need[] => {
        const address = this.#proxy(l.p, r.assetId), fps = fpsNumber(l.seq.fps);
        if (!address) { this.#loadExact(l, r.assetId, Math.floor(r.sec * 2) / 2); return []; }
        const next = after.get(l)!.filter((x) => x.assetId === r.assetId).sort((a, b) => Math.abs(a.sec - r.sec) - Math.abs(b.sec - r.sec))[0];
        const pace = next && Math.abs(next.sec - r.sec) < 0.5 ? (next.sec - r.sec) * fps : 1;
        return [{ asset: r.assetId, address, sec: r.sec, rate: pace * this.rate }];
      });
      // The same moment shown twice needs one video, not two.
      this.#playing = needs.filter((n, i) => !needs.slice(0, i).some((m) => m.address === n.address && Math.abs(m.sec - n.sec) < 0.02));
      if (this.rate === 1 || (this.rate > 0 && this.rate <= 2)) {
        if (this.#scan-- <= 0) { this.#scan = 6; this.#lookAhead(looks, this.#playing); }
        this.videos.play(this.#playing, this.#soon, 1 / fpsNumber(looks[0].seq.fps));
        const el = needs[0] && this.videos.picture(needs[0].asset, needs[0].sec, 1);
        if (el) this.stats.drift = el.currentTime - needs[0].sec;
      } else this.videos.jump(this.#playing);
      return;
    }
    this.pictures.dropLoading('x:', new Set(videos.map(({ l, r }) => this.#exactKey(l, r.assetId, r.sec))));
    const pending = videos.filter(({ l, r }) => !this.pictures.has(this.#exactKey(l, r.assetId, r.sec)));
    if (pending.length) this.videos.jump(pending.flatMap(({ l, r }) => { const address = this.#proxy(l.p, r.assetId); return address ? [{ asset: r.assetId, address, sec: r.sec, rate: 0 }] : []; }));
    if (!this.#exact) return;
    for (const { l, r } of pending) this.#loadExact(l, r.assetId, r.sec);
    // Stepping one frame at a time should never wait.
    if (!pending.length) for (const l of looks) for (const d of [1, -1]) { const n = l.f + d; if (n >= 0 && n < l.seq.duration) for (const r of collectRequests(l.p, l.seq.id, n)) if (r.type === 'video') this.#loadExact(l, r.assetId, r.sec); else this.#loadStill(l.p, r); }
  }
  #proxy(p: Project, assetId: string): string | null { const x = p.assets[assetId]?.derived.proxy; return x ? url.file(p.id, x) : null; }
  #loadStill(p: Project, r: FrameRequest): void { const a = pictureAddress(p, r); if (a) this.pictures.load(pictureKey(p, r), a); }
  #loadExact(l: Look, assetId: string, sec: number): void { this.pictures.load(this.#exactKey(l, assetId, sec), url.assetFrame(l.p.id, assetId, sec, this.#exactWidth(l, assetId))); }

  /** Decodes coming pages and parks videos on the first frame of the next shot, so cuts land without a gap. */
  #lookAhead(looks: Look[], playing: Need[]): void {
    const soon: Need[] = [], loop = useEditor.getState().loop, main = this.seq!, end = this.bounds(main).to, head = this.frame;
    const known = playing.map((n) => ({ asset: n.asset, sec: n.sec, rate: n.rate / this.rate }));
    for (let k = 1; k <= LOOK_AHEAD * this.rate; k++) {
      let on = head + k;
      if (on >= end) { if (!loop) break; on = this.bounds(main).from + (on - end); }
      for (const l of looks) {
        const g = l.f + on - head, fps = fpsNumber(l.seq.fps);
        if (g < 0 || g >= l.seq.duration) continue;
        for (const r of collectRequests(l.p, l.seq.id, g)) {
          if (r.type !== 'video') { this.#loadStill(l.p, r); continue; }
          // Two uses of the same recording count as one shot when the second simply carries on from the first.
          if (known.some((n) => n.asset === r.assetId && Math.abs(n.sec + (k * n.rate) / fps - r.sec) < 0.25)) continue;
          const address = this.#proxy(l.p, r.assetId);
          known.push({ asset: r.assetId, sec: r.sec - k / fps, rate: 1 });
          if (address && soon.length < 3) soon.push({ asset: r.assetId, address, sec: r.sec, rate: 1 });
        }
      }
    }
    this.#soon = soon;
  }
  #image(r: FrameRequest): CanvasImageSource | null {
    // Asked outside a drawing only to measure something, which never needs the pixels to be exact.
    const p = this.#look?.p ?? currentProject(), l = this.#look ?? (p && this.seq ? { p, seq: this.seq, f: this.frame, canvas: this.#canvas!, ...this.#display } : null);
    if (!p || !l) return null;
    if (r.type !== 'video') return this.pictures.get(pictureKey(p, r));
    const fps = p.assets[r.assetId]?.video?.fps ?? 30;
    if (this.rate) {
      const v = this.videos.picture(r.assetId, r.sec, 0.5);
      if (v) return this.#light(v, l.canvas);
      const still = this.pictures.get(this.#exactKey(l, r.assetId, r.sec)) ?? this.pictures.get(this.#exactKey(l, r.assetId, Math.floor(r.sec * 2) / 2));
      if (still) return still;
    } else {
      const exact = this.pictures.get(this.#exactKey(l, r.assetId, r.sec));
      if (exact) return exact;
      this.#approximate = true;
      const v = this.videos.picture(r.assetId, r.sec, 1 / fps);
      if (v) return v;
      const held = this.videos.held(r.assetId, r.sec);
      if (held) return held;
    }
    return this.small.thumb(p, r.assetId, r.sec) ?? this.videos.picture(r.assetId, r.sec, 2);
  }
  #lights = new Map<HTMLVideoElement, HTMLCanvasElement>();
  /**
   * A moving picture that will be drawn much smaller than it is. The renderer would halve it at full size first, which is
   * right for stills and exports but costs more than everything else together while playing on a machine without a GPU.
   */
  #light(v: HTMLVideoElement, on: HTMLCanvasElement | null): CanvasImageSource {
    const target = (on?.height ?? 0) * 1.3;
    if (!target || v.videoHeight < target * 1.3) return v;
    const h = Math.round(target), w = Math.round((v.videoWidth * h) / v.videoHeight);
    let c = this.#lights.get(v);
    if (!c) { c = document.createElement('canvas'); this.#lights.set(v, c); if (this.#lights.size > 8) this.#lights.delete(this.#lights.keys().next().value!); }
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const ctx = c.getContext('2d', { alpha: false })!;
    ctx.imageSmoothingQuality = 'low';
    ctx.drawImage(v, 0, 0, w, h);
    return c;
  }
  get debug() { return { pos: this.#pos, playing: this.#playing, soon: this.#soon, videos: this.videos.stats, stats: this.stats, clock: this.sound.now(), quality: QUALITIES[this.#quality] }; }
}

let current: Player | null = null;
/** The open editor's player. Only components inside the editor may ask for it. */
export function player(): Player { if (!current) throw new Error('The editor is not open.'); return current; }
export function openPlayer(): Player { return (current ??= new Player()); }
export function closePlayer(): void { current?.close(); current = null; }
