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
import { Button, Spinner } from '@shifting/ui/slate';
import { findingKey, useCardWords, useReviewDraft, type FindingEdit } from '../ReviewDrafts';
import { useProviderName } from '../PullRequestWorkspace';
import { useRef, useState, type ReactNode } from 'react';
import {
  ArrowUpRight, BookOpen, ChevronDown, CircleCheck, Clock, Code, Copy, Database, Layers, Link2, Lock, MoreHorizontal, Pencil, Undo2, Wrench, Check,
} from 'lucide-react';
import Avatar from '../../Avatar';
import { useQuestionFiles } from '../../assistant/questionFiles';
import MarkdownBody, { markdownBlocks } from '../MarkdownBody';
import CodeExcerpt from '../CodeExcerpt';
import type { DiffRow } from '../../diffParse';
import { codePlace, commentIndexTarget } from '../ReviewCommentIndex';
import { findingConversation } from '../local-review/conversation';
import { useUnfolded } from '../ReviewThreadCard';
import ReviewComposer from './ReviewComposer';
import { useComposerLesson } from '../guide/useComposerLesson';
import { reviewLesson, reviewLessonContext } from './reviewLesson';
import ReviewThread from './ReviewThread';
import { findingLines, findingSuggestion } from './contracts';
import type { AgentReviewDto, ReviewFindingDto } from './contracts';
import { askLabel, codeChangedSince, draftItemFor, findingKind, findingPublication, findingReviewText, firstLine, messagesFor, queued } from './model';
import { plural, shortSha } from '@shifting/ui/displayText';
import { CardAction, KindMark, MenuButton } from './parts';
import { usePointTarget } from '../../assistant/pointTargets';
import type { AddedFile } from '../../types';

export type FindingActions = {
  onRequestFix?: (finding: ReviewFindingDto, instruction: string) => Promise<void>;
  onAsk: (finding: ReviewFindingDto, message: string, files?: AddedFile[]) => Promise<void>;
  /** Not in the code editor's window, which has no way to pick or paste one. */
  asksWithFiles?: boolean;
  /** Asks the dev agent of the user's own pull request, whose answer joins the finding's talk. */
  onAskDeveloper?: (finding: ReviewFindingDto, message: string, files?: AddedFile[]) => Promise<void>;
  /** Resolves the finding privately; with remember, the reason is also kept as the user's rule for the finding's file. */
  onResolve: (finding: ReviewFindingDto, reason: string, remember?: boolean) => Promise<void>;
  onReopen: (finding: ReviewFindingDto) => Promise<void>;
  /** Adds the finding to the pending review, with `body` as its text when the user edited it first. */
  onAddToReview: (finding: ReviewFindingDto, body?: string) => Promise<void>;
  onPostNow: (finding: ReviewFindingDto, body: string) => Promise<void>;
  /** Saves against the draft version Edit opened on, so a change made meanwhile conflicts instead of being overwritten. */
  onEditDraft: (finding: ReviewFindingDto, body: string, expectedVersion: number) => Promise<void>;
  onRemoveFromReview: (finding: ReviewFindingDto) => Promise<void>;
  /** Opens the finding at its diff location, or returns to its card from Changes; absent when there is nowhere to go. */
  onNavigate?: (finding: ReviewFindingDto) => void;
};

/** Where the card is drawn: Summary, under its line in Changes, below a file in Changes, after the files when its own is not among them, or inside a pull request's card on Home. */
export type FindingPlace = 'summary' | 'inline' | 'file' | 'outside';

// An excerpt longer than this folds; a narrow card folds two lines sooner, which the stylesheet does.
const EXCERPT_LINES = 8;
const NARROW_EXCERPT_LINES = 6;
const LINES_ABOVE = 5;

/**
 * One finding: where it is, the code it is about, the comment that would be posted, and what can be done with it.
 *
 * The same card is drawn on every surface, with one finding ID and one discussion. A card under its own diff line leaves
 * out the path and the code those rows already show, and a card on Home starts as one row.
 */
