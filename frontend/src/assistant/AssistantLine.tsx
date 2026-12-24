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
import { useEffect, useState, type ReactNode } from 'react';
import { ArrowUpRight, Bell, BellRing, Check, ChevronDown, ChevronUp, CircleCheck, CircleDashed, CircleDot, CodeXml, Loader, MessageCircleQuestion, Undo2 } from 'lucide-react';
import { Button } from '@shifting/ui/slate';
import { relativeTime } from '@shifting/ui/relativeTime';
import BotFace from '../BotFace';
import { WrongDecision } from '../agents/AgentConversation';
import { IconButton } from '../cards/Card';
import { useAsk } from '../home/askInCard';
import { Fold } from '../home/Folds';
import { useFold } from '../home/foldState';
import { EventBody, PullParts, RequestLine, usePatchedActivity } from '../home/PullActivity';
import { pullEvents, readStoredPull, type StoredPull } from '../home/pullTimeline';
import { routeOf } from '../home/storedThreads';
import { stepTime } from '../home/today';
import { openTarget } from '../home/TodayList';
import { Mark, PullMark } from '../home/WorkRows';
import type { WorkPr } from '../home/work';
import { useStoredPullRequest } from '../pulls/PullRequestStateIcon';
import { repoShort } from '../reviews/model';
import { pushesFixes } from '../rules/ruleWords';
import { settingsRoute } from '../settings/routes';
import type { AgendaTargetDto, AgentRuleStep, AssistantAnsweringDto, AssistantDidDto, AssistantQuietDto, AssistantWeekDto, PullChore } from '../types';
import { useAsyncAction } from '../useAsyncAction';
import '../css/my-work.css';
import '../css/reviews.css';
import '../css/assistant-line.css';
import { openAssistant } from './model';

const DAY = 24 * 60 * 60_000;
/** How many rows of the days before show until the rest is asked for. */
const EARLIER = 3;

/** What the Assistant is done with. */
export type Handled = Pick<AssistantWeekDto, 'did' | 'quiet'>;

/** The last day's part of the week, and the days before it. */
export function splitWeek({ did, quiet }: Handled, now: number): { day: Handled; earlier: Handled } {
  const fresh = ({ at }: { at: string }) => now - Date.parse(at) < DAY;
  const older = (row: { at: string }) => !fresh(row);
  return { day: { did: did.filter(fresh), quiet: quiet.filter(fresh) }, earlier: { did: did.filter(older), quiet: quiet.filter(older) } };
}

/** A wait in minutes, or hours and minutes. */
export const minutesText = (seconds: number): string => seconds < 60 ? 'under a minute' : seconds < 3600 ? `${Math.round(seconds / 60)} min`
  : `${Math.floor(seconds / 3600)} h ${Math.round((seconds % 3600) / 60)} min`;

/** "repo #12" for "owner/repo#12"; a repository alone, or a ticket's key, has no number. */
const where = (key: string): string => repoShort(key).replace('#', ' #');

/** What the next one of these comes to the user as, once its rule is off. */
const NEXT: Record<string, string> = {
  'builtin-rerun-checks': 'The next failed check comes to you, with Rerun on its card.',
  'builtin-hand-off-chores': 'The next failed check or conflict comes to you, with Fix on its card.',
  'builtin-merge-when-ready': 'The next pull request that is ready comes to you, with Merge on its card.',
};

/** Names and what is said of each, in two columns. */
function Lines({ of }: { of: readonly { name: string; text: string }[] }) {
  return <dl className="handled__lines">{of.map(({ name, text }, index) => <div key={index}><dt>{name}</dt><dd>{text}</dd></div>)}</dl>;
}

/** One row: what it was about and where, then why; a click opens it to what happened. The bell has its own place, so it never opens the row. */
function Row({ icon, title, place, why, at, now, bell, open, onOpen, children }: {
  icon: ReactNode; title: string; place: string; why: string; at: string; now: number; bell?: ReactNode; open: boolean; onOpen: (open: boolean) => void; children: ReactNode;
}) {
  const Chevron = open ? ChevronUp : ChevronDown;
  return (
    <div role="listitem" className={`handled__item${open ? ' is-open' : ''}`}>
      <div className="handled__row">
        <button type="button" className="handled__hit" title={title} aria-label={`${title}. ${why}`} aria-expanded={open} onClick={() => onOpen(!open)} />
        <span className="handled__icon">{icon}</span>
        <span className="handled__title"><span>{title}</span> <small>{place}</small></span>
        <span className="handled__bell">{bell}</span>
        <time dateTime={at} title={new Date(at).toLocaleString()}>{relativeTime(at, { now, suffix: false })}</time>
        <Chevron size={14} aria-hidden="true" />
        <span className="handled__why">{why}</span>
      </div>
      {open && <div className="handled__more">{children}</div>}
    </div>
  );
}

