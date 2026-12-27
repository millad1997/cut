/** What past posts taught, where it may be used, and the one thing to try next. */
import { z } from 'zod';
import { newId, type Cut, type Project } from '@cut/core';
import { KIND_LABEL, proposeAlternate, rankChanges, type Alternate } from './alternates.ts';
import { comparePosts, MIN_VIEWERS, mismatches } from './compare.ts';
import type { DropReport } from './drops.ts';
import type { AlternateKind } from './explain.ts';
import type { Goal } from './goals.ts';
import { retentionAt } from './retention.ts';
import { secs } from './timeline.ts';
import { Prediction, snapshotFor, valueOf, type Bucket, type PostRecord, type RetentionCurve } from './types.ts';

export const Outcome = z.object({
  id: z.string(), projectId: z.string().nullable(), brand: z.string().nullable(),
  baseCutId: z.string().nullable(), cutId: z.string().nullable(), postIds: z.array(z.string()),
  kind: z.enum(['payoff-forward', 'tighten-setup', 'swap-opening', 'hold-result', 'remove-beat', 'other']),
  change: z.string(),
  /** What was predicted before anything was posted, kept so it cannot be reworded afterwards. */
  prediction: Prediction.nullable(),
  result: z.enum(['pending', 'held', 'reversed', 'inconclusive']), evidence: z.string(), at: z.string(),
});
export type Outcome = z.infer<typeof Outcome>;

export const Note = z.object({
  id: z.string(), text: z.string(), kind: Outcome.shape.kind.nullable(),
  /** project: only where it was learned. brand: any project with the same brand name. */
  scope: z.enum(['project', 'brand']), projectId: z.string().nullable(), brand: z.string().nullable(),
  status: z.enum(['hypothesis', 'supported', 'contradicted']),
  evidence: z.object({ text: z.string(), outcomeIds: z.array(z.string()), postIds: z.array(z.string()) }), createdAt: z.string(),
});
export type Note = z.infer<typeof Note>;
/** The user agreed to use one note somewhere it was not learned. */
export const Consent = z.object({ noteId: z.string(), projectId: z.string().nullable(), brand: z.string().nullable(), at: z.string() });
export type Consent = z.infer<typeof Consent>;
export interface Place { projectId: string | null; brand: string | null }

export class ConsentRequiredError extends Error {
  readonly noteId: string;
  constructor(question: string, noteId: string) { super(question); this.name = 'ConsentRequiredError'; this.noteId = noteId; }
}
const brandKey = (b: string | null) => b?.trim().toLowerCase() || null;
const learnedHere = (n: Note, at: Place): boolean => (n.projectId !== null && n.projectId === at.projectId) || (n.scope === 'brand' && brandKey(n.brand) !== null && brandKey(n.brand) === brandKey(at.brand));
const agreed = (n: Note, at: Place, consents: Consent[]) => consents.some((c) => c.noteId === n.id && ((c.projectId !== null && c.projectId === at.projectId) || (brandKey(c.brand) !== null && brandKey(c.brand) === brandKey(at.brand))));
export const consentQuestion = (n: Note, at: Place): string => `This was learned from ${n.brand ? `posts for ${n.brand}` : 'another project'}. ${at.brand && brandKey(at.brand) !== brandKey(n.brand) ? `${at.brand} is a different brand with a different audience, so it may not hold there. ` : 'It may not hold here. '}Use it anyway?`;

/** Notes that may be used here, and notes from elsewhere that need the user's agreement first. */
export function notesFor(notes: Note[], consents: Consent[], at: Place): { usable: Note[]; needConsent: { note: Note; question: string }[] } {
  const ok = (n: Note) => learnedHere(n, at) || agreed(n, at, consents);
  return { usable: notes.filter(ok), needConsent: notes.filter((n) => !ok(n)).map((note) => ({ note, question: consentQuestion(note, at) })) };
}
/** Call this before acting on a note. Throws until the user has agreed when it comes from an unrelated brand. */
export function assertMayApply(n: Note, consents: Consent[], at: Place): void {
  if (!learnedHere(n, at) && !agreed(n, at, consents)) throw new ConsentRequiredError(consentQuestion(n, at), n.id);
}

