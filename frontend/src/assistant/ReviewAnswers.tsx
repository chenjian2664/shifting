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
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUp, ArrowUpRight, ChevronDown, ChevronUp, CircleAlert, CircleCheck, CircleQuestionMark, CircleX, CornerDownRight, EyeOff, Files, GitBranch, GitCommitHorizontal,
  GitPullRequest, Lock, MessageSquareReply, Pencil, RefreshCw, Send, TriangleAlert, Upload, Wrench, X, type LucideIcon } from 'lucide-react';
import { Button, Choice, ChoiceGroup, CodeRef, DiffStat, Failure, Loading, Spinner, TimelineQuote, WaitButton } from '@shifting/ui/slate';
import { plural } from '@shifting/ui/displayText';
import { ago } from '@shifting/ui/relativeTime';
import { plainLine, renderMarkdown } from '../agents/markdown';
import { parseUnifiedDiff } from '../diffParse';
import { errorMessage } from '../errorMessage';
import { AnswerField, headWords, withPeople } from '../home/HomeCard';
import { forgetKept, useHoldScope, useKept, type HeldRun, type HoldWords } from '../home/hold';
import { pollVisible } from '../ide/pollVisible';
import { ANSWERS_NOTICE, type AppNotice } from '../notices/contracts';
import CodeExcerpt, { type ReviewCommentLine } from '../pulls/CodeExcerpt';
import type { AnswerChangeDto, AnswerFixDto, AnswersClickDto, PullChore, ReviewAnswerDto, ReviewAnswersDto, SentAnswersDto } from '../types';
import { useAsyncAction } from '../useAsyncAction';
import '../css/answers-card.css';

const REREAD_MS = 15_000;
/** The longest reply that is posted, and the longest request the agent reads. */
const MAXIMUM_WORDS = 4000;
/** Why the agent cannot be asked for more yet: it takes one request at a time. */
const BUSY = 'The agent answers a newer comment first';

const replyCount = (count: number): string => plural(count, 'reply', 'replies');

/** People as a sentence names them: two by name, more as the first and how many others. */
const names = (people: readonly string[]): string => people.length < 3 ? people.join(' and ') : `${people[0]} and ${people.length - 1} others`;

/** A path as its row shows it: the file, and the line the comment is on. */
const place = ({ path, line }: ReviewAnswerDto): string | null => path === null ? null : `${path.slice(path.lastIndexOf('/') + 1)}${line === null ? '' : `:${line}`}`;

/** What an agent mends, as the card names it, what is wrong until then, and what it says of itself when the agent said nothing. */
const CHORES: Record<PullChore, { name: string; wrong: string; mended: string }> = {
  FAILING_CHECKS: { name: 'failing checks', wrong: 'Its checks fail', mended: 'Fixed the failing checks' },
  CONFLICT: { name: 'merge conflict', wrong: 'It has a merge conflict', mended: 'Solved the merge conflict' },
};

/** What the agent prepares for this pull request, as the card's questions name it. */
const work = ({ fix, answers }: ReviewAnswersDto): string => fix === null ? 'the answers' : answers.length === 0 ? 'the fix' : 'the fix and the answers';

/** What a click pushes: the fix, the branch as it was moved onto its base, or the commits on top of it. */
const pushes = ({ fix, onto, commits }: ReviewAnswersDto): string => fix?.ready === true ? 'the fix' : onto !== null ? 'the rebased branch' : plural(commits, 'commit');

/** What a click sent, as its receipt says it. A reply whose post failed may be on the pull request, so it is never sent again. */
export function sentText({ commits, replies, failed }: SentAnswersDto, { fix, onto }: Pick<ReviewAnswersDto, 'fix' | 'onto'>): string {
  const pushed = fix?.ready === true ? 'Fix' : onto !== null ? 'Rebased branch' : plural(commits, 'commit');
  const went = [commits > 0 && `${pushed} pushed`, replies > 0 && `${replyCount(replies)} posted`].filter(Boolean).join(' and ');
  const lost = failed === 0 ? '' : `${replyCount(failed)} may be missing, so look at the pull request`;
  return [went, lost].filter(text => text !== '').join('. ');
}

