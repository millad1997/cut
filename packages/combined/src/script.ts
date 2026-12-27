/** Which sentences a telling uses, in which order, how much of the silence after each stays, and what is on screen meanwhile. */
import type { Recipe } from '@cut/director';
import { bare, numberOf, type Speech } from './speech.ts';
import { matchesOf, troublesOf, type Bond } from './bond.ts';
import type { Shape } from './stories.ts';
import type { Heard, SayOptions } from './talk.ts';
import type { Kind } from './stage.ts';
import type { Scene } from './page.ts';

export type Role = 'problem' | 'count' | 'told' | 'turn' | 'proof' | 'after' | 'punch';
export interface Item { speech: Speech; role: Role; /** 1 the story fails without it, 2 better with it, 3 only if there is room. */ need: 1 | 2 | 3; say: SayOptions; /** Extra seconds on the page after this sentence, when the recording does not wait long enough. */ wait?: number }
export type Length = 'loop' | 'normal' | 'long';
/** When the page comes up for a sentence, and how it shares the frame. */
export interface Cover { run: Kind; last: Kind; answer: Kind; /** The page waits for the exact word instead of the start of the sentence. */ late: boolean; /** Back to the face as soon as the result has been named. */ split: boolean; /** One camera move through everything instead of cuts. */ joined: boolean; /** The page is up from the first word. */ leads?: boolean }

export const BEAT: Record<Role, string> = { problem: 'The problem', count: 'What is there', told: 'Said and shown', turn: 'The deciding step', proof: 'The result', after: 'What came of it', punch: 'Last line' };

export function bodyOf(b: Bond, shape: Shape, recipe: Recipe, length: Length): Item[] {
  const { roles: r } = b, out: Item[] = [], quick = recipe.pace === 'quick', gap = quick ? 0.16 : 0.26;
  const add = (speech: Speech | null | undefined, role: Role, need: Item['need'], say: SayOptions = {}, wait?: number) => { if (speech && !out.some((x) => x.speech === speech)) out.push({ speech, role, need, say: { tail: gap, ...say }, wait }); };
  const turn = (whole = false) => {
    // The result needs a moment on screen before it is named. A real pause in the recording is used for it, never invented.
    const next = r.proof ? 0 : Math.max(0, 1.9 - (r.turn?.line.after ?? 0));
    add(r.turn, 'turn', 1, { tail: whole || !r.proof ? 3 : quick ? 0.62 : 0.8 }, next || undefined);
  };
  const told = (need: Item['need']) => { for (const s of r.told) if (s === r.turn && s !== r.proof) turn(shape === 'react'); else add(s, s === r.proof ? 'proof' : 'told', s === r.proof ? 1 : need); };
  const after = (need: Item['need']) => { for (const s of r.after) if (s !== r.punch) add(s, 'after', need); };
  if (length === 'loop') { if (r.proof && r.turn && r.proof !== r.turn) add(r.proof, 'proof', 1); else turn(); return finish(out, r.punch); }
  // Said wrong and put right: next to the page only the whole of it would be honest, and that takes longer than it is worth here.
  const count = r.count?.correction ? null : r.count;
  switch (shape) {
    case 'show': add(count, 'count', 2); told(1); break;
    case 'test': told(1); break;
    case 'punch': turn(); if (r.proof !== r.turn) add(r.proof, 'proof', 1); after(2); add(r.punch, 'punch', 1); break;
    case 'react': turn(true); add(r.proof, 'proof', 1); add(r.after[0], r.after[0] === r.punch ? 'punch' : 'after', 2); break;
    case 'product': told(1); add(r.punch, 'punch', 2); break;
    default: if (shape === 'person' || recipe.destination !== 'tiktok' || r.problem[1]?.leans) add(r.problem[1], 'problem', shape === 'person' || recipe.destination !== 'tiktok' ? 1 : 2); told(recipe.destination === 'tiktok' && shape === 'answer' ? 2 : 1); after(2); add(r.punch, 'punch', 1);
  }
  if (length !== 'long') return finish(out, r.punch);
  // With time to spare the whole account is told in the order it was given. A greeting would only come between two sentences
  // that belong together, and what can be counted on the page is said while it is still all there.
  const role = (s: Speech): Role => (s === r.count ? 'count' : s === r.proof ? 'proof' : s === r.turn ? 'turn' : r.told.includes(s) ? 'told' : s === r.punch ? 'punch' : r.after.includes(s) ? 'after' : 'problem');
  for (const s of b.speech) if (s !== r.problem[0] && !s.line.tags.has('greeting') && !s.line.tags.has('farewell') && !out.some((x) => x.speech === s)) out.push({ speech: s, role: role(s), need: 2, say: { tail: 0.5, whole: !!s.correction } });
  const place = (x: Item) => (x.role === 'count' && r.told[0] ? Math.min(x.speech.line.index, r.told[0].line.index - 0.5) : x.speech.line.index);
  out.sort((x, y) => place(x) - place(y));
  return finish(out, r.punch);
}
/** Shortest silence that still reads as a pause before a dry line. */
const BEAT_SEC = 0.7;
/** The pause before a dry line belongs to it and is seen on the face, and the silence after the last word is where it lands. */
function finish(list: Item[], punch: Speech | null): Item[] {
  list.forEach((x, i) => {
    const next = list[i + 1];
    if (!next) return;
    if (next.speech.line.index !== x.speech.line.index + 1) x.say.clear = 0.42;
    // The recorded silence right before the line, never the end of whatever happened to come before it in the cut.
    if (next.role === 'punch' && punch) { const own = punch.line.gap - 0.06, tail = Math.min(x.say.tail ?? 0.2, 0.3, Math.max(0.12, own - BEAT_SEC)); x.say.tail = tail; next.say.head = Math.min(1.2, Math.max(0.08, own - (next.speech.line.index === x.speech.line.index + 1 ? tail : Math.max(0, tail - 0.1)))); }
  });
  const last = list.at(-1);
  // Nobody states the result: then the wait that was recorded is kept, for the page to say it.
  if (last && last.role !== 'turn') last.say.tail = last.role === 'punch' || last.role === 'after' ? 1.2 : 0.8;
  return list;
}
/** A sentence that names nothing only stays where the one it leans on was just heard. On the page, the page says what "it" is. */
export function standing(list: Item[], /** The last sentence of the opening. */ before: Speech | undefined): Item[] {
  let last = before;
  return list.filter((x) => { const ok = !x.speech.leans || /^(?:told|turn|proof|count)$/.test(x.role) || (!!last && last.line.index === x.speech.line.index - 1) || x.need === 1; if (ok) last = x.speech; return ok; });
}

