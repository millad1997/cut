/**
 * The vertical launch cut. One idea: two things nobody can post, side by side, and the same two a little later, when they can.
 * The hum in the recording is the thread: it starts at once, nobody explains it, and the edit is what makes it stop.
 *
 * Everything sits on a grid of 120 beats a minute, because that is how fast the phrase in the recording is played.
 */
import { Cut, keys, type Sequence, type TextAnim } from '@cut/core';
import { COLOR, display, f, FPS, GLIDE, LAND, LEAVE, plain, seam, span, Table, TILT, viewOf } from './cutting.ts';
import type { Stuff } from './material.ts';
import { NOTE } from './material.ts';

const W = 1080, H = 1920, BEAT = 15;
const b = (beats: number) => Math.round(beats * BEAT);
const POP: TextAnim = { type: 'pop', frames: 7, by: 'block', stagger: 0 }, CUTIN: TextAnim = { type: 'none', frames: 0, by: 'block', stagger: 0 };

/** Frames at which the parts begin. Where somebody speaks, the sentence decides how long a part is. */
const PRESS = 174, PAGE = PRESS + b(1), TAKE = PAGE + 174, PHONES = TAKE + 264;
export const PLAN = { split: 0, inputs: b(5), press: PRESS, page: PAGE, take: TAKE, phones: PHONES, both: PHONES + b(5) } as const;

/** CUT's mark and name on a dark plate. The two shapes are those of apps/studio/src/ui/mark.svg. */
function mark(t: Table, start: number, duration: number, x: number, y: number, size: number): void {
  const plate: [number, number] = [size * 4.75, size * 1.7], box: [number, number] = [size * 1.25, size * 1.25], left = x - plate[0] / 2 + size * 0.45, enter = { type: 'zoom' as const, frames: 7, dir: 'in' as const };
  t.rect('Detail', { start, duration, name: 'Plate', box: plate, fill: COLOR.well, radius: size * 0.24, at: { x, y }, in: enter });
  for (const [name, path, color] of [['Mark, website', 'M4 4h16.5L12 24H4z', COLOR.web], ['Mark, footage', 'M20 8h8v20H11.5z', COLOR.film]] as const) t.put('Detail', { kind: 'shape', shape: 'path', start, duration, name, path, viewBox: [0, 0, 32, 32], box, fill: color, transform: { x: left + box[0] / 2, y, anchor: [0.5, 0.5] }, in: enter });
  t.type('Type', 'CUT', { start, duration, style: display(size * 1.28), at: { x: left + box[0] + size * 0.28, y: y + size * 0.02, anchor: [0, 0.5] }, maxWidth: plate[0], enter: { type: 'fade', frames: 5, by: 'block', stagger: 0 }, role: 'title' });
}

