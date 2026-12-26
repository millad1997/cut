/** The words of a cut, spoken or not. All lines are recorded in one go before anything is laid out, so pictures can be cut to them. */
import type { CaptionClip, NarrationResult, Sequence, StudioContext, TextStyle, TimedWord, Track } from '@cut/core';
import { readingSec, type CaptionPreset, type CutBuilder } from '@cut/director';

export interface Said { id: string; text: string }
export interface PlaceOptions { y?: number; style?: Partial<TextStyle>; /** Shows nothing while the voice speaks: the words are already on screen in another form. */ silent?: boolean; to?: number; preset?: CaptionPreset }

/** Words that are spoken while they are already on screen in another form. They still belong in the subtitle files. */
interface Unshown { text: string; t0: number; t1: number; words: TimedWord[] }

export class Voice {
  private readonly unshown = new Map<CutBuilder, Unshown[]>();
  readonly spoken: boolean;
  private readonly take: NarrationResult | null;
  private readonly texts: Map<string, string>;
  private constructor(lines: Said[], take: NarrationResult | null) { this.texts = new Map(lines.map((l) => [l.id, l.text])); this.take = take; this.spoken = take !== null; }

  static async record(ctx: StudioContext, lines: Said[], narrate: boolean, speed: number): Promise<Voice> {
    const unique = lines.filter((l, i) => l.text.trim() && lines.findIndex((x) => x.id === l.id) === i);
    if (!narrate || !ctx.narrator || !unique.length) return new Voice(unique, null);
    ctx.onProgress({ stage: 'direct', label: 'Recording the narration', progress: 0.2 });
    return new Voice(unique, await ctx.narrator.speak({ projectDir: ctx.projectDir, lines: unique.map((l) => ({ ...l, text: speakable(l.text) })), voice: ctx.project.brief.narrator, speed, signal: ctx.signal }));
  }
  has(id: string): boolean { return this.texts.has(id); }
  text(id: string): string { return this.texts.get(id) ?? ''; }
  /** Makes the recording part of the cut. Openings are separate timelines, so the main one has to carry it for them. */
  attach(b: CutBuilder): void { if (this.take) b.addAsset(this.take.asset); }

  /** Seconds the line needs: its sound when spoken, a comfortable reading otherwise. */
  sec(id: string): number { const l = this.line(id); return l ? l.t1 - l.t0 : this.has(id) ? readingSec(this.text(id)) : 0; }
  private line(id: string) { return this.take?.lines.find((l) => l.id === id); }

  /** Says a line at a moment of the cut, with its subtitles. Returns when it is over. */
  say(b: CutBuilder, id: string, at: number, o: PlaceOptions = {}): number {
    if (!this.has(id)) return at;
    const l = this.line(id);
    if (!l) { if (!o.silent) b.captionLines([{ text: this.text(id), at, to: o.to ?? at + readingSec(this.text(id)) + 0.35 }], { y: o.y, style: o.style }); return o.to ?? at + this.sec(id); }
    const [placed] = b.narrate(this.take!, [{ id, at }], { captions: false });
    const words = l.words.map((w) => ({ text: w.text, t0: at + w.t0 - l.t0, t1: at + w.t1 - l.t0 }));
    if (!o.silent) b.captionsFromWords(words, { y: o.y, style: o.style, preset: o.preset });
    else this.unshown.set(b, [...(this.unshown.get(b) ?? []), { text: this.text(id), t0: at, t1: placed.to, words }]);
    return placed.to;
  }
  /** A subtitle track that is exported but not drawn, for the lines above. */
  subtitles(b: CutBuilder, s: Sequence): Track | null {
    const list = (this.unshown.get(b) ?? []).sort((x, y) => x.t0 - y.t0);
    if (!list.length) return null;
    const clips = list.map((u, i): CaptionClip => {
      const start = b.frame(u.t0), end = Math.min(s.duration, Math.max(b.frame(u.t1), start + b.frame(u.text.length / 18)), list[i + 1] ? b.frame(list[i + 1].t0) : Infinity);
      return { id: b.id('cap'), kind: 'caption', name: '', start, duration: Math.max(1, end - start), locked: false, enabled: true, text: u.text, words: u.words.map((w) => ({ text: w.text, f0: b.frame(w.t0) - start, f1: Math.max(b.frame(w.t0) - start + 1, b.frame(w.t1) - start) })) };
    });
    return { id: b.id('trk'), kind: 'caption', name: 'Subtitle file only', locked: false, hidden: false, muted: false, solo: false, height: 44, lang: 'en', burnIn: false, clips };
  }
  /** Times of a line's words from its start, for laying single words on single actions. Null when nothing is spoken. */
  words(id: string): TimedWord[] | null { const l = this.line(id); return l ? l.words.map((w) => ({ text: w.text, t0: w.t0 - l.t0, t1: w.t1 - l.t0 })) : null; }
  /** Says one word of a recorded list on its own. */
  sayWord(b: CutBuilder, id: string, index: number, at: number): void {
    const l = this.line(id), w = l?.words[index];
    if (!l || !w) return;
    const next = l.words[index + 1]?.t0 ?? l.t1 + 0.2, one: NarrationResult = { asset: this.take!.asset, lines: [{ id: 'w', text: w.text, t0: w.t0, t1: Math.min(w.t1, next - 0.15), words: [w] }] };
    b.narrate(one, [{ id: 'w', at }], { captions: false });
    this.unshown.set(b, [...(this.unshown.get(b) ?? []), { text: w.text.replace(/,$/, ''), t0: at, t1: at + one.lines[0].t1 - w.t0, words: [{ text: w.text, t0: at, t1: at + one.lines[0].t1 - w.t0 }] }]);
  }
}
const MONTHS: Record<string, string> = { Jan: 'January', Feb: 'February', Mar: 'March', Apr: 'April', Jun: 'June', Jul: 'July', Aug: 'August', Sep: 'September', Sept: 'September', Oct: 'October', Nov: 'November', Dec: 'December' };
const DAYS: Record<string, string> = { Mon: 'Monday', Tue: 'Tuesday', Tues: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Thur: 'Thursday', Thurs: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };
/** Calendar shorthand written out, because a voice reads "Feb" as a word. */
export const speakable = (s: string): string => s.replace(/\b(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\b\.?(?=\s+\d)/g, (_, m: string) => MONTHS[m]).replace(/\b(Mon|Tues?|Wed|Thu|Thurs?|Fri|Sat|Sun)\b\.?(?=\s*(?:$|[,;&–-]|\d|(?:and|to|or)\b))/g, (_, d: string) => DAYS[d]);
