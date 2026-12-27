import { create } from 'zustand';
import type { LearnedLook } from '@cut/reference/look.ts';
import { looksApi } from './api.ts';

interface LooksState {
  /** null = closed, 'new' = learning one, otherwise a look id; '' = whichever is newest. */
  open: string | null;
  show(what: string): void;
  close(): void;
  library: LearnedLook[] | null;
  loadLibrary(): Promise<void>;
}
export const useLooks = create<LooksState>((set) => ({
  open: null, show: (open) => set({ open }), close: () => set({ open: null }),
  library: null, async loadLibrary() { set({ library: await looksApi.library() }); },
}));
