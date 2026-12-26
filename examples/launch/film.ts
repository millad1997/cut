/**
 * The horizontal film. A web page and a raw recording come together at the splice; what stands there from then on is CUT, and
 * everything after that is one visit to it: two inputs, the page in use, three stories, one button, three videos. Cut to a bed of
 * 120 beats a minute, because the phrase in the recording runs at that speed; the bed stays away while before and after are heard.
 */
import { clipEnd, Cut, keys, mapTime, type Rect, type Sequence, type TextAnim, type TextClip, type TextStyle, type TimeMap, type Vec2, type Vec3 } from '@cut/core';
import { poseAt } from '@cut/film/camera.ts';
import { COLOR, display, f, FPS, GLIDE, LAND, LEAN, LEAVE, LATER, plain, QUIETER, span, Table } from './cutting.ts';
import { about, lineStart, NOTE, under, type Film, type Stuff } from './material.ts';
import { cornersOf, holdAll, onPage, ROOM, shoot, Space, travel, ASPECT, type Plane, type Pose } from './space.ts';

const W = 1920, H = 1080, BAR = 60;
const DESK: Vec2 = [1280, 720], EDIT: Vec2 = [1440, 810];
/** First frame of every part, on the beats of the bed. */
export const PARTS = { open: 0, meet: BAR, home: 2 * BAR, project: 4.5 * BAR, page: 5.5 * BAR, stories: 8.5 * BAR, button: 10.5 * BAR, results: 11.5 * BAR, splice: 14 * BAR, hear: 17 * BAR, editor: 21 * BAR, end: 24 * BAR, over: 24 * BAR + 330 } as const;

/** Frame of the editor scene on which its tracks are back in the screen. */
export const SHUT = 134;

const RISE: TextAnim = { type: 'rise', frames: 12, by: 'line', stagger: 4, ease: LAND }, GO: TextAnim = { type: 'fade', frames: 7, by: 'block', stagger: 0 };
/** Words beside the picture, always in the same face, wherever the scene leaves room. */
const words = (t: Table, text: string, start: number, duration: number, at: Vec2, o: { size?: number; color?: string; anchor?: Vec2; style?: Partial<TextStyle>; enter?: TextAnim; leave?: TextAnim } = {}): TextClip =>
  t.type('Type', text, { start, duration, style: display(o.size ?? 92, { lineHeight: 1.06, ...(o.color && { color: o.color }), ...o.style }), at: { x: at[0], y: at[1], anchor: o.anchor ?? [0, 0.5] }, maxWidth: 1500, maxLines: 3, enter: o.enter ?? RISE, leave: o.leave ?? GO, role: 'title' });
const small = (t: Table, text: string, start: number, duration: number, at: Vec2, o: { size?: number; stays?: boolean } = {}): TextClip =>
  t.type('Type', text, { start, duration, style: plain(o.size ?? 27, { color: COLOR.soft, weight: 400 }), at: { x: at[0], y: at[1], anchor: [0, 0.5] }, maxWidth: 1000, maxLines: 2, enter: { type: 'fade', frames: 10, by: 'block', stagger: 0 }, leave: o.stays ? undefined : GO, role: 'label' });

export function horizontal(s: Stuff): { cut: Cut; sequences: Sequence[]; /** Frame at which a viewer can take over, just before the last friend is chosen. */ handover: number } {
  const t = new Table({
    name: 'The splice', scope: 'horz', width: W, height: H,
    tracks: [['Scene', 'visual'], ['Type', 'visual'], ['Subtitle file only', 'caption', { burnIn: false, lang: 'en' }], ['Original sound', 'audio'], ['Voice', 'audio'], ['Effects', 'audio'], ['Music', 'audio']],
  }), room = new Space(t), P = PARTS;

  opening(t, room, s);
  project(t, room, s);
  const handover = page(t, room, s);
  stories(t, room, s);
  button(t, room, s);
  results(t, room, s);
  splice(t, room, s);
  hear(t, room, s);
  editor(t, room, s);
  ending(t, room, s);

  // ── music ──
  const bed = { style: 'circuit', bpm: 120, key: 'A', energy: 0.62 }, quiet = P.hear - P.meet;
  // It starts where the two halves meet, under the end of her sentence, and steps back before the film asks people to listen.
  t.put('Music', { kind: 'synth', generator: 'bed', start: P.meet, duration: quiet, name: 'Bed in A minor, first part', gain: keys([0, -5, 'linear'], [66, -5, 'linear'], [84, 0, 'linear'], [quiet - 34, 0, 'linear'], [quiet - 22, -20, 'linear'], [quiet, -40, 'linear']), params: { ...bed, length: quiet / FPS + 20 }, seed: 5, bus: 'music', fadeOut: 6 });
  t.fx('riser', P.hear - 2, { gain: -11, length: 34, lead: 34 });
  // The last bars of a piece of 18: its peak, its turn and its final chord.
  t.put('Music', { kind: 'synth', generator: 'bed', start: P.editor, duration: P.over - P.editor, name: 'Bed in A minor, last part', gain: 1, params: { ...bed, energy: 0.72, offset: 22, length: 38.8 }, seed: 5, bus: 'music' });

  for (const [name, at] of [['A page and a recording', 0], ['Both go in', P.home], ['CUT reads both', P.project], ['Your turn on the page', P.page], ['Three stories', P.stories], ['One button', P.button], ['Three videos', P.results], ['Through the splice', P.splice], ['Hear it', P.hear], ['The edit, open', P.editor], ['Playing', P.end]] as const) t.mark(at, name);
  const q = t.done(P.over, { background: ROOM, role: 'film', buses: undefined as never, master: { lufs: -14, truePeak: -2.2, normalize: true } }), sequence = { ...q, buses: q.buses.map((b) => (b.id === 'music' ? { ...b, duck: { by: 'voice', amount: -9, attackMs: 60, releaseMs: 350, threshold: -38, holdMs: 150 } } : b)) };
  const cut = Cut.parse({
    id: 'cut_launch_film', ideaId: 'idea_launch_film', destination: 'web', sequenceId: q.id, name: 'The splice', look: 'premium-minimal',
    direction: { opening: 'A web page and a raw recording, named, on either side of a gap. She stumbles, they meet, she starts again.', shots: 'Eleven scenes in one room. Every surface is the studio, the sample page, the recording or a finished file.', sound: 'Her false start, then a bed in A minor at the speed of the recorded phrase. It leaves while before and after are heard, and returns with the edit.', text: 'One short line a scene, beside the picture. The interface names its own parts.', ending: 'The last line of a finished video, then the phones gather on both sides of the splice.', voice: 'source' },
    post: { caption: 'A web page and a raw recording go in. Finished videos come out.\n\nMade in CUT, a video studio that runs on your own computer. The page, the recording and the person are invented for testing.', title: 'The splice', searchPhrases: [], hashtags: [], disclosure: NOTE },
    covers: [{ frame: P.meet + 6, label: 'A page and a recording meet' }, { frame: P.splice + 80, label: 'Through the splice' }], testPlan: ['Ask three people who have never seen CUT what goes in and what comes out, after one viewing.', 'In the live version, count how many people tap the last friend and how many press Continue.'],
    promise: { text: 'Three finished videos play in CUT', paidAtFrame: P.results + 100, evidenceId: 'ev_made' }, createdAt: '2026-12-26T00:00:00.000Z',
  });
  return { cut, sequences: [...t.nested, sequence], handover };
}

