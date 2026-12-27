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
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { Spinner } from '@shifting/ui/slate';
import { ArrowUpRight, Check, ChevronDown, ChevronRight, ChevronUp, CircleHelp, CircleStop, TriangleAlert, X } from 'lucide-react';
import AssistantNotes from '../agents/AssistantNotes';
import type { RunningTask } from '../agents/runningTaskModel';
import { taskTarget, useRunningTasks } from '../agents/RunningTasks';
import { TaskTypeIcon } from '../agents/TaskListCards';
import { TASK_TYPES, type TaskType } from '../agents/taskList';
import { IconButton } from '../cards/Card';
import { zoomReference } from '../githubReference';
import { undoSeconds, unsaid, type Held } from '../home/hold';
import { openTarget } from '../home/TodayList';
import { repoName } from '../home/work';
import { APPROVAL_NOTICE, type AppNotice } from '../notices/contracts';
import { laneLabel } from '../settings/model';
import { ago } from '@shifting/ui/relativeTime';
import { useMenu } from '@shifting/ui/useMenu';
import { usePopoverDismiss } from '@shifting/ui/usePopoverDismiss';
import { useNow } from '../useNow';
import { ApprovalCard, DISMISS_WORDS, NoticeCard, ReplyBox, StopButton, SubjectIcon, sendToTask, useLive } from './Cards';
import { pillName, pillWords, taskPills, type PillState, type TaskPill } from './model';
import { ResultCard, type CardHost } from './ResultCards';
import { inDecision, laneOf, takesWords } from './results';
import { SmallCard, UnlessBeside, useActions } from './SmallCard';
import { useUnsentWords } from './unsent';
import { useDigests } from './useDigests';
import '../css/assistant.css';

/** How many pills show beside the bar before the rest fold into +N. */
const SHOWN = 3;
// Under this, the pills would push into a page's own top bar, such as Home's tabs beside the work list, so they fold into one count.
const WIDE = '(min-width: 1800px)';
const NO_NOTICES: AppNotice[] = [];

/** A length of time as a clock shows it: m:ss, or h:mm:ss past an hour. */
export function clockLength(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const pad = (value: number) => String(value).padStart(2, '0');
  const hours = Math.floor(seconds / 3600);
  return hours > 0 ? `${hours}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}` : `${Math.floor(seconds / 60)}:${pad(seconds % 60)}`;
}

const STATE_WORDS: Record<PillState, string> = { working: 'Working', waiting: 'Waiting on you', done: 'Done', stopped: 'Stopped', failed: 'Failed' };

function StateIcon({ state, size = 14 }: { state: PillState; size?: number }) {
  switch (state) {
    case 'working': return <Spinner size={size} />;
    case 'waiting': return <CircleHelp size={size} aria-hidden="true" />;
    case 'done': return <Check size={size} aria-hidden="true" />;
    case 'stopped': return <CircleStop size={size} aria-hidden="true" />;
    case 'failed': return <TriangleAlert size={size} aria-hidden="true" />;
  }
}

/** What an action on a task's card says on its pill: when it goes, that it does, or what it did. */
function heldWord(notice: AppNotice, held: Held, now: number): string {
  if (held.phase === 'done') return held.done;
  const answer = inDecision(notice) && held.pending !== DISMISS_WORDS.pending;
  return held.phase === 'running' ? answer ? 'Sending your answer' : held.pending : `${answer ? 'Your answer goes' : held.pending.replace('…', '')} in ${undoSeconds(held, now)}s`;
}

const subscribeWide = (changed: () => void) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
};

/**
 * The tasks at work, waiting on the user, or ended with a report not read yet, beside the bar: in a wide window up to three pills, then +N;
 * otherwise one count that lists them. The count says how many wait on the user, in amber, or else how many are at work. A pill opens its
 * task's report or question, newest steps and a reply box under it.
 */
