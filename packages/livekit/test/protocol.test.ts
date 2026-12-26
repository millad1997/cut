import { describe, expect, it } from 'vitest';
import { compareMarks, FrameTalk, PROTOCOL, reachState, type Wire } from '../src/protocol.ts';
import { LiveManifest, readManifest } from '../src/manifest.ts';

/** A frame made of plain functions. */
function fakeFrame(answer: (m: any, tell: (x: object) => void) => void) {
  let hear: (d: unknown) => void = () => {};
  const sent: any[] = [], tell = (x: object) => queueMicrotask(() => hear({ cut: PROTOCOL, ...x }));
  const wire: Wire = { send: (m) => { sent.push(m); answer(m, (x) => tell({ nonce: (m as any).nonce, id: (m as any).id, ...x })); }, listen: (fn) => { hear = fn; return () => { hear = () => {}; }; } };
  return { wire, sent, tell };
}
const agree = (m: any, tell: (x: object) => void) => tell({ type: 'answer', ok: true, value: m.ask === 'align' ? { marks: m.marks.map((x: any) => ({ selector: x.selector, found: true, text: x.text, rect: x.rect })) } : null });

describe('talking to the frame', () => {
  it('greets with a secret and accepts answers that carry it', async () => {
    const f = fakeFrame(agree), t = new FrameTalk(f.wire, { calm: true });
    f.tell({ type: 'ready', path: '/' });
    await t.connected(500);
    expect(f.sent[0]).toMatchObject({ ask: 'hello', calm: true, nonce: expect.stringMatching(/^[0-9a-f]{32}$/) });
    await expect(t.ask('act', { step: { id: 'a', type: 'tap', label: '' } })).resolves.toBeNull();
  });
  it('ignores messages without the secret or with an unknown shape', async () => {
    const f = fakeFrame((m, tell) => { if (m.ask === 'hello') agree(m, tell); }), t = new FrameTalk(f.wire, { calm: false }), heard: string[] = [];
    t.onNotice = (n) => heard.push(n.what);
    f.tell({ type: 'ready', path: '/' });
    await t.connected(500);
    const nonce = f.sent[0].nonce;
    f.tell({ type: 'notice', nonce: 'f'.repeat(32), what: 'reached', detail: '' });
    f.tell({ type: 'notice', nonce, what: 'reached', detail: '', extra: 1 });
    f.tell({ type: 'notice', nonce, what: 'purchase', detail: '' });
    f.tell({ type: 'notice', nonce, what: 'reached', detail: '' });
    await new Promise((r) => setTimeout(r, 5));
    expect(heard).toEqual(['reached']);
    await expect(t.ask('until', { stableMs: 1, timeoutMs: 1, label: '' }, 20)).rejects.toThrow(/stopped answering/);
  });
  it('goes on after the demo opened another page', async () => {
    let first = true;
    const f = fakeFrame((m, tell) => { if (m.ask === 'act' && first) { first = false; f.tell({ type: 'ready', path: '/two' }); return; } agree(m, tell); }), t = new FrameTalk(f.wire, { calm: false });
    f.tell({ type: 'ready', path: '/' });
    await t.connected(500);
    await expect(t.ask('act', { step: { id: 'a', type: 'tap', label: '' } }, 500)).resolves.toBeNull(); // the page left, so the tap was done
    await expect(t.ask('until', { stableMs: 1, timeoutMs: 1, label: '' }, 500)).resolves.toBeNull();
    expect(f.sent.filter((m) => m.ask === 'hello')).toHaveLength(2);
  });
  it('reports a step the page refuses, in its own words', async () => {
    const f = fakeFrame((m, tell) => (m.ask === 'act' ? tell({ type: 'refusal', error: '“Sam” is not on the page any more.' }) : agree(m, tell))), t = new FrameTalk(f.wire, { calm: false });
    setTimeout(() => f.tell({ type: 'ready', path: '/' }), 5);
    await expect(reachState(t, { steps: [{ id: 'a', type: 'tap', label: 'Tap Sam' }], marks: [] })).rejects.toThrow('“Sam” is not on the page any more.');
  });
});

describe('holding the page against the film', () => {
  const m = { selector: '#r', text: '2 weekends', rect: [10, 10, 100, 40] as [number, number, number, number] };
  const now = (x: object) => [{ selector: '#r', found: true, text: '2 weekends', rect: [10, 11, 100, 40] as [number, number, number, number], ...x }];
  it('accepts a pixel of difference and nothing in the words', () => {
    expect(compareMarks([m], now({})).same).toBe(true);
    expect(compareMarks([{ ...m, text: 'Open · 2 weekends' }], now({ text: 'Open 2 weekends' })).same).toBe(true); // two ways to write two lines
    expect(compareMarks([m], now({ text: 'No overlap' })).differences).toEqual(['Where the film shows “2 weekends”, the page now says “No overlap”.']);
    expect(compareMarks([m], now({ rect: [10, 60, 100, 40] })).same).toBe(false);
    expect(compareMarks([m], now({ found: false, rect: null })).same).toBe(false);
  });
});

describe('the manifest', () => {
  const ok: LiveManifest = { format: 'cut-live', version: 1, id: 'live_a', title: 'A', createdAt: '2026-01-01', video: { src: 'film.mp4', type: 'video/mp4', width: 2, height: 2, fps: { num: 30, den: 1 }, frames: 10, poster: 'p', sound: true }, captions: [], chapters: [], checkpoints: [] };
  it('says what is wrong with one that cannot be played', () => {
    expect(readManifest(ok)).toEqual(ok);
    expect(() => readManifest({ hello: 1 })).toThrow('This is not a CUT Live file.');
    expect(() => readManifest({ ...ok, version: 9 })).toThrow(/newer version/);
    expect(() => readManifest({ ...ok, video: {} })).toThrow(/damaged at video/);
  });
});
