import { createProject, type CaptionClip, toSRT, sequenceCues, type Writer } from '@cut/core';
import { expect, test } from 'vitest';
import { insertMaster, planMaster } from '../../src/long/master.ts';
import { longform } from '../../src/long/model.ts';
import { addTranslation, burnLanguage, checkLine, digitsIn, importTranslation, namesIn, translateCues, translateSequence } from '../../src/long/translate.ts';
import { talk } from '../helpers.ts';

const say = (from: string, to: string, o: Partial<Parameters<typeof checkLine>[0]> = {}) => checkLine({ from, to, seconds: 4, lang: 'es', names: namesIn([from]), ...o });
test('numbers are compared by value, whatever the separators', () => {
  expect(digitsIn('1,200 people, 3.5 km, 40')).toEqual(['1200', '3.5', '40']); expect(digitsIn('1.200 Leute, 3,5 km, 40')).toEqual(['1200', '3.5', '40']);
  expect(say('It cost 1,200 euros in 2014.', 'Costó 1.200 euros en 2014.')).toEqual([]);
  expect(say('It cost 1,200 euros in 2014.', 'Costó 1.200 euros en 2041.')).toEqual(['The number 2014 is missing.', 'The number 2041 is not in the original.']);
  expect(say('We sold forty croissants.', 'Vendimos 40 cruasanes.')).toEqual([]);
});
test('names have to survive, months do not', () => { expect(say('Then Ines called in March.', 'Luego Ines llamó en marzo.')).toEqual([]); expect(say('Then Ines called in March.', 'Luego ella llamó en marzo.')).toEqual(['The name “Ines” is missing.']); });
test('a line that nobody can read in time is reported', () => { expect(say('Go home.', 'Sería mejor que te fueras a casa ahora mismo, por favor.', { seconds: 1 })[0]).toMatch(/characters a second/); });

const writer = (answer: (n: number, text: string, mind?: string) => string | null): Writer & { asked: number } => { const w = { id: 't', label: 'Test writer', local: true, asked: 0, json: async (o: { prompt: string }) => { w.asked++; const { lines } = JSON.parse(o.prompt) as { lines: { n: number; text: string; mind?: string }[] }; return { lines: lines.flatMap((l) => { const text = answer(l.n, l.text, l.mind); return text === null ? [] : [{ n: l.n, text }]; }) } as never; } }; return w; };
test('a line that fails a check is asked for once more, and what is still wrong is written down', async () => {
  const w = writer((_n, t, mind) => (t.includes('40') ? (mind ? 'Eran 40 panes' : 'Eran 14 panes') : t.includes('Ines') ? 'Ella vino hoy' : null));
  const r = await translateCues(w, [{ id: 'a', text: 'There were 40 loaves', seconds: 3 }, { id: 'b', text: 'Then Ines came today', seconds: 3 }, { id: 'c', text: 'Nobody spoke', seconds: 3 }], { from: 'en', to: 'es' });
  expect(r.lines.get('a')).toBe('Eran 40 panes'); expect(r.check.a).toBeUndefined(); expect(r.check.b[0]).toMatch(/Ines/); expect(r.lines.get('c')).toBe('Nobody spoke'); expect(r.kept).toEqual(['c']); expect(w.asked).toBe(2);
});
function project() { const m = talk([['h', 'Why do you open the bakery at 4 in the morning?', 0.5], ['g', 'Because Ines and the nurses change shift at 5 and they are hungry.', 0.9], ['g', 'I threw away half of my bread.', 0.8]]), p = createProject('t', {}, 'prj_t'); p.assets = m.assets; p.transcripts = m.transcripts; return { p, id: insertMaster(p, planMaster(p.assets.a, p.transcripts.tr_a, []), { shots: '', sound: '' }) }; }
test('a translation is a track of its own with the same cues and times, marked as a machine’s', async () => {
  const { p, id } = project(), r = await translateSequence(writer((_n, t) => `ES ${t}`), p, id, 'es'), before = JSON.stringify(p.sequences[id].tracks);
  const [track] = addTranslation(p, id, 'es', r.lines, { from: r.from, engine: r.engine, machine: true, at: '', check: r.check, reviewed: false }), t = p.sequences[id].tracks.find((x) => x.id === track)!, first = p.sequences[id].tracks.find((x) => x.kind === 'caption' && x.id !== track)!;
  expect(JSON.stringify(p.sequences[id].tracks.filter((x) => x.id !== track))).toBe(before);
  expect(t).toMatchObject({ lang: 'es', burnIn: false }); expect(t.name).toMatch(/Spanish, machine translation/);
  expect(t.clips.map((c) => [c.start, c.duration])).toEqual(first.clips.map((c) => [c.start, c.duration]));
  expect(longform(p).translations[track]).toMatchObject({ machine: true, reviewed: false });
  burnLanguage(p, id, 'es'); expect([t.burnIn, first.burnIn]).toEqual([true, false]);
  await expect(translateSequence(writer(() => ''), p, id, 'en')).rejects.toThrow(/already in English/);
});
test('a translated SRT comes back onto the same cues, even with lines merged', () => {
  const { p, id } = project(), cues = sequenceCues(p, id), clips = p.sequences[id].tracks.find((t) => t.kind === 'caption')!.clips as CaptionClip[];
  const same = importTranslation(p, id, 'de', toSRT(cues.map((c) => ({ ...c, text: `DE ${c.text}` })))); expect(same.lines.size).toBe(clips.length); expect(same.notes).toEqual([]); expect(same.lines.get(clips[0].id)).toBe(`DE ${clips[0].text}`);
  const fewer = importTranslation(p, id, 'de', toSRT(cues.slice(0, -1).map((c) => ({ ...c, text: `DE ${c.text}` })))); expect(fewer.lines.size).toBe(clips.length - 1); expect(fewer.notes.join(' ')).toMatch(/matched by time/); expect(fewer.check[clips.at(-1)!.id][0]).toMatch(/no line/);
  expect(() => importTranslation(p, id, 'de', 'hello')).toThrow(/No subtitles were found/);
});