const inWorld = (page: [number, number], rect: Rect, z = 0): Vec3 => onPage(page, rect[0] + rect[2] / 2, rect[1] + rect[3] / 2, z);

// ───────────────────────────── 1. two halves ─────────────────────────────

/**
 * A page and a recording, cut along the seam of CUT's home screen. They meet, she starts again, and they swing open: behind them
 * stand the two halves of the real screen, on the same line, and it is used.
 */
function opening(t: Table, room: Space, s: Stuff): void {
  const r = s.rushes, T = r.times, n = PARTS.project, meet = PARTS.meet, home = PARTS.home, pair = r.spots.pair, [x, y, w, h] = pair, edge = 92, hw = w / 2;
  // World: the middle of the pair is (0, 0, 0). The first two halves are taller and lean the same way.
  const tall = 560, lean = (LEAN * tall) / 2, wide = hw + lean, base = (hw - lean) / 2, own = (side: 'web' | 'film') => { const a = 0.5 + edge / 2 / w, b = 0.5 - edge / 2 / w; return side === 'web' ? `M 0 0 L ${a} 0 L ${b} 1 L 0 1 Z` : `M ${a} 0 L 1 0 L 1 1 L ${b} 1 Z`; };
  const land = { bezier: [0.5, 0, 0.75, 0.3] as [number, number, number, number] }, swing = { bezier: [0.55, 0, 0.7, 0.4] as [number, number, number, number] }, open = home - 26, gone = home + 4;
  /** Apart, together, then away like a door on its outer edge. */
  const door = (side: -1 | 1): Partial<Plane> => ({
    pos: travel([0, [side * (base + 96), 0, side < 0 ? -40 : 20], 'linear'], [meet - 22, [side * (base + 66), 0, side < 0 ? -24 : 12], land], [meet, [side * base, 0, 0], 'hold'], [open, [side * base, 0, 0], swing], [gone, [side * (base + 900), 0, 520], 'linear']),
    rot: keys([0, [0, side * -13, 0], 'linear'], [meet - 22, [0, side * -9, 0], land], [meet, [0, 0, 0], 'hold'], [open, [0, 0, 0], swing], [gone, [0, side * 74, 0], 'linear']), opacity: keys([0, 1, 'hold'], [gone, 0, 'hold']) as never, lit: false,
  });
  const c = s.desktop, part = 850, page = room.page(c.id, [215, 28, part, (part * tall) / wide], n, [{ f: 0, s: 0 }, { f: n, s: 0.01 }], { name: 'The web page', scale: wide / part, matte: '#f3f5ef', mask: `M 0 0 L 1 0 L ${1 - (2 * lean) / wide} 1 L 0 1 Z`, ...door(-1) });
  const raw = s.raw.video!, from = 0.44, shown = 0.62, rec = room.video(s.raw.id, from, [wide, tall], n, { name: 'The recording', crop: [0, 0.03, shown, (shown * raw.width * tall) / wide / raw.height], mask: `M ${(2 * lean) / wide} 0 L 1 0 L 1 1 L 0 1 Z`, ...door(1) });

  const type0 = home + 24, type1 = type0 + f(T.deskTyped - T.deskTyping), carry0 = type1 + 32, drop = carry0 + f(T.deskDropped - T.deskCarry);
  const map = [{ f: 0, s: 0 }, { f: type0 - 10, s: Math.max(0.02, T.deskTyping - 10 / FPS) }, { f: type0, s: T.deskTyping }, { f: type1, s: T.deskTyped }, { f: carry0, s: T.deskCarry }, { f: drop, s: T.deskDropped - 0.01 }, { f: n, s: T.deskDropped - 0.005 }], behind = keys([0, 0, 'hold'], [open, 1, 'hold']) as never;
  const web = room.page('studio', pair, n, map, { name: 'The website half', mask: own('web'), opacity: behind, density: 3 }), film = room.page('studio', pair, n, map, { name: 'The footage half', mask: own('film'), opacity: behind, density: 3 });

  // The folder comes from behind the camera, lands on its half and is gone into it: two files, one behind the other, and its name.
  const spot = (q: Rect, z = 0): Vec3 => [q[0] + q[2] / 2 - x - hw, y + h / 2 - q[1] - q[3] / 2, z], goal = spot(r.spots.drop, 14), entry = spot(r.spots.entry), start = carry0 - 14;
  const ride = (dx: number, dy: number, dz: number, turn = 0): Partial<Plane> => ({
    pos: travel([0, [900, -500, 700], 'hold'], [start, [760 + dx, -330 + dy, 520 + dz], LAND], [carry0 + 20, [goal[0] - 20 + dx, goal[1] + 6 + dy, 70 + dz], 'linear'], [drop - 5, [goal[0] - 30 + dx, goal[1] + 2 + dy, 62 + dz], LEAVE], [drop + 4, [goal[0] - 40, goal[1], 3 + dz / 9], 'linear']),
    rot: keys([0, [0, 0, 0], 'hold'], [start, [-24, -38, 10 + turn], LAND], [carry0 + 20, [-5, -6, 1 + turn], 'linear'], [drop + 4, [0, 0, 0], 'linear']), opacity: keys([0, 0, 'hold'], [start, 1, 'hold'], [drop + 1, 1, 'linear'], [drop + 5, 0]) as never,
  });
  const card = room.video(s.raw.id, 9.4, [300, 169], n, { name: 'IMG_2041', radius: 10, ...ride(0, 0, 0) }), second = room.video(s.close.id, 1, [300, 169], n, { name: 'IMG_2042', radius: 10, crop: [0, 0.2, 1, 0.3164], ...ride(18, 22, -16, -4) });
  const name = room.sign('speaker-repair', n, { size: 22, at: [0, 0, 0], anchor: [0, 0.5], style: { family: 'Geist Mono', weight: 500, tracking: 0, color: COLOR.on, box: { color: COLOR.film, padX: 22, padY: 12, radius: 10, mode: 'line' } } }), tag: Plane = { ...name.plane, ...ride(-62, -92, 12) };

  // A little in front, so that the halves do not cover the lines while they begin to swing.
  const lines = room.splice([0, 0, 40], tall, LEAN, { width: 7, gap: 9, opacity: keys([0, 0, 'linear'], [meet - 3, 0, 'linear'], [meet, 1, 'hold'], [gone, 1, 'linear'], [gone + 8, 0, 'linear']) as never });
  const all = cornersOf([0, 0, 0], w, h), poses: Pose[] = [
    { f: 0, at: [16, 46, 0], see: 1590, yaw: 6, pitch: 2, lens: 0, focus: [0, 0, 0] }, { f: meet, at: [0, 46, 0], see: 1420, yaw: 0, pitch: 2, lens: 0, focus: [0, 0, 0], slow: 0.4 }, { f: open, at: [0, 42, 0], see: 1390, yaw: -1, pitch: 2, lens: 0, focus: [0, 0, 0], slow: 0.5 },
    { f: home + 4, ...holdAll(all, { yaw: 0, pitch: 4 }, ASPECT, 0.02), lens: 0, focus: [0, 0, 0] },
    { f: type0 + 16, at: [entry[0] + 30, entry[1] + 24, 0], see: 700, yaw: -14, pitch: 9, lens: 10, focus: [entry[0] - 80, entry[1], 0], slow: 0.4 }, { f: type1 + 2, at: [entry[0] + 40, entry[1] + 24, 0], see: 670, yaw: -11, pitch: 8, lens: 10, focus: [entry[0] - 40, entry[1], 0], slow: 0.4 },
    { f: carry0 + 6, at: [goal[0] - 40, goal[1] + 22, 0], see: 740, yaw: 12, pitch: 8, lens: 10, focus: [goal[0], goal[1], 40], slow: 0.4 }, { f: drop, at: [goal[0] - 50, goal[1] + 20, 0], see: 700, yaw: 9, pitch: 7, lens: 10, focus: [goal[0], goal[1], 20] }, { f: n, at: [goal[0] - 40, goal[1] + 18, 0], see: 660, yaw: 6, pitch: 6, lens: 10, focus: [goal[0], goal[1], 0] },
  ];
  // Their names stand over them from the first picture on.
  const above = (text: string, at: number, anchor: number) => room.sign(text, n, { size: 58, at: [at, tall / 2 + 46, 0], anchor: [anchor, 0.5], to: open + 6, style: { align: anchor ? 'right' : 'left' }, enter: { type: 'none', frames: 0, by: 'block', stagger: 0 } }).plane;
  room.scene('Scene', 0, n, 'A page and a recording meet, and are CUT', [web, film, page, rec, ...lines, above('A web page.', -hw, 0), above('A raw recording.', hw, 1), second, card, tag], poses, { floorY: -tall / 2 - 26, evidenceId: 'ev_desk_in', beat: 'Both go in' });

  // Her own false start is the first thing heard. The two halves meet where she stops.
  const said = s.words.words, again = said.find((q) => /^again/i.test(q.text))!, until = f(again.t1 + 0.2 - from);
  t.sound('Voice', s.raw.id, { start: 0, duration: until, name: 'The recording, first try', from, bus: 'voice', gain: 4, fadeIn: 2, fadeOut: 5, evidenceId: 'ev_raw' });
  for (const q of t.captions('Subtitle file only', said.filter((q) => q.t1 <= again.t1 + 0.02).map((q) => ({ text: q.text, t0: Math.max(0, q.t0 - from), t1: q.t1 - from })))) void q;
  t.fx('riser', meet - 34, { gain: -12, length: 34 }); t.fx('impact', meet, { gain: -5, length: 60 }); t.fx('whoosh', open + 14, { gain: -4, length: 30, lead: 14 });
  for (const q of r.takes.studio.events.filter((q) => q.type === 'type')) t.fx('key', type0 + f(q.t - T.deskTyping), { gain: -5, pan: -0.3 });
  t.fx('whoosh', carry0 + 4, { gain: -3, length: 24, lead: 14, params: { travel: -0.7 } }); t.fx('pop', drop + 1, { gain: 3, pan: 0.3, params: { pitch: -5 } });
}