/** What a row can do: its own button, the way to the item, and asking the Assistant about it. */
function Acts({ about, said, children, end, error }: {
  about: { title: string; key: string; target: AgendaTargetDto | null };
  /** What the Assistant made of it, as the words that go with a question say it. */
  said: string;
  children: ReactNode; end?: ReactNode; error: string | null;
}) {
  const { title, key, target } = about;
  const kind = target?.kind === 'PULL' ? 'pull' : target === null || target.kind === 'TASK' ? 'task' : 'issue';
  return <>
    <div className="handled__acts">
      {children}
      {target !== null && <Button variant="ghost" size="sm" type="button" onClick={() => openTarget(target)}>
        {target.kind === 'TASK' ? 'Open task' : target.number === null ? 'Open' : `Open #${target.number}`}<ArrowUpRight size={14} aria-hidden="true" /></Button>}
      <span className="upfront__spacer" />
      {end}
      <IconButton label="Ask about this" onClick={() => openAssistant({ about: { kind, name: title, detail: where(key),
        words: `About ${kind === 'task' ? 'the task ' : ''}“${title}” (${key}), ${said}: ` } })}><MessageCircleQuestion size={16} aria-hidden="true" /></IconButton>
    </div>
    {error !== null && <p className="handled__error" role="alert">{error}</p>}
  </>;
}

/** What is so once the user clicked, in place of the button they clicked. */
function Said({ icon, more, children }: { icon: ReactNode; more?: string; children: ReactNode }) {
  return <p className="handled__said" role="status">{icon}<span>{children}{more !== undefined && <small> {more}</small>}</span></p>;
}

const UndoButton = ({ disabled, onClick }: { disabled: boolean; onClick: () => void }) =>
  <Button variant="outline" size="sm" type="button" disabled={disabled} onClick={onClick}><Undo2 size={14} aria-hidden="true" />Undo</Button>;

/** One thing the Assistant decided, or a rule of the user's did by itself: what it was about, what it did and what came of it, and, for what it may still do alone, a way to be asked instead. */
function DidRow({ row, now }: { row: AssistantDidDto; now: number }) {
  const [open, setOpen] = useState(false);
  const { busy, error, run } = useAsyncAction();
  // The rule the user turned off here, at the version its Undo turns on again, as far as it went before.
  const [stopped, setStopped] = useState<{ id: string; step: AgentRuleStep; version: number } | null>(null);
  const { acts } = row;
  const stop = (id: string) => {
    // The row opens on what the click did, with its Undo.
    setOpen(true);
    void run(async () => {
      const before = (await window.bridge.getAgentRules()).find(each => each.id === id);
      const rule = (await window.bridge.watchAgentRule(id)).find(each => each.id === id);
      if (before === undefined || rule === undefined) throw new Error('That rule is gone.');
      setStopped({ id, step: pushesFixes(before) ? 'PUSH' : 'TURN_ON', version: rule.version });
    });
  };
  const shown = open || error !== null;
  return (
    <Row icon={<BotFace who={row.decided ? 'assistant' : 'automation'} />} title={row.title} place={where(row.key)} why={row.why} at={row.at} now={now} open={shown} onOpen={setOpen}
      bell={acts !== null && stopped === null && !shown && <Button variant="ghost" size="sm" type="button" className="handled__stop" title={`Turn “${row.rule}” off`} onClick={() => stop(acts)}>Stop doing this</Button>}>
      <Lines of={row.steps.map(({ at, text }) => ({ name: stepTime(at, now), text }))} />
      {row.waitRemovedSeconds !== null && <p className="handled__note">You usually take {minutesText(row.waitRemovedSeconds)} to answer these yourself.</p>}
      {stopped !== null && <Said icon={<Check size={16} aria-hidden="true" />} more="It asks when you have done it yourself often enough.">{NEXT[stopped.id] ?? 'The next one comes to you.'}</Said>}
      <Acts about={row} said="which you handled for me" error={error}
        end={stopped === null && <a className="handled__rule" href={settingsRoute('rules')} title="The rule it acted on">{row.rule}</a>}>
        {stopped !== null ? <UndoButton disabled={busy} onClick={() => void run(async () => { await window.bridge.turnOnAgentRule(stopped.id, stopped.step, stopped.version); setStopped(null); })} />
          : acts !== null && <Button variant="outline" size="sm" type="button" disabled={busy} title={`Turn “${row.rule}” off`} onClick={() => stop(acts)}>Stop doing this</Button>}
        {row.decided && (row.wrong ? <span className="handled__note">Marked wrong</span> : <WrongDecision target={{ approvalId: row.id }} />)}
      </Acts>
    </Row>
  );
}

