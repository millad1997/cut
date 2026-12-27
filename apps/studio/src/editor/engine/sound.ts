/**
 * Plays the finished mix, the same file an export would contain. Short cuts are held in memory, which starts and jumps
 * instantly; long ones stream through an <audio> element that is kept in step with the clock.
 */
import type { Pcm } from '@cut/audio';
import { url } from '../../api.ts';

export type SoundState = 'none' | 'loading' | 'ready' | 'updating' | 'failed';
/** Above this a decoded mix would take hundreds of megabytes. */
const IN_MEMORY_SEC = 360;
const FADE = 0.012;

export class Sound {
  state: SoundState = 'none';
  problem = '';
  #ctx: AudioContext | null = null;
  #out: GainNode | null = null;
  #meters: AnalyserNode[] = [];
  #buffer: AudioBuffer | null = null;
  #backwards: AudioBuffer | null = null;
  #element: HTMLAudioElement | null = null;
  #etag = '';
  #loading: AbortController | null = null;
  #source: { node: AudioBufferSourceNode; gain: GainNode } | null = null;
  #changed: () => void;
  constructor(changed: () => void) { this.#changed = changed; }

  #open(): AudioContext {
    if (!this.#ctx) {
      const ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
      this.#ctx = ctx;
      this.#out = ctx.createGain();
      this.#out.gain.value = this.#muted ? 0 : 1;
      const split = ctx.createChannelSplitter(2);
      this.#meters = [0, 1].map((c) => { const a = ctx.createAnalyser(); a.fftSize = 2048; a.smoothingTimeConstant = 0; split.connect(a, c); return a; });
      this.#out.connect(split); this.#out.connect(ctx.destination);
    }
    return this.#ctx;
  }
  /** Seconds on the clock the picture follows. The sound card's own clock while it runs, because that is what is heard. */
  now(): { t: number; heard: number; audio: boolean } {
    const c = this.#ctx;
    if (c?.state === 'running') return { t: c.currentTime, heard: c.currentTime - (c.outputLatency || c.baseLatency || 0), audio: true };
    const t = performance.now() / 1000;
    return { t, heard: t, audio: false };
  }
  /** Browsers only allow sound after a click or key press. Waits briefly; playback goes ahead silently if there is no sound device. */
  async wake(): Promise<void> {
    const ctx = this.#open();
    if (ctx.state !== 'running') await Promise.race([ctx.resume().catch(() => undefined), new Promise((r) => setTimeout(r, 250))]);
  }