// ───────────────────────────── 2. CUT reads both ─────────────────────────────

/** The two halves of the list beside the button, on their own: what CUT found on the page, and what it is doing with the files. */
function project(t: Table, room: Space, s: Stuff): void {
  const T = s.rushes.times, n = PARTS.page - PARTS.project, take = s.rushes.takes.studio, map: TimeMap = [{ f: 0, s: T.deskProject + 0.1 }, { f: n - 14, s: T.read }, { f: n, s: T.read + 0.1 }];
  const list = (id: string, name: string, high: number, o: Partial<Plane>): Plane => {
    const track = take.anchors.find((a) => a.id === id)!.track, view: [number, Vec3, 'hold'][] = [], tall: [number, [number, number, number, number], 'hold'][] = [];
    for (let q = 0; q <= n; q++) { const r = track.findLast((k) => k.t <= mapTime(map, q) + 0.002 && k.rect)?.rect ?? track.find((k) => k.rect)!.rect!, v: Vec3 = [r[0] + r[2] / 2, r[1] - 14 + high / 2, r[2] + 28]; if (JSON.stringify(view.at(-1)?.[1]) !== JSON.stringify(v)) view.push([q, v, 'hold']); const own = Math.min(1, (r[3] + 28) / high); if (tall.at(-1)?.[1][3] !== own) tall.push([q, [0, 0, 1, own], 'hold']); }
    return room.page('studio', [0, 0, 312, high], n, map, { name, density: 3, radius: 8, view: view.length > 1 ? keys(...view) : view[0][1], mask: 'M 0 0 L 1 0 L 1 1 L 0 1 Z', maskAt: tall.length > 1 ? keys(...tall) : tall[0][1], castShadow: false, ...o });
  };
  room.scene('Scene', PARTS.project, n, 'CUT reads the page and the recording', [list('list-web', 'The page, being read', 348, { pos: [-186, 0, 0], rot: [0, 9, 0] }), list('list-film', 'The files, being read', 232, { pos: [186, 58, 0], rot: [0, -9, 0] })], [{ f: 0, at: [0, 0, 0], see: 900, yaw: -8, pitch: 4, lens: 0 }, { f: n, at: [0, 0, 0], see: 820, yaw: 5, pitch: 3, lens: 0 }], { floorY: -206, evidenceId: 'ev_reading', beat: 'CUT reads both' });
}

