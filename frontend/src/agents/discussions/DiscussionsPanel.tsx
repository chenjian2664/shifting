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


import { Button, Failure, Loading, WaitButton } from '@shifting/ui/slate';
import React, { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { FileChips, sentFiles } from '../../assistant/MessageFiles';
import { useQuestionFiles } from '../../assistant/questionFiles';
import Composer from '../../Composer';
import { unsentWords, useReviewDraft } from '../../pulls/ReviewDrafts';
import { useAsyncAction } from '../../useAsyncAction';

import { relativeTime } from '@shifting/ui/relativeTime';
import { AttachButton } from '../AddWork';
import { renderMarkdown } from '../markdown';
import { ProviderAvatar } from '../ProviderIcon';
import type { TranscriptTurn } from '../transcript';
import { ANSWERING_ELSEWHERE, type DiscussionMessageDto, type TaskDiscussionDto } from './contracts';
import { discussionLabel, replyCount, retryTarget } from './DiscussionFooter';
import { DiscussionLesson } from './DiscussionLesson';
import type { TaskDiscussions } from './useTaskDiscussions';

const JUMP = (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M13 3 6 10M13 3H8.6M13 3v4.4M12 10.5v2a.5.5 0 0 1-.5.5h-8a.5.5 0 0 1-.5-.5v-8a.5.5 0 0 1 .5-.5h2"
      stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const LOCK = (
  <svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ flex: 'none' }}>
    <rect x="3.5" y="7" width="9" height="6" rx="1.5" stroke="currentColor" strokeWidth="1.4" />
    <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" stroke="currentColor" strokeWidth="1.4" />
  </svg>
);

function status(discussion: TaskDiscussionDto): { label: string; kind: string; dot: boolean } | null {
  if (discussion.pending) return { label: 'Waiting', kind: 'is-waiting', dot: true };
  if (retryTarget(discussion) !== null) return { label: 'Failed', kind: 'is-failed', dot: false };
  if (discussion.resolved) return { label: 'Done', kind: 'is-done', dot: false };
  return null;
}

/** One question or one answer, with the speaker its rail and avatar name. */
function Message({ message, lane, repository }: { message: DiscussionMessageDto; lane: string; repository?: string | null }): React.ReactElement {
  const reader = message.author === 'USER';
  return (
    <div className={`agt-disc-msg${reader ? ' is-reader' : ''}`}>
      {reader ? <span className="agt-disc-msg__avatar">Y</span> : <ProviderAvatar id={lane} size={18} />}
      <div className="agt-disc-msg__main">
        <div className="agt-disc-msg__byline">
          <span>{reader ? 'You' : 'Agent'}</span>
          {reader ? ` · ${relativeTime(message.createdAt)}` : ` · ${lane} · read-only`}
        </div>
        <FileChips files={sentFiles(message.files)} />
        <div className="agt-disc-msg__body">{renderMarkdown(message.body, repository)}</div>
      </div>
    </div>
  );
}

/**
 * One discussion in the panel.
 *
 * <p>The short passage label keeps the subject visible; its full text is available separately from the questions.
 */
