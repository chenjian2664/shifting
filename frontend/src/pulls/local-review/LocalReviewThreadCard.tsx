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
import { BookOpen, Reply } from 'lucide-react';
import { Button } from '@shifting/ui/slate';
import { useRef, useState, type ReactNode } from 'react';
import { useReviewDraft } from '../ReviewDrafts';
import { useComposerLesson } from '../guide/useComposerLesson';
import { pullLesson } from '../agent-review/reviewLesson';
import Avatar from '../../Avatar';
import { ProviderAvatar } from '../../agents/ProviderIcon';
import UserAvatar from '../../UserAvatar';
import CopyLinkButton from '@shifting/ui/CopyLinkButton';
import BetterWordsButton from '../BetterWordsButton';
import CodeExcerpt from '../CodeExcerpt';
import MarkdownBody from '../MarkdownBody';
import MarkdownEditor from '../MarkdownEditor';
import { agentAnswer, codePlace, commentIndexTarget } from '../ReviewCommentIndex';
import { useUnfolded } from '../ReviewThreadCard';
import LocalCard, { CodeCardTitle, LocalCardMessage, SummaryCardTitle } from './LocalCard';
import { canSendAgain, localReviewConversation } from './conversation';
import type { LocalReviewThreadActions, LocalReviewThreadDto, LocalReviewThreads } from './types';