// ───────────────────────────── 3. the page, used ─────────────────────────────

/** CUT uses the page. Before the last friend the camera and the page rest, so that a viewer of the live version can take over. */
function page(t: Table, room: Space, s: Stuff): number {
  const start = PARTS.page, n = PARTS.stories - start, c = s.desktop, v: [number, number] = [c.viewport.width, c.viewport.height], taps = c.events.filter((e) => e.type === 'tap'), last = taps.findLastIndex((e) => c.script.find((x) => x.id === e.stepId)?.expect) , hit = 120;
  const list = taps.slice(0, last + 1), first = 14, gap = 15, // The page rests before the last tap; the film can be short here, because the live version stays as long as its viewer likes.
     map = [{ f: 0, s: Math.max(0, list[0].t - 0.4) }];
  const settle = (i: number) => c.events.find((e) => e.type === 'settle' && e.stepId === list[i].stepId)?.t ?? list[i].t + 0.3;
  list.forEach((e, i) => { const at = i === list.length - 1 ? hit : first + i * gap, room0 = (i === list.length - 1 ? n : i === list.length - 2 ? hit : first + (i + 1) * gap) - at - 1; map.push({ f: at, s: e.t }, { f: at + Math.min(room0, f(settle(i) - e.t)), s: settle(i) }); if (i < list.length - 1) map.push({ f: (i === list.length - 2 ? hit : first + (i + 1) * gap) - 1, s: settle(i) + 0.001 }); });
  map.push({ f: n, s: map.at(-1)!.s + 0.002 });
  const clean = map.filter((k, i) => i === 0 || k.f > map[i - 1].f), scale = 720 / v[1];
  const screen = room.page(c.id, [0, 0, ...v], n, clean, { name: 'The sample page, in use', scale, radius: 12, pointer: { style: 'arrow', size: 0.8, travel: 12 } }), all = cornersOf([0, 0, 0], v[0] * scale, 720);
  const result = c.anchors.find((a) => a.id === 'result')?.track.findLast((k) => k.rect)?.rect ?? [260, 520, 760, 120], point = onPage(v, result[0] + result[2] / 2, result[1] + result[3] / 2, 0, scale);
  const rest = holdAll(all, { yaw: 0, pitch: 0 }, ASPECT, 0.03);
  room.scene('Scene', start, n, 'CUT uses the page', [screen], [{ f: 0, at: [-150, 60, 0], see: 760, yaw: 17, pitch: 9, lens: 10, focus: [-220, 60, 0] }, { f: 62, at: [-60, 20, 0], see: 1010, yaw: 8, pitch: 5, lens: 6, focus: [-160, 20, 0] }, { f: 98, ...rest, stop: true, lens: 0 }, { f: hit + 6, ...rest, stop: true, lens: 0 }, { f: hit + 48, at: [point[0] - 40, point[1] + 50, 0], see: 760, yaw: -10, pitch: 6, lens: 10, focus: point, slow: 0.3 }, { f: n, at: [point[0] - 38, point[1] + 50, 0], see: 748, yaw: -9, pitch: 5, lens: 10, focus: point }], { floorY: -404, evidenceId: 'ev_page', beat: 'The page is used' });
  words(t, 'CUT uses\nthe page.', start + 4, 72, [97, 560], { size: 80, color: '#14211c' });
  list.forEach((e, i) => t.fx('click', start + (i === list.length - 1 ? hit : first + i * gap), { gain: i === list.length - 1 ? 5 : 2, pan: -0.1, params: { pitch: i } }));
  t.fx('success', start + hit + 8, { gain: -2 });
  return start + hit - 16;
}

// ───────────────────────────── 4. stories ─────────────────────────────

