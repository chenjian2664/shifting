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
import { list, object, oneOf, optionalText, text } from './wireParse';

/** A thread in Slack, an email or a talk with the Assistant that belongs to a pull request's work. */
export type PullMessage = {
  key: string;
  /** What it is a part of: a question and an answer that went out from here are both one thread. */
  conversation: string;
  kind: 'slack' | 'mail' | 'talk';
  /** Its first words, or the email's subject. */
  title: string;
  /** Who wrote it and where, such as "ana in #uploads". */
  who: string;
  /** The work came from it, a task read it, or it went out from here. */
  how: 'ASKED' | 'READ' | 'SENT';
  at: string;
  /** Where it opens on the web, or the page of a talk here. */
  address: string | null;
  /** Where to answer in Slack. */
  place: SlackPlace | null;
  /** When others wrote after the user's own last word there. */
  answers: string[];
};

export type SlackPlace = { team: string; channel: string; thread: string | null; to: string };

export type MessageBridge = {
  /** Answers with what is kept; what others wrote meanwhile is read behind the answer, seldom while a page only stays open and asks `automatic`ally. */
  getPullMessages: (workspaceId: string, number: number, automatic: boolean) => Promise<PullMessage[]>;
};

export function parsePullMessages(value: unknown): PullMessage[] {
  return list(value, 'messages', entry => {
    const message = object(entry, 'message');
    const place = message.place == null ? null : object(message.place, 'message place');
    return {
      key: text(message.key, 'message'), conversation: text(message.conversation, 'conversation'), kind: oneOf(message.kind, ['slack', 'mail', 'talk'] as const, 'message kind'), title: text(message.title, 'message title'), who: text(message.who, 'message author'),
      how: oneOf(message.how, ['ASKED', 'READ', 'SENT'] as const, 'message origin'), at: text(message.at, 'message time'), address: optionalText(message.address, 'message address'),
      place: place === null ? null : { team: text(place.team, 'Slack workspace'), channel: text(place.channel, 'channel'), thread: optionalText(place.thread, 'thread'), to: text(place.to, 'message place') },
      answers: list(message.answers, 'answers', at => text(at, 'answer time')),
    };
  });
}
