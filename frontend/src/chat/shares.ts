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
import { useMemo, useSyncExternalStore } from 'react';
import { hiddenBy, type ChatConversation, type ChatMessage, type ChatState, type ChatWork } from '@shifting/remote/contracts';
import { keptMap } from '../home/keptMap';
import { createListeners } from '../listeners';
import { onChatReset, useChat } from './chatStore';
import { itemKey, linksOf, topicAbout } from './links';
import { other, topicShort } from './model';
import type { SharedWork, WorkSource } from './sharedWork';

// The window's copy of what this Mac shows of its work, and where: main keeps it and says it.
let shares: SharedWork[] = [];
let started = false;
const { subscribe: listen, notify } = createListeners();
const take = (next: SharedWork[]): void => { shares = next; notify(); };
onChatReset(() => take([]));

function subscribe(listener: () => void): () => void {
  if (!started) {
    started = true;
    // A window whose bridge has none of it (a test's, say) shows none.
    Promise.resolve().then(async () => {
      window.bridge.onSharedWork(take);
      const before = shares;
      const snapshot = await window.bridge.getSharedWork();
      if (shares === before) take(snapshot);
    }).catch(() => undefined);
  }
  return listen(listener);
}

/** The newest first. */
export const useShares = (): SharedWork[] => useSyncExternalStore(subscribe, () => shares, () => shares);

export const sameWork = (one: WorkSource, next: WorkSource): boolean => one.kind === 'task' && next.kind === 'task' ? one.taskId === next.taskId
  : one.kind === 'review' && next.kind === 'review' ? one.reviewId === next.reviewId : one.kind === next.kind && one.kind === 'person';

/** Two members of a group can use the same Mac. Each decides separately who sees their progress. */
const chosen = keptMap('shifting.chat-share', 100, (value): value is boolean => typeof value === 'boolean');
export const sharesWith = (membership: string, conversation: string): boolean => chosen.get(`${membership} ${conversation}`) === true;
export const keepSharing = (membership: string, conversation: string, on: boolean): void => chosen.set(`${membership} ${conversation}`, on);

/** A chat as it's named where it's one of several, and how many see what goes there when that's more than one. */
export const chatName = ({ groups }: ChatState, conversation: ChatConversation): { name: string; people?: number } => {
  if (conversation.topic === undefined) return { name: other(conversation).login };
  const group = groups[conversation.topic.group];
  const topic = group?.general === conversation.id ? '' : ` · ${topicShort(conversation.topic.name)}`;
  return { name: `${group?.name ?? 'Group'}${topic}`, people: group?.people.length };
};

/** The chats a pull request was mentioned in, the last one first: only they can see how far work on it is. */
export function chatsAbout({ conversations, people }: Pick<ChatState, 'conversations' | 'people'>, pull: string): ChatConversation[] {
  if (people?.work !== true) return [];
  const key = pull.toLowerCase();
  return Object.values(conversations).filter(({ status, memo }) => status === 'open' && memo === undefined).flatMap(conversation => {
    const mentions = (message: ChatMessage) => hiddenBy(people, conversation, message) === null
      && linksOf(message).some(link => link.kind !== 'page' && itemKey(link.reference) === key);
    let at = conversation.messages.findLast(mentions)?.sentAt;
    for (const thread of Object.values(conversation.threads)) {
      const reply = thread.messages.findLast(mentions);
      if (reply !== undefined && (at === undefined || reply.sentAt > at)) at = reply.sentAt;
    }
    if (at === undefined && conversation.topic !== undefined && conversation.messages.length > 0) {
      const about = topicAbout(conversation.topic.name);
      if (about !== null && itemKey(about.reference) === key) at = conversation.messages[0].sentAt;
    }
    return at === undefined ? [] : [{ conversation, at }];
  }).sort((one, next) => next.at - one.at).map(({ conversation }) => conversation);
}

export function useChatsAbout(pull: string | null): ChatConversation[] {
  const conversations = useChat(state => state.conversations);
  const people = useChat(state => state.people);
  return useMemo(() => pull === null ? [] : chatsAbout({ conversations, people }, pull), [conversations, people, pull]);
}

/** The people here by their names on GitHub, for whom some work is; who isn't in the chat hears nothing of it. */
export function peopleIn({ groups }: ChatState, conversation: ChatConversation, logins: readonly (string | null | undefined)[]): number[] {
  const names = new Set(logins.map(login => login?.toLowerCase()));
  const people = conversation.topic === undefined ? conversation.members : groups[conversation.topic.group]?.people ?? [];
  return people.filter(({ github }) => github.id !== conversation.members[0]?.github.id && names.has(github.login.toLowerCase())).map(({ github }) => github.id);
}

/** Shows how far this work is in that chat from now on. */
export const shareWork = (conversation: string, source: WorkSource, about: Pick<ChatWork, 'kind' | 'pull'> & Partial<ChatWork>, since?: number): Promise<string> =>
  window.bridge.shareWork({ conversation, source, since, about: { kind: about.kind, pull: about.pull, comments: about.comments ?? [], whom: about.whom ?? [], again: about.again ?? false } });

export const pullName = (reference: Parameters<typeof itemKey>[0]): string => `${reference.owner}/${reference.repo}#${reference.number}`;
