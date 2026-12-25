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

import type { TimelineTone } from '@shifting/ui/slate';
import type { TimelineEntry } from '../types';
import { DEV, REVIEWER, askedWords } from './askInCard';

/** Which Lucide icon a node draws. */
export type EventIcon = 'ask' | 'agent' | 'reviewer' | 'assistant' | 'question' | 'approval' | 'decided' | 'denied' | 'stopped' | 'review' | 'commands' | 'plan' | 'notice'
  | 'slack' | 'ticket' | 'mail' | 'started';

export type EventAttachment =
  | { kind: 'quote'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'decision'; answer: string }
  | { kind: 'commands'; lines: string[] };

/** One Slate timeline event: actor + verb + object, then the time, with at most one attachment. */
export type TimelineEventView = {
  icon: EventIcon;
  tone: TimelineTone;
  actor?: string;
  action: string;
  attachment?: EventAttachment;
};

const quote = (text: string): EventAttachment | undefined => text.trim() === '' ? undefined : { kind: 'quote', text: text.trim() };
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** Says which work's history changed, in a set of its keys as `detail`. */
export const HISTORY_CHANGED = 'shifting:decision-history';
/** What a pull request's history goes by. */
export const pullWork = (workspaceId: string, repo: string, number: number): string => `pr:${workspaceId}:${repo.toLowerCase()}#${number}`;

/** Each row once, newest first. */
export function timelineRows(entries: TimelineEntry[]): TimelineEntry[] {
  const unique = new Map<string, TimelineEntry>();
  for (const entry of entries) {
    if (Number.isFinite(Date.parse(entry.at))) unique.set(entry.id, entry);
  }
  // A reply can also be the turn's report or the answer to a card message.
  const rows = [...unique.values()];
  const answer = (entry: TimelineEntry) => `${Date.parse(entry.at)}:${entry.text}`;
  const replies = new Set(rows.filter(row => row.id.startsWith('finished:') || row.id.startsWith('review-message:')).map(answer));
  return rows.filter(row => !(row.id.startsWith('talk:') || row.id.startsWith('report:')) || !replies.has(answer(row)))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id));
}

/** What passed between the user and their agents: nobody else sees it. What the user did on a card may have reached the host. */
const PRIVATE = /^(started|request|finished|report|question|failed|approval|resolved|step|discussion|review-message|talk|review-stopped|review-result|activity):/;
export const isPrivate = ({ id, label }: TimelineEntry): boolean => PRIVATE.test(id) || (id.startsWith('decision:') && label === 'You answered');

/** The user's answer to a card on which an agent asked to write as them, such as "You let the dev agent comment on DEMO-7". */
const ANSWERED = /^You (let|did not let) the dev agent (.+)$/;
/** Whether something went out as the user: a step of a pull request, or what they let an agent write on a ticket or to people. */
export const isSent = ({ id, label, links = [] }: TimelineEntry): boolean => id.startsWith('step:') || (id.startsWith('resolved:') && ANSWERED.exec(label)?.[1] === 'let' && links.length > 0);

/** A step goes by what it wrote on or made. The people an email went to have no kind of their own. */
const STEP_ICONS: Partial<Record<string, EventIcon>> = { slack: 'slack', jira: 'ticket', link: 'mail', task: 'started' };

/**
 * Rows keep their kind in the id's prefix and their actor in the label; the backend stores label and text. Rows this does not know
 * read as their label with the text quoted, as before.
 */
export function timelineEvent({ id, label, text, links }: TimelineEntry): TimelineEventView {
  const prefix = id.slice(0, id.indexOf(':') + 1);
  switch (prefix) {
    case 'request:': return { icon: 'ask', tone: 'neutral', actor: label.startsWith('Shifting') ? 'Shifting' : 'You', action: 'asked Dev agent', attachment: quote(text) };
    case 'finished:':
      return label === 'Review finished'
        ? { icon: 'review', tone: 'neutral', actor: 'Reviewer', action: 'finished a private review', attachment: quote(text) }
        : { icon: 'agent', tone: 'neutral', actor: label === 'Dev agent' ? 'Dev agent' : label, action: 'answered', attachment: quote(text) };
    case 'report:': return { icon: 'agent', tone: 'neutral', actor: 'Dev agent', action: 'reported', attachment: quote(text) };
    case 'question:': return { icon: 'question', tone: 'neutral', actor: 'Dev agent', action: 'asked a question', attachment: quote(text) };
    case 'failed:': return { icon: 'stopped', tone: 'destructive', actor: 'Dev agent', action: 'stopped', attachment: quote(text) };
    case 'approval:':
      if (label === 'Question') return { icon: 'question', tone: 'neutral', actor: 'Dev agent', action: 'asked a question', attachment: quote(text) };
      return label.startsWith('Wants to ') ? { icon: 'approval', tone: 'neutral', actor: DEV.name, action: lower(label) }
        : { icon: 'approval', tone: 'neutral', actor: 'Dev agent', action: 'wants to run a command', attachment: { kind: 'code', text: firstLine(text) } };
    case 'resolved:': return resolved(label, text);
    case 'step:': return answered(label, text) ?? { icon: STEP_ICONS[links?.[0]?.kind ?? ''] ?? 'notice', tone: 'neutral', actor: 'Shifting', action: lower(label), attachment: quote(text) };
    case 'decision:': return receipt(label, text);
    case 'discussion:':
    case 'review-message:':
    case 'talk:': return message(prefix, label, text);
    case 'review-stopped:': return { icon: 'stopped', tone: 'destructive', actor: 'Reviewer', action: 'stopped a review', attachment: quote(text) };
    case 'review-result:': return { icon: 'review', tone: 'neutral', actor: 'Reviewer', action: 'finished a private review', attachment: quote(text) };
    case 'activity:': return activity(label, text);
    default: return notice(label, text);
  }
}

