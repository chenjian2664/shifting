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

import { Button, Failure, Loading, Prose } from '@shifting/ui/slate';
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { CodeXml, ExternalLink, FileText, Flag, FolderGit2, Link, Pencil, Pin, PinOff, Unlink } from 'lucide-react';
import { ago } from '@shifting/ui/relativeTime';
import { JiraActivity, JiraAvatar, JiraFields, JiraLinks, JiraPart, JiraStatusButton, JiraSubtasks, JiraTypeIcon, JiraUnread, useJiraStore, useJiraTicket } from '@shifting/jira/renderer';
import { useAgentAvailability } from '../agents/availability';
import TaskEnd from '../agents/TaskEnd';
import { errorMessage } from '../errorMessage';
import { zoomReference } from '../githubReference';
import { setPinned, usePinnedItems } from '../home/pinned';
import { PullMark } from '../home/WorkRows';
import { DetailSection } from '../pulls/DetailSection';
import MarkdownBody from '../pulls/MarkdownBody';
import { PullColumns, usePullDetails } from '../pulls/PullDetails';
import { useUsedName } from '../lastUsed';
import { useDevelopmentTask } from '../pulls/usePullWork';
import { fileSize } from '../WebDownloads';
import WorkHeader, { useHeading, type WorkChoice } from '../WorkHeader';
import { openInPlace } from '../workListOpening';
import { copied } from '../said';
import { EpicBadge } from '../workspaces/IssueRow';
import { LayerCovered, useKeyboardIn, useZoom, ZoomActions, ZoomAsPage, ZoomScrim } from '../Zoom';
import { JiraLaunch, JiraWorkspaceDialog, canDevelop, useEpic, useEpicMark, useTicketActivity } from './JiraHost';
import { notifyJiraChanged, type JiraIssue, type JiraIssueDetail, type JiraLocation } from './contracts';
import '../css/ticket-page.css';

type Launch = { issue: JiraIssue; draft?: string; replaces?: string; send?: boolean };