/** The three stories that are chosen, each cut from the page as CUT wrote it: one to read, then all three, ticked on the beat. */
function stories(t: Table, room: Space, s: Stuff): void {
  const r = s.rushes, start = PARTS.stories, n = PARTS.button - start, tap = (i: number) => r.takes.studio.events.find((e) => e.type === 'tap' && Math.abs(e.t - r.times[`tick${i}`]) < 0.2)!, order = [0, 1, 2].sort((a, b) => Number(/^Make “6 friends/.test(tap(b).label ?? '')) - Number(/^Make “6 friends/.test(tap(a).label ?? '')) || a - b), beat = [45, 75, 105];
  const gap = 520, planes = order.map((i, k) => { const q = r.spots[`idea${i}`], at = tap(i).t; return room.page('studio', [q[0], q[1], q[2], q[3]], n, [{ f: 0, s: at - 0.2 }, { f: beat[k] - 9, s: at - 0.19 }, { f: beat[k], s: at }, { f: n, s: Math.min(at + (n - beat[k]) / FPS, r.times[`ticked${i}`]) }], { name: tap(i).label, density: 3, radius: 6, pos: [k * gap, 0, 0], pointer: { style: 'arrow', size: 1.1, travel: 9 } }); });
  // One to read, beside the words; then the camera steps from card to card, and each is ticked as it arrives.
  room.scene('Scene', start, n, 'Three stories', planes, [{ f: 0, at: [-230, 6, 0], see: 960, yaw: -7, pitch: 2, lens: 0 }, { f: beat[0] + 6, at: [-216, 6, 0], see: 940, yaw: -4, pitch: 2, lens: 0, slow: 0.3 }, { f: beat[1] - 3, at: [gap, 6, 0], see: 900, yaw: 2, pitch: 2, lens: 0, slow: 0.25 }, { f: beat[1] + 8, at: [gap + 14, 6, 0], see: 900, yaw: 2, pitch: 2, lens: 0, slow: 0.25 }, { f: beat[2] - 3, at: [gap * 2, 6, 0], see: 890, yaw: 5, pitch: 2, lens: 0, slow: 0.25 }, { f: n, at: [gap * 2 + 10, 6, 0], see: 880, yaw: 5, pitch: 2, lens: 0 }], { floorY: -262, evidenceId: 'ev_choose', beat: 'Three stories' });
  words(t, 'It proposes\nstories.', start + 3, 46, [118, 500], { size: 104 });
  beat.forEach((q, k) => t.fx('tick', start + q, { gain: 6, params: { pitch: k * 2 } }));
}

// ───────────────────────────── 5. press ─────────────────────────────

function button(t: Table, room: Space, s: Stuff): void {
  const r = s.rushes, start = PARTS.button, n = PARTS.results - start, press = r.takes.studio.events.find((e) => e.type === 'tap' && Math.abs(e.t - r.times.press) < 0.2)!.t, hit = 27, area: Rect = [320, 48, 640, 300], mk = r.spots.make, at: Vec3 = [mk[0] + mk[2] / 2 - area[0] - area[2] / 2, area[1] + area[3] / 2 - mk[1] - mk[3] / 2, 0];
  const part = room.page('studio', area, n, [{ f: 0, s: press - 0.38 }, { f: hit - 8, s: press - 0.3 }, { f: hit, s: press }, { f: hit + 4, s: press + 0.1 }, { f: n, s: press + 0.101 }], { name: 'The button', radius: 10, density: 3, pointer: { style: 'arrow', size: 0.8, travel: 14 } });
  room.scene('Scene', start, n, 'One button', [part], [{ f: 0, at: [at[0] + 40, at[1] - 26, 0], see: 460, yaw: -12, pitch: 8, lens: 10, focus: at }, { f: hit + 4, at: [at[0] + 6, at[1] - 6, 0], see: 350, yaw: -6, pitch: 5, lens: 10, focus: at, slow: 0.5 }, { f: n, at, see: 268, yaw: 0, pitch: 2, lens: 6, focus: at }], { floorY: -290, evidenceId: 'ev_choose', beat: 'One button' });
  t.fx('click', start + hit, { gain: 5 }); t.fx('riser', start + n - 26, { gain: -10, length: 26 });
}

// ───────────────────────────── 6. three videos ─────────────────────────────

/** The results as they arrive, told faster and labelled so, and then all three are played. */
function results(t: Table, room: Space, s: Stuff): void {
  const r = s.rushes, T = r.times, start = PARTS.results, n = PARTS.splice - start, play = r.takes.studio.events.find((e) => e.label === 'Play all')!.t, hit = 88, phones = [0, 1, 2].map((i) => r.spots[`phone${i}`]);
  // Only the row of phones, with the bar over it where they are all started, and what stands under them. A few pictures after each arrival, so that everything on it has loaded.
  const x = phones[0][0] - 22, w = phones[2][0] + phones[2][2] + 22 - x, y = phones[0][1] - 102, area: Rect = [x, y, w, phones[0][3] + 144], ready = (q: number) => q + 0.3;
  const map: TimeMap = [{ f: 0, s: T.firstCut }, { f: 22, s: T.done0 - 0.02 }, { f: 23, s: ready(T.done0) }, { f: 42, s: Math.max(ready(T.done0) + 0.02, T.done1 - 0.02) }, { f: 43, s: Math.max(ready(T.done0) + 0.04, ready(T.done1)) }, { f: 62, s: T.done2 - 0.02 }, { f: 63, s: T.made - 0.04 }, { f: hit - 20, s: play - 20 / FPS }, { f: hit, s: play }, { f: n, s: play + (n - hit) / FPS }];
  const screen = room.page('studio', area, n, map, { name: 'Three finished videos', radius: 10, density: 3, pointer: { style: 'arrow', size: 1.1, travel: 14 } }), side = -w * 0.25;
  room.scene('Scene', start, n, 'Three finished videos', [screen], [{ f: 0, at: [side, 6, 0], see: 1480, yaw: -9, pitch: 3, lens: 0 }, { f: hit, at: [side, 4, 0], see: 1420, yaw: -4, pitch: 2, lens: 0, slow: 0.5 }, { f: n, at: [side, 2, 0], see: 1380, yaw: 0, pitch: 2, lens: 0 }], { floorY: -area[3] / 2 - 26, evidenceId: 'ev_made', beat: 'Three videos' });
  words(t, 'And makes\nthe videos.', start + 6, n - 14, [96, 470], { size: 86 }); small(t, `${about(r.desk.minutes.making)} on this computer,\nshortened here.`, start + 16, n - 26, [98, 632], { size: 30 });
  for (const q of [23, 43, 63]) t.fx('pop', start + q, { gain: -2, params: { pitch: (q - 23) / 10 } });
  t.fx('click', start + hit, { gain: 5 });
}

// ───────────────────────────── 7. through the splice ─────────────────────────────