export function coverFor(shape: Shape, recipe: Recipe, wide: boolean): Cover {
  const reels = recipe.destination === 'reels', shorts = recipe.destination === 'shorts';
  // The page carries this one, and the person comes in for the outcome: a face is the fuller half of that picture.
  if (shape === 'product') return { run: 'page', last: 'both', answer: 'both', late: false, split: false, joined: reels, leads: true };
  if (shape === 'person') return { run: 'both', last: 'both', answer: 'both', late: true, split: true, joined: reels };
  if (shape === 'react') return { run: 'both', last: 'both', answer: 'both', late: false, split: false, joined: true };
  // Said and shown: the page is there from the first word of it.
  if (shape === 'show') return { run: 'both', last: 'both', answer: 'both', late: false, split: false, joined: reels || wide, leads: true };
  return { run: 'both', last: 'both', answer: 'both', late: false, split: !reels && !shorts, joined: reels || wide };
}

/** Where the picture changes, and to what. */
export interface Switch { at: number; kind: Kind; scene: Scene | null; item: number }
/** The first of two equal numbers in a row: "One. One weekend left" lands on the first. */
export function answerWord(s: Speech, cue: number): number { return cue > 0 && numberOf(s.tokens[cue]) !== null && numberOf(s.tokens[cue - 1]) === numberOf(s.tokens[cue]) ? cue - 1 : cue; }

