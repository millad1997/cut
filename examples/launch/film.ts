/**
 * The horizontal film. The lead is the interface: its two halves meet at the splice, a page and a recording pass through, and
 * what comes out plays on phones. Cut to a bed of 120 beats a minute, because the phrase in the recording runs at that speed;
 * the bed stays away while the before and after are heard.
 */
import { clipEnd, Cut, keys, type Rect, type Sequence, type Vec3 } from '@cut/core';
import { COLOR, f, FPS, GLIDE, LAND, LEAN, LEAVE, plain, span, Table } from './cutting.ts';
import { NOTE, type Film, type Stuff } from './material.ts';
import { cornersOf, holdAll, onPage, ROOM, Space, travel, ASPECT, type Plane, type Pose } from './space.ts';

const W = 1920, H = 1080, BAR = 60;
const DESK: [number, number] = [1280, 720], EDIT: [number, number] = [1440, 810];
/** First frame of every part, on the bars of the bed. */
export const PARTS = { halves: 0, meet: 2 * BAR, project: 5 * BAR, page: 6 * BAR, button: 10 * BAR, splice: 12 * BAR, hear: 15 * BAR, editor: 19 * BAR, end: 22 * BAR, over: 22 * BAR + 336 } as const;

/** Frame of the editor scene on which its tracks are back in the screen. */
export const SHUT = 134;

export function horizontal(s: Stuff): { cut: Cut; sequences: Sequence[]; /** Frame at which a viewer can take over, just before the last friend is chosen. */ handover: number } {
  const t = new Table({
    name: 'The splice', scope: 'horz', width: W, height: H,
    tracks: [['Scene', 'visual'], ['Type', 'visual'], ['Subtitle file only', 'caption', { burnIn: false, lang: 'en' }], ['Original sound', 'audio'], ['Voice', 'audio'], ['Effects', 'audio'], ['Music', 'audio']],
  }), room = new Space(t), { rushes: r } = s, P = PARTS;

  halves(t, room, s);
  project(t, room, s);
  const handover = page(t, room, s);
  button(t, room, s);
  splice(t, room, s);
  hear(t, room, s);
  editor(t, room, s);
  ending(t, room, s);

  // ── sound ──
  // The hum of the recording, heard through a wall until the halves meet.
  const w = s.words.words, listen = w.find((x) => /^listen/i.test(x.text))!, hum1 = listen.t1 + 0.42;
  t.sound('Original sound', s.raw.id, { start: 0, duration: 94, name: 'The hum, from the recording', from: hum1, bus: 'source', gain: keys([0, -9, 'linear'], [90, 4, 'linear']), fadeIn: 20, fadeOut: 4, fx: [{ type: 'lowpass', params: { freq: 700 } }], evidenceId: 'ev_raw' });
  t.sound('Original sound', s.raw.id, { start: 88, duration: P.meet - 88, name: 'The hum, second try', from: w.findLast((x) => x.t1 < 19)!.t1 + 0.3, bus: 'source', gain: keys([0, 4, 'linear'], [P.meet - 88, 7, 'linear']), fadeIn: 6, fadeOut: 1, fx: [{ type: 'lowpass', params: { freq: 1100 } }], evidenceId: 'ev_raw' });
  t.fx('riser', P.meet - 48, { gain: -8, length: 48 }); t.fx('impact', P.meet, { gain: -3, length: 66 });
  const bed = { style: 'circuit', bpm: 120, key: 'A', energy: 0.62 };
  // It steps back half a bar before the film asks people to listen.
  const quiet = P.hear - P.meet;
  t.put('Music', { kind: 'synth', generator: 'bed', start: P.meet, duration: quiet, name: 'Bed in A minor, first part', gain: keys([0, 0, 'linear'], [quiet - 34, 0, 'linear'], [quiet - 22, -20, 'linear'], [quiet, -40, 'linear']), params: { ...bed, length: 54.8 }, seed: 5, bus: 'music', fadeOut: 6 });
  t.fx('riser', P.hear - 2, { gain: -11, length: 34, lead: 34 });
  // The last seven bars of a piece of 18: its peak, its turn and its final chord.
  t.put('Music', { kind: 'synth', generator: 'bed', start: P.editor, duration: P.over - P.editor, name: 'Bed in A minor, last part', gain: 1, params: { ...bed, energy: 0.72, offset: 22, length: 38.8 }, seed: 5, bus: 'music' });

  for (const [name, at] of [['Two halves', 0], ['They meet', P.meet], ['CUT reads both', P.project], ['Your turn on the page', P.page], ['Choose and press', P.button], ['Through the splice', P.splice], ['Hear it', P.hear], ['The edit, open', P.editor], ['Playing', P.end]] as const) t.mark(at, name);
  const q = t.done(P.over, { background: ROOM, role: 'film', buses: undefined as never }), sequence = { ...q, buses: q.buses.map((b) => (b.id === 'music' ? { ...b, duck: { by: 'voice', amount: -9, attackMs: 60, releaseMs: 350, threshold: -38, holdMs: 150 } } : b)) };
  const cut = Cut.parse({
    id: 'cut_launch_film', ideaId: 'idea_launch_film', destination: 'web', sequenceId: q.id, name: 'The splice', look: 'premium-minimal',
    direction: { opening: 'Half an interface in a dark room, with the hum of a broken speaker behind a wall.', shots: 'Nine scenes in one room. Every surface is the studio, the sample page, the recording or a finished file.', sound: 'Bed in A minor at the speed of the recorded phrase. It leaves while the before and after are heard, and returns with the edit.', text: 'One line of type, at the end. The interface names its own parts.', ending: 'The last line of a finished video, then the phones gather on both sides of the splice.', voice: 'source' },
    post: { caption: 'A web page and a raw recording go in. Finished videos come out. In the live version of this film you can stop and use the page yourself.', title: 'The splice', searchPhrases: [], hashtags: [], disclosure: NOTE },
    covers: [{ frame: P.meet + 6, label: 'The halves meet' }, { frame: P.splice + 96, label: 'Through the splice' }], testPlan: ['Ask three people who have never seen CUT what goes in and what comes out, after one viewing.', 'In the live version, count how many people tap the last friend and how many press Continue.'],
    promise: { text: 'Finished videos play on phones', paidAtFrame: P.end + 30, evidenceId: 'ev_files' }, createdAt: '2026-12-26T00:00:00.000Z',
  });
  return { cut, sequences: [...t.nested, sequence], handover };
}

