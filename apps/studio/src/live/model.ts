/** What a person decides about a live moment, and what CUT works out from the frame. No React, so it is easy to test. */
import { framesToSec, type Project } from '@cut/core';
import { choicesOf, describeCheckpoint, LiveError } from '@cut/livekit/checkpoint.ts';
import type { CheckpointChoices, CheckpointData, Match } from '@cut/livekit/manifest.ts';
import type { LiveRequest } from '../api.ts';

export interface Moment {
  key: string; /** Set when it is on the timeline already. */ id?: string;
  frame: number; label?: string; clipId?: string;
  /** Only what the person changed. Everything else follows from the frame. */
  own: CheckpointChoices;
}
export type Described = { ok: true; data: CheckpointData; /** What the film itself would wait for, when it knows. */ goal: { selector: string; text?: string } | null } | { ok: false; message: string; hint?: string };

/** The same reading of the film that is used when the player is made, so nothing here can promise more than it does. */
export function describe(p: Project, sequenceId: string, m: Moment): Described {
  try {
    const { resume, ...rest } = m.own, natural = describeCheckpoint(p, sequenceId, m.frame, { ...rest, clipId: m.clipId });
    return { ok: true, data: { ...natural, resume: resume ?? natural.resume }, goal: natural.resume.when === 'state' ? { selector: natural.resume.selector, text: natural.resume.text } : null };
  } catch (e) {
    if (e instanceof LiveError) return { ok: false, message: e.message.replace(/^Frame \d+ is outside.*$/, 'This moment is outside the film.'), hint: e.hint };
    throw e;
  }
}
/** Moments that were placed before, ready to be changed. */
export const placedMoments = (p: Project, sequenceId: string): Moment[] => p.sequences[sequenceId].markers.filter((m) => m.kind === 'checkpoint').map((m) => { const { clipId, prelude: _p, ...own } = choicesOf(m.data); return { key: m.id, id: m.id, frame: m.frame, label: m.label, clipId, own }; });

export const requestFor = (sequenceId: string, moments: Moment[], publicDemo: string): LiveRequest => ({
  sequenceId, ...(publicDemo.trim() && { publicDemo: publicDemo.trim() }),
  checkpoints: moments.toSorted((a, b) => a.frame - b.frame).map((m) => ({ ...(m.id && { id: m.id }), frame: m.frame, ...(m.label && { label: m.label }), ...(m.clipId && { clipId: m.clipId }), ...m.own })),
});

export const isLocal = (address: string): boolean => { try { return /^(localhost|.+\.localhost|127(\.\d{1,3}){3}|0\.0\.0\.0|\[?::1\]?)$/i.test(new URL(address).hostname); } catch { return false; } };

/** The result of the comparison, in words that claim no more than was measured. */
export const VERDICT: Record<Match['verdict'], { label: string; tone: 'ok' | 'warn' | '' }> = {
  matched: { label: 'Matches the film', tone: 'ok' }, close: { label: 'Small differences', tone: 'warn' }, different: { label: 'Looks different', tone: 'warn' }, unchecked: { label: 'Not compared', tone: '' },
};
export const secondsOf = (p: Project, sequenceId: string, frame: number): number => framesToSec(frame, p.sequences[sequenceId].fps);
