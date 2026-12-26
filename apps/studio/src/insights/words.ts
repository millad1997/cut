/** How numbers, platforms and dates are written on these pages. No React here, so it is easy to test. */
import type { Platform } from '@cut/core';
import { metricDef, OTHER } from '@cut/insights/metrics.ts';
import { BUCKETS, snapshotFor, type Bucket, type Post, type PostRecord, type RetentionCurve, type Unit } from '@cut/insights/types.ts';

export const PLATFORMS: { value: Platform; label: string }[] = [{ value: 'tiktok', label: 'TikTok' }, { value: 'reels', label: 'Reels' }, { value: 'shorts', label: 'Shorts' }];
export const platformName = (p: Platform): string => PLATFORMS.find((x) => x.value === p)!.label;
export const POINTS = ['early', '24h', '7d'] as const;
export const pointName: Record<Bucket, string> = { early: 'Early', '24h': '24 hours', '7d': '7 days', other: 'Another time' };
export const NOT_REPORTED = 'Not reported';

const plain = (n: number, digits: number) => n.toLocaleString('en', { maximumFractionDigits: digits });
export function amount(value: number, unit: Unit): string {
  if (unit === 'seconds') return value >= 3600 ? `${plain(value / 3600, 1)} hours` : value >= 120 ? `${plain(value / 60, 1)} min` : `${plain(value, 1)} s`;
  if (unit === 'percent') return `${plain(value, Math.abs(value) < 10 ? 2 : 1)}%`;
  return plain(value, 2);
}
export const share = (part: number, whole: number): string => amount((100 * part) / whole, 'percent');
/** "of views", from the name a metric gives its denominator. */
export function takenOver(platform: Platform, denominator: string | null): string | null {
  if (!denominator) return null;
  return metricDef(platform, denominator)?.label.toLowerCase() ?? denominator.replace(/_/g, ' ');
}
const COUNTED: Record<string, string> = { reach: 'people reached', views: 'views', engaged_views: 'engaged views', shown_in_feed: 'times shown in the feed' };
/** What a rate was divided by, as something you can count: "31 of 1,210 people reached". */
export const counted = (platform: Platform, name: string): string => COUNTED[name] ?? metricLabel(platform, name).toLowerCase();
export const metricLabel = (platform: Platform, name: string): string => metricDef(platform, name)?.label ?? sentence(name.replace(OTHER, '').replace(/_/g, ' '));
export const sentence = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export const postTitle = (p: Post, cutName?: string): string => p.title || cutName || (p.externalId ? `Post ${p.externalId}` : p.url ? p.url.replace(/^https?:\/\/(www\.)?/, '') : `Untitled ${platformName(p.platform)} post`);
export const paidWord: Record<Post['sponsorship'], string> = { organic: 'Organic', paid: 'Paid', unknown: 'Organic or paid not recorded' };

const zone = (o: Intl.DateTimeFormatOptions, iso: string) => new Date(iso).toLocaleString(undefined, o);
/** Shows a clock time only when one is known. */
export const when = (iso: string | null, precision: 'time' | 'day' | null): string => (!iso ? 'Date not recorded' : zone(precision === 'time' ? { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' } : { day: 'numeric', month: 'short', year: 'numeric' }, iso));
export const shortDay = (iso: string): string => zone({ day: 'numeric', month: 'short' }, iso);
export const dayAndTime = (iso: string): string => zone({ weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }, iso);
export function hoursOld(h: number | null): string {
  if (h === null) return 'Age not known';
  return h < 1 ? 'Under an hour old' : h < 48 ? `${Math.round(h)} ${Math.round(h) === 1 ? 'hour' : 'hours'} old` : `${Math.round(h / 24)} days old`;
}
/** What the check behind a one-change alternate proves, no more: it reads both timelines, frame by frame. It does not look at pictures. */
export function sameFrames(v: { framesCompared: number; framesChanged: number; framesRemoved: number }): string {
  const n = (x: number) => x.toLocaleString('en'), is = (x: number) => (x === 1 ? 'is' : 'are');
  if (!v.framesChanged && !v.framesRemoved) return `CUT checked the timeline frame by frame. All ${n(v.framesCompared)} frames are also in the original, and only their order is different.`;
  // As many changed as missing means the length is the same and those frames simply look or sound different.
  if (v.framesChanged === v.framesRemoved) return `CUT checked the timeline frame by frame. ${n(v.framesCompared)} frames are the same as in the original and ${n(v.framesChanged)} ${v.framesChanged === 1 ? 'differs' : 'differ'}.`;
  const rest = [v.framesChanged && `${n(v.framesChanged)} ${is(v.framesChanged)} new or changed`, v.framesRemoved && `${n(v.framesRemoved)} of the original ${is(v.framesRemoved)} gone`].filter(Boolean).join(' and ');
  return `CUT checked the timeline frame by frame. ${n(v.framesCompared)} frames are the same as in the original, ${rest}.`;
}
/** Value for <input type="datetime-local"> in this computer's zone. */
export function localInput(d: Date): string { return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); }

/** The furthest review point this post has numbers for. */
export const latestPoint = (r: PostRecord): Bucket | null => [...POINTS].reverse().find((b) => snapshotFor(r, b)) ?? (r.snapshots.length ? 'other' : null);
export const curveName = (c: RetentionCurve): string => [c.takenAt ? `read ${shortDay(c.takenAt)}` : 'reading date not recorded', c.views === null ? 'number of views not recorded' : `${plain(c.views, 0)} views`].join(', ');
export const windowOf = (b: Exclude<Bucket, 'other'>): string => (b === 'early' ? 'Within the first 12 hours' : b === '24h' ? `Between ${BUCKETS['24h'].from} and ${BUCKETS['24h'].to} hours` : `Between days ${BUCKETS['7d'].from / 24} and ${BUCKETS['7d'].to / 24}`);
/** 3.4 s, 12 s, 1:04. */
export const at = (sec: number): string => (sec >= 60 ? `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}` : `${plain(Math.round(sec * 10) / 10, 1)} s`);