const inWorld = (page: [number, number], rect: Rect, z = 0): Vec3 => onPage(page, rect[0] + rect[2] / 2, rect[1] + rect[3] / 2, z);

// ───────────────────────────── 1. two halves ─────────────────────────────

/** The home screen, cut along its own seam. Apart they are two slabs; together they are the real screen again, and it is used. */
function halves(t: Table, room: Space, s: Stuff): void {
  const r = s.rushes, n = PARTS.project, meet = PARTS.meet, pair = r.spots.pair, [x, y, w, h] = pair, edge = 92, hw = w / 2;
  // World: the middle of the pair is (0, 0, 0).
  const spot = (q: Rect, z = 0): Vec3 => [q[0] + q[2] / 2 - x - hw, y + h / 2 - q[1] - q[3] / 2, z], a = 0.5 + edge / 2 / w, b = 0.5 - edge / 2 / w;
  const typing = r.times.typing, typed = r.times.typed, carry = r.times.carry, dropped = r.times.dropped, type0 = meet + 20, type1 = type0 + f(typed - typing), carry0 = type1 + 58, drop = carry0 + f(dropped - carry);
  const map = [{ f: 0, s: 0 }, { f: type0 - 10, s: Math.max(0.02, typing - 10 / FPS) }, { f: type0, s: typing }, { f: type1, s: typed }, { f: carry0, s: carry }, { f: drop, s: dropped - 0.01 }, { f: n, s: dropped - 0.005 }];
  const land = { bezier: [0.5, 0, 0.75, 0.3] as [number, number, number, number] };
  const web = room.page('studio', pair, n, map, { name: 'The website half', mask: `M 0 0 L ${a} 0 L ${b} 1 L 0 1 Z`, pos: travel([0, [-250, -26, -120], 'linear'], [70, [-205, -18, -90], land], [meet, [0, 0, 0], 'linear']), rot: keys([0, [2, 26, 0], 'linear'], [70, [1, 22, 0], land], [meet, [0, 0, 0], 'linear']) });
  const film = room.page('studio', pair, n, map, { name: 'The footage half', mask: `M ${a} 0 L 1 0 L 1 1 L ${b} 1 Z`, pos: travel([0, [330, 40, 60], 'linear'], [70, [270, 28, 40], land], [meet, [0, 0, 0], 'linear']), rot: keys([0, [-2, -30, 0], 'linear'], [70, [-1, -25, 0], land], [meet, [0, 0, 0], 'linear']) });

  // The recording comes from behind the camera, lands on its half and is gone into it.
  const goal = spot(r.spots.drop, 14), card = room.video(s.raw.id, 9.4, [300, 169], n, { name: 'The recording', radius: 10, pos: travel([0, [900, -500, 700], 'hold'], [carry0 - 16, [760, -330, 520], LAND], [carry0 + 22, [goal[0] - 20, goal[1] + 6, 70], 'linear'], [drop - 5, [goal[0] - 30, goal[1] + 2, 62], LEAVE], [drop + 4, [goal[0] - 40, goal[1], 3], 'linear']), rot: keys([0, [0, 0, 0], 'hold'], [carry0 - 16, [-24, -38, 10], LAND], [carry0 + 22, [-5, -6, 1], 'linear'], [drop + 4, [0, 0, 0], 'linear']), opacity: keys([0, 0, 'hold'], [carry0 - 16, 1, 'hold'], [drop + 1, 1, 'linear'], [drop + 5, 0]) });
  const entry = spot(r.spots.entry), planes: Plane[] = [web, film, card];
  const all = [...cornersOf([0, 0, 0], w, h)], poses: Pose[] = [
    { f: 0, at: [-90, 20, 0], see: 640, yaw: 30, pitch: 5, lens: 16, focus: [-150, 20, -40] }, { f: 70, at: [-10, 10, 0], see: 980, yaw: 18, pitch: 6, lens: 10, focus: [0, 0, 0] },
    { f: meet + 4, ...holdAll(all, { yaw: 0, pitch: 4 }, ASPECT, 0.035), lens: 0, focus: [0, 0, 0] },
    { f: type0 + 18, at: [entry[0] + 10, entry[1] + 18, 0], see: 640, yaw: -16, pitch: 10, lens: 14, focus: [entry[0] - 120, entry[1], 0], slow: 0.4 }, { f: type1 + 4, at: [entry[0] + 30, entry[1] + 18, 0], see: 610, yaw: -12, pitch: 9, lens: 14, focus: [entry[0] - 40, entry[1], 0], slow: 0.4 },
    { f: carry0 - 6, at: [goal[0] - 40, goal[1] + 18, 0], see: 700, yaw: 13, pitch: 8, lens: 12, focus: [goal[0], goal[1], 40], slow: 0.4 }, { f: drop, at: [goal[0] - 60, goal[1] + 16, 0], see: 680, yaw: 9, pitch: 7, lens: 12, focus: [goal[0], goal[1], 20] }, { f: n, at: [goal[0] - 40, goal[1] + 16, 0], see: 640, yaw: 6, pitch: 6, lens: 12, focus: [goal[0], goal[1], 0] },
  ];
  room.scene('Scene', 0, n, 'Two halves of one screen', planes, poses, { floorY: -h / 2 - 34, evidenceId: 'ev_in', beat: 'Both go in' });
  for (const e of r.takes.studio.events.filter((q) => q.type === 'type')) t.fx('key', type0 + f(e.t - typing), { gain: -5, pan: -0.3 });
  t.fx('whoosh', carry0 + 4, { gain: -3, length: 24, lead: 14, params: { travel: -0.7 } }); t.fx('pop', drop + 1, { gain: 3, pan: 0.3, params: { pitch: -5 } });
}

