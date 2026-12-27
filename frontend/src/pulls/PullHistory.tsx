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
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { CornerDownRight, Eye, GitMerge, GitPullRequestClosed, Lock, MessageSquare, Repeat2, TriangleAlert, Wrench } from 'lucide-react';
import { plural } from '@shifting/ui/displayText';
import { DiffStat, LineageChip, LineageIcon, LineageRow, RowLink, Timeline, TimelineItem, TimelineMore, TimelineQuote } from '@shifting/ui/slate';
import PickedText from '../agents/PickedText';
import BotFace from '../BotFace';
import { EventRow } from '../home/EventRow';
import { useFold } from '../home/foldState';
import { eventTime } from '../home/HomeCard';
import { HISTORY_CHANGED, pullWork } from '../home/timelineEvent';
import type { PullRequestDetailDto, PullRequestDto, TimelineEntry, WorkRefDto } from '../types';
import { workRefNode, type RefPage } from '../workRef';
import { linkIssueNumbers } from './MarkdownBody';
import { displayActor } from './model';
import { displayState } from './PullRequestHeader';
import { providerName, useHostingPresentation } from './PullRequestWorkspace';
import { pullEnd, pullEnding, pullStory, type StoryRow } from './pullStory';
import '../css/pull-history.css';

/** How many things the line names before it counts the rest. */
const NAMED = 3;

const NONE: TimelineEntry[] = [];

/** The history's rows, read once and again when it says it changed or the pull request does. A read that fails leaves what is there. */
function useHistoryRows(work: string, standing: string): TimelineEntry[] {
  const [read, setRead] = useState({ work, rows: NONE });
  useEffect(() => {
    let latest = 0;
    const load = () => {
      const version = ++latest;
      void Promise.resolve().then(() => window.bridge.decisionTimeline(work, true))
        .then(rows => { if (version === latest && Array.isArray(rows)) setRead({ work, rows }); }, () => {});
    };
    const changed = (event: Event) => { if (event instanceof CustomEvent && event.detail instanceof Set && event.detail.has(work)) load(); };
    load();
    window.addEventListener(HISTORY_CHANGED, changed);
    return () => { latest = -1; window.removeEventListener(HISTORY_CHANGED, changed); };
  }, [work, standing]);
  return read.work === work ? read.rows : NONE;
}

/** "A, B and C". */
const listed = (items: ReactNode[]): ReactNode => items.map((item, index) => <Fragment key={index}>{index === 0 ? '' : index === items.length - 1 ? ' and ' : ', '}{item}</Fragment>);

/**
 * What a pull request came from, who worked on it, how it ended and what came next, in one line that opens to Shifting's own part of its history.
 * Only the user sees it.
 */
export default function PullHistory({ workspaceId, pr, detail, viewerLogin }: { workspaceId: string; pr: PullRequestDto; detail: PullRequestDetailDto; viewerLogin?: string }) {
  const { repo, number } = detail;
  const work = pullWork(workspaceId, repo, number);
  const state = displayState(pr, detail);
  const ended = state === 'Merged' ? 'merged' : state === 'Closed' ? 'closed' : null;
  const end = ended === null ? null : pullEnd(detail, ended === 'merged');
  const rows = useHistoryRows(work, `${ended} ${end?.at}`);
  const story = useMemo(() => pullStory(rows), [rows]);
  const [open, setOpen] = useFold(work, 'history');
  const { server } = useHostingPresentation();
  if (story === null) return null;
  const { from, agents, tasks, reviewed, next } = story;
  const page = { repo, workspaceId, server };
  const names = (refs: WorkRefDto[]) => refs.map(ref => workRefNode(ref, page).label).join('\n');
  // A message or a ticket can be all there is of an open one, which nobody worked on or reviewed here.
  const alone = from.length === 0 && agents.length === 0 && !reviewed && next.length === 0;
  const steps = [
    agents.length > 0 ? <><BotFace who="dev" size={16} /><span>{listed(agents)}{tasks > 1 && ` · ${tasks} tasks`}</span></>
      : reviewed && <><BotFace who="reviewer" size={16} /><span>Reviewer</span></>,
    ended !== null ? <><LineageIcon node={{ kind: 'pr', state: ended }} /><span>{pullEnding(ended, detail.createdAt, end?.at ?? null)}</span></>
      : alone && <><LineageIcon node={{ kind: 'pr', state: state === 'Draft' ? 'draft' : 'open' }} /><span>open</span></>,
    next.length > 0 && <><LineageChip node={workRefNode(next[0], page)} />{next.length > 1 && <span title={names(next.slice(1))}>+{next.length - 1}</span>}</>,
  ].filter(step => step !== false);
  return (
    <LineageRow className="pull-history" aria-label="Where this pull request came from" label={from.length > 0 ? 'From' : undefined}
      chips={from.slice(0, NAMED).map(ref => workRefNode(ref, page))} more={from.length > NAMED ? { count: from.length - NAMED, title: names(from.slice(NAMED)) } : undefined} steps={steps}
      fold={{ label: 'History', icon: <Lock size={12} aria-hidden="true" />, title: `Only you see this. Nothing of it is on ${providerName(server)}.` }} open={open} onOpenChange={setOpen}>
      <HistoryRows rows={story.rows} page={page} detail={detail} by={end?.by == null ? undefined : end.by.toLowerCase() === viewerLogin?.toLowerCase() ? 'You' : displayActor(end.by)} />
    </LineageRow>
  );
}

