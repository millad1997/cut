/** Hand-built projects and records for these tests only. */
import { createProject, makeSequence, makeTrack, type AudioClip, type CaptionClip, type CaptureClip, type Clip, type Cut, type Project, type SequenceClip, type SynthClip, type TextClip, type VideoClip } from '@cut/core';
import { ageOf, makeMetric, type Post, type PostRecord, type RetentionCurve } from '../src/index.ts';

const T = { x: 540, y: 960, scale: 1, rotation: 0, anchor: [0.5, 0.5] as [number, number], opacity: 1 };
const V = { locked: false, enabled: true, transform: T, blend: 'normal' as const, effects: [] };
const A = { locked: false, enabled: true, gain: 0, pan: 0, fadeIn: 0, fadeOut: 0, fx: [] };
export const video = (id: string, start: number, duration: number, sourceIn: number, x: Partial<VideoClip> = {}): VideoClip => ({ ...structuredClone(V), id, kind: 'video', name: id, assetId: 'film', start, duration, sourceIn, speed: 1, box: [1080, 1920], fit: 'cover', ...x });
export const capture = (id: string, start: number, duration: number, s0: number, x: Partial<CaptureClip> = {}): CaptureClip => ({ ...structuredClone(V), id, kind: 'capture', name: id, captureId: 'page', start, duration, timeMap: [{ f: 0, s: s0 }, { f: duration, s: s0 + duration / 30 }], box: [1080, 1920], view: [200, 400, 390], pointer: { style: 'touch', color: '#fff', size: 1, travel: 12 }, device: 'none', radius: 0, highlights: [], ...x });
export const text = (id: string, start: number, duration: number, t: string, x: Partial<TextClip> = {}): TextClip => ({ ...structuredClone(V), id, kind: 'text', name: '', start, duration, text: t, style: { family: 'Inter', weight: 700, italic: false, size: 72, lineHeight: 1.1, tracking: 0, color: '#fff', align: 'center', uppercase: false }, maxWidth: 900, spans: [], role: 'body', ...x });
export const audio = (id: string, start: number, duration: number, sourceIn: number, x: Partial<AudioClip> = {}): AudioClip => ({ ...structuredClone(A), id, kind: 'audio', name: id, assetId: 'film', start, duration, sourceIn, speed: 1, bus: 'source', clean: false, channel: 'both', ...x });
export const bed = (start: number, duration: number): SynthClip => ({ ...structuredClone(A), id: 'bed', kind: 'synth', name: 'bed', start, duration, bus: 'music', generator: 'bed', params: {}, seed: 1, fadeOut: 20 });
/** A subtitle whose words are evenly spaced. */
export const cue = (id: string, start: number, duration: number, t: string): CaptionClip => { const w = t.split(' '), n = duration / w.length; return { id, kind: 'caption', name: '', start, duration, locked: false, enabled: true, text: t, words: w.map((x, i) => ({ text: x, f0: Math.round(i * n), f1: Math.round((i + 1) * n) })) }; };
const nested = (start: number, duration: number, sequenceId: string): SequenceClip => ({ ...structuredClone(V), id: 'opening', kind: 'sequence', name: 'opening', start, duration, sequenceId, sourceIn: 0, box: [1080, 1920] });

/**
 * 15 s at 30 fps. 0–2 opening (two variants), 2–5 still page with nothing said after 3.2 s, 5–8 second setup shot, 8–11 result, 11–15 tail.
 * Music runs throughout and a label spans the body.
 */