// ───────────────────────────── 2. CUT reads both ─────────────────────────────

function project(t: Table, room: Space, s: Stuff): void {
  const r = s.rushes, n = PARTS.page - PARTS.project, from = r.times.project, to = r.times.read;
  const screen = room.page('studio', [0, 0, ...DESK], n, [{ f: 0, s: from + 0.1 }, { f: n, s: to }], { name: 'CUT reads both sources', radius: 12 }), left: Vec3 = onPage(DESK, 160, 300);
  room.scene('Scene', PARTS.project, n, 'CUT reads the page and the recording', [screen], [{ f: 0, at: [-150, 60, 0], see: 1060, yaw: -22, pitch: 9, lens: 10, focus: [-330, 80, 0] }, { f: n, at: [-205, 90, 0], see: 980, yaw: -12, pitch: 6, lens: 10, focus: [-330, 100, 0] }], { floorY: -404, evidenceId: 'ev_in' });
}

// ───────────────────────────── 3. the page, used ─────────────────────────────

/** CUT uses the page. Before the last friend the camera and the page rest, so that a viewer of the live version can take over. */
function page(t: Table, room: Space, s: Stuff): number {
  const start = PARTS.page, n = PARTS.button - start, c = s.desktop, v: [number, number] = [c.viewport.width, c.viewport.height], taps = c.events.filter((e) => e.type === 'tap'), last = taps.findLastIndex((e) => c.script.find((x) => x.id === e.stepId)?.expect) , hit = 135;
  const list = taps.slice(0, last + 1), first = 14, gap = 15, map = [{ f: 0, s: Math.max(0, list[0].t - 0.4) }];
  const settle = (i: number) => c.events.find((e) => e.type === 'settle' && e.stepId === list[i].stepId)?.t ?? list[i].t + 0.3;
  list.forEach((e, i) => { const at = i === list.length - 1 ? hit : first + i * gap, room0 = (i === list.length - 1 ? n : i === list.length - 2 ? hit : first + (i + 1) * gap) - at - 1; map.push({ f: at, s: e.t }, { f: at + Math.min(room0, f(settle(i) - e.t)), s: settle(i) }); if (i < list.length - 1) map.push({ f: (i === list.length - 2 ? hit : first + (i + 1) * gap) - 1, s: settle(i) + 0.001 }); });
  map.push({ f: n, s: map.at(-1)!.s + 0.002 });
  const clean = map.filter((k, i) => i === 0 || k.f > map[i - 1].f), scale = 720 / v[1];
  const screen = room.page(c.id, [0, 0, ...v], n, clean, { name: 'The sample page, in use', scale, radius: 12, pointer: { style: 'arrow', size: 0.8, travel: 12 } }), all = cornersOf([0, 0, 0], v[0] * scale, 720);
  const result = c.anchors.find((a) => a.id === 'result')?.track.findLast((k) => k.rect)?.rect ?? [260, 520, 760, 120], point = onPage(v, result[0] + result[2] / 2, result[1] + result[3] / 2, 0, scale);
  const rest = holdAll(all, { yaw: 0, pitch: 0 }, ASPECT, 0.03);
  room.scene('Scene', start, n, 'CUT uses the page', [screen], [{ f: 0, at: [-150, 60, 0], see: 760, yaw: 17, pitch: 9, lens: 10, focus: [-220, 60, 0] }, { f: 62, at: [-60, 20, 0], see: 1010, yaw: 8, pitch: 5, lens: 6, focus: [-160, 20, 0] }, { f: 98, ...rest, stop: true, lens: 0 }, { f: hit + 6, ...rest, stop: true, lens: 0 }, { f: hit + 58, at: [point[0] - 40, point[1] + 50, 0], see: 760, yaw: -10, pitch: 6, lens: 10, focus: point, slow: 0.3 }, { f: n, at: [point[0] - 30, point[1] + 50, 0], see: 720, yaw: -7, pitch: 5, lens: 10, focus: point }], { floorY: -404, evidenceId: 'ev_web', beat: 'The page is used' });
  list.forEach((e, i) => t.fx('click', start + (i === list.length - 1 ? hit : first + i * gap), { gain: i === list.length - 1 ? 5 : 2, pan: -0.1, params: { pitch: i } }));
  t.fx('success', start + hit + 8, { gain: -2 });
  return start + hit - 16;
}

