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

import { useContext, useEffect, useMemo, useState } from 'react';
import { ListTree, Plus } from 'lucide-react';
import { Button, EpicIcon } from '@shifting/ui/slate';
import { usePopoverDismiss } from '@shifting/ui/usePopoverDismiss';
import { Card, CardAge, LinkKey, LocalBadge, Pill } from '../cards/Card';
import type { WorkItemDto } from '../workitems/contracts';
import { progressWidths, summarize } from '../workitems/model';
import { statusPill } from '../home/attention';
import type { JiraIssue } from '../jira/contracts';
import { LayerCovered } from '../Zoom';
import { epicIdentity, epicWork, type EpicItem } from './epics';
import '../css/epic-menu.css';

/** The workspace's Epics behind a button in the head of its Overview. Without one yet, the button makes the first. */
export default function EpicMenu({ items, concluded, work, onOpen, onCreate }: {
  items: EpicItem[];
  /** Concluded Epics, which leave the list. */
  concluded: ReadonlySet<string>;
  /** Every work item of the workspace; each card draws its Epic's progress from them. */
  work: WorkItemDto[];
  /** Opens the Epic's view, where its work is added and decided. */
  onOpen: (epic: EpicItem) => void;
  onCreate: () => void;
}): React.JSX.Element {
  const covered = useContext(LayerCovered);
  const [open, setOpen] = useState(false);
  const popover = usePopoverDismiss(() => setOpen(false), true);
  const epics = useMemo(() => items.filter(item => item.isEpic === true && !concluded.has(epicIdentity(item))), [concluded, items]);
  // Whatever comes over the page puts the list away, and so does the last Epic that leaves it.
  const gone = covered || epics.length === 0;
  useEffect(() => { if (gone) setOpen(false); }, [gone]);
  if (epics.length === 0) {
    return <Button variant="ghost" size="sm" type="button" className="epic-menu__button is-new" aria-label="Create Epic" title="Create Epic" onClick={onCreate}>
      <EpicGlyph /><span className="epic-menu__words">Create Epic</span></Button>;
  }
  return <span className="epic-menu">
    <Button variant="ghost" size="sm" type="button" className="epic-menu__button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
      <EpicGlyph />Epics<span className="epic-menu__count">{epics.length}</span>
    </Button>
    {open && <section ref={popover} className="epic-menu__list slate-menu" data-soft="popover" role="dialog" aria-label="Epics">
      {epics.map(item => <EpicCard key={'acceptanceCriteria' in item ? epicIdentity(item) : item.key} item={item} work={work} onOpen={() => { setOpen(false); onOpen(item); }} />)}
      <hr className="slate-menu__line" />
      <button type="button" className="slate-menu__item" onClick={() => { setOpen(false); onCreate(); }}><Plus aria-hidden="true" />Create Epic</button>
    </section>}
  </span>;
}

/** One Epic; it opens the Epic's view and never runs. */
function EpicCard({ item, work, onOpen }: { item: EpicItem; work: WorkItemDto[]; onOpen: () => void }): React.JSX.Element {
  const source = 'acceptanceCriteria' in item ? null : item;
  const jira = source?.jira;
  // The workspace's issue cache holds open issues only.
  const status = jira ? statusPill(jira.status) : { name: 'Open', tone: 'green' as const };
  const name = source === null ? 'Local' : jira ? jira.key : `#${source.number}`;
  const summary = summarize({ items: epicWork(work, epicIdentity(item)) });
  const widths = progressWidths(summary);
  return (
    <Card compact className="epic-card" label={`Open the Epic ${name}: ${item.title}`} title={item.title} onOpen={onOpen}>
      <span className="epic-card__title">{item.title}</span>
      {summary.total > 0 && (
        <span className="epic-card__progress" aria-hidden="true">
          <span className="is-done" style={{ width: widths.finished }} />
          <span className="is-working" style={{ width: widths.working }} />
        </span>
      )}
      <span className="epic-card__meta">
        {source === null ? <LocalBadge /> : <LinkKey source={jira ? 'jira' : 'issue'} name={name} size={14} />}
        <Pill tone={status.tone}>{status.name}</Pill>
        {jira?.hasChildren && <ChildCount ticket={jira} />}
        {summary.total > 0 && <span className="epic-card__done" title={`${summary.finished} of ${summary.total} done`}>{summary.finished}/{summary.total}</span>}
        <CardAge at={item.updatedAt} />
      </span>
    </Card>
  );
}

/** How many children a Jira Epic had when its detail was last read; the saved detail is read, never Jira. */
function ChildCount({ ticket }: { ticket: JiraIssue }): React.JSX.Element | null {
  const [count, setCount] = useState<string | null>(null);
  const { connectionId, cloudId, id, updatedAt } = ticket;
  useEffect(() => {
    let active = true;
    // A bridge without this read leaves the count out instead of breaking Home.
    void Promise.resolve().then(() => window.bridge.getJiraIssue({ connectionId, cloudId, issueId: id }))
      .then(detail => {
        if (active) setCount(detail.fetchedAt === null || detail.children.length === 0 ? null : `${detail.children.length}${detail.childrenTruncated ? '+' : ''}`);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [cloudId, connectionId, id, updatedAt]);
  if (count === null) return null;
  return <span className="epic-card__children" title={`${count} child ${count === '1' ? 'item' : 'items'}`}><ListTree size={12} aria-hidden="true" />{count}</span>;
}

/** An Epic's sign: stacked bars, its work seen end-on. */
export const EpicGlyph = (): React.JSX.Element => <EpicIcon size={14} className="epic-glyph" aria-hidden="true" />;
