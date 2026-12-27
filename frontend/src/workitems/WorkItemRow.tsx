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

import { nearestLabelColor } from '@shifting/ui/slate';
import { exactTime, plural } from '@shifting/ui/displayText';
import { relativeTime } from '@shifting/ui/relativeTime';
import { CodeXml } from 'lucide-react';
import type { ReactNode } from 'react';
import Avatar from '../Avatar';
import { CommentIcon } from '../pulls/PullsScreen';

const FACES = 3;

/**
 * A row of the work items, the same in a column and over the whole page: its title, then a gray line of what tells it apart. What everybody knows
 * already, such as the repository of a repository's own list, an empty count or "open", is not there.
 */
export default function WorkItemRow({ selected, onPick, mark, tone, title, reference, facts, updatedAt, comments = 0, labels = [], assignees = [], task = false, actions }: {
  selected: boolean;
  onPick: () => void;
  mark: ReactNode;
  /** Quiet for local work and Epics, info for a ticket; an open issue's green otherwise. */
  tone?: 'quiet' | 'info';
  title: string;
  /** "#4788" or "ENG-1204"; nothing for work only this Mac knows. */
  reference?: string;
  /** What the second line begins with, the most telling first; what is empty is left out. */
  facts: ReactNode[];
  updatedAt?: string;
  comments?: number;
  labels?: { name: string; color?: string; on: boolean; onPick: () => void }[];
  assignees?: string[];
  /** An agent's task belongs to it. */
  task?: boolean;
  /** They take the place of the faces under the pointer and while the keyboard is in the row. */
  actions?: ReactNode;
}): React.JSX.Element {
  const age = (className: string) => updatedAt !== undefined
    && <time className={className} dateTime={updatedAt} title={exactTime(updatedAt)}>{relativeTime(updatedAt, { suffix: false })}</time>;
  const more = labels.slice(1).map(label => label.name);
  return (
    // The gaps around the row's buttons open the item too; keyboard users reach it through the title.
    <div className={`wi-item${selected ? ' is-selected' : ''}`} onClick={event => { if (!(event.target instanceof Element && event.target.closest('button'))) onPick(); }}>
      <span className={`wi-item__mark${tone ? ` is-${tone}` : ''}`} aria-hidden="true">{mark}</span>
      <button type="button" className="wi-item__title" aria-pressed={selected} onClick={onPick}>{title}{reference !== undefined && <small> {reference}</small>}</button>
      <span className="wi-item__facts">
        {facts.filter(Boolean).map((fact, index) => <span key={index}>{fact}</span>)}
        {age('wi-item__near')}
        {comments > 0 && <span className="wi-item__comments" title={plural(comments, 'comment')}><CommentIcon />{comments}</span>}
        {labels.map(label => <button type="button" key={label.name} className="wi-item__label" title={label.name} aria-label={`Filter by label ${label.name}`} aria-pressed={label.on} onClick={label.onPick}>
          <i style={{ background: `var(--label-${nearestLabelColor(label.color)})` }} /><span>{label.name}</span></button>)}
        {more.length > 0 && <span className="wi-item__more" title={more.join(', ')}>+{more.length}</span>}
      </span>
      <span className="wi-item__end">
        {(task || assignees.length > 0) && <span className="wi-item__who">
          {task && <span role="img" aria-label="Has a task" title="Has a task"><CodeXml size={14} /></span>}
          {assignees.length > 0 && <span className="wi-item__faces" title={`Assigned to ${assignees.join(', ')}`}>
            {assignees.slice(0, FACES).map(login => <Avatar key={login} login={login} size={16} />)}{assignees.length > FACES && `+${assignees.length - FACES}`}</span>}
        </span>}
        {actions !== undefined && <span className="wi-item__actions">{actions}</span>}
      </span>
      {age('wi-item__age')}
    </div>
  );
}
