/**
 * The vertical launch cut. One idea: a finished video, peeled back by the splice to what it was made from. Twice, because there are
 * two ways in. Then the whole way there in one window, with one button, and the two videos themselves.
 *
 * What the film gives CUT credit for is what CUT did. The person in the recording repaired her speaker; CUT found the moments.
 */
import { Cut, keys, type Anim, type Sequence, type TextAnim, type TextClip, type TextStyle, type Vec2, type VideoClip, type VisualClip } from '@cut/core';
import { COLOR, display, f, FPS, GLIDE, LAND, LATER, LEAVE, plain, QUIETER, seam, span, Table, type Look, type Seam } from './cutting.ts';
import { about, lineStart, NOTE, pauseIn, under, type Film, type Stuff } from './material.ts';

const W = 1080, H = 1920, BEAT = 15, full: Vec2 = [W, H];
/** A finished video stands on the dark ground like a phone on a table, with room above it for words. */
const CARD = { k: 0.71, x: 540, y: 1198 }, SMALL: Vec2 = [W * CARD.k, H * CARD.k], LEFT = CARD.x - SMALL[0] / 2;
/** From a pixel of the finished video to a pixel of the film. */
const onCard = (x: number, y: number): Vec2 => [CARD.x + (x - W / 2) * CARD.k, CARD.y + (y - H / 2) * CARD.k];
const RISE: TextAnim = { type: 'rise', frames: 7, by: 'line', stagger: 2 }, NOW: TextAnim = { type: 'none', frames: 0, by: 'block', stagger: 0 };

type Say = [text: string, accent?: { word: string; color: string }];