/** A ticket's own page: its words, the work under it and what happened on it, with every field beside it. */
export default function TicketPage({ location, start = false, draft, replaces, send = false, onClose, openOnWork = false }: {
  location: JiraLocation;
  /** Also opens the development composer, filled with the draft when one came with it. */
  start?: boolean;
  draft?: string;
  replaces?: string;
  /** With a start, the composer sends the draft itself, as an Epic's Run asks. */
  send?: boolean;
  onClose: () => void;
  /** Opened from the Epic drawer: an Epic shows its Work tab first. */
  openOnWork?: boolean;
}) {
  const { connectionId, cloudId, issueId } = location;
  const at = useMemo(() => ({ connectionId, cloudId, issueId }), [connectionId, cloudId, issueId]);
  const store = useJiraStore();
  const ticket = useJiraTicket(at);
  const { detail, loading, error, lookedAt, refused } = ticket;
  const issue = store.known(at);
  const covered = useContext(LayerCovered);
  const asPage = useContext(ZoomAsPage);
  const root = useRef<HTMLDivElement>(null);
  const [launch, setLaunch] = useState<Launch | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  /** What the header said of the refresh asked for there, which a page with its details does not say again. */
  const [said, setSaid] = useState<string | null>(null);
  const [showWork, setShowWork] = useState(openOnWork);
  const [heading, setHeading] = useHeading();
  const handled = useTicketActivity(issue, at, covered);
  const zoom = useZoom(useCallback(() => { handled(); onClose(); }, [handled, onClose]));
  const details = usePullDetails('overview', `${cloudId}/${issueId}`);
  const availability = useAgentAvailability(issue?.workspace?.id);
  const pinKey = `jira:${cloudId}:${issueId}`;
  const pinned = usePinnedItems().some(item => item.key === pinKey);

  const onFailed = (cause: unknown) => setFailed(errorMessage(cause));
  const act = (action: () => Promise<JiraIssueDetail>): Promise<void> => {
    setFailed(null);
    return store.act(at, action);
  };
  const epicMark = useEpicMark(issue, () => act(() => window.bridge.setJiraEpic(at, issue?.isEpic !== true)), onFailed, value => store.replace(value));
  const epic = useEpic(issue, 'Ticket', showWork, setShowWork);
  const workShown = epic.available && showWork;

  useEffect(() => { setSaid(null); void store.look(at); }, [at, store]);
  useKeyboardIn(root);
  useUsedName(issue === null ? null : `jira:${at.cloudId}:${at.issueId}`, { type: 'JIRA', title: issue?.title ?? '', subtitle: issue?.key ?? null });
  // Left with its start dialog open, the ticket comes back without it: drawn again, the dialog would start its task again.
  useEffect(() => () => setLaunch(null), []);
  useEffect(() => {
    if (!start) return;
    let active = true;
    // A ticket whose task still works opens it; only a ticket an agent can take starts one.
    void window.bridge.getJiraIssue(at, true).then(({ issue: now }) => {
      if (!active) return;
      if (now.task !== null && now.task.ended !== true && now.task.id !== replaces) openInPlace({ kind: 'task', workspaceId: now.task.workspaceId, taskId: now.task.id }, asPage);
      else if (canDevelop({ ...now, task: null })) setLaunch({ issue: now, draft, replaces, send });
    }).catch(() => { /* The page reports its own failed read. */ });
    return () => { active = false; };
  }, [asPage, at, draft, replaces, send, start]);

  const card = `pull-detail ${zoom.cardClass}`;
  const frame = (content: React.ReactNode) => <div ref={root} className="pulls-page pulls-page--overlay ticket-page" role="dialog" data-navigation-layer aria-label={issue === null ? 'Ticket' : `Ticket ${issue.key}`} tabIndex={-1}>
    <ZoomScrim onClose={zoom.close} />{content}</div>;
  if (issue === null) {
    return frame(<><section className={card}><div className="pull-detail__body">{error === null ? <Loading>Loading ticket…</Loading>
      : <Failure title="Couldn’t load this ticket" why={error} onRetry={() => store.read(at, 'again')} />}</div></section></>);
  }

  const { task } = issue;
  const notice = failed ?? detail?.error ?? null;
  const link = task === null ? null : { workspaceId: task.workspaceId, taskId: task.id };
  const openTask = () => { if (link !== null) openInPlace({ kind: 'task', ...link }, asPage); };
  const canStart = availability.any && canDevelop(issue);
  const refresh = async () => {
    await store.read(at, 'again');
    setSaid(store.state(at).error);
    return store.state(at).error;
  };
  const saveTitle = () => {
    const title = renaming?.trim() ?? '';
    setRenaming(null);
    if (title !== '' && title !== issue.title) store.change(at, { id: 'summary', name: 'Title', control: 'TEXT', values: [{ id: issue.title, name: issue.title }], editable: true, required: true }, [{ id: title, name: title }]);
  };
  const menu: WorkChoice[] = [
    { id: 'rename', label: 'Rename', icon: <Pencil aria-hidden="true" />, hint: '', disabled: detail === null || workShown, run: () => setRenaming(issue.title) },
    { id: 'copy', label: 'Copy link', icon: <Link aria-hidden="true" />, hint: '', run: () => { void copied(issue.url); } },
    { id: 'pin', label: pinned ? 'Unpin' : 'Pin to the work list', icon: pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />, hint: '',
      run: () => setPinned({ key: pinKey, title: issue.title, reference: issue.key, target: { kind: 'jira', ...at } }, !pinned) },
    ...issue.status.category === 'done' && !issue.isEpic ? [] : [{ id: 'epic', label: issue.isEpic ? 'Unmark as Epic' : 'Mark as Epic', icon: <Flag aria-hidden="true" />, hint: '', run: () => { void epicMark.mark(); } }],
    ...task === null ? [{ id: 'workspace', label: issue.workspace === null ? 'Choose a workspace' : 'Change the workspace', icon: <FolderGit2 aria-hidden="true" />, hint: '', run: () => setAssigning(true) }]
      : [{ id: 'unlink', label: 'Unlink the task', icon: <Unlink aria-hidden="true" />, hint: 'Keeps the task and its pull request', run: () => { void act(() => window.bridge.unlinkJiraTask(at, task.id)).catch(onFailed); } }],
  ].map(choice => ({ ...choice, section: 'Ticket' as const }));
  const mark = <JiraTypeIcon type={issue.type} size={16} />;
  const titleError = refused.summary;
  return frame(<>
    <section className={card}>
      <WorkHeader beside={false} compact={false} heading={workShown ? null : heading} mark={mark} menu={menu} onRefresh={refresh} refreshing={loading}
        title={renaming === null ? <h1 className="work-head__title"><span title={issue.title}>{issue.title}</span><span className="work-head__number">{` ${issue.key}`}</span></h1>
          : <input className="work-head__rename ticket-page__rename" aria-label="Title" autoFocus maxLength={255} value={renaming} onChange={event => setRenaming(event.target.value)} onBlur={saveTitle} onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.key !== 'Enter' && event.key !== 'Escape') return;
            event.preventDefault(); event.stopPropagation();
            if (event.key === 'Enter') saveTitle(); else setRenaming(null);
          }} />}
        lead={<span className="work-head__where">{mark}<span className="work-head__at">{detail?.project != null && <span className="work-head__repo">{detail.project}</span>}<span className="work-head__number">{issue.key}</span></span>
          <span className="work-head__here" title={issue.title}>{issue.title}</span></span>}
        facts={<>
          <JiraStatusButton boxed issue={issue} />
          {issue.isEpic && <EpicBadge />}
          {issue.parent !== null && <span className="work-fact">Parent <button type="button" className="work-sum issue-parent" title={`${issue.parent.key}: ${issue.parent.title}`} onClick={() => { if (issue.parent !== null) zoomReference({ kind: 'jira', ...at, issueId: issue.parent.id }); }}>
            <JiraTypeIcon type={issue.parent.type ?? 'Epic'} size={14} /><span>{issue.parent.title}</span></button></span>}
        </>}
        act={canStart ? <Button variant="outline" size="sm" type="button" onClick={() => setLaunch({ issue })}><CodeXml aria-hidden="true" />Start task</Button>
          : link !== null && <Button variant="outline" size="sm" type="button" onClick={openTask}><CodeXml aria-hidden="true" />Open task</Button>}
        details={workShown ? undefined : details}
        views={epic.available && <div className="pull-detail__views">{epic.tabs}</div>}
        actions={<>
          <Button variant="ghost" size="icon-sm" type="button" title="Open in Jira" aria-label={`Open ${issue.key} in Jira`} onClick={() => { void window.bridge.openInAppBrowser(issue.url); }}><ExternalLink aria-hidden="true" /></Button>
          {!asPage && <ZoomActions {...zoom} label="ticket" className="work-head__action" />}
        </>} />
      {notice !== null && <div className="pull-detail__error" role="alert">{notice}</div>}
      {(detail === null || error !== said) && <JiraUnread ticket={ticket} />}
      {titleError !== undefined && <div className="pull-detail__error" role="alert">Jira kept the old title. {titleError}</div>}
      {workShown && <div className="pull-detail__body">{epic.content}</div>}
      <PullColumns details={details} hidden={workShown} aside={<TicketDetails issue={issue} detail={detail} at={at} lookedAt={lookedAt} over={details.over} onWorkspace={() => setAssigning(true)} />}>
        <div className="pull-detail__body"><div className="pr-overview issue-overview ticket-page__body">
          <div className="work-heading" ref={setHeading} />
          <article className="pr-card" aria-label="Description">
            <header className="pr-card__header">{detail === null ? <span>Description</span> : <><JiraAvatar person={detail.reporter} /><strong>{detail.reporter?.displayName ?? 'Unknown'}</strong><Created detail={detail} /></>}
              <Button variant="ghost" size="icon-sm" type="button" aria-label="Edit the description in Jira" title="Edit in Jira" onClick={() => { void window.bridge.openInAppBrowser(issue.url); }}><Pencil aria-hidden="true" /></Button></header>
            <Prose className="px-4 py-(--card-pad-y)"><MarkdownBody posted body={issue.body || (detail === null ? '' : 'No description.')} />
              {detail?.richTextFields.map(field => <section key={field.id} aria-label={field.name}><h3 className="ticket-page__field">{field.name}</h3><MarkdownBody posted body={field.body} /></section>)}</Prose>
          </article>
          {detail !== null && <JiraSubtasks detail={detail} at={at} />}
          <WorkOnIt link={link} ended={task?.ended === true} onOpen={openTask} />
          {detail !== null && <JiraLinks detail={detail} at={at} />}
          <JiraActivity at={at} lookedAt={lookedAt} />
        </div></div>
      </PullColumns>
    </section>
    {epicMark.dialog}
    {assigning && <JiraWorkspaceDialog issue={issue} onClose={() => setAssigning(false)} onAssigned={value => { setAssigning(false); store.replace(value); }} />}
    {launch !== null && <JiraLaunch {...launch} onChanged={value => { store.replace(value); notifyJiraChanged(); }} onClose={() => setLaunch(null)} />}
  </>);
}

