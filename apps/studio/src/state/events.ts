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
let everLive = false;

export function onServerEvent(fn: (e: ServerEvent) => void): () => void { listeners.add(fn); return () => listeners.delete(fn); }
/** Runs after the connection comes back, when anything may have changed unseen. */
export function onReconnect(fn: () => void): () => void { reconnected.add(fn); return () => reconnected.delete(fn); }

/** Opens the one event stream the whole app shares. Safe to call more than once. */
export function connectEvents(): void {
  if (source) return;
  const es = api.events();
  source = es;
  es.onopen = () => {
    const back = everLive;
    everLive = true;
    useConnection.setState((s) => ({ state: 'live', epoch: back ? s.epoch + 1 : s.epoch }));
    if (back) for (const fn of reconnected) fn();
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
    clearTimeout(retry);
    retry = setTimeout(connectEvents, 1500);
  };
}