export function vertical(s: Stuff): { cut: Cut; sequences: Sequence[] } {
  const t = new Table({
    name: 'From this', scope: 'vert', width: W, height: H,
    tracks: [['Background', 'visual'], ['Finished', 'visual'], ['Source ground', 'visual'], ['Source', 'visual'], ['Interface', 'visual'], ['Carried', 'visual'], ['Type', 'visual'], ['Splice', 'visual'], ['End', 'visual'],
      ['Subtitles', 'caption', { captionStyle: { ...plain(52, { weight: 700, align: 'center', color: '#ffffff' }), box: { color: COLOR.well, padX: 22, padY: 10, radius: 12, mode: 'line' } }, captionY: 1330, captionMaxWidth: 860, lang: 'en' }], ['Subtitle file only', 'caption', { burnIn: false, lang: 'en' }], ['Matte', 'visual', { hidden: true }],
      ['Original sound', 'audio'], ['Voice', 'audio'], ['Effects', 'audio'], ['Music', 'audio']],
  });
  const { rushes: r } = s, T = r.times, web = s.narrow.web, reel = s.narrow.film, short = s.bare, rounded = { type: 'rounded' as const, params: { radius: 34 } };

  // ── words ──
  const say = (text: Say, start: number, duration: number, o: Partial<Look> & { enter?: TextAnim; y?: number; size?: number; at?: number } = {}): TextClip => {
    const [words, accent] = text, i = accent ? words.indexOf(accent.word) : -1;
    return t.type('Type', words, { start, duration, style: display(o.size ?? 104, { lineHeight: 1.04 }), at: { x: o.at ?? LEFT, y: o.y ?? 334, anchor: [0, 0.5] }, maxWidth: W - 2 * LEFT + 80, maxLines: 2, enter: o.enter ?? NOW, role: 'hook', mask: o.mask, ...(accent && { spans: [{ from: i, to: i + accent.word.length, color: accent.color }] }) });
  };
  const fine = (text: string, start: number, duration: number, o: Partial<Look> & { x?: number; y?: number; size?: number; color?: string; enter?: TextAnim; style?: Partial<TextStyle> } = {}): TextClip =>
    t.type('Type', text, { start, duration, style: plain(o.size ?? 34, { family: 'Geist Mono', color: o.color ?? COLOR.soft, ...o.style }), at: { x: o.x ?? LEFT + 3, y: o.y ?? 468, anchor: [0, 0.5] }, maxWidth: W - LEFT - 40, maxLines: 3, enter: o.enter ?? NOW, role: 'label', mask: o.mask });
  /** What a finished file shows as subtitles goes into the subtitle files, and is not drawn twice. */
  const heard = (film: Film, from: number, start: number, duration: number): void => { for (const c of film.cues) if (c.t1 > from + 0.12 && c.t0 < from + duration / FPS - 0.12) { const a = Math.max(0, f(c.t0 - from)), z = Math.min(duration, f(c.t1 - from)); if (z - a > 3) t.cue('Subtitle file only', c.text.replace(/\s+/g, ' '), start + a, z - a); } };
  /** A stretch of a finished file, picture and sound, on the card or filling the picture. */
  const play = (film: Film, from: number, start: number, duration: number, o: { name: string; beat: string; evidenceId: string; card?: boolean; bus?: string; gain?: number; silent?: boolean; /** Its subtitles are written by hand, because it is cut off in the middle of one. */ quiet?: boolean; scale?: Anim<number>; fadeOut?: number }): VisualClip => {
    if (!o.silent) { t.sound(o.bus ? 'Voice' : 'Original sound', film.asset.id, { start, duration, name: o.name, from, bus: o.bus ?? 'source', gain: o.gain ?? 0, fadeIn: 1, fadeOut: o.fadeOut ?? 1, evidenceId: o.evidenceId }); if (!o.quiet) heard(film, from, start, duration); }
    return t.video('Finished', film.asset.id, { start, duration, name: o.name, from, box: o.card ? SMALL : full, at: { x: CARD.x, y: o.card ? CARD.y : H / 2, scale: o.scale }, evidenceId: o.evidenceId, beat: o.beat, ...(o.card && { effects: [rounded] }) });
  };
  /**
   * The splice crosses a finished video from left to right and leaves behind it what the video was made from. `draw` puts the source
   * on its side of the lines; it is called once for the crossing, with a mask, and once for what follows, without.
   */
  const SWEEP = 22;
  const peel = (at: number, end: number, name: { from: number; words: Say; file: string }, said: Say, tag: string, draw: (start: number, duration: number, side: Pick<Look, 'mask'>) => void): void => {
    const lines: Seam = seam(t, { start: at, duration: SWEEP, line: 16, gap: 12 }, [{ f: 0, x: -340, y: H / 2, ease: { bezier: [0.3, 0, 0.6, 0.9] } }, { f: 8, x: W * 0.4, y: H / 2, ease: 'linear' }, { f: 14, x: W * 0.6, y: H / 2, ease: { bezier: [0.4, 0.1, 0.7, 1] } }, { f: SWEEP, x: W + 340, y: H / 2 }]);
    for (const [start, duration, mask] of [[at, SWEEP, lines.web], [at + SWEEP, end - at - SWEEP, undefined]] as const) {
      t.rect('Source ground', { start, duration, name: 'Ground', box: full, fill: COLOR.ground, at: { x: W / 2, y: H / 2 }, mask });
      draw(start, duration, { mask }); say(said, start, duration, { mask }); fine(tag, start, duration, { mask });
    }
    // The words over the finished video leave with it.
    for (const [start, duration, mask] of [[name.from, at - name.from, undefined], [at, SWEEP, lines.film]] as const) { say(name.words, start, duration, { mask }); fine(name.file, start, duration, { mask }); }
    t.fx('whoosh', at + 11, { gain: -5, length: 24, lead: 12 });
  };

  // ── 1. CUT made this video from this web page ────────────────────────────────────────────────────────────────
  // The liveliest stretch of the finished file: the friends come in one by one. Behind it lies the page at the very same moment.
  const body = web.source.sequences[web.made.cut.sequenceId].openings?.handoff ?? 0, one = { from: body + 2, at: 0, sweep: 30, end: 72 };
  play(web, one.from / FPS, 0, one.sweep + SWEEP, { name: 'The finished TikTok', beat: 'A video and the page it came from', evidenceId: 'ev_web', card: true });
  // Its sound goes on over the page, because the page goes on too.
  t.sound('Original sound', web.asset.id, { start: one.sweep + SWEEP, duration: one.end - one.sweep - SWEEP, name: 'The finished TikTok', from: (one.from + one.sweep + SWEEP) / FPS, bus: 'source', fadeOut: 3, evidenceId: 'ev_web' });
  const size: Vec2 = [s.page.viewport.width, s.page.viewport.height], moment = (q: number) => under(web, one.from + q, size);
  peel(one.sweep, one.end, { from: 0, words: ['CUT made\nthis video'], file: web.file }, ['from this\nweb page.', { word: 'web page.', color: COLOR.web }], new URL(r.siteUrl).host, (start, duration, side) => {
    const u = moment(start), v = under(web, one.from + start + duration - 1, size), w = W / u.scale;
    t.capture('Source', s.page.id, { start, duration, name: 'The page itself, at the same moment', map: span(u.sec, v.sec + 0.001, duration), box: SMALL, at: { x: CARD.x, y: CARD.y }, view: [(W / 2 - u.x) / u.scale, (H / 2 - u.y) / u.scale, w], radius: 34, matte: '#f3f5ef', pointer: { style: 'touch', color: '#111214', size: 0.8, travel: 10 }, evidenceId: 'ev_web', ...side });
  });

  // ── 2. and this one from a minute of this ──────────────────────────────────────────────────────────────────
  const glad = reel.source.sequences[reel.made.cut.sequenceId].tracks.flatMap((x) => x.clips).find((c) => c.name === 'Reaction')!, two = { at: one.end, sweep: one.end + 26 };
  play(reel, (glad.start + 2) / FPS, two.at, two.sweep - two.at + SWEEP, { name: 'The finished Reel', beat: 'A video and the recording it came from', evidenceId: 'ev_compare', card: true, bus: 'voice', fadeOut: 8, quiet: true });
  // The recording from its first try on. Her head stands where it stood in the finished video; then the whole picture comes into view.
  const joy = (glad as VideoClip).sourceIn + 2 / FPS;
  t.captions('Subtitle file only', s.words.words.filter((x) => x.t0 >= joy - 0.05 && x.t0 < joy + 1.1).map((x) => ({ text: x.text, t0: Math.max(0, x.t0 - joy) + two.at / FPS, t1: Math.min(x.t1 - joy, 1.2) + two.at / FPS })));
  const words = s.words.words, um = words.find((x) => /^um/i.test(x.text))!, sorry = words.find((x) => /^sorry/i.test(x.text))!, again = words.find((x) => x.t0 > sorry.t0 && /^again/i.test(x.text))!;
  const rawFrom = um.t0 - 0.24, rawAt = two.sweep + 4, rawSec = (frame: number) => rawFrom + (frame - rawAt) / FPS;
  const raw = s.raw.video!, u2 = under(reel, glad.start + 20, [raw.width, raw.height]), big: Vec2 = [raw.width * u2.scale * CARD.k, raw.height * u2.scale * CARD.k], headNow = 1420, headThen = 526;
  const [rx0, ry] = onCard(u2.x + (headNow - headThen + raw.width / 2) * u2.scale, u2.y + (raw.height / 2) * u2.scale), rx = Math.min(rx0, big[0] / 2), wide = W / big[0], hand = 430 / big[0];
  const lift = rawAt + f(again.t0 - rawFrom) - 5, shown = two.sweep + SWEEP;
  // Both files in the folder are in that video, so both count.
  const files = [s.raw, s.close], total = files.reduce((n, x) => n + x.video!.durationSec, 0), long = Math.abs(total - 60) < 4 ? 'a minute' : `${Math.round(total)} seconds`;
  peel(two.sweep, lift, { from: two.at, words: ['And\nthis one'], file: reel.file }, [`from ${long}\nof this.`, { word: 'this.', color: COLOR.film }], files.map((x) => x.file.path.split('/').pop()).join(', '), (start, duration, side) => {
    const q = (at: number) => at - start;
    t.video('Source', s.raw.id, { start, duration, name: 'The recording, first try', from: Math.max(0, rawSec(start)), box: big, at: side.mask ? { x: rx, y: ry } : { x: keys([q(shown + 4), rx, GLIDE], [q(shown + 20), W / 2, 'linear']), y: keys([q(shown + 4), ry, GLIDE], [q(shown + 20), 930, 'linear']), scale: keys([q(shown + 4), 1, GLIDE], [q(shown + 20), wide, 'linear']) }, evidenceId: 'ev_raw', beat: 'A video and the recording it came from', ...side });
  });
  const rawEnd = rawAt + f(again.t1 + 0.12 - rawFrom);
  t.sound('Voice', s.raw.id, { start: rawAt, duration: rawEnd - rawAt, name: 'The recording, first try', from: rawFrom, bus: 'voice', gain: 5, fadeIn: 2, fadeOut: 4, evidenceId: 'ev_raw' });
  // They end when the picture is taken away, so that they never stand on the interface.
  for (const c of t.captions('Subtitles', words.filter((x) => x.t0 >= um.t0 - 0.02 && x.t1 <= again.t1 + 0.02).map((x) => ({ text: x.text, t0: x.t0 - rawFrom + rawAt / FPS, t1: x.t1 - rawFrom + rawAt / FPS })))) c.duration = Math.max(1, Math.min(c.duration, lift + 2 - c.start));

  // ── 3. An address, a folder ──────────────────────────────────────────────────────────────────────────────────
  // The recording itself shrinks into the folder it lies in, and is carried to CUT while she starts again.
  const events = r.takes.narrow.events, narrow = [200, 356, 400] as [number, number, number], px = W / 400, inputs = lift + 2, typing = lift + 13, typed = typing + f(T.narrowTyped - T.narrowTyping), carry = typed + 5, let0 = carry + f(T.narrowDropped - T.narrowCarry), project = let0 + 5;
  const inputsEnd = project + 9;
  t.capture('Interface', 'narrow', { start: inputs, duration: inputsEnd - inputs, name: 'An address and a folder go into CUT', in: { type: 'dissolve', frames: 8 }, box: full, view: narrow, map: [{ f: 0, s: T.narrowTyping - 0.12 }, { f: typing - inputs, s: T.narrowTyping }, { f: typed - inputs, s: T.narrowTyped }, { f: carry - inputs, s: T.narrowCarry }, { f: let0 - inputs, s: T.narrowDropped - 0.01 }, { f: project - inputs - 1, s: T.narrowDropped - 0.005 }, { f: project - inputs, s: T.narrowProject + 2 / FPS }, { f: inputsEnd - inputs, s: T.narrowProject + 9 / FPS }], evidenceId: 'ev_in', beat: 'Both go in' });
  for (const e of events.filter((x) => x.type === 'type')) t.fx('key', typing + f(e.t - T.narrowTyping), { gain: -8 });
  const d = r.spots.narrowDrop, goal: Vec2 = [(d[0] + d[2] * 0.4) * px, (d[1] + d[3] / 2) * px], wait: Vec2 = [W * 0.6, 1560], over: Vec2 = [goal[0] + 90, goal[1] + 40];
  const dur = let0 - lift + 5, k = (at: number) => at - lift, cardPath = <V>(a: V, w: V, o: V, z: V) => keys([0, a, GLIDE], [k(typing) + 4, w, 'linear'], [k(carry), w, LAND], [k(carry) + 16, o, 'linear'], [k(let0), o, LEAVE], [k(let0) + 5, z, 'linear']);
  const [hw, hh] = [430, 242], ride = (dx: number, dy: number, w: number, h: number, extra: { tilt?: number; opacity?: Anim<number> } = {}) => ({ anchor: [0.5 - dx / w, 0.5 - dy / h] as Vec2, x: cardPath(W / 2, wait[0], over[0], goal[0] - 40), y: cardPath(930, wait[1], over[1], goal[1]), rotation: cardPath(0 + (extra.tilt ?? 0), 4 + (extra.tilt ?? 0), -3 + (extra.tilt ?? 0), extra.tilt ?? 0), scale: cardPath(W / hw, 1, 1, 0.2), opacity: extra.opacity });
  const soon = keys([0, 0, 'linear'], [k(typing) - 4, 0, 'linear'], [k(typing) + 3, 1, 'linear']), shadow = { type: 'drop-shadow' as const, params: { color: '#000000', opacity: 0.55, blur: 60, y: 24, x: 0 } };
  t.video('Carried', s.close.id, { start: lift, duration: dur, name: 'The second file in the folder', from: 1, box: [hw, hh], crop: [0, 0.2, 1, 0.3164], at: ride(26, -30, hw, hh, { tilt: 5, opacity: soon }), effects: [{ type: 'rounded', params: { radius: 18 } }, shadow], evidenceId: 'ev_in' });
  t.video('Carried', s.raw.id, { start: lift, duration: dur, name: 'The recording, carried', from: rawSec(lift), box: [hw, hh], at: ride(0, 0, hw, hh), effects: [{ type: 'rounded', params: { radius: keys([0, 0, 'linear'], [k(typing), 18, 'linear']) } }, shadow], evidenceId: 'ev_in' });
  t.type('Carried', 'speaker-repair', { start: lift, duration: dur, style: plain(30, { family: 'Geist Mono', weight: 500, color: COLOR.on, box: { color: COLOR.film, padX: 16, padY: 8, radius: 8, mode: 'line' } }), at: ride(-(hw - 284) / 2, hh / 2 + 6, 284, 54, { opacity: soon }), maxWidth: 600, maxLines: 1, role: 'label', evidenceId: 'ev_in' });
  t.fx('whoosh', carry + 6, { gain: -6, length: 16, lead: 8 }); t.fx('pop', let0 + 3, { gain: 2, params: { pitch: -5 } });

  // ── 4. One button ────────────────────────────────────────────────────────────────────────────────────────────
  const tap = (label: string) => events.find((e) => e.type === 'tap' && e.label === label)!.t, press0 = inputsEnd, hit = press0 + 15, work = hit + 16, pressed = tap('Make my cuts');
  t.capture('Interface', 'narrow', { start: press0, duration: work - press0, name: 'One button', box: full, view: narrow, map: [{ f: 0, s: pressed - 15 / FPS }, { f: 15, s: pressed }, { f: work - press0, s: pressed + (work - hit) / FPS }], pointer: { style: 'arrow', color: '#ffffff', size: 1.25, travel: 12 }, evidenceId: 'ev_press', beat: 'One button' });
  t.fx('click', hit, { gain: 5 });

  // ── 5. The first finished video, played where it appears ─────────────────────────────────────────────────────
  // The work itself, told faster; that it is told faster is written on the picture.
  const start5 = work, ready = start5 + 50, hear = ready + 8, press5 = hear + 13, grow = press5 + 7, whole = grow + 14, played = tap('Play it');
  t.capture('Interface', 'narrow', { start: start5, duration: whole - start5, name: 'The first finished video arrives', box: full, view: narrow, map: [{ f: 0, s: T.narrowWork - 0.62 }, { f: 13, s: T.narrowWork }, { f: 26, s: T.narrowFirst }, { f: ready - start5, s: T.narrowReady }, { f: hear - start5, s: tap('Sound on') }, { f: press5 - start5, s: played }, { f: whole - start5, s: played + (whole - press5) / FPS }], pointer: { style: 'arrow', color: '#ffffff', size: 1.25, travel: 10 }, evidenceId: 'ev_first', beat: 'The first video plays' });
  fine(`${about(r.narrow.minutes.first)}\non this computer,\nshortened here.`, start5 + 26, grow - start5 - 26, { x: 716, y: 520, size: 38, color: COLOR.ink, style: { family: 'Geist', lineHeight: 1.3 }, enter: { type: 'fade', frames: 6, by: 'block', stagger: 0 } });
  t.fx('click', hear, { gain: 0 }); t.fx('click', press5, { gain: 5 });
  // From here on the file itself is on screen, at the moment the player in the picture has reached.
  const phone = r.spots.narrowPhone, lag = T.narrowEnd - T.narrowPlayed - played, inFile = (frame: number) => (frame - press5) / FPS - lag, sx = (phone[2] * px) / W;
  t.video('Interface', web.asset.id, { start: grow, duration: whole - grow, name: 'The finished TikTok opens', from: inFile(grow), box: full, at: { x: keys([0, (phone[0] + phone[2] / 2) * px, GLIDE], [whole - grow, W / 2, 'linear']), y: keys([0, (phone[1] + phone[3] / 2) * px, GLIDE], [whole - grow, H / 2, 'linear']), scale: keys([0, sx, GLIDE], [whole - grow, 1, 'linear']) }, effects: [{ type: 'rounded', params: { radius: keys([0, 14 * px / sx, 'linear'], [whole - grow, 0, 'linear']) } }], evidenceId: 'ev_web' });
  // “Six friends, eight weekends.” Then straight to how many are left.
  const askedEnd = Math.round(pauseIn(s.dir, web.asset, 1.2, 2.1) * FPS), start6 = press5 + askedEnd + f(lag);
  t.sound('Original sound', web.asset.id, { start: press5 + f(Math.max(0, lag)), duration: start6 - press5 - f(Math.max(0, lag)), name: 'The finished TikTok: its question', from: 0, bus: 'source', fadeIn: 1, fadeOut: 2, evidenceId: 'ev_web' });
  t.cue('Subtitle file only', web.cues[0].text.replace(/\s*Does one work\?/, ''), press5, start6 - press5);
  play(web, inFile(whole), whole, start6 - whole, { name: 'The finished TikTok: its question', beat: 'The page as a video', evidenceId: 'ev_web', silent: true });
  const clips = web.source.sequences[web.made.cut.sequenceId].tracks.flatMap((x) => x.clips), change = clips.find((c) => c.name === 'What changes')!, booking = clips.find((c) => c.name === 'Last line')!, left = start6 + change.duration, open = left + 45;
  play(web, change.start / FPS, start6, change.duration, { name: 'The finished TikTok: one weekend left', beat: 'The page as a video', evidenceId: 'ev_web' });
  play(web, booking.start / FPS, left, open - left, { name: 'The finished TikTok: its last line', beat: 'The page as a video', evidenceId: 'ev_web', fadeOut: 3 });

  // ── 6. Three openings of it, on phones ───────────────────────────────────────────────────────────────────────
  // The dialog stands on the ground like everything else that is shown whole; then the one that is taken comes close.
  const use = r.takes.openings.events.find((e) => e.label === 'Use this one')!.t, o6 = 40, take = open + 64, dlg = r.spots.dialog, near = r.spots.openingsNext, dw = 1010, zoom = dw / dlg[2], dbox: Vec2 = [dw, dlg[3] * zoom], closer = 1290 / (near[3] * zoom);
  const spotX = (near[0] + near[2] / 2 - dlg[0] - dlg[2] / 2) * zoom, spotY = (near[1] + near[3] / 2 - dlg[1] - dlg[3] / 2) * zoom, dy = 1160, line6 = 530;
  t.capture('Interface', 'openings', {
    start: open, duration: take - open, name: 'Three openings on phones in CUT', box: dbox, view: [dlg[0] + dlg[2] / 2, dlg[1] + dlg[3] / 2, dlg[2]], radius: 26, map: [{ f: 0, s: use - o6 / FPS }, { f: o6, s: use }, { f: take - open, s: use + (take - open - o6) / FPS }], pointer: { style: 'arrow', color: '#ffffff', size: 1.1, travel: 12 }, evidenceId: 'ev_openings', beat: 'Three openings, one choice',
    at: { x: keys([20, W / 2, GLIDE], [36, W / 2 - spotX * closer, 'linear']), y: keys([20, dy, GLIDE], [36, 1210 - spotY * closer, 'linear']), scale: keys([0, 1, 'linear'], [20, 1.015, GLIDE], [36, closer, 'linear'], [take - open, closer * 1.02, 'linear']) },
  });
  // The words stay over it, so what comes close ends below them.
  t.rect('Carried', { start: open + 18, duration: take - open - 18, name: 'Ground over the dialog', box: [W, line6], fill: COLOR.ground, at: { x: W / 2, y: line6 / 2 } });
  say(['Three openings.\nPick one.'], open, take - open);
  t.fx('whoosh', open + 29, { gain: -9, length: 14, lead: 7 }); t.fx('click', open + o6, { gain: 5 });

  // ── 7. The recording as a video. She did the repair; CUT did the finding ─────────────────────────────────────
  const at7 = take, part = (name: string) => reel.source.sequences[reel.made.cut.sequenceId].tracks.flatMap((x) => x.clips).filter((c) => c.kind === 'video' && c.name === name), before = part('Before')[0], after = part('After')[0], screw = reel.cues.find((c) => /loose screw/i.test(c.text))!, bLen = 54, sLen = 27, aLen = 57, line = at7 + bLen + sLen + aLen;
  play(reel, (before.start + 1) / FPS, at7, bLen, { name: 'Before', beat: 'She repaired it', evidenceId: 'ev_compare', card: true, bus: 'voice', gain: QUIETER });
  play(reel, lineStart(reel, screw.t0), at7 + bLen, sLen, { name: 'One loose screw', beat: 'She repaired it', evidenceId: 'ev_compare', card: true, bus: 'voice', gain: QUIETER });
  play(reel, (after.start + LATER) / FPS, at7 + bLen + sLen, aLen, { name: 'After, at the same volume', beat: 'CUT found it', evidenceId: 'ev_compare', card: true, bus: 'voice', gain: QUIETER });
  say(['She fixed\nthe speaker.'], at7, bLen + sLen, { enter: RISE }); say(['CUT found\nthe story.'], at7 + bLen + sLen, aLen, { enter: RISE }); fine(reel.file, at7, line - at7);

  // ── 8. The last line of the third, whole ─────────────────────────────────────────────────────────────────────
  const last = short.cues.findLast((c) => /loose screw/i.test(c.text))!, spent = short.cues.findLast((c) => /forty|40/.test(c.text)) ?? last, offset = spent.t0 - 0.06, end8 = line + f(last.t1 - offset) + 7;
  play(short, offset, line, end8 + 8 - line, { name: short.asset.name, beat: 'The last line', evidenceId: 'ev_files', bus: 'voice', silent: true });
  t.sound('Voice', short.asset.id, { start: line, duration: end8 - line, name: short.asset.name, from: offset, bus: 'voice', fadeIn: 1, fadeOut: 4, evidenceId: 'ev_files' });
  for (const c of short.cues) if (c.t0 >= offset) t.cue('Subtitles', c.text.replace(/\s+/g, ' '), line + f(c.t0 - offset), Math.max(6, f(c.t1 - c.t0)), 1330);

  // ── 9. The two halves close, and are CUT's mark ──────────────────────────────────────────────────────────────
  const end = end8 + 80;
  sign(t, end8, end - end8);

  // ── music ────────────────────────────────────────────────────────────────────────────────────────────────────
  // It comes in with the interface and leaves before the comparison. Its last chord is the two halves closing.
  const bed = { style: 'runner', bpm: 120, key: 'A', energy: 0.55 }, slam = end8 + 6, bars = Math.max(1, Math.floor((slam - line) / (4 * BEAT)));
  t.put('Music', { kind: 'synth', generator: 'bed', start: inputs, duration: at7 - inputs, name: 'Bed in A minor, 120 beats a minute', gain: keys([0, 3, 'linear'], [press5 - inputs - 4, 3, 'linear'], [grow - inputs, -11, 'linear'], [open - inputs - 5, -11, 'linear'], [open - inputs, 4, 'linear'], [at7 - inputs - 14, 2, 'linear'], [at7 - inputs, -40, 'linear']), params: { ...bed, length: (at7 - inputs) / FPS + 8 }, seed: 5, bus: 'music', fadeIn: 10, fadeOut: 4 });
  t.put('Music', { kind: 'synth', generator: 'bed', start: slam - bars * 4 * BEAT, duration: end - slam + bars * 4 * BEAT, name: 'Bed in A minor, its end', gain: keys([0, -17, 'linear'], [bars * 4 * BEAT - 6, -11, 'linear'], [bars * 4 * BEAT, 3, 'linear']), params: { ...bed, bars }, seed: 5, bus: 'music', fadeIn: 14, fadeOut: 14 });

  t.put('Background', { kind: 'texture', texture: 'solid', colors: [COLOR.ground], box: full, start: 0, duration: end, name: 'Ground', transform: { x: W / 2, y: H / 2 } });
  for (const [name, q] of [['A video from a page', 0], ['A video from a recording', two.at], ['Both go in', inputs], ['One button', press0], ['It arrives and plays', start5], ['The page as a video', whole], ['Three openings', open], ['Before', at7], ['After', at7 + bLen + sLen], ['The last line', line], ['CUT', end8]] as const) t.mark(q, name);
  t.mark(press5, 'The first finished video plays', 'payoff');
  const q = t.done(end, { background: COLOR.ground, master: { lufs: -14, truePeak: -2, normalize: true } });
  const cut = Cut.parse({
    id: 'cut_launch_vertical', ideaId: 'idea_launch_cut', destination: 'reels', sequenceId: q.id, name: 'From this', look: 'premium-minimal',
    direction: { opening: 'A finished video and the words “CUT made this video”. The splice peels it back to the page it was made from, at the same moment of the same page. Then the same with the recording, from its false start.', shots: 'One visit to CUT in a window of the film’s own shape: address, folder, button, first video. The rest is finished files.', sound: 'The finished files and the recording with their own sound. Before and after come from one finished file, at one level. The bed is away while they are heard.', text: 'Short lines above the picture, with the name of the file or the address under them.', ending: 'The last line of a finished video, then the two halves close and are CUT’s mark.', voice: 'source' },
    post: { caption: 'An address and a folder went in. These videos came out.\n\nMade in CUT, a video studio that runs on your own computer. The page, the recording and the person are invented for testing.', title: 'CUT made this video from this web page', searchPhrases: [], hashtags: [], disclosure: NOTE },
    covers: [{ frame: 20, label: 'CUT made this video' }, { frame: one.sweep + 12, label: 'The video and the page it came from' }],
    testPlan: ['Compare with an opening that shows both sources first and the finished videos second.', 'Look at how many people are still watching when the address is typed. If they leave before it, shorten the second pair.', 'Watch once without sound: the lines above the pictures should tell the story alone.'],
    promise: { text: 'An address and a folder become videos that play', paidAtFrame: press5, evidenceId: 'ev_first' }, createdAt: '2026-12-26T00:00:00.000Z',
  });
  return { cut, sequences: [...t.nested, q] };
}

