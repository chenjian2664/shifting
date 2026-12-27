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

import { JiraConnect, JiraList, JiraListBar, JiraListTools, JiraSignedOut, jiraHasTickets, useJiraTickets, useJiraTicketStates, type JiraRow } from '@shifting/jira/renderer';
import { Search } from 'lucide-react';
import { useContext, useEffect, useRef, useState } from 'react';
import { zoomReference } from '../githubReference';
import Toast from '../Toast';
import { workspaceRoute } from '../workspaces/model';
import { LayerCovered } from '../Zoom';
import { jiraIssueLocation, jiraLocation } from './contracts';
import '../workitems/work-items-page.css';

/** The tickets that belong to a workspace, in the list of My work: what changed comes first here too. */
export default function WorkspaceTickets({ workspaceId }: { workspaceId: string }) {
  const [doneOpen, setDoneOpen] = useState(false);
  const tickets = useJiraTickets(true, doneOpen, workspaceId);
  const store = useJiraTicketStates();
  const covered = useContext(LayerCovered);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [note, setNote] = useState<{ id: number; text: string; undo: () => void; keep: () => void } | null>(null);
  // A ticket's link opens it over this list.
  useEffect(() => {
    const open = () => { const ticket = jiraLocation(window.location.hash); if (ticket !== null) zoomReference({ kind: 'jira', ...ticket }); };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, []);
  useEffect(() => {
    if (covered) return;
    const find = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : document.body;
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented || target.isContentEditable || target.closest('input, textarea, select') !== null) return;
      event.preventDefault();
      search.current?.focus();
    };
    window.addEventListener('keydown', find);
    return () => window.removeEventListener('keydown', find);
  }, [covered]);
  const { connections, connection } = tickets;
  if (connections !== null && !jiraHasTickets(connections)) return <JiraConnect connections={connections} onHide={() => { window.location.hash = workspaceRoute(workspaceId, 'issues'); }} />;
  const needle = query.trim().toLowerCase();
  const signedOut = connection !== null && connection.state !== 'connected';
  // One that was given to another repository meanwhile leaves at once, before the list is read again.
  const own = tickets.issues.filter(issue => store.issue(issue).workspace?.id === workspaceId);
  const rows = own.filter(issue => `${issue.key} ${issue.title} ${issue.labels.join(' ')}`.toLowerCase().includes(needle))
    .map((issue): JiraRow => ({ key: `${issue.cloudId}/${issue.id}`, issue, ask: null, note: null, step: null, quiet: false, error: null }));
  return <>
    <div className="wi-filters wi-tickets__bar" role="group" aria-label="Filters">
      <label className="wi-search"><Search size={16} aria-hidden="true" />
        <input ref={search} type="search" aria-label="Search tickets" placeholder="Title, key or label" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <JiraListBar tickets={tickets} />
      <span className="wi-tickets__tools"><JiraListTools tickets={tickets} /></span>
    </div>
    <JiraSignedOut tickets={tickets} />
    <div className="wi-tickets">
      <JiraList tickets={{ ...tickets, issues: own }} rows={rows} selected={null} finding={needle !== ''} doneOpen={doneOpen} onDone={setDoneOpen} disabled={signedOut}
        onSelect={({ issue }) => zoomReference({ kind: 'jira', ...jiraIssueLocation(issue) })}
        onNote={(text, undo, keep) => setNote(now => ({ id: (now?.id ?? 0) + 1, text, undo, keep }))} />
    </div>
    {note !== null && !covered && <Toast key={note.id} text={note.text} onUndo={() => { note.undo(); setNote(null); }} onDismiss={() => { note.keep(); setNote(null); }} />}
  </>;
}
