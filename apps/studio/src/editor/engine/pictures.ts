/**
 * Pictures for the preview. Drawing is synchronous, so everything is loaded ahead and looked up here:
 *  - page captures, images and layers: decoded off the main thread and kept while there is room
 *  - footage: exact frames from the server while paused, a playing <video> of the light copy otherwise
 */
import type { Project } from '@cut/core';
import { requestKey, type FrameRequest } from '@cut/renderer';
import { url } from '../../api.ts';

type Loaded = { state: 'ready'; bitmap: ImageBitmap; px: number } | { state: 'loading'; stop: AbortController } | { state: 'failed'; at: number };

/** Decoded pictures share this many pixels (4 bytes each): enough for about 40 phone pages at 3× density. */
const MAX_PIXELS = 130e6;
/** Something that failed is asked for again after this long, because a proxy or capture may have been finished meanwhile. */
const RETRY_MS = 4000;

export class PictureStore {
  #items = new Map<string, Loaded>();
  #pixels = 0;
  #changed: () => void;
  constructor(changed: () => void) { this.#changed = changed; }

  get(key: string): ImageBitmap | null {
    const hit = this.#items.get(key);
    if (hit?.state !== 'ready') return null;
    this.#items.delete(key); this.#items.set(key, hit); // most recently used last
    return hit.bitmap;
  }
  has(key: string): boolean { return this.#items.get(key)?.state === 'ready'; }
  failed(key: string): boolean { return this.#items.get(key)?.state === 'failed'; }
  get loading(): number { let n = 0; for (const v of this.#items.values()) if (v.state === 'loading') n++; return n; }

  load(key: string, address: string): void {
    const known = this.#items.get(key);
    if (known && !(known.state === 'failed' && performance.now() - known.at > RETRY_MS)) return;
    const stop = new AbortController();
    this.#items.set(key, { state: 'loading', stop });
    fetch(address, { signal: stop.signal })
      .then(async (r) => { if (!r.ok) throw new Error(String(r.status)); return createImageBitmap(await r.blob()); })
      .then((bitmap) => {
        if (stop.signal.aborted) { bitmap.close(); return; }
        const px = bitmap.width * bitmap.height;
        this.#items.delete(key); this.#items.set(key, { state: 'ready', bitmap, px });
        this.#pixels += px;
        this.#trim(key);
        this.#changed();
      })
      .catch((e: unknown) => { if ((e as Error).name === 'AbortError') return; this.#items.set(key, { state: 'failed', at: performance.now() }); this.#changed(); });
  }
  /** Stops loading everything under `prefix` that is no longer wanted. Scrubbing asks for far more than it stays to see. */
  dropLoading(prefix: string, keep: Set<string>): void {
    for (const [k, v] of this.#items) if (v.state === 'loading' && k.startsWith(prefix) && !keep.has(k)) { v.stop.abort(); this.#items.delete(k); }
  }
  #trim(newest: string): void {
    for (const [k, v] of this.#items) {
      if (this.#pixels <= MAX_PIXELS) return;
      if (v.state !== 'ready' || k === newest) continue;
      this.#items.delete(k); this.#pixels -= v.px; v.bitmap.close();
    }
  }
  clear(): void {
    for (const v of this.#items.values()) { if (v.state === 'ready') v.bitmap.close(); else if (v.state === 'loading') v.stop.abort(); }
    this.#items.clear(); this.#pixels = 0;
  }
}

/** Identity of a picture including its contents, so filming a page again or relinking a file never shows the old one. */
export function pictureKey(p: Project, r: FrameRequest): string {
  if (r.type === 'capture') return `c:${r.captureId}:${p.captures[r.captureId]?.frames[r.frame]?.hash ?? r.frame}`;
  if (r.type === 'layer') return `${requestKey(r)}:${p.captures[r.captureId]?.capturedAt ?? ''}`;
  const f = p.assets[r.assetId]?.file;
  return `${requestKey(r)}:${f?.hash?.slice(0, 12) ?? f?.mtimeMs ?? ''}`;
}
/** Where a still picture can be fetched, or null when the project does not hold it. */
export function pictureAddress(p: Project, r: FrameRequest): string | null {
  if (r.type === 'capture') { const f = p.captures[r.captureId]?.frames[r.frame]; return f ? url.file(p.id, f.file) : null; }
  if (r.type === 'layer') { const l = p.captures[r.captureId]?.layers.find((x) => x.id === r.layerId); return l ? url.file(p.id, l.file) : null; }
  if (r.type === 'image') { const a = p.assets[r.assetId]; if (!a) return null; return a.derived.proxy ? url.file(p.id, a.derived.proxy) : a.file.scope === 'project' ? url.file(p.id, a.file.path) : url.original(p.id, a.id); }
  return null;
}

// ───────────── thumbnails ─────────────

interface ThumbIndex { everySec: number; count: number; width: number; height: number }
export interface Peaks { perSecond: number; min: ArrayLike<number>; max: ArrayLike<number> }

/** Small pictures and waveforms, shared by the timeline and by the preview as a stand-in while the real frame loads. */
export class SmallStore {
  #json = new Map<string, unknown>();
  #images = new Map<string, HTMLImageElement | ImageBitmap | null>();
  #changed: () => void;
  constructor(changed: () => void) { this.#changed = changed; }

  #read<T>(address: string): T | null {
    if (this.#json.has(address)) return this.#json.get(address) as T | null;
    this.#json.set(address, null);
    fetch(address).then((r) => (r.ok ? r.json() : null)).then((v) => { this.#json.set(address, v); this.#changed(); }, () => { setTimeout(() => this.#json.delete(address), RETRY_MS); });
    return null;
  }
  waveform(p: Project, assetId: string): Peaks | null { const w = p.assets[assetId]?.derived.waveform; return w ? this.#read<Peaks>(url.file(p.id, w)) : null; }
  thumb(p: Project, assetId: string, sec: number): HTMLImageElement | null {
    const dir = p.assets[assetId]?.derived.thumbs, ix = dir ? this.#read<ThumbIndex>(url.file(p.id, `${dir}/index.json`)) : null;
    if (!dir || !ix) return null;
    const i = Math.max(0, Math.min(ix.count - 1, Math.floor(sec / ix.everySec + 1e-6)));
    return this.#image(url.file(p.id, `${dir}/${String(i).padStart(4, '0')}.jpg`)) as HTMLImageElement | null;
  }
  picture(p: Project, r: FrameRequest): HTMLImageElement | ImageBitmap | null { const a = pictureAddress(p, r); return a ? this.#image(a, 160) : null; }

  /** `shrinkTo` keeps full-size page captures from filling memory just to be shown an inch high. */
  #image(address: string, shrinkTo?: number): HTMLImageElement | ImageBitmap | null {
    const known = this.#images.get(address);
    if (known !== undefined) return known;
    this.#images.set(address, null);
    if (this.#images.size > 1500) this.#images.delete(this.#images.keys().next().value!);
    const done = (v: HTMLImageElement | ImageBitmap) => { this.#images.set(address, v); this.#changed(); };
    if (shrinkTo) fetch(address).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status))))).then((b) => createImageBitmap(b, { resizeWidth: shrinkTo, resizeQuality: 'medium' })).then(done, () => { setTimeout(() => this.#images.delete(address), RETRY_MS); });
    else { const i = new Image(); i.decoding = 'async'; i.onload = () => done(i); i.onerror = () => setTimeout(() => this.#images.delete(address), RETRY_MS); i.src = address; }
    return null;
  }
}