/** What someone last did on a pull request by the time it was read, as its page draws it; without that, what the Assistant read. */
function PullWords({ row }: { row: AssistantQuietDto }) {
  const { target, at, what } = row;
  const viewer = useAsk().viewer?.login;
  const [stored, setStored] = useState<StoredPull | null>(null);
  useEffect(() => {
    let live = true;
    void readStoredPull(target).then(read => { if (live) setStored(read); });
    return () => { live = false; };
  }, [target]);
  const [activity, onUpdate] = usePatchedActivity(stored?.activity ?? NO_ACTIVITY);
  if (stored === null) return null;
  const { pull } = stored;
  const event = pull === null ? undefined : pullEvents({ pull, activity }).findLast(each => each.kind !== 'opened' && Date.parse(each.at) <= Date.parse(at));
  if (pull === null || event === undefined) return <p>{what}</p>;
  const drawing = { event, pull, viewer, webBaseUrl: undefined, onUpdate };
  return <PullParts target={target}><RequestLine {...drawing} /><EventBody {...drawing} /></PullParts>;
}

const NO_ACTIVITY: StoredPull['activity'] = [];

/** One thing that needed nothing from the user, and why. Its bell asks to be told the next time: a task's each finish, a pull request's new activity. */
function QuietRow({ row, now }: { row: AssistantQuietDto; now: number }) {
  const { kind, repo, number, id, workspaceId, accountId } = row.target;
  const route = routeOf(workspaceId ?? undefined, accountId ?? undefined);
  const pull = useStoredPullRequest(repo ?? '', kind === 'PULL' ? number : null, workspaceId ?? undefined, accountId ?? undefined);
  const [open, setOpen] = useState(false);
  const { busy, error, run } = useAsyncAction();
  const [changed, setChanged] = useState<boolean | null>(null);
  const told = changed ?? (kind === 'TASK' ? row.told : pull?.monitoredAt != null);
  const tell = kind === 'TASK' && id !== null ? (next: boolean) => window.bridge.tellTask(id, next)
    // Nothing more happens on a merged pull request that the user could be told.
    : kind === 'PULL' && pull !== null && pull.state !== 'merged' ? async (next: boolean) => {
      await window.bridge.setPrMonitored(pull.id, next, route);
      window.dispatchEvent(new CustomEvent('shifting:pr-monitor-changed'));
    } : null;
  const change = (next: boolean) => {
    if (tell === null) return;
    // The row opens on what the click did, with its Undo.
    if (next) setOpen(true);
    void run(async () => { await tell(next); setChanged(next); });
  };
  return (
    <Row title={row.title} place={where(row.key)} why={row.why} at={row.at} now={now} open={open || error !== null} onOpen={setOpen}
      icon={kind === 'ISSUE' ? <Mark icon={CircleDot} tone={row.state?.toLowerCase() === 'closed' ? 'merged' : 'open'} label="Issue" />
        : row.state === null ? <Mark icon={CodeXml} tone="quiet" label="Task" /> : <PullMark state={row.state as WorkPr['state']} />}
      bell={tell !== null && <IconButton label={told ? 'You will be told' : 'Tell me next time'} title={told ? 'You will be told. Click to stop' : 'Tell me next time'} tone={told ? 'active' : undefined}
        disabled={busy} onClick={() => change(!told)}>{told ? <BellRing size={16} aria-hidden="true" /> : <Bell size={16} aria-hidden="true" />}</IconButton>}>
      {kind === 'PULL' ? <PullWords row={row} /> : row.what !== row.why && <p>{row.what}</p>}
      {row.checked.length + row.notChecked.length > 0 && <ul className="handled__checks">
        {row.checked.map(line => <li key={line}><CircleCheck size={14} className="is-good" role="img" aria-label="Checked" />{line}</li>)}
        {row.notChecked.map(line => <li key={line}><CircleDashed size={14} role="img" aria-label="Not checked" />{line}</li>)}
      </ul>}
      {told && tell !== null && <Said icon={<BellRing size={16} aria-hidden="true" />} more={kind === 'TASK' ? 'The Assistant also remembers this for similar tasks.' : undefined}>
        {kind === 'TASK' ? 'You will be told each time this task finishes.' : `You will be told about new activity on #${number}.`}</Said>}
      <Acts about={row} said="which you said needs nothing from me" error={error}>
        {tell !== null && (told ? <UndoButton disabled={busy} onClick={() => change(false)} />
          : <Button variant="outline" size="sm" type="button" disabled={busy} onClick={() => change(true)}><Bell size={14} aria-hidden="true" />Tell me next time</Button>)}
      </Acts>
    </Row>
  );
}