export function makeProject(): { project: Project; cut: Cut } {
  const p = createProject('Trip', { topic: 'group trips', goal: 'sends' }, 'prj_test');
  p.brand.name = 'Weekender';
  p.assets.film = { id: 'film', kind: 'video', name: 'film.mov', origin: 'import', file: { path: '/x/film.mov', scope: 'original', hash: 'h1' }, video: { width: 1080, height: 1920, rotation: 0, durationSec: 60, fps: 30, vfr: false, startSec: 0, hdr: false, alpha: false }, audio: { streams: 1, channels: 2, sampleRate: 48000, durationSec: 60, startSec: 0 }, derived: {}, offline: false, rights: { provenance: 'test', allowed: {} }, tags: [], testAsset: true, meta: {} };
  p.captures.page = { id: 'page', name: 'Date picker', url: 'http://localhost/', finalUrl: 'http://localhost/', pageTitle: '', capturedAt: '2026-12-01T00:00:00Z', viewport: { width: 390, height: 844, dpr: 3, mobile: true }, script: [], frames: [{ t: 0, file: 'a.png', hash: 'a' }, { t: 0.4, file: 'b.png', hash: 'b' }, { t: 9, file: 'c.png', hash: 'c' }], durationSec: 10, events: [{ t: 0.4, type: 'tap', label: 'Sam' }], anchors: [], layers: [], fingerprint: { text: '', dom: '', style: '', resources: [] }, status: 'ok', issues: [] };
  for (const [id, line] of [['openA', 'Six friends. Eight weekends.'], ['openB', 'One date works.']]) p.sequences[id] = makeSequence({ id, name: id, width: 1080, height: 1920, duration: 60, role: 'opening', tracks: [makeTrack('visual', 'V1', [video(`${id}v`, 0, 60, id === 'openA' ? 0 : 40)], { id: `${id}V` }), makeTrack('visual', 'T', [text(`${id}t`, 0, 60, line, { role: 'hook' })], { id: `${id}T` })] });
  p.sequences.main = makeSequence({ id: 'main', name: 'Trip · Reels', width: 1080, height: 1920, duration: 450, tracks: [
    makeTrack('visual', 'V1', [nested(0, 60, 'openA'), capture('pageStill', 60, 90, 0, { beat: 'setup' }), video('second', 150, 90, 10, { beat: 'context' }), video('result', 240, 90, 20, { beat: 'payoff', linkId: 'r' }), video('tail', 330, 120, 30, { beat: 'after' })], { id: 'V1' }),
    makeTrack('visual', 'Label', [text('label', 60, 390, 'Weekender')], { id: 'L' }),
    makeTrack('caption', 'English', [cue('c1', 64, 32, 'Everyone picks their free weekends.'), cue('c2', 152, 80, 'Then you wait for the last person.'), cue('c3', 246, 60, 'Only one date is left.'), cue('c4', 340, 90, 'So who is booking it?')], { id: 'C', lang: 'en' }),
    makeTrack('audio', 'Sound', [audio('resultSound', 240, 90, 20, { linkId: 'r', fadeOut: 3 }), audio('tailSound', 330, 120, 30)], { id: 'A1' }),
    makeTrack('audio', 'Music', [bed(0, 450)], { id: 'M' }),
  ] });
  p.sequences.main.openings = { handoff: 60, clipId: 'opening', active: 'a', variants: [{ id: 'a', label: 'The problem', hypothesis: 'Recognition holds people.', sequenceId: 'openA' }, { id: 'b', label: 'The answer first', hypothesis: 'Showing the answer first holds people.', sequenceId: 'openB' }] };
  p.sequences.main.markers = [{ id: 'm1', frame: 60, label: 'handoff', kind: 'handoff' }, { id: 'm2', frame: 260, label: 'date', kind: 'payoff' }];
  const cut: Cut = { id: 'cut1', ideaId: 'i', destination: 'reels', sequenceId: 'main', name: 'Trip', look: 'x', direction: { opening: '', shots: '', sound: '', text: '', ending: '', voice: 'captions' }, post: { caption: '', title: '', searchPhrases: [], hashtags: [] }, covers: [{ frame: 0, label: 'first' }, { frame: 270, label: 'date' }], testPlan: [], promise: { text: 'a date that works', paidAtFrame: 260 }, warnings: [], approved: true, createdAt: '2026-12-01T00:00:00Z' };
  p.cuts.push(cut);
  return { project: p, cut };
}
export const clips = (p: Project, id: string): Clip[] => p.sequences[id].tracks.flatMap((t) => t.clips);

/** A curve that loses `base` of its viewers per second, with extra losses of `pts` over given ranges. */
export function curve(drops: [from: number, to: number, share: number][] = [], o: { base?: number; dur?: number; step?: number; round?: boolean; views?: number | null } = {}): RetentionCurve {
  const { base = 0.03, dur = 15, step = 0.15, round = true, views = 20_000 } = o, points: RetentionCurve['points'] = [];
  for (let i = 0; i * step <= dur + 1e-9; i++) {
    const t = i * step;
    let v = 100 * Math.exp(-base * t);
    for (const [a, b, share] of drops) v *= 1 - share * Math.min(1, Math.max(0, (t - a) / (b - a)));
    points.push({ t: Math.round(t * 1000) / 1000, pct: round ? Math.round(v) : v });
  }
  return { id: 'cv', postId: null, takenAt: null, durationSec: dur, points, spacingSec: step, resolutionPct: round ? 1 : 0.001, views, source: 'test', asReportedName: 'Retention', notes: [] };
}

let n = 0;
export function record(o: Partial<Post> = {}, metrics: Record<string, number | null> = {}, hours: number | null = 24): PostRecord {
  const id = o.id ?? `p${n++}`, uploadedAt = o.uploadedAt ?? '2026-12-01T10:00:00.000Z';
  const post: Post = { id, platform: 'reels', url: null, externalId: null, title: null, projectId: 'prj_test', brand: null, cutId: null, creative: null, durationSec: 14, audience: null, sponsorship: 'organic', trial: false, uploadedAt, uploadedPrecision: 'time', createdAt: uploadedAt, ...o };
  const takenAt = hours === null ? null : new Date(Date.parse(uploadedAt) + hours * 3_600_000).toISOString(), a = ageOf(uploadedAt, 'time', takenAt, 'time');
  return { post, curves: [], snapshots: [{ id: `s${id}`, postId: id, takenAt, takenPrecision: 'time', hoursSincePosting: a.hours, bucket: a.bucket, metrics: Object.entries(metrics).map(([k, v]) => makeMetric(post.platform, k, v, { source: 'test', asReportedName: k })) }] };
}