export function vertical(s: Stuff): { cut: Cut; sequences: Sequence[] } {
  const t = new Table({
    name: 'Now you can', scope: 'vert', width: W, height: H,
    tracks: [['Background', 'visual'], ['Picture', 'visual'], ['Splice', 'visual'], ['Detail', 'visual'], ['Type', 'visual'], ['Subtitles', 'caption', { captionStyle: { ...plain(54, { weight: 700, align: 'center', color: '#ffffff' }), box: { color: COLOR.well, padX: 22, padY: 10, radius: 12, mode: 'line' } }, captionY: 1010, captionMaxWidth: 860, lang: 'en' }], ['Subtitle file only', 'caption', { burnIn: false, lang: 'en' }], ['Matte', 'visual', { hidden: true }],
      ['Original sound', 'audio'], ['Voice', 'audio'], ['Effects', 'audio'], ['Music', 'audio']],
  });
  const { rushes: r } = s, at = (k: keyof typeof PLAN) => PLAN[k], full: [number, number] = [W, H];
  // The film ends when the last video does.
  const short = s.bare, last = short.cues.findLast((c) => /loose screw/i.test(c.text))!, spent = short.cues.findLast((c) => /forty|40/.test(c.text))!, offset = spent.t0 - 0.5, over = at('both') + f(short.asset.video!.durationSec - offset) - 1, end = over + 10;
  const said = (from: number, to: number) => s.words.words.filter((w) => w.t0 >= from - 0.02 && w.t1 <= to + 0.02);
  const listen = s.words.words.find((w) => /^listen/i.test(w.text))!;

  t.put('Background', { kind: 'texture', texture: 'solid', colors: [COLOR.ground], box: full, start: 0, duration: end, name: 'Ground', transform: { x: W / 2, y: H / 2 } });

  // ── 1. Neither of these can be posted ──────────────────────────────────────────────────────────────────────────
  const turn = at('inputs'), home = turn + 10, shown = home + 11, rawIn = listen.t0 - 0.05;
  // In the tall window the seam lies flat. The camera holds it in the middle of the picture, so the splice only has to turn.
  const zoom = 600, seamY = (r.spots.tallWeb[1] + r.spots.tallWeb[3] + r.spots.tallFilm[1]) / 2, slant = { x: 520, y: H / 2 };
  const lines = seam(t, { start: 0, duration: shown, line: 16, gap: 12 }, [{ f: 0, x: slant.x + 26, y: slant.y, rot: TILT, ease: 'linear' }, { f: turn - 8, x: slant.x, y: slant.y, rot: TILT, ease: GLIDE }, { f: home, x: W / 2, y: H / 2, rot: 90 }]);
  // The page is used while it waits: five friends, one after the other, on the beat of the recording.
  const taps = s.phone.events.filter((e) => e.type === 'tap'), page = 540;
  // The seam turns first. Then the two pictures leave like doors, and the real halves of CUT stand behind them on the same line.
  const away = (y: number) => ({ x: W / 2, y: keys([0, H / 2, 'linear'], [turn + 4, H / 2, { bezier: [0.45, 0, 0.8, 0.85] }], [shown, H / 2 + y, 'linear']) });
  t.capture('Picture', s.phone.id, { start: 0, duration: shown, name: 'The page', map: span(Math.max(0, taps[0].t - 0.55), taps[0].t - 0.55 + shown / FPS, shown), box: full, view: keys([0, [page / 2, (page * H) / W / 2 - 262, page], 'linear'], [shown, [page / 2, (page * H) / W / 2 - 250, page], 'linear']), pointer: { style: 'touch', color: '#ffffff', size: 1.15, travel: 9 }, mask: lines.web, at: away(-1960), evidenceId: 'ev_in', beat: 'Neither can be posted' });
  t.video('Picture', s.raw.id, { start: 0, duration: shown, name: 'The recording', from: rawIn, box: full, crop: keys([0, [0.03, 0, 0.3164, 1], 'linear'], [shown, [0.045, 0.02, 0.3007, 0.95], 'linear']), mask: lines.film, at: away(1960), evidenceId: 'ev_raw', beat: 'Neither can be posted' });
  const label = (text: string, side: 'web' | 'film', y: number, start: number, end: number, first = false) => t.type('Type', text, {
    start, duration: end - start, style: display(118, { color: COLOR.on, align: side === 'web' ? 'left' : 'right', lineHeight: 1.1, box: { color: COLOR[side], padX: 26, padY: 6, radius: 14, mode: 'line' } }),
    at: { x: side === 'web' ? 60 + 26 : 944 - 26, y, anchor: [side === 'web' ? 0 : 1, 0.5] }, maxWidth: 880, maxLines: 2, enter: first ? CUTIN : POP, leave: { type: 'fade', frames: 4, by: 'block', stagger: 0 }, role: 'hook',
  });
  const humIn = f(0.78);
  label('You can’t\npost this.', 'web', 382, 0, turn, true);
  label('You shouldn’t\npost this.', 'film', 1300, humIn, turn);
  // The hum carries on under the next shots until the button is pressed. It is the recording's own sound, both times it plays there.
  const press = at('press'), hum2 = s.words.words.findLast((w) => w.t1 < 19)!.t1 + 0.28;
  t.sound('Original sound', s.raw.id, { start: 0, duration: Math.min(press, f(3.98)), name: 'The recording, as it was dropped in', from: rawIn, bus: 'source', gain: keys([0, 6, 'linear'], [turn, 6, 'linear'], [home + 6, 2, 'linear']), fadeOut: 3, evidenceId: 'ev_raw' });
  if (press > f(3.98)) t.sound('Original sound', s.raw.id, { start: f(3.98) - 3, duration: press - f(3.98) + 3, name: 'The recording, second try', from: hum2, bus: 'source', gain: 2, fadeIn: 3, fadeOut: 1, evidenceId: 'ev_raw' });
  t.captions('Subtitles', said(listen.t0, listen.t1).map((w) => ({ text: w.text, t0: 0.05, t1: 0.05 + w.t1 - w.t0 })));

  // ── 2. Both go in ──────────────────────────────────────────────────────────────────────────────────────────────
  // The interface stands ready behind the two pictures; its clock starts when they open.
  const k = W / zoom, typed = r.times.tallTyping - 0.1, dropped = r.times.tallDropped, clock = shown - 8, when = (sec: number) => clock + f(sec - typed);
  t.capture('Background', 'inputs', { start: turn, duration: press - turn, name: 'Both go into CUT', map: [{ f: 0, s: typed }, { f: clock - turn, s: typed }, { f: press - turn, s: typed + (press - clock) / FPS }], box: full, view: keys([0, [310, seamY, zoom], 'linear'], [when(dropped) - turn + 3, [310, seamY, zoom], GLIDE], [when(dropped) - turn + 20, [310, 540, 620]]), evidenceId: 'ev_in', beat: 'Both go in' });
  for (const e of r.takes.inputs.events.filter((x) => x.type === 'type')) t.fx('key', when(e.t), { gain: -7 });
  const drop = r.spots.tallDrop, dx = W / 2 + (drop[0] + drop[2] * 0.4 - 310) * k, dy = H / 2 + (drop[1] + drop[3] / 2 - seamY) * k, carry = when(r.times.tallCarry), let0 = when(dropped);
  t.video('Detail', s.raw.id, {
    start: carry - 5, duration: let0 - carry + 9, name: 'The recording, carried', from: 9.5, box: [430, 242], effects: [{ type: 'rounded', params: { radius: 18 } }, { type: 'drop-shadow', params: { color: '#000000', opacity: 0.5, blur: 60, y: 24, x: 0 } }],
    at: { x: keys([0, W + 320, LAND], [16, dx + 90, 'linear'], [let0 - carry + 5, dx + 90, LEAVE], [let0 - carry + 9, dx - 120, 'linear']), y: keys([0, dy + 760, LAND], [16, dy + 36, 'linear'], [let0 - carry + 5, dy + 36, LEAVE], [let0 - carry + 9, dy, 'linear']), rotation: keys([0, 14, LAND], [16, -3, 'linear'], [let0 - carry + 5, -3, 'linear'], [let0 - carry + 9, 0, 'linear']), scale: keys([0, 1.15, LAND], [16, 1, 'linear'], [let0 - carry + 5, 1, LEAVE], [let0 - carry + 9, 0.18, 'linear']) }, evidenceId: 'ev_in',
  });
  t.fx('whoosh', carry + 6, { gain: -6, length: 16, lead: 8 }); t.fx('pop', let0 + 2, { gain: 2, params: { pitch: -5 } });

  // ── 3. One button ──────────────────────────────────────────────────────────────────────────────────────────────
  const page0 = at('page'), mk = r.spots.make, tap = r.takes.studio.events.find((e) => e.type === 'tap' && Math.abs(e.t - r.times.press) < 0.2)!.t, hit = press + 9;
  t.capture('Picture', 'studio', { start: press, duration: page0 - press, name: 'The button', map: [{ f: 0, s: tap - 9 / FPS }, { f: 9, s: tap }, { f: 12, s: tap + 0.1 }, { f: page0 - press, s: tap + 0.101 }], box: full, view: keys([0, viewOf([mk[0] - 20, mk[1], mk[2] + 40, mk[3]], full, 0.1), GLIDE], [page0 - press, viewOf(mk, full, 0.06)]), pointer: { style: 'arrow', color: '#ffffff', size: 1.3, travel: 8 }, evidenceId: 'ev_choose', beat: 'One button' });
  t.fx('click', hit, { gain: 5 });

  // ── 4. The page becomes a video ────────────────────────────────────────────────────────────────────────────────
  // ── 5. The recording becomes a video, and the hum goes ─────────────────────────────────────────────────────────
  const splice = (start: number, sweep: number, dir: 1 | -1) => seam(t, { start, duration: sweep, line: 16, gap: 12 }, [{ f: 0, x: dir > 0 ? -330 : W + 330, y: H / 2, ease: GLIDE }, { f: sweep, x: dir > 0 ? W + 330 : -330, y: H / 2 }]);
  const cutUp = (film: typeof s.web, start: number, parts: { from: number; dur: number; name: string; gain?: number }[], o: { mask?: Sequence['tracks'][number]['clips'][number]; evidenceId: string; beat: string; bus: string }) => {
    let q = start;
    for (const p of parts) {
      t.video('Picture', film.asset.id, { start: q, duration: p.dur, name: p.name, from: p.from, box: full, evidenceId: o.evidenceId, beat: o.beat });
      t.sound(o.bus === 'voice' ? 'Voice' : 'Original sound', film.asset.id, { start: q, duration: p.dur, name: p.name, from: p.from, bus: o.bus, gain: p.gain ?? 0, fadeIn: 1, fadeOut: 1, evidenceId: o.evidenceId });
      // What the finished file already shows as subtitles goes into the subtitle files and is not drawn twice.
      for (const c of film.cues) if (c.t1 > p.from + 0.15 && c.t0 < p.from + p.dur / FPS - 0.15) { const a = Math.max(0, f(c.t0 - p.from)), z = Math.min(p.dur, f(c.t1 - p.from)); if (z - a > 3) t.cue('Subtitle file only', c.text, q + a, z - a); }
      q += p.dur;
    }
    return q;
  };
  const sweep = 14, take0 = at('take'), web = s.web, reel = s.film, paidWeb = web.made.cut.promise!.paidAtFrame / FPS, one = web.cues.findLast((c) => c.t1 < paidWeb + 0.1)!, answer = one.t0 - 0.35;
  cutUp(web, page0, [{ from: 0, dur: 81, name: 'The finished TikTok: its question' }, { from: answer, dur: take0 - page0 - 81, name: 'The finished TikTok: its answer' }], { evidenceId: 'ev_web', beat: 'The page is a video', bus: 'source' });
  { const m = splice(page0, sweep, 1); t.capture('Picture', s.phone.id, { start: page0, duration: sweep, name: 'The page, before', map: span(0, sweep / FPS, sweep), box: full, view: [201, 330, 402], mask: m.film }); }
  t.fx('whoosh', page0 + 6, { gain: -3, length: 18, lead: 9 });

  const cue = (text: RegExp) => reel.cues.find((c) => text.test(c.text)), before = cue(/hum\]/)!, after = cue(/no hum/)!, wow = cue(/clean/)!, screw = cue(/loose screw/) ?? null;
  const beforeLen = 72, screwLen = screw ? 28 : 0, afterLen = 78, rest = at('phones') - take0 - beforeLen - screwLen - afterLen;
  cutUp(reel, take0, [{ from: before.t0 - 0.02, dur: beforeLen, name: 'Before' }, ...(screw ? [{ from: screw.t0 + 0.02, dur: screwLen, name: 'One loose screw' }] : []), { from: after.t0 + 0.05, dur: afterLen, name: 'After, at the same volume' }, { from: wow.t0 - 0.12, dur: rest, name: 'The reaction' }], { evidenceId: 'ev_compare', beat: 'The hum is gone', bus: 'source' });
  { const m = splice(take0, sweep, -1); t.video('Picture', s.raw.id, { start: take0, duration: sweep, name: 'The recording, before', from: 9.2, box: full, crop: [0.2, 0, 0.3164, 1], mask: m.web }); }
  t.fx('whoosh', take0 + 6, { gain: -3, length: 18, lead: 9, params: { travel: -0.6 } });

  // ── 6. On phones, in CUT: three openings of one cut, played from one clock ─────────────────────────────────────
  const phones = at('phones'), both = at('both'), o3 = [0, 1, 2].map((i) => r.spots[`openings${i}`]), near = (i: number, room: number) => { const v = viewOf(o3[i], full, room); return [v[0], v[1] + 16, v[2]] as [number, number, number]; };
  const played = r.takes.openings.events.find((e) => e.type === 'tap')!.t + 0.15;
  t.capture('Picture', 'openings', { start: phones, duration: both - phones, name: 'Three openings on phones in CUT', map: span(played, played + (both - phones) / FPS, both - phones), box: full, view: keys([0, near(2, 0.1), 'linear'], [19, near(2, 0.12), GLIDE], [27, near(1, 0.1), 'linear'], [44, near(1, 0.12), GLIDE], [52, near(0, 0.1), 'linear'], [both - phones, near(0, 0.13)]), evidenceId: 'ev_openings', beat: 'Look at it on a phone', effects: [{ type: 'motion-blur', params: { shutter: 160 } }] });
  for (const q of [23, 48]) t.fx('whoosh', phones + q, { gain: -9, length: 12, lead: 6, params: { travel: -0.8 } });

  // ── 7. The same two, finished ──────────────────────────────────────────────────────────────────────────────────
  const single = both + f(last.t0 - offset) - 6;
  const two = seam(t, { start: both, duration: end - both, line: 16, gap: 12 }, [{ f: 0, x: slant.x + 26, y: H / 2, ease: 'linear' }, { f: single - both, x: slant.x, y: H / 2, ease: GLIDE }, { f: single - both + 14, x: -420, y: H / 2 }]);
  // The finished page a little smaller, so that its answer fits its side; the ground behind it is the page's own.
  t.rect('Picture', { start: both, duration: single - both + 14, name: 'Page ground', box: full, fill: '#f3f5ef', at: { x: W / 2, y: H / 2 }, mask: two.web });
  t.video('Picture', web.asset.id, { start: both, duration: single - both + 14, name: web.asset.name, from: web.asset.video!.durationSec - (single - both + 15) / FPS, box: [W * 0.68, H * 0.68], at: { x: W * 0.34, y: H * 0.6 }, mask: two.web, evidenceId: 'ev_web', beat: 'Now you can' });
  // Her face stays a moment longer than the file does.
  t.video('Picture', short.asset.id, { start: both, duration: end - both, timeMap: [{ f: 0, s: offset }, { f: over - both, s: offset + (over - both) / FPS }, { f: end - both, s: offset + (over - both) / FPS }], name: short.asset.name, from: offset, box: full, at: { x: keys([0, 740, 'linear'], [single - both - 7, 730, GLIDE], [single - both + 6, W / 2, 'linear']), y: H / 2 }, mask: two.film, evidenceId: 'ev_files', beat: 'Now you can' });
  t.sound('Voice', short.asset.id, { start: both, duration: over - both, name: short.asset.name, from: offset, bus: 'voice', fadeIn: 2, fadeOut: 4, evidenceId: 'ev_files' });
  for (const c of short.cues) if (c.t0 >= offset) t.cue('Subtitles', c.text.replace(/\s+/g, ' '), both + f(c.t0 - offset), Math.max(6, Math.min(f(c.t1 - c.t0), end - both - f(c.t0 - offset))), 1446);
  label('Now you\ncan.', 'web', 382, both, single, true);
  label('Now you\nshould.', 'film', 1010, both + b(1), single);
  t.fx('whoosh', single + 6, { gain: -5, length: 18, lead: 9, params: { travel: -0.6 } });
  const signed = both + b(8);
  mark(t, signed, end - signed, W / 2, 1010, 104);
  t.fx('pop', signed + 1, { gain: -2, params: { pitch: -7 } });

  // ── music: joins when the hum has gone, in the key and at the speed of the phrase that was hummed over ─────────
  // Four bars, laid so that the last chord falls on the sign.
  const bars = 4, bed0 = signed - bars * b(4);
  t.put('Music', { kind: 'synth', generator: 'bed', start: bed0, duration: end - bed0, name: 'Bed in A minor, 120 beats a minute', gain: keys([0, -20, 'linear'], [phones - bed0 - 3, -9, 'linear'], [phones - bed0, 2, 'linear']), params: { style: 'runner', bpm: 120, key: 'A', energy: 0.6, bars }, seed: 5, bus: 'music', fadeIn: 8, fadeOut: 12 });

  for (const [name, q] of [['Neither can be posted', 0], ['Both go in', turn], ['One button', press], ['The page is a video', page0], ['Before', take0], ['After', take0 + beforeLen + screwLen], ['On the phone', phones], ['Now you can', both]] as const) t.mark(q, name);
  t.mark(take0 + beforeLen + screwLen, 'The hum is gone', 'payoff');
  const q = t.done(end, { background: COLOR.ground, master: { lufs: -14, truePeak: -1, normalize: true } });
  const cut = Cut.parse({
    id: 'cut_launch_vertical', ideaId: 'idea_launch_cut', destination: 'reels', sequenceId: q.id, name: 'Now you can', look: 'premium-minimal',
    direction: { opening: 'A page and a raw recording on either side of a splice. The first thing heard is “Listen.”, then the hum.', shots: 'The real interface once, for the paste, the drop and the button. The rest is finished files.', sound: 'The recording’s own hum until the button is pressed. Before and after come from one finished file, at one level. The bed joins in the key of the repaired phrase.', text: 'Four short labels. Everything else on screen belongs to the page, the interface or the finished videos.', ending: 'The same two halves, finished, then the last line of the real video, with her face held.', voice: 'source' },
    post: { caption: 'A web page and a raw recording went in. These came out.\n\nMade in CUT, a video studio that runs on your own computer. The page, the speaker and the person are invented for testing.', title: 'You can’t post this. Now you can.', searchPhrases: [], hashtags: [], disclosure: NOTE },
    covers: [{ frame: 40, label: 'Neither can be posted' }, { frame: both + 40, label: 'Now you can' }],
    testPlan: ['Compare with an opening that starts on the repaired sound and shows both raw inputs second.', 'Look at how many people are still watching when the hum stops. If they leave before it, move the button forward.', 'Watch once without sound: the two pairs of labels should tell the story alone.'],
    promise: { text: 'The hum is gone and both inputs are videos', paidAtFrame: take0 + beforeLen + screwLen + 12, evidenceId: 'ev_compare' }, createdAt: '2026-12-26T00:00:00.000Z',
  });
  return { cut, sequences: [...t.nested, q] };
}