function Created({ detail }: { detail: JiraIssueDetail }) {
  const at = detail.fieldValues.find(field => field.id === 'created')?.value;
  return at === undefined ? null : <time dateTime={at} title={new Date(at).toLocaleString()}>{ago(at)}</time>;
}

/** The agent task on a ticket and the pull request it opened. The last task says how it ended until the next one starts. */
function WorkOnIt({ link, ended, onOpen }: { link: { workspaceId: string; taskId: string } | null; ended: boolean; onOpen: () => void }) {
  const { task, row } = useDevelopmentTask(link);
  if (link === null || row === null) return null;
  const pull = task?.pullRequest ?? null;
  const state = pull === null ? 'open' : pull.state === 'merged' || pull.state === 'closed' ? pull.state : pull.draft ? 'draft' : 'open';
  return <JiraPart title="Work on it">
    {pull !== null && <button type="button" className="jira-part__row" title={pull.title} disabled={pull.repo === undefined} onClick={() => { if (pull.repo !== undefined) zoomReference({ kind: 'pull', repo: pull.repo, number: pull.number, workspaceId: link.workspaceId }); }}>
      <PullMark state={state} /><span className="jira-cut">{pull.title}</span><span className="jira-part__end">{pull.repo?.slice(pull.repo.indexOf('/') + 1)} #{pull.number}</span></button>}
    <button type="button" className="jira-part__row" title={row.title} onClick={onOpen}><CodeXml size={16} aria-hidden="true" /><span className="jira-cut">{row.title}</span><span className="jira-part__end">{ended && task !== null ? <TaskEnd task={task} /> : row.says ? `Task · ${row.says}` : 'Task'}</span></button>
  </JiraPart>;
}

/** Every field, then what cannot change, beside the page as an issue's details are. */
function TicketDetails({ issue, detail, at, lookedAt, over, onWorkspace }: { issue: JiraIssue; detail: JiraIssueDetail | null; at: JiraLocation; lookedAt: string | null; over: boolean; onWorkspace: () => void }) {
  const created = detail?.fieldValues.find(field => field.id === 'created')?.value;
  const origin = URL.parse(issue.url)?.origin;
  return <aside className={`pull-details ticket-page__details${over ? ' is-over' : ''}`} aria-label="Details">
    <DetailSection title="Fields">
      <JiraFields whole at={at} issue={issue} lookedAt={lookedAt} />
      {detail !== null && <div className="ticket-page__facts">
        <span>Reporter</span><span><JiraAvatar person={detail.reporter} />{detail.reporter?.displayName ?? 'Unknown'}</span>
        {created !== undefined && <><span>Created</span><span>{new Date(created).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</span></>}
        <span>Workspace</span>{issue.task === null ? <button type="button" title="The repository an agent works in" onClick={onWorkspace}>{issue.workspace?.name ?? 'Choose one'}</button> : <span title="Set by its task">{issue.workspace?.name ?? 'Unavailable'}</span>}
      </div>}
    </DetailSection>
    {detail !== null && detail.attachments.length > 0 && <DetailSection title="Attachments" count={String(detail.attachments.length)}>
      {detail.attachments.map(file => <button key={file.id} type="button" className="pull-details__row" title={file.filename} onClick={() => { void window.bridge.openInAppBrowser(origin === undefined ? issue.url : `${origin}/secure/attachment/${file.id}/${encodeURIComponent(file.filename)}`); }}>
        <FileText className="pull-details__state" aria-hidden="true" /><span className="pull-details__name">{file.filename}</span><small>{fileSize(file.size)}</small></button>)}
    </DetailSection>}
  </aside>;
}
