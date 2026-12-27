/**
 * The player's one source of truth: film, checkpoint, live window. Views read `state` and call methods.
 *
 *   start → playing ⇄ paused → matching → aligned → opening → live → returning → playing → … → ended
 *
 * `aligned` is the swap itself: the live page lies exactly over the film before anything moves.
 */
import type { LiveCheckpoint, LiveManifest, LiveSession, Placement } from '@cut/livekit/manifest.ts';
import { Demo } from './demo.ts';
import { alignedPose, contain, largePose, openPose, poseClip, poseTransform, shifted, wayBetween, type Box, type Pose } from './geometry.ts';
import { Replay } from './replay.ts';

export type Phase = 'start' | 'playing' | 'paused' | 'matching' | 'aligned' | 'opening' | 'live' | 'returning' | 'ended';
export interface State {
  phase: Phase; frame: number;
  checkpoint: LiveCheckpoint | null;
  /** What the viewer has in hand. */
  mode: 'live' | 'guided' | null;
  /** Why it is the recording, or what differs from the film. */
  why: string | null; changed: string | null;
  steps: { done: number; total: number } | null;
  /** The page shows what the film was waiting for; seconds until it goes on by itself. */
  goingOn: number | null;
  /** Recording: which action is next, or null while one plays; `total` when all are done. */
  guidedStep: number | null; missed: number;
  restarting: boolean; large: boolean; small: boolean;
  message: string | null;
  /** How to reach the demos, as of the last time somebody asked; null until the first answer. */
  session: LiveSession | null;
  muted: boolean; captions: boolean; waiting: boolean; failed: string | null;
}
type Ready = { kind: 'live'; demo: Demo; same: boolean; differences: string[] } | { kind: 'guided'; replay: Replay; why: string } | { kind: 'none'; why: string };

const EASE = 'cubic-bezier(0.3, 0, 0.1, 1)';
const EARLY_SEC = 20, GO_ON_SEC = 4;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const sleep = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
const remembered = (key: string): string | null => { try { return localStorage.getItem(key); } catch { return null; } };
const remember = (key: string, v: string): void => { try { localStorage.setItem(key, v); } catch { /* private windows may refuse */ } };

export class Player {
  readonly manifest: LiveManifest; readonly #ask: () => Promise<LiveSession>;
  readonly fps: number;
  state: State;
  readonly #listeners = new Set<() => void>();
  #stage!: HTMLElement; #video!: HTMLVideoElement; #window!: HTMLElement;
  #film: Box = { x: 0, y: 0, w: 1, h: 1 };
  #next: { id: string; ready: Promise<Ready> } | null = null;
  #current: Ready | null = null;
  #off: (() => void)[] = []; #countdown: ReturnType<typeof setInterval> | undefined; #messageTimer: ReturnType<typeof setTimeout> | undefined;
  /** Counts viewings of a checkpoint, so work for one that was left does nothing. */
  #visit = 0;
  #last = -1;

