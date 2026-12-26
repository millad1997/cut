/**
 * Longer pieces from footage. The entry stays hidden until the server can make them. Asking about a project that cannot exist
 * tells whether the route is there without any risk of starting work.
 */
import { create } from 'zustand';

export const useLongform = create<{ ready: boolean }>(() => ({ ready: false }));
let asked: Promise<void> | undefined;
export function askForLongform(): Promise<void> {
  asked ??= fetch('/api/projects/_/longform', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    .then(async (r) => { const e = (await r.json().catch(() => null)) as { error?: string } | null; useLongform.setState({ ready: r.status < 500 && e?.error !== 'That address was not found.' }); })
    .catch(() => { asked = undefined; });
  return asked;
}