export default function TaskPills({ notices, onActive }: {
  notices: AppNotice[];
  /** Whether a pill's popover shows, so what is under it gives way as it does for the bar. */
  onActive: (active: boolean) => void;
}) {
  const tasks = useRunningTasks();
  // The task whose card is open, as it was last listed, or 'more' for the list of the folded ones.
  const [opened, setOpened] = useState<RunningTask | 'more' | null>(null);
  const task = opened === 'more' ? null : opened;
  const pills = useMemo(() => taskPills(tasks, notices, task), [notices, task, tasks]);
  const wide = useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches, () => true);
  const shown = wide ? pills.slice(0, SHOWN) : [];
  const rest = wide ? pills.slice(SHOWN) : pills;
  const open = pills.find(pill => pill.task.id === task?.id);
  const listed = tasks.find(each => each.id === task?.id);
  if (listed !== undefined && listed !== task) setOpened(listed);
  // A list that ran empty is closed, so the next task to start does not open it again.
  if (opened === 'more' && rest.length === 0) setOpened(null);
  const showing = opened !== null;
  const heldFor = useActions();
  const now = useNow(pills.some(pill => heldFor(pill.notice)?.phase === 'held'));
  // One whose card the user acted on asks for nothing, until the action fails or the next read says where its task stands.
  const look = ({ state, notice }: TaskPill): { state: PillState; word: string; unread: boolean } => {
    const held = heldFor(notice);
    if (notice !== null && held !== undefined && held.phase !== 'failed') return { state: held.phase === 'done' ? 'done' : 'working', word: heldWord(notice, held, now), unread: false };
    return { state, word: STATE_WORDS[state], unread: notice !== null && state !== 'working' && state !== 'waiting' };
  };
  // Whether the user opened the card, so it takes the keyboard: one that opens or changes by itself must not catch what is typed elsewhere.
  const taken = useRef(false);
  // An action that failed opens its card with the reason, once no other card is open and unless something else has said it.
  useEffect(() => {
    if (opened !== null) return;
    const failed = pills.find(({ notice }) => { const held = heldFor(notice); return held?.phase === 'failed' && unsaid(held.key); });
    if (failed === undefined) return;
    taken.current = false;
    setOpened(failed.task);
  }, [heldFor, opened, pills]);
  const root = useRef<HTMLDivElement>(null);

  // Page top bars leave the pills their room beside the bar's.
  useLayoutEffect(() => {
    const node = root.current;
    const page = node?.closest<HTMLElement>('.browser-workspace');
    if (node == null || page == null) return;
    const sized = new ResizeObserver(() => page.style.setProperty('--ask-pills-width', `${node.offsetWidth === 0 ? 0 : node.offsetWidth + 8}px`));
    sized.observe(node);
    return () => { sized.disconnect(); page.style.removeProperty('--ask-pills-width'); };
  }, []);

  useLayoutEffect(() => onActive(showing), [onActive, showing]);
  const menu = useMenu(() => setOpened(null), true);

  const states = rest.map(pill => look(pill).state);
  const waiting = states.filter(state => state === 'waiting').length, working = states.filter(state => state === 'working').length, reports = rest.length - waiting - working;
  const told = pillWords(waiting, working, reports);
  // Where the line in the list stands. One just answered keeps its place over it until its task goes on.
  const asking = rest.filter(pill => pill.state === 'waiting').length;
  const show = (each: RunningTask) => { taken.current = true; setOpened(each); };
  return (
    <div ref={root} className="task-pills" role="group" aria-label="Tasks">
      {shown.map(pill => {
        const { state, word, unread } = look(pill);
        return <button key={pill.task.id} type="button" className={`task-pill is-${state}`} aria-expanded={pill === open}
          title={`${word} · ${pillName(pill.task)} · ${pill.task.repository}`} onClick={() => pill === open ? setOpened(null) : show(pill.task)}>
          <StateIcon state={state} />
          <span className="task-pill__title">{pillName(pill.task)}</span>
          {unread && <span className="task-pill__dot" aria-label="Report not read yet" />}
        </button>;
      })}
      {rest.length > 0 && (
        <button type="button" className={`task-pill is-count${waiting > 0 ? ' is-waiting' : ''}`} aria-expanded={opened === 'more'}
          aria-label={`${shown.length > 0 ? 'More tasks: ' : 'Tasks: '}${told}`} title={told} onClick={() => setOpened(opened === 'more' ? null : 'more')}>
          {wide ? `+${waiting || rest.length}` : waiting > 0 ? waiting : <>
            {working > 0 ? <Spinner size={12} /> : <Check size={12} aria-hidden="true" />}
            {working || reports}
            {working > 0 && reports > 0 && <span className="task-pill__dot" />}
          </>}
        </button>
      )}
      {opened === 'more' && (
        <section ref={menu} className="task-pop is-list slate-menu" data-soft="menu" aria-label="More tasks">
          {rest.map((pill, index) => {
            const { state, word } = look(pill), type = KINDS[pill.task.kind];
            return <Fragment key={pill.task.id}>
              {index > 0 && index === asking && <hr className="slate-menu__line" />}
              <button type="button" className={`slate-menu__item is-${state}`} title={`${pillName(pill.task)} · ${pill.task.repository}`} onClick={() => show(pill.task)}>
                <StateIcon state={state} size={16} />
                <span className="slate-menu__label">{pillName(pill.task)}</span>
                {/* The spinner says it at work. */}
                <span className={word === STATE_WORDS.working ? 'sr-only' : 'slate-menu__note'}>{word}</span>
                <span className="task-pop__kind" title={TASK_TYPES[type].label}><TaskTypeIcon type={type} size={14} /></span>
              </button>
            </Fragment>;
          })}
        </section>
      )}
      {open !== undefined && <TaskPopover key={open.task.id} pill={open} taken={taken} onClose={() => setOpened(null)} />}
    </div>
  );
}

