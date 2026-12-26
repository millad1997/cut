import { describe, expect, it } from 'vitest';
import { decisiveLast, type Demo } from '../src/explore.ts';
import { keyName } from '../src/policy.ts';
import type { PageControl, PageModel, Snapshot } from '../src/types.ts';
import { findClaims, pagesWorthVisiting, productName, readStory, steadyTarget, type CopyBlock } from '../src/understand.ts';
import { dateFor, numbersFor, slidesFor, wantsNumber, wordsFor } from '../src/values.ts';

const control = (o: Partial<PageControl>): PageControl => ({ k: 'input', sels: ['input'], role: 'spinbutton', name: '', tag: 'input', type: 'number', value: '', checked: null, pressed: null, selected: null, expanded: null, disabled: false, r: [0, 0, 1, 1], parent: '', scope: '', label: '', placeholder: '', min: '', max: '', step: '', pattern: '', inputName: '', autocomplete: '', list: [], options: [], form: null, href: '', download: false, keys: '', hints: '', perRecord: false, cls: '', ...o });
const block = (text: string, role: CopyBlock['role'] = 'body'): CopyBlock => ({ text, role, level: 0, rect: [0, 0, 1, 1], selector: 'p', url: 'http://x/' });

describe('product name', () => {
  const p = { siteName: '', appName: '', structured: [], title: '', ogTitle: '', url: 'https://www.tidy.example/' };
  it('uses metadata, then the part of the title the page repeats, then the host', () => {
    expect(productName({ ...p, siteName: 'Tidy' }, [])).toBe('Tidy');
    expect(productName({ ...p, title: 'Find a slot everyone likes | Tidy' }, ['Tidy', 'Find a slot everyone likes'])).toBe('Tidy');
    expect(productName({ ...p, title: 'Tidy: the calm calendar' }, [])).toBe('Tidy');
    expect(productName({ ...p, title: 'The Reading Room, Mill Street' }, ['The Reading Room opens at nine.'])).toBe('The Reading Room');
    expect(productName({ ...p, title: 'Bread, butter and jam' }, ['Bread, butter and jam'])).toBe('Bread, butter and jam');
    expect(productName(p, [])).toBe('tidy.example');
  });
});

describe('what the page says', () => {
  it('collects claims, but not questions, instructions or prices', () => {
    expect(findClaims([block('Trusted by 4,000 teams. Loved by us.'), block('Is it the best?'), block('Pick the best date everyone likes'), block('Save 3 hours every week.'), block('$9', 'price')]).map((c) => c.text)).toEqual(['Trusted by 4,000 teams.', 'Loved by us.', 'Save 3 hours every week.']);
  });
  it('finds the audience and the problem only when they are written down', () => {
    expect(readStory('A planner for busy parents.', [block('Tired of group chats?', 'headline')])).toEqual({ audience: 'busy parents', problem: 'Tired of group chats?', promise: 'A planner for busy parents.' });
    expect(readStory('', [block('A library for people who can’t sleep', 'headline')])).toMatchObject({ audience: 'people who can’t sleep', problem: 'A library for people who can’t sleep' });
    expect(readStory('', [block('Hello', 'headline')])).toEqual({ audience: '', problem: '', promise: 'Hello' });
  });
});

describe('where to look next', () => {
  it('stays on the site and skips accounts, files and anchors', () => {
    const site = new URL('https://a.example/');
    const links = ['https://a.example/#top', 'https://a.example/login', 'https://a.example/guide.pdf', 'https://b.example/', 'https://a.example/how', 'https://a.example/how?x=1', 'https://a.example/buy'].map((url) => ({ url, text: url.endsWith('buy') ? 'Buy now' : 'x', nav: false }));
    expect(pagesWorthVisiting({ url: 'https://a.example/', links } as unknown as PageModel, site)).toEqual(['https://a.example/how']);
  });
});

