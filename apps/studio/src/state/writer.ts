/** The writer that is set up, so that every place that hands it words can say where they go. It only changes when CUT starts again. */
import type { Capability } from '@cut/core';
import { useEffect } from 'react';
import { create } from 'zustand';
import { api } from '../api.ts';

const store = create<{ writer: Capability | null }>(() => ({ writer: null }));
let asked = false;
export function useWriter(): Capability | null {
  useEffect(() => { if (asked) return; asked = true; api.writer().then((writer) => store.setState({ writer }), () => { asked = false; }); }, []);
  return store((s) => s.writer);
}
/** Whether this project's words go to a writer on another computer. */
export const sendsWords = (w: Capability | null, confidential: boolean): boolean => !!w && w.status === 'ready' && !w.local && !confidential;
/** What happens to a request CUT does not understand by its own rules. */
export function whereWordsGo(w: Capability | null, confidential: boolean): string {
  if (!w) return 'Unusual wording can take a minute.';
  if (w.status !== 'ready') return 'CUT reads it by its own rules, because no writer is set up.';
  if (sendsWords(w, confidential)) return `Unusual wording is sent to ${w.label}, outside this computer, which can take a minute.`;
  return w.local ? `Unusual wording goes to ${w.label.replace(/, on this computer$/, '')} on this computer, which can take a minute.` : `CUT reads it by its own rules. This project is confidential, so nothing is sent to ${w.label}.`;
}