// ───────────────────────────── 4. choose, press ─────────────────────────────

function button(t: Table, room: Space, s: Stuff): void {
  const r = s.rushes, start = PARTS.button, n = PARTS.splice - start, ticks = [0, 1, 2].map((i) => r.takes.studio.events.find((e) => e.type === 'tap' && Math.abs(e.t - r.times[`tick${i}`]) < 0.2)!.t), press = r.takes.studio.events.find((e) => e.type === 'tap' && Math.abs(e.t - r.times.press) < 0.2)!.t, hit = 105;
  // The three ticks fall on the beat; the walk between them is played as fast as it takes.
  const map = [{ f: 0, s: ticks[0] - 0.5 }, { f: 15, s: ticks[0] }, { f: 19, s: ticks[0] + 4 / FPS }, { f: 30, s: ticks[1] }, { f: 34, s: ticks[1] + 4 / FPS }, { f: 45, s: ticks[2] }, { f: 53, s: ticks[2] + 8 / FPS }, { f: 82, s: press - 0.45 }, { f: hit, s: press }, { f: hit + 4, s: press + 0.1 }, { f: n, s: press + 0.101 }];
  const screen = room.page('studio', [0, 0, ...DESK], n, map, { name: 'Stories, ticks, button', radius: 12, pointer: { style: 'arrow', size: 0.62, travel: 9 } }), mk = inWorld(DESK, r.spots.make);
  room.scene('Scene', start, n, 'Three stories and one button', [screen], [{ f: 0, at: [150, -20, 0], see: 1080, yaw: 20, pitch: 9, lens: 8, focus: [100, -60, 0] }, { f: 52, at: [150, -40, 0], see: 980, yaw: 12, pitch: 7, lens: 8, focus: [100, -60, 0] }, { f: 88, at: [mk[0] + 60, mk[1] - 40, 0], see: 520, yaw: -13, pitch: 9, lens: 16, focus: mk, slow: 0.4 }, { f: hit + 4, at: [mk[0] + 20, mk[1] - 14, 0], see: 400, yaw: -9, pitch: 7, lens: 16, focus: mk, slow: 0.5 }, { f: n, at: [mk[0], mk[1], 0], see: 250, yaw: 0, pitch: 2, lens: 10, focus: mk }], { floorY: -404, evidenceId: 'ev_choose', beat: 'One button' });
  for (const q of [15, 30, 45]) t.fx('tick', start + q, { gain: 6 });
  t.fx('click', start + hit, { gain: 5 }); t.fx('riser', start + n - 30, { gain: -9, length: 30 });
}