const KINDS: Record<RunningTask['kind'], TaskType> = { TASK: 'dev', REVIEW: 'review', CHERRY_PICK: 'cherry', CI_FIX: 'ci' };

/** What a task works on: its pull request in its state's colour, else its Jira ticket or its issue, else its repository. */
function TaskPlace({ task: { repository, workspaceId, pullRequestNumber, issueNumber, jiraKey } }: { task: RunningTask }) {
  const [kind, number] = pullRequestNumber !== null ? ['PULL', pullRequestNumber] as const : jiraKey !== null ? ['JIRA', null] as const : ['ISSUE', issueNumber] as const;
  if (number === null && jiraKey === null) return repoName(repository);
  return <><SubjectIcon subject={{ kind, repo: repository, number, workspaceId, accountId: null }} />{kind === 'JIRA' ? jiraKey : `${repoName(repository)} #${number}`}</>;
}

/** Words for the task's next turn while its card has no box for them. */
function NotSent({ taskId }: { taskId: string }) {
  const words = useUnsentWords(taskId).trim();
  return words === '' ? null : <p className="task-pop__unsent">Not sent: {words}</p>;
}

/** One task under its pill: what it reported or asks, its newest steps, Stop, and one box for its next turn. */
function TaskPopover({ pill, taken, onClose }: { pill: TaskPill; taken: RefObject<boolean>; onClose: () => void }) {
  const { task, state, notice } = pill, name = pillName(task);
  const { steps, turnId, brief } = useLive(task.id);
  const [stepsOpen, setStepsOpen] = useState(state === 'working');
  const read = useMemo(() => notice === null ? NO_NOTICES : [notice], [notice]);
  const { digests } = useDigests(read);
  const now = useNow(state === 'working');
  // A review's own task is not interactive, so the task layer refuses it: a review opens its conversation instead.
  const openTask = () => {
    onClose();
    zoomReference(taskTarget(task));
  };
  const host: CardHost = {
    show: target => { onClose(); openTarget(target); },
    openNotice: openTask,
    openUrl: url => { onClose(); void window.bridge.openInAppBrowser(url); },
  };
  const digest = notice === null ? undefined : digests.get(notice.id);
  const type = KINDS[task.kind];
  // What it asks or reports has a box of its own.
  const replies = notice === null && task.kind === 'TASK';
  const card = useRef<HTMLElement>(null);
  const dismiss = usePopoverDismiss<HTMLElement>(onClose, true);
  useLayoutEffect(() => card.current === null ? undefined : dismiss(card.current), [dismiss]);
  // The keyboard goes to the box for the task's next words, after those there, or else to the card itself: a question's box is not for them.
  const enter = () => {
    const field = replies || notice !== null && takesWords(notice) ? card.current?.querySelector('textarea') : null;
    (field ?? card.current)?.focus();
    field?.setSelectionRange(field.value.length, field.value.length);
  };
  useEffect(() => {
    if (!taken.current) return;
    // A task later, so the key that opened it is not typed in its box. A report with nothing in its box is there to be read.
    const timer = window.setTimeout(() => {
      if (replies || card.current?.querySelector('textarea')?.value) enter();
      else card.current?.focus();
    });
    return () => window.clearTimeout(timer);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, as it opens
  // What has the keyboard can go while the card stays, such as a box whose words were sent or whose task now asks something.
  const inside = card.current?.contains(document.activeElement) === true;
  useLayoutEffect(() => { if (inside && document.activeElement === document.body) enter(); });
  const about = [notice === null ? null : laneLabel(notice.laneId), state === 'working' ? clockLength(now - Date.parse(task.startedAt))
    : notice === null ? STATE_WORDS[state] : state === 'waiting' ? null : `${STATE_WORDS[state].toLowerCase()} ${ago(notice.occurredAt)}`].filter(part => part !== null);
  return (
    <section ref={card} className="task-pop slate-menu" data-soft="popover" aria-label={name} tabIndex={-1}>
      <header className="task-pop__head">
        <span className="task-pop__type" role="img" aria-label={`${TASK_TYPES[type].label} task`} title={`${TASK_TYPES[type].label} task`}><TaskTypeIcon type={type} size={16} /></span>
        <span className="task-pop__title" title={name}>{name}</span>
        <IconButton label="Open the task" title="Open the task" onClick={openTask}><ArrowUpRight size={16} aria-hidden="true" /></IconButton>
        <IconButton label="Close" title="Close (Esc)" onClick={onClose}><X size={16} aria-hidden="true" /></IconButton>
        <span className="task-pop__meta" title={task.repository}><TaskPlace task={task} />{about.map(part => ` · ${part}`)}</span>
      </header>
      {notice !== null && <UnlessBeside notice={notice} onAnswer={onClose}>
        <SmallCard notice={notice} place="corner">
          {notice.id.startsWith(APPROVAL_NOTICE) ? <ApprovalCard notice={notice} conversation={null} onAnswered={() => {}} onOpen={openTask} />
            : inDecision(notice) ? <NoticeCard notice={notice} digest={digest} onOpen={openTask} onClear={() => window.bridge.removeAppNotice(notice.id)} />
              : <ResultCard notice={notice} lane={laneOf(notice, digest)} digest={digest} host={host} />}
        </SmallCard>
      </UnlessBeside>}
      {notice !== null && !takesWords(notice) && <NotSent taskId={task.id} />}
      {steps.length > 0 && (
        <div className="task-pop__steps">
          <button type="button" className="task-pop__fold" aria-expanded={stepsOpen} onClick={() => setStepsOpen(value => !value)}>
            <span>Steps · {steps.length}</span>{stepsOpen ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
          </button>
          {stepsOpen && (
            <ol aria-label="Newest steps">
              {steps.map((each, index) => (
                <li key={index} className={each.endedAt === null ? 'is-live' : undefined} title={each.text}>
                  {each.endedAt === null ? <ChevronRight size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
                  <span>{each.text}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
      {brief !== null && <AssistantNotes notes={brief} />}
      {state === 'working' && task.kind === 'TASK' && turnId !== null && <div className="task-pop__stop"><StopButton turnId={turnId} /></div>}
      {replies && <ReplyBox taskId={task.id} onSend={async (text, key, files) => { await sendToTask(task.id, text, key, undefined, files); }} onCancel={onClose} />}
    </section>
  );
}
