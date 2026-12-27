/**
 * Lays the recording: the voice as an unbroken chain of pieces, and under everything else the person's own picture for every
 * one of them. Where the page is on top the person carries on underneath, so any cut can be moved or opened up later.
 */
import type { AudioClip, CaptionClip, Rect, Transcript, VideoClip } from '@cut/core';
import { breakText, measureText, scaleStyle, type CutBuilder, type Recipe } from '@cut/director';
import { frame as framed, levelVoices, personFor, roomTone, trim, type Piece, type Reel, type Removed } from '@cut/footage';
import { faceAt } from '@cut/footage/people.ts';
import { cropSize } from '@cut/footage/reframe.ts';
import type { Bond } from './bond.ts';
import { LEADS } from './stories.ts';
import { bare, type Speech } from './speech.ts';
import { capacity, type Kind, type Place, type Stage, type Words } from './stage.ts';

/** What is on screen from one second of the cut to another. */
export interface Shot { from: number; to: number; kind: Kind }
export interface SayOptions { /** Silence of the recording to keep after the last word, at most. */ tail?: number; /** Seconds before the next sentence at which the tail has to stop. More when that sentence is not used, so nobody is seen starting it. */ clear?: number; head?: number; /** Leaves out "So now" when nothing came before it. */ fresh?: boolean; /** Uses the whole sentence, mistake and correction included. */ whole?: boolean; /** The words are on screen in another form. */ shown?: boolean; beat?: string; evidenceId?: string }
export interface Heard { speech: Speech; from: number; to: number; /** How long before the voice the person is already seen, from the breath before the sentence. */ lead: number; /** End of the last word. */ said: number; /** When a word of the sentence is heard, by its index in `speech.tokens`. */ at(i: number): { t0: number; t1: number } | null; first: number }
interface Laid { piece: Piece; at: number; dur: number; sound: AudioClip; lead: number }
interface Uttered { text: string; t0: number; t1: number; speaker?: string; shown: boolean; evidenceId?: string }

const FADE = 0.034;
export class Talk {
  readonly heard: Heard[] = [];
  readonly removed: Removed[];
  /** Words that are set as a headline, for the subtitle files. */
  readonly unseen: { text: string; t0: number; t1: number }[] = [];
  private readonly laid: Laid[] = [];
  private readonly words: Uttered[] = [];
  readonly b: CutBuilder; readonly bond: Bond; readonly recipe: Recipe; readonly stage: Stage;
  private readonly cleanup: 'none' | 'light' | 'tight';
  private readonly gains: Map<string, number>;
  private end = 0;
  /** Where this timeline starts: before the first word the person is already there. */
  private readonly begins: number;
  constructor(b: CutBuilder, bond: Bond, recipe: Recipe, stage: Stage, cleanup: 'none' | 'light' | 'tight', from = 0, removed: Removed[] = []) {
    this.b = b; this.bond = bond; this.recipe = recipe; this.stage = stage; this.cleanup = cleanup; this.end = this.begins = from; this.removed = removed;
    this.gains = levelVoices(bond.transcript, bond.reel.analysis.sound);
  }
  get now(): number { return this.end; }
  private get reel(): Reel { return this.bond.reel; }

