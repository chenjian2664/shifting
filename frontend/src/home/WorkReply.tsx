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
import { createContext, useContext, useRef, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { Send, Sparkle } from 'lucide-react';
import { Button } from '@shifting/ui/slate';
import { relativeTime } from '@shifting/ui/relativeTime';
import Avatar from '../Avatar';
import { renderMarkdown } from '../agents/markdown';
import type { AgendaTargetDto } from '../types';
import { AI_DRAFT, YOU, dropWords, keepWords, pickedWording, useCommentWords } from './commentWords';
import { WORK_HOLD, actingOf, hold, usePageHolds, useShowsHold, type HoldSubject } from './hold';
import { HoldSign } from './HoldSign';
import { ReplyBox, caretAtEnd } from './ReplyBox';
import { StepSays } from './WorkStep';

/** What someone wrote, with who and when over it. `children` stand after those, such as the line it is about. */
export function Said({ who, avatarUrl, at, text, repo, on = false, onPick, answer = `Reply to ${who}`, children }: {
  who: string;
  avatarUrl: string | null;
  at: string | null;
  text: string;
  repo: string;
  on?: boolean;
  /** Picks it as the one to answer, by a press anywhere on it, or by a button that only the keyboard and screen readers find. */
  onPick?: () => void;
  /** What that button says, as the box does once it is picked. */
  answer?: string;
  children?: ReactNode;
}) {
  // A press that opens one of its links, or marks some of its words, does only that.
  const pick = onPick && ((event: MouseEvent) => { if ((event.target as Element).closest('a, button') === null && window.getSelection()?.isCollapsed !== false) onPick(); });
  return (
    <article className={`mw-ask${on ? ' is-on' : ''}${onPick === undefined ? '' : ' is-choice'}`} onClick={pick}>
      {onPick !== undefined && <button type="button" className="mw-ask__pick" aria-pressed={on} aria-label={answer} onClick={onPick} />}
      <Avatar login={who} avatarUrl={avatarUrl} size={24} />
      <div>
        <div className="mw-ask__head"><span>{who}</span><time dateTime={at ?? undefined}>{relativeTime(at, { suffix: false })}</time>{children}</div>
        <div className="mw-ask__text">{renderMarkdown(text, repo)}</div>
      </div>
    </article>
  );
}

/** What the reply to `to` waits under, which the box of `id` sends. */
export const replyHold = (id: string, to: string): string => `${WORK_HOLD}${id}:${to}`;

/** The route to the details a box is in, for a reply that stopped once they were left. */
export const DetailsLink = createContext<string | undefined>(undefined);

/** At the end of a question the user answered here. */
export const ReplySent = () => <span role="status"><StepSays acting={{ phase: 'done', label: 'Reply sent', at: 0 }} /></span>;

/** The box beside the list that posts the user's words after five seconds with Undo, and keeps them until they are posted. Mount it once for each `id`. */
export function WorkReply({ id, to, what, label, placeholder, submit, subject, target, place, viewer, draft = null, inputRef, post }: {
  /** What the words answer: they are kept under it, so they can never be sent anywhere else. */
  id: string;
  /** The very comment the user reads over the box, which the reply is to. */
  to: string;
  what: 'reply' | 'comment';
  label: string;
  placeholder: string;
  /** What the button that posts them says. */
  submit: string;
  subject: Pick<HoldSubject, 'verdict' | 'itemKey'>;
  target: AgendaTargetDto;
  /** Where they are posted, as "Posts on … as …" says it. */
  place: string;
  viewer: string | null;
  /** The reply Shifting drafted, which goes in the box when asked for. */
  draft?: string | null;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  post: (text: string) => Promise<void>;
}) {
  const held = usePageHolds('work').findLast(({ key }) => key.startsWith(replyHold(id, '')));
  useShowsHold(`${WORK_HOLD}${id}`);
  const link = useContext(DetailsLink);
  const acting = held === undefined || held.phase === 'done' ? undefined : actingOf(held);
  const kept = useCommentWords(id, { by: YOU, text: '' }, null);
  // What is being posted stays in its box until it is there, though its words are let go by then.
  const sent = useRef(kept);
  if (acting?.phase !== 'running') sent.current = kept;
  const words = sent.current;
  const text = words.versions[words.at].text.trim();
  const send = () => {
    if (text === '' || acting !== undefined) return;
    hold(replyHold(id, to), { pending: `Sending ${what}`, done: what === 'reply' ? 'Reply sent' : 'Comment sent', icon: Send, tone: 'link' }, { ...subject, by: 'My work', reply: text, link }, async () => {
      await post(text);
      dropWords(id);
    });
  };
  return <div data-main-composer="">
    <ReplyBox label={label} placeholder={placeholder} target={target} words={words} busy={acting !== undefined} inputRef={inputRef} onWords={next => keepWords(id, next)} onSubmit={send}>
      {viewer !== null && <span className="mw-posts mw-cut">Posts on {place} as {viewer}</span>}
      {acting !== undefined ? <span className="card-acting" role="status"><HoldSign acting={{ ...acting, onUndo: () => { acting.onUndo(); caretAtEnd(inputRef); } }} /></span> : <>
        {draft !== null && <Button variant="ghost" size="sm" type="button" title="Puts the reply Shifting drafted in the box. Nothing is posted."
          onClick={() => { keepWords(id, pickedWording(words, { by: AI_DRAFT, text: draft }, null)); caretAtEnd(inputRef); }}><Sparkle aria-hidden="true" />Draft reply</Button>}
        <Button size="sm" type="button" disabled={text === ''} onClick={send}>{submit}</Button>
      </>}
    </ReplyBox>
    {held?.phase === 'failed' && <p className="mw-error" role="alert">{held.error}</p>}
  </div>;
}