export default function LocalReviewThreadCard({ thread, viewer, onReply, onResolve, onRetry, disabledReason: codeDisabledReason, learningDisabledReason,
  showCode = true, outdated = false, badges, open }: LocalReviewThreadActions & Pick<LocalReviewThreads, 'viewer'> & {
  thread: LocalReviewThreadDto;
  /** Starts the card open or folded; by default a resolved one starts folded. */
  open?: boolean;
  showCode?: boolean;
  outdated?: boolean;
  /** Actions the page adds beside the copy-link button. */
  badges?: ReactNode;
}) {
  const learning = thread.learningAnchor ?? null;
  const working = thread.messages.some(message => message.author === 'USER'
    && (message.deliveryState === 'ACCEPTED' || message.deliveryState === 'RUNNING' || message.deliveryState === 'STARTING'));
  const queued = thread.messages.some(message => message.author === 'USER' && message.deliveryState === 'QUEUED');
  const waitingReason = working ? 'Agent responding'
    : queued ? 'Your comment is queued. You can reply when the agent finishes.' : null;
  const disabledReason = waitingReason ?? (learning !== null && learningDisabledReason !== undefined ? learningDisabledReason : codeDisabledReason);
  const [body, setBody] = useReviewDraft(`local:${thread.id}:body`, '');
  // Opened here, the box takes the keyboard and may stand empty. One that comes back from where its words were kept does neither.
  const [opened, setReplying] = useState(false);
  const replying = opened || body.trim() !== '', unfolded = useUnfolded(open ?? !thread.resolved, replying);
  const [preview, setPreview] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const busy = pending !== null;
  const prefix = thread.side === 'LEFT' ? 'L' : 'R';
  const start = thread.startLine ?? thread.line;
  const range = start === thread.line ? `${prefix}${thread.line}` : `${prefix}${start}–${prefix}${thread.line}`;
  const { workspaceId, taskId } = thread;
  const learn = useComposerLesson({
    ...learning ? { subject: { workspaceId, taskId } } : pullLesson(workspaceId, thread),
    title: learning?.title ?? thread.path,
    context: () => [learning?.body.slice(0, 1600) ?? `${thread.path} ${range}\n${thread.code.slice(0, 1600)}`,
      ...thread.messages.slice(-4).map(message => `${message.author}: ${message.body.slice(0, 700)}`)].join('\n'),
  });
  const { lead, answer } = agentAnswer(working ? 'Answering' : queued ? 'Queued' : null, thread.messages.at(-1));
  const learningSha = learning?.cardId.startsWith('commit:') ? learning.cardId.slice('commit:'.length) : undefined;
  /** Lets these words go, but none that were written since they were sent. */
  const close = () => { setReplying(false); setBody(now => now === body ? '' : now); setPreview(false); setError(null); };
  const mutate = async (action: string, operation: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(action);
    setError(null);
    try { await operation(); if (action === 'reply') close(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not update the local review.'); }
    finally { inFlight.current = false; setPending(null); }
  };
  const reply = () => {
    if (!body.trim() || disabledReason) return;
    if (learn.start(body, close)) return;
    void mutate('reply', () => onReply(thread.id, body.trim()));
  };
  const progress = working && <span className="pr-local-review__progress" role="status"><span className="sr-only">Agent responding</span></span>;
  const controls = replying ? <footer className="lrc__foot is-composing">
    {progress}
    <MarkdownEditor value={body} onChange={next => { setReplying(true); setBody(next); }} ariaLabel="Reply to local review" placeholder="Reply privately to this thread…"
      repository={thread.repo} preview={preview} onPreviewChange={setPreview} textareaRef={textareaRef} isPrivate
      statusMessage={working ? null : disabledReason}
      error={error} busy={busy} disabled={waitingReason !== null} autoFocus={opened} onSubmit={reply}
      // Escape must not throw away a half-written reply.
      onCancel={() => { if (!body.trim()) close(); }}
      betterWords={<BetterWordsButton text={body} textareaRef={textareaRef} repository={thread.repo} workspaceId={thread.workspaceId}
        disabled={preview || busy || waitingReason !== null} onError={cause => setError(cause === null ? null : cause instanceof Error ? cause.message : 'Could not improve the reply.')} />}>
      <Button size="sm" type="button" pending={pending === 'reply'} disabled={!body.trim() || Boolean(disabledReason)} title={disabledReason ?? undefined} onClick={reply}>
        {learn.matches(body) ? <><BookOpen aria-hidden="true" />Start lesson</> : <><Reply aria-hidden="true" />Reply to agent</>}</Button>
      <Button variant="ghost" size="sm" type="button" disabled={busy} onClick={close}>Cancel</Button>
    </MarkdownEditor>
  </footer> : <footer className="lrc__foot">
    {progress}
    <button className="lrc__ask" type="button" disabled={busy || Boolean(disabledReason)} title={disabledReason ?? undefined}
      onClick={() => { setError(null); setPreview(false); setReplying(true); }}>Reply</button>
    {error && <span className="lrc__error" role="alert">{error}</span>}
    {!working && disabledReason && <span className="pr-local-review__note" role="status">{disabledReason}</span>}
    <Button variant="ghost" size="sm" type="button" className="px-2 font-normal" pending={pending === 'resolve'} disabled={(busy && pending !== 'resolve') || waitingReason !== null}
      title={waitingReason ?? undefined} onClick={() => { void mutate('resolve', () => onResolve(thread.id, !thread.resolved)); }}>{thread.resolved ? 'Reopen' : 'Resolve'}</Button>
  </footer>;
  const codeLines = thread.code.replace(/\n$/, '').split('\n');
  // A selection that does not span its whole range has no line numbers to trust.
  const numbered = codeLines.length === thread.line - start + 1;
  const snapshot = showCode && thread.code ? <CodeExcerpt path={thread.path}
    caption={<>{outdated ? 'Recorded code' : 'Selected code'} · {thread.side === 'LEFT' ? 'base' : 'head'}{' '}
      {(thread.side === 'LEFT' ? thread.baseSha : thread.headSha)?.slice(0, 8) ?? 'at recorded PR revision'}</>}
    lines={codeLines.map((text, index) => ({ lineNumber: numbered ? start + index : null, prefix: thread.side === 'LEFT' ? '-' : ' ', text }))} /> : undefined;
  return <LocalCard tone={learning === null ? 'local' : learningSha === undefined ? 'purpose' : 'commit'} compact={learning === null}
    resolved={thread.resolved} outdated={outdated} open={unfolded} attributes={{ 'data-local-review-thread': thread.id, ...commentIndexTarget({
      group: 'mine', lead, ...learning === null ? codePlace(thread.path, start) : { place: learning.title, code: false }, notes: [outdated ? 'Outdated' : '', answer],
    }, thread.messages[0]?.body ?? '') }}
    badges={<>{badges}<CopyLinkButton label="conversation" value={localReviewConversation(thread, outdated)} /></>}
    title={learning !== null ? <SummaryCardTitle sha={learningSha} tooltip={learning.title} /> : <CodeCardTitle path={thread.path} range={range} />}
    code={snapshot} controls={controls}>
    {learn.reader}
    {learning !== null && <LocalCardMessage timestamp={thread.createdAt} author="Dev agent"
      avatar={<ProviderAvatar id={thread.laneId} />}
      tag={<span className="lrc-message__meta">Summary at time of question</span>}>
      <MarkdownBody body={learning.body} repository={thread.repo} />
    </LocalCardMessage>}
    {thread.messages.map(message => <LocalCardMessage key={message.id} timestamp={message.createdAt}
      author={message.author === 'USER' ? 'You' : 'Agent'}
      avatar={message.author === 'USER' && viewer?.login
        ? <UserAvatar login={viewer.login} avatarUrl={viewer.avatarUrl} size={22} />
        : message.author === 'USER' ? <Avatar login="You" size={22} allowGitHubFallback={false} /> : <ProviderAvatar id={thread.laneId} />}
      menu={message.author === 'USER' && message.deliveryState !== null && message.deliveryState !== 'COMPLETED'
        && <span className="pr-local-review__delivery">{message.deliveryState === 'UNSENT' ? 'Not sent'
          : message.deliveryState.toLowerCase().replaceAll('_', ' ')}</span>}>
      <MarkdownBody body={message.body} repository={thread.repo} />
      {message.deliveryError && <p className="pr-local-review__delivery-error" role="alert">{message.deliveryError}</p>}
      {message.author === 'USER' && canSendAgain(message.deliveryState) && <div className="pr-local-review__retry">
        <Button variant="outline" size="sm" type="button" className="font-normal" pending={pending === `retry:${message.id}`}
          disabled={(busy && pending !== `retry:${message.id}`) || Boolean(disabledReason)} title={disabledReason ?? undefined}
          onClick={() => { void mutate(`retry:${message.id}`, () => onRetry(thread.id, message.id)); }}>
          {message.deliveryState === 'UNSENT' ? 'Retry' : 'Send again'}</Button>
      </div>}
    </LocalCardMessage>)}
  </LocalCard>;
}

export function localReviewMatchesRevision(thread: LocalReviewThreadDto, baseSha?: string, headSha?: string): boolean {
  return thread.learningAnchor == null && thread.headSha !== null && thread.headSha === headSha && thread.baseSha === (baseSha ?? null);
}