/** What only bots wrote, in one row. */
function BotsRow({ rows, now }: { rows: readonly AssistantQuietDto[]; now: number }) {
  const [open, setOpen] = useState(false);
  const lines = rows.map(row => ({ name: where(row.key), text: row.what }));
  const rest = lines.length - 2;
  return (
    <Row icon={<BotFace who="bot" />} title={lines.length === 1 ? '1 update by a bot' : `${lines.length} updates by bots`}
      place={`${lines.slice(0, 2).map(line => line.name).join(', ')}${rest > 0 ? ` and ${rest} more` : ''}`} why="Automated reports only." at={rows[0].at} now={now} open={open} onOpen={setOpen}>
      <Lines of={lines} />
    </Row>
  );
}

/** What an agent mends, as its row names it and says it is at it. */
const CHORES: Record<PullChore, { of: string; doing: string }> = {
  FAILING_CHECKS: { of: 'its failing checks', doing: 'fixing its failing checks' }, CONFLICT: { of: 'its merge conflict', doing: 'solving its merge conflict' },
};
/** What an agent does for a pull request, such as "fixing its failing checks and answering 2 comments by riley". */
const doing = ({ chore, comments }: AssistantAnsweringDto): string => [chore !== null && CHORES[chore].doing, comments !== null && `answering ${comments}`].filter(Boolean).join(' and ');

function answeringWhy(row: AssistantAnsweringDto): string {
  const { chore, comments, stopped, sending } = row;
  if (stopped) {
    return `You stopped it and nothing was sent. Still to ${chore === null ? 'answer' : comments === null ? 'fix' : 'do'}: ${[chore !== null && CHORES[chore].of, comments].filter(Boolean).join(' and ')}.`;
  }
  if (sending && comments !== null) return `Making the change you picked. When its tests pass, it pushes and answers ${comments}.`;
  const at = doing(row);
  return `${at[0].toUpperCase()}${at.slice(1)}. ${sending ? 'When its tests pass, it pushes the fix.' : `You get one card when ${comments === null ? 'it is' : 'they are'} ready.`}`;
}

/** What an agent is still at for a pull request: Stop keeps everything on this Mac, and Start again goes on with the same work. */
function AnsweringRow({ row, now, onStopped }: { row: AssistantAnsweringDto; now: number; onStopped: (stopped: boolean) => void }) {
  const { busy, error, run } = useAsyncAction();
  const { stopped } = row;
  const change = () => void run(async () => {
    await (stopped ? window.bridge.againReviewAnswers : window.bridge.stopReviewAnswers)(row.taskId, row.workspaceId);
    onStopped(!stopped);
  });
  return (
    <div role="listitem" className="handled__item">
      <div className="handled__row is-working">
        <span className="handled__icon">{stopped ? <CircleDashed size={16} role="img" aria-label="Stopped" /> : <span className="slate-spin" role="img" aria-label="In progress"><Loader size={16} aria-hidden="true" /></span>}</span>
        <span className="handled__title"><button type="button" className="handled__open" title={row.title} onClick={() => openTarget(row.target)}>{row.title}</button> <small>{where(row.key)}</small></span>
        <span className="handled__bell"><Button variant="ghost" size="sm" type="button" disabled={busy} onClick={change}>{stopped ? 'Start again' : 'Stop'}</Button></span>
        <time dateTime={row.at} title={new Date(row.at).toLocaleString()}>{relativeTime(row.at, { now, suffix: false })}</time>
        <span className="handled__why">{answeringWhy(row)}</span>
      </div>
      {error !== null && <div className="handled__more"><p className="handled__error" role="alert">{error}</p></div>}
    </div>
  );
}