// ───────────────────────────── 5. through the splice ─────────────────────────────

/** One row of things passes a gate made of the two lines. Left of it they are what went in, right of it they are what came out. */
function splice(t: Table, room: Space, s: Stuff): void {
  const start = PARTS.splice, n = PARTS.hear - start, tall = 480, wide = tall * 9 / 16, speed = 11.5, planes: Plane[] = [], ph = s.phone, taps = ph.events.filter((e) => e.type === 'tap');
  const opening = (film: Film, i: number): Film => s.others.filter((x) => x.made.cut.id === film.made.cut.id)[i] ?? film;
  const raw = (crop: [number, number, number, number]) => ({ crop, size: [tall * 1.18, tall * 1.18 * 9 / 16] as [number, number] });
  const row: { out: Film; from: number; web: boolean; raw?: ReturnType<typeof raw>; rawFrom?: number }[] = [
    { out: s.web, from: 2.9, web: true }, { out: s.film, from: 12.6, web: false, raw: raw([0, 0, 1, 1]), rawFrom: 9.2 }, { out: opening(s.web, 1), from: 0.2, web: true }, { out: s.third, from: 5.2, web: false, raw: raw([0, 0, 1, 1]), rawFrom: 13 }, { out: opening(s.web, 0), from: 8.8, web: true },
  ];
  // Things follow each other at arm's length, whatever their shape.
  const widthOf = (i: number) => row[i].raw?.size[0] ?? wide, back = row.map((_, i) => row.slice(1, i + 1).reduce((d, _q, k) => d + (widthOf(k) + widthOf(k + 1)) / 2 + 46, 0));
  const cutAt = (w: number, h: number) => ({ xt: (LEAN * h) / 2 / w, xb: (-LEAN * h) / 2 / w });
  row.forEach((item, i) => {
    const x = (q: number) => -70 - back[i] + speed * q, path = (z: number): ReturnType<typeof travel> => travel([0, [x(0), 0, z], 'linear'], [n, [x(n), 0, z], 'linear']);
    // The mask moves against the thing it cuts, so the cut itself stands still in the room.
    const gate = (w: number) => keys([0, [0.5 - x(0) / w, 0, 1, 1], 'linear'], [n, [0.5 - x(n) / w, 0, 1, 1], 'linear']) as never;
    const [rw, rh] = item.raw?.size ?? [wide, tall], q = cutAt(rw, rh), o = cutAt(wide, tall);
    const before = { mask: `M -9 0 L ${q.xt} 0 L ${q.xb} 1 L -9 1 Z`, maskAt: gate(rw), pos: path(0), castShadow: false };
    planes.push(item.raw ? room.video(s.raw.id, item.rawFrom!, item.raw.size, n, { ...before, crop: item.raw.crop, density: 1.6, name: 'The recording, before the splice' })
      : room.page(ph.id, [0, 60, 402, 402 * 16 / 9], n, span(taps[Math.min(i, taps.length - 2)].t - 0.6, taps[Math.min(i, taps.length - 2)].t - 0.6 + n / FPS, n), { ...before, density: 1.8, scale: wide / 402, name: 'The page, before the splice', pointer: { style: 'touch', size: 1.1, travel: 8 } }));
    planes.push(room.video(item.out.asset.id, item.from, [wide, tall], n, { mask: `M 9 0 L ${o.xt} 0 L ${o.xb} 1 L 9 1 Z`, maskAt: gate(wide), pos: path(0.4), castShadow: false, density: 1.8, name: `${item.out.asset.name}, after the splice` }));
  });
  planes.push(...room.splice([0, 0, 2], 900, LEAN, { width: 7, gap: 9 }));
  room.scene('Scene', start, n, 'Through the splice', planes, [{ f: 0, at: [-150, 0, 0], see: 1180, yaw: -26, pitch: 5, lens: 6, focus: [0, 0, 0] }, { f: 70, at: [-20, 0, 0], see: 1240, yaw: -4, pitch: 3, lens: 0, focus: [0, 0, 0] }, { f: n, at: [230, 0, 0], see: 1080, yaw: 24, pitch: 4, lens: 6, focus: [200, 0, 0] }], { floorY: -tall / 2 - 26, evidenceId: 'ev_made', beat: 'In on one side, out on the other' });
  row.forEach((_, i) => { const q = Math.round((70 + back[i]) / speed); if (q < n - 6) t.fx('whoosh', start + q, { gain: -5, length: 22, lead: 12, params: { travel: 0.8, pitch: i % 2 ? -3 : 0 } }); });
}

