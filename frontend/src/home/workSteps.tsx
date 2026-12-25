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
import { useCallback, useEffect, useReducer, useState, type ReactNode } from 'react';
import { CircleCheck, Eye, GitMerge, Play, type LucideIcon } from 'lucide-react';
import { StartItemDialog } from '../agents/StartItemDialog';
import { mergePull } from '../assistant/pullActions';
import { jiraIssueLocation, notifyJiraChanged, type JiraIssue, type JiraIssueDetail } from '../jira/contracts';
import type { AgendaTargetDto } from '../types';
import { WORK_HOLD, actingOf, failedWords, hold, holdOver, isActing, useHoldPage, usePageHolds, type Acting, type Held, type HeldRun, type HoldWords } from './hold';
import { fixStep, nextStep, type OwnStep } from './ownSteps';
import { routeOf } from './storedThreads';
import { openTarget } from './TodayList';
import type { TodayAgenda } from './useTodayAgenda';
import type { WorkPr, WorkRow } from './work';

/** A row's one button, and where its action stands once it is clicked. `key` names that action. One that `reads` only opens the row's details. */
export type RowStep = { key: string; label: string; title: string; run: () => void; acting?: Acting; disabled: boolean; error: string | null; reads?: true };

type Action = { label: string; title: string; words: HoldWords; begin: () => HeldRun };

/** How long a row says what became of it before it goes where it now belongs. */
const TOLD_MS = 900;
const START = 'Start task';

export const pullTarget = (pr: WorkPr): AgendaTargetDto =>
  ({ kind: 'PULL', repo: pr.repo, number: pr.number, workspaceId: pr.workspaceId, accountId: pr.accountId, id: null, connectionId: null, cloudId: null });

const pullKey = (pr: WorkPr): string => `${pr.repo}#${pr.number}`.toLowerCase();

export const pullRouteOf = (pr: WorkPr) => routeOf(pr.workspaceId ?? undefined, pr.workspaceId === null ? pr.accountId ?? undefined : undefined);

const words = (pending: string, done: string, icon: LucideIcon): HoldWords => ({ pending, done, icon, tone: 'link' });

/** The move that ends a ticket without a question: the one to Done, or the only one there is. */
export function doneMove({ transitions }: Pick<JiraIssueDetail, 'transitions'>): JiraIssueDetail['transitions'][number] | null {
  const ends = transitions.filter(move => move.to.category === 'done' && !move.fields.some(field => field.required));
  return ends.find(move => /^(done|closed|resolved)$/i.test(move.to.name)) ?? (ends.length === 1 ? ends[0] : null);
}

async function finishTicket(ticket: JiraIssue): Promise<JiraIssueDetail> {
  const at = jiraIssueLocation(ticket);
  let detail = await window.bridge.getJiraIssue(at, true);
  if (detail.issue.status.category !== 'done') {
    const move = doneMove(detail);
    if (move === null) throw new Error('Jira asks for more before this ticket is done. Pick its status in the details.');
    detail = await window.bridge.transitionJiraIssue(at, move.id, {}, detail.issue.updatedAt);
  }
  notifyJiraChanged();
  return detail;
}

/** The commit a merge is for, read at the click, so commits pushed while it waits are refused rather than merged unseen. */
async function shownHead(pr: WorkPr): Promise<string | null> {
  if (pr.row?.headSha != null) return pr.row.headSha;
  const { full, detail } = await window.bridge.refreshPullRequestDetailByRef(pr.repo, pr.number, undefined, true, pullRouteOf(pr));
  return full ? detail.headSha : null;
}

/** Why a row's last action did nothing, after what it was. A ticket's list says itself that Jira refused. */
const whyOf = (held: Held | undefined, { item }: WorkRow): string | null => held?.phase !== 'failed' ? null
  : item.ticket !== null ? held.error : [failedWords(held), held.error].filter(Boolean).join('. ');

/** What every step of a row starts from. */
export const idleStep = (row: WorkRow): Pick<RowStep, 'key' | 'disabled' | 'error'> => ({ key: `${WORK_HOLD}${row.key}`, disabled: false, error: null });

/**
 * The next step of each row. What changes something waits five seconds with Undo on its own button; a reply, an answer or why it is stuck
 * opens the row's details instead.
 */
