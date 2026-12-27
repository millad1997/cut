/** A roster nobody has built and a person who talks about it: everything here is made up, so nothing in the source can know it. */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Evidence, Project, StudioContext } from '@cut/core';
import { findStories, materialOf } from '@cut/footage';
import { save } from '@cut/footage/shelf.ts';
import { analysis, asset, script } from '../../footage/test/helpers.ts';
import { choosing, context, VOLUNTEERS, withLast, type Choosing } from '../../website/test/studio-project.ts';

export type Script = [string, string, number?][];
export const TALK: Script = [
  ['a', "Hi, I'm Dara and I built Rotar.", 0.6],
  ['a', 'Last month four of us argued about one shift.', 0.6],
  ['a', 'It went on for nine days.', 0.3],
  ['a', "So now you just pick the volunteers who can help, and every shift that doesn't work disappears.", 0.6],
  ['a', 'There are seven shifts here, no wait five.', 0.5],
  ['a', 'Watch what happens when I add Ollie.', 0.6],
  ['a', 'One. One shift left for all four of us.', 1.4],
  ['a', 'We sent it to everybody.', 0.7],
  ['a', 'Ollie still has not said yes.', 1.1],
];
export const ONE = { ...VOLUNTEERS, site: 'Rota' } as Choosing;
export const NONE = { ...withLast([0, 3]), site: 'Rota' } as Choosing;

export async function invented(o: { site?: Choosing; talk?: Script; picture?: boolean } = {}): Promise<StudioContext> {
  const dir = mkdtempSync(join(tmpdir(), 'cut-combined-')), p: Project = choosing(o.site ?? ONE, dir), transcript = script('rec', o.talk ?? TALK), sec = transcript.words.at(-1)!.t1 + 1.5;
  const a = asset('rec', { transcriptId: 'tr_rec', ...(o.picture === false && { kind: 'audio', video: undefined }) });
  if (a.video) a.video.durationSec = sec;
  a.audio!.durationSec = sec;
  p.assets.rec = a; p.transcripts.tr_rec = transcript;
  // One face, a little left of the middle, for the whole recording.
  const path = Array.from({ length: Math.ceil(sec) }, (_, t) => ({ t, box: [0.4, 0.2, 0.12, 0.22] as [number, number, number, number] }));
  await save(dir, analysis('rec', { durationSec: sec, people: [{ id: 'p1', seen: 1, speaker: 'a', path }] }));
  const ctx = context(p, dir);
  for (const e of findStories(await materialOf(ctx)).evidence) p.evidence[e.id] = e as Evidence;
  return ctx;
}