// ───────────────────────────── 6. hear it ─────────────────────────────

function hear(t: Table, room: Space, s: Stuff): void {
  const start = PARTS.hear, n = PARTS.editor - start, file = s.film, cue = (x: RegExp) => file.cues.find((c) => x.test(c.text))!, before = cue(/hum\]/), after = cue(/no hum/), wow = cue(/clean/), screw = file.cues.find((c) => /loose screw/.test(c.text));
  const a = 60, b0 = screw ? 24 : 0, c0 = 72, parts = [{ from: before.t0 - 0.02, dur: a, name: 'Before' }, ...(screw ? [{ from: screw.t0 + 0.02, dur: b0, name: 'One loose screw' }] : []), { from: after.t0 + 0.04, dur: c0, name: 'After, at the same volume' }, { from: wow.t0 - 0.12, dur: n - a - b0 - c0, name: 'The reaction' }];
  const h = 520, w = (h * 9) / 16, small = 0.8;
  // One phone in front, playing; the same file is one clip per part, so the timeline shows where it was cut.
  let q = 0;
  const shots = parts.map((p) => { const clip = { ...p, at: q }; q += p.dur; return clip; }), poseAll: Pose[] = [{ f: 0, at: [60, -6, 0], see: 1130, yaw: -34, pitch: 5, lens: 14, focus: [0, 40, 0] }, { f: a, at: [40, 0, 0], see: 1010, yaw: -24, pitch: 4, lens: 12, focus: [0, 40, 0] }, { f: a + b0 + 34, at: [0, 18, 0], see: 830, yaw: -3, pitch: 2, lens: 10, focus: [0, 40, 0] }, { f: n, at: [0, 24, 0], see: 720, yaw: 7, pitch: 2, lens: 10, focus: [0, 40, 0] }];
  for (const p of shots) {
    const phone = room.video(file.asset.id, p.from, [w, h], p.dur, { device: 'phone', name: p.name }), others = [[s.web, -470, -330, 20, 7.6], [s.third, 480, -360, -22, 20.4]].map(([x, px, pz, ry, from]) => room.video((x as Film).asset.id, from as number + p.at / FPS, [w * small, h * small], p.dur, { device: 'phone', pos: [px as number, -40, pz as number], rot: [0, ry as number, 0], opacity: 1 }));
    room.scene('Scene', start + p.at, p.dur, p.name, [phone, ...others], poseAll.map((k) => k), { floorY: -h / 2 - 34, evidenceId: 'ev_compare', beat: p.name, camera: cameraPart(poseAll, p.at, p.dur) });
    t.sound('Voice', file.asset.id, { start: start + p.at, duration: p.dur, name: p.name, from: p.from, bus: 'voice', fadeIn: 1, fadeOut: 1, evidenceId: 'ev_compare' });
    for (const c of file.cues) if (c.t1 > p.from + 0.1 && c.t0 < p.from + p.dur / FPS - 0.1) { const from = Math.max(0, f(c.t0 - p.from)), to = Math.min(p.dur, f(c.t1 - p.from)); if (to - from > 5) t.cue('Subtitle file only', c.text, start + p.at + from, to - from); }
  }
  t.mark(start + a + b0, 'The hum is gone', 'payoff');
}
import { shoot } from './space.ts';
import { poseAt } from '@cut/film/camera.ts';
/** One camera move over several clips: each gets its stretch of the same path. */
function cameraPart(poses: Pose[], from: number, length: number): ReturnType<typeof shoot> {
  const at = (q: number): Pose => { const c = poseAt(poses, q); return { f: q - from, at: [c[0], c[1], c[2]], see: Math.exp(c[3]), yaw: c[4], pitch: c[5], roll: c[6], fov: c[7], lens: c[8], focus: [c[9], c[10], c[11]] }; };
  const list: Pose[] = [];
  for (let q = 0; ; q = Math.min(length, q + 4)) { list.push(at(from + q)); if (q >= length) break; }
  return shoot(list, length, ASPECT, { blur: { samples: 12, shutter: 0.5 } });
}