  async load(projectId: string, seqId: string, seconds: number): Promise<boolean> {
    this.#loading?.abort();
    const stop = (this.#loading = new AbortController());
    this.#set(this.#buffer || this.#element ? 'updating' : 'loading');
    const address = url.mix(projectId, seqId);
    try {
      if (seconds > IN_MEMORY_SEC) {
        const head = await fetch(address, { method: 'HEAD', signal: stop.signal });
        if (!head.ok) throw new Error(await reason(await fetch(address, { signal: stop.signal })));
        const tag = head.headers.get('etag') ?? '';
        if (tag === this.#etag && this.#element) { this.#set('ready'); return false; }
        const el = new Audio(`${address}&v=${encodeURIComponent(tag.replace(/"/g, ''))}`);
        el.preload = 'auto';
        this.#drop();
        this.#open().createMediaElementSource(el).connect(this.#out!);
        this.#element = el; this.#etag = tag;
        this.#set('ready');
        return true;
      }
      const r = await fetch(address, { signal: stop.signal, cache: 'no-cache' });
      if (!r.ok) throw new Error(await reason(r));
      const tag = r.headers.get('etag') ?? '';
      if (tag && tag === this.#etag && this.#buffer) { this.#set('ready'); return false; }
      const buffer = await this.#open().decodeAudioData(await r.arrayBuffer());
      if (stop.signal.aborted) return false;
      this.#drop();
      this.#buffer = buffer; this.#etag = tag;
      this.#set('ready');
      return true;
    } catch (e) {
      if (stop.signal.aborted || (e as Error).name === 'AbortError') return false;
      this.problem = (e as Error).message || 'The sound could not be mixed.';
      this.#set('failed');
      return false;
    }
  }
  /** Plays a mix made on this page. `key` names it, so asking for the same one again costs nothing. */
  async loadOwn(key: string, seconds: number, mix: () => Promise<Pcm>): Promise<boolean> {
    this.#loading?.abort();
    const stop = (this.#loading = new AbortController());
    this.#set(this.#buffer || this.#element ? 'updating' : 'loading');
    try {
      if (seconds > IN_MEMORY_SEC) throw new Error('A cut longer than six minutes is only mixed once it is saved.');
      const pcm = await mix();
      if (stop.signal.aborted) return false;
      const buffer = this.#open().createBuffer(2, Math.max(1, pcm.channels[0].length), pcm.sampleRate);
      for (let c = 0; c < 2; c++) buffer.copyToChannel(pcm.channels[c] as Float32Array<ArrayBuffer>, c);
      this.#drop();
      this.#buffer = buffer; this.#etag = key;
      this.#set('ready');
      return true;
    } catch (e) {
      if (stop.signal.aborted) return false;
      this.#drop(); this.#etag = '';
      this.problem = (e as Error).message;
      this.#set('failed');
      return false;
    }
  }
  /** Silences playback without stopping its clock. */
  mute(on: boolean): void { this.#muted = on; if (this.#out) this.#out.gain.value = on ? 0 : 1; }
  #muted = false;
  #set(state: SoundState): void { if (state !== 'failed') this.problem = ''; if (this.state !== state) { this.state = state; this.#changed(); } }
  #drop(): void { this.#element?.pause(); this.#element = null; this.#buffer = null; this.#backwards = null; }
  forget(): void { this.#loading?.abort(); this.stop(); this.#drop(); this.#etag = ''; this.#set('none'); }

  /** Starts at `sec` when the clock reads `t`. */
  start(sec: number, rate: number, t: number): void {
    this.stop();
    const ctx = this.#ctx;
    if (!ctx || ctx.state !== 'running') return;
    if (this.#element) { if (rate > 0) { const el = this.#element; el.currentTime = Math.max(0, sec); el.playbackRate = Math.min(4, rate); void el.play().catch(() => undefined); } return; }
    if (!this.#buffer) return;
    if (rate < 0) this.#backwards ??= reversed(ctx, this.#buffer);
    const buffer = rate < 0 ? this.#backwards! : this.#buffer, at = rate < 0 ? buffer.duration - sec : sec;
    const late = Math.max(0, ctx.currentTime + 0.005 - t), when = t + late, offset = at + late * Math.abs(rate);
    if (offset < 0 || offset >= buffer.duration) return;
    const node = ctx.createBufferSource(), gain = ctx.createGain();
    node.buffer = buffer; node.playbackRate.value = Math.abs(rate);
    gain.gain.setValueAtTime(0, when); gain.gain.linearRampToValueAtTime(1, when + FADE);
    node.connect(gain).connect(this.#out!);
    node.start(when, offset);
    this.#source = { node, gain };
  }
  stop(): void {
    this.#element?.pause();
    const s = this.#source, ctx = this.#ctx;
    this.#source = null;
    if (!s || !ctx) return;
    s.gain.gain.cancelScheduledValues(ctx.currentTime);
    s.gain.gain.setTargetAtTime(0, ctx.currentTime, FADE / 3);
    s.node.stop(ctx.currentTime + FADE * 2);
  }
  /** Streams drift; pulls them back when it would be noticed. */
  keepUp(sec: number): void { const el = this.#element; if (el && !el.paused && !el.seeking && Math.abs(el.currentTime - sec) > 0.08) el.currentTime = sec; }
  /** One short grain, heard while dragging the playhead. */
  grain(sec: number): void {
    const ctx = this.#ctx, b = this.#buffer;
    if (!ctx || ctx.state !== 'running' || !b || sec >= b.duration) return;
    const node = ctx.createBufferSource(), g = ctx.createGain(), t = ctx.currentTime, len = 0.07;
    node.buffer = b;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.9, t + 0.008); g.gain.setValueAtTime(0.9, t + len - 0.02); g.gain.linearRampToValueAtTime(0, t + len);
    node.connect(g).connect(this.#out!);
    node.start(t, Math.max(0, sec), len);
  }
  #heard: AudioBufferSourceNode | null = null;
  /** Lets a sound be heard before it is added. Starting another one stops the last. */
  async audition(pcm: Pcm): Promise<void> {
    await this.wake();
    const ctx = this.#ctx!, b = ctx.createBuffer(2, pcm.channels[0].length, pcm.sampleRate);
    for (let c = 0; c < 2; c++) b.copyToChannel(Float32Array.from(pcm.channels[c] ?? pcm.channels[0]), c);
    this.#heard?.stop();
    const node = (this.#heard = ctx.createBufferSource());
    node.buffer = b; node.connect(this.#out!); node.start();
  }
  /** Highest level of the last 43 ms per channel, in dBFS. */
  levels(): [number, number] {
    const read = (a: AnalyserNode | undefined): number => { if (!a) return -Infinity; const d = new Float32Array(a.fftSize); a.getFloatTimeDomainData(d); let p = 0; for (const v of d) if (Math.abs(v) > p) p = Math.abs(v); return p ? 20 * Math.log10(p) : -Infinity; };
    return [read(this.#meters[0]), read(this.#meters[1])];
  }
  close(): void { this.forget(); void this.#ctx?.close().catch(() => undefined); this.#ctx = null; }
}
async function reason(r: Response): Promise<string> { try { return ((await r.json()) as { error?: string }).error ?? `The sound could not be mixed (${r.status}).`; } catch { return `The sound could not be mixed (${r.status}).`; } }
function reversed(ctx: AudioContext, b: AudioBuffer): AudioBuffer {
  const out = ctx.createBuffer(b.numberOfChannels, b.length, b.sampleRate);
  for (let c = 0; c < b.numberOfChannels; c++) out.copyToChannel(Float32Array.from(b.getChannelData(c)).reverse(), c);
  return out;
}
