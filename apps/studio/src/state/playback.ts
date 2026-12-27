import { PLATFORMS, type Platform } from '@cut/core';
import { create } from 'zustand';

/** How far each app's own interface reaches into the picture, in pixels of a 1080×1920 video. */
export interface Insets { top: number; right: number; bottom: number }
const GUIDES = 'cut.guides', INSETS = 'cut.guides.insets';
const published = (p: Platform): Insets => { const { top, right, bottom } = PLATFORMS[p].safe; return { top, right, bottom }; };
const saved = (): Partial<Record<Platform, Insets>> => { try { return JSON.parse(localStorage.getItem(INSETS) ?? '{}'); } catch { return {}; } };

interface Playback {
  /** The one player that is audible. */
  sounding: string | null; setSounding(id: string | null): void;
  guides: boolean; setGuides(on: boolean): void;
  /** Only what the user changed; the rest follows the platform profile. */
  insets: Partial<Record<Platform, Insets>>; setInsets(p: Platform, change: Partial<Insets> | null): void;
}
/** Shared by every player: one sound at a time, and one setting for the app overlays. */
export const usePlayback = create<Playback>((set, get) => ({
  sounding: null,
  setSounding: (sounding) => set({ sounding }),
  guides: localStorage.getItem(GUIDES) === '1',
  setGuides: (guides) => { localStorage.setItem(GUIDES, guides ? '1' : '0'); set({ guides }); },
  insets: saved(),
  setInsets: (p, change) => {
    const { [p]: mine, ...others } = get().insets;
    const insets = change ? { ...others, [p]: { ...published(p), ...mine, ...change } } : others;
    localStorage.setItem(INSETS, JSON.stringify(insets));
    set({ insets });
  },
}));
export const useInsets = (p: Platform): Insets => usePlayback((s) => s.insets[p]) ?? published(p);