// ───────────────────────────── 7. the edit, open ─────────────────────────────

/** The editor fills the picture, its tracks rise from the screen, and they lie down again on exactly the pixels they left. */
function editor(t: Table, room: Space, s: Stuff): void {
  const r = s.rushes, start = PARTS.editor, n = PARTS.end - start, full: Rect = [0, 0, ...EDIT], lanes = r.spots.lanes, open = 14, up = 62, down = 96, shut = SHUT;
  const map = [{ f: 0, s: r.times.scrub }, { f: shut, s: r.times.scrub + (r.times.scrubbed - r.times.scrub) * 0.7 }, { f: n, s: r.times.scrubbed }], still = [{ f: 0, s: r.times.scrub }, { f: n, s: r.times.scrubbed }];
  void still;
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
  void lanes;
  const see = EDIT[0], flatPose = { at: [0, 0, 0] as Vec3, see, yaw: 0, pitch: 0, stop: true };
  room.scene('Scene', start, n, 'The edit, open', planes, [{ f: 0, ...flatPose }, { f: open, ...flatPose }, { f: up, at: [60, -120, 120], see: 1500, yaw: -36, pitch: 26 }, { f: down, at: [10, -130, 130], see: 1420, yaw: -20, pitch: 33 }, { f: shut, ...flatPose }, { f: n, ...flatPose }], { floorY: null, lights: [{ type: 'ambient', color: '#ffffff', intensity: 0.75 }, { type: 'key', pos: [-900, 1400, 1700], color: '#ffffff', intensity: 0.4 }], evidenceId: 'ev_editor', beat: 'The edit, open' });
  t.fx('whoosh', start + open + 12, { gain: -2, length: 34, lead: 16, params: { pitch: -4 } }); t.fx('whoosh', start + shut - 14, { gain: -4, length: 26, lead: 12, params: { pitch: -7, travel: -0.6 } }); t.fx('impact', start + shut, { gain: -7, length: 50 });
}

// ───────────────────────────── 8. the end ─────────────────────────────