  private pieces(s: Speech, o: SayOptions): ReturnType<typeof trim> {
    const all = this.bond.transcript, own = new Set(s.words.map((w) => all.words.indexOf(w))), { line } = s, drop = new Set<number>();
    if (!o.whole) for (let i = line.w0; i < line.w1; i++) if (!own.has(i)) drop.add(i);
    if (o.fresh) for (let i = line.w0; i < line.w1 - 3 && LEADS.test(bare(all.words[i].text)); i++) if (all.words[i + 1].t0 - all.words[i].t1 > 0.09 || LEADS.test(bare(all.words[i + 1].text))) drop.add(i);
    const t: Transcript = drop.size ? { ...all, words: all.words.map((w, i) => (drop.has(i) ? { ...w, flags: ['false-start'] } : w)) } : all;
    const r = trim(t, [line], this.reel.analysis, { cleanup: this.cleanup === 'none' && drop.size ? 'light' : this.cleanup, pace: this.recipe.pace, head: o.head ?? 0.08, tail: Math.min(o.tail ?? 0.2, Math.max(0.12, line.after - (o.clear ?? 0.12))) });
    // Offsets are looked up by place, because `trim` hands back the words it was given.
    return { pieces: r.pieces, removed: r.removed.map((x) => (s.correction === null && drop.size && x.why === 'False start' ? { ...x, why: 'Taken back by the speaker' } : x)) };
  }
  measure(s: Speech, o: SayOptions = {}): number { return this.pieces(s, o).pieces.reduce((n, p) => n + this.b.sec(Math.max(1, this.b.frame(p.to - p.from))), 0); }

  say(s: Speech, o: SayOptions = {}): Heard {
    const { b, reel } = this, { pieces, removed } = this.pieces(s, o), start = this.end, id = reel.asset.id, len = reel.asset.audio!.durationSec, times = new Map<number, { t0: number; t1: number }>();
    this.removed.push(...removed);
    // The picture may come before the voice, as far as the recording is quiet there. Lips and sound stay together.
    const p0 = pieces[0], prior = p0 ? this.bond.transcript.words.findLast((w) => w.t1 <= p0.from + 0.02)?.t1 ?? 0 : 0, last = this.laid.at(-1), runsOn = !!last && !!p0 && Math.abs(p0.from - last.piece.to) < 0.06, room = !p0 || runsOn ? 0 : Math.max(0, Math.min(last ? Math.min(0.24, last.dur * 0.4) : start - this.begins, p0.from - prior - 0.05)), early = b.sec(Math.floor(room * 30));
    let at = start, begins = true;
    for (const p of pieces) {
      const dur = b.sec(Math.max(1, b.frame(p.to - p.from))), lead = at > 0 ? Math.min(FADE, p.from) : 0, a = p.from - lead;
      const sound = b.audioClip(id, { at: at - lead, from: a, to: Math.min(len, p.from + dur + FADE), gain: this.gains.get(p.speaker ?? '') ?? 0, clean: this.noisy(), name: short(p.words.map((w) => w.text).join(' ')), beat: o.beat, evidenceId: o.evidenceId, fadeIn: FADE * 2, fadeOut: FADE * 2 });
      sound.linkId = b.id('link');
      this.laid.push({ piece: p, at, dur, sound, lead: p === p0 ? early : 0 });
      for (const w of p.words) {
        const t = { t0: Math.max(at, at + w.t0 - p.from), t1: Math.min(at + dur, at + w.t1 - p.from) }, i = s.words.findIndex((x) => Math.abs(x.t0 - w.t0) < 0.001);
        if (i >= 0) times.set(i, t);
        const text = begins ? w.text.charAt(0).toUpperCase() + w.text.slice(1) : w.text;
        begins = false;
        this.words.push({ text, ...t, speaker: w.speaker, shown: !!o.shown, evidenceId: o.evidenceId });
        if (o.shown) this.unseen.push({ text, ...t });
      }
      at += dur;
    }
    this.end = at;
    const all = [...times.values()], h: Heard = { speech: s, lead: early || (runsOn ? 0.2 : 0), from: start, to: at, said: Math.max(start, ...all.map((t) => t.t1)), first: Math.min(at, ...all.map((t) => t.t0)), at: (i) => times.get(i) ?? null };
    this.heard.push(h);
    return h;
  }
  /** Time in which nobody speaks. The person's last picture stays underneath. */
  wait(seconds: number): void { this.end = this.b.sec(this.b.frame(this.end + seconds)); }