/** Two flat halves in the colours of the two inputs close like doors, and drawn back they are the mark of apps/studio/src/ui/mark.svg. */
function sign(t: Table, start: number, duration: number): void {
  const shut = 6, back = 9, small = 15, size = 250, view = 32, unit = size / view, far = 125 / unit;
  t.rect('End', { start: start + shut, duration: duration - shut, name: 'Ground', box: full, fill: COLOR.ground, at: { x: W / 2, y: H / 2 } });
  // The middle of the gap in the mark stays in the middle of the picture; evenly drawn back means evenly in powers.
  const mid: Vec2 = [16.35, 16], steps: [number, number, 'linear'][] = [];
  for (let q = 0; q <= small; q++) { const u = 1 - (1 - q / small) ** 3; steps.push([back + q, far ** (1 - u), 'linear']); }
  const scale = keys([0, far, 'linear'], ...steps);
  for (const [name, path, color, from] of [['Mark, website', 'M4 4h16.5L12 24H4z', COLOR.web, -1], ['Mark, footage', 'M20 8h8v20H11.5z', COLOR.film, 1]] as const) {
    t.put('End', { kind: 'shape', shape: 'path', start, duration, name, path, viewBox: [0, 0, view, view], box: [size, size], fill: color, transform: { x: keys([0, W / 2 + from * W * 0.9, { bezier: [0.5, 0, 0.9, 0.6] }], [shut, W / 2, 'linear']), y: H * 0.42, scale, anchor: [mid[0] / view, mid[1] / view] } });
  }
  t.fx('impact', start + shut, { gain: -4, length: 50 });
  const type = start + back + small - 5, rest = duration - back - small + 5, fade: TextAnim = { type: 'fade', frames: 6, by: 'block', stagger: 0 };
  t.type('End', 'CUT', { start: type, duration: rest, style: display(210, { align: 'center' }), at: { x: W / 2, y: H * 0.42 + 250, anchor: [0.5, 0.5] }, maxWidth: W, enter: fade, role: 'title' });
  t.type('End', 'A video studio on\nyour own computer.', { start: type, duration: rest, style: display(74, { align: 'center', weight: 700, lineHeight: 1.16 }), at: { x: W / 2, y: H * 0.42 + 440, anchor: [0.5, 0.5] }, maxWidth: 940, maxLines: 2, enter: fade, role: 'title' });
  t.type('End', 'Sample page and recording made for testing.', { start: type, duration: rest, style: plain(38, { align: 'center', color: COLOR.soft, weight: 400 }), at: { x: W / 2, y: H * 0.42 + 610, anchor: [0.5, 0.5] }, maxWidth: 940, maxLines: 1, enter: fade, role: 'credit' });
}
