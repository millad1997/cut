/**
 * A few <video> elements playing the light copies of footage. While playing they run by themselves and are only nudged
 * back into step; for scrubbing they jump, one seek at a time, always to the newest position asked for.
 */
interface Slot { el: HTMLVideoElement; asset: string; address: string; /** Where it was last sent. */ target: number; /** Asked for while a seek was still running. */ next: number | null; used: number; /** Copy of the last picture a seek landed on, shown while the next one is on its way. */ held: HTMLCanvasElement | null; heldAt: number }
export interface Need { asset: string; address: string; sec: number; /** Source seconds per real second. */ rate: number }

const MAX_SLOTS = 6;
/** Beyond this a jump is less visible than catching up. */
const JUMP = 0.3;

export class VideoPool {
  #slots: Slot[] = [];
  #changed: () => void;
  #tick = 0;
  constructor(changed: () => void) { this.#changed = changed; }

  #open(asset: string, address: string): Slot {
    let s = this.#slots.length < MAX_SLOTS ? undefined : [...this.#slots].filter((x) => x.used < this.#tick).sort((a, b) => a.used - b.used)[0];
    if (!s) {
      const el = document.createElement('video');
      el.muted = true; el.playsInline = true; el.preload = 'auto'; el.disablePictureInPicture = true;
      s = { el, asset: '', address: '', target: -1, next: null, used: 0, held: null, heldAt: 0 };
      const slot = s;
      el.addEventListener('seeked', () => { if (el.paused) hold(slot); if (slot.next !== null) { const t = slot.next; slot.next = null; this.#seek(slot, t); } this.#changed(); });
      el.addEventListener('loadeddata', () => this.#changed());
      this.#slots.push(s);
    }
    if (s.address !== address) { s.el.pause(); s.el.src = address; s.address = address; s.next = null; }
    s.asset = asset; s.target = -1; s.heldAt = -1e9;
    return s;
  }
  #seek(s: Slot, sec: number): void {
    if (s.el.seeking && s.target >= 0) { s.next = sec; return; }
    s.target = sec;
    s.el.currentTime = sec;
  }
  /** The slot already closest to a need, a prepared one, or a new one. */
  #claim(n: Need): Slot {
    const free = this.#slots.filter((s) => s.address === n.address && s.used < this.#tick);
    const off = (s: Slot) => Math.abs((s.el.seeking ? s.target : s.el.currentTime) - n.sec);
    const best = free.sort((a, b) => off(a) - off(b))[0];
    const s = best && (off(best) < 1 || this.#slots.length >= MAX_SLOTS) ? best : best ?? this.#open(n.asset, n.address);
    s.used = this.#tick;
    return s;
  }

  play(now: Need[], soon: Need[], frameSec: number): void {
    this.#tick++;
    for (const n of now) {
      const s = this.#claim(n), { el } = s;
      if (n.rate < 0.06) { if (!el.paused) el.pause(); if (!el.seeking && Math.abs(el.currentTime - n.sec) > frameSec) this.#seek(s, n.sec); continue; }
      const drift = n.sec - el.currentTime;
      if (!el.seeking && Math.abs(drift) > JUMP) this.#seek(s, n.sec + Math.min(0.08, frameSec) * n.rate);
      const pull = Math.abs(drift) > frameSec && Math.abs(drift) <= JUMP ? 1 + Math.max(-0.3, Math.min(0.3, drift * 2)) : 1, rate = Math.min(8, Math.max(0.07, n.rate * pull));
      if (Math.abs(el.playbackRate - rate) > 0.004) el.playbackRate = rate;
      if (el.paused && el.readyState >= 2) void el.play().catch(() => undefined); // refused only when the element is replaced a moment later
    }
    for (const n of soon) {
      const s = this.#claim(n);
      if (!s.el.paused) s.el.pause();
      if (Math.abs(s.target - n.sec) > 0.001) this.#seek(s, n.sec);
    }
    for (const s of this.#slots) if (s.used < this.#tick && !s.el.paused) s.el.pause();
  }
  /** Shows still positions as soon as each seek lands. */
  jump(now: Need[]): void {
    this.#tick++;
    for (const n of now) {
      const s = this.#claim(n);
      if (!s.el.paused) s.el.pause();
      if (Math.abs(s.target - n.sec) > 0.001) this.#seek(s, n.sec);
    }
    for (const s of this.#slots) if (s.used < this.#tick && !s.el.paused) s.el.pause();
  }
  stop(): void { for (const s of this.#slots) if (!s.el.paused) s.el.pause(); }

  /** What a video shows right now, if that is within `within` seconds of what is wanted. */
  picture(asset: string, sec: number, within: number): HTMLVideoElement | null {
    let best: Slot | null = null, d = within;
    for (const s of this.#slots) {
      if (s.asset !== asset || s.el.readyState < 2 || !s.el.videoWidth) continue;
      const off = Math.abs(s.el.currentTime - sec);
      if (off <= d) { best = s; d = off; }
    }
    return best?.el ?? null;
  }
  /** The last picture that arrived for a recording, for the moment between two seeks. */
  held(asset: string, sec: number): HTMLCanvasElement | null {
    const s = this.#slots.filter((x) => x.asset === asset && x.held && Math.abs(x.heldAt - sec) < 3).sort((a, b) => b.used - a.used)[0];
    return s?.held ?? null;
  }
  get stats(): { asset: string; at: number; paused: boolean; seeking: boolean; rate: number }[] { return this.#slots.map((s) => ({ asset: s.asset, at: s.el.currentTime, paused: s.el.paused, seeking: s.el.seeking, rate: s.el.playbackRate })); }
  close(): void { for (const s of this.#slots) { s.el.pause(); s.el.removeAttribute('src'); s.el.load(); } this.#slots = []; }
}

function hold(s: Slot): void {
  const { videoWidth: w, videoHeight: h } = s.el;
  if (!w || s.el.readyState < 2) return;
  s.held ??= document.createElement('canvas');
  if (s.held.width !== w || s.held.height !== h) { s.held.width = w; s.held.height = h; }
  s.held.getContext('2d')!.drawImage(s.el, 0, 0);
  s.heldAt = s.el.currentTime;
}
