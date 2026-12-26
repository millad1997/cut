import { create } from 'zustand';
import { ApiFailure } from '../api.ts';

export type Tone = 'info' | 'ok' | 'warn' | 'error';
export interface Toast { id: number; message: string; tone: Tone; detail?: string; action?: { label: string; run(): void }; ms: number }
interface UiState {
  toasts: Toast[];
  dismiss(id: number): void;
  setupOpen: boolean;
  setSetupOpen(open: boolean): void;
}

let next = 1;
export const useUi = create<UiState>((set) => ({
  toasts: [],
  dismiss(id) {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },
  setupOpen: false,
  setSetupOpen: (setupOpen) => set({ setupOpen }),
}));

/** Shows a short message at the bottom of the window. Errors stay longer; pass `ms: 0` to keep one until dismissed. */
export function toast(message: string, tone: Tone = 'info', o: { detail?: string; action?: Toast['action']; ms?: number } = {}): number {
  const id = next++;
  const same = useUi.getState().toasts.find((t) => t.message === message && t.tone === tone && !o.action);
  if (same) useUi.setState((s) => ({ toasts: s.toasts.filter((t) => t !== same) }));
  useUi.setState((s) => ({ toasts: [...s.toasts.slice(-3), { id, message, tone, ms: o.ms ?? (tone === 'error' ? 9000 : tone === 'warn' ? 7000 : 4000), ...o } as Toast] }));
  return id;
}

/** Turns anything thrown into a readable toast. Aborts are the user's own doing and stay quiet. */
export function toastError(e: unknown, doing?: string): void {
  if (e instanceof DOMException && e.name === 'AbortError') return;
  const message = e instanceof Error ? e.message : String(e);
  toast(doing ? `${doing} ${message}` : message, 'error', { detail: e instanceof ApiFailure ? e.hint : undefined });
}
