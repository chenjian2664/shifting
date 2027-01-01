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
import { Check, CheckCheck } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import type { RunningTask } from '../agents/runningTaskModel';
import { taskTarget, useAllRunningTasks } from '../agents/RunningTasks';
import { TaskTypeIcon } from '../agents/TaskListCards';
import type { TaskType } from '../agents/taskList';
import { getCached } from '../dataCache';
import { zoomReference } from '../githubReference';
import { hold } from '../home/hold';
import { repoName } from '../home/work';
import type { AppNotice } from '../notices/contracts';
import { requestPullReview } from '../pulls/changesRequest';
import type { AgendaDto } from '../types';
import { plural } from '@shifting/ui/displayText';
import { relativeTime } from '@shifting/ui/relativeTime';
import { Button } from '@shifting/ui/slate';
import { useMenu } from '@shifting/ui/useMenu';
import { useNow } from '../useNow';
import { pullOf, READ_WORDS } from './Cards';
import { waitingName, waitingTasks, waitsFor, type WaitingTask } from './model';
import { useActions } from './SmallCard';
import { useDigests } from './useDigests';
import '../css/assistant.css';

const NO_NOTICES: AppNotice[] = [];
const KINDS: Record<RunningTask['kind'], TaskType> = { TASK: 'dev', REVIEW: 'review', CHERRY_PICK: 'cherry', CI_FIX: 'ci' };

/**
 * What the user set aside on Home, as Home read it last, until the first of it comes back.
 * ponytail: what comes back with a push or with passing checks counts again only once Home reads its list; ask the backend here if that is too late.
 */
function putOff(): readonly string[] {
  const agenda = getCached<AgendaDto>('seed:agenda:');
  return agenda?.nextHoldAt != null && Date.parse(agenda.nextHoldAt) <= Date.now() ? [] : agenda?.heldNotices ?? [];
}

/** Opens a task where it waits: a finished review at its comments, on its pull request, and anything else on the task's own page. */
function open({ task, notice }: WaitingTask): void {
  const pull = notice.kind === 'TURN_FINISHED' && notice.reviewId !== null ? pullOf(notice) : null;
  if (pull === null) {
    zoomReference(taskTarget(task));
    return;
  }
  requestPullReview(pull.repo, pull.number);
  zoomReference({ kind: 'pull', ...pull, workspaceId: task.workspaceId, reviewId: notice.reviewId ?? undefined });
}

/** A row stands for one notice, even when Home groups several on the same pull request. */
function markRead({ task, notice }: WaitingTask): void {
  hold(notice.id, READ_WORDS, { verdict: waitingName(task), itemKey: repoName(notice.pullRequest ?? notice.repository), by: '' },
    () => window.bridge.removeAppNotice(notice.id));
}

function markAllRead(waiting: WaitingTask[]): void {
  const ids = waiting.flatMap(each => each.noticeIds);
  const count = plural(ids.length, 'notice');
  hold(`waiting:${crypto.randomUUID()}`, { pending: `Marking ${count} as read`, done: `Marked ${count} as read`, icon: CheckCheck, tone: 'muted' },
    { verdict: count, itemKey: '', by: 'Waiting on you', covers: ids }, async () => {
      await Promise.all(ids.map(id => window.bridge.removeAppNotice(id)));
    });
}

/** How many minutes an approval still waits, or since when a task does. */
const timeOf = ({ expiresAt, occurredAt }: AppNotice, now: number): string => expiresAt === undefined ? relativeTime(occurredAt, { suffix: false, now })
  : `${Math.ceil(Math.max(0, Date.parse(expiresAt) - now) / 60_000)}m left`;

/**
 * How many tasks wait on the user, beside the Assistant's bar, and which: each opens where it asks. There is nothing while tasks only run or
 * are done, which the work list shows, nor on Home, which lists what waits itself.
 */
export default function WaitingTasks({ notices, onHome, onActive }: {
  notices: AppNotice[];
  onHome: boolean;
  /** Whether the list shows, so what is under it gives way as it does for the bar. */
  onActive: (active: boolean) => void;
}) {
  const tasks = useAllRunningTasks(), heldFor = useActions();
  const { digests } = useDigests(onHome ? NO_NOTICES : notices);
  const [listed, setListed] = useState(false);
  const now = useNow(listed);
  const aside = putOff();
  // One the user acted on asks for nothing, until the action fails or the next read says where its task stands.
  const waiting = onHome ? [] : waitingTasks(notices, tasks, digests, notice => aside.includes(notice.id) || (heldFor(notice)?.phase ?? 'failed') !== 'failed');
  // A list that ran empty is closed, so the next task to wait does not open it again.
  if (listed && waiting.length === 0) setListed(false);
  const root = useRef<HTMLDivElement>(null), menu = useMenu(() => setListed(false), true);

  // Page top bars leave the count its room beside the bar's.
  useLayoutEffect(() => {
    const node = root.current;
    const page = node?.closest<HTMLElement>('.browser-workspace');
    if (node == null || page == null) return;
    const sized = new ResizeObserver(() => page.style.setProperty('--ask-count-width', `${node.offsetWidth === 0 ? 0 : node.offsetWidth + 8}px`));
    sized.observe(node);
    return () => { sized.disconnect(); page.style.removeProperty('--ask-count-width'); };
  }, []);
  useLayoutEffect(() => onActive(listed), [onActive, listed]);

  const told = `${plural(waiting.length, 'task')} waiting on you`;
  return (
    <div ref={root} className="waiting-tasks">
      {waiting.length > 0 && <button type="button" className="waiting-count" aria-expanded={listed} aria-label={told} title={told} onClick={() => setListed(!listed)}>
        {waiting.length}<span className="waiting-count__word">waiting</span>
      </button>}
      {listed && waiting.length > 0 && <section ref={menu} className="waiting-list slate-menu" data-soft="menu" aria-label="Waiting on you">
        <div className="waiting-list__header">
          <span className="slate-menu__heading">Waiting on you</span>
          <Button type="button" variant="ghost" size="sm" onClick={() => markAllRead(waiting)}>
            <CheckCheck className="size-3.5" aria-hidden="true" />Mark all as read
          </Button>
        </div>
        {waiting.map(each => {
          const name = waitingName(each.task);
          return <div key={each.notice.id} className="waiting-list__row">
            <button type="button" className="slate-menu__item" onClick={() => { setListed(false); open(each); }}>
              <TaskTypeIcon type={KINDS[each.task.kind]} size={16} />
              <span className="slate-menu__label"><span title={name}>{name}</span><small>{waitsFor(each)}</small></span>
              <span className="slate-menu__note">{timeOf(each.notice, now)}</span>
            </button>
            <Button type="button" variant="ghost" size="icon-xs" className="waiting-list__read" title="Mark as read" aria-label="Mark as read" aria-description={name}
              onClick={() => markRead(each)}>
              <Check className="size-4" aria-hidden="true" />
            </Button>
          </div>;
        })}
      </section>}
    </div>
  );
}