  constructor(manifest: LiveManifest, ask: () => Promise<LiveSession>) {
    this.manifest = manifest; this.#ask = ask; this.fps = manifest.video.fps.num / manifest.video.fps.den;
    this.state = {
      phase: 'start', frame: 0, checkpoint: null, mode: null, why: null, changed: null, steps: null, goingOn: null, guidedStep: null, missed: 0, restarting: false, large: false, small: false, message: null, session: null,
      muted: false, captions: remembered('cut-live-captions') !== 'off', waiting: false, failed: null,
    };
  }
  subscribe = (fn: () => void): (() => void) => { this.#listeners.add(fn); return () => this.#listeners.delete(fn); };
  snapshot = (): State => this.state;
  #set(patch: Partial<State>): void {
    const before = this.state.phase;
    this.state = { ...this.state, ...patch };
    for (const f of this.#listeners) f();
    if (this.state.phase !== before) dispatchEvent(new CustomEvent('cut-live', { detail: { phase: this.state.phase, checkpoint: this.state.checkpoint?.id ?? null, mode: this.state.mode } }));
  }
  #say(message: string): void { clearTimeout(this.#messageTimer); this.#set({ message }); this.#messageTimer = setTimeout(() => this.#set({ message: null }), 6000); }

  // ── the stage ──
  attach(stage: HTMLElement, video: HTMLVideoElement, win: HTMLElement): () => void {
    this.#stage = stage; this.#video = video; this.#window = win;
    const on = <K extends keyof HTMLMediaElementEventMap>(t: K, f: () => void) => { video.addEventListener(t, f); this.#off.push(() => video.removeEventListener(t, f)); };
    on('ended', () => { if (this.state.phase === 'playing') this.#set({ phase: 'ended', frame: this.manifest.video.frames }); });
    on('waiting', () => this.#set({ waiting: true })); on('playing', () => this.#set({ waiting: false })); on('canplay', () => this.#set({ waiting: false }));
    on('error', () => this.#set({ failed: 'The film could not be played. The file may be missing, or this browser cannot show it.' }));
    on('pause', () => { if (this.state.phase === 'playing' && !video.ended && video.readyState > 1) this.#set({ phase: 'paused' }); });
    on('loadedmetadata', () => void this.#makeSeekable());
    if (video.readyState > 0) void this.#makeSeekable();
    if (video.error) this.#set({ failed: 'The film could not be played. The file may be missing, or this browser cannot show it.' });
    const size = new ResizeObserver(() => this.layout());
    size.observe(stage); this.#off.push(() => size.disconnect());
    // The demo's own script reports links that lead away. When code in the page leaves without a link, the browser stops it and says so here.
    const stopped = (e: SecurityPolicyViolationEvent) => { const c = this.state.checkpoint; if (c && /^(frame|child)-src/.test(e.effectiveDirective)) void this.#swapToRecording(c, 'The demo tried to open an address outside its own site, so it was closed.'); };
    document.addEventListener('securitypolicyviolation', stopped); this.#off.push(() => document.removeEventListener('securitypolicyviolation', stopped));
    this.#watchFilm();
    this.layout();
    // The film never waits for a demo: this may take seconds when a site is slow to answer.
    void this.#sessionNow();
    return () => { this.#leave(); this.#next?.ready.then(drop, () => {}); this.#next = null; for (const f of this.#off) f(); this.#off = []; video.pause(); };
  }
  /**
   * Simple web servers cannot send part of a file, and then browsers cannot move about in a film: stopping on an exact frame would
   * jump to the beginning. In that case the whole film is fetched first.
   */
  async #makeSeekable(): Promise<void> {
    const v = this.#video, reach = v.seekable.length ? v.seekable.end(v.seekable.length - 1) : 0;
    if (v.src.startsWith('blob:') || reach >= v.duration - 0.05) return;
    const file = await fetch(v.src).then((r) => (r.ok ? r.blob() : null), () => null);
    if (!file || this.#video !== v || v.src.startsWith('blob:')) return;
    const at = v.currentTime, src = URL.createObjectURL(file);
    this.#off.push(() => URL.revokeObjectURL(src));
    v.src = src; v.currentTime = at;
    if (this.state.phase === 'playing') await v.play().catch(() => {});
  }
  #area(margin = 0): Box { return { x: margin, y: margin, w: this.#stage.clientWidth - margin * 2, h: this.#stage.clientHeight - margin * 2 }; }
  layout(): void {
    const f = contain(this.manifest.video, this.#area());
    this.#film = f;
    Object.assign(this.#video.style, { left: `${f.x}px`, top: `${f.y}px`, width: `${f.w}px`, height: `${f.h}px` });
    const under = this.#stage.clientHeight - f.y - f.h > 90;
    this.#stage.toggleAttribute('data-under', under); // room for subtitles below the picture
    this.#stage.style.setProperty('--film-w', `${f.w}px`); this.#stage.style.setProperty('--film-x', `${f.x}px`); this.#stage.style.setProperty('--film-b', `${this.#stage.clientHeight - f.y - f.h}px`);
    const c = this.state.checkpoint;
    if (!c) return;
    if (this.state.phase === 'aligned') this.#gate.style.clipPath = this.#edges(false);
    if (this.state.phase === 'live') this.#settle(c); else this.#place(this.state.phase === 'opening' ? this.#open(c) : this.#aligned(c) ?? this.#open(c));
  }
  #aligned(c: LiveCheckpoint, at: Placement | null = c.placement): Pose | null { return at && alignedPose(this.#film, this.manifest.video, at, c.window); }
  /** The page as the viewer will use it. On a small screen a page made for a large one opens enlarged, at the spot that matters. */
  #view(c: LiveCheckpoint): { pose: Pose; scroll: [number, number] } {
    const pose = openPose(c.window, this.#area(this.#stage.clientWidth < 700 ? 6 : 14)), small = pose.scale < 0.6;
    if (small !== this.state.small) this.#set({ small });
    if (!small || !this.state.large) return { pose, scroll: [0, 0] };
    const r = c.guided?.steps.find((s) => s.rect)?.rect, v = c.placement?.view ?? [0, 0, c.window.width, c.window.height];
    return largePose(c.window, this.#area(6), r ? [r[0] + Math.min(r[2], 300) / 2, r[1] + r[3] / 2] : [v[0] + v[2] / 2, v[1] + v[3] / 2]);
  }
  #open(c: LiveCheckpoint): Pose { const v = this.#view(c); return shifted(v.pose, v.scroll); }
  /** Lands the open window. The same picture as before, but now the stage can be scrolled. */
  #settle(c: LiveCheckpoint): void {
    const v = this.#view(c), scrolls = v.pose.scale * c.window.width > this.#stage.clientWidth;
    this.#place(v.pose);
    this.#stage.toggleAttribute('data-large', scrolls);
    this.#stage.scrollTo({ left: v.scroll[0], top: v.scroll[1], behavior: 'instant' });
  }
  #unscroll(): [number, number] { const s = this.#stage, at: [number, number] = [s.scrollLeft, s.scrollTop]; s.removeAttribute('data-large'); s.scrollTo({ left: 0, top: 0, behavior: 'instant' }); return at; }
  get #gate(): HTMLElement { return this.#window.parentElement!; }
  /** Where the film ends, as a clip; `open` is the whole stage. */
  #edges(open: boolean): string { const f = this.#film, s = this.#stage; return open ? 'inset(0px)' : `inset(${[f.y, s.clientWidth - f.x - f.w, s.clientHeight - f.y - f.h, f.x].map((n) => `${Math.max(0, n)}px`).join(' ')})`; }
  get #content(): HTMLElement | null { return this.#window.querySelector<HTMLElement>('.window-content'); }
  #place(p: Pose): void {
    this.#window.style.transform = poseTransform(p);
    this.#window.style.setProperty('--px', String(1 / p.scale)); this.#window.style.setProperty('--cut', `${p.clip[2]}px`);
    if (this.#content) this.#content.style.clipPath = poseClip(p);
  }
  async #move(from: Pose, to: Pose, ms: number, opening: boolean): Promise<void> {
    this.#gate.style.clipPath = this.#edges(!opening);
    if (!calm.matches) {
      // Out of a camera's view, the browser would find its own way between two matrices, through shapes no page can have.
      const how = { duration: ms, easing: EASE }, size = { width: this.#window.offsetWidth, height: this.#window.offsetHeight }, way = from.matrix || to.matrix ? wayBetween(from, to, size, 24) : [from, to];
      await Promise.all([this.#window.animate(way.map((p) => ({ transform: poseTransform(p) })), how), this.#content?.animate(way.map((p) => ({ clipPath: poseClip(p) })), how), this.#gate.animate([opening, !opening].map((o) => ({ clipPath: this.#edges(!o) })), how)].map((a) => a?.finished)).catch(() => {});
    }
    this.#gate.style.clipPath = opening ? 'none' : this.#edges(false);
    this.#place(to);
  }
  async #fade(from: number, to: number, ms: number): Promise<void> {
    this.#window.style.opacity = String(from);
    await this.#window.animate([{ opacity: from }, { opacity: to }], { duration: calm.matches ? 120 : ms, easing: 'linear' }).finished.catch(() => {});
    this.#window.style.opacity = String(to);
  }

  // ── the film ──
  /** Follows the picture itself where the browser can report it, so the film stops on the frame that was chosen. */
  #watchFilm(): void {
    const v = this.#video, precise = typeof v.requestVideoFrameCallback === 'function';
    let handle = 0;
    const look = (time: number) => {
      const frame = Math.floor(time * this.fps + 0.01);
      if (this.state.phase === 'playing') {
        const hit = this.manifest.checkpoints.find((c) => c.frame > this.#last && c.frame <= frame);
        this.#last = frame;
        if (hit) { void this.enter(hit.id); return; }
        this.#prepareNext(frame);
      }
      if (frame !== this.state.frame && this.state.phase !== 'ended') this.#set({ frame: Math.min(frame, this.manifest.video.frames) });
    };
    const tick = precise
      ? () => { handle = v.requestVideoFrameCallback((_n, m) => { look(m.mediaTime); tick(); }); }
      : () => { handle = requestAnimationFrame(() => { if (!v.seeking) look(v.currentTime); tick(); }); };
    tick();
    this.#off.push(() => (precise ? v.cancelVideoFrameCallback(handle) : cancelAnimationFrame(handle)));
  }
  async #showFrame(frame: number): Promise<void> {
    const v = this.#video, t = Math.min((frame + 0.5) / this.fps, Math.max(0, (v.duration || Infinity) - 0.001));
    this.#last = frame;
    this.#set({ frame });
    if (Math.abs(v.currentTime - t) < 1e-4 && !v.seeking) return;
    await Promise.race([new Promise<void>((r) => { v.addEventListener('seeked', () => r(), { once: true }); v.currentTime = t; }), sleep(3000)]);
    // The new picture is on screen one paint after the seek has finished.
    await new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); });
  }
  async play(): Promise<void> {
    if (this.#busy()) return;
    if (this.state.phase === 'ended') await this.#showFrame(0);
    if (this.state.phase === 'start') this.#prepareNext(0);
    this.#set({ phase: 'playing' });
    try { await this.#video.play(); } catch (e) {
      if ((e as Error).name === 'NotAllowedError' && !this.#video.muted) { this.setMuted(true); this.#say('This browser starts films without sound. Turn it on below.'); await this.#video.play().catch(() => this.#set({ phase: 'paused' })); }
      else if ((e as Error).name !== 'AbortError') this.#set({ phase: 'paused' });
    }
  }
  pause(): void { if (this.state.phase === 'playing') { this.#set({ phase: 'paused' }); this.#video.pause(); } }
  toggle(): void { if (this.state.phase === 'playing') this.pause(); else void this.play(); }
  #busy(): boolean { return ['matching', 'aligned', 'opening', 'live', 'returning'].includes(this.state.phase); }
  /** Moving past a checkpoint by hand does not open it; only playing into one does, or choosing it. */
  seek(frame: number): void {
    if (this.#busy()) return;
    const f = Math.max(0, Math.min(this.manifest.video.frames - 1, Math.round(frame)));
    if (this.state.phase === 'start' || this.state.phase === 'ended') this.#set({ phase: 'paused' });
    void this.#showFrame(f);
  }
  setMuted(muted: boolean): void { this.#video.muted = muted; this.#set({ muted }); }
  setCaptions(captions: boolean): void { remember('cut-live-captions', captions ? 'on' : 'off'); this.#set({ captions }); }

  // ── getting ready ──
  async #sessionNow(): Promise<LiveSession> { const session = await this.#ask(); this.#set({ session }); return session; }
  #prepareNext(frame: number): void {
    const c = this.manifest.checkpoints.find((x) => x.frame > frame);
    if (c && c.frame - frame < EARLY_SEC * this.fps && this.#next?.id !== c.id) this.#prepare(c);
  }
  #prepare(c: LiveCheckpoint): Promise<Ready> {
    if (this.#next?.id === c.id) return this.#next.ready;
    this.#next?.ready.then(drop, () => {});
    const box = document.createElement('div');
    box.className = 'window-content';
    this.#window.replaceChildren(box);
    this.#window.style.width = `${c.window.width}px`; this.#window.style.height = `${c.window.height}px`;
    this.#window.style.opacity = '0';
    const p = this.#aligned(c);
    if (p) this.#place(p);
    const ready = this.#openDemo(c, box);
    this.#next = { id: c.id, ready };
    return ready;
  }
  async #openDemo(c: LiveCheckpoint, box: HTMLElement): Promise<Ready> {
    // Asked again each time: a demo may have been started or stopped since the page was opened.
    const s = (await this.#sessionNow()).checkpoints[c.id];
    let why = !s ? 'No live demo was set up for this moment.' : 'whyNot' in s ? s.whyNot : null;
    if (s && 'link' in s) {
      let demo: Demo | null = null;
      try {
        demo = new Demo(s.link, box);
        const r = await demo.reach((done, total) => { if (this.state.checkpoint?.id === c.id) this.#set({ steps: { done, total } }); });
        // Playing starts the work early; a field the demo focused must not take the keyboard from the film.
        if (document.activeElement === demo.frame && !this.#busy()) demo.frame.blur();
        // Some of what is changed on the way, such as cookies that are not kept, is only known once the page has been opened.
        void this.#sessionNow();
        return { kind: 'live', demo, same: r.same && c.match.verdict !== 'different', differences: r.differences.length ? r.differences : c.match.verdict === 'different' ? [c.match.note] : [] };
      } catch (e) {
        demo?.close();
        why = e instanceof Error ? e.message : String(e);
      }
    }
    if (!c.guided) return { kind: 'none', why: why ?? 'The live demo is not available.' };
    const replay = new Replay(c.guided, box);
    try { await replay.load(); } catch { return { kind: 'none', why: 'The guided recording could not be loaded.' }; }
    return { kind: 'guided', replay, why: why ?? '' };
  }

  // ── handing over ──
  async enter(id: string): Promise<void> {
    const c = this.manifest.checkpoints.find((x) => x.id === id);
    if (!c || this.#busy()) return;
    const visit = ++this.#visit;
    this.#video.pause();
    this.#set({ phase: 'matching', checkpoint: c, mode: null, why: null, changed: null, steps: null, goingOn: null, guidedStep: null, large: openPose(c.window, this.#area(6)).scale < 0.45, message: null });
    const frame = this.#showFrame(c.frame), ready = await this.#prepare(c);
    await frame;
    if (visit !== this.#visit) return;
    this.#next = null;
    if (ready.kind === 'none') { this.#say(`${ready.why} The film plays on.`); return this.#goOn(); }
    this.#current = ready;
    this.#set({ mode: ready.kind, why: ready.kind === 'guided' ? ready.why : null, changed: ready.kind === 'live' && !ready.same ? ready.differences[0] ?? 'The page is not quite as it was filmed.' : null });

    // Only something that is what the film shows may take its place without a seam.
    const from = this.#aligned(c), seamless = from !== null && (ready.kind === 'live' ? ready.same : ready.replay.guided.exact), to = this.#open(c);
    this.#place(seamless ? from : to);
    this.#gate.style.clipPath = seamless ? this.#edges(false) : 'none';
    await this.#fade(0, 1, 200);
    if (visit !== this.#visit) return;
    if (seamless) {
      this.#set({ phase: 'aligned' });
      this.#giveKeyboard(ready);
      await sleep(calm.matches ? 0 : 60);
      if (visit !== this.#visit) return;
      this.#set({ phase: 'opening' });
      await this.#move(this.#aligned(c) ?? from, this.#open(c), 680, true);
    } else this.#set({ phase: 'opening' });
    if (visit !== this.#visit) return;
    this.#set({ phase: 'live' });
    this.#settle(c);
    this.#begin(c, ready);
  }
  #giveKeyboard(r: Ready): void {
    // One paint later: until the view has caught up, the window is still inert and cannot take it.
    if (r.kind === 'live') requestAnimationFrame(() => { if (this.#current !== r || document.activeElement === r.demo.frame) return; r.demo.frame.focus({ preventScroll: true }); r.demo.talk.ask('focus', {}).catch(() => { /* only a cursor */ }); });
  }
  #begin(c: LiveCheckpoint, r: Ready): void {
    if (r.kind === 'live') {
      this.#giveKeyboard(r);
      r.demo.talk.onNotice = (n) => {
        if (n.what === 'reached') this.#startCountdown();
        else if (n.what === 'active') this.stay();
        else if (n.what === 'escape') void this.resume();
        else if (n.what === 'left') this.#say(`That link leads to ${n.detail}. The live demo stays on its own site.`);
      };
      r.demo.talk.onProblem = (why) => void this.#swapToRecording(c, why);
      if (c.resume.when === 'state') r.demo.talk.ask('watch', { selector: c.resume.selector, ...(c.resume.text && { text: c.resume.text }) }).catch(() => { /* the button is always there */ });
    }
    if (r.kind === 'guided') void this.#guide(r.replay, 0);
  }
  /** The demo broke while in use: the recording takes over, and says so. */
  async #swapToRecording(c: LiveCheckpoint, why: string): Promise<void> {
    if (this.state.phase !== 'live' || this.#current?.kind !== 'live') return;
    this.#current.demo.close(); this.#current = null;
    if (!c.guided) { this.#say(why); return this.resume(); }
    const replay = new Replay(c.guided, this.#content!);
    try { await replay.load(); } catch { this.#say(why); return this.resume(); }
    this.#current = { kind: 'guided', replay, why };
    this.#set({ mode: 'guided', why, changed: null, goingOn: null });
    void this.#guide(replay, 0);
  }

  #startCountdown(): void {
    if (this.state.phase !== 'live' || this.state.goingOn !== null) return;
    this.#set({ goingOn: GO_ON_SEC });
    this.#countdown = setInterval(() => { const left = (this.state.goingOn ?? 0) - 1; if (left <= 0) void this.resume(); else this.#set({ goingOn: left }); }, 1000);
  }
  /** Keep trying things: the film waits for the button. */
  stay(): void { clearInterval(this.#countdown); if (this.state.goingOn !== null) this.#set({ goingOn: null }); }

  async startOver(): Promise<void> {
    const c = this.state.checkpoint, r = this.#current;
    if (!c || !r || this.state.phase !== 'live' || this.state.restarting) return;
    this.stay();
    if (r.kind === 'guided') { r.replay.rewind(); void this.#guide(r.replay, 0); return; }
    if (r.kind !== 'live') return;
    const visit = this.#visit;
    this.#set({ restarting: true });
    r.demo.close();
    this.#current = null;
    const ready = await this.#openDemo(c, this.#content!);
    if (visit !== this.#visit) return drop(ready);
    this.#set({ restarting: false });
    if (ready.kind === 'none') { this.#say(ready.why); return this.resume(); }
    this.#current = ready;
    this.#set({ mode: ready.kind, why: ready.kind === 'guided' ? ready.why : null });
    this.#begin(c, ready);
  }
  setLarge(large: boolean): void { this.#set({ large }); this.layout(); }

  // ── the recording ──
  async #guide(replay: Replay, step: number): Promise<void> {
    const steps = replay.guided.steps, s = steps[step];
    this.#set({ guidedStep: step, missed: 0 });
    if (!s) { await replay.play(steps.at(-1)?.to ?? replay.guided.start, replay.guided.end); return; }
    if (!s.rect && !s.point) await this.#perform(replay, step);
  }
  async #perform(replay: Replay, step: number): Promise<void> {
    const s = replay.guided.steps[step], visit = this.#visit;
    this.#set({ guidedStep: null });
    await replay.play(s.from, s.to);
    if (visit === this.#visit && this.#current?.kind === 'guided' && this.#current.replay === replay) await this.#guide(replay, step + 1);
  }
  /** The viewer did the marked action. */
  doStep(): void { const r = this.#current, i = this.state.guidedStep; if (r?.kind === 'guided' && i !== null && r.replay.guided.steps[i]) void this.#perform(r.replay, i); }
  missStep(): void { this.#set({ missed: this.state.missed + 1 }); }

  // ── and back ──
  /** Where the film shows what it was waiting for, if the page shows it now. Somebody who chose something else sees the film do it. */
  async #didIt(c: LiveCheckpoint): Promise<LiveCheckpoint['done'] | null> {
    const r = this.#current;
    if (!c.done || c.resume.when !== 'state' || !r) return null;
    if (r.kind === 'guided') return r.replay.guided.steps.length === 1 && this.state.guidedStep === 1 ? c.done : null;
    if (r.kind !== 'live') return null;
    return r.demo.talk.ask('until', { selector: c.resume.selector, ...(c.resume.text && { text: c.resume.text }), stableMs: 0, timeoutMs: 150, label: '' }, 600).then(() => c.done, () => null);
  }
  /** Leaves the live page, or stops waiting for it, and goes on with the film. */
  async resume(): Promise<void> {
    const c = this.state.checkpoint;
    if (!c) return;
    if (this.state.phase === 'matching') { this.#visit++; this.#next?.ready.then(drop, () => {}); this.#next = null; this.#window.replaceChildren(); return this.#goOn(); }
    if (this.state.phase !== 'live') return;
    clearInterval(this.#countdown);
    const visit = ++this.#visit, shown = await this.#didIt(c), from = shifted(this.#view(c).pose, this.#unscroll());
    if (visit !== this.#visit) return;
    this.#set({ phase: 'returning', restarting: false, guidedStep: null, goingOn: null });
    // The film moves on behind the window, so that it is waiting in the state the viewer leaves the page in.
    if (shown) await this.#showFrame(shown.frame);
    if (visit !== this.#visit) return;
    const back = this.#aligned(c, shown ? shown.placement : c.placement);
    if (back) await this.#move(from, back, 560, false); else this.#place(from);
    if (visit !== this.#visit) return;
    await this.#fade(1, 0, 220);
    if (visit !== this.#visit) return;
    this.#leave();
    await this.#goOn();
  }
  #leave(): void { clearInterval(this.#countdown); if (this.#current) drop(this.#current); this.#current = null; this.#window.replaceChildren(); this.#window.style.opacity = '0'; this.#unscroll(); }
  async #goOn(): Promise<void> {
    this.#set({ phase: 'paused', checkpoint: null, mode: null, why: null, changed: null, steps: null, goingOn: null, guidedStep: null, large: false });
    await this.play();
  }
}
function drop(r: Ready): void { if (r.kind === 'live') r.demo.close(); if (r.kind === 'guided') r.replay.close(); }