export interface Judgement { result: 'held' | 'reversed' | 'inconclusive'; difference: number | null; interval: [number, number] | null; why: string }
/** Checks a prediction against measured graphs for both versions. Anything missing or mismatched is inconclusive. */
export function judgePrediction(p: Prediction, original: PostRecord, alternate: PostRecord, bucket: Bucket = '7d'): Judgement {
  const maybe = (why: string, difference: number | null = null, interval: Judgement['interval'] = null): Judgement => ({ result: 'inconclusive', difference, interval, why });
  const off = mismatches(original, alternate, bucket);
  if (off.length) return maybe(`These posts are not like for like. ${off.join(' ')}`);
  const latest = (r: PostRecord) => [...r.curves].sort((a, b) => (b.takenAt ?? '').localeCompare(a.takenAt ?? ''))[0] as RetentionCurve | undefined;
  const a = latest(original), b = latest(alternate);
  if (!a || !b) return maybe(`${!a && !b ? 'Neither post has' : `The ${a ? 'new' : 'original'} version has no`}${!a && !b ? ' a' : ''} retention graph, and this prediction can only be checked with one for each.`);
  const x = retentionAt(a, p.before.sec), y = retentionAt(b, p.after.sec);
  if (x === null || y === null) return maybe('The graphs do not cover the moment the prediction is about.');
  const n1 = a.views ?? valueOf(snapshotFor(original, bucket), 'views'), n2 = b.views ?? valueOf(snapshotFor(alternate, bucket), 'views'), d = y - x;
  if (!n1 || !n2) return maybe('The number of views behind one of the graphs is not known, so CUT cannot say how much is chance.', d);
  if (Math.min(n1, n2) < MIN_VIEWERS) return maybe(`One version has only ${Math.min(n1, n2)} views. CUT waits for at least ${MIN_VIEWERS} on each.`, d);
  const v = (q: number, n: number) => { const c = Math.min(0.98, Math.max(0.02, q / 100)); return (c * (1 - c)) / n; }, half = 196 * Math.sqrt(v(x, n1) + v(y, n2)), interval: [number, number] = [d - half, d + half];
  const said = `${Math.round(y)}% against ${Math.round(x)}%, a gap of ${Math.round(d * 10) / 10} points`;
  if (Math.abs(d) < p.minimumDifference || (interval[0] <= 0 && interval[1] >= 0)) return maybe(`${said}. That is ${Math.abs(d) < p.minimumDifference ? `less than the ${p.minimumDifference} points needed` : 'within what chance could do with this many views'}.`, d, interval);
  return { result: d > 0 ? 'held' : 'reversed', difference: d, interval, why: `${said}, with ${n1.toLocaleString('en')} and ${n2.toLocaleString('en')} views. These were still two separate posts, so repeat it before relying on it.` };
}

/** Writes the prediction down before posting. */
export const planOutcome = (a: Alternate, base: Cut, project: Project, now = new Date().toISOString()): Outcome => ({
  id: newId('out'), projectId: project.id, brand: project.brand.name || null, baseCutId: base.id, cutId: a.cut.id, postIds: [], kind: a.change.kind, change: a.change.summary, prediction: a.prediction, result: 'pending', evidence: '', at: now,
});
/** Checks a planned outcome once both versions have been posted and measured. */
export function settleOutcome(o: Outcome, original: PostRecord, alternate: PostRecord, bucket: Bucket = '7d', now = new Date().toISOString()): Outcome {
  if (!o.prediction) throw new Error('No prediction was written down for this change, so there is nothing to check.');
  const j = judgePrediction(o.prediction, original, alternate, bucket);
  return { ...o, result: j.result, evidence: j.why, postIds: [original.post.id, alternate.post.id], at: now };
}

/** A note worth keeping from a settled result. Inconclusive results teach nothing, so they give null. */
export function noteFrom(o: Outcome): Note | null {
  if (o.result !== 'held' && o.result !== 'reversed') return null;
  const label = o.kind === 'other' ? o.change : KIND_LABEL[o.kind];
  return {
    id: newId('note'), kind: o.kind, scope: 'project', projectId: o.projectId, brand: o.brand, status: o.result === 'held' ? 'supported' : 'contradicted', createdAt: o.at,
    text: o.result === 'held' ? `${label} kept more people here. ${o.change}` : `${label} lost people here. ${o.change}`, evidence: { text: o.evidence, outcomeIds: [o.id], postIds: o.postIds },
  };
}

export interface Experiment {
  /** `collect` means the most useful next step is a measurement, not an edit. */
  kind: AlternateKind | 'collect'; title: string;
  /** measured: from this cut's own retention graph. compared: from posts like it. starting-point: nothing measured yet. */
  basis: 'measured' | 'compared' | 'starting-point';
  why: string[]; change: string; prediction: string | null; reverseIf: string; record: string[];
  /** The ready-made alternate, when the experiment is an edit. */
  alternate: Alternate | null;
  /** The measured drop it aims at. */
  dropId: string | null;
  /** Changes already settled for this cut, or that could not be made. */
  passedOver: { kind: AlternateKind; why: string }[];
}
export interface NextInput { project: Project; cut: Cut; record?: PostRecord | null; history?: PostRecord[]; report?: DropReport | null; curve?: RetentionCurve | null; outcomes?: Outcome[]; goal?: Goal; bucket?: Bucket; now?: string }

