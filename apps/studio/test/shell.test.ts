import { createProject, makeSequence, type Cut, type Job, type Project, type ResearchSnapshot } from '@cut/core';
import { beforeAll, expect, test, vi } from 'vitest';

beforeAll(() => { vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} }); vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => {} }); });
const films = () => import('../src/films/model.ts'), model = () => import('../src/project/model.ts');

test('films and stills are told apart from cuts', async () => {
  const { groupStills, isFilm, sizeOf, stillsOf } = await films(), p = createProject('P');
  const still = (id: string, label: string, width: number, height: number) => { const s = makeSequence({ id, name: id, width, height, duration: 90, role: 'film' }); s.markers = [{ id: 'm', frame: 40, label, kind: 'note', data: { still: true } }]; p.sequences[id] = s; };
  still('a', 'The device', 1080, 1350); still('b', 'The answer', 1920, 1080); still('c', 'The device', 1920, 1080);
  p.sequences.d = makeSequence({ id: 'd', name: 'd', width: 1920, height: 1080, duration: 90, role: 'film' });
  expect(groupStills(stillsOf(p)).map((g) => [g.label, g.shapes.map((s) => s.sequence.id)])).toEqual([['The device', ['c', 'a']], ['The answer', ['b']]]);
  const cut = (ideaId: string) => ({ ideaId }) as Cut;
  expect(isFilm({ cut: cut('film:teaser'), sequence: p.sequences.d })).toBe(true);
  expect(isFilm({ cut: cut('idea_1'), sequence: { ...p.sequences.d, role: 'cut' } })).toBe(false);
  expect(isFilm({ cut: cut('story'), sequence: { ...p.sequences.d, role: 'master' } })).toBe(true);
  expect(sizeOf('4:5', '4k')).toEqual({ width: 2160, height: 2700 });
});

test('a film shows how far its own rendering is', async () => {
  const { progressOf } = await model(), cut = { id: 'cut_f', sequenceId: 's' } as Cut;
  const job = (stages: Job['stages']): Job => ({ id: 'j', kind: 'film', title: '', state: 'running', progress: 0.4, createdAt: '', input: {}, resumable: true, result: { cutIds: ['cut_f'] }, stages });
  expect(progressOf(cut, [job([{ id: 'plan', label: '', state: 'done' }, { id: 'render', label: '', state: 'running', progress: 0.3 }])])).toEqual({ label: 'Making the video', value: 0.3 });
  expect(progressOf(cut, [job([{ id: 'render', label: '', state: 'done' }, { id: 'stills', label: '', state: 'running' }])])).toBeNull();
});

test('hashtags are read the way people type them, and limits are only given where they are known', async () => {
  const { parseTags, roomFor } = await import('../src/project/Post.tsx');
  expect(parseTags('#weekend, groupchat  #Weekend #été_2027 # !')).toEqual(['weekend', 'groupchat', 'été_2027']);
  expect(roomFor('shorts', 'title', 101)).toEqual({ limit: 100, over: true });
  expect(roomFor('tiktok', 'title', 101)).toBeNull();
  expect(roomFor('web', 'caption', 9000)).toBeNull();
});

test('links are found wherever they stand in a line', async () => {
  const { readLinks } = await import('../src/project/ResearchImport.tsx');
  expect(readLinks('https://a.com/x\nsee https://b.org and https://a.com/x\n\nnot a link')).toEqual({ links: ['https://a.com/x', 'https://b.org'], wrong: 1 });
});

test('a reading is laid next to the picture it came from, and to none when that is not certain', async () => {
  const { pictureOf, unconfirmed } = await import('../src/project/ResearchImport.tsx');
  const o = { id: 'o', sourceId: 'import-screenshot', retrievedAt: '2026-12-26T10:00:05.000Z', limitations: ['Read from a picture by text recognition and not confirmed yet, so it is not used.'] } as unknown as ResearchSnapshot['observations'][number];
  const job = (shots: string[], from = '2026-12-26T10:00:04.000Z', to = '2026-12-26T10:00:09.000Z') => ({ kind: 'research', startedAt: from, finishedAt: to, input: { screenshots: shots } }) as unknown as Job;
  expect(pictureOf(o, [job(['/h/projects/prj_1/research/screenshots/a.png'])], 'prj_1')).toBe('research/screenshots/a.png');
  expect(pictureOf(o, [job(['/h/projects/prj_1/x/a.png', '/h/projects/prj_1/x/b.png'])], 'prj_1')).toBeNull();
  expect(pictureOf(o, [job(['/h/projects/prj_1/x/a.png'], '2026-12-26T09:00:00.000Z', '2026-12-26T09:00:02.000Z')], 'prj_1')).toBeNull();
  const s = { observations: [o, { ...o, id: 'done', limitations: ['You confirmed this text on 2026-12-26.'] }] } as unknown as ResearchSnapshot;
  expect(unconfirmed(s).map((x) => x.id)).toEqual(['o']);
});

/** A timeline that never shows a page. */
const blank = (): { p: Project; id: string } => { const p = createProject('P'); p.sequences.s = makeSequence({ id: 's', name: 's', width: 1080, height: 1920, duration: 120 }); return { p, id: 's' }; };
test('a moment without a page on screen is refused with a way out, and only what was chosen is sent', async () => {
  const { describe, isLocal, placedMoments, requestFor } = await import('../src/live/model.ts'), { p, id } = blank();
  expect(describe(p, id, { key: 'k', frame: 10, own: {} })).toEqual({ ok: false, message: 'No filmed page is on screen at this frame, so there is nothing to hand over.', hint: 'Move the checkpoint to a moment that shows your website.' });
  expect(describe(p, id, { key: 'k', frame: 9999, own: {} })).toMatchObject({ ok: false, message: 'This moment is outside the film.' });
  p.sequences[id].markers.push({ id: 'cp', frame: 50, label: 'Your turn', kind: 'checkpoint', data: { clipId: 'c', mine: true, instructions: 'Guessed', fallback: 'skip', chosen: ['mine', 'fallback'] } });
  expect(placedMoments(p, id)).toEqual([{ key: 'cp', id: 'cp', frame: 50, label: 'Your turn', clipId: 'c', own: { mine: true, fallback: 'skip' } }]);
  expect(requestFor(id, [{ key: 'b', frame: 80, own: {} }, ...placedMoments(p, id)], ' ')).toEqual({ sequenceId: id, checkpoints: [{ id: 'cp', frame: 50, label: 'Your turn', clipId: 'c', mine: true, fallback: 'skip' }, { frame: 80 }] });
  expect(['http://localhost:3000/', 'http://127.0.0.1/', 'https://example.com/', 'nonsense'].map(isLocal)).toEqual([true, true, false, false]);
});
