import { expect, test } from 'vitest';
import { SiteSummary, type Writer } from '@cut/core';
import { draftFromSite, draftFromTranscripts, nameTopic } from '../src/brief.ts';

const site = SiteSummary.parse({ url: 'http://localhost:1/', title: 'Tidewise', productName: 'Tidewise', description: 'Tidewise lists safe swimming beaches near you and shows when each beach is open.', promise: 'Find a safe beach', interactive: true, capturedAt: '' });
const writer = (r: unknown, local = true): Writer => ({ id: 'w', label: 'w', local, json: async () => r as never });
const go = new AbortController().signal;

test('the topic is a few telling words without the product name', () => {
  expect(draftFromSite(site).topic).toMatch(/beach/);
  expect(draftFromSite(site).topic).not.toMatch(/tidewise/i);
});
test('a local writer may name the topic, within limits', async () => {
  const d = draftFromSite(site);
  expect((await nameTopic(writer({ topic: 'finding a safe beach', audience: 'families who swim in the sea' }), 'text', d, ['Tidewise'], go))).toMatchObject({ topic: 'finding a safe beach', audience: 'families who swim in the sea' });
  expect((await nameTopic(writer({ topic: 'Tidewise beaches', audience: '' }), 'text', d, ['Tidewise'], go)).topic).toBe(d.topic);
  expect((await nameTopic(writer({ topic: 'visit https://x.test now', audience: '' }), 'text', d, [], go)).topic).toBe(d.topic);
  expect((await nameTopic(writer({ topic: 'swimming', audience: '' }, false), 'text', d, [], go)).topic).toBe(d.topic);
});

test('small words that carry no subject never become the topic', () => {
  const s = { url: 'http://x/', title: 'Commonday', productName: 'Commonday', description: 'Commonday lines up everyone’s free weekends and shows the ones that work for the whole group.', promise: 'Find the weekend everyone can make', audience: '', claims: [], capturedAt: '' } as never;
  expect(draftFromSite(s).topic).toBe('weekend, group');
});

test('names and numbers that somebody says are not the topic of a recording', () => {
  const words = 'Every group has a Sam. Last year six of us tried to pick one weekend. The group waited for Sam, and the weekend was gone. Six messages, and then Sam. Sam still has not replied to the group.'.split(' ').map((text, i) => ({ text, t0: i, t1: i + 0.5 }));
  expect(draftFromTranscripts([{ id: 't', assetId: 'a', lang: 'en', words, sentences: [] } as never]).topic).toBe('group, weekend');
});
