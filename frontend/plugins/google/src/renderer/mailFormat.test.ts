/*
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { expect, it } from 'vitest';
import type { GoogleMailSummary, GoogleMessage } from '../contracts';
import { draftFor, fileSize, listTime, searchQuery, sentBody, talksOf, topic, writers, written } from './mailFormat';

const message: GoogleMessage = {
  id: 'm1', threadId: 't1', from: { name: 'Riley Park', email: 'riley@example.com' },
  to: [{ name: 'Jamie Lee', email: 'jamie@example.com' }, { name: '', email: 'sam@example.com' }],
  cc: [{ name: 'Alex', email: 'Alex@example.com' }, { name: '', email: 'jamie@example.com' }], replyTo: [],
  subject: 'Release sync', date: '2026-12-06T02:42:00Z', html: null, text: 'Two blockers.\nPin the tag.', quoted: '', attachments: [], starred: false,
};

it('adds the user\'s Gmail search to the picked filter', () => {
  expect(searchQuery('Inbox', '  from:riley newer_than:7d ')).toBe('in:inbox from:riley newer_than:7d');
  expect(searchQuery('Starred', '')).toBe('is:starred');
});

it('joins mail to conversations, each where its newest one is', () => {
  const mail = (id: string, threadId: string, name: string, email = `${name.toLowerCase()}@example.com`): GoogleMailSummary =>
    ({ id, threadId, from: { name, email }, subject: 'Re: Limits', snippet: '', date: null, unread: false, starred: false, attachments: false });
  const me = 'jamie@example.com';
  expect(talksOf([mail('m1', 't1', 'Riley Park')]).map(talk => talk.map(each => each.id))).toEqual([['m1']]);
  expect(writers([mail('m1', 't1', 'Riley Park')], me)).toBe('Riley Park');

  // Nine in one conversation, with one of another between them, and one that names no conversation.
  const nine = [mail('m9', 't1', 'Riley Park', 'riley@example.com'), mail('x', 't2', 'Sam'), mail('m8', 't1', '', 'builds@example.com'), mail('m7', 't1', 'Jamie Lee', me), mail('own', '', 'Sam'),
    ...['m6', 'm5', 'm4', 'm3', 'm2'].map(id => mail(id, 't1', 'Riley Park', 'Riley@example.com')), mail('m1', 't1', 'Ortiz, Sam', 'sam@example.com')];
  const talks = talksOf(nine);
  expect(talks.map(talk => talk.map(each => each.id).join(' '))).toEqual(['m9 m8 m7 m6 m5 m4 m3 m2 m1', 'x', 'own']);
  expect(writers(talks[0], me)).toBe('Ortiz, Riley, me, builds@example.com');
  // One person wrote them all.
  expect(writers(talks[0].slice(3, 6), me)).toBe('Riley Park');
  // Without its newest one, such as after it was archived, the others stand where the next newest is.
  expect(talksOf(nine.slice(1)).map(talk => talk[0].id)).toEqual(['x', 'm8', 'own']);
});

it('names a conversation without what each answer put before it', () => {
  expect(['Re: Limits', 'RE: Fwd: Re:Limits', 'Limits', 'Rearrange: limits', 'Re:'].map(topic)).toEqual(['Limits', 'Limits', 'Limits', 'Rearrange: limits', '']);
});

it('says today\'s time, Yesterday, then the date', () => {
  const now = new Date(2026, 11, 6, 15, 0);
  expect(listTime(new Date(2026, 11, 6, 10, 42).toISOString(), now)).toMatch(/10:42/);
  expect(listTime(new Date(2026, 11, 5, 9, 0).toISOString(), now)).toBe('Yesterday');
  expect(listTime(new Date(2026, 11, 2, 9, 0).toISOString(), now)).toBe('Dec 2');
  expect(listTime(new Date(2025, 11, 2, 9, 0).toISOString(), now)).toBe('Dec 2, 2025');
  expect(listTime(null, now)).toBe('');
});

it('addresses a reply to the sender and a reply all to everyone but me', () => {
  expect(draftFor('reply', message, 'jamie@example.com')).toMatchObject({ to: ['riley@example.com'], cc: [], subject: 'Re: Release sync' });
  expect(draftFor('replyAll', message, 'Jamie@Example.com')).toMatchObject({ to: ['riley@example.com', 'sam@example.com'], cc: ['alex@example.com'] });
  expect(draftFor('reply', { ...message, replyTo: [{ name: '', email: 'releases@example.com' }] }, 'jamie@example.com').to).toEqual(['releases@example.com']);
  expect(draftFor('forward', { ...message, subject: 'Fwd: Notes' }, 'jamie@example.com')).toMatchObject({ to: [], subject: 'Fwd: Notes' });
});

it('tells a mail with something in it from one that was only opened', () => {
  const me = 'jamie@example.com';
  for (const kind of ['new', 'reply', 'replyAll', 'forward'] as const) {
    const opened = draftFor(kind, message, me);
    expect(written(opened, me)).toBe(false);
    expect(written({ ...opened, body: ' \n' }, me)).toBe(false);
    for (const change of [{ body: 'Thanks.' }, { subject: 'Notes' }, { to: ['sam@example.com'] }, { cc: ['sam@example.com'] }]) expect(written({ ...opened, ...change }, me)).toBe(true);
  }
});

it('quotes the original under a reply and carries it under a forward', () => {
  const reply = sentBody({ ...draftFor('reply', message, 'jamie@example.com'), body: 'Thanks.' });
  expect(reply).toMatch(/^Thanks\.\n\nOn .+, Riley Park <riley@example.com> wrote:\n> Two blockers\.\n> Pin the tag\.$/);
  const forward = sentBody({ ...draftFor('forward', message, 'jamie@example.com'), body: 'FYI' });
  expect(forward).toContain('---------- Forwarded message ---------\nFrom: Riley Park <riley@example.com>');
  expect(forward).toContain('To: Jamie Lee <jamie@example.com>, sam@example.com\n\nTwo blockers.');
});

it('writes sizes as Gmail does', () => {
  expect(fileSize(512)).toBe('512 B');
  expect(fileSize(188_416)).toBe('184 KB');
  expect(fileSize(1_258_291)).toBe('1.2 MB');
});