/** What the card asks, by how the answers stand. */
export function answersAsk(view: ReviewAnswersDto): { icon: LucideIcon; text: string } {
  const ready = view.answers.filter(answer => answer.ready);
  const first = ready.find(answer => answer.decision !== null);
  switch (view.state) {
    case 'MOVED': return { icon: GitPullRequest, text: `${view.moved?.by != null ? `${view.moved.by} pushed to this branch`
      : (view.moved?.commits ?? 0) > 0 ? 'This branch has new commits' : 'The commits of the task changed'}. Prepare ${work(view)} again?` };
    case 'FAILED': return { icon: TriangleAlert, text: view.tests?.result === 'FAILED' ? 'A test fails after the change. Try again?' : `The agent did not finish ${work(view)}. Try again?` };
    default:
      if (first?.decision != null) return { icon: CircleQuestionMark, text: `${first.author} asks: ${first.decision.question}` };
      if (ready.length === 0 && view.fix !== null) return { icon: Wrench, text: `Push the fix for the ${CHORES[view.fix.chore].name}?` };
      return { icon: MessageSquareReply, text: `${view.commits > 0 ? `Push ${pushes(view)} and reply` : 'Reply'} to ${names(authors(ready))}?` };
  }
}

const authors = (answers: readonly ReviewAnswerDto[]): string[] => [...new Set(answers.map(answer => answer.author))];

/** What the agent was asked to deal with: what is wrong with the pull request, the reviewers, and when the newest of them wrote. */
function about({ fix, answers }: ReviewAnswersDto): string {
  const newest = answers.flatMap(answer => answer.at ?? []).sort().at(-1);
  return [fix !== null && CHORES[fix.chore].wrong,
    answers.length > 0 && `${names(authors(answers))} left ${plural(answers.length, 'comment')}${newest === undefined ? '' : ` ${ago(newest)}`}`].filter(Boolean).join(', and ');
}

const FENCED = /^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\1[^\n]*$|(?![\s\S]))/gm;

/** A comment on one line: its words, without the code it brings. */
function commentLine(comment: string): string {
  const text = comment.replace(/\r\n?/g, '\n');
  const words = plainLine(text.replace(FENCED, ' ')).replace(/\s+/g, ' ').trim();
  return words !== '' ? words : text.trim() === '' ? 'A comment without words' : 'Suggested code';
}

/** The lines of a change, as Changes draws them. Each of several parts says which lines it is. */
function diffLines(patch: string): ReviewCommentLine[] {
  const hunks = parseUnifiedDiff(patch);
  return hunks.flatMap(({ rows, newStart, newCount }) => rows.map((row, index) => ({ lineNumber: row.newLine, oldLine: row.oldLine,
    prefix: row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : ' ', text: row.content,
    over: hunks.length < 2 || index > 0 ? undefined : newCount < 2 ? `Line ${newStart}` : `Lines ${newStart}–${newStart + newCount - 1}` })));
}

/** Which part of a change is nearest to a line of the file as it was. */
function nearestPart(patch: string, line: number): number {
  const away = parseUnifiedDiff(patch).map(({ oldStart, oldCount }) => Math.max(oldStart - line, line - (oldStart + oldCount), 0));
  return away.indexOf(Math.min(...away));
}

/** One file's part of the change; its name opens the comment it answers on the pull request. It starts at the part nearest to `line`, not at the file's imports. */
function ChangedCode({ change, href, line = null }: { change: AnswerChangeDto; href?: string; line?: number | null }) {
  const lines = diffLines(change.patch);
  const box = useRef<HTMLDivElement>(null);
  const part = line === null ? 0 : nearestPart(change.patch, line);
  useLayoutEffect(() => {
    const start = box.current?.querySelectorAll('tr.is-hunk')[part];
    if (box.current !== null && start !== undefined && part > 0) box.current.scrollTop += start.getBoundingClientRect().top - box.current.getBoundingClientRect().top;
  }, [part, change.patch]);
  return <div className="answer-row__code">
    <CodeRef path={change.path} href={href} />
    {lines.length === 0 ? <p className="answer-row__note">No lines to show</p>
      : <div ref={box} className="comment-excerpt" role="group" aria-label={`Changes to ${change.path}`} tabIndex={0}><CodeExcerpt path={change.path} lines={lines} /></div>}
    {change.cut && <p className="answer-row__note">Only the start of a long change. The task shows all of it.</p>}
  </div>;
}