/** One finished video says its last line; the camera draws back and it is one of many, on both sides of the splice. */
function ending(t: Table, room: Space, s: Stuff): void {
  const start = PARTS.end, n = PARTS.over - start, chord = 240, h = 440, w = (h * 9) / 16, third = s.third, line = third.cues.findLast((c) => /loose screw/i.test(c.text)) ?? third.cues.at(-1)!, spent = third.cues.findLast((c) => /forty|40/.test(c.text) && c.t0 > 5) ?? line, from = spent.t0 - 0.2;
  const web = [s.web, ...s.others.filter((o) => o.made.cut.id === s.web.made.cut.id)].slice(0, 3), film = [s.film, ...s.others.filter((o) => o.made.cut.id !== s.web.made.cut.id)], planes: Plane[] = [];
  // The lights go out from the outside in, one pair on every beat of the last bar.
  const out = (rank: number) => keys([0, 1, 'linear'], [chord - 14 - rank * 15, 1, LEAVE], [chord - 4 - rank * 15, 0, 'linear']) as never;
  const place = (x: Film, px: number, z: number, ry: number, at: number, rank: number): void => { planes.push(room.video(x.asset.id, at, [w, h], n, { device: 'phone', pos: [px, 0, z], rot: [0, ry, 0], opacity: out(rank) })); };
  place(third, 190, 0, -4, from, 0);
  web.forEach((x, i) => place(x, -190 - i * 305, -i * 70, 4 + i * 7, [0.2, 3.4, 1.8][i], i)); film.slice(0, 2).forEach((x, i) => place(x, 495 + i * 305, -(i + 1) * 70, -11 - i * 7, [0.2, 2.6][i], i + 1));
  const lit = keys([0, 0, 'linear'], [100, 0, 'linear'], [134, 1]);
  planes.push(...room.splice([0, 0, 0], 1500, LEAN, { width: 6, gap: 8, opacity: lit as never }));
  // The one line of type in the film stands on both sides of the splice, on the last chord.
  const cam = holdAll([[-560, 200, 0], [560, -200, 0]], { yaw: 0, pitch: 0 }, ASPECT, 0.1), name = room.sign('CUT', n, { size: 150, at: [70, 0, 0], anchor: [0, 0.5], from: chord, enter: { type: 'fade', frames: 4, by: 'block', stagger: 0 } }), says = room.sign('A video studio on\nyour own computer.', n, { size: 46, at: [-70, 0, 0], anchor: [1, 0.5], from: chord, style: { align: 'right', weight: 700, lineHeight: 1.16 }, enter: { type: 'fade', frames: 4, by: 'block', stagger: 0 } });
  planes.push(name.plane, says.plane);
  room.scene('Scene', start, n, 'Finished, on both sides', planes, [{ f: 0, at: [190, 40, 0], see: 680, yaw: 15, pitch: 3, lens: 12, focus: [190, 40, 0] }, { f: 104, at: [180, 30, 0], see: 720, yaw: 5, pitch: 2, lens: 10, focus: [190, 40, 0], slow: 0.6 }, { f: 170, at: [0, -10, 0], see: 1790, yaw: 0, pitch: 3, lens: 0, focus: [0, 0, 0] }, { f: chord - 6, at: [0, 0, 0], see: 1700, yaw: 0, pitch: 1.5, lens: 0, focus: [0, 0, 0] }, { f: n, ...cam, see: cam.see * 1.06, lens: 0 }], { floorY: -h / 2 - 30, evidenceId: 'ev_files', beat: 'Finished' });
  t.type('Type', 'Sample page and recording made for testing.', { start: start + chord, duration: n - chord, style: plain(27, { color: COLOR.soft, weight: 400 }), at: { x: 1056, y: 672, anchor: [0, 0.5] }, maxWidth: 860, maxLines: 1, enter: { type: 'fade', frames: 10, by: 'block', stagger: 0 }, role: 'credit' });
  t.sound('Voice', third.asset.id, { start, duration: Math.min(f(third.asset.video!.durationSec - from), 116), name: third.asset.name, from, bus: 'voice', fadeIn: 2, fadeOut: 10, evidenceId: 'ev_files' });
  for (const c of third.cues) if (c.t0 >= from - 0.05 && c.t0 < from + 3.8) t.cue('Subtitle file only', c.text, start + Math.max(0, f(c.t0 - from)), Math.max(8, f(c.t1 - c.t0)));
}
export { clipEnd };
