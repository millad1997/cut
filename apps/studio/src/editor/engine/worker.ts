/** Sound arithmetic that would make the interface stutter: envelopes of generated sounds, and what each bus carries. */
import type { Project, SynthClip } from '@cut/core';
import { mixSequence, peaks, synth, type Pcm, type PcmSource } from '@cut/audio';

export type Ask =
  | { id: number; type: 'envelope'; generator: SynthClip['generator']; params: SynthClip['params']; seed: number; seconds: number }
  | { id: number; type: 'levels'; project: Project; seqId: string; range: [number, number]; files: Record<string, { audio?: string; clean?: string }> }
  | { id: number; type: 'mix'; project: Project; seqId: string; files: Record<string, { audio?: string; clean?: string }> };
export interface BusLevels { perSecond: number; buses: Record<string, Float32Array>; warnings: string[] }
export type Answer = { id: number; ok: true; envelope?: { perSecond: number; min: Float32Array; max: Float32Array }; levels?: BusLevels; mix?: Pcm } | { id: number; ok: false; message: string };

const RATE = 48000;
interface Layout { start: number; bytes: number; channels: number; bits: number }
const layouts = new Map<string, Promise<Layout>>();
async function layoutOf(address: string): Promise<Layout> {
  const r = await fetch(address, { headers: { range: 'bytes=0-4095' } });
  if (!r.ok) throw new Error('The sound of a recording could not be read.');
  const b = await r.arrayBuffer(), v = new DataView(b), total = Number(r.headers.get('content-range')?.split('/')[1] ?? b.byteLength);
  let at = 12, channels = 2, bits = 16;
  while (at + 8 <= b.byteLength) {
    const id = String.fromCharCode(...new Uint8Array(b, at, 4)), size = v.getUint32(at + 4, true);
    if (id === 'fmt ') { channels = v.getUint16(at + 10, true); bits = v.getUint16(at + 22, true); }
    if (id === 'data') return { start: at + 8, bytes: Math.min(size === 0 || size === 0xffffffff ? Infinity : size, total - at - 8), channels, bits };
    at += 8 + size + (size & 1);
  }
  throw new Error('The working copy of a recording’s sound is damaged.');
}
function sourceOf(files: Record<string, { audio?: string; clean?: string }>): PcmSource {
  return { async read(assetId, o): Promise<Pcm> {
    const a = Math.round(o.from * RATE), n = Math.max(0, Math.round(o.to * RATE) - a), out: Pcm = { sampleRate: RATE, channels: [new Float32Array(n), new Float32Array(n)] };
    const f = files[assetId], address = (o.clean && f?.clean) || f?.audio;
    if (!address) return out;
    if (!layouts.has(address)) layouts.set(address, layoutOf(address));
    const l = await layouts.get(address)!, frame = l.channels * (l.bits / 8), have = Math.floor(l.bytes / frame), from = Math.max(0, a), to = Math.min(have, a + n);
    if (l.bits !== 16 || to <= from) return out;
    const r = await fetch(address, { headers: { range: `bytes=${l.start + from * frame}-${l.start + to * frame - 1}` } });
    if (!r.ok) throw new Error('The sound of a recording could not be read.');
    const s = new Int16Array(await r.arrayBuffer());
    for (let c = 0; c < 2; c++) { const x = out.channels[c], src = Math.min(c, l.channels - 1); for (let i = 0; i < to - from; i++) x[from - a + i] = s[i * l.channels + src] / 32768; }
    return out;
  } };
}

self.onmessage = async (m: MessageEvent<Ask>) => {
  const q = m.data;
  const reply = (a: Answer, move: Transferable[] = []) => (self as unknown as Worker).postMessage(a, move);
  try {
    if (q.type === 'envelope') {
      const perSecond = q.seconds > 20 ? 50 : 200, p = peaks(synth(q.generator, q.params, q.seed, q.seconds), perSecond), min = Float32Array.from(p.min), max = Float32Array.from(p.max);
      reply({ id: q.id, ok: true, envelope: { perSecond, min, max } }, [min.buffer, max.buffer]);
      return;
    }
    if (q.type === 'mix') {
      const { master } = await mixSequence(q.project, q.seqId, sourceOf(q.files), { music: 'full' });
      reply({ id: q.id, ok: true, mix: master }, master.channels.map((c) => c.buffer));
      return;
    }
    // Gain 0 leaves the buses as they are before the master is brought to its target loudness.
    const mix = await mixSequence(q.project, q.seqId, sourceOf(q.files), { music: 'full', stems: true, range: q.range, gainDb: 0 }), perSecond = 60, buses: Record<string, Float32Array> = {};
    for (const [id, pcm] of Object.entries(mix.stems)) { const p = peaks(pcm, perSecond); buses[id] = Float32Array.from(p.max, (v, i) => Math.max(v, -p.min[i])); }
    reply({ id: q.id, ok: true, levels: { perSecond, buses, warnings: mix.warnings } });
  } catch (e) { reply({ id: q.id, ok: false, message: (e as Error).message }); }
};