  /** The person's picture for the whole of this timeline, framed for whatever is on top of it. `close` marks sentences seen from nearer. */
  person(shots: Shot[], until: number, close: (t: number) => number = () => 1, /** What is laid over the person while only the page is seen, where that is not the look's own area. */ over?: Rect): VideoClip[] {
    const { b, reel, stage } = this, v = reel.asset.video, out: VideoClip[] = [];
    if (!v) return out;
    const a = reel.analysis, src = { width: v.width, height: v.height }, end = b.frame(until), F = (t: number) => b.frame(t);
    this.laid.forEach((p, i) => {
      const next = this.laid[i + 1], begin = F(p.at - p.lead), stop = next ? F(next.at - next.lead) : end, talks = F(p.at + p.dur), offset = p.piece.from - p.at;
      for (const s of shots) {
        const f0 = Math.max(begin, F(s.from)), f1 = Math.min(stop, F(s.to));
        if (f1 <= f0) continue;
        const tile = s.kind === 'both' ? stage.tile : null, hidden = over ?? (!stage.page.own ? stage.page.box : stage.bleed ? null : inside(stage.page.box, this.recipe.look.framing.rotate ? 0.06 : 0.006)), place: Place = s.kind === 'page' && hidden ? { ...stage.face, box: hidden, own: false } : stage.face, box = tile?.box ?? place.box, aspect = box[2] / box[3], at = b.sec(f0), from = at + offset, live = b.sec(Math.max(1, Math.min(f1, Math.max(talks, f0 + 1)) - f0)), len = Math.min(live, Math.max(1 / 30, v.durationSec - from));
        const who = { type: 'person' as const, speaker: p.piece.speaker }, zoom = tile ? this.zoomFor(p.piece.speaker, from, aspect, src, tile.head) : close(at + live / 2);
        const crop = framed(a, src, who, from, from + len, { aspect, zoom, ...(tile ? { at: tile.at, dead: 0.2 } : { push: this.recipe.look.framing.drift || undefined }) }).crop;
        const clip = b.videoClip(reel.asset.id, { at, from, to: from + len, hold: b.sec(f1 - f0) - len > 0.01 ? b.sec(f1 - f0) - len : 0, sound: 'none', transition: null, crop, name: s.kind === 'page' ? 'Under the page' : s.kind === 'both' ? 'Beside the page' : 'To camera', beat: p.sound.beat, evidenceId: p.sound.evidenceId, ...(tile ? { box: tile.box, radius: tile.radius } : place.own ? {} : { box: place.box }) }).picture;
        clip.linkId = p.sound.linkId;
        out.push(clip);
      }
    });
    return out;
  }
  private zoomFor(speaker: string | undefined, t: number, aspect: number, src: { width: number; height: number }, head: number): number {
    const p = personFor(this.reel.analysis, { type: 'person', speaker }, t);
    return p ? Math.min(1, Math.max(0.3, faceAt(p, t)[3] / head / cropSize(src, aspect)[1])) : 1;
  }

  /** Seconds at which one piece of the recording ends and the next begins. A picture that changes almost there changes there. */
  get edges(): number[] { return this.laid.map((p) => p.at - p.lead); }
  /** Where the face is on the canvas while the person fills the picture, or null when it is not known. */
  faceOn(t: number): { top: number; chin: number; high: number } | null {
    const v = this.reel.asset.video, p = this.laid.findLast((x) => x.at <= t) ?? this.laid[0];
    if (!v || !p) return null;
    const at = p.piece.from + t - p.at, who = personFor(this.reel.analysis, { type: 'person', speaker: p.piece.speaker }, at), [, y, w, h] = this.stage.face.box;
    if (!who) return null;
    const src = { width: v.width, height: v.height }, crop = framed(this.reel.analysis, src, { type: 'person', speaker: p.piece.speaker }, at, at + 0.4, { aspect: w / h }).first, f = faceAt(who, at), high = (f[3] / crop[3]) * h, top = y + ((f[1] - crop[1]) / crop[3]) * h;
    // The finder marks brow to chin; hair takes about as much again as half of that.
    return { top: top - high * 0.42, chin: top + high, high };
  }

