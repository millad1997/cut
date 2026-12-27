import { expect, it, vi } from 'vitest';
import { api } from '../src/api.ts';

interface Stream { onopen?(): void; onerror?(): void; open: boolean; close(): void }

it('keeps a stream only while the tab can be seen, and catches up when it is shown again', async () => {
  vi.useFakeTimers();
  const streams: Stream[] = [], page = Object.assign(new EventTarget(), { hidden: true });
  vi.stubGlobal('document', page);
  Object.assign(api, { events: () => { const s: Stream = { open: true, close() { s.open = false; } }; streams.push(s); return s; } });
  const { connectEvents, onReconnect, useConnection } = await import('../src/state/events.ts');
  const show = (seen: boolean) => { page.hidden = !seen; page.dispatchEvent(new Event('visibilitychange')); }, open = () => streams.filter((s) => s.open).length;
  let caughtUp = 0;
  onReconnect(() => { caughtUp++; });

  connectEvents(); // opened in the background
  expect(open()).toBe(0);
  show(true);
  streams.at(-1)!.onopen!();
  expect([open(), caughtUp, useConnection.getState()]).toEqual([1, 1, { state: 'live', epoch: 0 }]);

  for (let i = 0; i < 3; i++) { show(false); expect(open()).toBe(0); vi.advanceTimersByTime(10_000); expect(open()).toBe(0); show(true); streams.at(-1)!.onopen!(); }
  // Nothing failed, so a video that is being looked at does not start over.
  expect([open(), caughtUp, useConnection.getState()]).toEqual([1, 4, { state: 'live', epoch: 0 }]);

  streams.at(-1)!.onerror!();
  expect(useConnection.getState().state).toBe('offline');
  show(false);
  vi.advanceTimersByTime(10_000);
  expect(open()).toBe(0);
  show(true);
  streams.at(-1)!.onopen!();
  expect([open(), caughtUp, useConnection.getState()]).toEqual([1, 5, { state: 'live', epoch: 1 }]);
  vi.useRealTimers();
});
