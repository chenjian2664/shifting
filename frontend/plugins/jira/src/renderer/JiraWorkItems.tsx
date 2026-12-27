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

import { Button, Failure } from '@shifting/ui/slate';
import { useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { jiraIssueKey, type JiraIssueDetail, type JiraLocation, type JiraRelatedIssue } from '../contracts';
import { useJiraHost } from './host';
import { JiraAvatar, JiraStatusMark, message } from './parts';
import { useRead } from './reads';
import { useJiraStore } from './ticketStore';

/** One part of a ticket's page: its name, how much it holds or that it is `empty`, and what can be added to it. */
export function JiraPart({ title, count, empty = false, add, children }: { title: string; count?: string; empty?: boolean; add?: { label: string; open: boolean; onClick: () => void }; children: ReactNode }) {
  return <section className="jira-part" aria-label={title}>
    <header><h3>{title}</h3>{count !== undefined && <small>{count}</small>}{empty && <span className="jira-part__none">None</span>}
      {add !== undefined && <Button variant="ghost" size="icon-sm" type="button" aria-label={add.label} title={add.label} aria-expanded={add.open} onClick={add.onClick}><Plus aria-hidden="true" /></Button>}</header>
    {children}
  </section>;
}

function TicketRow({ item, end, onOpen }: { item: JiraRelatedIssue; end: ReactNode; onOpen: () => void }) {
  return <button type="button" className="jira-part__row" aria-label={`${item.key}: ${item.title}`} title={`${item.key}: ${item.title}`} onClick={onOpen}>
    <JiraStatusMark issue={item} /><span className="jira-cut">{item.title}</span><small>{item.key}</small><span className="jira-part__end">{end}</span></button>;
}

/** Escape closes the form, not the ticket around it. */
const leaves = (close: () => void) => (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } };

/** The tickets under this one. A new one starts as local work, which stays private until it is published. */
export function JiraSubtasks({ detail, at }: { detail: JiraIssueDetail; at: JiraLocation }) {
  const host = useJiraHost();
  const [summary, setSummary] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [id, setId] = useState(() => crypto.randomUUID());
  const { issue, children, childrenTruncated, hierarchyLevel } = detail;
  if (hierarchyLevel < 0) return null;
  const epic = hierarchyLevel > 0;
  const noun = epic ? 'child ticket' : 'subtask';
  const close = () => { if (creating) return; setSummary(null); setError(null); };
  const create = async (event: FormEvent) => {
    event.preventDefault();
    const title = summary?.trim() ?? '';
    if (title === '' || creating) return;
    setCreating(true); setError(null);
    try {
      const item = await host.createLocalChild(at, id, title, `Parent: ${issue.key} — ${issue.title}\n\n${issue.body}`);
      setId(crypto.randomUUID()); setSummary(null);
      host.openWorkItem(item.workspaceId, item.id);
    }
    catch (cause) { setError(message(cause)); }
    finally { setCreating(false); }
  };
  const done = children.filter(child => child.status.category === 'done').length;
  return <JiraPart title={epic ? 'Child tickets' : 'Subtasks'} count={children.length === 0 ? undefined : `${done} of ${children.length} done`} empty={children.length === 0 && summary === null} add={{ label: `Add a ${noun}`, open: summary !== null, onClick: () => summary === null ? setSummary('') : close() }}>
    {children.map(child => <TicketRow key={child.id} item={child} end={<>{child.status.name}<JiraAvatar person={child.assignee} /></>} onOpen={() => host.openTicket({ ...at, issueId: child.id })} />)}
    {childrenTruncated && <p className="jira-part__more">Only the first {children.length} are shown. Open Jira to see the rest.</p>}
    {summary !== null && <form className="jira-part__form" onKeyDown={leaves(close)} onSubmit={event => { void create(event); }}>
      <div><input className="jira-field" aria-label={`New ${noun}`} placeholder="What is to be done" maxLength={255} autoFocus value={summary} onChange={event => setSummary(event.target.value)} />
        <Button size="sm" type="submit" pending={creating} disabled={issue.workspace === null || summary.trim() === ''}>Create</Button><Button variant="ghost" size="sm" type="button" disabled={creating} onClick={close}>Cancel</Button></div>
      <p className={error === null ? undefined : 'is-error'}>{error ?? (issue.workspace === null ? 'Give this ticket a Shifting workspace first.' : 'Starts as private local work. Publish it later from Work items.')}</p>
    </form>}
  </JiraPart>;
}