/** Seconds of the source that a finished video shows, frame by frame, so that what lies beside it is in step with it. */
const inStep = (film: Film, from: number, frames: number, size: Vec2): TimeMap => { const out: TimeMap = []; for (let q = 0; q <= frames; q += 2) { const sec = under(film, from + q, size).sec; out.push({ f: q, s: Math.max(sec, (out.at(-1)?.s ?? -1) + 0.0001) }); } return out; };

/**
 * A gate made of the two lines. Left of it stands what went in, right of it what came out: the same moment of the same page, and
 * the same second of the same recording, laid over each other so exactly that only the cut between them moves.
 */
function splice(t: Table, room: Space, s: Stuff): void {
  const start = PARTS.splice, n = PARTS.hear - start, tall = 600, k = tall / 1920, wide = 1080 * k, speed = 5.9, planes: Plane[] = [], web = s.desk.web, reel = s.desk.film, ph = s.phone, raw = s.raw.video!;
  const first = -236, apart = 600, x = (i: number, q: number) => first - i * apart + speed * q, path = (i: number, dx: number, dy: number, z: number) => travel([0, [x(i, 0) + dx, dy, z], 'linear'], [n, [x(i, n) + dx, dy, z], 'linear']);
  // The mask moves against the thing it cuts, so the cut itself stands still in the room. It leans on a line through (0, 0).
  const cutAt = (w: number, h: number, dy: number) => ({ top: (LEAN * (h / 2 + dy)) / w, foot: (LEAN * (dy - h / 2)) / w }), gate = (i: number, dx: number, w: number) => keys([0, [0.5 - (x(i, 0) + dx) / w, 0, 1, 1], 'linear'], [n, [0.5 - (x(i, n) + dx) / w, 0, 1, 1], 'linear']) as never;
  const left = (w: number, h: number, dy: number) => { const c = cutAt(w, h, dy); return `M -9 0 L ${c.top} 0 L ${c.foot} 1 L -9 1 Z`; }, right = (w: number, h: number, dy: number) => { const c = cutAt(w, h, dy); return `M 9 0 L ${c.top} 0 L ${c.foot} 1 L 9 1 Z`; };
  const came = (film: Film, i: number, from: number) => room.video(film.asset.id, from / FPS, [wide, tall], n, { mask: right(wide, tall, 0), maskAt: gate(i, 0, wide), pos: path(i, 0, 0, 0.4), castShadow: false, density: 1.9, name: `${film.asset.name}, after the splice` });

  // The page.
  const body = web.source.sequences[web.made.cut.sequenceId].openings?.handoff ?? 0, size: Vec2 = [ph.viewport.width, ph.viewport.height], u = under(web, body, size);
  planes.push(room.page(ph.id, [-u.x / u.scale, -u.y / u.scale, 1080 / u.scale, 1920 / u.scale], n, inStep(web, body, Math.min(n, 124), size), { mask: left(wide, tall, 0), maskAt: gate(0, 0, wide), pos: path(0, 0, 0, 0), castShadow: false, density: 2, scale: wide / (1080 / u.scale), matte: '#f3f5ef', name: 'The page, before the splice', pointer: { style: 'touch', color: '#111214', size: 1, travel: 10 } }), came(web, 0, body));
  // The recording. It is wider than the video made from it; what CUT left out ends at the gate.
  const shot = reel.source.sequences[reel.made.cut.sequenceId].tracks.flatMap((c) => c.clips).find((c) => c.kind === 'video' && c.name === 'Before')!, from = shot.start - 108, v = under(reel, shot.start + 36, [raw.width, raw.height]), rw = raw.width * v.scale * k, rh = raw.height * v.scale * k, dx = (v.x + (raw.width * v.scale) / 2 - 540) * k, dy = (960 - v.y - (raw.height * v.scale) / 2) * k;
  planes.push(room.video(s.raw.id, under(reel, shot.start, [raw.width, raw.height]).sec - 108 / FPS, [rw, rh], n, { crop: [0, 0, 1, 1], mask: left(rw, rh, dy), maskAt: gate(1, dx, rw), pos: path(1, dx, dy, 0), castShadow: false, density: 1.9, name: 'The recording, before the splice' }), came(reel, 1, from));
  planes.push(...room.splice([0, 0, 2], 980, LEAN, { width: 7, gap: 9 }));
  const name = (text: string, at: number, anchor: number) => room.sign(text, n, { size: 46, at: [at, tall / 2 + 44, 0], anchor: [anchor, 0.5], style: { align: anchor ? 'right' : 'left' } }).plane;
  planes.push(name('Your page and recording', -76, 1), name('Your videos', 128, 0));
  room.scene('Scene', start, n, 'Through the splice', planes, [{ f: 0, at: [-90, 26, 0], see: 1360, yaw: -10, pitch: 2, lens: 0, focus: [0, 0, 0] }, { f: 90, at: [0, 26, 0], see: 1330, yaw: 0, pitch: 2, lens: 0, focus: [0, 0, 0] }, { f: n, at: [40, 26, 0], see: 1300, yaw: 7, pitch: 2, lens: 0, focus: [0, 0, 0] }], { floorY: -tall / 2 - 22, evidenceId: 'ev_desk_web', beat: 'In on one side, out on the other' });
  for (const i of [0, 1]) t.fx('whoosh', start + Math.round((-first + i * apart) / speed), { gain: -6, length: 34, lead: 18, params: { travel: 0.8, pitch: i ? -3 : 0 } });
}

// ───────────────────────────── 8. hear it ─────────────────────────────