/** What the Assistant did first, then what needed nothing, each newest first; what only bots wrote shares a row where its newest is. */
function rowsOf({ did, quiet }: Handled, now: number): ReactNode[] {
  const bots = quiet.filter(row => row.bots);
  return [...did.map(row => <DidRow key={`did:${row.id}`} row={row} now={now} />),
    ...quiet.flatMap(row => !row.bots ? [<QuietRow key={row.id} row={row} now={now} />] : row === bots[0] ? [<BotsRow key="bots" rows={bots} now={now} />] : [])];
}

/** The rows of what the Assistant handled in the last day. */
export function AssistantRows({ day, now }: { day: Handled; now: number }) {
  return <div role="list" aria-label="Handled by the Assistant in the last 24 hours">{rowsOf(day, now)}</div>;
}

function Earlier({ week, now }: { week: Handled; now: number }) {
  const [all, setAll] = useState(false);
  const rows = rowsOf(week, now);
  return <div role="list" aria-label="Handled by the Assistant earlier this week">
    {all ? rows : rows.slice(0, EARLIER)}
    {!all && rows.length > EARLIER && <Button variant="ghost" size="sm" type="button" className="handled__rest" onClick={() => setAll(true)}>Show {rows.length - EARLIER} more</Button>}
  </div>;
}

/**
 * Home's one line on what the Assistant handled in the last day: what it is still at, how much it did, how much needed nothing from the user,
 * and the first of them with its reason. It opens in place to a row each, and stays the way it was left; while nothing waits on the user it
 * is open already.
 */
export default function AssistantLine({ answering, day, earlier, now, free }: {
  answering: readonly AssistantAnsweringDto[]; day: Handled; earlier: Handled; now: number; /** Nothing waits on the user. */ free: boolean;
}) {
  const [shown, setShown] = useFold('assistant-line', 'open');
  const [hidden, setHidden] = useFold('assistant-line', 'hidden');
  // What the user stopped or started again here, by task, until the next read says how each stands.
  const [clicked, setClicked] = useState<{ read: readonly AssistantAnsweringDto[]; stopped: Record<string, boolean> }>({ read: answering, stopped: {} });
  const since = clicked.read === answering ? clicked.stopped : {};
  const rows = answering.map(row => ({ ...row, stopped: since[row.taskId] ?? row.stopped }));
  const working = rows.filter(row => !row.stopped);
  const [first] = [...working.map(row => ({ title: row.title, why: doing(row) })), ...day.did, ...day.quiet, ...rows.map(({ title }) => ({ title, why: 'you stopped it' }))];
  if (first === undefined) return null;
  const open = free ? !hidden : shown;
  const toggle = () => { if (free) setHidden(open); else setShown(!open); };
  const Chevron = open ? ChevronUp : ChevronDown;
  return (
    <section className={`rv-box handled${open ? '' : ' is-folded'}`} aria-label="What the Assistant handled">
      <div className="mw-home__line rv-line handled__line">
        <span className="handled__from"><BotFace who="assistant" />Assistant</span>
        {working.length > 0 && <span title="What the Assistant is working on now"><b>{working.length}</b>in progress</span>}
        {day.did.length > 0 && <span title="What the Assistant did by itself in the last 24 hours"><b>{day.did.length}</b>done for you</span>}
        {day.quiet.length > 0 && <span title="What it read in the last 24 hours and did not tell you, because nothing was asked of you"><b>{day.quiet.length}</b>needed nothing from you</span>}
        {open ? <small>last 24 hours</small>
          : <button type="button" className="rv-line__first" title={first.title} onClick={toggle}><span><b>{first.title}</b>: {first.why}</span></button>}
        <button type="button" className="rv-line__fold" aria-expanded={open} onClick={toggle}>{open ? 'Hide' : 'Show'}<Chevron size={14} aria-hidden="true" /></button>
      </div>
      {open && <>
        {rows.length > 0 && <div role="list" aria-label="What the Assistant is still at">{rows.map(row => <AnsweringRow key={row.taskId} row={row} now={now}
          onStopped={stopped => setClicked({ read: answering, stopped: { ...since, [row.taskId]: stopped } })} />)}</div>}
        <AssistantRows day={day} now={now} />
        <Fold item="assistant-line" name="earlier" label="Earlier this week" count={earlier.did.length + earlier.quiet.length}>{() => <Earlier week={earlier} now={now} />}</Fold>
      </>}
    </section>
  );
}
