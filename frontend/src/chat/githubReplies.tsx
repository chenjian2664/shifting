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
import { useEffect, useSyncExternalStore } from 'react';
import { MessageSquare } from 'lucide-react';
import { checkedChatAction, hiddenBy, type ChatAction, type ChatMessage } from '@shifting/remote/contracts';
import { SystemMessage } from '@shifting/ui/slate';
import { errorMessage } from '../errorMessage';
import { openWebLink, type GitHubReference } from '../githubReference';
import { createListeners } from '../listeners';
import type { DesktopGitHubViewer, PullRequestDetailDto, PullTimelinePayloadDto } from '../types';
import { chatSession, currentChat, onChatEvent, onChatReset, useChat, whenSent } from './chatStore';
import { itemKey, linksOf } from './links';
import type { LogRow } from './model';
import { isDiscarded } from './NotSent';

export type Review = DesktopGitHubViewer & { reference: GitHubReference; comment: number; start: number };
type Send = Extract<ChatAction, { kind: 'send' }>;
type Receipt = { login: string; target: string };
type Posted = { url: string };
type Reply = 'waiting' | 'posting' | Posted | { failure: string } | Receipt;
const replies = new Map<string, Reply>();
const { subscribe, notify } = createListeners();
onChatReset(() => replies.clear());
const keyOf = (membership: string, id: string) => `shifting.chat-reply ${membership} ${id}`;

function hold(key: string, reply?: Reply): void {
  if (reply === undefined) replies.delete(key);
  else replies.set(key, reply);
  notify();
}

function forget(key: string): void {
  try { window.localStorage.removeItem(key); }
  catch { /* If storage is unavailable the notice can appear again. */ }
  hold(key);
}

/** An unfinished write needs manual review. A finished one can safely retry just the chat link. */
function status(key: string): Reply | undefined {
  const live = replies.get(key);
  if (live !== undefined) return live;
  try {
    const id = key.slice(key.lastIndexOf(' ') + 1);
    const valid = (url: unknown): url is string => checkedChatAction({ kind: 'posted', id, url }) !== null;
    const saved = JSON.parse(window.localStorage.getItem(key) ?? 'null') as Partial<Receipt & Posted> | null;
    if (valid(saved?.url)) {
      const posted = { url: saved.url };
      replies.set(key, posted);
      return posted;
    }
    if (typeof saved?.login !== 'string' || !valid(saved.target)) return;
    const receipt = { login: saved.login, target: saved.target };
    replies.set(key, receipt);
    return receipt;
  }
  catch { return; }
}

function confirm(membership: string, id: string, url: string): void {
  void window.bridge.chat({ kind: 'posted', id, url }, { membership }).catch(() => undefined);
}

/** The main window follows acknowledgements even when the thread is no longer mounted. */
export function useReviewReceipts(): void {
  const membership = useChat(state => state.membership);
  useEffect(() => {
    if (membership === undefined) return;
    const prefix = keyOf(membership, '');
    const restore = () => {
      const { link, catching, membership: owner } = currentChat();
      if (link !== 'connected' || catching || owner !== membership) return;
      try {
        const storage = window.localStorage;
        for (let i = 0; i < storage.length; i++) {
          const key = storage.key(i);
          if (key?.startsWith(prefix)) status(key);
        }
      }
      catch { /* Receipts from this window are still available in memory. */ }
      for (const [key, reply] of replies) {
        if (!key.startsWith(prefix) || typeof reply !== 'object' || !('url' in reply)) continue;
        confirm(membership, key.slice(prefix.length), reply.url);
      }
    };
    restore();
    return onChatEvent(event => {
      if (currentChat().membership !== membership) return;
      if (event.kind === 'caughtUp') restore();
      if (event.kind !== 'messages') return;
      const me = currentChat().conversations[event.conversation]?.members[0]?.github.id;
      for (const message of event.messages) {
        if (message.from.id === me && (message.deleted || message.posted !== undefined)) {
          const key = keyOf(membership, message.id);
          if (replies.has(key)) forget(key);
        }
      }
    });
  }, [membership]);
}

/** The comment a review thread starts with, which is the one GitHub takes replies to. */
export const threadStart = (payload: PullTimelinePayloadDto | undefined): number | null => (payload?.comments.find(comment => comment.inReplyToId === null) ?? payload?.comments[0])?.remoteId ?? null;

export async function sendWithReview(action: Send, review: Review, send: (action: Send) => Promise<boolean>): Promise<boolean> {
  const { membership } = currentChat();
  if (membership === undefined) throw new Error('Wait for chat to confirm your account.');
  const session = chatSession();
  const { owner, repo, number } = review.reference;
  const key = keyOf(membership, action.id);
  const receipt = { login: review.login, target: `https://github.com/${owner}/${repo}/pull/${number}#discussion_r${review.start}` };
  if (checkedChatAction({ kind: 'posted', id: action.id, url: receipt.target }) === null) throw new Error('Check the GitHub review link first.');
  // Save only the destination and sign-in. Chat already owns the message and its retry policy.
  window.localStorage.setItem(key, JSON.stringify(receipt));
  hold(key, 'waiting');
  const stop = new AbortController();
  const echo = whenSent(action, stop.signal);
  let sent = false;
  try { sent = await send(action); }
  finally {
    if (!sent) {
      stop.abort();
      forget(key);
    }
  }
  if (sent) void echo.then(delivery => {
    if (session !== chatSession()) return;
    if (delivery === null || delivery.message.deleted || delivery.message.posted !== undefined) forget(key);
    else if (isDiscarded(action.id)) hold(key, receipt);
    else return post(membership, session, action, delivery.message, review, receipt);
  });
  return sent;
}

