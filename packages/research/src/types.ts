import type { Observation, Platform, Progress, ResearchSnapshot, Trend } from '@cut/core';
import type { Http } from './http.ts';
import type { BuiltQuery } from './query.ts';

export type Source = ResearchSnapshot['sources'][number];
export type Window = Trend['windows'][number];

export interface ProviderInfo {
  id: string; name: string; url: string;
  /** What it can and cannot tell you, in one sentence. */
  covers: string;
  /** Environment variable holding the user's own key. */
  needsKey: string | null;
  local: false;
  /** No open interface: the user exports or copies the data. */
  manual?: { platform: Platform; steps: string[] };
}
/** One measured series about one idea. Signals about the same idea are compared, never added together. */
export interface Signal {
  /** Signals with the same key describe the same thing. */
  key: string; name: string; idea: string; sourceId: string; platform: Observation['platform'];
  windows: Window[]; direction: Trend['direction']; growth: number | null; reason: string;
  popularity: string | null; creators: number | null; quality: number; observationIds: string[];
  /** A headline angle can suggest an opening. Interest in a subject cannot. */
  angle?: string;
}
export interface ProviderResult {
  status: Source['status']; note: string; retrievedAt: string | null; covers: string | null;
  /** The data reaches into the last seven days and was fetched for this run (or within the last day). */
  current: boolean;
  observations: Observation[]; signals: Signal[]; searches: ResearchSnapshot['searches']; limitations: string[];
}
export interface ProviderContext {
  query: BuiltQuery; http: Http; now: Date; cacheDir: string; signal: AbortSignal; onProgress: Progress;
  env: Record<string, string | undefined>;
  /** Replaced in tests so providers talk to a local server. */
  endpoint(id: string, fallback: string): string;
  /** Extra report pages the user added. */
  pages: string[];
}
export interface Provider extends ProviderInfo { run(ctx: ProviderContext): Promise<ProviderResult> }

export const nothing = (status: Source['status'], note: string): ProviderResult => ({ status, note, retrievedAt: null, covers: null, current: false, observations: [], signals: [], searches: [], limitations: [] });