export default function ReviewFindingCard({
  review,
  lesson = reviewLesson(review),
  finding,
  viewerLogin,
  viewerAvatarUrl,
  place = 'summary',
  actions,
  busy = false,
  defaultOpen,
  foldable = false,
}: {
  review: AgentReviewDto;
  lesson?: ReturnType<typeof reviewLesson>;
  finding: ReviewFindingDto;
  viewerLogin: string;
  viewerAvatarUrl: string | null;
  place?: FindingPlace;
  actions: FindingActions;
  busy?: boolean;
  /** Resolved and withdrawn findings start as one row unless told otherwise. */
  defaultOpen?: boolean;
  /** An open one can be folded to a row too, as one of several to go through. */
  foldable?: boolean;
}) {
  const [walkthroughOpen, setWalkthroughOpen] = useState(false);
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [allLines, setAllLines] = useState(false);
  const words = useCardWords(finding.id);
  const [kept, setComposer] = useReviewDraft<'ask' | 'resolve' | 'post' | 'draft' | 'fix' | null>(findingKey(finding.id, 'composer'), null, words);
  // Opened here, the box takes the keyboard and may stand empty. One that comes back from where its words were kept does neither.
  const [opened, setOpened] = useState(false);
  const [fixSent, setFixSent] = useState(false);
  const [copied, setCopied] = useState(false);
  const [remember, setRemember] = useReviewDraft(findingKey(finding.id, 'remember'), false, words);
  const [text, setText] = useReviewDraft(findingKey(finding.id, 'text'), '', words);
  const [edited, setEdited] = useReviewDraft<FindingEdit | null>(findingKey(finding.id, 'edit'), null, words);
  const box = useRef<HTMLTextAreaElement>(null);
  const files = useQuestionFiles(`finding:${finding.id}`, box);
  const composer = opened || edited !== null || text.trim() !== '' ? kept : null;
  const learn = useComposerLesson({ ...lesson, context: () => reviewLessonContext(review, finding), files: composer === 'ask' ? files.files : undefined });
  const learning = (composer === 'ask' || composer === 'fix') && learn.matches(text);
  const [error, setError] = useState<string | null>(null);
  /** What was pressed, for the button that waits. */
  const [doing, setDoing] = useState<'add' | 'remove' | 'reopen' | null>(null);
  const provider = useProviderName();
  const publication = findingPublication(review, finding);
  const awaitingConfirmation = publication.kind === 'sending' || publication.kind === 'uncertain';
  const messages = messagesFor(review, finding.id);
  const responding = review.state === 'OPEN' && (review.activeTurn?.state === 'ACCEPTED' || review.activeTurn?.state === 'RUNNING')
    && messages.some(message => message.author === 'USER' && message.turnId === review.activeTurn?.id && !queued(review, message));
  const waitingReason = responding ? 'Agent responding'
    : review.state === 'OPEN' && messages.some(message => message.author === 'USER' && queued(review, message)) ? 'Question queued' : null;
  const actionsDisabled = busy || waitingReason !== null;
  const item = draftItemFor(review.draft, finding.id);
  const reviewText = item === null && finding.path === null && review.draft?.body.includes(finding.body.trim()) ? review.draft.body : null;
  // The text that would post: the user's own edit once the finding is in their review.
  const outgoingBody = reviewText ?? (item !== null && !item.published ? item.body : null);
  // Null for a finding about the whole pull request, such as a commit message: it has no code, no suggestion and no line to post on.
  const lines = findingLines(finding);
  const suggestion = findingSuggestion(finding);
  const withdrawn = finding.state === 'WITHDRAWN';
  const resolved = finding.state === 'RESOLVED';
  const posted = publication.kind === 'published' || review.draft?.postedSummaryFindingIds.includes(finding.id) === true;
  const codeChanged = codeChangedSince(review, finding);
  const mine = publication.kind === 'draft' || publication.kind === 'inReviewText';
  const provisional = publication.kind === 'blocked' && publication.reason.startsWith('Publishing unlocks');
  // Deleted ranges can omit intervening context; do not invent their individual line numbers.
  const completeExcerpt = lines !== null && finding.excerpt.length === lines.endLine - lines.startLine + 1;
  const span = lines === null ? '' : lines.startLine === lines.endLine ? `${lines.startLine}` : `${lines.startLine}–${lines.endLine}`;
  const cut = lines === null ? -1 : lines.path.lastIndexOf('/');
  const file = lines === null ? '' : lines.path.slice(cut + 1);
  const kind = findingKind(finding);

  const openComposer = (kind: Exclude<typeof composer, null>, initial: string) => {
    if (actionsDisabled) return;
    setError(null);
    setOpened(true);
    setComposer(kind);
    setText(initial);
  };
  const close = () => {
    setError(null);
    setComposer(null);
    setText('');
    files.clear();
    setRemember(false);
    setEdited(null);
  };
  const attempt = async (action: () => Promise<void>, failure: string) => {
    setError(null);
    try { await action(); return true; }
    catch (cause) { setError(cause instanceof Error ? cause.message : failure); return false; }
  };
  /** Whether there are other words by now than the ones that were sent. Dropped meanwhile, there are none. */
  const writtenSince = () => !['', text].includes(words.read(findingKey(finding.id, 'text')) as string | undefined ?? '');
  /** The card folds as its own box resolves the finding. */
  const resolving = useRef(false);
  const submit = async () => {
    const body = text.trim();
    if (actionsDisabled || (composer === 'post' && awaitingConfirmation)
      || (body === '' && !(composer === 'resolve' && !remember) && !(composer === 'draft' && reviewText !== null))) return;
    if ((composer === 'ask' || composer === 'fix') && learn.start(text, () => {
      if (!writtenSince() && words.read(findingKey(finding.id, 'composer')) === composer) close();
    })) return;
    resolving.current = composer === 'resolve';
    if (await attempt(async () => {
      if (composer === 'fix') { await actions.onRequestFix?.(finding, body); setFixSent(true); }
      if (composer === 'ask') await files.send(added => actions.onAsk(finding, body, ...added === undefined ? [] : [added]));
      if (composer === 'resolve') await actions.onResolve(finding, body, remember);
      if (composer === 'post') await actions.onPostNow(finding, body);
      // Another change to the review is none to this text.
      if (composer === 'draft') await actions.onEditDraft(finding, body, edited !== null && edited.from !== outgoingBody ? edited.version : review.draft?.version ?? 0);
    }, 'Could not send your message.')) {
      // What was written since, on this card shown again, stays and goes on from what was sent.
      if (!writtenSince()) close();
      else if (edited !== null) setEdited({ ...edited, from: body });
    }
    resolving.current = false;
  };
  const press = async (what: NonNullable<typeof doing>, action: () => Promise<void>, failure: string) => {
    setDoing(what);
    const done = await attempt(action, failure);
    setDoing(null);
    return done;
  };
  const add = (body?: string) => {
    if (actionsDisabled) return;
    void press('add', () => actions.onAddToReview(finding, body), 'Could not add this finding to your review.').then(done => {
      if (!done || body === undefined) return;
      if (!writtenSince()) close();
      else if (words.read(findingKey(finding.id, 'composer')) === 'post') {
        // What was written since goes on as an edit of the comment that waits in the review now.
        setComposer('draft');
        setEdited({ from: body, version: review.draft?.version ?? 0 });
      }
    });
  };
  const remove = () => {
    if (actionsDisabled || awaitingConfirmation) return;
    void press('remove', () => actions.onRemoveFromReview(finding), 'Could not remove this comment.');
  };
  const postNow = () => {
    if (actionsDisabled || awaitingConfirmation) return;
    void attempt(() => actions.onPostNow(finding, findingReviewText(finding)), 'Could not post this comment.');
  };
  const copy = () => {
    setCopied(false);
    void navigator.clipboard.writeText(findingConversation(review, finding)).then(() => setCopied(true), () => setError('Could not copy. Try again.'));
  };

  type Chip = { tone: string; icon: typeof Check; label: string; tip: string };
  const chipOf = ({ tone, icon: Icon, label, tip }: Chip, when = '') => <span className={`sm-chip is-${tone}${when}`} title={tip}>
    <Icon size={12} aria-hidden="true" />{label}</span>;
  // What happened to the finding leads its one row; where its comment stands shows once it is open.
  const closed: Chip | null = resolved ? { tone: 'resolved', icon: CircleCheck, label: 'Resolved', tip: finding.resolvedByTaskId != null ? 'Resolved by the developer' : 'Resolved by you' }
    : withdrawn ? { tone: 'withdrawn', icon: Undo2, label: 'Withdrawn', tip: 'Withdrawn by the reviewer' } : null;
  const standing: Chip | null = posted ? { tone: 'posted', icon: ArrowUpRight, label: 'Posted', tip: 'Posted on GitHub under your name' }
    : publication.kind === 'uncertain' ? { tone: 'outdated', icon: Clock, label: 'Unconfirmed', tip: `${provider} did not confirm this comment` }
      : publication.kind === 'sending' ? { tone: 'posted', icon: Clock, label: 'Sending', tip: 'Being posted on GitHub' }
        : closed !== null ? null
          : provisional ? { tone: 'prov', icon: Clock, label: 'Provisional', tip: 'Found before the review finished. It can change or be withdrawn.' }
            : codeChanged ? { tone: 'outdated', icon: Clock, label: 'Outdated', tip: `The code changed after this was found at ${shortSha(finding.validatedHeadSha)}.` }
              : finding.outdated ? { tone: 'outdated', icon: Clock, label: 'Not rechecked', tip: 'A newer review of the same code hasn’t looked at this again yet.' }
                : mine ? { tone: 'mine', icon: Check, label: 'In my review', tip: 'In your draft review on GitHub. Posts when you submit that review.' }
                  : null;
  // A resolved or withdrawn finding says why in its one row, and again above its comment once opened.
  const reason = resolved ? finding.stateReason || (finding.resolvedByTaskId != null ? 'Resolved by the developer.' : 'Resolved by you.')
    : withdrawn ? finding.stateReason || 'The reviewer withdrew it.' : null;
  const comment = outgoingBody ?? finding.body;
  // A suggested change already shows the reviewed lines, as the ones it replaces; the excerpt under it would repeat them.
  const suggests = suggestion !== undefined
    && markdownBlocks(comment, review.repo).some(block => block.kind === 'code' && block.language.toLowerCase() === 'suggestion');

  const disabledReason = waitingReason ?? undefined;
  const editReason = waitingReason ?? (awaitingConfirmation ? 'Wait for delivery confirmation' : posted ? 'Already posted'
    : mine ? undefined : publication.kind === 'blocked' ? publication.reason : undefined);
  const canEdit = !actionsDisabled && !awaitingConfirmation && (mine || (publication.kind === 'publishable' && lines !== null));
  const postReason = waitingReason ?? (lines === null ? 'A finding about the whole change joins your review’s summary instead'
    : mine ? 'In your draft review. It posts when you submit that review.'
      : publication.kind === 'blocked' ? publication.reason : posted ? 'Already posted' : awaitingConfirmation ? 'Wait for delivery confirmation' : undefined);
  const canPost = !actionsDisabled && publication.kind === 'publishable' && lines !== null;
  const navigable = actions.onNavigate !== undefined && lines !== null;
  const fromChanges = place !== 'summary';
  const edit = () => {
    if (mine) { setEdited({ from: outgoingBody ?? '', version: review.draft?.version ?? 0 }); openComposer('draft', outgoingBody ?? ''); }
    else openComposer('post', findingReviewText(finding));
  };

  const editor = composer !== null && (
    <ReviewComposer
      // The text to post stays the same box, with its caret, once it waits in the review.
      key={composer === 'draft' ? 'post' : composer}
      repository={review.repo}
      workspaceId={review.workspaceId}
      value={text}
      textareaRef={box}
      files={composer === 'ask' && actions.asksWithFiles ? files : undefined}
      suggestion={composer === 'post' ? suggestion : undefined}
      autoFocus={opened}
      busy={busy}
      disabledReason={waitingReason ?? (composer === 'post' && awaitingConfirmation ? 'Wait for delivery confirmation before sending again.' : null)}
      allowEmpty={(composer === 'resolve' && !remember) || (composer === 'draft' && reviewText !== null)}
      extra={composer === 'resolve' && lines !== null ? <label className="sm-check" title={`Saves your reason as a rule agents get for ${lines.path}`}>
        <input type="checkbox" checked={remember} disabled={busy} onChange={event => setRemember(event.target.checked)} />Remember this as a rule</label>
        : composer === 'post' ? <Button variant="outline" type="button" pending={doing === 'add'} disabled={doing !== 'add' && (actionsDisabled || text.trim() === '')}
          title="Add to your draft review on GitHub. Nothing posts until you submit it." onClick={() => add(text.trim())}>Add to my review</Button>
          : composer === 'ask' && <span className="sm-local"><Lock size={12} aria-hidden="true" />Stays local</span>}
      placeholder={composer === 'fix' ? 'Tell the developer what to fix…' : composer === 'resolve' ? 'Why is it resolved? (optional)'
        : composer === 'ask' ? 'Ask the reviewer about this finding…' : reviewText !== null ? 'Your review summary…' : 'The text as it will post (edits here never change the finding)'}
      ariaLabel={composer === 'fix' ? 'Instructions for the development agent' : composer === 'resolve' ? 'Why it’s resolved' : composer === 'ask' ? 'Ask the reviewer about this finding' : reviewText !== null ? 'Review summary text' : 'Text to post'}
      primaryLabel={learning ? 'Start lesson' : composer === 'fix' ? 'Send to developer' : composer === 'resolve' ? 'Resolve' : composer === 'ask' ? askLabel(review) : composer === 'post' ? 'Post now' : 'Save'}
      outgoing={composer === 'ask' || composer === 'resolve' || composer === 'fix' ? null : ''}
      onChange={setText}
      sendingLabel={composer === 'ask' ? undefined : null}
      onSubmit={submit}
      onCancel={close} />
  );

  const rows = finding.excerpt.map((source, index) => ({
    lineNumber: completeExcerpt && lines !== null ? lines.startLine + index : null,
    prefix: lines?.side === 'LEFT' ? '-' as const : completeExcerpt && lines !== null && finding.addedLines?.includes(lines.startLine + index) ? '+' as const : ' ' as const,
    text: source,
  }));
  const folds = !allLines && rows.length > NARROW_EXCERPT_LINES;
  // The diff's lines just above the commented ones, as the review read them, so a range shown whole reads in its place.
  const lineOf = (row: DiffRow) => lines?.side === 'LEFT' ? row.oldLine : row.newLine;
  const diffRows = finding.rows ?? [];
  const first = lines === null ? -1 : diffRows.findIndex(row => lineOf(row) === lines.startLine);
  const above = folds || !completeExcerpt || first < 1 ? [] : diffRows.slice(Math.max(0, first - LINES_ABOVE), first)
    .map(row => ({ lineNumber: lineOf(row), prefix: row.kind === 'add' ? '+' as const : row.kind === 'del' ? '-' as const : ' ' as const, text: row.content }));
  // The bar can point at a finding; the Assistant reads it from its review.
  const card = useRef<HTMLElement>(null);
  const unfolded = useUnfolded(defaultOpen ?? !(resolved || withdrawn), composer !== null && !resolving.current);
  usePointTarget(card, { kind: 'finding', ref: `review:${review.id}`, label: `${finding.label} ${finding.title}` });
  const toggle = (label: string, pressed: boolean, flip: () => void, title: string, icon: ReactNode) => <button type="button" className="fc-act is-tog"
    aria-pressed={pressed} title={title} onClick={flip}>{icon}{label}</button>;

  return (
    <article ref={card} className={`fc${resolved || withdrawn || foldable ? ' can-fold' : ''}`}
      id={`agent-review-finding-${finding.id}`} data-finding-id={finding.id} data-review-closed={withdrawn || resolved || undefined}>
      {learn.reader}
      <details open={unfolded} {...commentIndexTarget({
        group: 'Findings', lead: { finding: finding.label }, ...codePlace(lines?.path ?? null, lines?.startLine ?? null),
        notes: [codeChanged ? 'Outdated' : '', messages.length > 0 ? plural(messages.length, 'reply', 'replies') : ''],
      }, comment)}>
        <summary className="fc__head">
          {/* A comment that can join the user's review is ticked in or out of it here. */}
          {(mine || publication.kind === 'publishable' || provisional)
            // Switched off by its own press, the box would lose the keyboard. Until the draft has answered, another press does nothing.
            && <input type="checkbox" className="fc__pick" checked={mine} disabled={(actionsDisabled && doing === null) || awaitingConfirmation || provisional}
              aria-label={`${finding.label} in my review`}
              title={disabledReason ?? (provisional ? 'Wait for the review to finish. Provisional findings can change.'
                : mine ? 'In your draft review. Untick to take it out.' : 'Tick to add it to your draft review. Nothing posts until you submit it.')}
              onChange={() => { if (mine) remove(); else add(); }} />}
          <span className="fc__kind"><KindMark kind={kind} settled={resolved || withdrawn} />{kind}</span>
          {place === 'summary' || place === 'outside'
            ? lines === null ? <span className="fc__where is-whole is-open"><Layers size={14} aria-hidden="true" />Whole change</span>
              : <span className="fc__where is-open" title={`${lines.path}:${span}`}>
                <span className="fc__path"><bdi>{lines.path.slice(0, cut + 1)}<b>{file}</b></bdi></span><span className="fc__range">:{span}</span>
              </span>
            : <span className="fc__where is-open"><span className="fc__range">{lines === null ? 'Whole change' : `${lines.startLine === lines.endLine ? 'Line' : 'Lines'} ${span}`}</span></span>}
          <span className="fc__short is-folded">{lines === null ? 'Whole change' : <>{file}<span className="sm-dim">:{lines.startLine}</span></>}</span>
          <span className="fc__line1 is-folded">{reason ?? firstLine(comment)}</span>
          {standing !== null && chipOf(standing, closed === null ? '' : ' is-open')}
          {closed !== null && chipOf(closed, ' is-folded')}
          {(!posted || finding.revision > 1) && <span className="fc__id" title={`${finding.label} · ${posted ? `Posted on ${provider}` : 'Local · never posted'}`}>
            {!posted && <Lock size={12} aria-hidden="true" />}{finding.revision > 1 && `rev ${finding.revision}`}
          </span>}
          {navigable && !fromChanges && <button type="button" className="sm-ib is-open" aria-label="View in Changes" title="View in Changes"
            onClick={() => actions.onNavigate?.(finding)}><Code size={14} aria-hidden="true" /></button>}
          <span className="fc__chev" aria-hidden="true"><ChevronDown size={14} /></span>
        </summary>
        <div className="fc__body">
          {reason !== null && <div className="fc__reason">
            {closed !== null && chipOf(closed)}
            <span>{reason}{outgoingBody !== null ? ' Your saved review is unchanged.' : ''}</span>
          </div>}
          {publication.kind === 'uncertain' && <div className="fc__reason" role="alert">
            <span>{provider} did not confirm this comment. Open <strong>Submit review</strong> to check delivery. Shifting saved your comment and won’t resend it automatically.</span>
          </div>}
          {place !== 'inline' && lines !== null && rows.length > 0 && !suggests && <div className={`cx${folds ? ' is-folded' : ''}`}>
            <CodeExcerpt path={lines.path} lines={[...above, ...allLines ? rows : rows.slice(0, EXCERPT_LINES)]} />
            {folds && <button type="button" className={`cx__more${rows.length > EXCERPT_LINES ? '' : ' is-narrow-only'}`} onClick={() => setAllLines(true)}>
              <ChevronDown size={12} aria-hidden="true" />
              {rows.length > EXCERPT_LINES && <span className="is-wide-only">{rows.length - EXCERPT_LINES} more lines</span>}
              <span className="is-narrow-only">{rows.length - NARROW_EXCERPT_LINES} more lines</span>
            </button>}
          </div>}
          <div className="fc__comment">
            <MarkdownBody body={comment} repository={review.repo} suggestion={suggestion} />
          </div>
          {finding.consequence != null && <div className="fc__left" title="Only you see this. It is never posted.">
            <span className="sm-label"><Lock size={12} aria-hidden="true" />If left as is</span>
            <MarkdownBody body={finding.consequence} repository={review.repo} />
          </div>}
        </div>
        {walkthroughOpen && finding.walkthrough != null && <div className="fc__sub">
          <div className="fc__sub-head"><span className="sm-label">Walkthrough</span><span className="sm-dim sm-small">never posted</span></div>
          <div className="fc__walk"><MarkdownBody body={finding.walkthrough} repository={review.repo} /></div>
        </div>}
        {evidenceOpen && finding.evidence.length > 0 && <div className="fc__sub">
          <span className="sm-label">Evidence · {finding.evidence.length} {finding.evidence.length === 1 ? 'reference' : 'references'}</span>
          {finding.evidence.map(evidence => <div className="fc__ref" key={evidence.ref}>
            <details>
              <summary title={evidence.provenance}><span className="sm-cite">{evidence.source}</span><span className="sm-muted">{evidence.explanation}</span></summary>
              <pre>{evidence.excerpt}</pre>
            </details>
          </div>)}
        </div>}
        {memoryOpen && finding.memories.length > 0 && <div className="fc__sub">
          <span className="sm-label">From repository memory</span>
          {finding.memories.map(memory => <div className="fc__ref" key={memory.id}>
            <Database size={14} aria-hidden="true" /><span title={memory.id}>{memory.line}</span>
          </div>)}
        </div>}
        {messages.length > 0 && <div className="fc__sub">
          <ReviewThread review={review} messages={messages} viewerLogin={viewerLogin} viewerAvatarUrl={viewerAvatarUrl} />
        </div>}
        {composer !== null ? <div className="fc__sub fc__compose">
          {composer === 'resolve' && <span className="sm-label">Why it’s resolved</span>}
          {(composer === 'post' || composer === 'draft') && lines !== null && <div className="fc__posts">
            <span className="sm-avatar"><Avatar login={viewerLogin || 'You'} avatarUrl={viewerAvatarUrl} size={16} allowGitHubFallback={false} /></span>
            Posts as {viewerLogin || 'you'} on {lines.startLine === lines.endLine ? 'line' : 'lines'} {span} at {shortSha(finding.validatedHeadSha)}
          </div>}
          {editor}
          {error && <span className="sm-error" role="alert">{error}</span>}
        </div> : <footer className="fc__foot">
          {finding.walkthrough != null && toggle('Walkthrough', walkthroughOpen, () => setWalkthroughOpen(value => !value), 'Step by step, with code. Never posted.',
            <BookOpen size={14} aria-hidden="true" />)}
          {finding.evidence.length > 0 && toggle(String(finding.evidence.length), evidenceOpen, () => setEvidenceOpen(value => !value),
            `Evidence · ${finding.evidence.length} ${finding.evidence.length === 1 ? 'reference' : 'references'}`, <Link2 size={14} aria-hidden="true" />)}
          {finding.memories.length > 0 && toggle(String(finding.memories.length), memoryOpen, () => setMemoryOpen(value => !value),
            `${finding.memories.length} ${finding.memories.length === 1 ? 'rule' : 'rules'} from repository memory`, <Database size={14} aria-hidden="true" />)}
          {responding && <span className="fc__note" role="status"><Spinner size={12} /> Agent responding</span>}
          {fixSent && <span className="fc__note" role="status">Sent to developer</span>}
          {copied && <span className="fc__note" role="status">Copied</span>}
          <span className="sm-gap" />
          <button type="button" className="fc-act" disabled={actionsDisabled || review.state === 'CLOSED'} title={disabledReason}
            onClick={() => openComposer('ask', '')}>{withdrawn ? 'Ask why' : 'Ask'}</button>
          {resolved && <CardAction pending={doing === 'reopen'} disabled={doing !== 'reopen' && actionsDisabled} title={disabledReason}
            onClick={() => { void press('reopen', () => actions.onReopen(finding), 'Could not reopen this finding.'); }}>Reopen</CardAction>}
          {finding.state === 'OPEN' && <button type="button" className="fc-act is-wide-only" disabled={actionsDisabled} title={disabledReason}
            onClick={() => openComposer('resolve', '')}>Resolve</button>}
          {posted && item?.publication?.url != null && <a className="fc-act" href={item.publication.url}>View on GitHub</a>}
          {mine && <CardAction pending={doing === 'remove'} disabled={doing !== 'remove' && (actionsDisabled || awaitingConfirmation)}
            title={disabledReason ?? (reviewText !== null ? 'Remove this finding’s text from your review summary' : 'Remove from your draft review')} onClick={remove}>Remove</CardAction>}
          {(publication.kind === 'publishable' || provisional) && <CardAction pending={doing === 'add'} disabled={doing !== 'add' && (actionsDisabled || provisional)}
            title={disabledReason ?? (provisional ? 'Wait for the review to finish. Provisional findings can change.'
              : lines === null ? 'Adds this text to your review summary, which you can edit before submitting'
                : 'Add to your draft review on GitHub. Nothing posts until you submit it.')}
            onClick={() => add()}>Add to review</CardAction>}
          <MenuButton up label="More actions" title="More" button={{ className: 'sm-ib', content: <MoreHorizontal size={14} aria-hidden="true" /> }}>
            {closeMenu => {
              const pick = (action: () => void) => () => { closeMenu(); action(); };
              return <>
                {actions.onNavigate !== undefined && (lines !== null || fromChanges) && <button type="button" role="menuitem" className="slate-menu__item"
                  onClick={pick(() => actions.onNavigate?.(finding))}><Code aria-hidden="true" />{fromChanges ? 'Open in Agent review' : 'View in Changes'}</button>}
                <button type="button" role="menuitem" className="slate-menu__item" disabled={!canEdit} title={editReason} onClick={pick(edit)}>
                  <Pencil aria-hidden="true" />Edit text before posting</button>
                <button type="button" role="menuitem" className="slate-menu__item" disabled={!canPost}
                  title={postReason ?? `Posts this comment on GitHub as ${viewerLogin || 'you'}`} onClick={pick(postNow)}>
                  <ArrowUpRight aria-hidden="true" />Post now</button>
                <hr className="slate-menu__line" />
                {actions.onRequestFix !== undefined && <button type="button" role="menuitem" className="slate-menu__item" disabled={actionsDisabled || finding.state !== 'OPEN'}
                  title={disabledReason ?? (finding.state !== 'OPEN' ? 'Only an open finding can be sent to the developer' : 'Asks the developing agent to fix this')}
                  onClick={pick(() => openComposer('fix', 'Please investigate and address this finding.'))}><Wrench aria-hidden="true" />Request fix</button>}
                {finding.state === 'OPEN' && <button type="button" role="menuitem" className="slate-menu__item is-narrow-only" disabled={actionsDisabled} title={disabledReason}
                  onClick={pick(() => openComposer('resolve', ''))}><CircleCheck aria-hidden="true" />Resolve…</button>}
                <button type="button" role="menuitem" className="slate-menu__item" title="Copies this finding and its discussion as text" onClick={pick(copy)}>
                  <Copy aria-hidden="true" />Copy conversation</button>
              </>;
            }}
          </MenuButton>
          {error && <span className="sm-error" role="alert">{error}</span>}
        </footer>}
      </details>
    </article>
  );
}