/** The finished Reel on one phone. She did the repair, CUT did the finding, and the words beside it say so. */
function hear(t: Table, room: Space, s: Stuff): void {
  const start = PARTS.hear, n = PARTS.editor - start, file = s.desk.film, all = file.source.sequences[file.made.cut.sequenceId].tracks.flatMap((c) => c.clips), at = (name: string) => all.find((c) => c.kind === 'video' && c.name === name)!, screw = file.cues.find((c) => /loose screw/i.test(c.text))!;
  const a = 60, b0 = 28, c0 = 66, parts = [{ from: (at('Before').start + 1) / FPS, dur: a, name: 'Before' }, { from: lineStart(file, screw.t0), dur: b0, name: 'One loose screw' }, { from: (at('After').start + LATER) / FPS, dur: c0, name: 'After, at the same volume' }, { from: (at('Reaction').start + 1) / FPS, dur: n - a - b0 - c0, name: 'The reaction' }];
  const h = 520, w = (h * 9) / 16, px = 210, poses: Pose[] = [{ f: 0, at: [10, 4, 0], see: 1090, yaw: -20, pitch: 4, lens: 8, focus: [px, 20, 0] }, { f: a, at: [10, 6, 0], see: 1030, yaw: -13, pitch: 3, lens: 6, focus: [px, 20, 0] }, { f: a + b0 + 34, at: [16, 10, 0], see: 980, yaw: -5, pitch: 2, lens: 4, focus: [px, 20, 0] }, { f: n, at: [20, 12, 0], see: 950, yaw: 2, pitch: 2, lens: 4, focus: [px, 20, 0] }];
  // One phone, playing; the same file is one clip per part, so the timeline shows where it was cut.
  let q = 0;
  for (const p of parts) {
    const phone = room.video(file.asset.id, p.from, [w, h], p.dur, { device: 'phone', name: p.name, pos: [px, 0, 0] });
    room.scene('Scene', start + q, p.dur, p.name, [phone], poses, { floorY: -h / 2 - 34, evidenceId: 'ev_desk_compare', beat: p.name, camera: cameraPart(poses, q, p.dur) });
    t.sound('Voice', file.asset.id, { start: start + q, duration: p.dur, name: p.name, from: p.from, bus: 'voice', gain: QUIETER, fadeIn: 1, fadeOut: 1, evidenceId: 'ev_desk_compare' });
    for (const c of file.cues) if (c.t1 > p.from + 0.1 && c.t0 < p.from + p.dur / FPS - 0.1) { const from = Math.max(0, f(c.t0 - p.from)), to = Math.min(p.dur, f(c.t1 - p.from)); if (to - from > 5) t.cue('Subtitle file only', c.text, start + q + from, to - from); }
    q += p.dur;
  }
  words(t, 'She fixed\nthe speaker.', start + 4, a + b0 - 6, [150, 500], { size: 104 });
  words(t, 'CUT found\nthe story.', start + a + b0 + 2, n - a - b0 - 4, [150, 500], { size: 104 });
  t.mark(start + a + b0, 'After', 'payoff');
}
/** One camera move over several clips: each gets its stretch of the same path. */
function cameraPart(poses: Pose[], from: number, length: number): ReturnType<typeof shoot> {
  const at = (q: number): Pose => { const c = poseAt(poses, q); return { f: q - from, at: [c[0], c[1], c[2]], see: Math.exp(c[3]), yaw: c[4], pitch: c[5], roll: c[6], fov: c[7], lens: c[8], focus: [c[9], c[10], c[11]] }; };
  const list: Pose[] = [];
  for (let q = 0; ; q = Math.min(length, q + 4)) { list.push(at(from + q)); if (q >= length) break; }
  return shoot(list, length, ASPECT, { blur: { samples: 12, shutter: 0.5 } });
}

// ───────────────────────────── 9. the edit, open ─────────────────────────────

/** The editor fills the picture, its tracks rise from the screen, and they lie down again on exactly the pixels they left. */
function editor(t: Table, room: Space, s: Stuff): void {
  const r = s.rushes, start = PARTS.editor, n = PARTS.end - start, full: Rect = [0, 0, ...EDIT], open = 14, up = 62, down = 96, shut = SHUT;
  const map = [{ f: 0, s: r.times.scrub }, { f: shut, s: r.times.scrub + (r.times.scrubbed - r.times.scrub) * 0.7 }, { f: n, s: r.times.scrubbed }];
  const flat = room.page('editor', full, n, map, { name: 'The editor', castShadow: false, lit: false }), planes: Plane[] = [flat];
  // Rows of the timeline, from the top; the page itself says where the lanes begin and how tall they are.
  // Three page pixels are four film pixels here. Pieces cut on that grid land on whole film pixels, so nothing changes when they close.
  const whole = (q: Rect, room: number): Rect => { const x = Math.floor((q[0] - room) / 3) * 3, y = Math.floor((q[1] - room) / 3) * 3; return [x, y, Math.ceil((q[0] + q[2] + room) / 3) * 3 - x, Math.ceil((q[1] + q[3] + room) / 3) * 3 - y]; };
  const rows = (r.spots as Record<string, Rect>), names = Object.keys(rows).filter((k) => k.startsWith('row')).sort((a, b) => rows[a][1] - rows[b][1]);
  const parts: { rect: Rect; high: number }[] = [...names.map((k, i) => ({ rect: whole(rows[k], 0), high: 70 + i * 58 })), { rect: whole(r.spots.stage, 2), high: 230 }];
  const [lift, fall] = [{ bezier: [0.5, 0, 0.1, 1] as [number, number, number, number] }, { bezier: [0.6, 0, 0.12, 1] as [number, number, number, number] }];
  for (const [i, p] of parts.entries()) {
    const c = onPage(EDIT, p.rect[0] + p.rect[2] / 2, p.rect[1] + p.rect[3] / 2), on = keys([0, 0, 'hold'], [open, 1, 'hold'], [shut, 0, 'hold']), wait = i * 2;
    planes.push(room.solid(i === parts.length - 1 ? COLOR.well : '#161616', [p.rect[2], p.rect[3]], { pos: [c[0], c[1], 0.01], opacity: on as never }));
    planes.push(room.page('editor', p.rect, n, map, { name: `Track ${i + 1}, lifted`, pos: travel([0, [c[0], c[1], 0.02], 'hold'], [open, [c[0], c[1], 0.02], lift], [up + wait, [c[0], c[1], p.high], 'linear'], [down - 6 + wait / 2, [c[0], c[1], p.high * 0.97], fall], [shut - 3, [c[0], c[1], 0.02], 'linear']), opacity: on as never, lit: true }));
  }
  const see = EDIT[0], flatPose = { at: [0, 0, 0] as Vec3, see, yaw: 0, pitch: 0, stop: true };
  room.scene('Scene', start, n, 'The edit, open', planes, [{ f: 0, ...flatPose }, { f: open, ...flatPose }, { f: up, at: [60, -230, 120], see: 1760, yaw: -34, pitch: 26 }, { f: down, at: [10, -220, 130], see: 1640, yaw: -20, pitch: 32 }, { f: shut, ...flatPose }, { f: n, ...flatPose }], { floorY: null, lights: [{ type: 'ambient', color: '#ffffff', intensity: 0.75 }, { type: 'key', pos: [-900, 1400, 1700], color: '#ffffff', intensity: 0.4 }], evidenceId: 'ev_editor', beat: 'The edit, open' });
  words(t, 'Every cut stays editable.', start + 44, 62, [118, 980], { size: 84 });
  t.fx('whoosh', start + open + 12, { gain: -2, length: 34, lead: 16, params: { pitch: -4 } }); t.fx('whoosh', start + shut - 14, { gain: -4, length: 26, lead: 12, params: { pitch: -7, travel: -0.6 } }); t.fx('impact', start + shut, { gain: -7, length: 50 });
}

