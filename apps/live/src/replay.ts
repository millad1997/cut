/** Plays the filmed states of a page, one recorded action at a time. Draws pictures; never pretends to be the product. */
import type { Guided } from '@cut/livekit/manifest.ts';

export class Replay {
  readonly guided: Guided;
  readonly canvas = document.createElement('canvas');
  readonly #pics = new Map<string, HTMLImageElement>();
  #t: number; #raf = 0; #shown = '';

  constructor(g: Guided, host: HTMLElement) {
    this.guided = g; this.#t = g.start;
    this.canvas.className = 'replay';
    host.replaceChildren(this.canvas);
  }
  /** Ready once the first picture can be drawn; the rest follow in the order they are needed. */
  async load(): Promise<void> {
    const one = (src: string) => { let i = this.#pics.get(src); if (!i) { i = new Image(); i.src = `./${src}`; this.#pics.set(src, i); } return i.decode(); };
    await one(this.guided.states[0].src);
    this.#draw();
    void (async () => { for (const s of this.guided.states) await one(s.src).catch(() => { /* a missing picture is skipped when its turn comes */ }); })();
  }
  #draw(): void {
    const s = this.guided.states.findLast((x) => x.t <= this.#t + 1e-4) ?? this.guided.states[0], pic = this.#pics.get(s.src);
    if (!pic?.complete || !pic.naturalWidth || s.src === this.#shown) return;
    if (this.canvas.width !== pic.naturalWidth) { this.canvas.width = pic.naturalWidth; this.canvas.height = pic.naturalHeight; }
    this.canvas.getContext('2d')!.drawImage(pic, 0, 0);
    this.#shown = s.src;
  }
  /** Runs from one filmed moment to another at the speed it was filmed. */
  play(from: number, to: number): Promise<void> {
    cancelAnimationFrame(this.#raf);
    return new Promise((done) => {
      const t0 = performance.now();
      const step = () => { this.#t = Math.min(to, from + (performance.now() - t0) / 1000); this.#draw(); if (this.#t < to) this.#raf = requestAnimationFrame(step); else done(); };
      step();
    });
  }
  rewind(): void { cancelAnimationFrame(this.#raf); this.#t = this.guided.start; this.#shown = ''; this.#draw(); }
  close(): void { cancelAnimationFrame(this.#raf); this.canvas.remove(); }
}