  /** Subtitles for everything said, broken wherever the arrangement changes, each in the place that arrangement leaves for words. */
  subtitles(shots: Shot[]): CaptionClip[] {
    const { b, recipe, stage } = this, look = recipe.look, out: CaptionClip[] = [], base = scaleStyle(look.type.caption, b.layout.k), punchy = recipe.captionPreset === 'punchy';
    for (const s of shots) {
      const own = this.words.filter((w) => !w.shown && (w.t0 + w.t1) / 2 >= s.from && (w.t0 + w.t1) / 2 < s.to), place: Words = stage.words[s.kind];
      if (!own.length) continue;
      const max = capacity(b, recipe, place), before = out.at(-1), start = b.frame(own[0].t0);
      if (before && before.start + before.duration > start) before.duration = Math.max(1, start - before.start);
      const clips = b.captionsFromWords(own.map(({ text, t0, t1, speaker }) => ({ text, t0, t1, speaker })), { y: place.y, style: place.style, evidenceId: own[0].evidenceId, cuts: this.heard.map((h) => h.from), cues: punchy ? { maxChars: Math.min(24, max), maxWords: 5, maxSec: 1.8 } : { maxChars: Math.min(max, recipe.captionPreset === 'subtitle' ? 62 : 50), maxWords: 11, maxSec: 3.4 } });
      for (const c of clips) {
        // A subtitle lingers after its last word, but not into the next picture.
        const stop = b.frame(s.to), over = c.start + c.duration - stop;
        if (over > 0 && s !== shots[shots.length - 1] && c.duration - over >= 8) c.duration -= over;
        // Quick words come up a moment early, in the silence before them, so there is time to read them.
        const last = out.at(-1), short = Math.ceil((c.text.length / 19.5) * 30) - c.duration, done = last ? last.start + Math.max(1, ...last.words.map((w) => w.f1)) + 2 : 0, free = c.start - Math.max(b.frame(s.from), done), early = Math.max(0, Math.min(short, free, 7));
        if (early) {
          if (last && last.start + last.duration > c.start - early) last.duration = c.start - early - last.start;
          c.start -= early; c.duration += early; for (const w of c.words) { w.f0 += early; w.f1 += early; } }
        // Set a little smaller before it takes a line more than there is room for.
        const style = { ...base, ...place.style }, across = (place.wrap ?? b.layout.caption.wrap) - 2 * (style.box?.padX ?? 0), plain = c.text.replace(/\s+/g, ' ');
        let size = style.size;
        while (size > style.size * 0.74 && measureText(plain, { ...style, size }, across).lines > place.lines) size *= 0.95;
        if (size < style.size) c.style = { ...style, size: Math.round(size) };
        if (place.wrap || size < style.size) c.text = breakText(plain, { ...style, size: Math.round(size) }, across);
        out.push(c);
      }
    }
    return out;
  }
  /** The room itself, for seconds in which nothing recorded is playing. */
  room(from: number, to: number): void {
    const tone = roomTone(this.reel.analysis);
    if (tone) for (let t = from; t < to - 0.1;) { const n = Math.min(tone[1] - tone[0], to - t); this.b.audioClip(this.reel.asset.id, { at: t, from: tone[0], to: tone[0] + n, bus: 'source', fadeIn: 0.06, fadeOut: 0.06, name: 'Room tone' }); t += Math.max(0.2, n - 0.05); }
  }
  /** The cleaned copy is for noisy rooms only, and only when one was made. */
  private noisy(): boolean { const s = this.reel.analysis.sound; if (!this.reel.asset.derived.audioClean || !s || this.cleanup === 'none') return false; const v = s.level.filter((x) => x > s.floor + 10).sort((p, q) => p - q); return (v[Math.floor(v.length * 0.7)] ?? 0) - s.floor < 32; }
}
/** A little smaller, so that nothing of it shows at the edges of what lies on top. */
const inside = ([x, y, w, h]: Rect, by: number): Rect => [x + w * by, y + w * by, w * (1 - 2 * by), h - 2 * w * by];
const short = (s: string) => (s.length > 44 ? `${s.slice(0, 42).trimEnd()}…` : s);