/** The reply as it will be posted, which the user can change. */
function OwnReply({ to, value, disabled, onChange }: { to: string; value: string; disabled: boolean; onChange: (text: string) => void }) {
  return <div className="answer-row__reply-field"><span aria-hidden="true">Your reply</span>
    <AnswerField value={value} label={`Your reply to ${to}`} maxLength={MAXIMUM_WORDS} disabled={disabled} onChange={onChange} /></div>;
}

/** How much these files changed together. */
const FilesStat = ({ files }: { files: readonly AnswerChangeDto[] }) =>
  <DiffStat additions={files.reduce((sum, file) => sum + file.additions, 0)} deletions={files.reduce((sum, file) => sum + file.deletions, 0)} bar={false} />;

/** One line that opens to more, with where it is at its end; a null icon is a spinner. */
function Row({ icon: Icon, tip, tone, text, opened = text, under, aside, children }: {
  icon: LucideIcon | null; tip: string; tone?: 'good'; text: ReactNode; /** What it says while open, when what it opens to has `text` in full. */ opened?: ReactNode;
  under?: ReactNode; aside?: ReactNode;
  /** Without it, the row opens to nothing. */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronUp : ChevronDown;
  const body = <>
    <span className={`answer-row__icon${tone === undefined ? '' : ` is-${tone}`}`} role="img" aria-label={tip} title={tip}>{Icon === null ? <Spinner size={16} /> : <Icon size={16} aria-hidden="true" />}</span>
    <span className="answer-row__words"><span className="answer-row__comment">{open ? opened : text}</span>{!open && under}</span>
    {aside !== undefined && <span className="answer-row__place">{aside}</span>}
  </>;
  return <li className={`answer-row${open ? ' is-open' : ''}`}>
    {children === undefined ? <div className="answer-row__head">{body}</div>
      : <button type="button" className="answer-row__head" aria-expanded={open} onClick={() => setOpen(!open)}>{body}<Chevron className="answer-row__chevron" size={14} aria-hidden="true" /></button>}
    {open && <div className="answer-row__more">{children}</div>}
  </li>;
}

/** Hands the user's words on, and gives a promise where they go at once. */
type Say = (said: string) => Promise<void> | void;

/** A way to have the agent change what it prepared, in the user's words. */
function AskForChange({ busy, disabled, onAsk }: { /** The agent is at something else now. */ busy: boolean; disabled: boolean; onAsk: Say }) {
  const [asking, setAsking] = useState(false);
  const [said, setSaid] = useState('');
  const { busy: telling, run } = useAsyncAction();
  const tell = () => { if (said.trim() !== '' && !disabled) void run(() => onAsk(said.trim())); };
  return asking
    ? <form className="answer-row__ask" onSubmit={event => { event.preventDefault(); tell(); }}>
      <AnswerField toAgent value={said} label="What should change?" placeholder="What should change?" maxLength={MAXIMUM_WORDS} disabled={disabled} onChange={setSaid} onEnter={tell} />
      <Button variant="ghost" size="icon-sm" type="button" aria-label="Cancel" title="Cancel" onClick={() => { setAsking(false); setSaid(''); }}><X aria-hidden="true" /></Button>
      <Button size="icon-sm" type="submit" aria-label="Tell the agent" title="Tell the agent" pending={telling} disabled={said.trim() === '' || disabled && !telling}><ArrowUp aria-hidden="true" /></Button>
    </form>
    : <div className="answer-row__acts"><Button variant="ghost" size="sm" type="button" disabled={disabled || busy} title={busy ? BUSY : undefined} onClick={() => setAsking(true)}><Pencil size={14} aria-hidden="true" />Ask for a change</Button></div>;
}

/** What the agent mended, in its own words, with the code it changed for it. */
function FixRow({ fix, files, busy, disabled, onAsk }: { fix: AnswerFixDto; files: readonly AnswerChangeDto[]; busy: boolean; disabled: boolean; onAsk: Say }) {
  const { wrong, mended } = CHORES[fix.chore];
  if (!fix.ready) return <Row icon={null} tip="Being fixed" text={wrong} under={<span className="answer-row__note">Being fixed, ready in a few minutes</span>} />;
  return <Row icon={CircleCheck} tip="Fixed" tone="good" text={fix.said === null ? mended : headWords(plainLine(fix.said))} aside={files.length === 0 ? undefined : <FilesStat files={files} />}>
    {files.map(file => <ChangedCode key={file.path} change={file} />)}
    <AskForChange busy={busy} disabled={disabled} onAsk={onAsk} />
  </Row>;
}

/** One reviewer's comment and its answer on two lines, which open to the whole comment, what the agent changed for it, the reply's field and a way to ask for another change. */
function AnswerRow({ answer, repo, passed, several, busy, reply, disabled, onReply, onAsk }: {
  answer: ReviewAnswerDto;
  repo: string;
  /** The tests of the change passed. */
  passed: boolean;
  /** More than one person wrote, so each row names its own. */
  several: boolean;
  /** The agent answers another comment now. */
  busy: boolean;
  reply: string;
  disabled: boolean;
  onReply: (text: string) => void;
  onAsk: Say;
}) {
  const where = place(answer);
  const who = withPeople(answer.author, [answer.author]);
  const text = <>{several && <>{who}: </>}{headWords(commentLine(answer.comment))}</>;
  const aside = <>{where !== null && <code>{where}</code>}{answer.change !== null && <DiffStat additions={answer.change.additions} deletions={answer.change.deletions} bar={false} />}</>;
  if (!answer.ready) {
    return <Row icon={null} tip="Being answered" text={text} aside={aside} under={<span className="answer-row__note">Being answered, ready in a few minutes</span>} />;
  }
  return <Row icon={answer.changed ? CircleCheck : MessageSquareReply} tip={answer.changed ? 'Changed' : 'Answered without a change'} tone={answer.changed ? 'good' : undefined} text={text} aside={aside}
    opened={<>{who} commented{answer.at !== null && ` ${ago(answer.at)}`}</>}
    under={<span className="answer-row__reply"><CornerDownRight size={14} aria-hidden="true" /><span>{reply}</span></span>}>
    {answer.comment.trim() !== '' && <TimelineQuote lines={6} more="Show the whole comment">{renderMarkdown(answer.comment, repo)}</TimelineQuote>}
    {(answer.change !== null || answer.path !== null) && <p className="answer-row__note">{answer.change !== null ? 'What the agent changed' : 'The code it is about'}</p>}
    {answer.change !== null ? <ChangedCode change={answer.change} href={answer.url ?? undefined} line={answer.line} />
      : answer.path !== null && <div className="answer-row__code"><CodeRef path={answer.path} lines={answer.line === null ? undefined : String(answer.line)} href={answer.url ?? undefined} />
        {answer.code !== null && <div className="comment-excerpt"><CodeExcerpt path={answer.path} lines={[{ lineNumber: answer.line, prefix: ' ', text: answer.code }]} /></div>}</div>}
    {answer.test !== null && <p className="answer-row__note">{passed ? <CircleCheck className="is-good" size={14} aria-hidden="true" /> : <CircleAlert size={14} aria-hidden="true" />}
      {passed ? 'New test passes: ' : 'New test, not run: '}<code>{answer.test}</code></p>}
    <OwnReply to={answer.author} value={reply} disabled={disabled} onChange={onReply} />
    <AskForChange busy={busy} disabled={disabled} onAsk={onAsk} />
  </Row>;
}

/** A comment only the user can answer: where it is, the two answers with what each means, and the reply that goes with the picked one. */
function OwnDecision({ answer, first, picked, reply, disabled, onPick, onReply }: {
  answer: ReviewAnswerDto; /** The card's own question asks it already. */ first: boolean; picked: number; reply: string; disabled: boolean; onPick: (choice: number) => void; onReply: (text: string) => void;
}) {
  const { decision } = answer;
  if (decision === null) return null;
  const where = place(answer);
  return <div className="answers__decision">
    {!first && <p className="answers__question"><CircleQuestionMark size={16} aria-hidden="true" />{answer.author} asks: {headWords(decision.question)}</p>}
    {where !== null && <div className="answers__facts"><code title={answer.path ?? undefined}>{where}</code>{answer.code !== null && <code className="answers__line">{answer.code.trim()}</code>}</div>}
    <ChoiceGroup aria-label={`Your answer to ${answer.author}`} value={String(picked)} disabled={disabled} onValueChange={choice => onPick(Number(choice))}>
      {decision.choices.map((choice, index) => <Choice key={index} value={String(index)} title={choice.label}
        description={choice.change ? `${choice.reason} The agent changes it and tests it first, which takes a few minutes.` : choice.reason} />)}
    </ChoiceGroup>
    <OwnReply to={answer.author} value={reply} disabled={disabled} onChange={onReply} />
  </div>;
}

const NotSent = ({ children }: { children: ReactNode }) => <span title="Nothing is pushed or posted before you click"><Lock size={14} aria-hidden="true" />{children}</span>;

/** What a click sends, on one line: how much it changes, how its tests ended, and that nothing has left this Mac. */
function Facts({ view, lead }: { view: ReviewAnswersDto; lead?: ReactNode }) {
  const { tests, commits, onto } = view;
  return <div className="answers__facts">
    {lead}
    {onto !== null && <span title={`Its commits now start from the newest ${onto}. The push replaces the branch.`}><GitBranch size={14} aria-hidden="true" />Rebased onto {onto}</span>}
    {commits > 0 && view.answers.length > 0 && <DiffStat additions={view.additions} deletions={view.deletions} bar={false} />}
    {commits > 0 && (tests?.result === 'PASSED'
      ? <span title="The agent ran the tests of the changed code on this Mac. GitHub runs its checks after the push."><CircleCheck className="is-good" size={14} aria-hidden="true" />Tests pass</span>
      : <span title={view.problem ?? 'The agent did not run the tests of the changed code. GitHub runs its checks after the push.'}><CircleAlert className="is-needs" size={14} aria-hidden="true" />Tests not run</span>)}
    <NotSent>Only on this Mac</NotSent>
  </div>;
}

type Words = { replies: Record<string, string>; picked: Record<number, number> };
const NO_WORDS: Words = { replies: {}, picked: {} };

/** What was prepared as it stands now, read again while the card is on screen, since a newer comment can join it. */
function useAnswers({ id, taskId, workspaceId }: AppNotice): { view: ReviewAnswersDto | null | undefined; error: string | null; read: () => Promise<void> } {
  const [found, setFound] = useState<{ view: ReviewAnswersDto | null | undefined; error: string | null }>({ view: undefined, error: null });
  const latest = useRef(id);
  latest.current = id;
  const read = useCallback(async () => {
    try {
      const view = await window.bridge.readReviewAnswers(taskId, workspaceId);
      if (latest.current === id) setFound({ view, error: null });
    }
    catch (failure) { if (latest.current === id) setFound(current => ({ ...current, error: errorMessage(failure) })); }
  }, [id, taskId, workspaceId]);
  useEffect(() => pollVisible(read, REREAD_MS), [read]);
  return { ...found, read };
}

/** What waits on the user: what it is about, the question, what stands behind it, and the buttons that answer it for the card's row of actions. */
export type AskedAnswers = {
  said: string; people: string[]; threads: ReadonlySet<number>; icon: LucideIcon; question: string; since: string; body: ReactNode;
  actions: { start: ReactNode; end?: ReactNode; error?: string | null };
};

/**
 * What an agent prepared for a pull request on this Mac: the fix of what keeps it from merging, and each reviewer's comment with its reply and
 * its change, sent with one click. The card on Home and the pull request's own page draw it.
 */
export function useReviewAnswers(notice: AppNotice, { onOpen, onClear }: { onOpen: () => void; onClear: () => void }): AskedAnswers {
  const { taskId, workspaceId } = notice;
  const { view, error, read } = useAnswers(notice);
  const scope = useHoldScope();
  const { busy, error: failure, run: atOnce } = useAsyncAction();
  // By task, so the user's words outlive a newer answer that joins the card.
  const card = `${ANSWERS_NOTICE}${taskId}`;
  const [words, setWords] = useKept(card, 'words', NO_WORDS);
  const act = (says: HoldWords, run: HeldRun): Promise<void> | void => {
    if (scope === null) return atOnce(async () => { await run(); });
    scope.hold(says, run);
  };
  const open = <Button variant={scope === null ? 'outline' : 'ghost'} size="sm" type="button" className="assistant-button" onClick={onOpen}>Open task<ArrowUpRight size={14} aria-hidden="true" /></Button>;
  // Settled elsewhere, or back with the agent; the notice goes with the next read.
  if (view == null || view.state === 'WORKING' || view.state === 'STOPPED') {
    return { icon: MessageSquareReply, question: view === undefined ? notice.message : 'This no longer waits for you.', since: notice.occurredAt, said: 'Prepared by an agent on this Mac', people: [], threads: new Set(),
      body: view === undefined && (error === null ? <Loading className="p-0 text-xs">Loading…</Loading>
        : <Failure line className="px-0" title="Couldn’t load what the agent prepared" why={error} onRetry={read} />), actions: { start: open } };
  }
  const off = busy || scope?.acting !== undefined;
  const ready = view.answers.filter(answer => answer.ready);
  const deciding = ready.filter(answer => answer.decision !== null);
  const pickOf = (answer: ReviewAnswerDto) => words.picked[answer.commentId] ?? 0;
  const choiceOf = (answer: ReviewAnswerDto) => answer.decision?.choices[pickOf(answer)];
  // Each of the two answers keeps its own words.
  const replyKey = (answer: ReviewAnswerDto) => answer.decision === null ? String(answer.commentId) : `${answer.commentId}:${pickOf(answer)}`;
  const replyOf = (answer: ReviewAnswerDto) => words.replies[replyKey(answer)] ?? choiceOf(answer)?.reply ?? answer.reply ?? '';
  const onReply = (answer: ReviewAnswerDto) => (text: string) => setWords({ ...words, replies: { ...words.replies, [replyKey(answer)]: text } });
  const done = () => { forgetKept(card); onClear(); };
  const ask = answersAsk(view);
  const people = authors(view.answers);
  const { fix } = view;
  // Only code waits, and no words to a reviewer.
  const alone = view.answers.length === 0;
  const drawn = { ...ask, question: ask.text, since: view.since, said: about(view), people, threads: new Set(view.answers.map(answer => answer.threadId)) };
  const button = (label: string, onClick: () => Promise<void> | void, title: string) =>
    <WaitButton variant={scope === null ? 'outline' : 'ghost'} size="sm" className="assistant-button" busy={off} title={title} onClick={onClick}>{label}</WaitButton>;
  const main = (label: string, Icon: LucideIcon, onClick: () => Promise<void> | void, title?: string, blocked = false) =>
    <WaitButton size="sm" className="assistant-button is-primary" busy={off} disabled={blocked} title={title} onClick={onClick}><Icon size={14} aria-hidden="true" />{label}</WaitButton>;
  const keep = () => act({ pending: `Nothing is ${alone ? 'pushed' : 'sent'}`, done: `Nothing was ${alone ? 'pushed' : 'sent'}.${view.commits > 0 ? ' The commit stays in the task.' : ''}`, icon: EyeOff, tone: 'muted' },
    async () => { await window.bridge.keepReviewAnswers(taskId, workspaceId); done(); });
  const no = button(alone ? 'Don’t push' : 'Don’t send', keep, `${alone ? 'Push' : 'Send'} nothing and drop ${work(view)}`);
  if (view.state === 'MOVED' || view.state === 'FAILED') {
    const again = () => act({ pending: 'Starting the agent again', done: 'The agent is at it again. You get the card when it is ready.', icon: RefreshCw },
      async () => { await window.bridge.againReviewAnswers(taskId, workspaceId); onClear(); });
    const moved = view.state === 'MOVED';
    const failing = view.tests?.failing;
    return { ...drawn,
      body: <div className="answers__facts">
        {moved ? (view.moved?.commits ?? 0) > 0 && <span><GitCommitHorizontal size={14} aria-hidden="true" />{plural(view.moved?.commits ?? 0, 'new commit')}</span>
          : failing != null ? <span><CircleX className="is-bad" size={14} aria-hidden="true" /><code>{failing}</code></span>
            : view.problem !== null && <span title={view.problem}>{plainLine(view.problem)}</span>}
        <NotSent>{moved ? `Nothing was ${alone ? 'pushed' : 'sent'}` : 'Only on this Mac'}</NotSent>
      </div>,
      actions: { start: open, error: failure, end: <>
        {main(moved ? 'Prepare again' : 'Try again', RefreshCw, again)}
        {moved ? no : button('I’ll do it', keep, 'The agent leaves it to you. Nothing is sent.')}
      </> } };
  }
  const changing = deciding.some(answer => choiceOf(answer)?.change === true);
  const answering = ready.length < view.answers.length || fix?.ready === false;
  const blocked = ready.some(answer => replyOf(answer).trim() === '') ? 'One reply is empty' : changing && answering ? BUSY : undefined;
  const send = () => {
    const click: AnswersClickDto = { head: view.head ?? '', replies: Object.fromEntries(ready.map(answer => [answer.commentId, replyOf(answer).trim()])),
      picked: Object.fromEntries(deciding.map(answer => [answer.commentId, pickOf(answer)])) };
    const posts = `${view.commits > 0 ? 'posting' : 'Posting'} ${replyCount(ready.length)}`;
    return act(changing ? { pending: 'Telling the agent to make the change', done: 'The agent makes the change. Then it pushes and replies.', icon: Send }
      : { pending: [view.commits > 0 && `Pushing ${pushes(view)}`, ready.length > 0 && posts].filter(Boolean).join(' and '), done: 'Sent', icon: Send },
    async () => {
      const sent = await window.bridge.sendReviewAnswers(taskId, workspaceId, click);
      done();
      return sent.changing ? undefined : sentText(sent, view);
    });
  };
  const askForChange = (id: number, answer?: ReviewAnswerDto) => (said: string) => act({ pending: 'Telling the agent what to change', icon: Pencil,
    done: `The agent works on “${said.length > 60 ? `${said.slice(0, 60).trimEnd()}…` : said}”. You get the card again when it is ready.` }, async () => {
    await window.bridge.changeReviewAnswer(taskId, workspaceId, id, said);
    // What the agent writes now is what the user asked for, so their earlier edit of this reply goes.
    if (answer !== undefined) setWords({ ...words, replies: Object.fromEntries(Object.entries(words.replies).filter(([key]) => key !== replyKey(answer))) });
    onClear();
  });
  const rows = view.answers.filter(answer => !deciding.includes(answer));
  const others = rows.filter(answer => answer.ready).length;
  // The code of a fix is told from no other, so its row shows all that is not an answer's.
  const rest = fix?.ready === true ? [] : view.otherFiles;
  return { ...drawn,
    body: <>
      {deciding.map((answer, index) => <OwnDecision key={answer.commentId} answer={answer} first={index === 0} picked={pickOf(answer)} reply={replyOf(answer)} disabled={off}
        onPick={choice => setWords({ ...words, picked: { ...words.picked, [answer.commentId]: choice } })} onReply={onReply(answer)} />)}
      {(deciding.length === 0 || others > 0) && <Facts view={view} lead={deciding.length > 0 && <span className="answers__more">{others} more {others === 1 ? 'is' : 'are'} ready</span>} />}
      {(fix !== null || rows.length + rest.length > 0) && <ul className="answers__rows">
        {fix !== null && <FixRow fix={fix} files={view.otherFiles} busy={answering} disabled={off} onAsk={askForChange(fix.id)} />}
        {rows.map(answer => <AnswerRow key={answer.commentId} answer={answer} repo={view.repo} passed={view.tests?.result === 'PASSED'} several={people.length > 1} busy={answering} reply={replyOf(answer)} disabled={off}
          onReply={onReply(answer)} onAsk={askForChange(answer.commentId, answer)} />)}
        {rest.length > 0 && <Row icon={Files} tip="Sent with the changes above" text={`${plural(rest.length, 'more file')} in this ${view.commits === 1 ? 'commit' : 'push'}`} aside={<FilesStat files={rest} />}>
          {rest.map(file => <ChangedCode key={file.path} change={file} />)}</Row>}
      </ul>}
    </>,
    actions: { start: open, error: failure, end: <>
      {main(changing ? 'Change, push and reply' : ready.length === 0 ? 'Push' : view.commits > 0 ? 'Push and reply' : ready.length === 1 ? 'Post reply' : 'Post replies', ready.length === 0 ? Upload : Send, send, blocked, blocked !== undefined)}
      {no}
    </> } };
}