export function switchesOf(b: Bond, items: Item[], heard: Heard[], cover: Cover, from: number): Switch[] {
  const out: Switch[] = [], up = () => out.at(-1)?.kind ?? 'face', put = (at: number, kind: Kind, scene: Scene | null, item: number) => out.push({ at: Math.max(from, at), kind, scene, item });
  heard.forEach((h, i) => {
    const { speech: s, role } = items[i], ms = matchesOf(b, s), time = (k: number) => h.at(k) ?? { t0: h.first, t1: h.said };
    if (role === 'problem' || role === 'after' || role === 'punch') { put(i ? h.from - h.lead : h.from, 'face', null, i); return; }
    if (role === 'count') { const c = s.correction; put(c ? time(c.to).t0 - 0.1 : i ? h.from - 0.1 : h.from, cover.run, 'start', i); return; }
    const run = ms.filter((m) => m.moment.kind === 'run' || m.moment.kind === 'drop'), step = ms.find((m) => m.moment.kind === 'last' || m.moment.kind === 'act'), end = ms.find((m) => m.moment.kind === 'answer'), on = up() !== 'face';
    if (run.length) {
      const cue = Math.min(...run.map((m) => m.cue)), late = run.find((m) => m.moment.kind === 'drop');
      // Told by the person, shown only for the part that has to be seen: from the start of the clause that says it.
      const clause = cover.late && late ? s.tokens.findLastIndex((w, k) => k < late.cue && /[,;:]$/.test(w)) + 1 : -1;
      put(on || cover.leads ? h.from - 0.08 : clause > 0 ? time(clause).t0 - 0.1 : time(cue).t0 - 0.14, cover.run, 'follow', i);
    }
    if (step) { const t = time(step.cue).t0; put(on ? h.from - 0.08 : cover.late ? Math.min(t - 0.5, t) : h.from - 0.12, cover.last, step.moment.steps.length > 1 ? 'follow' : 'last', i); }
    if (end) {
      const k = answerWord(s, end.cue), t = time(k).t0;
      // A cut after "and now the" would tear a short sentence in two.
      put(t - h.first < 1 ? h.first - 0.06 : t - 0.06, cover.answer, 'answer', i);
      const stop = s.tokens.findIndex((w, j) => j > end.cue && /^(?:for|to|in|at|so|and|because|of|with)$/.test(bare(w))), back = stop > 0 ? time(stop).t0 - 0.05 : h.said;
      if (cover.split && back - t > 1.1 && h.said - back > 0.55) put(back, 'face', null, i);
    }
  });
  // A picture nobody has time to see is not shown.
  for (let i = out.length - 2; i >= 0; i--) if (out[i + 1].at - out[i].at < 0.5) { if (out[i].kind === out[i + 1].kind || i === 0) out[i + 1].at = out[i].at; out.splice(i, 1); }
  return out.sort((x, y) => x.at - y.at);
}
/** Sentences that were set aside or put together, in words for the user. */
export function warningsOf(b: Bond, used: Speech[], /** This kind of cut would have counted what is on the page. */ wants: boolean): string[] {
  const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`, at = (s: Speech) => clock(s.line.t0), out: string[] = [], quote = (w: { text: string }[]) => `“${w.map((x) => x.text).join(' ')}”`;
  for (const t of troublesOf(b, 'contradicts')) out.push(`At ${at(t.speech)} the recording says “${t.speech.text}” ${b.site} now shows ${t.shown}, so CUT left that sentence out. Record it again, or use the recording on its own.`);
  for (const t of troublesOf(b, 'unshown')) out.push(`“${t.speech.text}” (${at(t.speech)}) was left out. ${t.why}`);
  for (const t of troublesOf(b, 'corrected')) {
    const said = `At ${at(t.speech)} the speaker says ${t.wrong} and then corrects it to ${t.right}.`, c = t.speech.correction!, w = t.speech.words;
    if (t.joined && used.includes(t.joined)) out.push(`${said} CUT took the mistake out and joined ${quote(w.slice(0, c.from))} (${clock(w[0].t0)}) and ${quote(w.slice(c.to))} (${clock(w[c.to].t0)}). Listen to that join before you post.`);
    else if (used.some((s) => s.line === t.speech.line)) out.push(`${said} The sentence is used whole, with the correction in it.`);
    else if (t.why && wants) out.push(`${said} ${t.why === 'close' ? 'The words are too close together to cut' : `Without the mistake it would no longer say what there are ${t.right.split(' ')[0]} of`}, so this cut leaves the sentence out.`);
  }
  for (const x of b.spellings) if (used.some((s) => s.words.some((w) => Math.abs(w.t0 - x.t) < 1e-3))) out.push(`The subtitles spell “${x.heard}” (${clock(x.t)}) the way the site does: “${x.site}”. Correct the transcript if that is wrong.`);
  return out;
}