function firstLine(text: string): string {
  return text.split('\n').find(line => line.trim() !== '')?.trim() ?? text;
}

/** What the user let an agent write or not, with its words. */
function answered(label: string, text: string): TimelineEventView | undefined {
  const [, answer, write] = ANSWERED.exec(label) ?? [];
  return write === undefined ? undefined : { icon: answer === 'let' ? 'approval' : 'denied', tone: 'decision', actor: 'You', action: `${answer} ${DEV.name} ${write}`, attachment: quote(text) };
}

function resolved(label: string, text: string): TimelineEventView {
  const written = answered(label, text);
  if (written !== undefined) return written;
  if (label === 'You answered') return { icon: 'decided', tone: 'decision', actor: 'You', action: 'decided', attachment: { kind: 'decision', answer: text } };
  if (label === 'Denied') return { icon: 'denied', tone: 'decision', actor: 'You', action: 'denied a command', attachment: { kind: 'code', text: firstLine(text) } };
  if (label === 'Allowed once') return { icon: 'approval', tone: 'decision', actor: 'You', action: 'allowed a command once', attachment: { kind: 'code', text: firstLine(text) } };
  if (label === 'Allowed for this task') {
    return { icon: 'approval', tone: 'decision', actor: 'You', action: 'allowed a command for this task', attachment: { kind: 'code', text: firstLine(text) } };
  }
  if (label.startsWith('Allowed by ')) {
    return { icon: 'approval', tone: 'neutral', action: `Your rule ${label.slice('Allowed by '.length)} allowed a command automatically`,
      attachment: { kind: 'code', text: firstLine(text) } };
  }
  if (label === 'Cancelled') return { icon: 'notice', tone: 'neutral', action: 'The request was cancelled', attachment: quote(text) };
  if (label === 'Expired') return { icon: 'notice', tone: 'neutral', action: 'The request expired unanswered', attachment: quote(text) };
  return notice(label, text);
}

/** What the user did on a card, written when its action settled. */
function receipt(label: string, text: string): TimelineEventView {
  if (label === 'You answered') return { icon: 'decided', tone: 'decision', actor: 'You', action: 'decided', attachment: { kind: 'decision', answer: text } };
  if (label === 'Action failed') return { icon: 'stopped', tone: 'destructive', action: 'Your action failed', attachment: quote(text) };
  return { icon: 'decided', tone: 'decision', actor: 'You', action: lower(label), attachment: text === label ? undefined : quote(text) };
}

function message(prefix: string, label: string, text: string): TimelineEventView {
  if (label === 'You asked privately') {
    // A discussion is with the task's agent and a review's talk with its reviewer; a card's words say who they went to.
    const { to, words } = askedWords(text);
    const who = prefix === 'discussion:' ? DEV : prefix === 'review-message:' ? REVIEWER : to;
    return { icon: 'ask', tone: 'neutral', actor: 'You', action: `asked ${who.name}`, attachment: quote(prefix === 'talk:' ? words : text) };
  }
  if (label === 'Reply failed') return { icon: 'stopped', tone: 'destructive', action: 'A private reply failed', attachment: quote(text) };
  const from = label.endsWith(' · Private reply') ? label.slice(0, -' · Private reply'.length) : label === 'Private reply' ? 'Dev agent' : label;
  const assistant = from === 'Assistant';
  return { icon: assistant ? 'assistant' : from === REVIEWER.name ? 'reviewer' : 'agent', tone: assistant ? 'brand' : 'neutral', actor: from, action: 'answered', attachment: quote(text) };
}

function activity(label: string, text: string): TimelineEventView {
  if (label === 'Plan') return { icon: 'plan', tone: 'neutral', actor: 'Dev agent', action: 'updated its plan', attachment: quote(text) };
  if (label === 'Agent update') return { icon: 'agent', tone: 'neutral', actor: 'Dev agent', action: 'posted an update', attachment: quote(text) };
  const lines = text.split('\n').map(line => line.trim()).filter(Boolean);
  return { icon: 'commands', tone: 'neutral', actor: 'Dev agent', action: lower(label), attachment: lines.length === 0 ? undefined : { kind: 'commands', lines } };
}

function notice(label: string, text: string): TimelineEventView {
  const failed = /fail|stopped|error/i.test(label);
  return { icon: failed ? 'stopped' : 'notice', tone: failed ? 'destructive' : 'neutral', action: label, attachment: quote(text) };
}
