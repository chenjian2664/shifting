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
import { jiraSiteDomain, type JiraSite } from '@shifting/jira/contracts';
import { plural } from '@shifting/ui/displayText';
import { Button } from '@shifting/ui/slate';
import { Globe, ListChecks, Ticket } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ConfirmDialog } from '../ConfirmDialog';
import { errorMessage } from '../errorMessage';
import RepoAvatar from '../RepoAvatar';
import type { SourceLimitDto, SourceTaskDto, WorkspaceDto } from '../types';
import { useAsyncAction } from '../useAsyncAction';
import { host } from '../webAddress';
import { workspaceAgentTaskRoute } from '../workspaces/model';
import { workspaceName } from '../workspaces/workspaceName';
import { AddAction, Dialog, Segmented, SettingsCard } from './primitives';
import { settingsRoute } from './routes';

type Source = { kind: SourceLimitDto['kind']; id: string; name: string; detail: string | null };

/** Which repositories may use something: every one, also those you watch later, or the ones with a tick. */
export function RepositoryChoice({ label, workspaces, publicIds = [], all, chosen, onChange }: {
  label: string;
  workspaces: WorkspaceDto[];
  /** Those that anyone can read, which the list says. */
  publicIds?: string[];
  all: boolean;
  chosen: string[];
  onChange: (all: boolean, chosen: string[]) => void;
}) {
  const gone = chosen.filter(id => !workspaces.some(space => space.id === id));
  const tick = (id: string, on: boolean) => onChange(all, on ? [...chosen, id] : chosen.filter(other => other !== id));
  return <div className="setw-repos">
    <Segmented label={label} value={all ? 'all' : 'chosen'} options={[{ value: 'all', label: 'All repositories' }, { value: 'chosen', label: 'Chosen' }]}
      onChange={next => onChange(next === 'all', chosen)} />
    {!all && <ul>
      {workspaces.map(space => <li key={space.id}><label>
        <input type="checkbox" checked={chosen.includes(space.id)} onChange={event => tick(space.id, event.target.checked)} />
        <RepoAvatar github={space.hostingServer.provider !== 'GITLAB'} owner={space.monitoredOwner} repo={space.monitoredRepo} size={16} radius={4} />
        <span className="setw-repos__name" title={workspaceName(space, workspaces)}>{workspaceName(space, workspaces)}</span>
        {publicIds.includes(space.id) && <span className="setw-repos__tail">public</span>}
      </label></li>)}
      {gone.length > 0 && <li><label>
        <input type="checkbox" checked onChange={() => onChange(all, chosen.filter(id => !gone.includes(id)))} />
        <span className="setw-repos__name">{plural(gone.length, 'repository', 'repositories')} you no longer watch</span>
      </label></li>}
      {workspaces.length + gone.length === 0 && <li className="setw-repos__tail">You watch no repository yet.</li>}
    </ul>}
  </div>;
}

/** Under a list of repositories: how many are left out because the ticket's Jira site is closed to them. */
export function ClosedRepositories({ count }: { count: number }) {
  if (count === 0) return null;
  return <p className="setw-repos__tail">{plural(count, 'repository', 'repositories')} may not use tickets from this Jira site. <a href={settingsRoute('jira')}>Jira settings</a></p>;
}

/**
 * The saved limits; undefined until they are read, and null from a host that has none to set. A list that no longer reads is an error, never an
 * empty one, since every source is closed then.
 */
function useSourceLimits() {
  const [lines, setLines] = useState<SourceLimitDto[] | null>();
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    void window.bridge.getSourceLimits().then(setLines, cause => setError(`Could not read the limits. ${errorMessage(cause)}`));
  }, []);
  useEffect(load, [load]);
  const removeAll = () => window.bridge.removeAllSourceLimits().then(load);
  return { lines, setLines, error, load, removeAll };
}

/** Settings → Jira → Sites: which repositories may use each site's tickets. */
export function JiraSites({ sites }: { sites: JiraSite[] }) {
  const limits = useSourceLimits();
  const connected = [...new Map(sites.map((site): [string, Source] => {
    const domain = jiraSiteDomain(site);
    // A site connected with a token has no name of its own.
    return [site.id, { kind: 'JIRA', id: site.id, name: site.name, detail: site.name === domain ? null : domain }];
  })).values()];
  // Tickets that are saved stay when their account is removed, and so does what they may be used for.
  const left = (limits.lines ?? []).filter(line => line.kind === 'JIRA' && !line.allRepositories && !connected.some(site => site.id === line.id))
    .map((line): Source => ({ kind: 'JIRA', id: line.id, name: line.host, detail: 'Not connected' }));
  if (connected.length + left.length === 0) return null;
  return <Sources title="Sites" sources={[...connected, ...left]} limits={limits} />;
}