export function HistoryRows({ rows, by, ...shared }: { rows: StoryRow[]; page: RefPage; detail: PullRequestDetailDto; /** Who merged or closed it. */ by?: string }) {
  const [all, setAll] = useState(false);
  const folded = rows.filter(row => row.kind === 'event' && row.folds);
  return <Timeline className="decision-timeline" aria-label="History, oldest first">
    {rows.map(row => <Fragment key={row.id}>
      {row === folded[0] && <TimelineMore count={folded.length} open={all} onClick={() => setAll(!all)}>{all ? undefined : plural(folded.length, 'more event')}</TimelineMore>}
      {(all || !folded.includes(row)) && <Row row={row} by={by} {...shared} />}
    </Fragment>)}
  </Timeline>;
}

function Row({ row, page, detail, by }: { row: StoryRow; page: RefPage; detail: PullRequestDetailDto; by?: string }) {
  const when = { time: eventTime(row.at), dateTime: row.at };
  switch (row.kind) {
    case 'started': {
      const { you, task, from, words } = row;
      return <TimelineItem icon={<MessageSquare />} actor={you ? 'You' : undefined} {...when}
        action={<>{you ? 'started' : 'Started'}{task !== null ? <> <Named item={task} page={page} /></> : you && ' a task'}{from.length > 0 && <> from <Refs items={from} page={page} /></>}</>}>
        {words !== '' && <TimelineQuote more="Show the whole message"><div className="pull-history__words"><PickedText text={words} plain={part => linkIssueNumbers(part, detail.repo)} /></div></TimelineQuote>}
      </TimelineItem>;
    }
    case 'read': return <TimelineItem icon={<BotFace who="dev" size={16} />} actor={row.agent} {...when}
      action={row.read.length > 0 ? <>read <Refs items={row.read} page={page} /></> : <>tried to read <Refs items={row.unread} page={page} /></>}>
      {row.unread.length > 0 && <Unread items={row.unread} page={page} />}
    </TimelineItem>;
    // A task the user cannot open is named after what it did, which the sentence says already.
    case 'repaired': return <TimelineItem icon={<Wrench />} actor={row.agent} {...when}
      action={<>repaired {row.what}{row.task?.workspaceId != null && <> in <Named item={row.task} page={page} /></>}</>} />;
    case 'ended': return <TimelineItem icon={row.merged ? <GitMerge /> : <GitPullRequestClosed />} tone={row.merged ? 'merged' : 'destructive'} actor={by} {...when}
      action={`${by === undefined ? row.merged ? 'Merged' : 'Closed' : row.merged ? 'merged it' : 'closed it'} ${row.after}`}>
      <Facts additions={detail.additions} deletions={detail.deletions} facts={row.facts} />
    </TimelineItem>;
    case 'went': {
      if (row.planned) return <TimelineItem icon={<CornerDownRight />} actor="Shifting" {...when} action={<>started <Refs items={row.on} page={page} /></>} />;
      // Another pull request may have taken its place by itself; any other task is one the user started.
      const you = row.on[0].kind === 'task';
      return <TimelineItem icon={<CornerDownRight />} actor={you ? 'You' : undefined} {...when} action={<>{you ? 'went' : 'Went'} on in <Refs items={row.on} page={page} /></>} />;
    }
    case 'event': return <EventRow row={row.row} view={row.view} repo={detail.repo} page={page} />;
  }
}

/** A thing in a sentence by its short name, which opens it. */
function Named({ item, page }: { item: WorkRefDto; page: RefPage }) {
  const node = workRefNode(item, page);
  return <RowLink href={node.href} onSelect={node.onOpen} className="pull-history__ref" title={[item.title, item.facts].filter(Boolean).join(' · ') || undefined}>
    <LineageIcon node={node} /><span>{node.label}</span>
  </RowLink>;
}

/** The things a sentence names. Of many it names a few, and the rest when asked. */
function Refs({ items, page }: { items: WorkRefDto[]; page: RefPage }) {
  const [all, setAll] = useState(false);
  const shown = all || items.length <= NAMED + 1 ? items : items.slice(0, NAMED);
  const names = shown.map((item, index) => <Named key={index} item={item} page={page} />);
  return listed(shown === items ? names : [...names, <button key="more" type="button" className="slate-tl-link" onClick={() => setAll(true)}>{items.length - NAMED} more</button>]);
}

/** What could not be read, one line for each reason. */
function Unread({ items, page }: { items: WorkRefDto[]; page: RefPage }) {
  const reasons = Map.groupBy(items, item => item.facts);
  return [...reasons].map(([reason, refs]) => <p key={reason} className="pull-history__unread">
    <TriangleAlert aria-hidden="true" /><span>{listed(refs.map(ref => workRefNode(ref, page).label))} not read{reason !== '' && `: ${reason}`}</span>
  </p>);
}

const COUNTS = [
  { of: 'turns', Icon: Repeat2, one: 'turn', title: 'Turns of all its tasks' },
  { of: 'reviews', Icon: Eye, one: 'more review', title: 'Reviews after the first' },
  { of: 'repairs', Icon: Wrench, one: 'repair', title: 'How often failed checks passed again' },
] as const;

/** What it took, by which the user judges the work. */
function Facts({ additions, deletions, facts }: Pick<PullRequestDetailDto, 'additions' | 'deletions'> & Pick<Extract<StoryRow, { kind: 'ended' }>, 'facts'>) {
  const counts = COUNTS.flatMap(({ of, ...count }) => facts?.[of] ? [{ ...count, count: facts[of] }] : []);
  if (counts.length === 0 && additions + deletions === 0) return null;
  return <div className="pull-history__facts">
    {additions + deletions > 0 && <DiffStat additions={additions} deletions={deletions} bar={false} />}
    {counts.map(({ Icon, one, title, count }) => <span key={one} title={title}><Icon aria-hidden="true" />{plural(count, one)}</span>)}
  </div>;
}
