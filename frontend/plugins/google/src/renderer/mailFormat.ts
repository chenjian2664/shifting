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
import { clock, exactTime, shortDate } from '@shifting/ui/displayText';
import type { GoogleMailAddress, GoogleMailSummary, GoogleMessage } from '../contracts';

export const FILTERS = [
  { label: 'Inbox', query: 'in:inbox' },
  { label: 'Unread', query: 'in:inbox is:unread' },
  { label: 'Starred', query: 'is:starred' },
] as const;
export type MailFilter = typeof FILTERS[number]['label'];

/** The filter's own query with the user's Gmail search after it, so `from:riley` searches only the Inbox while Inbox is picked. */
export function searchQuery(filter: MailFilter, text: string): string {
  const base = FILTERS.find(item => item.label === filter)?.query ?? 'in:inbox';
  return text.trim() ? `${base} ${text.trim()}` : base;
}

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** A list row's time: the clock today, Yesterday, then the date, with the year once it is another year. */
export function listTime(value: string | null, now = new Date()): string {
  if (value === null) return '';
  const date = new Date(value);
  if (sameDay(date, now)) return clock(date);
  const yesterday = new Date(now); yesterday.setDate(now.getDate() - 1);
  if (sameDay(date, yesterday)) return 'Yesterday';
  return shortDate(date, date.getFullYear() !== now.getFullYear());
}

export function fullTime(value: string | null): string {
  return value === null ? '' : exactTime(value);
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** A list's mail as conversations, each where its newest message is, with its messages from the newest on. */
export function talksOf(mail: GoogleMailSummary[]): GoogleMailSummary[][] {
  const talks = new Map<string, GoogleMailSummary[]>();
  for (const row of mail) talks.set(row.threadId || row.id, [...talks.get(row.threadId || row.id) ?? [], row]);
  return [...talks.values()];
}

/** Who wrote in a conversation: one by the whole name, several by their first names in the order they came in. */
export function writers(talk: GoogleMailSummary[], me: string): string {
  if (talk.length === 1) return display(talk[0].from);
  const people = new Map(talk.toReversed().map(({ from }) => [from.email.toLowerCase(), from.email.toLowerCase() === me.toLowerCase() ? 'me' : display(from)]));
  const names = [...people.values()];
  return names.length === 1 ? names[0] : names.map(name => name.split(/[\s,]/)[0]).join(', ');
}

/** What a conversation is about, without what each answer put before it. */
export const topic = (subject: string): string => subject.replace(/^(?:(?:re|fwd?|aw|wg):\s*)+/i, '');

export const display = (address: GoogleMailAddress) => address.name || address.email;
export const named = (address: GoogleMailAddress) => address.name ? `${address.name} <${address.email}>` : address.email;

export type DraftKind = 'new' | 'reply' | 'replyAll' | 'forward';
export type Draft = { kind: DraftKind; source: GoogleMessage | null; to: string[]; cc: string[]; subject: string; body: string };

const unique = (emails: string[], me: string) => [...new Set(emails.map(email => email.toLowerCase()))].filter(email => email && email !== me.toLowerCase());

/** A reply goes to Reply-To when the sender set one; Reply all adds everyone else, leaving you out. */
export function draftFor(kind: DraftKind, source: GoogleMessage | null, me: string): Draft {
  if (source === null || kind === 'new') return { kind: 'new', source: null, to: [], cc: [], subject: '', body: '' };
  const prefix = kind === 'forward' ? 'Fwd: ' : 'Re: ';
  const subject = new RegExp(`^${prefix.trim()}\\s`, 'i').test(source.subject) ? source.subject : prefix + source.subject;
  if (kind === 'forward') return { kind, source, to: [], cc: [], subject, body: '' };
  const sender = (source.replyTo.length ? source.replyTo : [source.from]).map(address => address.email);
  const to = kind === 'replyAll' ? unique([...sender, ...source.to.map(address => address.email)], me) : unique(sender, me);
  const cc = kind === 'replyAll' ? unique(source.cc.map(address => address.email), me).filter(email => !to.includes(email)) : [];
  return { kind, source, to: to.length ? to : unique(sender, ''), cc, subject, body: '' };
}

/** Whether anything was written into it: one that was only opened is nothing to keep. */
export function written({ kind, source, to, cc, subject, body }: Draft, me: string): boolean {
  const start = draftFor(kind, source, me);
  return body.trim() !== '' || subject !== start.subject || to.join() !== start.to.join() || cc.join() !== start.cc.join();
}

/** The original as plain text: its own text part, else the words of its HTML. */
export function sourceText(source: GoogleMessage): string {
  const own = [source.text, source.quoted].filter(Boolean).join('\n\n');
  if (own || source.html === null) return own;
  return new DOMParser().parseFromString(source.html, 'text/html').body.textContent?.replace(/\n{3,}/g, '\n\n').trim() ?? '';
}

/** What travels under the user's words: the quoted original for a reply, the original's header and text for a forward. */
export function sentBody(draft: Draft): string {
  const source = draft.source;
  if (source === null) return draft.body;
  if (draft.kind === 'forward') {
    return `${draft.body}\n\n---------- Forwarded message ---------\nFrom: ${named(source.from)}\nDate: ${fullTime(source.date)}\nSubject: ${source.subject}\n`
      + `To: ${source.to.map(named).join(', ')}\n\n${sourceText(source)}`;
  }
  const quoted = sourceText(source).split('\n').map(line => `> ${line}`).join('\n');
  return `${draft.body}\n\nOn ${fullTime(source.date)}, ${named(source.from)} wrote:\n${quoted}`;
}

export const draftTitle: Record<DraftKind, string> = { new: 'New message', reply: 'Reply', replyAll: 'Reply all', forward: 'Forward' };
export const draftNoun: Record<DraftKind, string> = { new: 'message', reply: 'reply', replyAll: 'reply', forward: 'forward' };

export const gmailLink = (email: string, threadId: string) => `https://mail.google.com/mail/?authuser=${encodeURIComponent(email)}#all/${encodeURIComponent(threadId)}`;
