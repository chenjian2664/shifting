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

import { exactTime } from '@shifting/ui/displayText';
import { relativeTime } from '@shifting/ui/relativeTime';
import { Button } from '@shifting/ui/slate';
import { useEffect, useState } from 'react';
import { ArrowUpRight, Check, CircleCheck, CircleMinus, CircleX, ListTodo, RotateCcw } from 'lucide-react';
import { AnswerButtons, useAnswer } from '../assistant/Cards';
import { zoomReference } from '../githubReference';
import { GOALS_CHANGED } from '../workitems/changes';
import type { WorkItemDto } from '../workitems/contracts';
import { usePageHolds, type Acting, type Hold, type HoldWords } from './hold';
import { DecisionHead, RepoName, type DecisionAsk } from './HomeCard';
import '../css/close-decide.css';

/** Work whose issue or ticket waits on the user, as Decide lists it: ready while its rule asks first, or a close that failed. */
export function useReadyToClose(): WorkItemDto[] {
  const [items, setItems] = useState<WorkItemDto[]>([]);
  useEffect(() => {
    let active = true;
    // No banner when this read fails: Decide simply shows no close cards until the next read.
    const read = () => { void window.bridge.workItemsReadyToClose?.().then(value => { if (active) setItems(Array.isArray(value) ? value : []); }, () => undefined); };
    read();
    window.addEventListener(GOALS_CHANGED, read);
    window.addEventListener('focus', read);
    return () => { active = false; window.removeEventListener(GOALS_CHANGED, read); window.removeEventListener('focus', read); };
  }, []);
  return items;
}

const isTicket = (work: WorkItemDto): boolean => work.links.some(link => link.kind === 'JIRA');

/** The words of a close: a Jira ticket moves to its status, an issue closes. */
export function closeVerb(work: WorkItemDto): string {
  const closing = work.closing;
  if (!closing) return work.title;
  return isTicket(work) ? `Move ${closing.source} to ${closing.rule.status ?? 'Done'}` : `Close issue ${closing.source}`;
}

/**
 * One close in Decide, with no activity to show: the work, its repository and the merge that finished it, the close it asks for and
 * why, then Close or Not now, each after five seconds with Undo. A close that failed says why and offers Try again.
 */
export function CloseDecideCard({ work, hold, failed, acting }: {
  work: WorkItemDto;
  hold: Hold;
  /** Why its last action failed, which brought it back. */
  failed?: string;
  /** Its own action while it waits or runs. */
  acting?: Acting;
}) {
  const closing = work.closing;
  const answer = useAnswer(`close:${work.id}`);
  const lost = usePageHolds('home').find(({ key, phase }) => key === `close:${work.id}` && phase === 'failed');
  if (!closing) return null;
  const { source, rule: { status } } = closing;
  const refused = closing.stage === 'FAILED', jira = isTicket(work), to = status ?? 'Done';
  const open = () => zoomReference({ kind: 'work', workspaceId: work.workspaceId, itemId: work.id });
  const act = (words: HoldWords, run: typeof window.bridge.closeWorkItemSource) => hold(`close:${work.id}`, words, { verdict: work.title, itemKey: '', by: 'Work' }, async () => {
    try { await run(work.workspaceId, work.id); }
    // A close that failed is kept with the work, which says so from then on.
    finally { window.dispatchEvent(new CustomEvent(GOALS_CHANGED, { detail: work.workspaceId })); }
  });
  const close = () => act({ pending: jira ? `Moving ${source} to ${to}` : `Closing ${source}`, done: jira ? `Moved ${source} to ${to}` : `Closed ${source}`, icon: CircleCheck, tone: 'link' },
    window.bridge.closeWorkItemSource);
  const leaving = `Leaving ${source} open`;
  const leave = () => act({ pending: leaving, done: `${source} stays open`, icon: CircleMinus, tone: 'muted' }, window.bridge.dismissWorkItemClose);
  // Not where the words over it are about Not now, which it would not try again.
  const again = refused && lost?.pending !== leaving;
  // Only what the work's links hold: the repository of its issue or pull requests, and the newest merge among them.
  const repo = work.links.map(link => /^([^#\s]+\/[^#\s]+)#\d+$/.exec(link.key)?.[1]).find(found => found !== undefined);
  const merge = work.links.flatMap(link => link.kind === 'PULL_REQUEST' && link.state === 'MERGED' && link.activity !== null ? [link.activity] : [])
    .sort((one, other) => Date.parse(other.at) - Date.parse(one.at))[0];
  const why = failed ?? (refused ? closing.detail : undefined);
  const ask: DecisionAsk = refused ? { icon: CircleX, tone: 'bad', text: jira ? `Moving ${source} to ${to} failed.` : `Closing issue ${source} failed.` }
    : { icon: CircleCheck, tone: 'good', text: `${closeVerb(work)}?` };
  return <article className="upfront-pick is-sheet is-request close-decide" aria-label={`${closeVerb(work)}?`}>
    <DecisionHead mark={ListTodo} kind="Work" title={work.title} open={{ label: 'Open the work', run: open }}
      facts={(repo !== undefined || merge !== undefined) && <>
        {repo !== undefined && <RepoName repo={repo} />}
        {merge !== undefined && <span title={exactTime(merge.at)}>{merge.text} {relativeTime(merge.at)}</span>}
      </>}
      ask={ask} needs={refused ? undefined : closing.detail} />
    <div ref={answer.ref} className="decision-answer">
      {why !== undefined && <div className="close-decide__why" role="alert"><CircleX size={16} aria-hidden="true" /><span>{why}</span></div>}
      <AnswerButtons acting={acting} end={<Button variant="ghost" size="sm" type="button" className="upfront-button" title="Open the work here" onClick={open}>
        Open<ArrowUpRight size={14} aria-hidden="true" />
      </Button>}>
        <Button size="sm" type="button" className="upfront-button is-primary" onClick={close}>
          {again ? <RotateCcw size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
          {again ? 'Try again' : jira ? closeVerb(work) : `Close ${source}`}
        </Button>
        <Button variant="ghost" size="sm" type="button" className="upfront-button" onClick={leave}>Not now</Button>
      </AnswerButtons>
    </div>
    {answer.jump(ask)}
  </article>;
}