export function DiscussionCard({ discussion, repository, siblings, discussions, open, onToggle, onJump, onHover }: {
  discussion: TaskDiscussionDto;
  /** `owner/repo` a bare `#1234` in the thread refers to. */
  repository?: string | null;
  siblings: TaskDiscussionDto[];
  discussions: TaskDiscussions;
  open: boolean;
  onToggle: () => void;
  /** Shows the passage this thread is about, or the whole answer when no thread is named. */
  onJump?: (target: { turnId: string; discussionId?: string }) => void;
  onHover?: (discussionId: string | null) => void;
}): React.ReactElement {
  const [draft, setDraft] = useReviewDraft(`reply:${discussion.id}`, '', unsentWords('task', discussion.taskId));
  const [replying, setReplying] = useState(draft !== '');
  const { busy, error, setError, run } = useAsyncAction();
  const readOnly = discussions.disabledReason;
  const pill = status(discussion);
  const label = discussionLabel(discussion, siblings);
  const replies = replyCount(discussion);
  const failure = discussion.pending ? null : retryTarget(discussion);
  const blocked = discussions.busy ? ANSWERING_ELSEWHERE : undefined;
  const asked = discussion.messages.find(message => message.author === 'USER');

  const reply = (open: boolean) => { setError(null); setReplying(open); };
  const box = useRef<HTMLTextAreaElement>(null);
  const files = useQuestionFiles(`discussion:${discussion.id}`, box);
  const learn = React.useContext(DiscussionLesson);
  const learning = learn?.matches(draft) === true;
  /** The press takes the keyboard into the box, behind the words that waited in it. A box that is open when its page is back leaves it alone. */
  const write = () => {
    flushSync(() => reply(true));
    box.current?.focus();
    box.current?.setSelectionRange(box.current.value.length, box.current.value.length);
  };
  const drop = () => { setDraft(''); files.clear(); reply(false); };
  const send = () => {
    const question = draft.trim();
    if (learning && learn?.start(question, () => { if (box.current?.value === draft) drop(); }, files.files, {
      context: [discussion.quote, ...discussion.messages.slice(-4).map(message => `${message.author}: ${message.body}`)].join('\n\n'),
    })) return;
    if (question === '' || busy || discussions.busy) return;
    void run(async () => {
      await files.send(added => added === undefined ? discussions.ask(discussion.id, question) : discussions.ask(discussion.id, question, added));
      // The card can have been opened again meanwhile, and other words written there. They were not asked yet.
      setDraft(now => now.trim() === question ? '' : now);
      reply(false);
    });
  };

  return (
    <div
      className={`agt-disc-card${open ? ' is-open' : ''}${discussion.resolved ? ' is-done' : ''}`}
      data-discussion={discussion.id}
      onMouseEnter={() => onHover?.(discussion.id)}
      onMouseLeave={() => onHover?.(null)}
    >
      <button className="agt-disc-card__head" type="button" aria-expanded={open} onClick={onToggle}>
        <span className="agt-disc-card__rail" />
        <span className="agt-disc-card__main">
          <span className={`agt-disc-card__quote${label.mono ? ' is-mono' : ''}`}>{label.text}</span>
          <span className="agt-disc-card__meta">
            <span className="agt-disc-card__who">
              {asked === undefined ? 'You' : `You · ${relativeTime(asked.createdAt)}`}
            </span>
            {pill !== null && (
              <span className={`agt-disc-pill-tag ${pill.kind}`}>
                {pill.dot && <span className="agt-disc-pill-tag__dot" />}
                {pill.label}
              </span>
            )}
            <span className="agt-disc-card__spacer" />
            <span className="agt-disc-card__count">{replies === 1 ? '1 reply' : `${replies} replies`}</span>
          </span>
          {!open && discussion.messages.length > 0 && (
            <span className="agt-disc-card__preview">{discussion.messages[discussion.messages.length - 1].body}</span>
          )}
        </span>
      </button>

      {open && (
        <div className="agt-disc-card__body">
          <details className="agt-disc-card__source">
            <summary>Selected passage</summary>
            <blockquote>{discussion.quote}</blockquote>
          </details>
          <div className="agt-disc-card__messages">
            {discussion.messages.map(message => (
              <Message key={message.id} message={message} lane={discussion.providerLane} repository={repository} />
            ))}
            {discussion.pending && (
              <div className="agt-disc-msg">
                <ProviderAvatar id={discussion.providerLane} size={18} />
                <div className="agt-disc-msg__main">
                  <div className="agt-disc-msg__byline"><span>Agent</span>{` · ${discussion.providerLane} · read-only`}</div>
                  <div className="agt-disc-msg__shimmer">Checking the passage and relevant context…</div>
                </div>
              </div>
            )}
          </div>

          {failure !== null && (
            <div className="agt-disc-fail" role="alert">
              <span>{failure.error ?? 'The answer was interrupted.'}</span>
              <WaitButton variant="outline" size="sm" className="text-foreground" busy={busy} disabled={readOnly !== null || discussions.busy} title={blocked}
                onClick={() => run(() => discussions.retry(discussion.id, failure.id))}>Retry</WaitButton>
            </div>
          )}

          {readOnly !== null ? <p className="agt-disc-card__closed">{readOnly}</p>
            : replying ? (
              <Composer variant="thin" className="agt-disc-reply" inputRef={box} aria-label="Reply" placeholder={learn ? 'Reply or /learn…' : 'Reply…'}
                value={draft} readOnly={busy} disabled={discussion.pending} onChange={event => setDraft(event.target.value)}
                onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); if (!busy) reply(false); } }}
                onSubmit={send} submitShortcut="mod-enter" busy={busy}
                submitEnabled={!busy && !discussion.pending && (learning || !discussions.busy) && draft.trim() !== ''}
                submitLabel={learning ? 'Start lesson' : 'Ask'} submitContent={learning ? 'Learn' : 'Ask'} submitTitle={learning ? undefined : blocked}
                onPaste={files.paste} header={files.chips} add={<AttachButton title="Add files or photos (⌘U)" enabled={!busy && !discussion.pending} onAttach={files.attach} />}
                notice={files.error !== null && <p className="assistant-error" role="alert">{files.error}</p>}
                end={<span className="agt-disc-reply__private">{LOCK}Private · reads code, never writes</span>}>
                <button className="agt-compose__chip" type="button" disabled={busy} onClick={drop}>Cancel</button>
              </Composer>
            ) : (
              <div className="agt-disc-card__actions">
                {!discussion.resolved && <Button variant="outline" size="sm" type="button" onClick={write}>Reply</Button>}
                <WaitButton variant="ghost" size="sm" busy={busy}
                  onClick={() => run(() => discussions.resolve(discussion.id, !discussion.resolved, discussion.version))}>
                  {discussion.resolved ? 'Reopen' : 'Mark done'}
                </WaitButton>
                <span className="agt-disc-card__spacer" />
                {onJump !== undefined && (
                  <button className="agt-disc-card__jump" type="button" title="Show passage in transcript"
                    aria-label="Show passage in transcript"
                    onClick={() => onJump({ turnId: discussion.turnId, discussionId: discussion.id })}>{JUMP}</button>
                )}
              </div>
            )}
          {error !== null && <div className="agt-disc-fail" role="alert"><span>{error}</span></div>}
        </div>
      )}
    </div>
  );
}

