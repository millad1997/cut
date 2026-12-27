/** What the local server and the studio say to each other about posts. Types only. */
import type { Cut, Project } from '@cut/core';
import type { Alternate } from './alternates.ts';
import type { Goal } from './goals.ts';
import type { Consent, Note, Outcome } from './playbook.ts';
import type { PostRecord } from './types.ts';
import type { Backup } from './store.ts';

/** The cut a post belongs to, by name. `gone` says why it cannot be opened. */
export interface CutLink { projectId: string; projectName: string; brand: string; cutId: string; cutName: string; sequenceId: string; gone?: string }
export interface InsightsState {
  records: PostRecord[]; links: Record<string, CutLink>;
  /** Names of the projects that posts, experiments and lessons came from. Deleted ones are left out. */
  projects: Record<string, string>;
  /** Without those whose alternate was undone before anything came of it. */
  outcomes: Outcome[]; notes: Note[]; consents: Consent[]; imports: Backup['imports'];
  /** Used wherever no project sets one. */
  goal: Goal;
  /** Where all of this is kept. */
  file: string;
}
/** The edit a post actually used. */
export interface PostedEdit {
  project: Project; cut: Cut;
  /** The cut in the project is still exactly what was posted. */
  current: boolean;
}
/** Loudness of the finished mix, one value every 100 ms, each covering 400 ms. -70 is silence. */
export interface Levels { stepSec: number; windowSec: number; lufs: number[]; overall: number }
export interface AlternateMade {
  cut: Cut; outcomeId: string; rev: number;
  change: Alternate['change']; prediction: Alternate['prediction']; verified: Alternate['verified']; skipped: Alternate['skipped'];
}
/** Which edit was posted. */
export type PostedFrom = { from: 'now'; variantId?: string } | { from: 'version'; id: string; variantId?: string } | { from: 'export'; id: string };
