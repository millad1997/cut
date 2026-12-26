/**
 * Somebody's own clips that show what is being talked about. CUT cannot tell bread from a boat in a picture, but people name their clips:
 * "sourdough-oven.mp4" is shown where somebody says "oven". The match is only ever as good as the name, and the cut says so.
 */
import { basename, extname } from 'node:path';
import type { Evidence } from '@cut/core';
import { stems } from './lines.ts';
import { evidence, plain, type Reel } from './material.ts';
import type { Beat, Insert } from './stories.ts';

type Keep = (e: Evidence) => string;
/** What cameras, phones and editors put into names. */
const NO_NAME = /^(?:img|dsc[a-z]?|mvi|gopr|gp|gx|gh|vid|video|pxl|mov|dji|cam(?:era)?|clip|clips|footage|b|a|c|roll|broll|aroll|final|take|shot|edit|edited|copy|new|old|export|raw|hd|uhd|fhd|portrait|landscape|vertical|horizontal|scene|part|version|screen|recording|untitled|whatsapp|image|picture|photo|at|on|in|of|the|and|with|my|our|closeup|close|up|wide|slow|motion|slowmo|timelapse)$/;
/** The words of a name that say what is on the clip. */
export function namedFor(r: Pick<Reel, 'asset'>): Set<string> {
  const name = basename(r.asset.name || r.asset.file.path), bare = name.slice(0, name.length - extname(name).length).replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2');
  return stems([...bare.split(/[^\p{L}]+/u), ...r.asset.tags.flatMap((t) => t.split(/[^\p{L}]+/u))].filter((w) => w.length > 2 && !NO_NAME.test(w.toLowerCase())).join(' '));
}

const LONGEST = 2.6, LEAST = 1.2;
export function brollFor(r: Reel, beats: Beat[], all: Reel[], keep: Keep): Insert[] {
  const out: Insert[] = [];
  for (const c of all) {
    // Somebody talking on it, or a nearer view of the same work, is not an illustration.
    const len = c.analysis.durationSec;
    if (c === r || !c.asset.video || c.lines.length || c.analysis.closeup?.of === r.asset.id || len < LEAST + 0.2) continue;
    const names = namedFor(c);
    if (!names.size) continue;
    const found: { hits: number; t: number; word: string }[] = [];
    // The ending is seen on whoever says it, and so is what somebody only reacts with.
    for (const b of beats) if (b.kind === 'say' && b.role !== 'payoff' && b.role !== 'button' && b.role !== 'reaction' && !b.skip) for (const l of b.lines) {
      const said = (r.transcript?.words ?? []).slice(l.w0, l.w1).filter((w) => [...stems(w.text)].some((s) => names.has(s))), hits = new Set(said.flatMap((w) => [...stems(w.text)])).size;
      if (hits) found.push({ hits, t: said[0].t0, word: plain(said[0].text).replace(/[^\p{L}\p{N}'’ -]/gu, '') });
    }
    // The sentence that says most of the name, and where another clip is already shown, the next best one.
    const best = found.sort((a, b) => b.hits - a.hits || a.t - b.t).find((f) => out.every((x) => Math.abs(x.says!.t - f.t) >= LONGEST + 1));
    if (!best) continue;
    const moves = c.analysis.motion[0], a = Math.min(moves ? Math.max(0, moves.from - 0.3) : len * 0.1, len - LEAST - 0.1), z = Math.min(len - 0.05, a + LONGEST);
    const id = keep(evidence(c.asset, { kind: 'visual', claim: `“${c.asset.name}” goes with “${best.word}”, going by its name. What it shows was not checked.`, basis: 'attributed', roles: ['turn'], t0: a, t1: z, strength: 0.4, context: [{ assetId: r.asset.id, t0: best.t, t1: best.t + 0.5 }] }));
    out.push({ assetId: c.asset.id, still: null, change: [a, z], after: null, evidenceId: id, of: { assetId: r.asset.id, t0: best.t, t1: best.t + (z - a) }, says: { word: best.word, t: best.t } });
  }
  return out.sort((a, b) => a.says!.t - b.says!.t);
}
