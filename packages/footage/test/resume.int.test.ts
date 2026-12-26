/** A study that was stopped anywhere goes on from there, and comes to the same result as one that ran through. Needs the speech models and a browser. */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeAll, expect, it } from 'vitest';
import type { Project } from '@cut/core';
import { findFaces, type FaceTrack } from '@cut/media';
import { analyzeFootage } from '../src/index.ts';
import { FOOTAGE, OUT, openBench } from './bench.ts';

const NAME = 'founder', root = join(OUT, 'resume');
let project: Project, from: string;
beforeAll(async () => {
  if (!existsSync(join(FOOTAGE, NAME))) await (await import(`../../../fixtures/footage/${NAME}.mjs`))[NAME](join(FOOTAGE, NAME));
  const b = await openBench(NAME); project = b.project; from = b.dir; rmSync(root, { recursive: true, force: true });
});
afterEach(() => { delete process.env.CUT_PARALLEL; });
/** A folder with the working copies and nothing that was studied. */
const fresh = (name: string): string => { const dir = join(root, name); mkdirSync(dir, { recursive: true }); cpSync(join(from, 'derived'), join(dir, 'derived'), { recursive: true, filter: (f) => !/(?:analysis|transcript)\.json$|unfinished/.test(f) }); return dir; };
const bare = (): Project => { const p = structuredClone(project); p.transcripts = {}; p.evidence = {}; for (const a of Object.values(p.assets)) { delete a.transcriptId; delete a.derived.analysis; } return p; };
/** Studies until `stop` says so. Returns what was announced, and the result when it got to the end. */
async function study(dir: string, stop: (label: string, share: number) => boolean = () => false) {
  const p = bare(), c = new AbortController(), said: string[] = [], shares: number[] = [];
  const r = await analyzeFootage({ assets: Object.values(p.assets), project: p, projectDir: dir, signal: c.signal, onProgress: (x) => { const l = (x.label ?? '').replace(/^.*?: /, ''); if (said.at(-1) !== l) said.push(l); shares.push(x.progress ?? 0); if (stop(l, x.progress ?? 0)) c.abort(); } }).catch((e) => { if (!c.signal.aborted) throw e; return null; });
  expect(shares.every((s, i) => !i || s >= shares[i - 1])).toBe(true);
  return { said, result: r && JSON.stringify({ words: r.transcripts.map((t) => t.words), speakers: r.transcripts.map((t) => t.speakers), found: Object.values(r.analyses).map(({ done: _, ...x }) => Object.fromEntries(Object.entries(x).sort())), evidence: r.evidence }) };
}
const id = () => Object.keys(project.assets)[0], file = (dir: string, n: string) => join(dir, 'derived', id(), n), keys = (dir: string) => readFileSync(file(dir, 'unfinished.jsonl'), 'utf8').trim().split('\n').slice(1).map((l) => (JSON.parse(l) as [string])[0]);

it('goes on after a stop at any stage, makes no piece twice, and ends the same', async () => {
  const whole = await study(fresh('whole')), dir = fresh('stopped');
  expect(whole.result).toBeTruthy(); expect(existsSync(file(join(root, 'whole'), 'unfinished.jsonl'))).toBe(false);
  let heard = 0; await study(dir, (l) => l === 'transcribing' && ++heard > 1);
  const first = keys(dir); expect(first.some((k) => k.startsWith('words:'))).toBe(true); expect(existsSync(file(dir, 'transcript.json'))).toBe(false);
  // Stopped a second time after the words were written down.
  const two = await study(dir, (l) => l === 'measuring the sound'); expect(two.result).toBeNull(); expect(existsSync(file(dir, 'transcript.json'))).toBe(true);
  const second = keys(dir); expect(second.slice(0, first.length)).toEqual(first); expect(new Set(second).size).toBe(second.length);
  // The transcript is already there, although the project has never heard of it.
  const three = await study(dir, (l) => l === 'watching for movement'); expect(three.said).not.toContain('transcribing'); expect(three.said).not.toContain('finding speech');
  const end = await study(dir); expect(end.said).not.toContain('measuring the sound'); expect(end.said).not.toContain('listening again to unclear words'); expect(end.result === whole.result).toBe(true);
  // Everything is known now.
  expect((await study(dir)).said).toEqual(['done']);
}, 600_000);
it('finds the same when it listens and watches at the same time', async () => {
  process.env.CUT_PARALLEL = '1';
  const both = await study(fresh('both')); expect(both.said).toEqual(expect.arrayContaining(['transcribing', 'watching for movement']));
  process.env.CUT_PARALLEL = '0';
  expect((await study(fresh('row'))).result === both.result).toBe(true);
}, 600_000);
it('sees the same faces at chosen moments as at even ones, asks for more, and keeps what it has', async () => {
  const film = join(from, Object.values(project.assets)[0].derived.proxy!), even = await findFaces(film, 12, { perSecond: 0.5 }), at = (t: FaceTrack, sec: number) => t.faces.find((f) => Math.abs(f.t - sec) < 0.021)?.faces;
  expect(even.skipped).toBeUndefined();
  const store = new Map<string, unknown>(), pieces = { get: <T,>(k: string) => store.get(k) as T | undefined, put: (k: string, v: unknown) => void store.set(k, v) }; let asked = 0;
  const some = await findFaces(film, 12, { perSecond: 0.5, times: [0, 4, 8], pieces, more: (t) => { asked++; return t.faces.length < 5 ? [2, 6] : []; } });
  expect(asked).toBe(2);
  for (const sec of [0, 2, 4, 6, 8]) { const a = at(even, sec)!, b = at(some, sec)!; expect(b.length, `${sec} s`).toBe(a.length); for (const [i, f] of a.entries()) for (const k of [0, 1, 2, 3] as const) expect(Math.abs(b[i].box[k] - f.box[k]), `${sec} s`).toBeLessThan(0.02); }
  const n = store.size; expect(n).toBe(2);
  // Another go starts with everything it had.
  expect(await findFaces(film, 12, { perSecond: 0.5, times: [0, 4, 8], pieces, more: (t) => (t.faces.length < 5 ? [2, 6] : []) })).toEqual(some); expect(store.size).toBe(n);
}, 120_000);
