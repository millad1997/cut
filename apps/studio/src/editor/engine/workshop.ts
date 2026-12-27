/** The page's side of worker.ts: asks once per distinct question and keeps the answers. */
import type { Pcm } from '@cut/audio';
import type { Project, SynthClip } from '@cut/core';
import { url } from '../../api.ts';
import type { Answer, Ask, BusLevels } from './worker.ts';
import type { Peaks } from './pictures.ts';

type Question = Ask extends infer A ? (A extends { id: number } ? Omit<A, 'id'> : never) : never;
let worker: Worker | null = null, next = 1;
const waiting = new Map<number, { ok(a: Extract<Answer, { ok: true }>): void; no(e: Error): void }>();
function ask(q: Question): Promise<Extract<Answer, { ok: true }>> {
  if (!worker) {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (m: MessageEvent<Answer>) => { const w = waiting.get(m.data.id); waiting.delete(m.data.id); if (m.data.ok) w?.ok(m.data); else w?.no(new Error(m.data.message)); };
    worker.onerror = () => { for (const w of waiting.values()) w.no(new Error('The sound worker stopped.')); waiting.clear(); worker = null; };
  }
  const id = next++;
  return new Promise((ok, no) => { waiting.set(id, { ok, no }); worker!.postMessage({ ...q, id } as Ask); });
}
export function closeWorkshop(): void { worker?.terminate(); worker = null; waiting.clear(); envelopes.clear(); mixes.clear(); }

const envelopes = new Map<string, Peaks | 'busy' | 'failed'>();
/** Shape of a generated sound. Null until it is known; `changed` is called when it is. */
export function envelope(c: Pick<SynthClip, 'generator' | 'params' | 'seed'>, seconds: number, changed: () => void): Peaks | null {
  const key = JSON.stringify([c.generator, c.params, c.seed, Math.round(seconds * 100)]), hit = envelopes.get(key);
  if (hit) { if (typeof hit === 'object') { envelopes.delete(key); envelopes.set(key, hit); return hit; } return null; }
  envelopes.set(key, 'busy');
  if (envelopes.size > 400) envelopes.delete(envelopes.keys().next().value!);
  ask({ type: 'envelope', generator: c.generator, params: { ...c.params }, seed: c.seed, seconds }).then((a) => { envelopes.set(key, a.envelope!); changed(); }, () => { envelopes.set(key, 'failed'); });
  return null;
}
/** Only what the mixer reads is sent; captures and transcripts can be large. */
const lean = (p: Project) => ({
  project: { id: p.id, seed: p.seed, assets: p.assets, sequences: p.sequences } as Project,
  files: Object.fromEntries(Object.values(p.assets).map((a) => [a.id, { audio: a.derived.audio && url.file(p.id, a.derived.audio), clean: a.derived.audioClean && url.file(p.id, a.derived.audioClean) }])),
});
export async function busLevels(p: Project, seqId: string, range: [number, number]): Promise<BusLevels> { return (await ask({ type: 'levels', ...lean(p), seqId, range })).levels!; }

/** The last few mixes, so going back and forth between two openings is instant. */
const mixes = new Map<string, Promise<Pcm>>();
/** The finished sound of a timeline that is not saved, made with the exporter's own mixer. `key` identifies its content. */
export function mixOf(p: Project, seqId: string, key: string): Promise<Pcm> {
  const known = mixes.get(key);
  if (known) return known;
  const made = ask({ type: 'mix', ...lean(p), seqId }).then((a) => a.mix!);
  mixes.set(key, made);
  if (mixes.size > 4) mixes.delete(mixes.keys().next().value!);
  made.catch(() => mixes.delete(key));
  return made;
}