/** Settings → Browser → Websites: which repositories may use a website's pages. */
export function WebsitesCard() {
  const limits = useSourceLimits();
  const sources = (limits.lines ?? []).filter(line => line.kind === 'WEB').map((line): Source => ({ kind: 'WEB', id: line.id, name: line.id, detail: 'and everything under it' }));
  return <Sources title="Websites" sources={sources} limits={limits} adds foot="A website that is not here may be used by every repository." />;
}

function Sources({ title, sources, limits, adds = false, foot }: {
  title: string; sources: Source[]; limits: ReturnType<typeof useSourceLimits>; adds?: boolean; foot?: string;
}) {
  const [open, setOpen] = useState<Source | 'new' | null>(null);
  const [removing, setRemoving] = useState(false);
  const removal = useAsyncAction();
  const { lines, setLines, error, load, removeAll } = limits;
  if (lines === null && sources.length === 0) return null;
  const lineOf = (source: Source) => lines?.find(line => line.kind === source.kind && line.id === source.id);
  const summary = (line: SourceLimitDto | undefined) => line === undefined || line.allRepositories ? 'All repositories'
    : line.workspaceIds.length === 0 ? 'No repository' : plural(line.workspaceIds.length, 'repository', 'repositories');
  return <>
    <div className="setw-section"><span className="setw-section-title">{title}</span></div>
    {error !== null ? <div className="setw-error" role="alert">{error} <Button variant="outline" type="button" className="setw-btn" onClick={load}>Try again</Button>
      <Button variant="outline" type="button" className="setw-btn" onClick={() => { removal.setError(null); setRemoving(true); }}>Remove all limits</Button></div>
      : lines !== undefined && <SettingsCard footer={adds ? <AddAction label="Add a website" onClick={() => setOpen('new')} /> : undefined}>
        {sources.map(source => <div key={source.id} className="setw-row">
          {source.kind === 'JIRA' ? <Ticket size={16} className="setw-source-icon" aria-hidden="true" /> : <Globe size={16} className="setw-source-icon" aria-hidden="true" />}
          <div className="setw-row-main">
            <div className="setw-row-title">{source.name}</div>
            <div className="setw-row-sub">{[source.detail, lines === null ? null : summary(lineOf(source))].filter(Boolean).join(' · ')}</div>
          </div>
          {lines !== null && <div className="setw-row-controls">
            <Button variant="outline" type="button" className="setw-btn" aria-label={`Edit ${source.name}`} onClick={() => setOpen(source)}>Edit</Button></div>}
        </div>)}
      </SettingsCard>}
    {foot !== undefined && error === null && <div className="setw-footnote">{foot}</div>}
    {open !== null && <SourceDialog source={open === 'new' ? null : open} saved={open === 'new' ? undefined : lineOf(open)} onClose={() => setOpen(null)}
      onSaved={next => { setLines(next); setOpen(null); }} />}
    {removing && <ConfirmDialog title="Remove all limits?" confirmLabel="Remove all limits" destructive pending={removal.busy} error={removal.error} onCancel={() => setRemoving(false)}
      onConfirm={() => void removal.run(async () => { await removeAll(); setRemoving(false); })}>
      Every repository may then use every Jira site and website, until you set limits again.
    </ConfirmDialog>}
  </>;
}

