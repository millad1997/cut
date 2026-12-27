import type { ServerEvent } from '@cut/core';
import { create } from 'zustand';
import { api } from '../api.ts';

export type Connection = 'connecting' | 'live' | 'offline';
/** `epoch` counts reconnections, so anything that failed while the server was away knows when to try again. */
export const useConnection = create<{ state: Connection; epoch: number }>(() => ({ state: 'connecting', epoch: 0 }));

const listeners = new Set<(e: ServerEvent) => void>();
const reconnected = new Set<() => void>();
let source: EventSource | null = null;
let retry: ReturnType<typeof setTimeout> | undefined;
/** Anything may have changed since this tab last heard from the server. */
let behind = false;
/** The stream was closed here, so nothing failed meanwhile. */
let resting = false;

export function onServerEvent(fn: (e: ServerEvent) => void): () => void { listeners.add(fn); return () => listeners.delete(fn); }
/** Runs after the connection comes back, when anything may have changed unseen. */
export function onReconnect(fn: () => void): () => void { reconnected.add(fn); return () => reconnected.delete(fn); }

/** Opens the one event stream the whole app shares, once somebody looks at this tab. Safe to call more than once. */
export function connectEvents(): void {
  if (source) return;
  if (hidden()) { rest(); return; }
  const es = api.events();
  source = es;
  es.onopen = () => {
    const missed = behind, failed = behind && !resting;
    behind = resting = false;
    useConnection.setState((s) => ({ state: 'live', epoch: failed ? s.epoch + 1 : s.epoch }));
    if (missed) for (const fn of reconnected) fn();
  };
  es.onmessage = (m) => {
    let event: ServerEvent;
    try { event = JSON.parse(m.data as string) as ServerEvent; } catch { return; } // keep-alive or a partial line
    if (event && typeof event.type === 'string') for (const fn of listeners) fn(event);
  };
  es.onerror = () => {
    useConnection.setState({ state: 'offline' });
    // EventSource gives up for good on some errors, so reconnecting is done here at a steady pace.
    es.close();
    source = null;
    behind = true;
    resting = false;
    clearTimeout(retry);
    retry = setTimeout(connectEvents, 1500);
  };
}

/**
 * Browsers allow six connections to one address, and every open stream takes one of them for good. With six tabs open none would be
 * left to load a page or save an edit, so only a tab that can be seen keeps its stream. The others catch up when they are shown.
 */
function rest(): void {
  clearTimeout(retry);
  source?.close();
  source = null;
  resting ||= !behind; // while the server is away, that stays the reason
  behind = true;
  useConnection.setState({ state: 'connecting' });
}
const hidden = () => typeof document !== 'undefined' && document.hidden;
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (hidden()) rest(); else connectEvents(); });