describe('steady selectors', () => {
  it('drops an id that changes on reload', () => {
    const before = control({ name: 'Go', role: 'button', sels: ['#btn-x1', '[data-testid="go"]'] }), after = control({ name: 'Go', role: 'button', sels: ['#btn-x2', '[data-testid="go"]'] });
    expect(steadyTarget(before, [after])).toEqual({ selector: '[data-testid="go"]', role: 'button', name: 'Go' });
  });
  it('numbers controls that share a name', () => {
    const a = control({ k: 'a', name: 'Price', sels: ['#a'] }), b = control({ k: 'b', name: 'Price', sels: ['#b'] });
    expect(steadyTarget(b, [a, b])).toMatchObject({ selector: '#b', nth: 1 });
  });
});

describe('values to type', () => {
  it('follows the example, the label and the limits', () => {
    expect(numbersFor(control({ placeholder: 'e.g. 425', min: '150', max: '550', step: '5' }))).toEqual(['425', '550']);
    expect(numbersFor(control({ placeholder: '2.40' }))).toEqual(['2.40', '3.60']);
    expect(numbersFor(control({ name: 'Weight (kg)' }))).toEqual(['72', '85']);
    expect(numbersFor(control({ min: '1', max: '5' }))).toEqual(['3', '2']);
  });
  it('never types what is already there, and gives two different values', () => {
    for (const c of [control({ value: '100' }), control({ value: '1', min: '0', max: '3' }), control({ placeholder: '10', value: '10' }), control({ min: '0', max: '1', step: '1' })]) {
      const [a, b] = numbersFor(c);
      expect(a).not.toBe(c.value);
      expect(b).not.toBe(a);
    }
  });
  it('recognises text fields that want a number', () => {
    expect(wantsNumber(control({ type: 'text', placeholder: '2.40' }))).toBe(true);
    expect(wantsNumber(control({ type: 'text', placeholder: 'e.g. lake' }))).toBe(false);
  });
  it('moves sliders well away from where they stand', () => {
    expect(slidesFor(control({ type: 'range', min: '0', max: '100', value: '50' }))).toEqual(['80', '25']);
    expect(slidesFor(control({ type: 'range', min: '0', max: '100', value: '90' }))).toEqual(['25', '80']);
  });
  it('searches for a word that some listed things contain', () => {
    const items = ['Mill Lake loop', 'Quarry steps', 'Lake shore', 'Fern hollow', 'Old rail path', 'Beacon ridge'].map((t, i) => ({ k: `li${i}`, t, name: t }));
    const s = { groups: [{ kind: 'list', items }], texts: [] } as unknown as Snapshot;
    expect(wordsFor(control({ role: 'searchbox', type: 'search', name: 'Search walks' }), s, { description: '', heading: '' })).toEqual(['lake']);
  });
  it('keeps dates inside their limits', () => {
    const today = new Date(2026, 4, 1).getTime();
    expect(dateFor(control({ type: 'date' }), today)).toBe('2026-05-15');
    expect(dateFor(control({ type: 'date', max: '2026-05-10' }), today)).toBe('2026-05-10');
  });
});

it('reads key names as people write them', () => {
  expect(keyName('⌘K')).toBe('ControlOrMeta+K');
  expect(keyName('Ctrl + K')).toBe('ControlOrMeta+K');
  expect(keyName('Esc')).toBe('Escape');
  expect(keyName('N')).toBe('n');
});

it('puts the deciding choice last, and keeps the order when it already is', () => {
  const demo = (left: number[]) => ({ steps: ['a', 'b', 'c'].map((id) => ({ id })), outcome: { counted: { left: 1 } }, without: left.map((n, i) => ({ name: 'abc'[i], left: n, names: [] })) }) as unknown as Demo;
  expect(decisiveLast(demo([3, 1, 1])).map((s) => s.id)).toEqual(['b', 'c', 'a']);
  expect(decisiveLast(demo([3, 1, 2])).map((s) => s.id)).toEqual(['a', 'b', 'c']);
  expect(decisiveLast(demo([1, 1, 1])).map((s) => s.id)).toEqual(['a', 'b', 'c']);
});