/** Exactly one recommendation, from the strongest evidence there is. */
export function nextExperiment(o: NextInput): Experiment {
  const { project, cut, record, report, curve } = o, goal = o.goal ?? project.brief.goal, passedOver: Experiment['passedOver'] = [];
  const settled = new Map((o.outcomes ?? []).filter((x) => (x.baseCutId === cut.id || x.cutId === cut.id) && (x.result === 'held' || x.result === 'reversed')).map((x) => [x.kind, x]));
  const watch = ['The retention graph for both versions', 'Views on each, at 24 hours and seven days', 'Whether each was organic or paid'];
  const attempt = (kinds: AlternateKind[], drop: DropReport['drops'][number] | null): Alternate | null => {
    for (const kind of kinds) {
      const done = settled.get(kind);
      if (done) { if (!passedOver.some((x) => x.kind === kind)) passedOver.push({ kind, why: `Already tried on this cut. The prediction ${done.result === 'held' ? 'held' : 'was reversed'}.` }); continue; }
      const r = proposeAlternate(project, cut, drop, { kind, curve, now: o.now });
      if (r.ok) return r;
      for (const s of r.skipped) if (!passedOver.some((x) => x.kind === s.kind)) passedOver.push(s);
    }
    return null;
  };
  const edit = (a: Alternate, basis: Experiment['basis'], why: string[], unless: string, dropId: string | null = null): Experiment => ({ dropId, kind: a.change.kind, title: KIND_LABEL[a.change.kind], basis, why, change: a.change.summary, prediction: a.prediction.text, reverseIf: `${unless} ${a.prediction.reverseIf}`, record: watch, alternate: a, passedOver });

  const drops = (report?.aligned ? report.drops : []).filter((d) => d.zone !== 'ending');
  for (const d of [...drops.filter((x) => x.confidence === 'clear'), ...drops.filter((x) => x.confidence === 'slight')]) {
    const a = attempt(rankChanges(project, cut, d), d);
    if (a) return edit(a, 'measured', [`${Math.round(d.lostPts)} points of the audience left between ${secs(d.fromSec)} and ${secs(d.toSec)}${d.timesUsual ? `, ${Math.round(d.timesUsual * 10) / 10} times this video’s usual rate` : ''}.`, ...(d.confidence === 'slight' ? ['The drop is slight, so treat this as a weak lead.'] : []), ...d.notes, a.change.why], `If another graph for this same edit shows no unusual drop near ${secs(d.fromSec)}, the reason for this change goes away.`, d.id);
  }
  if (record && o.history?.length) {
    const bucket = o.bucket ?? (['7d', '24h', 'early'] as const).find((b) => snapshotFor(record, b)) ?? '24h', c = comparePosts(record, o.history, { bucket, goal });
    const start = c.measures.find((m) => ['skip_rate', 'chose_to_view', 'swiped_away'].includes(m.id) && m.verdict !== 'inconclusive' && m.verdict === (m.better === 'higher' ? 'lower' : 'higher')), weak = c.goal?.measure && c.goal.measure.verdict === (c.goal.measure.better === 'higher' ? 'lower' : 'higher') ? c.goal.measure : null;
    const m = start ?? weak, a = m ? attempt(start ? ['swap-opening'] : ['hold-result', 'swap-opening'], null) : null;
    if (m && a) return edit(a, 'compared', [`${m.label} is worse than your ${m.reference.posts} comparable posts. ${m.why}`, 'There is no retention graph to say where in the video that happens.'], 'If a retention graph shows people leaving somewhere else in the video, follow that instead.');
  }
  const measured = Boolean(curve) || Boolean(record?.snapshots.some((s) => s.metrics.some((m) => m.value !== null)));
  if (!measured) {
    const a = attempt(['swap-opening'], null);
    if (a) return edit(a, 'starting-point', ['Nothing has been measured for this cut yet, so this is a sensible first test, not a finding.', 'The opening is the part everybody sees, so it needs the fewest views to learn from.'], 'If the first numbers show people staying through the opening and leaving later, test that later moment instead.');
  }
  return {
    kind: 'collect', title: 'Get the retention graph', basis: measured ? 'compared' : 'starting-point', change: 'No edit yet.', prediction: null, alternate: null, dropId: null, passedOver,
    why: [report && !report.aligned ? 'The graph and the timeline are different lengths, so CUT cannot say which moment a drop belongs to.' : curve ? 'Nobody left unusually fast at any point CUT could act on.' : 'There is no retention graph for this cut, so there is no way to tell where people leave.', 'A guess about which part to change would be no better than chance.'],
    reverseIf: 'As soon as a graph shows a clear drop, or a comparison with at least five similar posts shows a weak spot, CUT will recommend an edit instead.', record: watch,
  };
}