export function useWorkSteps({ today, onDetails, onTicket }: {
  today: TodayAgenda;
  onDetails: (row: WorkRow) => void;
  /** A ticket a step moved, as Jira has it now. */
  onTicket?: (detail: JiraIssueDetail) => void;
}): {
  stepOf: (row: WorkRow) => RowStep | null;
  /** The agent's fix for a stuck pull request while Home offers one, whichever step its row leads with; both share one wait. */
  fixOf: (row: WorkRow) => RowStep | null;
  /** A row's action waits or runs, or the row is still saying what it did: none of them changes places. */
  telling: boolean;
  dialog: ReactNode;
} {
  const holds = useHoldPage('work'), home = usePageHolds('home');
  const [turn, draw] = useReducer((turns: number) => turns + 1, 0);
  const until = Math.max(0, ...holds.map(({ phase, doneAt }) => phase === 'done' ? (doneAt ?? 0) + TOLD_MS : 0));
  const saying = Date.now() < until;
  useEffect(() => {
    if (!saying) return undefined;
    const timer = setTimeout(draw, until - Date.now());
    return () => clearTimeout(timer);
  }, [saying, until, turn]);
  const [starting, setStarting] = useState<{ row: WorkRow; key: string } | null>(null);
  const { reload } = today;
  const settled = useCallback(() => {
    window.dispatchEvent(new Event('shifting:pr-attention-updated'));
    reload();
  }, [reload]);

  const entryOf = (pr: WorkPr) => today.agenda?.waiting?.find(({ group, item: { target } }) => group === 'work' && target.number === pr.number && target.repo?.toLowerCase() === pr.repo.toLowerCase());
  const own = (step: OwnStep | null): Action | null => step === null ? null : { label: step.label, title: step.title, words: step.words, begin: () => step.run };
  const actionOf = (row: WorkRow): Action | null => {
    const { pr, item, action } = row;
    if (action === 'done' && item.ticket !== null) {
      const { ticket } = item;
      return { label: 'Move to Done', title: `Move ${ticket.key} to Done in Jira`, words: words('Moving to Done', 'Moved to Done', CircleCheck), begin: () => async () => { onTicket?.(await finishTicket(ticket)); } };
    }
    if (pr === null) return null;
    const name = `${pr.repo} #${pr.number}`;
    if (action === 'merge') {
      // An accepted request may still be queued; the pull request's own state confirms the merge.
      return { label: 'Merge', title: `Merge ${name}`, words: words('Merging', 'Merge requested', GitMerge), begin: () => {
        const head = shownHead(pr);
        head.catch(() => {});
        return async () => mergePull(pr.repo, pr.number, await head, pullRouteOf(pr));
      } };
    }
    if (action === 'ready') {
      return { label: 'Mark ready', title: `Mark ${name} ready for review`, words: words('Marking ready', 'Marked ready', Eye),
        begin: () => () => window.bridge.markPrReadyForReview(pr.repo, pr.number, pullRouteOf(pr)) };
    }
    if (action !== 'fix') return null;
    const entry = entryOf(pr);
    return own(entry === undefined ? null : nextStep(entry, name, reload));
  };

  /** Where a row's action stands, in the box of the button that started it. */
  const actingStep = (held: Held | undefined, label?: string): RowStep | null => {
    const acting = held && actingOf(held);
    return held === undefined || acting === undefined ? null : { key: held.key, disabled: false, error: null, label: held.button ?? label ?? acting.label, title: acting.label, acting, run: () => {} };
  };
  const stepOf = (row: WorkRow): RowStep | null => {
    const idle = idleStep(row);
    // Until it has said what it did, whatever the row itself offers by now.
    const now = actingStep(holds.find(({ key, doneAt }) => key === idle.key && (doneAt === null || Date.now() < doneAt + TOLD_MS)));
    if (now !== null) return now;
    if (row.action === null) return null;
    if (row.action === 'reply') return { ...idle, label: 'Reply', title: 'Read it and reply', run: () => onDetails(row) };
    if (row.action === 'answer') return { ...idle, label: 'Answer', title: 'Read what the agent asks', run: () => onDetails(row) };
    const { pr } = row;
    return offer(row, actionOf(row)) ?? (pr === null ? null
      : row.action === 'fix' ? { ...idle, label: 'See why', title: 'Read what stops it', reads: true, run: () => onDetails(row) }
        : { ...idle, label: 'See why', title: 'Open the pull request', run: () => openTarget(pullTarget(pr)) });
  };
  const fixOf = (row: WorkRow): RowStep | null => {
    if (row.action !== 'fix' || row.pr === null) return null;
    const entry = entryOf(row.pr);
    return offer(row, own(entry?.fixable === true ? fixStep(entry, reload) : null));
  };
  /** An action as the button of its row, or what the row already waits for or did in its place. */
  const offer = (row: WorkRow, action: Action | null): RowStep | null => {
    const idle = idleStep(row), { pr, item: { startKey } } = row;
    // The same step can have been asked for on the pull request's card on Home. The last one says where the step stands.
    const held = [holds.find(each => each.key === idle.key), pr === null || action === null ? undefined : home.find(each => each.pull === pullKey(pr) && each.pending === action.words.pending)]
      .filter((each): each is Held => each !== undefined && !holdOver(each, row.at)).toSorted((one, other) => other.at - one.at).at(0);
    if (row.action === 'start' && startKey === null) return null;
    const now = actingStep(held, action?.label);
    if (now !== null) return now;
    if (row.action === 'start' && startKey !== null) return { ...idle, label: START, title: 'Have an agent work on it', error: whyOf(held, row), run: () => setStarting({ row, key: startKey }) };
    if (action === null) return null;
    return { ...idle, key: held?.key ?? idle.key, label: action.label, title: action.title, error: whyOf(held, row), run: () => {
      const run = action.begin();
      hold(idle.key, action.words, { verdict: row.title, itemKey: row.ref, by: 'My work', button: action.label, ...pr === null ? {} : { pull: pullKey(pr) } }, async () => { const did = await run(); settled(); return did; });
    } };
  };

  return { stepOf, fixOf, telling: saying || holds.some(isActing), dialog: starting !== null && <StartItemDialog itemRef={starting.key} title={starting.row.title} onCancel={() => setStarting(null)} onStart={choice => {
    const { row, key } = starting;
    setStarting(null);
    hold(idleStep(row).key, words('Starting task', 'Task started', Play), { verdict: row.title, itemKey: row.ref, by: 'My work', button: START }, () => today.start(key, choice, true));
  }} /> };
}