/** Chooses the repositories of one source; without one, of a website that is named here. */
function SourceDialog({ source, saved, onSaved, onClose }: {
  source: Source | null; saved?: SourceLimitDto; onSaved: (lines: SourceLimitDto[]) => void; onClose: () => void;
}) {
  const kind = source?.kind ?? 'WEB';
  const [website, setWebsite] = useState('');
  // As the browser names it, which is not always how it is typed.
  const typed = website.trim();
  const id = source?.id ?? (typed === '' ? '' : host(typed.includes('://') ? typed : `https://${typed}`));
  // A website is added to keep it out of something.
  const [all, setAll] = useState(saved?.allRepositories ?? source !== null);
  const [chosen, setChosen] = useState(saved?.workspaceIds ?? []);
  const [repositories, setRepositories] = useState<{ workspaces: WorkspaceDto[]; publicIds: string[] } | null>(null);
  const { busy, error, setError, run } = useAsyncAction();
  const tasks = useOpenTasks(kind, id);
  const load = useCallback(() => {
    setError(null);
    void Promise.all([window.bridge.listWorkspaces(), window.bridge.getPublicRepositories()])
      .then(([workspaces, publicIds]) => setRepositories({ workspaces, publicIds }), cause => setError(errorMessage(cause)));
  }, [setError]);
  useEffect(load, [load]);
  const save = () => run(async () => onSaved(await window.bridge.saveSourceLimit({ kind, id, allRepositories: all, workspaceIds: all ? [] : chosen })));
  const remove = () => run(async () => onSaved(await window.bridge.removeSourceLimit(kind, id)));
  return <Dialog title={source?.name ?? 'Add a website'} confirmLabel={source === null ? 'Add website' : 'Save'}
    pending={busy} error={repositories === null ? null : error} confirmDisabled={repositories === null || id === '' || !all && chosen.length === 0}
    destructive={kind === 'WEB' && source !== null
      ? <Button variant="ghost" type="button" className="setw-btn is-quiet" title="Every repository may use it again" disabled={busy} onClick={() => void remove()}>Remove</Button> : undefined}
    onConfirm={() => void save()} onCancel={onClose}>
    <div className="setw-source">
      {source !== null ? source.detail !== null && <div className="setw-row-sub">{source.detail}</div>
        : <label className="setw-source__field"><span>Website</span>
          <input placeholder="wiki.demo.example" value={website} disabled={busy} autoFocus spellCheck={false} onChange={event => setWebsite(event.target.value)} /></label>}
      {repositories === null && error !== null && <div className="setw-error" role="alert">{error} <Button variant="outline" type="button" className="setw-btn" onClick={load}>Try again</Button></div>}
      {repositories !== null && <fieldset disabled={busy}>
        <span className="setw-row-sub">Repositories that may use its {kind === 'JIRA' ? 'tickets' : 'pages'}</span>
        <RepositoryChoice label={`Repositories that may use ${source?.name ?? 'this website'}`} {...repositories} all={all} chosen={chosen}
          onChange={(everyone, some) => { setAll(everyone); setChosen(some); }} />
        {kind === 'WEB' && all && <span className="setw-row-sub">Its pages then count as public. Choose this only for pages that anyone may read.</span>}
      </fieldset>}
      {repositories !== null && !all && (tasks !== null ? <OpenTasks tasks={tasks.filter(task => !chosen.includes(task.workspaceId))} workspaces={repositories.workspaces} />
        : source !== null && <div className="setw-source__tasks"><ListChecks size={16} aria-hidden="true" /><div>Could not check which open tasks have something of it.</div></div>)}
    </div>
  </Dialog>;
}

/** The open tasks that have something of the source, once its name stands still; null when they could not be read, as for a name that is no website. */
function useOpenTasks(kind: Source['kind'], id: string): SourceTaskDto[] | null {
  const [found, setFound] = useState<{ id: string; tasks: SourceTaskDto[] | null }>({ id: '', tasks: [] });
  useEffect(() => {
    if (id === '') return;
    let live = true;
    const timer = window.setTimeout(() => {
      void window.bridge.getSourceTasks(kind, id).then(tasks => { if (live) setFound({ id, tasks }); }, () => { if (live) setFound({ id, tasks: null }); });
    }, 300);
    return () => { live = false; window.clearTimeout(timer); };
  }, [kind, id]);
  return found.id === id ? found.tasks : [];
}

const FEW = 3;

/** What a limit cannot take back: these tasks keep what they read. */
function OpenTasks({ tasks, workspaces }: { tasks: SourceTaskDto[]; workspaces: WorkspaceDto[] }) {
  const [every, setEvery] = useState(false);
  if (tasks.length === 0) return null;
  const one = tasks.length === 1;
  // One more is shown rather than announced.
  const shown = every || tasks.length <= FEW + 1 ? tasks : tasks.slice(0, FEW);
  return <div className="setw-source__tasks">
    <ListChecks size={16} aria-hidden="true" />
    <div>
      {plural(tasks.length, 'open task')} {one ? 'has' : 'have'} something of it already. What {one ? 'it' : 'they'} read stays in {one ? 'its conversation' : 'their conversations'}.
      <ul>
        {shown.map(task => {
          const space = workspaces.find(each => each.id === task.workspaceId);
          return <li key={task.taskId}>
            <a href={workspaceAgentTaskRoute(task.workspaceId, task.taskId)} title={task.title}>{task.title}</a>
            {space !== undefined && <span title={workspaceName(space, workspaces)}>{workspaceName(space, workspaces)}</span>}
          </li>;
        })}
      </ul>
      {shown.length < tasks.length && <button type="button" className="setw-link" onClick={() => setEvery(true)}>Show {tasks.length - shown.length} more</button>}
    </div>
  </div>;
}