/** The tickets this one is linked to, under how it is: the words read from this ticket to the other, as in “Blocks”, then what it blocks. */
export function JiraLinks({ detail, at }: { detail: JiraIssueDetail; at: JiraLocation }) {
  const host = useJiraHost();
  const store = useJiraStore();
  const [open, setOpen] = useState(false);
  // Link types come from Jira only when the form needs them.
  const types = useRead(() => host.bridge.listJiraLinkTypes(at.connectionId, at.cloudId), open);
  const [relation, setRelation] = useState('');
  const [key, setKey] = useState('');
  const [linking, setLinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { issue, links } = detail;
  const target = jiraIssueKey(key);
  const relations = (types.value ?? []).flatMap(type => type.inward === type.outward ? [{ value: `${type.id}:outward`, label: type.outward }]
    : [{ value: `${type.id}:outward`, label: type.outward }, { value: `${type.id}:inward`, label: type.inward }]);
  const words = relations.find(each => each.value === relation)?.label;
  const wrong = key.trim() !== '' && target === null ? 'Enter a ticket key like ENG-1234 or a https://…/browse/KEY link'
    : target === issue.key ? 'A ticket can’t link to itself'
      : target !== null && links.some(link => link.relation === words && link.issue.key === target) ? 'Already linked this way' : null;
  const close = () => { if (linking) return; setOpen(false); setError(null); };
  const link = async (event: FormEvent) => {
    event.preventDefault();
    const [id, side] = relation.split(':');
    if (target === null || !id || wrong !== null || linking) return;
    setLinking(true); setError(null);
    try { await store.act(at, () => host.bridge.linkJiraIssue(at, id, side === 'outward', target)); setKey(''); setOpen(false); }
    catch (cause) { setError(message(cause)); }
    finally { setLinking(false); }
  };
  const said = error ?? wrong;
  return <JiraPart title="Linked tickets" empty={links.length === 0 && !open} add={{ label: 'Link a ticket', open, onClick: () => open ? close() : setOpen(true) }}>
    {/* Jira's words read from this ticket, so they stand before the other one. */}
    {[...new Set(links.map(each => each.relation))].map(relation => <div key={relation} className="jira-part__relation" role="group" aria-label={relation}>
      <h4>{relation.charAt(0).toUpperCase() + relation.slice(1)}</h4>
      {links.filter(each => each.relation === relation).map(each => <TicketRow key={each.id} item={each.issue} end={each.issue.status.name} onOpen={() => host.openTicket({ ...at, issueId: each.issue.id })} />)}
    </div>)}
    {open && <form className="jira-part__form" onKeyDown={leaves(close)} onSubmit={event => { void link(event); }}>
      <div><select className="jira-field" aria-label="How it is linked" value={relation} disabled={linking || types.value === null} onChange={event => setRelation(event.target.value)}>
        <option value="" disabled>{types.value !== null ? 'This ticket…' : types.error === null ? 'Loading…' : 'Not loaded yet'}</option>{relations.map(each => <option key={each.value} value={each.value}>{each.label}</option>)}</select>
      <input className="jira-field" aria-label="Ticket to link" placeholder="ENG-1234 or a ticket link" autoFocus value={key} onChange={event => setKey(event.target.value)} />
      <Button size="sm" type="submit" pending={linking} disabled={relation === '' || target === null || wrong !== null}>Link</Button><Button variant="ghost" size="sm" type="button" disabled={linking} onClick={close}>Cancel</Button></div>
      {types.error !== null ? <Failure line className="px-0" title="Couldn’t load the ways to link" why={types.error} onRetry={types.read} /> : said !== null && <p className="is-error">{said}</p>}
    </form>}
  </JiraPart>;
}