// ───────────────────────────── 10. the end ─────────────────────────────

/** One finished video says its last line; then the others light up, the camera draws back, and it is one of many on both sides of the splice. */
function ending(t: Table, room: Space, s: Stuff): void {
  const start = PARTS.end, n = PARTS.over - start, chord = 240, h = 440, w = (h * 9) / 16, bare = s.bare, line = bare.cues.findLast((c) => /loose screw/i.test(c.text))!, spent = bare.cues.findLast((c) => /forty|40/.test(c.text)) ?? line, from = spent.t0 - 0.08, done = f(line.t1 - from) + 8;
  const { web, film, others } = s.desk, webs = [web, ...others.filter((o) => o.made.cut.id === web.made.cut.id)].slice(0, 3), films = [film, ...others.filter((o) => o.made.cut.id === film.made.cut.id)].slice(0, 2), planes: Plane[] = [], cueAt = (x: Film, name: string) => (x.source.sequences[x.made.cut.sequenceId].tracks.flatMap((c) => c.clips).find((c) => c.name === name)?.start ?? 0) / FPS;
  // The lights go on when her line is over, and out from the outside in, one pair after the other, just before the last chord.
  const light = (rank: number, first = false) => keys(...(first ? [[0, 1, 'linear']] : [[0, 0, 'linear'], [done - 2 + rank * 4, 0, 'linear'], [done + 14 + rank * 4, 1, 'linear']]) as [number, number, 'linear'][], [chord - 13 - rank * 11, 1, LEAVE], [chord - 4 - rank * 11, 0, 'linear']) as never;
  const place = (x: Film, px: number, z: number, ry: number, at: number, rank: number, first = false): void => { planes.push(room.video(x.asset.id, at, [w, h], n, { device: 'phone', pos: [px, 0, z], rot: [0, ry, 0], opacity: light(rank, first) })); };
  place(bare, 190, 0, -4, from, 0, true);
  webs.forEach((x, i) => place(x, -190 - i * 305, -i * 70, 4 + i * 7, [0.2, 3.4, 1.8][i], i)); films.forEach((x, i) => place(x, 495 + i * 305, -(i + 1) * 70, -11 - i * 7, Math.max(0.2, cueAt(film, ['Before', 'After'][i]) - done / FPS), i + 1));
  planes.push(...room.splice([0, 0, 0], 1500, LEAN, { width: 6, gap: 8, opacity: keys([0, 0, 'linear'], [done + 2, 0, 'linear'], [done + 26, 1]) as never }));
  // What CUT is stands on both sides of the splice, on the last chord.
  const cam = holdAll([[-560, 200, 0], [560, -200, 0]], { yaw: 0, pitch: 0 }, ASPECT, 0.1), name = room.sign('CUT', n, { size: 150, at: [70, 0, 0], anchor: [0, 0.5], from: chord, enter: { type: 'fade', frames: 4, by: 'block', stagger: 0 } }), says = room.sign('A video studio on\nyour own computer.', n, { size: 46, at: [-70, 0, 0], anchor: [1, 0.5], from: chord, style: { align: 'right', weight: 700, lineHeight: 1.16 }, enter: { type: 'fade', frames: 4, by: 'block', stagger: 0 } });
  planes.push(name.plane, says.plane);
  room.scene('Scene', start, n, 'Finished, on both sides', planes, [{ f: 0, at: [20, 26, 0], see: 860, yaw: 12, pitch: 3, lens: 8, focus: [190, 40, 0] }, { f: done, at: [30, 22, 0], see: 860, yaw: 4, pitch: 2, lens: 6, focus: [190, 40, 0], slow: 0.4 }, { f: done + 46, at: [0, -10, 0], see: 1790, yaw: 0, pitch: 3, lens: 0, focus: [0, 0, 0] }, { f: chord - 6, at: [0, 0, 0], see: 1700, yaw: 0, pitch: 1.5, lens: 0, focus: [0, 0, 0] }, { f: n, ...cam, see: cam.see * 1.06, lens: 0 }], { floorY: -h / 2 - 30, evidenceId: 'ev_desk_files', beat: 'Finished' });
  // Her words stand beside her. They are in the picture, so the subtitle files leave them out.
  const split = f(line.t0 - from) - 2;
  if (split > 12) words(t, '“I spent $40\non cables.', start + 5, split - 5, [150, 500], { size: 92, enter: { type: 'none', frames: 0, by: 'block', stagger: 0 }, leave: { type: 'none', frames: 0, by: 'block', stagger: 0 } }); words(t, 'It was one\nloose screw.”', start + Math.max(0, split), done - Math.max(0, split), [150, 500], { size: 92, enter: { type: 'none', frames: 0, by: 'block', stagger: 0 } });
  small(t, 'Sample page and recording made for testing.', start + chord, n - chord, [1056, 672], { stays: true });
  t.sound('Voice', bare.asset.id, { start, duration: Math.min(f(bare.asset.video!.durationSec - from), done + 10), name: bare.asset.name, from, bus: 'voice', fadeIn: 2, fadeOut: 10, evidenceId: 'ev_desk_files' });
}
export { clipEnd };
