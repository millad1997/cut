/** Who spoke when. Long recordings are processed in blocks, and voices are then matched across blocks. */
import type { Transcript, Word } from '@cut/core';
import { listener } from '../engine/listen.ts';
import type { DiarizeReply } from '../engine/protocol.ts';
import { requireModel } from '../models/install.ts';
import { piece, type Pieces } from './pieces.ts';

export interface Turn { t0: number; t1: number; speaker: string }
/** Clustering cost grows with the square of the length, so a block is kept to a few minutes. */
const BLOCK = 240;
/** Cosine similarity of two voice prints. The same person across blocks scores about 0.8, different people under 0.5. */
const SAME = 0.62, SAME_WITHIN_BLOCK = 0.78;

export async function findTurns(wav: string, seconds: number, o: { pieces?: Pieces; beside?: boolean; signal?: AbortSignal; onProgress?(done: number): void }): Promise<Turn[]> {
  ['diar-pyannote', 'spk-titanet'].forEach(requireModel);
  // A short last block would hold too little of each voice, so blocks share the length evenly.
  const n = Math.max(1, Math.round(seconds / BLOCK)), size = seconds / n, blocks: { from: number; r: DiarizeReply }[] = [];
  for (let i = 0; i < n; i++) {
    blocks.push({ from: i * size, r: await piece(o.pieces, `turns:${i}/${n}`, () => listener(o.beside).call<DiarizeReply>('diarize', { wav, from: i * size, to: (i + 1) * size }, o.signal)) });
    o.onProgress?.((i + 1) / n);
  }
  return matchVoices(blocks);
}

/** Average-linkage clustering of the voices found in each block. */
export function matchVoices(blocks: { from: number; r: DiarizeReply }[]): Turn[] {
  const heard = blocks.flatMap(({ r }, block) => Object.entries(r.voices).map(([id, v]) => ({ block, id: Number(id), v: unit(v), seconds: total(r, Number(id)) })));
  let groups = heard.map((h) => [h]);
  for (;;) {
    let best = -1, pair: [number, number] | null = null;
    for (let a = 0; a < groups.length; a++) for (let b = a + 1; b < groups.length; b++) {
      const together = groups[a].some((x) => groups[b].some((y) => y.block === x.block));
      const s = similarity(groups[a], groups[b]) - (together ? SAME_WITHIN_BLOCK - SAME : 0);
      if (s > best) { best = s; pair = [a, b]; }
    }
    if (!pair || best < SAME) break;
    const [a, b] = pair;
    groups = [...groups.filter((_, i) => i !== a && i !== b), [...groups[a], ...groups[b]]];
  }
  const owner = new Map(groups.flatMap((g, i) => g.map((h) => [`${h.block}/${h.id}`, i] as const)));
  const turns = blocks.flatMap(({ from, r }, block) => r.segments.map((s) => ({ t0: from + s.t0, t1: from + s.t1, group: owner.get(`${block}/${s.speaker}`) })))
    .filter((t): t is { t0: number; t1: number; group: number } => t.group !== undefined).sort((a, b) => a.t0 - b.t0);
  // Numbered in order of appearance.
  const order = [...new Set(turns.map((t) => t.group))];
  return turns.map((t) => ({ t0: t.t0, t1: t.t1, speaker: `s${order.indexOf(t.group) + 1}` }));
}

const total = (r: DiarizeReply, id: number): number => r.segments.reduce((n, s) => n + (s.speaker === id ? s.t1 - s.t0 : 0), 0);
const unit = (v: number[]): number[] => { const m = Math.hypot(...v) || 1; return v.map((x) => x / m); };
type Voice = { v: number[]; seconds: number; block: number };
function similarity(a: Voice[], b: Voice[]): number {
  let s = 0, w = 0;
  for (const x of a) for (const y of b) { const k = Math.min(30, x.seconds) * Math.min(30, y.seconds); s += k * x.v.reduce((n, xi, i) => n + xi * y.v[i], 0); w += k; }
  return w ? s / w : 0;
}

/** Gives each word the speaker who overlaps it most; a word outside every turn takes the nearest one. */
export function assignSpeakers(words: Word[], turns: Turn[]): Word[] {
  if (!turns.length) return words;
  const picked = words.map((w) => {
    const sums = new Map<string, number>();
    let near = turns[0], away = Infinity;
    for (const t of turns) {
      const over = Math.min(w.t1, t.t1) - Math.max(w.t0, t.t0);
      if (over > 0) sums.set(t.speaker, (sums.get(t.speaker) ?? 0) + over);
      if (-over < away) { away = -over; near = t; }
    }
    return [...sums].sort((a, b) => b[1] - a[1])[0]?.[0] ?? near.speaker;
  });
  // Turn edges are only accurate to a fraction of a second. A lone word that differs from both neighbours inside one
  // unbroken phrase is an edge error, not an interjection.
  for (let i = 1; i < words.length - 1; i++) {
    const [p, w, n] = [words[i - 1], words[i], words[i + 1]];
    if (picked[i] !== picked[i - 1] && picked[i - 1] === picked[i + 1] && w.t0 - p.t1 < 0.15 && n.t0 - w.t1 < 0.15 && !/[.!?]$/.test(p.text)) picked[i] = picked[i - 1];
  }
  for (let i = 1; i < words.length; i++) {
    if (picked[i] === picked[i - 1]) continue;
    // A change just before a sentence end or just after its start belongs at the sentence boundary.
    if (/[.!?]$/.test(words[i].text) && !/[.!?]$/.test(words[i - 1].text) && words[i].t0 - words[i - 1].t1 < 0.15 && words[i + 1] && words[i + 1].t0 - words[i].t1 > 0.05) picked[i] = picked[i - 1];
    else if (i >= 2 && /[.!?]$/.test(words[i - 2].text) && !/[.!?]$/.test(words[i - 1].text) && words[i].t0 - words[i - 1].t1 < 0.1 && picked[i - 1] === picked[i - 2]) picked[i - 1] = picked[i];
  }
  return words.map((w, i) => ({ ...w, speaker: picked[i] }));
}

export function speakerLabels(words: Word[]): Transcript['speakers'] {
  const ids = [...new Set(words.flatMap((w) => (w.speaker ? [w.speaker] : [])))].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  return Object.fromEntries(ids.map((id) => [id, { label: `Speaker ${id.slice(1)}` }]));
}
