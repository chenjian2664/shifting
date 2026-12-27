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

import { Button, Failure, Loading, WaitButton } from '@shifting/ui/slate';
import { useAsyncAction } from '../useAsyncAction';
import { useState } from 'react';
import { Link2, X } from 'lucide-react';
import type { WorkItemDto, UnifiedWorkItem, WorkItemContextLink, WorkSource } from './contracts';
import { GOALS_CHANGED } from './changes';
import { statusWords } from './model';
import { openContextLink } from './open';
import { useProviderName } from '../pulls/PullRequestWorkspace';
import { useLoaded } from '../settings/saves';

const SOURCE: Record<Exclude<WorkSource, 'ISSUE'>, string> = { LOCAL: 'Local', JIRA: 'Jira' };

export default function WorkItemContextLinks({ work, catalog, onChanged }: {
  work: WorkItemDto; catalog: UnifiedWorkItem[]; onChanged: () => Promise<void>;
}) {
  const provider = useProviderName();
  const sourceName = (source: WorkSource) => source === 'ISSUE' ? provider : SOURCE[source];
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState('');
  const { busy, error, run } = useAsyncAction();
  // The catalog is read again after every change of the work.
  const links = useLoaded(async () => work.contextLinks.length === 0 ? [] : window.bridge.listWorkItemContextLinks(work.workspaceId, work.id), catalog);
  const available = useLoaded(() => window.bridge.listUnifiedWorkItems(work.workspaceId), picking && work.revision);

  const change = (targetId: string, remove: boolean) => run(async () => {
    const mutate = remove ? window.bridge.unlinkWorkItemContext : window.bridge.linkWorkItemContext;
    await mutate(work.workspaceId, work.id, work.revision, targetId);
    await onChanged();
    window.dispatchEvent(new CustomEvent(GOALS_CHANGED, { detail: work.workspaceId }));
  });
  const open = (link: WorkItemContextLink) => openContextLink(link, work.workspaceId, catalog);
  const linked = new Set([...work.contextLinks.map(link => link.targetId), ...(links.value ?? []).map(link => link.id), work.id]);
  const search = query.trim().toLowerCase();
  const choices = (available.value ?? catalog).filter(item => !linked.has(item.id)
    && `${item.title} ${item.reference?.label ?? ''} ${item.reference?.key ?? ''}`.toLowerCase().includes(search));
  return <section className="work-items__context-links" aria-label="Linked work">
    <header className="work-items__context-head">
      <strong>Linked work</strong>
      <Button variant="ghost" size="sm" type="button" className="work-items__quiet" aria-expanded={picking} onClick={() => setPicking(!picking)}>
        {picking ? <X size={14} aria-hidden="true" /> : <Link2 size={14} aria-hidden="true" />}{picking ? 'Done linking' : 'Link work item'}
      </Button>
    </header>
    {work.contextLinks.length === 0 && !picking && <p className="work-items__context-note">Link work that helps explain this request.</p>}
    {work.contextLinks.map(saved => {
      const link = links.value?.find(value => value.targetId === saved.targetId);
      return <div className="work-items__dev-row" key={saved.targetId}>
        <Link2 size={16} aria-hidden="true" />
        <span>{link?.available
          ? <button type="button" className="work-items__link" onClick={() => open(link)}>{link.title}</button>
          : <span>{link?.title ?? saved.title}</span>}
          {link?.reference && <span className="card-key">{link.reference.label}</span>}
          <small>{link ? `${sourceName(link.source)} · ${statusWords(link.status)}` : links.error === null && <Loading className="inline p-0">Loading…</Loading>}</small>
        </span>
        <WaitButton variant="ghost" size="sm" className="work-items__quiet" aria-label={`Unlink ${link?.title ?? saved.title}`} title="Unlink context" busy={busy}
          onClick={() => change(saved.targetId, true)}><X size={14} aria-hidden="true" /></WaitButton>
      </div>;
    })}
    {links.error !== null && <Failure line title="Couldn’t load linked work" why={links.error} onRetry={links.read} />}
    {error && <div className="work-items__context-note" role="alert">{error}</div>}
    {picking && <div className="work-items__context-picker">
      <input type="search" autoFocus aria-label="Search work to link" placeholder={`Search local work, ${provider}, or Jira`} value={query} onChange={event => setQuery(event.target.value)} />
      {available.error !== null ? <Failure line title="Couldn’t load other work" why={available.error} onRetry={available.read} />
        : available.value === null && <Loading className="px-4 pt-0 pb-2 text-xs">Loading available work…</Loading>}
      {choices.slice(0, 20).map(item => <div className="work-items__dev-row" key={item.id}>
        <Link2 size={16} aria-hidden="true" />
        <span>{item.title}{item.reference && <span className="card-key">{item.reference.label}</span>}<small>{sourceName(item.source)} · {statusWords(item.status)}</small></span>
        <WaitButton variant="outline" size="sm" aria-label={`Link ${item.title}`} busy={busy} disabled={links.value === null} onClick={() => change(item.id, false)}>Link</WaitButton>
      </div>)}
      {available.value !== null && choices.length === 0 && <p className="work-items__context-note">{search ? 'No matching work items.' : 'No other work items to link.'}</p>}
      {choices.length > 20 && <p className="work-items__context-note">Search to narrow {choices.length} work items.</p>}
    </div>}
  </section>;
}
