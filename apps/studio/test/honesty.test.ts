import type { Capability } from '@cut/core';
import { describe, expect, it } from 'vitest';
import { modeNote } from '../src/project/ResearchPanel.tsx';
import { sendsWords, whereWordsGo } from '../src/state/writer.ts';

describe('where a request goes', () => {
  const w = (o: Partial<Capability>): Capability => ({ id: 'writer', label: 'Claude (x)', status: 'ready', local: false, detail: '', ...o });
  it('names the writer that really gets the words', () => {
    expect(whereWordsGo(w({}), false)).toBe('Unusual wording is sent to Claude (x), outside this computer, which can take a minute.');
    expect(whereWordsGo(w({}), true)).toMatch(/confidential, so nothing is sent to Claude/);
    expect(whereWordsGo(w({ label: 'Qwen3 4B, on this computer', local: true }), true)).toBe('Unusual wording goes to Qwen3 4B on this computer, which can take a minute.');
    expect(whereWordsGo(w({ status: 'optional', local: true }), false)).toMatch(/own rules/);
    expect(whereWordsGo(null, false)).not.toMatch(/on this computer/); // not known yet, so nothing is promised
  });
  it('warns beside Make only when words leave', () => expect([sendsWords(w({}), false), sendsWords(w({}), true), sendsWords(w({ local: true }), false), sendsWords(null, false)]).toEqual([true, false, false, false]));
});

describe('what stands above older research', () => {
  const s = (...status: string[]) => modeNote({ mode: 'cached', sources: [...status.map((x, i) => ({ id: `s${i}`, status: x })), { id: 'examples', status: 'cached', retrievedAt: null }] as never });
  it('tells nothing found from nobody answering', () => {
    expect(s('empty', 'empty')).toMatch(/^The sources answered, but had nothing recent/);
    expect(s('blocked', 'error')).toMatch(/^No source could be read/);
    expect(s('empty', 'blocked')).toMatch(/^Some sources could not be read/);
    expect(s()).toMatch(/^No source could be read/);
  });
});