async function post(membership: string, session: number, action: Send, message: ChatMessage, review: Review, receipt: Receipt): Promise<void> {
  const { id, text, conversation, thread } = action;
  const key = keyOf(membership, id);
  const { reference, start } = review;
  const { owner, repo, number } = reference;
  // The reply can change during the profile check or the write. An unloaded thread still has its original echo.
  const pending = () => {
    if (session !== chatSession()) return false;
    const topic = currentChat().conversations[conversation ?? ''];
    const latest = topic?.threads[thread ?? '']?.messages.find(each => each.id === id) ?? message;
    if (latest.deleted || latest.posted !== undefined) {
      forget(key);
      return false;
    }
    if ([message, latest].some(each => each.from.id !== topic?.members[0]?.github.id || each.thread !== thread || each.text !== text)) {
      hold(key, receipt);
      return false;
    }
    return true;
  };
  const viewer = await window.bridge.getDesktopGitHubViewer().catch(() => null);
  if (!pending()) return;
  const topic = currentChat().conversations[conversation ?? ''];
  const root = topic?.messages.find(each => each.id === thread) ?? topic?.past?.messages.find(each => each.id === thread);
  const links = topic === undefined || root === undefined || hiddenBy(currentChat().people, topic, root) !== null ? [] : linksOf(root).filter(link => link.kind === 'comment');
  if (isDiscarded(id) || viewer?.accountId !== review.accountId || viewer.login !== review.login || links.length !== 1 || links[0].comment !== review.comment || itemKey(links[0].reference) !== itemKey(reference)) {
    hold(key, receipt);
    return;
  }
  hold(key, 'posting');
  let detail: PullRequestDetailDto;
  try { detail = await window.bridge.replyToReviewComment(`${owner}/${repo}`, number, start, text, { desktopAccountId: review.accountId }); }
  catch (failure) {
    if (pending()) hold(key, { failure: errorMessage(failure) });
    return;
  }
  // A switch during the provider call must not lose the original owner's link.
  const active = session === chatSession();
  if (active && !pending()) return;
  const words = (body: string | null) => body?.replace(/\r\n/g, '\n').trim();
  const mine = detail.recentActivity.flatMap(({ payload }) => payload.comments)
    .filter(comment => comment.inReplyToId === start && comment.actor?.toLowerCase() === review.login.toLowerCase() && words(comment.body) === words(text))
    .flatMap(({ remoteId }) => remoteId !== null && Number.isSafeInteger(remoteId) && remoteId > 0 ? [remoteId] : []);
  if (detail.repo.toLowerCase() !== `${owner}/${repo}`.toLowerCase() || detail.number !== number || mine.length === 0) {
    if (active) hold(key, receipt);
    return;
  }
  const url = `https://github.com/${owner}/${repo}/pull/${number}#discussion_r${Math.max(...mine)}`;
  try { window.localStorage.setItem(key, JSON.stringify({ url })); }
  catch { /* Keep the link in memory until chat confirms delivery. */ }
  if (active) {
    hold(key, { url });
    confirm(membership, id, url);
  }
}

/** Under a message in a thread, including an outbox restored after a restart. */
export function GitHubReplyLine({ message, you }: { message: LogRow['message']; you: number }) {
  const membership = useChat(state => state.membership);
  const key = membership !== undefined && message.from.id === you ? keyOf(membership, message.id) : undefined;
  const reply = useSyncExternalStore(subscribe, () => key === undefined ? undefined : status(key), () => undefined);
  useEffect(() => {
    if (key !== undefined && (message.deleted || message.posted !== undefined)) forget(key);
  }, [key, message.deleted, message.posted]);
  const url = message.posted ?? (typeof reply === 'object' && 'url' in reply ? reply.url : undefined);
  if (message.deleted || url === undefined && (reply === undefined || reply === 'waiting')) return null;
  return <SystemMessage icon={<MessageSquare />} className={message.from.id === you ? 'is-mine' : undefined}>{url !== undefined
    ? <>{message.from.id === you ? 'You' : message.from.login} also posted this to the review thread on <a href={url} onClick={event => { event.preventDefault(); void openWebLink(url); }}>#{/\/pull\/(\d+)/.exec(url)?.[1]}</a></>
    : typeof reply === 'object' && 'target' in reply ? <>GitHub reply interrupted for {reply.login}. <a href={reply.target} onClick={event => { event.preventDefault(); void openWebLink(reply.target); }}>Check the review thread</a> before posting again. <button type="button" onClick={() => { if (key !== undefined) forget(key); }}>Dismiss</button></>
      : typeof reply === 'object' && 'failure' in reply ? <span className="chat-error" role="alert">Not posted on GitHub: {reply.failure}</span> : 'Posting on GitHub…'}</SystemMessage>;
}