export function discussionTurnSummaries(turns: TranscriptTurn[]): { turnId: string; ordinal: number; synopsis: string }[] {
  return turns.flatMap(turn => turn.turnId === null || turn.answer === null || turn.ordinal < 1 ? [] : [{
    turnId: turn.turnId, ordinal: turn.ordinal, synopsis: turn.answer.text.replace(/\s+/g, ' ').trim().slice(0, 90),
  }]);
}

/**
 * Every discussion on the task, grouped by the answer it hangs under.
 *
 * <p>Groups run in transcript order and passages within a group in document order, not the order
 * the questions were asked, so the panel reads as a map of the answer rather than a log.
 */
export function DiscussionsPanel({ discussions, repository, turns, focus, onJump, onHover }: {
  discussions: TaskDiscussions;
  /** `owner/repo` a bare `#1234` in a thread refers to. */
  repository?: string | null;
  /** Turn ordinals and synopses for the answers on screen, for the sticky group headers. */
  turns?: { turnId: string; ordinal: number; synopsis: string }[];
  /**
   * The discussion a footer asked to see. It is a fresh object per request, so asking for the same
   * one twice opens it again after the reader has folded it.
   */
  focus?: { id: string } | null;
  onJump?: (target: { turnId: string; discussionId?: string }) => void;
  onHover?: (discussionId: string | null) => void;
}): React.ReactElement {
  const [openId, setOpenId] = useState<string | null>(focus?.id ?? null);
  const [asked, setAsked] = useState(focus);
  if (focus !== asked) {
    setAsked(focus);
    if (focus != null) setOpenId(focus.id);
  }
  useEffect(() => {
    if (openId === null) return;
    // The card a footer points at is usually further down the list than the passage it hangs under.
    document.querySelector(`.agt-disc-card[data-discussion="${CSS.escape(openId)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [openId]);
  const rows = discussions.discussions;
  if (rows.length === 0 && discussions.error !== null) return <Failure title="Couldn’t load the discussions" why={discussions.error} onRetry={discussions.refresh} />;
  if (rows.length === 0 && !discussions.read) return <Loading>Loading the discussions…</Loading>;
  if (rows.length === 0) {
    return (
      <div className="agt-disc-empty">
        <p className="agt-disc-empty__title">No discussions yet</p>
        <p className="agt-disc-empty__body">
          Highlight text in a finished answer to ask about it. A discussion stays beside the task — it
          never enters the conversation, and the agent answering it can read the repository but not
          change it.
        </p>
      </div>
    );
  }

  const order = new Map((turns ?? []).map((turn, index) => [turn.turnId, index]));
  const byTurn = Map.groupBy(rows, discussion => discussion.turnId);
  const groups = [...byTurn.entries()]
    .sort(([left], [right]) => (order.get(left) ?? Number.MAX_SAFE_INTEGER) - (order.get(right) ?? Number.MAX_SAFE_INTEGER));

  return (
    <div className="agt-disc agt-disc-list">
      {groups.map(([turnId, cards]) => {
        const turn = (turns ?? []).find(candidate => candidate.turnId === turnId);
        return (
          <div className="agt-disc-group" key={turnId}>
            {turn !== undefined && (
              <div className="agt-disc-group__head">
                <span className="agt-disc-group__turn">TURN {turn.ordinal}</span>
                <span className="agt-disc-group__synopsis">{turn.synopsis}</span>
                {onJump !== undefined && (
                  <button className="agt-disc-group__jump" type="button" title="Show answer in transcript"
                    aria-label="Show answer in transcript" onClick={() => onJump({ turnId })}>{JUMP}</button>
                )}
              </div>
            )}
            <div className="agt-disc-group__cards">
              {cards.map(discussion => (
                <DiscussionCard
                  key={discussion.id}
                  discussion={discussion}
                  repository={repository}
                  siblings={rows}
                  discussions={discussions}
                  open={openId === discussion.id}
                  onToggle={() => setOpenId(current => (current === discussion.id ? null : discussion.id))}
                  onJump={turn === undefined ? undefined : onJump}
                  onHover={onHover}
                />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
